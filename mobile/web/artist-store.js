import { $, icon, syncCards } from './icons.js'
import { haptic, paintRange } from './gestures.js'
import { t as ui } from './i18n.js'
import { asDataUrl, request, DEFAULT_RELAY as syncOrigin } from './http.js'
import { getImageBlob, listImages, registerVaultLibrary, libraryWriteBarrier, libraryChanged } from './gallery-store.js'
import { ARTIST_SITES, SITE_URL, parseArtistText, resolveQuicktag, quicktagThumbnail, sourceKey, webSourceKey } from './quicktag-client.js'

const words = {
  syncTitle:['画师串云同步','Style sync','画風のクラウド同期'],
  syncEntry:['画师串云同步 · 登录/注册','Style sync · Sign in / Register','画風の同期 · ログイン / 登録'],
  syncInfo:['只同步画师串文字、分类与收藏。封面和来源留在本机。','Sync text, categories and favorites. Covers and sources stay here.','テキスト・分類・お気に入りのみ同期します。表紙や出典は端末に残ります。'],
  syncUser:['用户名或已注册邮箱','Username or registered email','ユーザー名または登録メール'],
  syncPass:['密码','Password','パスワード'],
  syncHint:['注册请使用用户名，密码至少 12 位。','Register with a username and a password of at least 12 characters.','登録時はユーザー名と12文字以上のパスワードが必要です。'],
  syncLogin:['登录','Sign in','ログイン'], syncRegister:['注册','Register','登録'],
  syncNow:['立即同步','Sync now','今すぐ同期'], syncOut:['退出','Sign out','ログアウト'],
  syncCount:['云端 {n} 条','{n} in cloud','クラウド {n} 件'],
  syncMerge:['合并本地与云端画师串','Merge local and cloud styles','端末とクラウドの画風を統合'],
  syncAsk:['将本机未绑定的画师串与此账号合并。双方修改时保留副本，其他账号的画师串不会上传。','Merge unlinked styles with this account. Conflicting edits are kept as copies. Other accounts’ styles stay separate.','未同期の画風をこのアカウントと統合します。競合時は両方残し、他のアカウントの画風は除外します。'],
  syncInvalid:['请检查画师串内容，不可包含图片、路径或私密凭据。','Check your styles for images, paths or private credentials.','画像・パス・認証情報は含められません。'],
  syncAuth:['请检查用户名和密码。','Check your username and password.','ユーザー名とパスワードを確認してください。'],
  syncFailed:['同步未完成，本地内容保留，请稍后重试。','Sync incomplete. Local styles retained. Try again later.','同期未完了。端末の画風は保持されました。後で再試行してください。'],
  syncLimit:['超出同步容量，请减少条目或缩短内容。','Sync limit exceeded. Remove or shorten some styles.','容量超過です。件数や文字数を減らしてください。'],
  syncDone:['同步完成','Sync complete','同期しました'], syncBusy:['正在连接…','Connecting…','接続中…'],
  all:['全部','All','全て'], favorites:['⭐ 收藏','⭐ Saved','⭐ お気に入り'], artist:['画师','Artist','作家'],
  style:['风格','Style','画風'], scene:['场景','Scene','背景'], outfit:['服饰','Outfit','衣装'],
  search:['搜索画师、画风或词条','Search names or tags','作家・画風・タグを検索'],
  codex:ARTIST_SITES[0].labels,
  backToWrite:['← 返回创作','← Create','← 作成に戻る'],
  website:['打开 {site}','Open {site}','{site}を開く'],
  pasteCodex:['粘贴刚才复制的链接或词条','Paste link or entry','リンク・項目を貼り付け'],
  pasteManually:['无法读取剪贴板，请长按输入框粘贴','Clipboard unavailable. Paste in the field.','入力欄を長押しして貼り付けてください'],
  collected:['已收藏到画师串，可继续浏览','Style saved. Keep browsing!','画風に保存しました。続けて閲覧できます'],
  paste:['粘贴图鉴词条或法典例图链接','Paste a prompt or Codex image link','項目または法典の例画像 URL を貼り付け'],
  autoSaved:['⚡ 已自动收藏到画师串','⚡ Style auto-saved','⚡ 画風を自動保存しました'],
  collect:['收藏到画师串','Save style','作家タグに保存'],
  attached:['已填入 AI 写词','Attached to AI','AI に追加しました'],
  reading:['正在读取图鉴词条…','Reading entry…','項目を読込中…'],
  noEntry:['无法解析词条，请核对例图链接或粘贴完整提示词','Check the image link or paste the full prompt','リンクを確認するかプロンプトを貼り付けてください'],
  unverified:['目录不可用，已使用选中的词条文字','Catalog unavailable. Used selected text.','目録が利用できないため、選択したテキストを使用しました'],
  noCover:['已保存提示词，例图不可用','Prompt saved. Preview unavailable.','プロンプトを保存しました。画像は取得できませんでした'],
  create:['新建画师串','New style','新規作成'], edit:['编辑画师串','Edit style','編集'],
  import:['导入 JSON','Import JSON','JSON 読込'], export:['导出 JSON','Export JSON','JSON 書出'],
  imported:['已导入','Imported','読込完了'], invalid:['无效的画师串 JSON','Invalid style JSON','無効な作家タグ JSON'],
  name:['名称','Name','名前'], category:['分类','Category','分類'], prompt:['画师串 / 正面词','Style / prompt','作家タグ・正の指定'],
  negative:['负面词','Negative prompt','負の指定'], characters:['角色词','Characters','キャラ'],
  save:['保存','Save','保存'], saved:['已保存画师串','Style saved','保存しました'],
  remove:['删除','Delete','削除'], confirm:['确认删除','Delete now','削除する'], close:['关闭','Close','閉じる'],
  empty:['没有匹配的画师串','No matching styles','該当する画風はありません'], more:['显示更多','Show more','もっと見る'],
  favorite:['星标收藏','Favorite','お気に入り'], ai:['AI 填入','To AI','AI へ'], draft:['入画稿','Draft','下書き'],
  unfavorite:['取消星标','Unstar','お気に入りを解除'],
  append:['追加画风词','Append style','画風を追加'], replace:['替换画风词','Replace style','画風を置換'],
  full:['恢复完整画稿（含负面与角色）','Restore draft, negatives & cast','下書き全体を復元（負の指定・キャラ含む）'],
  mix:['混搭','Mix','追加'], mixer:['随机混搭调音台','Style mixer','ランダムミックス'],
  count:['槽位','Slots','枠数'], shuffle:['重抽阵容','Shuffle','組み替え'], weights:['重抽权重','Weights','重みを再抽選'],
  lock:['锁定','Lock','固定'], unlock:['解锁','Unlock','固定解除'], weight:['权重','Weight','重み'],
  ban:['禁画师合作 ×2（强力融合）','Block artist collaboration ×2','作家コラボを禁止 ×2'],
  mixSave:['另存收藏','Save mix','保存'], locked:['请先解锁一个槽位','Unlock a slot first','先に枠の固定を解除してください']
}
const lang = () => ['zh-CN','en','ja'].indexOf(document.documentElement.lang)
const t = key => words[key][lang()]
const siteById = id => ARTIST_SITES.find(site => site.id === id)
const categories = ['artist','style','scene','outfit']
const desktopCategories = new Map([['v5_style','style'],['v5_clothing','outfit'],['v5_scene','scene']])
const fusion = '-3::artist collaboration::, -3::artist collaboration::'

