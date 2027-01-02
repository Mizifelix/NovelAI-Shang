package com.mizifelix.novelaishang

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract as Docs
import android.provider.DocumentsContract.Document
import org.json.JSONException
import org.json.JSONObject
import java.io.DataInputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID

// Only the signed app WebView can call the bridge. JS never supplies URIs, paths or file names.
internal class GalleryVault(context: Context) {
    private companion object {
        val lock = Any()
        const val DIR = "Shang-Gallery"
        const val ID_FILE = "gallery.shangid"
        const val MAX_PICTURE = 16 * 1024 * 1024
        const val MAX_INDEX = 8 * 1024 * 1024
        const val GRANT = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
        val hash = Regex("[a-f0-9]{64}")
        val projection = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
    }

    private val resolver = context.contentResolver
    private val prefs = context.getSharedPreferences("gallery-vault", Context.MODE_PRIVATE)
    private var cached: Storage? = null

    private class Failure(val code: String) : Exception()
    private fun fail(code: String): Nothing = throw Failure(code)
    private fun ok() = JSONObject().put("ok", true)
    fun error(code: String) = JSONObject().put("ok", false).put("error", code)

    fun canChoose(payload: String): Boolean {
        if (payload.length > 512) return false
        val request = try { JSONObject(payload) } catch (_: JSONException) { return false }
        return when (request.optString("mode")) {
            "new", "restore", "auto" -> true
            "relink" -> uuid.matches(request.optString("expected"))
            else -> false
        }
    }

    // Also serialize across a destroyed activity's final write and a newly created bridge.
    fun run(operation: String, payload: String, tree: Uri?): JSONObject = synchronized(lock) {
        try {
            if (payload.length > MAX_INDEX * 3) fail("tooLarge")
            val request = JSONObject(payload)
            when (operation) {
                "choose" -> choose(tree ?: fail("cancelled"), request)
                "status" -> {
                    val id = prefs.getString("id", null)
                    if (id == null) ok().put("linked", false)
                    else ok().put("linked", true).put("id", current(id, true).id)
                }
                "put", "get", "load", "commit" -> {
                    val store = current(request.getString("id"), operation == "load")
                    when (operation) {
                        "load" -> ok().put("index", store.latest()?.text ?: fail("missing"))
                        "commit" -> {
                            store.commit(request.getString("index"))
                            ok()
                        }
                        else -> {
                            val digest = request.getString("hash")
                            if (!hash.matches(digest)) fail("mismatch")
                            if (operation == "put") {
                                store.put(digest, request.getString("data"))
                                ok()
                            } else ok().put("data", Base64.getEncoder().encodeToString(store.get(digest)))
                        }
                    }
                }
                else -> fail("mismatch")
            }
        } catch (e: Exception) {
            // Providers may revoke access, disappear or reject a descriptor. Never expose a path.
            cached = null
            error(when (e) {
                is Failure -> e.code
                is SecurityException -> "permission"
                is FileNotFoundException -> "missing"
                is JSONException, is IllegalArgumentException -> "corrupt"
                else -> "io"
            })
        }
    }

    private fun hasGrant(tree: Uri) = resolver.persistedUriPermissions.any {
        it.uri == tree && it.isReadPermission && it.isWritePermission
    }

    private fun parent(tree: Uri): Uri {
        if (tree.scheme != "content" || tree.authority != "com.android.externalstorage.documents" ||
            tree.pathSegments.size != 2 || tree.pathSegments[0] != "tree") fail("permission")
        val rootId = Docs.getTreeDocumentId(tree)
        val path = rootId.substringAfter(':', "")
        if (path.split('/').any { it.isBlank() || it == "." || it == ".." } ||
            path.equals("Android", true) || path.startsWith("Android/", true)) fail("permission")
        return Docs.buildDocumentUriUsingTree(tree, rootId)
    }

    private fun current(expected: String, refresh: Boolean): Storage {
        val id = prefs.getString("id", null) ?: fail("missing")
        if (expected != id) fail("mismatch")
        val tree = Uri.parse(prefs.getString("tree", null) ?: fail("missing"))
        if (!hasGrant(tree)) fail("permission")
        val found = cached
        if (!refresh && found != null && found.tree == tree && found.id == id) {
            found.verifyIdentity()
            return found
        }
        val folder = findVault(parent(tree)) ?: fail("missing")
        return Storage(tree, folder).also {
            if (it.id != id) fail("mismatch")
            cached = it
        }
    }

