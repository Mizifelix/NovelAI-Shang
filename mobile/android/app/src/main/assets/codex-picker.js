// Evaluated only in the top document of the isolated QuickTag WebView.
({ nonce, origin, dark, save, ai, toggle }) => {
  if (top !== window || location.origin !== origin || document.getElementById('shangCodexBar')) return
  const sample = /^https:\/\/(?:assets\.quicktagcloud\.com\/(?:images|cards|originals)\/[\w-]{1,80}\/[\w.-]{1,160}|(?:novelai-strings\.quicktagcloud\.com\/community\/(?:img|protected-img)|novelai\.quicktagcloud\.com\/r2\/community\/(?:img|protected-img))\/[\w-]+\/[\w.-]+|prompt-vault-gallery\.pages\.dev\/images\/[\w-]{1,160}|pub-a66b6b5ffa0d44a89eb7dd6fa1070b58\.r2\.dev\/images\/strings\/[\w.-]+)\.(?:jpe?g|png|webp)(?:\?[^#\s]*)?$/
  const zoom = '[data-zoom],[aria-label*="放大"],[aria-label*="zoom" i],[title*="放大"],[title*="zoom" i],button[class*="zoom" i],.zoom-btn'
  const entry = '[data-artist],[data-prompt],[data-positive],[data-tags],[data-tag],[role="option"],.tag,.tag-item,code'
  const host = document.createElement('div')
  host.id = 'shangCodexBar'
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;bottom:12px;left:50%;transform:translateX(-50%);pointer-events:none;display:none;gap:6px'
  const bar = host.attachShadow({ mode: 'open' })
  document.documentElement.append(host)
  let pick
  function button(action, label) {
    const node = document.createElement('button')
    node.type = 'button'
    node.dataset.action = action
    node.textContent = label
    node.style.cssText = 'pointer-events:auto;min-width:44px;height:44px;padding:0 12px;border-radius:12px;white-space:nowrap;font:600 13px system-ui;border:1px solid #8882;box-shadow:0 1px 2px #0001,0 6px 20px #0002'
    const primary = action === 'save'
    node.style.background = primary ? (dark ? '#F5F5F7' : '#141416') : (dark ? '#121216' : '#FFFFFF')
    node.style.color = primary ? (dark ? '#09090B' : '#FFFFFF') : (dark ? '#F5F5F7' : '#111113')
    node.addEventListener('click', event => {
      event.stopPropagation()
      if (!event.isTrusted) return
      if (action === 'toggle') {
        favorite.hidden = fill.hidden = !favorite.hidden
        node.setAttribute('aria-expanded', String(!favorite.hidden))
        node.firstChild.style.transform = favorite.hidden ? 'rotate(180deg)' : 'none'
        place()
      } else {
        window.ShangCodex.sendPick(JSON.stringify({ nonce, action, ...pick }))
      }
    })
    bar.append(node)
    return node
  }
  const favorite = button('save', save)
  const fill = button('ai', ai)
  const fold = button('toggle', '')
  fold.setAttribute('aria-label', toggle)
  fold.setAttribute('aria-expanded', 'true')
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

  // Keep blank spaces touch-through. Move the buttons above a nearby zoom control,
  // including controls inserted by a gallery lightbox after the original tap.
  let frame = 0
  const visible = new Set()
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) visible.add(target)
      else visible.delete(target)
    }
    place()
  })
  function place() {
    if (!pick || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const rect = host.getBoundingClientRect()
      let bottom = 12
      const boxes = [...visible].map(node => node.getBoundingClientRect())
        .filter(r => r.width && r.height <= 88 && r.right > rect.left && r.left < rect.right)
        .sort((a,b) => b.bottom - a.bottom)
      for (const r of boxes) {
        const y = innerHeight - bottom
        if (r.top < y && r.bottom > y - rect.height) bottom = innerHeight - r.top + 6
      }
      host.style.bottom = bottom + 'px'
    })
  }
  document.addEventListener('scroll', place, { capture: true, passive: true })
  window.addEventListener('resize', place)
  function watch(node) {
    if (node.isConnected) observer.observe(node)
    else {
      observer.unobserve(node)
      visible.delete(node)
    }
  }
  for (const node of document.querySelectorAll(zoom)) watch(node)
  new MutationObserver(changes => {
    for (const change of changes) {
      for (const node of [...change.addedNodes, ...change.removedNodes]) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue
        if (node.matches(zoom)) watch(node)
        for (const child of node.querySelectorAll(zoom)) watch(child)
      }
    }
    place()
  }).observe(document.body, { childList: true, subtree: true })

  document.addEventListener('click', event => {
    const el = event.target
    if (!event.isTrusted || el === host || (el.tagName !== 'IMG' && el.closest(zoom))) return
    const word = el.closest(entry)
    const card = el.closest('article,figure,[data-entry],.card,.entry,li') || word
    const image = el.closest('img') ||
      document.elementsFromPoint(event.clientX,event.clientY).find(node => node.tagName === 'IMG') ||
      card?.querySelector('img')
    const url = [image?.currentSrc, image?.src, image?.dataset.src, el.closest('a')?.href]
      .find(src => sample.test(src)) || ''
    if (!url && !word) return
    const data = { ...card?.dataset, ...word?.dataset, ...image?.dataset }
    let characters = []
    if (data.characters) {
      try {
        characters = JSON.parse(data.characters)
      } catch (error) {
        console.warn('Invalid QuickTag character data', error.message)
      }
    }
    pick = {
      url, title: data.title || image?.alt || card?.querySelector('figcaption,h2,h3')?.textContent.trim() || '',
      artist: data.artist || '', negative: data.negative || data.uc || '', characters,
      prompt: data.prompt || data.positive || data.tags || data.tag || (!url && !data.artist ? word.textContent.trim() : '')
    }
    host.style.display = 'flex'
    place()
  }, true)
}
