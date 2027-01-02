package com.mizifelix.novelaishang

import android.util.AtomicFile
import android.util.Log
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.math.BigInteger
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.TimeUnit

// This APK already includes the fixes through official mobile #11. Its web UI
// must win over those slots after an in-place upgrade, without deleting data.
private const val BUNDLED_THROUGH = 11L
private const val MAX_MANIFEST = 512 * 1024
private val pathPart = Regex("[A-Za-z0-9_-][A-Za-z0-9_.-]*")
private val extensions = setOf("html", "js", "css", "json", "svg", "png", "webp")
private val digestPattern = Regex("[0-9a-f]{64}")

class OtaManager(filesDir: File) {
    companion object {
        const val DEFAULT_KEY = "fG6bE3fzxfJVINjG3xyWEPSF7FepF2CatYKfQfdTcFs="
        // Serialize installs across Activity recreation, but never hold the state
        // lock while waiting on the network. A launch sees one immutable bundle.
        private val installs = Any()
        private val stateLock = Any()
    }

    private val root = File(filesDir, "ota")
    private val stateFile = AtomicFile(File(root, "state.json"))
    private data class Entry(val size: Long, val sha256: String) {
        fun checkBytes(bytes: ByteArray) {
            require(bytes.size.toLong() == size)
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            require(BigInteger(1, digest).toString(16).padStart(64, '0') == sha256)
        }
    }
    private data class Bundle(val version: String, val sequence: Long, val files: Map<String, Entry>)
    private data class Loaded(val slot: String, val bundle: Bundle, val directory: File)
    private fun slotDirectory(slot: String, alternate: Boolean) =
        File(root, if (alternate) "$slot.next" else slot)

    @Volatile private var loaded: Loaded? = null

    private fun readState(): JSONObject = try {
        JSONObject(stateFile.readFully().toString(Charsets.UTF_8))
    } catch (e: FileNotFoundException) {
        if (stateFile.baseFile.exists()) throw e
        JSONObject().put("currentSequence", 0L).put("attempts", 0)
    }

    private fun commit(state: JSONObject) {
        val stream = stateFile.startWrite()
        try {
            stream.write(state.toString().toByteArray())
            stream.fd.sync()
            stateFile.finishWrite(stream)
        } catch (e: IOException) {
            stateFile.failWrite(stream)
            throw e
        }
    }

    private class Rejected(val result: JSONObject) : Exception()
    private fun outcome(status: String) = JSONObject().put("status", status)
    private fun decode(text: String, size: Int, error: String): ByteArray {
        val bytes = try {
            Base64.getDecoder().decode(text)
        } catch (_: IllegalArgumentException) {
            throw Rejected(outcome(error))
        }
        if (bytes.size != size || Base64.getEncoder().encodeToString(bytes) != text) throw Rejected(outcome(error))
        return bytes
    }

    private fun version(value: String): List<Int> {
        require(value.matches(Regex("[0-9]+[.][0-9]+[.][0-9]+")))
        return value.split('.').map(String::toInt)
    }

    private fun integer(value: Any): Long {
        require(value is Int || value is Long)
        return (value as Number).toLong()
    }

    private fun verify(raw: ByteArray, signature: String, publicKey: String): Bundle {
        val key = decode(publicKey, 32, "otaBadKey")
        val sig = decode(signature, 64, "otaBadSignature")
        if (!Ed25519.verify(key, raw, sig)) throw Rejected(outcome("otaBadSignature"))
        val manifest = JSONObject(raw.decodeToString(throwOnInvalidSequence = true))
        require(manifest.get("algorithm") == "ed25519" && manifest.get("channel") == "stable")
        val sequence = integer(manifest.get("sequence"))
        require(sequence in 1L..9007199254740991L)
        val bundleVersion = manifest.getString("bundle_version")
        version(bundleVersion)
        val minShellVersion = manifest.getString("min_shell_version")
        val minimum = version(minShellVersion)
        val shell = version(BuildConfig.VERSION_NAME)
        val difference = shell.indices.firstOrNull { shell[it] != minimum[it] }
        if (difference != null && shell[difference] < minimum[difference]) {
            throw Rejected(outcome("otaShellOld").put("minShellVersion", minShellVersion))
        }
        val files = manifest.getJSONObject("files")
        require(files.has("index.html") && files.length() <= 512)
        var total = 0L
        val names = mutableSetOf<String>()
        val entries = files.keys().asSequence().associateWith { path ->
            require(path.length <= 240 && ".." !in path && path.split('/').all(pathPart::matches))
            require(path.substringAfterLast('.', "") in extensions && names.add(path.lowercase()))
            val meta = files.getJSONObject(path)
            val size = integer(meta.get("size"))
            val sha = meta.getString("sha256")
            require(size in 0L..16L * 1024 * 1024 && digestPattern.matches(sha))
            total += size
            require(total <= 64L * 1024 * 1024)
            Entry(size, sha)
        }
        require(entries.getValue("index.html").size > 0)
        return Bundle(bundleVersion, sequence, entries)
    }