// Keep weights balanced when an artist and the subject share a group.
function artistTags(prompt) {
  const stack = [], result = []
  for (const tag of prompt.split(/[,，\n]/)) {
    let word = tag.trim()
    for (;;) {
      const open = /^(?:[-+]?(?:\d*\.)?\d+::|\{|\[)/.exec(word)
      if (!open) break
      stack.push({open:open[0], close:open[0] === '{' ? '}' : open[0] === '[' ? ']' : '::'})
      word = word.slice(open[0].length).trimStart()
    }
    const artist = /^(?:artist\s*[:：]|by\s+|@)/i.test(word)
    const depth = stack.length
    let i = depth
    while (i && word.endsWith(stack[i - 1].close)) {
      word = word.slice(0,-stack[--i].close.length).trimEnd()
    }
    if (artist) {
      for (let j = depth - 1; j >= 0; j--) word = stack[j].open + word + stack[j].close
      result.push(word)
    }
    stack.length = i
  }
  return result.join(', ')
}

const imageKey = key => typeof key === 'string' && /^(?:codex|community|external):[\w-]+\/[\w.-]+$/.test(key)
const sourceKeys = row => row.sourceKey ? [row.sourceKey,...(row.sourceAliases || [])] : []
const signature = ({name,prompt,negative,characters}) => JSON.stringify([name,prompt,negative,characters])

// The vault retries interrupted installs by comparing the exact v2 IDB rows.
// Bind a persistent sidecar ID without changing those rows or local JSON exports.
const newSyncId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)),
  byte => byte.toString(16).padStart(2,'0')).join('')
const bindSyncId = (item,syncId,syncOwner) => Object.defineProperties(item,{
  syncId:{value:syncId},syncOwner:{value:syncOwner,writable:true}
})
function assignSyncIds(items,owner,restore = false) {
  const ids = !restore && JSON.parse(localStorage.getItem('artistSync.ids'))
  for (const item of items) {
    const saved = ids?.[item.id]
    if (!item.syncId) bindSyncId(item,saved?.syncId || newSyncId(),saved ? saved.syncOwner : owner)
  }
  localStorage.setItem('artistSync.ids',JSON.stringify(Object.fromEntries(
    items.map(({id,syncId,syncOwner}) => [id,{syncId,syncOwner}]))))
}

const stateKey = uid => 'artistSync.base.' + uid
const readBase = uid => JSON.parse(localStorage.getItem(stateKey(uid)))
function tombstone({syncId,syncOwner}) {
  const base = syncOwner && readBase(syncOwner)
  if (base && base.sync_base_snapshot.some(row => row.i === syncId)) {
    base.sync_tombstones.push(syncId)
    localStorage.setItem(stateKey(syncOwner),JSON.stringify(base))
  }
}

