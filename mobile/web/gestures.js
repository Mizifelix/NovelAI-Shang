const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const instant = () => reduced.matches || document.documentElement.classList.contains('power-save')
const motion = {duration:260, easing:'cubic-bezier(0.22, 1, 0.36, 1)'}
const clamp = (x,min,max) => Math.min(max,Math.max(min,x))
const translate = (x,y) => 'translate3d(' + x + 'px,' + y + 'px,0)'
const segment = '.seg, #brushes, #artistFilters, #modelFilters, .sizes, .presets'
const selected = ':is(.active,[aria-pressed=true])'

export function paintRange(range) {
  const progress = (range.valueAsNumber - range.min) / (range.max - range.min)
  range.style.setProperty('--val', progress * 100 + '%')
}

export function haptic(kind) {
  window.ShangAndroid?.haptic?.(kind)
}

function feedback(button) {
  if (button.matches(':disabled,#delete,#moreSizes,nav button')) return
  if (button.matches('input[type=checkbox]') ||
      button.parentElement.matches(segment + ', #backgrounds, .choices, .rail') &&
      !button.matches('#undo,#redo,#clear')) haptic('tick')
  else haptic('tap')
}

// Measure only when a segment is resized or selected, never while a finger moves.
function installPills() {
  const selector = segment + ', nav'
  const pending = new Set()
  let frame
  function set(style,key,value) {
    if (style.getPropertyValue(key) !== value) style.setProperty(key,value)
  }
  function layout(groups) {
    const targets = []
    for (const group of groups) {
      const active = group.querySelector(':scope > button:not([hidden])' + selected)
      if (active && active.offsetWidth) {
        // Keep a restored tier in view even in a narrow, horizontally scrollable group.
        const center = group.hasAttribute('data-option') && group.scrollWidth > group.clientWidth
          ? active.offsetLeft - (group.clientWidth - active.offsetWidth) / 2 : null
        targets.push([group, translate(active.offsetLeft,group.matches('nav') ? 0 : active.offsetTop),
          active.offsetWidth, active.offsetHeight, center])
      } else targets.push([group])
    }
    // Batch reads before writes; a hidden sheet gets a fresh origin before first paint.
    for (const [group,position,width,height,center] of targets) {
      group.toggleAttribute('data-pill', !!position)
      if (position) {
        if (center !== null) group.scrollLeft = center
        set(group.style,'--pill',position)
        set(group.style,'--pill-w',width + 'px')
        set(group.style,'--pill-h',height + 'px')
      }
    }
  }
  function schedule(group) {
    pending.add(group)
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0
      layout(pending)
      pending.clear()
    })
  }
  const resize = new ResizeObserver(entries => layout(entries.map(entry => entry.target)))
  for (const group of document.querySelectorAll(selector)) {
    resize.observe(group)
    const changes = new MutationObserver(() => schedule(group))
    changes.observe(group, { childList:true, subtree:true, attributeFilter:['class','aria-pressed','hidden'] })
  }
}

function installThumbnails() {
  document.addEventListener('load', e => {
    if (e.target.matches('.tile img,.reference-card img,.artist-thumb img')) e.target.classList.add('loaded')
  }, true)
}

function rubberBand(distance) {
  const over = Math.abs(distance)
  return Math.sign(distance) * over * 0.28 / (1 + over / 240)
}

// The final style is already committed. Only the release animates toward it.
function spring(view,from,done) {
  if (instant()) return done?.()
  const animation = view.animate([from,{}],motion)
  if (done) animation.onfinish = done
}
function stop(view) {
  for (const animation of view.getAnimations()) animation.cancel()
}
function track(view) {
  stop(view)
  view.classList.add('tracking')
}
function release(view,to,done) {
  const transform = view.style.transform
  view.classList.remove('tracking')
  view.style.transform = to
  spring(view,{transform},done)
}