    private fun choose(tree: Uri, request: JSONObject): JSONObject {
        val root = parent(tree)
        val old = prefs.getString("tree", null)?.let(Uri::parse)
        val mode = request.getString("mode")
        val held = hasGrant(tree)
        resolver.takePersistableUriPermission(tree, GRANT)
        var linked = false
        try {
            if (!hasGrant(tree)) fail("permission")
            val present = findVault(root)
            // Inspect the selected tree once, under the same lock used for commits.
            // An existing folder must validate. Never initialize over an unreadable library.
            val folder = if (mode == "new" || (mode == "auto" && present == null)) {
                if (present != null) fail("exists")
                val fresh = create(root, DIR, Document.MIME_TYPE_DIR)
                val marker = "Shang-Gallery/1\n${UUID.randomUUID()}\n".toByteArray()
                val file = create(fresh, ID_FILE)
                write(file, marker)
                if (!read(file, 128).contentEquals(marker)) fail("corrupt")
                fresh
            } else present ?: fail("missing")
            val vault = Storage(tree, folder)
            if (mode == "relink" && request.optString("expected") != vault.id) fail("mismatch")
            if ((mode == "restore" || (mode == "auto" && present != null)) && vault.latest() == null) fail("missing")
            val save = prefs.edit().putString("tree", tree.toString()).putString("id", vault.id)
            if (!save.commit()) fail("io")
            linked = true
            cached = vault
            if (old != null && old != tree && hasGrant(old)) releaseGrant(old)
            return ok().put("id", vault.id).put("existing", present != null)
        } finally {
            if (!linked && !held && old != tree) releaseGrant(tree)
        }
    }

    private fun releaseGrant(tree: Uri) {
        try {
            resolver.releasePersistableUriPermission(tree, GRANT)
        } catch (_: SecurityException) {
            // Permission revoked concurrently is already released.
        }
    }

    private fun children(parent: Uri, visit: (String, String, Uri) -> Unit) {
        val uri = Docs.buildChildDocumentsUriUsingTree(parent, Docs.getDocumentId(parent))
        val cursor = resolver.query(uri, projection, null, null, null) ?: fail("io")
        cursor.use {
            while (it.moveToNext()) {
                visit(it.getString(1), it.getString(2), Docs.buildDocumentUriUsingTree(parent, it.getString(0)))
            }
        }
    }

    private fun findVault(root: Uri): Uri? {
        // The picker can reopen the original parent or the actual vault folder.
        // Storage still validates the marker, UUID and index before linking.
        if (Docs.getDocumentId(root).substringAfter(':').substringAfterLast('/') == DIR) return root
        var result: Uri? = null
        children(root) { name, type, uri ->
            if (name.equals(DIR, true)) {
                if (name != DIR || type != Document.MIME_TYPE_DIR || result != null) fail("exists")
                result = uri
            }
        }
        return result
    }

    private fun exact(uri: Uri?, name: String): Uri {
        if (uri == null) fail("io")
        val cursor = resolver.query(uri, projection, null, null, null) ?: fail("io")
        cursor.use { if (!it.moveToFirst() || it.getString(1) != name) fail("exists") }
        return uri
    }

    private fun create(parent: Uri, name: String, type: String = "application/octet-stream"): Uri =
        exact(Docs.createDocument(resolver, parent, type, name), name)

    private fun read(uri: Uri, limit: Int): ByteArray {
        val fd = resolver.openFileDescriptor(uri, "r") ?: fail("io")
        DataInputStream(ParcelFileDescriptor.AutoCloseInputStream(fd)).use {
            val size = fd.statSize
            if (size < 0) fail("io")
            if (size > limit) fail("tooLarge")
            val bytes = ByteArray(size.toInt())
            it.readFully(bytes)
            if (it.read() != -1) fail("corrupt")
            return bytes
        }
    }

    private fun write(uri: Uri, bytes: ByteArray) {
        val fd = resolver.openFileDescriptor(uri, "wt") ?: fail("io")
        ParcelFileDescriptor.AutoCloseOutputStream(fd).use {
            it.write(bytes)
            it.flush()
            it.fd.sync()
        }
    }