    private fun fetch(client: OkHttpClient, url: String, limit: Long, deadline: Long, manifest: Boolean = false): ByteArray {
        val request = Request.Builder().url(url).header("Cache-Control", "no-cache").build()
        val call = client.newCall(request)
        val remaining = deadline - System.nanoTime()
        if (remaining <= 0) throw IOException("OTA download timed out")
        call.timeout().timeout(minOf(remaining, TimeUnit.SECONDS.toNanos(45)), TimeUnit.NANOSECONDS)
        return call.execute().use { response ->
            if (manifest && response.code == 404) throw Rejected(outcome("otaNotPublished"))
            if (response.code != 200) throw IOException("OTA HTTP " + response.code)
            val body = checkNotNull(response.body)
            require(body.contentLength() <= limit && !body.source().request(limit + 1))
            body.bytes()
        }
    }

    private fun write(file: File, bytes: ByteArray) {
        file.parentFile!!.mkdirs()
        file.outputStream().use { stream ->
            stream.write(bytes)
            stream.fd.sync()
        }
    }

    fun apply(client: OkHttpClient, baseUrl: String, publicKey: String): JSONObject = try {
        synchronized(installs) { install(client, baseUrl, publicKey) }
    } catch (e: Rejected) {
        e.result
    } catch (_: JSONException) {
        outcome("otaInvalid")
    } catch (_: IllegalArgumentException) {
        outcome("otaInvalid")
    } catch (_: IOException) {
        outcome("otaError")
    }