function installDepth(main) {
  const layers = [document.querySelector('header'),main,document.querySelector('footer')]
  const shade = document.querySelector('#sheetShade')
  function draw(progress,smooth) {
    const scale = instant() || !progress ? '' : 'scale(' + (0.965 + 0.035 * progress) + ')'
    for (const layer of layers) {
      if (!smooth) {
        layer.style.transform = scale
        continue
      }
      const transform = layer.style.transform || (layer.classList.contains('recessed') ? 'scale(0.965)' : 'none')
      layer.classList.toggle('recessed',progress === 0)
      layer.style.transform = ''
      if (transform !== (progress ? 'none' : 'scale(0.965)')) spring(layer,{transform})
    }
    const opacity = shade.style.opacity || '0'
    shade.style.opacity = 1 - progress
    if (smooth && opacity !== shade.style.opacity) spring(shade,{opacity})
  }
  function interrupt() {
    layers.forEach(stop)
    stop(shade)
  }
  return {
    modal(open) {
      interrupt()
      // Use the same viewport pivot, even far down a paginated gallery.
      if (open) main.style.transformOrigin = '50% ' + (scrollY + innerHeight / 2 - main.offsetTop) + 'px'
      draw(open ? 0 : 1,true)
    },
    interrupt, draw
  }
}

const point = e => ({x:e.clientX,y:e.clientY})
const identity = {x:0,y:0,scale:1}
function center(rect,p) {
  return {x:p.x - rect.left - rect.width / 2, y:p.y - rect.top - rect.height / 2}
}
function pinch(rect,points) {
  const [a,b] = points.values()
  return {
    ...center(rect,{x:(a.x+b.x)/2,y:(a.y+b.y)/2}),
    distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))
  }
}
function anchored(initial,from,to,scale) {
  const ratio = scale / initial.scale
  return {scale,x:to.x - (from.x - initial.x) * ratio,y:to.y - (from.y - initial.y) * ratio}
}

// Both the full-size detail and the comparison canvas have a stationary clip
// frame. Use its coordinates, never the moving image's bounding box.
function photoZoom() {
  let zoom = identity, tap
  function set(view,rect,{x,y,scale},smooth) {
    const w = rect.width * (scale - 1) / 2, h = rect.height * (scale - 1) / 2
    const transform = view.style.transform || 'none'
    zoom = {x:clamp(x,-w,w),y:clamp(y,-h,h),scale}
    view.style.transform = scale === 1 ? '' : translate(zoom.x,zoom.y) + ' scale(' + scale + ')'
    view.parentElement.classList.toggle('zoomed',scale > 1)
    if (smooth) spring(view,{transform})
  }
  function clearTap() {
    clearTimeout(tap?.timer)
    tap = null
  }
  function click(e,view) {
    const p = point(e)
    const previous = tap
    clearTap()
    if (previous && previous.view === view && Math.hypot(p.x-previous.x,p.y-previous.y) < 28) {
      stop(view)
      const rect = view.parentElement.getBoundingClientRect()
      const focus = center(rect,p)
      set(view,rect,zoom.scale > 1 ? identity : anchored(identity,focus,focus,2.5),true)
    } else {
      // Only the already immersive detail waits for a possible double tap.
      tap = {...p,view,timer:setTimeout(() => {
        tap = null
        if (view.id === 'full' && zoom.scale === 1) view.click()
      },280)}
    }
  }
  function reset(view) {
    clearTap()
    zoom = identity
    stop(view)
    view.style.transform = ''
    view.classList.remove('tracking')
    view.parentElement.classList.remove('zoomed')
  }
  return {set,click,reset,clearTap,get value() { return zoom }}
}

// The neighbor peeking in during a swipe is a thumbnail, not another original.
function removePreview(drag) {
  if (!drag.preview) return
  if (drag.preview.src.startsWith('blob:')) URL.revokeObjectURL(drag.preview.src)
  drag.preview.remove()
  drag.preview = null
}
function preview(drag,record) {
  const img = new Image()
  img.className = 'swipe-preview'
  img.decoding = 'async'
  img.alt = ''
  img.src = typeof record.thumb === 'string' ? record.thumb : URL.createObjectURL(record.thumb)
  drag.frame.append(img)
  drag.preview = img
}
function slide(drag,dx) {
  const step = dx < 0 ? 1 : -1
  if (drag.step !== step) {
    removePreview(drag)
    drag.step = step
    drag.target = drag.at(step)
    if (drag.image && drag.target) preview(drag,drag.target)
  }
  const x = drag.target ? dx : rubberBand(dx)
  drag.view.style.transform = translate(x,0)
  if (drag.preview) drag.preview.style.transform = translate(x + step * drag.width,0)
}

