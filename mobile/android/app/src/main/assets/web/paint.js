// Store vector strokes, not 30 full-screen RGBA copies. Older strokes are baked once.
export function installBrush(canvas) {
  // Use a composited layer: the translucent mask must stay above the photo in WebView.
  const ctx = canvas.getContext('2d')
  // Both bands are opaque. Only the overlay has CSS opacity; infill uses alpha, not RGB.
  const tile = document.createElement('canvas')
  tile.width = tile.height = 24
  const ink = tile.getContext('2d')
  ink.fillStyle = '#13EADC'
  ink.fillRect(0,0,24,24)
  ink.strokeStyle = '#192E63'
  ink.lineWidth = 6
  ink.beginPath()
  for (const x of [-24,0,24]) {
    ink.moveTo(x,24)
    ink.lineTo(x+24,0)
  }
  ink.stroke()
  const stripes = ctx.createPattern(tile,'repeat')
  const base = document.createElement('canvas')
  const under = base.getContext('2d')
  const brush = document.querySelector('#brush')
  const eraser = document.querySelector('#eraser')
  const undo = document.querySelector('#undo')
  const redo = document.querySelector('#redo')
  const clear = document.querySelector('#clear')
  const size = document.querySelector('#brushSize')
  const past = [], future = []
  let drawing, rect, frame, drawn
  const mode = erase => {
    brush.classList.toggle('active', !erase)
    eraser.classList.toggle('active', erase)
  }
  brush.onclick = () => mode(false)
  eraser.onclick = () => mode(true)

  function line(context, stroke, from = 0) {
    if (stroke.clear) return context.clearRect(0, 0, canvas.width, canvas.height)
    const { points, width, erase } = stroke
    context.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
    context.lineWidth = width
    context.lineCap = context.lineJoin = 'round'
    context.strokeStyle = stripes
    context.beginPath()
    if (points.length === 1) {
      context.fillStyle = stripes
      context.arc(...points[0], width/2, 0, 2*Math.PI)
      return context.fill()
    }
    context.moveTo(...points[from])
    for (let i = from+1; i < points.length; i++) context.lineTo(...points[i])
    context.stroke()
  }
  function historyButtons() {
    undo.disabled = !past.length
    redo.disabled = !future.length
  }
  function refresh() {
    historyButtons()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(base, 0, 0)
    for (const step of past) line(ctx, step)
  }
  function record(step) {
    past.push(step)
    if (past.length > 30) line(under, past.shift())
    future.length = 0
    historyButtons()
  }
  undo.onclick = () => { future.push(past.pop()); refresh() }
  redo.onclick = () => { past.push(future.pop()); refresh() }
  clear.onclick = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    record({ clear:true })
  }

  function measure() {
    rect = canvas.getBoundingClientRect()
  }
  window.addEventListener('resize', () => { if (drawing) measure() })
  const point = e => [
    (e.clientX - rect.left) * canvas.width / rect.width,
    (e.clientY - rect.top) * canvas.height / rect.height
  ]
  function drawFrame() {
    frame = null
    line(ctx, drawing, drawn)
    drawn = drawing.points.length - 1
  }
  canvas.onpointerdown = e => {
    if (!e.isPrimary) return
    canvas.setPointerCapture(e.pointerId)
    measure()
    drawing = {
      points: [point(e)], erase: eraser.classList.contains('active'),
      width: size.value * canvas.width / rect.width
    }
    drawn = 0
    frame = requestAnimationFrame(drawFrame)
  }
  canvas.onpointermove = e => {
    if (!drawing || !e.isPrimary) return
    const samples = e.getCoalescedEvents?.()
    if (samples?.length) {
      for (const sample of samples) drawing.points.push(point(sample))
    } else drawing.points.push(point(e))
    if (!frame) frame = requestAnimationFrame(drawFrame)
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (!drawing || !e.isPrimary) return
    if (frame) {
      cancelAnimationFrame(frame)
      drawFrame()
    }
    record(drawing)
    drawing = null
  }
  return (width, height) => {
    cancelAnimationFrame(frame)
    drawing = frame = null
    const scale = Math.min(1, 1024 / Math.max(width, height))
    canvas.width = base.width = Math.max(1, Math.round(width * scale))
    canvas.height = base.height = Math.max(1, Math.round(height * scale))
    past.length = future.length = 0
    mode(false)
    refresh()
  }
}