    private fun install(client: OkHttpClient, baseUrl: String, publicKey: String): JSONObject {
        val target = baseUrl.toHttpUrl()
        require(target.isHttps && target.username.isEmpty() && target.password.isEmpty())
        require(target.query == null && target.fragment == null)
        val site = target.toString().trimEnd('/')
        val url = "$site/v1/ota/mobile/manifest"
        // Leave time for verification and callback before the UI's 150 second timer.
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(120)
        val raw = fetch(client, url, MAX_MANIFEST.toLong(), deadline, manifest = true)
        val signature = fetch(client, "$url.sig", 128, deadline, manifest = true).toString(Charsets.US_ASCII)
        val bundle = verify(raw, signature, publicKey)
        val result = JSONObject().put("bundleVersion", bundle.version).put("sequence", bundle.sequence)
        val snapshot = synchronized(stateLock) { readState() }
        val currentSequence = snapshot.getLong("currentSequence")
        val active = snapshot.optString("activeSlot")
        val pending = snapshot.optString("pendingSlot")
        if (publicKey == DEFAULT_KEY && bundle.sequence <= BUNDLED_THROUGH) {
            if (bundle.sequence < currentSequence) return outcome("otaRollback")
            return outcome("otaUnchanged").put("bundleVersion", BuildConfig.VERSION_NAME)
        }
        if (bundle.sequence <= currentSequence) {
            val latest = pending.ifEmpty { active }
            val record = snapshot.optJSONObject(latest)
            if (bundle.sequence < currentSequence || record == null ||
                record.getLong("sequence") != bundle.sequence || record.getString("signature") != signature ||
                record.getString("key") != publicKey) return outcome("otaRollback")
            // A signed record is not a usable bundle. Repair only this exact
            // generation, never a failed boot (record removed) or a different key.
            if (load(snapshot, latest) != null) {
                return result.put("status", if (pending.isEmpty()) "otaUnchanged" else "otaApplied")
            }
        }
        // Keep both the running and pending generations intact during download.
        val directory = File(root, "staging")
        if (directory.exists() && !directory.deleteRecursively()) throw IOException("OTA staging busy")
        for ((path, entry) in bundle.files) {
            val hashed = path.substringBeforeLast('.') + "." + entry.sha256.take(8) + "." + path.substringAfterLast('.')
            val bytes = fetch(client, "$site/ota-mobile/$hashed", entry.size, deadline)
            entry.checkBytes(bytes)
            write(File(directory, path), bytes)
        }
        write(File(directory, ".manifest"), raw)
        val record = JSONObject().put("key", publicKey).put("signature", signature).put("sequence", bundle.sequence)
        synchronized(stateLock) {
            // A reload may have promoted the previous pending bundle during download.
            val state = readState()
            val active = state.optString("activeSlot")
            val slot = state.optString("pendingSlot").ifEmpty {
                if (active == "slot_a") "slot_b" else "slot_a"
            }
            require((slot == "slot_a" || slot == "slot_b") && slot != active)
            // Publish through the AtomicFile record only after the entire bundle
            // is in place. Old clients' records refer to the unsuffixed directory.
            val alternate = state.has(slot) && !state.getJSONObject(slot).optBoolean("alternate")
            val targetDir = slotDirectory(slot, alternate)
            if (targetDir == loaded?.directory) return outcome("otaError")
            if (targetDir.exists() && !targetDir.deleteRecursively()) throw IOException("OTA slot busy")
            if (!directory.renameTo(targetDir)) throw IOException("Cannot publish OTA bundle")
            record.put("alternate", alternate)
            state.put(slot, record).put("currentSequence", bundle.sequence)
            commit(state.put("pendingSlot", slot).put("attempts", 0))
        }
        return result.put("status", "otaApplied")
    }

    private fun load(state: JSONObject, slot: String): Loaded? {
        if (slot.isEmpty()) return null
        return try {
            require(slot == "slot_a" || slot == "slot_b")
            val record = state.getJSONObject(slot)
            if (record.getString("key") == DEFAULT_KEY && record.getLong("sequence") <= BUNDLED_THROUGH) return null
            val directory = slotDirectory(slot, record.optBoolean("alternate"))
            val raw = File(directory, ".manifest")
            require(raw.length() <= MAX_MANIFEST)
            val bundle = verify(raw.readBytes(), record.getString("signature"), record.getString("key"))
            require(bundle.sequence == record.getLong("sequence"))
            for ((path, entry) in bundle.files) {
                val file = File(directory, path)
                require(file.isFile && file.length() == entry.size)
                entry.checkBytes(file.readBytes())
            }
            Loaded(slot, bundle, directory)
        } catch (e: Exception) {
            Log.w("OTA", "Discarding invalid $slot", e)
            null
        }
    }

    // Called on the WebView interception thread, once for each main document.
    fun beginLaunch() = synchronized(stateLock) {
        loaded = null
        try {
            val state = readState()
            val pending = state.optString("pendingSlot")
            if (pending.isNotEmpty()) {
                val attempts = state.getInt("attempts") + 1
                if (attempts <= 2) {
                    // Count only real launches. A corrupt download must remain repairable.
                    val next = load(state, pending)
                    if (next != null) {
                        commit(state.put("attempts", attempts))
                        loaded = next
                        return@synchronized
                    }
                } else {
                    // Keep the high-water mark: never automatically reinstall a failed build.
                    state.remove("pendingSlot")
                    state.remove(pending)
                    commit(state.put("attempts", 0))
                }
            }
            loaded = load(state, state.optString("activeSlot"))
        } catch (e: Exception) {
            Log.w("OTA", "Cannot start OTA; using bundled assets", e)
        }
    }

    fun confirmOtaReady() {
        val running = loaded ?: return
        synchronized(stateLock) {
            val state = readState()
            if (running.slot != state.optString("pendingSlot") ||
                running.bundle.sequence != state.getLong("currentSequence")) return
            state.remove("pendingSlot")
            commit(state.put("activeSlot", running.slot).put("attempts", 0))
        }
    }