    private fun sha(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it) }

    private data class Slot(val number: Int, val sequence: Long, val text: String)

    private inner class Storage(val tree: Uri, private val folder: Uri) {
        private val files = mutableMapOf<String, Uri>()
        val id: String

        init {
            children(folder) { name, type, uri ->
                if (type != Document.MIME_TYPE_DIR && (name == ID_FILE ||
                        name.endsWith(".shangpic") || name.endsWith(".shangidx"))) {
                    if (files.put(name, uri) != null) fail("corrupt")
                }
            }
            id = identity()
        }

        private fun identity(): String {
            val bytes = read(files[ID_FILE] ?: fail("missing"), 128)
            val id = bytes.decodeToString().removePrefix("Shang-Gallery/1\n").removeSuffix("\n")
            if (!uuid.matches(id) || !bytes.contentEquals("Shang-Gallery/1\n$id\n".toByteArray())) fail("corrupt")
            return id
        }

        fun verifyIdentity() {
            if (identity() != id) fail("mismatch")
        }

        fun get(digest: String): ByteArray {
            val bytes = read(files["$digest.shangpic"] ?: fail("missing"), MAX_PICTURE)
            if (sha(bytes) != digest) fail("corrupt")
            return bytes
        }

        fun put(digest: String, encoded: String) {
            if (encoded.length > (MAX_PICTURE + 2) / 3 * 4) fail("tooLarge")
            val bytes = Base64.getDecoder().decode(encoded)
            if (bytes.size > MAX_PICTURE) fail("tooLarge")
            if (bytes.isEmpty() || sha(bytes) != digest) fail("corrupt")
            val name = "$digest.shangpic"
            if (!files.containsKey(name)) {
                // Never truncate an original. A killed writer leaves only an unreferenced partial.
                val stage = create(folder, UUID.randomUUID().toString() + ".partial")
                write(stage, bytes)
                if (sha(read(stage, MAX_PICTURE)) != digest) fail("corrupt")
                files[name] = exact(Docs.renameDocument(resolver, stage, name), name)
            }
            get(digest)
        }

        private fun valid(text: String): Boolean {
            val index = try { JSONObject(text) } catch (_: JSONException) { return false }
            return index.optInt("version") == 1 && index.optString("id") == id &&
                listOf("folders", "order", "images").all { index.optJSONArray(it) != null }
        }

        private fun name(n: Int) = "$id-$n.shangidx"
        private fun envelope(sequence: Long, text: String) = "Shang-Gallery-Index/1\n$id\n$sequence\n$text".toByteArray()

        private fun slot(n: Int): Slot? {
            val uri = files[name(n)] ?: return null
            val bytes = try { read(uri, MAX_INDEX + 256) } catch (e: Failure) {
                if (e.code == "tooLarge" || e.code == "corrupt") return null
                throw e
            }
            val lines = bytes.decodeToString().split('\n', limit = 5)
            if (lines.size != 5 || lines[1] != "Shang-Gallery-Index/1" || lines[2] != id) return null
            val sequence = lines[3].toLongOrNull() ?: return null
            val text = lines[4]
            if (sequence < 1 || lines[0] != sha(envelope(sequence, text)) || !valid(text)) return null
            return Slot(n, sequence, text)
        }

        fun latest(): Slot? {
            val winner = listOfNotNull(slot(0), slot(1)).maxByOrNull { it.sequence }
            if (winner == null && (name(0) in files || name(1) in files)) fail("corrupt")
            return winner
        }

        fun commit(text: String) {
            if (text.toByteArray().size > MAX_INDEX) fail("tooLarge")
            if (!valid(text)) fail("mismatch")
            val old = latest()
            val n = if (old == null) 0 else 1 - old.number
            val sequence = Math.addExact(old?.sequence ?: 0L, 1L)
            val body = envelope(sequence, text)
            // Only a final file name is discoverable as a commit. Move the non-winning
            // slot aside first; a failed write/sync can never publish a readable new slot.
            val target = name(n)
            val pending = "$id-$n-pending.shangidx"
            val inactive = files[target]
            val stage = when {
                inactive == null -> files[pending] ?: create(folder, pending)
                pending in files -> fail("corrupt")
                else -> exact(Docs.renameDocument(resolver, inactive, pending), pending)
            }
            val bytes = (sha(body) + "\n").toByteArray() + body
            write(stage, bytes)
            if (!read(stage, MAX_INDEX + 256).contentEquals(bytes)) fail("corrupt")
            files[target] = exact(Docs.renameDocument(resolver, stage, target), target)
            files.remove(pending)
            val verified = slot(n)
            if (verified?.sequence != sequence || verified.text != text) fail("corrupt")
        }
    }
}
