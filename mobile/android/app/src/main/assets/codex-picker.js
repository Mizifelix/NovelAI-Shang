// Evaluated only in the top document of the isolated gallery WebView.
({ nonce, origin, site, dark, back, saving, ai, toggle, state }) => {
  if (top !== window || location.origin !== origin || document.getElementById('shangCodexBar')) return
  const sample = /^https:\/\/(?:assets\.quicktagcloud\.com\/(?:images|cards|originals)\/[\w-]{1,80}\/[\w.-]{1,160}|(?:novelai-strings\.quicktagcloud\.com\/community\/(?:img|protected-img)|novelai\.quicktagcloud\.com\/r2\/community\/(?:img|protected-img))\/[\w-]+\/[\w.-]+|prompt-vault-gallery\.pages\.dev\/images\/[\w-]{1,160}|pub-a66b6b5ffa0d44a89eb7dd6fa1070b58\.r2\.dev\/images\/strings\/[\w.-]+)\.(?:jpe?g|png|webp)(?:\?[^#\s]*)?$/
  const zoom = '[data-zoom],[aria-label*="放大"],[aria-label*="zoom" i],[title*="放大"],[title*="zoom" i],button[class*="zoom" i],.zoom-btn'
  const prompts = '[data-prompt],[data-positive],[data-clipboard-text],[data-copy],.prompt,.tags,pre,code,textarea[readonly]'
  const entry = prompts + ',[data-artist],[data-tags],[data-tag],[role="option"],.tag,.tag-item,.tag-name,.artist-name'
  const { save, saved, draft, badge, badgeSaved } = state
  let autoSave = state.autoSave
  let keys = new Set(state.keys)
  const pending = new Set()
  let pick, frame = 0

  // Mirrors quicktag-client.js sourceKey after sample has validated the URL.
  function keyOf(url) {
    if (!url) return ''
    const { hostname, pathname } = new URL(url)
    if (hostname === 'assets.quicktagcloud.com') return 'codex:' + pathname.split('/').slice(2).join('/')
    if (hostname === 'prompt-vault-gallery.pages.dev') return 'external:' + pathname.slice(1)
    return 'community:' + pathname.replace(/^\/(?:r2\/)?community\/(?:protected-)?img\/|^\/images\//,'')
      .replace(/(?:\.(?:preview-q80|orig))?\.(?:webp|png|jpe?g)$/i,'')
  }
  const cardSelector = 'article,figure,[data-entry],.card,.entry,li,tr,.gallery-item,[class$="-card"],[role=dialog],dialog'
  const privateField = 'input[type=password],input[type=email],[autocomplete=one-time-code],[name*="token" i],[name*="password" i],[name*="api_key" i]'
  const artistTag = name => 'artist:' + name.trim().replace(/^artist:\s*/i,'')
  const artistSite = site === 'tags_gallery' || site === 'taste_universe'
  const bareArtist = /^[a-z\d][\w .'()+!-]{0,96}$/i
  function imageUrl(image, el = image) {
    return [image?.currentSrc, image?.src, image?.dataset.src, image?.dataset.original, el.closest('a')?.href]
      .find(src => sample.test(src)) || ''
  }
  function read(el, image, url) {
    const card = image?.closest(cardSelector) || el.closest(cardSelector) || el.closest(entry)
    let word = el.closest(entry) || card?.querySelector(entry)
    // Starlight displays an example and its code in adjacent Markdown blocks.
    if (site === 'nai_bot' && image && !url) {
      let block = image.closest('p,figure') || image
      for (let i = 0; i < 4 && (block = block.nextElementSibling); i++) {
        if (block.matches('h1,h2,h3,h4,img') || block.querySelector('img')) break
        const code = block.matches(prompts) ? block : block.querySelector(prompts)
        if (code) { word = code; break }
      }
    }
    if (word?.closest(privateField)) return
    const data = { ...card?.dataset, ...word?.dataset, ...image?.dataset }
    const title = data.title || image?.alt || card?.querySelector('figcaption,h2,h3,.title')?.textContent.trim() || ''
    let artist = data.artist || ''
    let prompt = data.rawTag || data.prompt || data.positive || data.tags || data.tag || data.clipboardText || data.copy ||
      (!url && !artist && word ? (word.value || word.textContent).trim() : '')
    if (site === 'taste_universe' && card && !data.prompt && !data.positive) {
      const artists = Array.from(card.querySelectorAll('[data-artist],.artist-name'))
      if (artists.length) {
        artist = prompt = artists.map(node => {
          const tag = artistTag(node.dataset.artist || node.textContent)
          const weight = node.dataset.weight || node.parentElement.querySelector('input[type=range],input[type=number]')?.value
          return weight && Number(weight) !== 1 ? weight + '::' + tag + '::' : tag
        }).join(', ')
      }
    }
    if (artistSite && !url) {
      const name = artist || prompt || title.match(/「([^」]+)」/)?.[1] || title.split(/\s+[—·]\s+/)[0]
      if (bareArtist.test(name)) {
        artist = artistTag(name)
        if (!prompt || prompt === name) prompt = artist
      }
    }
    if (!url && !prompt && !artist) return
    const parts = prompt.split(/\n\s*(?:negative(?: prompt)?|反面|负面(?:提示词)?)\s*[:：]\s*/i)
    const negative = parts[1] || data.negative || data.uc || card?.querySelector('.negative,.uc')?.textContent.trim() || ''
    let characters = []
    const roles = data.characters || data.characterPrompts
    if (roles) {
      try {
        characters = JSON.parse(roles)
      } catch (error) {
        console.warn('Invalid QuickTag character data', error.message)
      }
    }
    return { url, title, artist, negative, characters, prompt:parts[0].trim() }
  }
  function send(action, selection) {
    const key = keyOf(selection.url)
    if (action === 'save') {
      if (keys.has(key) || pending.has(key)) return
      pending.add(key)
    }
    window.ShangCodex.sendPick(JSON.stringify({ nonce, action, ...selection }))
    refresh()
  }
  window.__shangCodexSync = ({ keys: current, done, autoSave: enabled }) => {
    autoSave = enabled
    keys = new Set(current)
    pending.delete(keyOf(done))
    refresh()
  }

  const host = document.createElement('div')
  host.id = 'shangCodexBar'
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;bottom:12px;left:50%;transform:translateX(-50%);pointer-events:none;display:flex;gap:6px;width:max-content;max-width:calc(100vw - 12px);flex-wrap:wrap;justify-content:center;align-items:center'
  const bar = host.attachShadow({ mode: 'open' })
  // Anchor badges to the visible image rectangles, not recycled card containers.
  // A separate layer avoids modifying the site's layout or nesting buttons in links.
  const layer = document.createElement('div')
  layer.id = 'shangCodexBadges'
  layer.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483645;pointer-events:none'
  const corners = layer.attachShadow({ mode:'open' })
  document.documentElement.append(layer,host)

  const surface = dark ? '#201C18' : '#FFFDF9'
  const ink = dark ? '#F4EFE7' : '#1E1A17'
  const primary = dark ? '#F2EAE0' : '#231D18'
  const inverse = dark ? '#161310' : '#FFFFFF'
  const shadow = '0 1px 2px #231D181C,0 5px 18px #231D1826'
  function collapse(collapsed) {
    favorite.hidden = fill.hidden = apply.hidden = collapsed || !pick
    close.hidden = collapsed
    fold.setAttribute('aria-expanded', String(!collapsed))
    arrow.style.display = collapsed ? 'none' : 'inline'
    fold.style.background = collapsed ? 'radial-gradient(circle,#FFFDF9 3px,#96642D 4px 10px,#FFFDF999 11px,transparent 12px)' : surface
    fold.style.boxShadow = collapsed ? 'none' : shadow
    fold.style.borderColor = collapsed ? 'transparent' : '#C291524D'
    refresh()
  }
  function button(action, label, image) {
    const node = document.createElement('button')
    node.type = 'button'
    node.dataset.action = action
    node.textContent = label
    node.style.cssText = 'pointer-events:auto;touch-action:manipulation;min-width:44px;height:44px;padding:0 11px;border-radius:24px;white-space:nowrap;font:600 13px system-ui;border:1px solid #C291524D'
    node.style.boxShadow = shadow
    node.style.background = action === 'back' ? primary : surface
    node.style.color = action === 'back' ? inverse : ink
    node.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      if (!event.isTrusted) return
      if (image) {
        const url = imageUrl(image)
        if (url && keyOf(url) === node.dataset.key) send('save', read(image,image,url))
        return
      }
      if (action === 'toggle') return collapse(!close.hidden)
      if (action === 'back') return window.ShangCodex.closeBrowser(nonce)
      send(action, pick)
    })
    if (image) {
      node.style.cssText += ';position:absolute;height:40px;padding:0;font-size:12px'
      corners.append(node)
    } else bar.append(node)
    return node
  }
  function mark(node,key,small) {
    const collected = keys.has(key)
    const busy = pending.has(key)
    node.dataset.key = key
    node.setAttribute('aria-pressed',String(collected))
    node.setAttribute('aria-busy',String(busy))
    node.textContent = collected ? (small ? badgeSaved : saved) : busy ? (small ? '…' : saving) : (small ? badge : save)
    node.style.background = collected ? '#F2CF93' : small ? surface : primary
    node.style.color = collected ? '#4E3012' : small ? (dark ? '#D7A764' : '#96642D') : inverse
  }
  const favorite = button('save', save)
  const fill = button('ai', ai)
  const apply = button('draft', draft)
  const close = button('back', back)
  const fold = button('toggle', '')
  fold.style.padding = '0'
  fold.setAttribute('aria-label', toggle)
  const ns = 'http://www.w3.org/2000/svg'
  const arrow = document.createElementNS(ns, 'svg')
  arrow.setAttribute('width', '18')
  arrow.setAttribute('height', '18')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', 'M3 6l6 6 6-6')
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', '1.5')
  arrow.append(path)
  fold.append(arrow)

  const visible = new Set()
  const badges = new Map()
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) visible.add(target)
      else visible.delete(target)
    }
    place()
  })
  function refresh() {
    if (pick) mark(favorite,keyOf(pick.url),false)
    for (const node of badges.values()) mark(node,node.dataset.key,true)
    place()
  }
  function place() {
    if (!frame) frame = requestAnimationFrame(layout)
  }
  function layout() {
    frame = 0
    // A native modal is painted above even the highest fixed z-index.
    const parent = document.querySelector('dialog[open]') || document.documentElement
    if (host.parentNode !== parent) parent.append(layer,host)
    const rect = host.getBoundingClientRect()
    const controls = [], images = []
    for (const node of visible) {
      const r = node.getBoundingClientRect()
      if (!r.width || !r.height) continue
      if (node.tagName === 'IMG') images.push([node,r])
      else if (r.height <= 88) controls.push(r)
    }
    // Leave zoom buttons and the spaces between floating controls touchable.
    let bottom = 12
    for (const r of controls.sort((a,b) => b.bottom - a.bottom)) {
      const y = innerHeight - bottom
      if (r.right > rect.left && r.left < rect.right && r.top < y && r.bottom > y - rect.height) {
        bottom = innerHeight - r.top + 6
      }
    }
    host.style.bottom = bottom + 'px'
    controls.push(host.getBoundingClientRect())
    const live = new Map()
    for (const [image,r] of images) {
      const url = imageUrl(image)
      if (!url) continue
      const width = Math.min(68,r.width-6)
      const left = Math.max(0,r.left) + 3, right = Math.min(innerWidth,r.right) - width - 3
      const top = Math.max(0,r.top) + 3, base = Math.min(innerHeight,r.bottom) - 43
      if (width < 56 || left > right || top > base) continue
      const pos = [[right,top],[right,base],[left,top],[left,base]].find(([x,y]) =>
        !controls.some(b => b.left < x+width && b.right > x && b.bottom > y && b.top < y+40) &&
        document.elementsFromPoint(x+width/2,y+20).find(el => el.tagName === 'IMG') === image)
      if (!pos) continue
      const [x,y] = pos
      controls.push({left:x,top:y,right:x+width,bottom:y+40})
      live.set(image,{x,y,width,key:keyOf(url)})
    }
    // Do all hit testing before inserting or moving any badges.
    for (const [image,{x,y,width,key}] of live) {
      const node = badges.get(image) || button('badge',badge,image)
      if (node.dataset.key !== key) mark(node,key,true)
      node.style.width = width + 'px'
      node.style.left = x + 'px'
      node.style.top = y + 'px'
      badges.set(image,node)
    }
    for (const [image,node] of badges) {
      if (!live.has(image)) {
        node.remove()
        badges.delete(image)
      }
    }
  }
  document.addEventListener('scroll', place, { capture: true, passive: true })
  document.addEventListener('load', place, true)
  window.addEventListener('resize', place)
  const targets = 'img,' + zoom
  function watch(node) {
    if (node.isConnected && node.matches(targets)) {
      observer.observe(node)
      const r = node.getBoundingClientRect()
      if (r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) {
        visible.add(node)
      }
    } else {
      observer.unobserve(node)
      visible.delete(node)
    }
  }
  for (const node of document.querySelectorAll(targets)) watch(node)
  new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === 'attributes') watch(change.target)
      for (const node of [...change.addedNodes, ...change.removedNodes]) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue
        if (node.matches(targets)) watch(node)
        for (const child of node.querySelectorAll(targets)) watch(child)
      }
    }
    place()
  }).observe(document.documentElement, { childList:true, subtree:true,
    attributeFilter:['src','srcset','data-src','data-original','data-zoom','aria-label','title','href','open'] })
  collapse(false)

  // Observe this page's copy actions only. The native listener also covers
  // selection menus and site code that cached writeText before injection.
  function copied(value) {
    if (!autoSave || !value || document.activeElement?.matches(privateField)) return
    let clipboard = value.trim()
    if (!clipboard || clipboard.length > 32000) return
    if (artistSite && bareArtist.test(clipboard) && pick?.artist === artistTag(clipboard)) clipboard = pick.artist
    window.ShangCodex.sendPick(JSON.stringify({nonce,action:'save',clipboard,auto:true}))
  }
  document.addEventListener('copy', event => {
    if (!event.isTrusted || event.target.closest?.(privateField)) return
    copied(event.clipboardData?.getData('text/plain') || (!event.defaultPrevented && String(getSelection())))
  })
  if (navigator.clipboard?.writeText) {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard)
    navigator.clipboard.writeText = async text => {
      await write(text)
      copied(String(text))
    }
  }

  document.addEventListener('click', event => {
    const el = event.target
    if (!event.isTrusted || el === host || el === layer || (el.tagName !== 'IMG' && el.closest(zoom))) return
    const word = el.closest(entry)
    const image = el.closest('img') ||
      document.elementsFromPoint(event.clientX,event.clientY).find(node => node.tagName === 'IMG') ||
      (el.closest(cardSelector) || word)?.querySelector('img')
    const url = imageUrl(image,el)
    if (!url && !word && !image && !el.closest(cardSelector)) return
    const selection = read(el,image,url)
    if (!selection) return
    pick = selection
    collapse(false)
  }, true)
}