    fun status(): JSONObject = synchronized(stateLock) {
        val bundle = loaded?.bundle
        val result = JSONObject().put("bundleVersion", bundle?.version ?: BuildConfig.VERSION_NAME)
            .put("sequence", bundle?.sequence ?: 0L)
        val state = readState()
        val pending = state.optString("pendingSlot")
        if (pending.isNotEmpty() && pending != state.optString("activeSlot")) {
            val next = load(state, pending)?.bundle
            if (next != null && next.sequence == state.getLong("currentSequence")) {
                result.put("pendingVersion", next.version).put("pendingSequence", next.sequence)
            }
        }
        result
    }

    fun open(path: String): InputStream? {
        val running = loaded ?: return null
        if (path !in running.bundle.files) throw FileNotFoundException()
        return File(running.directory, path).inputStream()
    }
}

// RFC 8032 §5.1.7, verification only. All operands are public. Extended
// Edwards coordinates keep inversions out of the scalar multiplication loop.
internal object Ed25519 {
    private val one = BigInteger.ONE
    private val zero = BigInteger.ZERO
    private val p = one.shiftLeft(255) - BigInteger.valueOf(19)
    private val order = one.shiftLeft(252) + BigInteger("27742317777372353535851937790883648493")
    private val d = (BigInteger.valueOf(-121665) * BigInteger.valueOf(121666).modInverse(p)).mod(p)
    private val sqrtMinusOne = BigInteger.valueOf(2).modPow((p - one).shiftRight(2), p)
    private val identity = Point(zero, one, one, zero)
    private val base = checkNotNull(decode(ByteArray(32) { if (it == 0) 0x58 else 0x66 }))

    private class Point(val x: BigInteger, val y: BigInteger, val z: BigInteger, val t: BigInteger) {
        operator fun plus(q: Point): Point {
            val a = ((y - x) * (q.y - q.x)).mod(p)
            val b = ((y + x) * (q.y + q.x)).mod(p)
            val c = (d * t * q.t).shiftLeft(1).mod(p)
            val k = (z * q.z).shiftLeft(1).mod(p)
            val e = b - a
            val f = k - c
            val g = k + c
            val h = b + a
            return Point((e * f).mod(p), (g * h).mod(p), (f * g).mod(p), (e * h).mod(p))
        }

        operator fun times(scalar: BigInteger): Point {
            var result = identity
            for (i in scalar.bitLength() - 1 downTo 0) {
                result += result
                if (scalar.testBit(i)) result += this
            }
            return result
        }

        fun same(q: Point) = (x * q.z - q.x * z).mod(p) == zero && (y * q.z - q.y * z).mod(p) == zero
    }

    private fun littleEndian(bytes: ByteArray) = BigInteger(1, bytes.reversedArray())

    private fun decode(bytes: ByteArray): Point? {
        val encoded = littleEndian(bytes)
        val sign = encoded.testBit(255)
        val y = encoded.clearBit(255)
        if (y >= p) return null
        val yy = y.multiply(y).mod(p)
        val xx = ((yy - one) * (d * yy + one).modInverse(p)).mod(p)
        var x = xx.modPow((p + BigInteger.valueOf(3)).shiftRight(3), p)
        if ((x * x).mod(p) != xx) x = (x * sqrtMinusOne).mod(p)
        if ((x * x).mod(p) != xx || x == zero && sign) return null
        if (x.testBit(0) != sign) x = p - x
        return Point(x, y, one, (x * y).mod(p))
    }

    fun verify(key: ByteArray, message: ByteArray, signature: ByteArray): Boolean {
        if (key.size != 32 || signature.size != 64) return false
        val s = littleEndian(signature.copyOfRange(32, 64))
        if (s >= order) return false
        val publicPoint = decode(key) ?: return false
        if (publicPoint.same(identity) || !(publicPoint * order).same(identity)) return false
        val encodedR = signature.copyOfRange(0, 32)
        val r = decode(encodedR) ?: return false
        val hash = MessageDigest.getInstance("SHA-512")
        hash.update(encodedR)
        hash.update(key)
        val h = littleEndian(hash.digest(message)).mod(order)
        return (base * s).same(r + publicPoint * h)
    }
}