// Whitelist at both boundaries. Never upload a source, gallery ID, image or settings.
const unsafeText = /data\s*:|file\s*:|content:\/\/|(?:sk|pst)-|bearer\s|[a-z]:[\\/]|\\\\|(?:^|[\s,;:({\["'])(?:\/(?!\s)|(?:~|\.\.?)[\\/])|\.(?:png|jpe?g|webp|gif|bmp|avif|heic|tiff?|svg|ico)\b|<(?:img|svg)\b|iVBORw0KGgo|\/9j\/|R0lGOD|UklGR[A-Za-z0-9+/]{5,8}XRUJQ|[\x00-\x08\x0b\x0c\x0e-\x1f]/i
function checkStyle(condition) {
  if (!condition) throw new Error('syncInvalid')
}
function safeText(text) {
  checkStyle(typeof text === 'string' && !unsafeText.test(text))
  return text
}
export function encodeArtistStyle(item) {
  const {syncId:i,name,text,prompt,negative,characters,favorite} = item
  const c = desktopCategories.get(item.category) || item.category
  checkStyle(typeof i === 'string' && /^[\w-]{8,32}$/.test(i) && categories.includes(c) && characters.length <= 22)
  const out = {i,n:safeText(name),t:safeText(text)}
  checkStyle(text.trim())
  if (prompt !== text) out.p = safeText(prompt)
  if (negative) out.u = safeText(negative)
  if (characters.length) out.r = characters.map(({name,prompt,negative,x,y}) => {
    const role = {}
    if (name) role.n = safeText(name)
    if (prompt) role.p = safeText(prompt)
    if (negative) role.u = safeText(negative)
    if (x !== undefined || y !== undefined) {
      checkStyle([x,y].every(v => Number.isFinite(v) && v >= 0 && v <= 1))
      Object.assign(role,{x,y})
    }
    return role
  })
  if (c !== 'artist') out.c = c
  if (favorite) out.f = true
  return out
}

export function decodeArtistStyle(row) {
  const {i,n,t,p = t,u = '',r = [],c = 'artist',f = false} = row
  checkStyle(Object.keys(row).every(key => /^[intpurcf]$/.test(key)) && typeof f === 'boolean' &&
    Array.isArray(r) && r.length <= 22 && categories.includes(c))
  const characters = r.map(entry => {
    checkStyle(Object.keys(entry).every(key => /^[npuxy]$/.test(key)))
    const {n,p = '',u = '',x,y} = entry
    const role = {prompt:p,negative:u}
    if (n) role.name = n
    if (x !== undefined || y !== undefined) Object.assign(role,{x,y})
    return role
  })
  return bindSyncId({name:n,text:t,prompt:p,negative:u,characters,category:c,favorite:f},i)
}

const byId = rows => new Map(rows.map(row => [row.i,row]))
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b)
const sorted = rows => rows.sort((a,b) => a.i < b.i ? -1 : a.i > b.i ? 1 : 0)
export function mergeArtistStyles(base,local,remote,tombstones) {
  const before = byId(base), here = byId(local), there = byId(remote)
  const removed = new Set(tombstones), result = []
  for (const id of new Set([...here.keys(),...there.keys()])) {
    const old = before.get(id), left = here.get(id), right = there.get(id)
    if (!left) {
      // A missing row is not a deletion unless this account recorded one.
      if (!removed.has(id) || !same(old,right)) result.push(right)
    } else if (!right) {
      if (!same(old,left)) result.push(left)
    } else if (same(left,old)) result.push(right)
    else {
      result.push(left)
      if (!same(right,old) && !same(left,right)) result.push({...right,i:newSyncId()})
    }
  }
  return sorted(result)
}

async function syncRequest(method,path,token,body,condition) {
  const headers = {...condition}
  if (token) headers.Authorization = 'Bearer ' + token
  if (body) headers['Content-Type'] = 'application/json'
  const reply = await request({method,url:syncOrigin + '/v1/sync/' + path,
    headers,body:body ? JSON.stringify(body) : undefined,signal:AbortSignal.timeout(20000)})
  return JSON.parse(reply)
}

function snapshot(data) {
  checkStyle(Number.isSafeInteger(data.rev) && data.rev >= 0 && typeof data.etag === 'string' &&
    Array.isArray(data.items) && data.items.length <= 500 && data.item_count === data.items.length)
  const items = data.items.map(row => encodeArtistStyle(decodeArtistStyle(row)))
  checkStyle(byId(items).size === items.length)
  return {items:sorted(items),rev:data.rev,etag:data.etag}
}

async function syncStyles({uid,token},local) {
  const base = readBase(uid)
  const prior = base?.sync_base_snapshot ?? []
  if (local.length > 500) throw new Error('syncLimit')
  for (let attempt = 0; attempt < 3; attempt++) {
    let cloud
    try {
      const condition = !attempt && base ? {'If-None-Match':base.sync_etag} : {}
      cloud = snapshot(await syncRequest('GET','styles',token,null,condition))
    } catch (error) {
      if (error.status !== 304 || !base || attempt) throw error
      if (!base.sync_tombstones.length && same(prior,local)) return null
      cloud = {items:prior,etag:base.sync_etag,rev:base.sync_base_rev}
    }
    const items = mergeArtistStyles(prior,local,cloud.items,base?.sync_tombstones)
    if (same(items,cloud.items)) return cloud
    if (items.length > 500) throw new Error('syncLimit')
    try {
      return snapshot(await syncRequest('PUT','styles',token,{base_rev:cloud.rev,items},{'If-Match':cloud.etag}))
    } catch (error) {
      // Native error bodies are truncated at 16 KiB. Fetch a complete fresh snapshot.
      if (error.status !== 412 || attempt === 2) throw error
    }
  }
}

function importRecords(data) {
  const rows = Array.isArray(data) ? data : data.artist_styles_v1 ?? data.items ?? data.artists ?? [data]
  return rows.map(row => {
    const bundle = row.prompt_data ?? data.artist_style_prompts_v1?.[row.id] ?? row.ai_reference ?? row
    const prompt = bundle.positive ?? bundle.prompt ?? row.text
    const negative = bundle.negative ?? ''
    const characters = (bundle.characters ?? []).map(c => {
      const {name, x, y, positive, prompt, negative = ''} = c
      if (typeof (positive ?? prompt) !== 'string' || typeof negative !== 'string' ||
          (name !== undefined && typeof name !== 'string')) throw new Error()
      const role = {name, prompt:positive ?? prompt, negative}
      if (x !== undefined || y !== undefined) {
        if (![x,y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) throw new Error()
        Object.assign(role,{x,y})
      }
      return role
    })
    if (typeof prompt !== 'string' || !prompt.trim() || typeof negative !== 'string' || characters.length > 22)
      throw new Error()
    const name = row.name || row.title || prompt.slice(0,36)
    const text = row.text || artistTags(prompt) || prompt
    if (typeof name !== 'string' || typeof text !== 'string') throw new Error()
    const section = row.category ?? data.artist_style_sections_v1?.[row.id]?.category
    const category = categories.includes(section) ? section : desktopCategories.get(section) || 'artist'
    const favorite = row.favorite === true || section === 'my_favorites'
    const cover = row.cover || row.thumb
    if (cover && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(cover)) throw new Error()
    const item = {name,category,text,prompt,negative,characters,favorite,cover}
    const key = row.sourceKey ?? row.source_key
    const webKey = typeof key === 'string' && /^web:(\w+):[a-f0-9]{16}$/.exec(key)
    const site = siteById(row.sourceSite ?? row.source_site ?? webKey?.[1])
    if (site) {
      item.sourceSite = site.id
      item.autoCaptured = (row.autoCaptured ?? row.auto_captured) === true
    }
    if (imageKey(key) || (site && webKey?.[1] === site.id)) {
      item.sourceKey = key
      item.sourceAliases = (row.sourceAliases ?? []).filter(imageKey)
    }
    return item
  })
}

// These exact literals are used only by the v1 migration. Never match by name
// alone: v1 assigned the same decorative plate numbers to user-created styles.
function removeUntouchedV1(store) {
  const originals = [
    ['厚涂光影幻想','style','impasto, fantasy illustration, volumetric light, dramatic chiaroscuro, rich brush strokes'],
    ['透明感水彩','style','watercolor (medium), translucent color, wet-on-wet, soft edges, pastel palette'],
    ['电影感黄昏','scene','cinematic lighting, sunset, backlighting, long shadows, glowing clouds'],
    ['赛璐璐清透','style','cel shading, crisp lineart, flat color, clear sky, high contrast'],
    ['复古胶片柔光','style','retro artstyle, film grain, faded colors, soft focus, light leak'],
    ['华丽哥特蕾丝','outfit','gothic fashion, layered lace, velvet, ornate embroidery, rose ornament'],
    ['和风浮世水墨','style','sumi-e, ukiyo-e, ink wash, washi paper texture, muted colors'],
    ['赛博霓虹夜景','scene','cyberpunk, night city, neon lighting, rainy street, colorful reflections'],
    ['少年热血网点漫','style','manga (medium), monochrome, screentones, speed lines, dynamic angle'],
    ['柔光少女漫画风','style','shoujo manga, delicate lineart, soft glow, sparkles, floral border']
  ]
  const request = store.openCursor(IDBKeyRange.bound(1,originals.length))
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    const row = cursor.value
    const [name,category,prompt] = originals[row.id - 1]
    if (row.plate === row.id - 1 && row.name === name && row.category === category &&
        row.text === prompt && row.prompt === prompt && row.negative === '' && row.characters.length === 0 &&
        row.favorite === false && !row.cover && !row.sourceKey && !row.source_key) cursor.delete()
    cursor.continue()
  }
}

function openArtists() {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('NovelAI-Shang-Artists',2)
    req.onupgradeneeded = event => {
      if (!event.oldVersion) req.result.createObjectStore('artists',{keyPath:'id',autoIncrement:true})
      else removeUntouchedV1(req.transaction.objectStore('artists'))
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  })
}

async function transact(db,mode,action) {
  if (mode === 'readwrite') await libraryWriteBarrier()
  return new Promise((resolve,reject) => {
    const tx = db.transaction('artists',mode)
    const req = action(tx.objectStore('artists'))
    tx.oncomplete = () => {
      if (mode === 'readwrite') libraryChanged('artists',db)
      resolve(req.result)
    }
    tx.onabort = () => reject(tx.error)
  })
}

// A different database keeps even a colliding server ID out of the local
// auto-increment store. String keys hold cursors, [site, id] keys hold styles.
let cloudDB, showCloud
function openCloud() {
  return cloudDB ??= new Promise((resolve,reject) => {
    const req = indexedDB.open('NovelAI-Shang-CloudArtists',1)
    req.onupgradeneeded = () => req.result.createObjectStore('artists')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  })
}

export async function cloudArtistSequence(site = '') {
  return (await transact(await openCloud(),'readonly',store => store.get(site))) ?? 0
}

async function cloudRecords(site) {
  const range = IDBKeyRange.bound([site],[site,[]])
  return transact(await openCloud(),'readonly',store => store.getAll(range))
}

export async function syncCloudArtists(items, sequence, site = '') {
  if (!Array.isArray(items) || !Number.isSafeInteger(sequence) || sequence < 0)
    throw new Error(ui('cloudInvalid'))
  const changes = items.map(row => {
    const id = row?.artist_id ?? row?.id
    if (!(Number.isSafeInteger(id) || (typeof id === 'string' && id.trim())))
      throw new Error(ui('cloudInvalid'))
    const key = [site,String(id)]
    if (row.deleted === true || row.deleted === 1) return {key}
    const {name} = row
    const negative = row.negative_tags ?? row.negative ?? ''
    const prompt = row.tags ?? row.prompt ?? row.text
    if (typeof name !== 'string' || !name.trim() || typeof prompt !== 'string' || !prompt.trim() ||
        typeof negative !== 'string') throw new Error(ui('cloudInvalid'))
    // The server cannot supply a local ID, favorite, QuickTag key or remote image.
    return {key, value:{id:JSON.stringify(key),category:'cloud',name,text:prompt,prompt,negative,characters:[],favorite:false}}
  })
  // Compare and advance inside the same transaction as the delta, so a delayed
  // page cannot undo a tombstone or leave a cursor ahead of a failed write.
  const previous = await transact(await openCloud(),'readwrite',store => {
    const cursor = store.get(site)
    cursor.onsuccess = () => {
      if (sequence <= (cursor.result ?? 0)) return
      for (const {key,value} of changes) {
        if (value) store.put(value,key)
        else store.delete(key)
      }
      store.put(sequence,site)
    }
    return cursor
  })
  if (sequence < previous) throw new Error(ui('cloudInvalid'))
  const rows = await cloudRecords(site)
  localStorage.setItem('cloudArtistSite',site)
  showCloud?.(rows)
  return rows.length
}

function button(key,glyph,compact = false) {
  const node = document.createElement('button')
  const title = t(key)
  if (glyph) icon(node,glyph)
  if (!compact) node.append(title)
  node.title = title
  node.setAttribute('aria-label',title)
  return node
}

function choices(group,title,options,selected,change) {
  group.className = 'artist-choices rail'
  group.dataset.hscroll = ''
  group.setAttribute('role','group')
  group.setAttribute('aria-label',title)
  group.value = selected
  group.replaceChildren(...options.map(([value,label]) => {
    const node = document.createElement('button')
    node.type = 'button'
    node.textContent = label
    node.dataset.value = value
    node.setAttribute('aria-pressed',value === selected)
    node.onclick = () => {
      group.value = value
      for (const el of group.children) el.setAttribute('aria-pressed',node === el)
      if (change) change(value)
    }
    return node
  }))
}

function createPanel() {
  $('artists').insertAdjacentHTML('beforeend',`
    <article id="artistWelcome" class="stack" hidden>
      <h2 data-i="artistEmptyTitle"></h2>
      <button id="welcomeNew" data-i="artistEmptyCreate"></button>
      <button id="welcomeImport" data-i="artistEmptyImport"></button>
    </article>
    <div id="artistTools" class="row artist-tools">
      <input type="search" id="artistSearch">
      <button id="artistImportBtn" data-at-tip="import"><i data-at-icon="download"></i></button>
      <input type="file" id="artistImport" accept="application/json,.json" hidden>
      <button id="artistExport" data-at-tip="export"><i data-at-icon="share"></i></button>
      <button id="artistNew" class="sub" data-at-tip="create"><i data-at-icon="plus"></i></button>
    </div>
    <div id="artistFilters"></div>
    <article id="mixer">
      <button id="artistMixer" aria-expanded="false" aria-controls="mixBoard">
        <i data-at-icon="dice"></i><strong data-at="mixer"></strong><small>MIX</small><i data-at-icon="chevron"></i>
      </button>
      <div id="mixBoard" hidden>
        <div id="mixCount"></div>
        <div class="row">
          <button id="mixShuffle"><i data-at-icon="dice"></i><span data-at="shuffle"></span></button>
          <button id="mixWeights"><i data-at-icon="sliders"></i><span data-at="weights"></span></button>
        </div>
        <div id="mixSlots"></div>
        <label class="row spread"><span data-at="ban"></span><input type="checkbox" id="mixBan"></label>
        <textarea id="mixPreview" rows="2" readonly></textarea>
        <div class="row">
          <button id="mixAI" class="primary"><i data-at-icon="bot"></i><span data-at="ai"></span></button>
          <button id="mixSave"><i data-at-icon="star"></i><span data-at="mixSave"></span></button>
          <button id="mixDraft"><i data-at-icon="pen"></i><span data-at="draft"></span></button>
        </div>
      </div>
    </article>
    <div id="artistGrid"></div>
    <p id="artistEmpty" data-at="empty" hidden></p>
    <button id="artistMore" data-at="more" hidden></button>`)
  const editor = document.createElement('dialog')
  editor.id = 'artistEditor'
  editor.innerHTML = `
    <div class="row spread"><h2></h2><button class="icon" data-at-tip="close"><i data-at-icon="close"></i></button></div>
    <form class="stack">
      <label><span data-at="name"></span><input id="artistName" required pattern=".*\\S.*"></label>
      <div id="artistCategory"></div>
      <label><span data-at="prompt"></span><textarea id="artistPrompt" rows="3" required></textarea></label>
      <label><span data-at="negative"></span><textarea id="artistNegative" rows="2"></textarea></label>
      <div id="artistRoles"></div>
      <label class="row spread"><span data-at="favorite"></span><input id="artistStar" type="checkbox"></label>
      <div class="row">
        <button type="button" id="artistDelete" class="danger"></button>
        <button id="artistSave" class="primary" data-at="save"></button>
      </div>
    </form>`
  const draft = document.createElement('dialog')
  draft.className = 'draft-dialog'
  draft.innerHTML = `
    <div class="row spread"><h2></h2><button class="icon" data-at-tip="close"><i data-at-icon="close"></i></button></div>
    <div class="stack">
      <p></p>
      <div class="cols">
        <button id="artistAppend" class="sub" data-at="append"></button>
        <button id="artistReplace" data-at="replace"></button>
      </div>
      <button id="artistFull" data-at="full"></button>
    </div>`
  const sheet = document.createElement('dialog')
  sheet.id = 'quicktagSheet'
  sheet.setAttribute('aria-labelledby','quicktagTitle')
  sheet.innerHTML = `
    <div class="row spread">
      <button id="quicktagBack" class="primary" data-at="backToWrite"></button>
      <h2 id="quicktagTitle"></h2>
      <button class="icon" data-at-tip="close"><i data-at-icon="close"></i></button>
    </div>
    <div class="stack">
      <a id="quicktagExternal" href="${SITE_URL}" target="_blank" rel="noopener noreferrer">
        <i data-at-icon="globe"></i><span></span><i data-at-icon="arrow"></i>
      </a>
      <button id="quicktagPaste" data-at="pasteCodex"></button>
      <label class="row spread"><span data-i="codexAutoSave"></span><input id="quicktagAutoSave" type="checkbox" role="switch"></label>
      <label><span data-at="paste"></span><textarea id="quicktagInput" rows="4" spellcheck="false"></textarea></label>
      <div class="cols">
        <button id="quicktagSave" class="primary"><i data-at-icon="bookmark"></i><span data-at="collect"></span></button>
        <button id="quicktagAI"><i data-at-icon="bot"></i><span data-at="ai"></span></button>
      </div>
      <button id="quicktagDraft" data-i="codexDraft"></button>
    </div>`
  for (const dialog of [draft,editor,sheet]) {
    dialog.querySelector('.icon').onclick = () => dialog.close()
    document.body.append(dialog)
  }
  for (const node of document.querySelectorAll('[data-at-icon]')) icon(node,node.dataset.atIcon)
  return {editor,draft,sheet}
}

export function initArtists({apply,notify,exportJSON,openImages}) {
  const {editor,draft,sheet} = createPanel()
  const grid = $('artistGrid')
  const board = $('mixBoard')
  const filterBar = $('artistFilters')
  let db, items = [], cloud = [], matches = [], filter = 'all', limit = 24
  let slots = []
  const mixItem = id => items.find(row => row.id === id) || cloud.find(row => row.id === id)
  const ready = openArtists().then(async database => {
    db = database
    items = await transact(db,'readonly',store => store.getAll())
    items.reverse()
    assignSyncIds(items)
    registerVaultLibrary('artists',db,restored => {
      items = restored
      assignSyncIds(items,undefined,true)
      $('artistSearch').value = ''
      selectFilter('all')
    })
    const site = localStorage.getItem('cloudArtistSite')
    if (site !== null) cloud = await cloudRecords(site)
    selectFilter(!items.length && cloud.length ? 'cloud' : 'all')
  })
  showCloud = rows => {
    cloud = rows
    const count = slots.length
    slots = slots.filter(slot => mixItem(slot.id))
    $('artistSearch').value = ''
    selectFilter(cloud.length ? 'cloud' : 'all')
    if (count && (items.length || cloud.length)) resize(count)
  }

  const dialog = $('artistSync'), auth = $('artistSyncAuth'), account = $('artistSyncAccount')
  const syncButton = $('artistSyncOpen'), syncStatus = $('artistSyncStatus')
  let session = JSON.parse(sessionStorage.getItem('artistSync.session'))
  function showSync() {
    const count = session ? t('syncCount').replace('{n}',session.item_count) : ''
    syncButton.querySelector('span').textContent = t(session ? 'syncTitle' : 'syncEntry')
    syncButton.querySelector('small').textContent = session ? session.username + ' · ' + count : ''
    auth.hidden = !!session
    account.hidden = !session
    account.querySelector('strong').textContent = session?.username ?? ''
    account.querySelector('small').textContent = count
    const merge = session && items.some(item => !item.syncOwner)
    $('artistSyncAsk').hidden = !merge
    $('artistSyncNow').textContent = t(merge ? 'syncMerge' : 'syncNow')
  }

  function signOut() {
    session = null
    sessionStorage.removeItem('artistSync.session')
    auth.reset()
    syncStatus.textContent = ''
    showSync()
  }

  async function syncAction(action) {
    if (account.inert) return
    account.inert = auth.inert = true
    syncStatus.textContent = t('syncBusy')
    try {
      await action()
      syncStatus.textContent = action === applySync ? t('syncDone') : ''
      sessionStorage.setItem('artistSync.session',JSON.stringify(session))
      showSync()
    } catch (error) {
      let key = 'syncFailed'
      if ([401,403].includes(error.status) && session) signOut()
      if (error.status === 413 || error.message === 'syncLimit') key = 'syncLimit'
      else if (error.status === 422) key = session ? 'syncInvalid' : 'syncAuth'
      else if (['syncInvalid','syncAuth','syncHint'].includes(error.message)) key = error.message
      syncStatus.textContent = error.syncHint ? error.message : t(key)
    } finally {
      account.inert = auth.inert = false
    }
  }

  async function applySync() {
    const {uid} = session
    const eligible = () => items.filter(item => !item.syncOwner || item.syncOwner === uid)
    const local = eligible()
    const sent = sorted(local.map(encodeArtistStyle))
    const synced = await syncStyles(session,sent)
    if (!synced) return
    const {rev,etag,items:accepted} = synced
    // Never overwrite a local edit, deletion or vault restore made during HTTP.
    if (!same(sent,sorted(eligible().map(encodeArtistStyle)))) throw new Error('syncFailed')
    if (!same(sent,accepted)) {
      const saved = new Map(local.map(item => [item.syncId,item]))
      const current = byId(sent), next = byId(accepted)
      const drop = local.filter(item => !next.has(item.syncId)).map(item => item.id)
      const added = []
      let stale = false
      await transact(db,'readwrite',store => {
        const read = store.getAll()
        read.onsuccess = () => {
          if (!same(read.result.reverse(),items) || !same(sent,sorted(eligible().map(encodeArtistStyle)))) {
            stale = true
            return
          }
          for (const id of drop) store.delete(id)
          for (const row of accepted) {
            if (same(row,current.get(row.i))) continue
            const value = {...saved.get(row.i),...decodeArtistStyle(row)}
            const write = store.put(value)
            write.onsuccess = () => {
              value.id = write.result
              added.push(bindSyncId(value,row.i,uid))
            }
          }
        }
        return read
      })
      if (stale) throw new Error('syncFailed')
      const changed = new Set([...drop,...added.map(item => item.id)])
      items = items.filter(item => !changed.has(item.id))
      items.push(...added)
      items.sort((a,b) => b.id-a.id)
      const count = slots.length
      slots = slots.filter(slot => mixItem(slot.id))
      if (count && (items.length || cloud.length)) resize(count)
      $('artistSearch').value = ''
      selectFilter('all')
    }
    for (const item of eligible()) item.syncOwner = uid
    assignSyncIds(items)
    localStorage.setItem(stateKey(uid),JSON.stringify({sync_base_rev:rev,sync_etag:etag,
      sync_base_snapshot:accepted,sync_tombstones:[]}))
    session.item_count = accepted.length
  }

  syncButton.onclick = async () => {
    await ready
    showSync()
    if (!account.inert) syncStatus.textContent = ''
    dialog.showModal()
  }
  dialog.onclose = () => auth.reset()
  auth.onsubmit = event => {
    event.preventDefault()
    const action = event.submitter.value
    const username = $('artistSyncUser').value.trim(), password = $('artistSyncPass').value
    return syncAction(async () => {
      if (!username) throw new Error('syncAuth')
      if (action === 'register' && (username.includes('@') || username.length > 80 || password.length < 12))
        throw new Error('syncHint')
      const user = await syncRequest('POST',action,null,{username,password})
      checkStyle(Number.isSafeInteger(user.uid) && user.uid > 0 && user.token && typeof user.username === 'string')
      session = {uid:user.uid,username:user.username,token:user.token,item_count:user.item_count}
      auth.reset()
    })
  }
  $('artistSyncNow').onclick = () => syncAction(applySync)
  $('artistSyncOut').onclick = signOut

  async function coverImage(item) {
    // Gallery styles retain a portable thumbnail even after the art is deleted.
    if (item.galleryId) {
      const [record] = await listImages({before:item.galleryId + 1,limit:1})
      if (record?.id === item.galleryId) return getImageBlob(record.id)
    }
    return (await fetch(item.cover)).blob()
  }

  function coverButton(item) {
    const preview = document.createElement('button')
    preview.type = 'button'
    preview.className = 'artist-thumb'
    preview.dataset.action = 'preview'
    preview.setAttribute('aria-label',ui('expand') + ' · ' + item.name)
    preview.setAttribute('aria-haspopup','dialog')
    const img = new Image()
    img.alt = item.name
    img.loading = 'lazy'
    img.decoding = 'async'
    img.src = item.cover
    preview.append(img)
    preview.onclick = () => {
      const covers = item.id ? matches.filter(row => row.cover) : [item]
      openImages(covers.map(row => ({
        title:row.name, thumb:row.cover, blob:() => coverImage(row)
      })),covers.findIndex(row => row.id === item.id))
    }
    return preview
  }

  function dialogCover(dialog,item,id) {
    dialog.querySelector('.artist-thumb')?.remove()
    if (item.cover) {
      const preview = coverButton(item)
      preview.id = id
      dialog.firstElementChild.after(preview)
    }
  }

  const keywords = new WeakMap()
  function searchText(item) {
    if (!keywords.has(item)) keywords.set(item,[item.name,item.text,item.prompt,item.negative,
      ...item.characters.flatMap(c => [c.prompt,c.negative])].join(' ').toLowerCase())
    return keywords.get(item)
  }
  function render() {
    const q = $('artistSearch').value.trim().toLowerCase()
    const recommended = filter === 'cloud'
    const saved = recommended && new Set(items.filter(item => item.favorite).map(signature))
    matches = (recommended ? cloud : items).filter(item =>
      (filter === 'all' || (filter === 'favorites' ? item.favorite : item.category === filter)) &&
      (!q || searchText(item).includes(q)))
    syncCards(grid,matches.slice(0,limit),item => {
      const card = document.createElement('article')
      card.className = 'artist-card'
      // Editing or starring a recommendation explicitly creates a local copy.
      const {id,...copy} = item
      const editable = recommended ? {...copy,category:'artist'} : item
      const action = recommended ? 'create' : 'edit'
      const cover = button(action,'pen',true)
      cover.dataset.action = 'edit'
      cover.dataset.artistId = id
      if (item.cover) card.append(coverButton(item))
      const name = document.createElement('strong')
      name.textContent = item.name
      cover.setAttribute('aria-label',t(action) + ' · ' + name.textContent)
      cover.append(name)
      cover.onclick = () => edit(editable)
      const starred = item.favorite || (recommended && saved.has(signature(item)))
      const favorite = button(starred ? 'unfavorite' : 'favorite',null,true)
      favorite.dataset.action = 'favorite'
      favorite.disabled = recommended && starred
      favorite.setAttribute('aria-pressed',starred)
      const star = document.createElement('span')
      star.textContent = starred ? '★' : '☆'
      favorite.append(star)
      favorite.onclick = () => {
        favorite.disabled = true
        return save({...editable, favorite:!item.favorite})
      }
      const tools = document.createElement('div')
      for (const action of ['ai','draft','mix']) {
        const b = button(action,action === 'mix' && 'plus')
        b.dataset.action = action
        b.onclick = () => {
          if (action === 'mix') addSlot(item)
          else fill(item,action)
        }
        tools.append(b)
      }
      card.append(cover,favorite,tools)
      if (item.sourceSite) {
        const source = document.createElement('small')
        source.className = 'artist-origin'
        source.textContent = (item.autoCaptured ? '⚡ ' : '') + siteById(item.sourceSite).labels[lang()]
        card.append(source)
      }
      return card
    })
    const empty = !items.length && !cloud.length
    filterBar.querySelector('[data-filter=cloud]').hidden = !cloud.length
    $('artistEmpty').hidden = empty || matches.length > 0
    $('artistWelcome').hidden = !empty
    $('artistTools').hidden = $('artistFilters').hidden = $('mixer').hidden = empty
    const open = $('openQuicktagBtn')
    open.lastElementChild.textContent = empty ? ui('artistEmptyOpen') : t('codex')
    open.firstElementChild.hidden = empty
    if (empty) $('welcomeNew').before(open)
    else $('artistWelcome').before(open)
    $('artistMore').hidden = matches.length <= limit
    $('artistMixer').disabled = empty
    if (empty) setMixer(false)
  }

  function selectFilter(key) {
    filter = key
    limit = 24
    for (const b of filterBar.children) b.setAttribute('aria-pressed',b.dataset.filter === key)
    render()
  }
  $('artistSearch').oninput = () => selectFilter(filter)
  $('welcomeNew').onclick = () => $('artistNew').click()
  $('welcomeImport').onclick = () => $('artistImport').click()
  $('artistMore').onclick = () => { limit += 24; render() }

  function translate() {
    grid.replaceChildren()
    showSync()
    for (const el of document.querySelectorAll('[data-at]')) el.textContent = t(el.dataset.at)
    for (const el of document.querySelectorAll('[data-at-tip]')) {
      el.title = t(el.dataset.atTip)
      el.setAttribute('aria-label',el.title)
    }
    $('artistSearch').placeholder = t('search')
    $('artistSites').replaceChildren(...ARTIST_SITES.map(site => {
      const pill = document.createElement('button')
      pill.dataset.site = site.id
      pill.textContent = site.labels[lang()]
      pill.onclick = () => openGallery(site,true)
      return pill
    }))
    labelSite()
    filterBar.replaceChildren()
    for (const key of ['all','favorites',...categories]) {
      const b = button(key)
      b.dataset.filter = key
      b.onclick = () => selectFilter(key)
      filterBar.append(b)
    }
    const recommended = document.createElement('button')
    recommended.textContent = ui('cloudArtists')
    recommended.dataset.filter = 'cloud'
    recommended.style.gridColumn = '1 / -1'
    recommended.onclick = () => selectFilter('cloud')
    filterBar.append(recommended)
    $('mixPreview').setAttribute('aria-label',t('mixer'))
    selectFilter(filter)
    if (slots.length) drawSlots()
  }

  async function save(item) {
    await ready
    const id = await transact(db,'readwrite',store => store.put(item))
    if (item.favorite) haptic('success')
    if (item.id) {
      const position = items.findIndex(row => row.id === id)
      const {syncId,syncOwner} = items[position]
      items[position] = bindSyncId(item,syncId,syncOwner)
      render()
    } else {
      items.unshift({...item,id})
      assignSyncIds(items,session?.uid)
      $('artistSearch').value = ''
      selectFilter('all')
    }
    if (slots.length) drawSlots()
    return id
  }

  function edit(item) {
    editor.querySelector('h2').textContent = t(item.id ? 'edit' : 'create')
    dialogCover(editor,item,'artistEditorCover')
    $('artistName').value = item.name
    choices($('artistCategory'),t('category'),categories.map(key => [key,t(key)]),item.category)
    $('artistPrompt').value = item.prompt
    $('artistNegative').value = item.negative
    $('artistStar').checked = item.favorite
    const roles = $('artistRoles')
    roles.hidden = !item.characters.length
    roles.replaceChildren()
    for (const [i,character] of item.characters.entries()) {
      const line = document.createElement('label')
      line.textContent = t('characters') + ' ' + (i + 1)
      for (const key of ['prompt','negative']) {
        const field = document.createElement('textarea')
        field.rows = 1
        field.placeholder = t(key)
        field.value = character[key]
        line.append(field)
      }
      roles.append(line)
    }
    const remove = $('artistDelete')
    remove.hidden = !item.id
    remove.textContent = t('remove')
    editor.oninput = () => { remove.textContent = t('remove') }
    remove.onclick = async () => {
      if (remove.textContent !== t('confirm')) {
        remove.textContent = t('confirm')
        return
      }
      await transact(db,'readwrite',store => store.delete(item.id))
      tombstone(item)
      items = items.filter(row => row.id !== item.id)
      assignSyncIds(items)
      const count = slots.length
      slots = slots.filter(slot => slot.id !== item.id)
      if (items.length || cloud.length) resize(count)
      editor.close()
      render()
    }
    editor.querySelector('form').onsubmit = async event => {
      event.preventDefault()
      const prompt = $('artistPrompt').value.trim()
      if (!prompt) return $('artistPrompt').focus()
      const characters = item.characters.map((c,i) => {
        const [pos,neg] = roles.children[i].querySelectorAll('textarea')
        return {...c,prompt:pos.value,negative:neg.value}
      })
      const name = $('artistName').value.trim()
      const text = prompt === item.prompt ? item.text : artistTags(prompt) || prompt
      await save({...item,name,category:$('artistCategory').value,
        favorite:$('artistStar').checked,prompt,text,negative:$('artistNegative').value,characters})
      editor.close()
      notify(t('saved'))
    }
    editor.showModal()
  }
  $('artistNew').onclick = () => edit({name:'',category:categories.includes(filter) ? filter : 'artist',
    prompt:'',negative:'',characters:[],favorite:filter === 'favorites'})

  async function saveGallery({id,title,thumb,params}) {
    const {prompt = '',negative = '',characters = []} = params
    const item = {name:title,category:'artist',galleryId:id,cover:await asDataUrl(thumb),
      prompt,text:artistTags(prompt) || prompt,negative,characters,favorite:true}
    if (!prompt.trim()) {
      edit(item)
      return false
    }
    await save(item)
    notify(t('saved'))
    return true
  }

  $('artistImportBtn').onclick = () => $('artistImport').click()
  $('artistImport').onchange = async e => {
    const [file] = e.target.files
    e.target.value = ''
    if (!file) return
    let rows
    try {
      rows = importRecords(JSON.parse(await file.text()))
    } catch {
      notify(t('invalid'))
      return
    }
    await ready
    const known = new Set(items.map(signature))
    const sources = new Set(items.flatMap(sourceKeys))
    const added = rows.filter(row => {
      if (known.has(signature(row)) || sourceKeys(row).some(key => sources.has(key))) return false
      known.add(signature(row))
      for (const key of sourceKeys(row)) sources.add(key)
      return true
    })
    if (added.length) {
      const requests = []
      await transact(db,'readwrite',store => {
        for (const row of added) requests.push(store.add(row))
        return requests.at(-1)
      })
      items.unshift(...added.map((row,i) => ({...row,id:requests[i].result})).reverse())
      assignSyncIds(items,session?.uid)
      $('artistSearch').value = ''
      selectFilter('all')
      if (slots.length) drawSlots()
    }
    notify(t('imported') + ' · ' + added.length)
  }
  $('artistExport').onclick = async () => {
    await ready
    await exportJSON(JSON.stringify(items.map(({id,galleryId,...entry}) => entry),null,2),'SHANG-styles.json')
  }

  function fill(item,mode) {
    const data = {name:item.name,prompt:item.prompt,text:item.text,negative:item.negative,characters:item.characters,cover:item.cover}
    if (mode === 'ai') return apply(data,'ai')
    draft.querySelector('h2').textContent = data.name
    dialogCover(draft,item,'artistDraftCover')
    draft.querySelector('p').textContent = data.text
    $('artistFull').hidden = !(data.prompt !== data.text || data.negative || data.characters.length)
    for (const [id,key] of [['artistAppend','append'],['artistReplace','replace'],['artistFull','full']]) {
      $(id).onclick = () => { draft.close(); apply(data,key) }
    }
    draft.showModal()
  }

  async function attachCover(id,url) {
    const cover = await quicktagThumbnail(url)
    // The user may have edited or deleted this style during the download.
    await transact(db,'readwrite',store => {
      const get = store.get(id)
      get.onsuccess = () => {
        if (get.result) store.put({...get.result,cover})
      }
      return get
    })
    const item = items.find(row => row.id === id)
    if (item) {
      item.cover = cover
      const button = grid.querySelector('[data-artist-id="' + id + '"]')
      if (button) button.before(coverButton(item))
    }
  }

  const autoSave = $('codexAutoSave')
  function setAutoSave(enabled) {
    autoSave.checked = $('quicktagAutoSave').checked = enabled
    localStorage.codexAutoSave = enabled
  }
  autoSave.checked = $('quicktagAutoSave').checked = localStorage.codexAutoSave === 'true'
  autoSave.onchange = $('quicktagAutoSave').onchange = event => setAutoSave(event.target.checked)
  window.__shangCodexAutoSave = setAutoSave

  function syncCodex(done) {
    // Only public gallery keys and UI labels may cross into the remote WebView.
    window.ShangAndroid?.syncCodexState?.(JSON.stringify({
      keys:items.filter(item => item.favorite).flatMap(sourceKeys).filter(imageKey), done, autoSave:autoSave.checked,
      save:ui('codexSave'), saved:ui('codexSaved'), draft:ui('codexDraft'),
      badge:ui('codexBadge'), badgeSaved:ui('codexBadgeSaved')
    }))
  }
  const saving = new Map()
  async function markSaved(item) {
    if (!item.favorite) await save({...item,favorite:true})
    return ui('codexSaved')
  }
  async function pickQuicktag(input,action,site,auto = false) {
    await ready
    if (action === 'save' && input.url) {
      const key = sourceKey(input.url)
      const saved = items.find(row => sourceKeys(row).includes(key))
      if (saved) return markSaved(saved)
    }
    const pick = await resolveQuicktag(input,auto)
    const [item] = importRecords({...pick,favorite:true,sourceSite:site.id,autoCaptured:auto})
    if (action === 'draft') {
      apply(item,'full')
      return ui('codexFilled')
    }
    if (action === 'save' && !item.sourceKey) item.sourceKey = await webSourceKey(site.id,item.prompt)
    const key = item.sourceKey
    const existing = items.find(row => sourceKeys(row).some(value => sourceKeys(item).includes(value)) ||
      (!row.sourceKey && !pick.preview && signature(row) === signature(item)))
    if (action === 'ai') {
      if (pick.preview) {
        try {
          item.cover = existing?.cover || await quicktagThumbnail(pick.preview)
        } catch {
          fill(item,'ai')
          return ui('codexTextOnly')
        }
      }
      fill(item,'ai')
    } else {
      if (existing) return markSaved(existing)
      if (saving.has(key)) return saving.get(key)
      const task = save(item).then(id => {
        if (pick.preview) attachCover(id,pick.preview).catch(() => notify(t('noCover')))
        return t(pick.unverified ? 'unverified' : auto ? 'autoSaved' : 'collected')
      }).finally(() => saving.delete(key))
      saving.set(key,task)
      return task
    }
    return t(pick.unverified ? 'unverified' : 'attached')
  }

  const paste = $('quicktagPaste')
  const external = $('quicktagExternal')
  const input = $('quicktagInput')
  let hidePaste, lastAuto, currentSite = ARTIST_SITES[0]
  function labelSite() {
    const name = currentSite.labels[lang()]
    $('quicktagTitle').textContent = name
    external.href = currentSite.url
    external.querySelector('span').textContent = t('website').replace('{site}',name)
  }
  function openSheet() {
    clearTimeout(hidePaste)
    labelSite()
    external.after(paste)
    paste.hidden = false
    sheet.showModal()
  }
  async function openGallery(site,launch) {
    currentSite = site
    if (window.ShangAndroid?.openCodexBrowser) {
      await ready
      syncCodex()
      window.ShangAndroid.openCodexBrowser(site.url)
    } else {
      openSheet()
      if (launch) external.click()
    }
  }
  $('openQuicktagBtn').onclick = $('quicktagShortcut').onclick = () => openGallery(ARTIST_SITES[0],false)
  $('quicktagBack').onclick = () => {
    sheet.close()
    document.querySelector('nav [data-page="write"]').click()
  }
  // The preview can only read a copy after the user returns to the local tab.
  // Arm a single opt-in read, never a page-wide clipboard watcher.
  function onGalleryReturn() {
    if (sheet.open && autoSave.checked && !input.value) readPaste(true)
  }
  sheet.onclose = () => {
    if (!sheet.open) window.removeEventListener('focus',onGalleryReturn)
  }
  external.onclick = event => {
    event.preventDefault()
    if (window.ShangAndroid?.openCodexBrowser) {
      sheet.close()
      return openGallery(currentSite,true)
    }
    if (lastAuto === input.value) input.value = ''
    if (autoSave.checked) window.addEventListener('focus',onGalleryReturn,{once:true})
    window.open(currentSite.url,'_blank','noopener,noreferrer')
  }
  window.__shangCodexReturn = site => {
    if (sheet.open) return
    const origin = siteById(site)
    if (origin) currentSite = origin
    document.body.append(paste)
    paste.hidden = false
    clearTimeout(hidePaste)
    hidePaste = setTimeout(() => paste.hidden = true, 12000)
  }
  async function acceptPaste(text,site,fromFocus) {
    try {
      const entry = parseArtistText(text,fromFocus)
      input.value = text.trim()
      if (autoSave.checked && !entry.url) {
        notify(await pickQuicktag(entry,'save',site,true))
        lastAuto = text.trim()
      }
    } catch {
      notify(t('noEntry'))
    }
  }
  paste.onclick = () => readPaste(false)
  async function readPaste(fromFocus) {
    if (!sheet.open) openSheet()
    const site = currentSite
    let text
    try {
      text = window.ShangAndroid?.readCodexClipboard
        ? window.ShangAndroid.readCodexClipboard() : await navigator.clipboard.readText()
    } catch {
      return notify(t('pasteManually'))
    }
    if (!sheet.open || currentSite !== site || (fromFocus && (!autoSave.checked || input.value))) return
    if (!text?.trim()) return notify(t('pasteManually'))
    await acceptPaste(text,site,fromFocus)
  }
  input.onpaste = event => {
    if (!autoSave.checked || (input.value && input.selectionEnd - input.selectionStart !== input.value.length)) return
    event.preventDefault()
    acceptPaste(event.clipboardData.getData('text/plain'),currentSite,false)
  }
  window.__shangCodexPick = async json => {
    let message,entry
    const pick = JSON.parse(json)
    if (pick.auto && (!autoSave.checked || pick.action !== 'save' || typeof pick.clipboard !== 'string')) return
    if (pick.action !== 'save') notify(t('reading'))
    try {
      if (!['save','ai','draft'].includes(pick.action)) throw new Error('Invalid QuickTag action')
      const site = pick.site === undefined ? currentSite : siteById(pick.site)
      if (!site) throw new Error('Unknown artist gallery')
      entry = pick.clipboard === undefined ? pick : parseArtistText(pick.clipboard,pick.auto)
      message = await pickQuicktag(entry,pick.action,site,pick.auto)
    } catch {
      // The native clipboard can also report plain site labels, not just tags.
      if (pick.auto && !entry) return
      message = t('noEntry')
    }
    if (pick.action === 'save') syncCodex(typeof pick.url === 'string' ? pick.url.split('?')[0] : '')
    if (pick.action === 'save' && window.ShangAndroid?.showCodexToast) window.ShangAndroid.showCodexToast(message)
    else notify(message)
  }
  for (const [id,action] of [['quicktagSave','save'],['quicktagAI','ai'],['quicktagDraft','draft']]) {
    $(id).onclick = async () => {
      $('quicktagSave').disabled = $('quicktagAI').disabled = $('quicktagDraft').disabled = true
      notify(t('reading'))
      try {
        const message = await pickQuicktag(input.value,action,currentSite)
        sheet.close()
        input.value = ''
        notify(message)
      } catch {
        notify(t('noEntry'))
      } finally {
        $('quicktagSave').disabled = $('quicktagAI').disabled = $('quicktagDraft').disabled = false
      }
    }
  }

  function setMixer(open) {
    board.hidden = !open
    $('artistMixer').setAttribute('aria-expanded',open)
    if (open && !slots.length) resize(2)
  }
  function randomId(exclude) {
    const choices = filter === 'cloud' || !items.length ? cloud : items
    const remaining = choices.filter(row => !exclude.has(row.id))
    const pool = remaining.length ? remaining : choices
    return pool[Math.floor(Math.random() * pool.length)].id
  }
  function resize(n) {
    slots.length = Math.min(slots.length,n)
    while (slots.length < n) {
      slots.push({id:randomId(new Set(slots.map(s => s.id))),weight:1,locked:false})
    }
    drawSlots()
  }
  function addSlot(item) {
    if (slots.length === 5) {
      const available = slots.findIndex(s => !s.locked)
      if (available < 0) return notify(t('locked'))
      slots.splice(available,1)
    }
    slots.push({id:item.id,weight:1,locked:false})
    resize(Math.max(slots.length,2))
    setMixer(true)
    $('mixer').scrollIntoView({block:'nearest'})
  }
  function preview() {
    const parts = slots.map(slot => {
      const text = mixItem(slot.id).text
      const raw = $('mixBan').checked ? text.split(/[,，]/)
        .filter(tag => !/^\s*-3(?:\.0+)?::artist collaboration::\s*$/i.test(tag)).join(',') : text
      if (!raw.trim()) return ''
      // Scale one existing weighted span directly, without adding another pair of delimiters.
      const outer = /^([-+]?(?:\d*\.)?\d+)::((?:(?!::).)+)::$/.exec(raw)
      if (outer) return (slot.weight * Number(outer[1])).toFixed(2) + '::' + outer[2] + '::'
      return slot.weight.toFixed(2) + '::' + raw + '::'
    }).filter(Boolean)
    if ($('mixBan').checked) parts.push(fusion)
    $('mixPreview').value = parts.join(', ')
  }
  function drawSlots() {
    choices($('mixCount'),t('count'),[2,3,4,5].map(n => [n,n + ' ' + t('count')]),slots.length,resize)
    const fragment = document.createDocumentFragment()
    for (const [i,slot] of slots.entries()) {
      const line = document.createElement('div')
      line.className = 'mix-slot'
      const group = document.createElement('div')
      const selected = mixItem(slot.id)
      const ordered = [selected,...items.filter(item => item !== selected),...cloud.filter(item => item !== selected)]
      choices(group,t('mixer') + ' ' + (i + 1),ordered.map(item => [item.id,item.name]),slot.id,id => {
        slot.id = id
        preview()
      })
      const weight = document.createElement('input')
      Object.assign(weight,{type:'range',min:0.1,max:2.5,step:0.01,value:slot.weight})
      paintRange(weight)
      weight.setAttribute('aria-label',t('weight') + ' ' + (i + 1))
      const value = document.createElement('output')
      value.value = slot.weight.toFixed(2)
      weight.oninput = () => {
        paintRange(weight)
        slot.weight = weight.valueAsNumber
        value.value = slot.weight.toFixed(2)
        preview()
      }
      const lock = button(slot.locked ? 'unlock' : 'lock',slot.locked ? 'lock' : 'unlock',true)
      lock.className = 'mix-lock'
      lock.setAttribute('aria-pressed',slot.locked)
      lock.onclick = () => { slot.locked = !slot.locked; drawSlots() }
      if (slot.locked) for (const node of group.children) node.disabled = true
      weight.disabled = slot.locked
      line.append(group,weight,value,lock)
      fragment.append(line)
    }
    $('mixSlots').replaceChildren(fragment)
    preview()
  }
  $('artistMixer').onclick = () => setMixer(board.hidden)
  $('mixBan').onchange = preview
  $('mixShuffle').onclick = () => {
    const exclude = new Set(slots.filter(s => s.locked).map(s => s.id))
    for (const slot of slots) {
      if (!slot.locked) {
        slot.id = randomId(exclude)
        exclude.add(slot.id)
      }
    }
    drawSlots()
  }
  $('mixWeights').onclick = () => {
    for (const slot of slots) if (!slot.locked) slot.weight = (10 + Math.floor(Math.random() * 241)) / 100
    drawSlots()
  }
  function mix() {
    const prompt = $('mixPreview').value
    const first = mixItem(slots[0].id)
    return {name:'Mix · ' + first.name + ' × ' + slots.length,category:'style',cover:first.cover,
      prompt,text:prompt,negative:'',characters:[],favorite:true}
  }
  $('mixAI').onclick = () => fill(mix(),'ai')
  $('mixDraft').onclick = () => fill(mix(),'draft')
  $('mixSave').onclick = async () => {
    await save(mix())
    notify(t('saved'))
  }
  return {saveGallery,translate,ready}
}