export function installGestures({pageAt,turnPage,imageAt,turnImage}) {
  installPills()
  installThumbnails()
  const main = document.querySelector('main')
  const depth = installDepth(main)
  const zoom = photoZoom()
  let drag, suppress, modal, leaving

  function abortDrag() {
    if (!drag) return
    cancelAnimationFrame(drag.paint)
    if (drag.axis === 'y') depth.draw(0,false)
    if (drag.view) {
      drag.view.classList.remove('tracking')
      if (drag.axis === 'x' || drag.axis === 'y') drag.view.style.transform = ''
    }
    removePreview(drag)
    drag = null
  }

  // Includes the artist editor, mix draft and QuickTag dialogs built at startup.
  const dialogs = new MutationObserver(() => {
    const next = document.querySelector('#lightbox[open]') || document.querySelector('dialog[open]:not(#walkthrough,[data-tour-preview])')
    if (next === modal) return
    abortDrag()
    if (modal) {
      stop(modal)
      modal.style.transform = ''
      const image = modal.querySelector('#full,#pictures')
      if (image) zoom.reset(image)
    }
    modal = next
    depth.modal(!!modal)
  })
  for (const dialog of document.querySelectorAll('dialog')) dialogs.observe(dialog,{attributeFilter:['open']})
  document.addEventListener('scroll', e => {
    const node = e.target
    if (node instanceof HTMLElement && node.matches('dialog,#modelList,.draft-dialog p')) {
      node.classList.toggle('scrolled',node.scrollTop > 0)
    }
  }, {capture:true,passive:true})

  function start(e) {
    if (!e.isPrimary) {
      if (!drag?.image || drag.points.size !== 1) return
      if (drag.paint) flush(drag)
      const {image,frame,rect,dialog,points} = drag
      abortDrag()
      points.set(e.pointerId,point(e))
      drag = {image,frame,rect,dialog,points,axis:'pinch',view:image,
        initial:zoom.value,origin:pinch(rect,points)}
      track(image)
      zoom.clearTap()
      suppress = true
      frame.setPointerCapture(e.pointerId)
      return
    }
    if (e.button !== 0 || e.target.closest(
      '#walkthrough,#mask,#positions,[data-hscroll],input,textarea,[contenteditable],label,.scrolled:is(#modelList,p)')) return
    const dialog = e.target.closest('dialog')
    if (!dialog && !main.contains(e.target)) return
    const frame = e.target.closest('#fullFrame,#pictureFrame')
    const image = frame?.firstElementChild
    if (zoom.value.scale > 1 && !image) return
    const rect = frame?.getBoundingClientRect()
    const photo = !!frame || dialog?.matches('#lightbox,#detail.immersive')
    const height = dialog?.offsetHeight
    const p = point(e)
    drag = {
      dialog,frame,image,rect,photo,height,width:rect ? rect.width : main.offsetWidth,
      at:image ? imageAt : pageAt, points:new Map([[e.pointerId,p]]), origin:p,
      initial:zoom.value, lastTime:e.timeStamp,last:0,velocity:0,
      down:dialog && dialog.scrollTop <= 0,
      handle:dialog && (e.target === dialog || dialog.firstElementChild.contains(e.target)),
      threshold:photo ? 120 : height * 0.32
    }
  }

  function lock(d,e,dx,dy) {
    const ax = Math.abs(dx), ay = Math.abs(dy)
    if (d.initial.scale > 1 && Math.max(ax,ay) > 2) {
      d.axis = 'pan'
      d.view = d.image
    } else if (ax > 7 && ax > ay * 1.35 && (!d.dialog || d.image)) {
      d.axis = 'x'
      d.view = d.image || main
    } else if (d.down && ay > 7 && ay > ax * 1.35 && (dy > 0 || d.handle)) {
      d.axis = 'y'
      d.view = d.dialog
      depth.interrupt()
    } else {
      if (Math.max(ax,ay) > 16) abortDrag()
      return false
    }
    zoom.clearTap()
    suppress = true
    track(d.view)
    d.view.setPointerCapture(e.pointerId)
    return true
  }

  function paint(d) {
    d.paint = 0
    if (d.axis === 'pinch') {
      const now = pinch(d.rect,d.points)
      const scale = clamp(d.initial.scale * now.distance / d.origin.distance,1,4)
      return zoom.set(d.image,d.rect,anchored(d.initial,d.origin,now,scale))
    }
    const {dx,dy} = d
    if (d.axis === 'pan') return zoom.set(d.image,d.rect,{x:d.initial.x+dx,y:d.initial.y+dy,scale:d.initial.scale})
    if (d.axis === 'x') return slide(d,dx)
    const progress = clamp(dy / d.height,0,1)
    const y = dy < 0 ? rubberBand(dy) : dy
    const scale = d.photo && !instant() ? Math.max(0.85,1 - progress * 0.15) : 1
    d.view.style.transform = translate(d.photo ? dx * 0.35 : 0,y) + ' scale(' + scale + ')'
    depth.draw(progress,false)
  }
  function flush(d) {
    cancelAnimationFrame(d.paint)
    paint(d)
  }
  function move(e) {
    const d = drag
    if (!d?.points.has(e.pointerId)) return
    const p = point(e)
    d.points.set(e.pointerId,p)
    const dx = p.x - d.origin.x, dy = p.y - d.origin.y
    if (!d.axis && !lock(d,e,dx,dy)) return
    d.dx = dx
    d.dy = dy
    if (!d.paint) d.paint = requestAnimationFrame(() => paint(d))
    if (d.axis === 'pinch' || d.axis === 'pan') return

    const offset = d.axis === 'x' ? dx : dy
    const dt = Math.max(1,e.timeStamp - d.lastTime)
    const speed = (offset - d.last) / dt
    const alpha = d.sampled ? 1 - Math.exp(-dt / 24) : 1
    d.velocity += (speed - d.velocity) * alpha
    d.sampled = true
    d.last = offset
    d.lastTime = e.timeStamp
    if (d.axis === 'y' && !d.crossed && dy > d.threshold) {
      d.crossed = true
      haptic('tick')
    }
  }

  function finish(e) {
    const d = drag
    if (!d?.points.has(e.pointerId)) return
    const up = e.type === 'pointerup'
    const last = d.points.get(e.pointerId)
    if (up && d.axis && (last.x !== e.clientX || last.y !== e.clientY)) move(e)
    if (d.paint) flush(d)
    d.points.delete(e.pointerId)
    if (d.points.size) {
      // One finger left after a pinch is pan-only, even at the 1× boundary.
      d.axis = 'pan'
      d.origin = d.points.values().next().value
      d.initial = zoom.value
      return
    }
    drag = null
    if (!d.axis) return
    if (d.axis === 'pan') {
      d.image.classList.remove('tracking')
      return
    }
    // A flick followed by a stationary hold is not a fast release.
    const velocity = d.velocity * Math.exp(-Math.max(0,e.timeStamp - d.lastTime - 40) / 40)
    const fling = Math.abs(d.last) >= 36 && Math.sign(d.last) * velocity > 0.45
    if (d.axis === 'y') {
      const close = up && d.last > 0 && (d.last > d.threshold || fling)
      if (close && !d.crossed) haptic('tick')
      depth.draw(close ? 1 : 0,true)
      if (close) release(d.view,translate(0,d.height) + (d.photo ? ' scale(0.85)' : ''),() => d.dialog.close())
      else release(d.view,'')
      return
    }

    // The adjacent batch can finish loading while the finger is down.
    if (!d.target && d.image) d.target = imageAt(d.step)
    const turn = up && d.target && (Math.abs(d.last) > d.width * 0.32 || fling)
    if (turn) {
      removePreview(d)
      if (d.image) {
        preview(d,imageAt(0))
        d.preview.style.transform = translate(d.last,0)
        turnImage(d.target)
      } else turnPage(d.target)
      d.view.style.transform = translate(d.last + d.step * d.width,0)
    }
    if (d.preview) {
      leaving = d
      release(d.preview,translate((turn ? -1 : 1) * d.step * d.width,0),() => {
        removePreview(d)
        if (leaving === d) leaving = null
      })
    }
    release(d.view,'')
  }

  // Nested scroll containers can stop propagation before start().
  document.addEventListener('pointerdown',e => {
    if (e.isPrimary) suppress = false
    if (leaving) {
      removePreview(leaving)
      leaving = null
    }
  },{capture:true,passive:true})
  document.addEventListener('pointerdown',start,{passive:true})
  document.addEventListener('pointermove',move,{passive:true})
  document.addEventListener('pointerup',finish)
  document.addEventListener('pointercancel',finish)
  document.addEventListener('gallerydragstart',() => {
    abortDrag()
    suppress = true
  })
  window.addEventListener('blur',abortDrag)
  document.addEventListener('click', e => {
    const frame = e.target.closest('#detail.immersive #fullFrame,#fullFrame.zoomed,#pictureFrame')
    if (e.detail && (suppress || frame)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!suppress) zoom.click(e,frame.firstElementChild)
      return
    }
    const button = e.target.closest('button,input[type=checkbox]')
    if (!button) return
    if (button.id === 'detailExpand') zoom.reset(document.querySelector('#full'))
    feedback(button)
  }, true)
}
