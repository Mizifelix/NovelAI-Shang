import { icon } from './icons.js'

const pill = '#folder button[data-value]:not([data-value=""])'
const row = '#folderRows [data-folder-name]'
const tile = '#gallery:not([data-choosing]) .tile'
const folderName = node => node.dataset.folderName ?? node.dataset.value

export function setupGalleryDrag({t,haptic,folders,ids,drop,reorder}) {
  const zones = document.querySelector('#galleryDropZones')
  const manager = document.querySelector('#folderManagerDialog')
  let drag

  function showZones() {
    const heading = document.createElement('h2')
    heading.textContent = t('dropHeading')
    const grid = document.createElement('div')
    for (const [name,count] of [...folders(),[null]]) {
      const card = document.createElement('div')
      const label = document.createElement('span')
      if (name === null) {
        card.dataset.dropNew = ''
        label.textContent = t('dropNew')
      } else {
        card.dataset.dropFolder = name
        label.textContent = name || t('unfiled')
        const total = document.createElement('small')
        total.textContent = count
        icon(card,name ? 'folder' : 'image')
        card.append(total)
      }
      card.append(label)
      grid.append(card)
    }
    zones.replaceChildren(heading,grid)
    zones.hidden = false
    return grid
  }

  function follow(d) {
    const {x,y} = d
    const center = Math.min(innerWidth-d.half,Math.max(d.half,x))
    // At the top, dock just below the grid rather than covering a destination.
    const top = d.image ? Math.max(d.floor,y-d.lift) : y < d.lift ? y+14 : y-d.lift
    d.ghost.style.transform = 'translate3d('+center+'px,'+top+'px,0) translateX(-50%)'
  }

  function activate() {
    const d = drag
    if (!d.source.isConnected) return cancel()
    clearTimeout(d.timer)
    if (d.start.isTrusted) d.source.setPointerCapture(d.start.pointerId)
    document.dispatchEvent(new Event('gallerydragstart'))
    haptic('tick')
    document.documentElement.classList.add('gallery-dragging')
    d.source.classList.add('drag-source')
    d.ghost = document.createElement('div')
    d.ghost.setAttribute('aria-hidden','true')
    if (d.image) {
      d.ids = ids(Number(d.source.dataset.id))
      d.ghost.className = 'gallery-drag-card'
      const thumb = new Image()
      thumb.src = d.source.querySelector('img').src
      d.ghost.append(thumb)
      if (d.ids.length > 1) {
        const count = document.createElement('b')
        count.textContent = t('dragCount').replace('{n}',d.ids.length)
        d.ghost.append(count)
      }
      d.scroll = showZones()
    } else {
      d.ghost.className = 'gallery-drag-folder'
      d.ghost.textContent = folderName(d.source)
      d.scroll = d.across ? d.source.parentNode : manager
    }
    const host = d.scroll === manager ? manager : document.body
    host.append(d.ghost)
    d.lift = d.ghost.offsetHeight + 16
    d.half = d.ghost.offsetWidth/2 + 12
    if (d.image) d.floor = zones.offsetTop + zones.offsetHeight + 14
    follow(d)
  }

  function aim(d) {
    const hit = document.elementFromPoint(d.x,d.y)
    const target = hit?.closest(d.image ? '[data-drop-folder],[data-drop-new]' : d.across ? pill : row)
    let mark = 'drop-hover'
    if (target && !d.image) {
      const box = target.getBoundingClientRect()
      const offset = d.across ? d.x-box.left-box.width/2 : d.y-box.top-box.height/2
      const following = d.source.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING
      mark = (Math.abs(offset) < 3 ? following : offset > 0) ? 'insert-after' : 'insert-before'
    }
    if (target === d.target && mark === d.mark) return
    d.target?.classList.remove(d.mark)
    d.target = target
    d.mark = mark
    if (target && target !== d.source) {
      target.classList.add(mark)
      haptic('tick')
    }
  }

  // Keep distant folders reachable without lifting the finger.
  function moveFrame(d) {
    d.frame = 0
    const area = d.scroll
    const box = area.getBoundingClientRect()
    const x = d.x-box.left, y = d.y-box.top
    const at = d.across ? x : y
    const end = d.across ? box.width : box.height
    const key = d.across ? 'scrollLeft' : 'scrollTop'
    const before = area[key]
    const max = d.across ? area.scrollWidth-area.clientWidth : area.scrollHeight-area.clientHeight
    aim(d)
    follow(d)
    if (x < 0 || y < 0 || x > box.width || y > box.height) return
    if (at < 25 && before > 0) area[key] = before - 7
    else if (at >= 25 && end-at < 25 && before + 0.5 < max) area[key] = before + 7
    else return
    d.frame = requestAnimationFrame(() => moveFrame(d))
  }

  function cancel() {
    const d = drag
    if (!d) return
    drag = null
    clearTimeout(d.timer)
    if (!d.ghost) return
    cancelAnimationFrame(d.frame)
    d.ghost.remove()
    d.source.classList.remove('drag-source')
    d.target?.classList.remove(d.mark)
    document.documentElement.classList.remove('gallery-dragging')
    if (d.image) {
      zones.hidden = true
      zones.replaceChildren()
    }
  }

  document.addEventListener('pointerdown',e => {
    if (drag) return cancel()
    if (e.button !== 0 || e.target.closest('.tile-action')) return
    const grip = e.target.closest('.folder-grip')
    const source = grip ? grip.closest(row) : e.target.closest(tile+','+pill)
    if (!source) return
    drag = {
      source, start:e, x:e.clientX, y:e.clientY, image:source.matches(tile), across:source.matches(pill),
      hold:!grip && e.pointerType !== 'mouse'
    }
    drag.timer = setTimeout(activate,260)
  },{passive:true})
  document.addEventListener('pointermove',e => {
    const d = drag
    if (!d || d.start.pointerId !== e.pointerId) return
    if (!d.source.isConnected) return cancel()
    d.x = e.clientX
    d.y = e.clientY
    const distance = Math.hypot(d.x-d.start.clientX,d.y-d.start.clientY)
    if (!d.ghost) {
      if (d.hold) {
        if (distance > 8) cancel()
        return
      }
      if (distance < 4) return
      activate()
    }
    if (!d.moved && distance < (d.hold ? 8 : 4)) return
    d.moved = true
    if (!d.frame) d.frame = requestAnimationFrame(() => moveFrame(d))
  },{capture:true,passive:true})
  document.addEventListener('pointerup',e => {
    const d = drag
    if (!d || d.start.pointerId !== e.pointerId) return
    if (!d.moved || !d.source.isConnected) return cancel()
    d.x = e.clientX
    d.y = e.clientY
    aim(d)
    cancel()
    if (!d.target || d.target === d.source) return
    if (d.image) drop(d.ids,d.target.dataset.dropFolder ?? null)
    else reorder(folderName(d.source),folderName(d.target),d.mark === 'insert-after')
  },true)

  // A mid-gesture touch-action change cannot cancel Chrome's native pan.
  document.querySelector('#gallery').addEventListener('touchmove',e => {
    if (drag?.ghost && e.cancelable) e.preventDefault()
  },{passive:false})
  document.addEventListener('scroll',e => {
    // A touch that is still braking an inertial scroll belongs to the scroller.
    if (drag && !drag.ghost && e.target.contains(drag.source)) cancel()
  },{capture:true,passive:true})
  document.addEventListener('contextmenu',e => {
    if (drag || e.target.closest(tile+','+pill+',.folder-grip')) e.preventDefault()
  })
  document.addEventListener('keydown',e => {
    if (drag && e.key === 'Escape') {
      e.preventDefault()
      cancel()
    }
  })
  document.addEventListener('pointercancel',cancel)
  window.addEventListener('blur',cancel)
}
