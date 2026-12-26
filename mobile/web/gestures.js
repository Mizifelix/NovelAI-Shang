// Measure only when a segment is resized or selected, never while a finger moves.
function installPills() {
  const selector = '.seg, nav, #brushes, #artistFilters'
  const pending = new Set()
  let frame
  function layout() {
    frame = 0
    const targets = []
    for (const group of pending) {
      const active = group.querySelector(':scope > button:is(.active,[aria-pressed=true])')
      if (active?.offsetWidth) targets.push([group, active.offsetLeft, active.offsetWidth])
    }
    pending.clear()
    for (const [group,x,w] of targets) {
      group.style.setProperty('--pill', 'translate3d(' + x + 'px,0,0) scaleX(' + w / 100 + ')')
    }
  }
  function schedule(group) {
    pending.add(group)
    if (!frame) frame = requestAnimationFrame(layout)
  }
  const resize = new ResizeObserver(entries => entries.forEach(entry => schedule(entry.target)))
  const changes = new MutationObserver(entries => {
    for (const entry of entries) {
      const group = entry.target.closest(selector)
      if (group) schedule(group)
    }
  })
  for (const group of document.querySelectorAll(selector)) {
    resize.observe(group)
    changes.observe(group, { childList:true, attributes:true, subtree:true, attributeFilter:['class','aria-pressed'] })
  }
}

export function installGestures({turnPage, turnImage}) {
  installPills()
  document.addEventListener('scroll', e => {
    if (e.target instanceof HTMLDialogElement) e.target.classList.toggle('scrolled', e.target.scrollTop > 0)
  }, true)
  const main = document.querySelector('main')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const motion = {duration:220, easing:'cubic-bezier(0.22, 1, 0.36, 1)'}
  let drag, suppress, settling
  const damp = (distance,span) => distance / (1.12 + Math.abs(distance) / span)
  function finish(e) {
    if (!drag || e.pointerId !== drag.id) return
    const {axis,view,dx,dy,start,width,dialog} = drag
    drag = null
    if (!axis) return
    suppress = e.pointerId
    const elapsed = Math.max(1, e.timeStamp - start)
    const released = e.type === 'pointerup'
    const amount = axis === 'x' ? dx : dy
    const fling = Math.abs(amount) > 36 && Math.abs(amount) / elapsed > .65
    const offset = view.style.transform
    view.style.removeProperty('transform')
    if (released && axis === 'y' && (dy > 86 || fling)) {
      if (reduced.matches) dialog.close()
      else {
        settling = view.animate([{transform:offset},{transform:'translate3d(0,100%,0)',opacity:0}],motion)
        settling.onfinish = () => dialog.close()
      }
      return
    }
    if (released && axis === 'x' && (Math.abs(dx) > width * .22 || fling)) {
      const step = dx < 0 ? 1 : -1
      if (dialog ? turnImage(step) : turnPage(step)) {
        const from = 'translate3d(' + step * width * .32 + 'px,0,0)'
        if (!reduced.matches) settling = view.animate([{transform:from,opacity:.66},{transform:'none',opacity:1}],motion)
        return
      }
    }
    if (!reduced.matches) settling = view.animate([{transform:offset},{transform:'none'}], motion)
  }
  document.addEventListener('pointerdown', e => {
    if (!e.isPrimary) {
      if (drag) finish({pointerId:drag.id,type:'pointercancel'})
      return
    }
    suppress = null
    if (e.button !== 0 || e.target.closest(
      '#mask,#positions,[data-hscroll],input,textarea,select,[contenteditable],label')) return
    const dialog = e.target.closest('dialog')
    if (!dialog && !main.contains(e.target)) return
    const image = e.target.closest('#full, #pictures')
    drag = { id:e.pointerId, x:e.clientX, y:e.clientY, start:e.timeStamp,
      dialog, image, width:innerWidth, dx:0, dy:0, down:dialog && dialog.scrollTop <= 0 }
  }, {passive:true})
  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    if (!drag.axis) {
      if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.35 && (!drag.dialog || drag.image)) {
        drag.axis = 'x'
        drag.view = drag.image || main
      } else if (drag.down && dy > 12 && dy > Math.abs(dx) * 1.35) {
        drag.axis = 'y'
        drag.view = drag.dialog
      } else {
        if (Math.abs(dy) > 16) drag = null
        return
      }
      if (settling?.effect.target === drag.view) settling.cancel()
      drag.view.setPointerCapture(e.pointerId)
    }
    drag.dx = dx
    drag.dy = Math.max(0,dy)
    const x = drag.axis === 'x' ? damp(dx,drag.width) : 0
    const y = drag.axis === 'y' ? damp(drag.dy,480) : 0
    drag.view.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)'
  }, {passive:true})
  document.addEventListener('pointerup', finish)
  document.addEventListener('pointercancel', finish)
  document.addEventListener('click', e => {
    if (e.detail && e.pointerId === suppress) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }, true)
}
