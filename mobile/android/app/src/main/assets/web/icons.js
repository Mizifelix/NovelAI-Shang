const paths = {
  avoid: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0M6 18 18 6',
  film: 'M3 10h18v9q0 2-2 2H5q-2 0-2-2zM3 10 2 6l18-4 1 4zM8 5l3 3m3-5 3 3',
  zoom: 'M17 10a7 7 0 11-14 0 7 7 0 0114 0M15 15l6 6M7 10h6M10 7v6',
  chevron: 'M9 5l7 7-7 7',
  pen: 'M14 5l5 5M3 21l5-1L21 7a2 2 0 000-3l-1-1a2 2 0 00-3 0L4 16zM13 21h8',
  bot: 'M18 11v5a4 4 0 0 1-4 4H9l-5 2v-3q-2-1-2-4V9q0-4 4-4h5M7 11h3m-3 4h6M18 1q.7 4.3 5 5-4.3.7-5 5-.7-4.3-5-5 4.3-.7 5-5Z',
  image: 'M3 7q0-4 4-4h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4zM3 17l5-5 4 4 4-6 5 6M9 8a1 1 0 11-2 0a1 1 0 012 0',
  palette: 'M12 2a10 10 0 000 20c4 0 1-4 3-5s7 0 7-5A10 10 0 0012 2ZM7 10h.5M11 6.5h.5M16 8h.5M18 12h.5M7 15h.5',
  gem: 'M3 9l4-5h10l4 5-9 11zM3 9h18M9 9l3 11 3-11-3-5z',
  gear: 'M9 4l1-2h4l1 2 3 2 2 .1 2 4-2 2v1l2 2-2 4h-3l-2 1-1 2h-4l-1-2-2-1H4l-2-4 2-2v-1l-2-2 2-4h2zM15.5 12a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0',
  moon: 'M20.8 14A9 9 0 1110 3.2 7.6 7.6 0 0020.8 14z',
  sun: 'M17 12a5 5 0 11-10 0 5 5 0 0110 0M12 1v2M12 21v2M1 12h2M21 12h2M4 4l1.5 1.5m13 13L20 20M20 4l-1.5 1.5m-13 13L4 20',
  person: 'M14 8a4 4 0 11-8 0 4 4 0 018 0M2 20q0-5 8-5t8 5M17 5q5 3 0 6M19 15q3 1 3 4',
  expand: 'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 3v12M7 10l5 5 5-5M4 15v5h16v-5',
  share: 'M12 15V3M7 8l5-5 5 5M6 11H4v10h16V11h-2',
  spark: 'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9zM19 2v6m-3-3h6',
  sliders: 'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0M18 17a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0',
  eraser: 'M3 13L14 2l8 8-10 11H9l-6-6zM8 8l9 8M12 21h10',
  undo: 'M9 5l-6 6 6 6M3 11h11q7 0 7 8',
  redo: 'M15 5l6 6-6 6M21 11H10q-7 0-7 8',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  star: 'M12 2l3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1z',
  frame: 'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z',
  gallery: 'M6 3h13q2 0 2 2v11q0 2-2 2H8q-2 0-2-2zM3 7v12q0 2 2 2h12M6 14l4-4 3 3 4-4 4 4M13 7h.2',
  brush: 'M7 14q-4 0-4 4 0 2-2 3 10 2 9-5Zm0 0L19 2q4-1 3 3L10 16M14 7l3 3',
  dice: 'M3 8q0-5 5-5h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5ZM8 7.4a.6.6 0 1 0 0 1.2.6.6 0 1 0 0-1.2M16 7.4a.6.6 0 1 0 0 1.2.6.6 0 1 0 0-1.2M12 11.4a.6.6 0 1 0 0 1.2.6.6 0 1 0 0-1.2M8 15.4a.6.6 0 1 0 0 1.2.6.6 0 1 0 0-1.2M16 15.4a.6.6 0 1 0 0 1.2.6.6 0 1 0 0-1.2',
  lock: 'M4 13q0-3 3-3h10q3 0 3 3v5q0 3-3 3H7q-3 0-3-3zM7 10V7a5 5 0 0 1 10 0v3M12 14v3',
  unlock: 'M4 13q0-3 3-3h10q3 0 3 3v5q0 3-3 3H7q-3 0-3-3zM7 10V7a5 5 0 0 1 10 0M12 14v3',
  close: 'M6 6l12 12M6 18 18 6',
  minus: 'M5 12h14',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4v16l14-8Z',
  clock: 'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M12 7v5l3 2',
  check: 'M4 12l5 5L20 6',
  bookmark: 'M5 6q0-3 3-3h8q3 0 3 3v15l-7-5-7 5Z',
  layers: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
  text: 'M4 8V4h16v4M12 4v16m-4 0h8',
  chips: 'M3 5q0-2 2-2h7l9 9-9 9-9-9ZM9 8a1 1 0 1 0-2 0 1 1 0 1 0 2 0',
  globe: 'M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M12 2q-9 10 0 20 9-10 0-20M2 12h20',
  compare: 'M12 2v20M8 5H5q-2 0-2 2v10q0 2 2 2h3M16 5h3q2 0 2 2v10q0 2-2 2h-3',
  search: 'M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0M15 15l6 6',
  heart: 'M12 21C8 17 2 13 2 9a5.5 5.5 0 0 1 10-3 5.5 5.5 0 0 1 10 3c0 4-6 8-10 12Z',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  edit: 'M11 4H6q-3 0-3 3v11q0 3 3 3h11q3 0 3-3v-5M9 15l4-1 9-9-3-3-9 9Z',
  wand: 'M2 19 14 7l3 3L5 22ZM10 11l3 3M7 2v5M4.5 4.5h5M20 2v4m-2-2h4M19 14v6m-3-3h6',
  folder: 'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  library: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
  lightning: 'M14 2 4 14h7l-1 8 10-12h-7Z',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  bellOff: 'M18 8a6 6 0 0 0-9.3-5M6.3 6.3A6 6 0 0 0 6 8c0 7-3 9-3 9h14M13.7 21a2 2 0 0 1-3.4 0M2 2l20 20'
}
export function icon(el, name) {
  el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + paths[name] + '"/></svg>'
}
document.querySelectorAll('i[data-icon]').forEach(el => icon(el, el.dataset.icon))

export const $ = id => document.getElementById(id)
export function pressed(button,selected) {
  button.classList.toggle('active',selected)
  if (button.getAttribute('aria-pressed') !== String(selected)) button.setAttribute('aria-pressed',selected)
}
export function el(tag,text) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}

// Saves replace records, so identity also invalidates action closures. Only
// mounted nodes survive searches; locale changes rebuild translated controls.
const owners = new WeakMap()
export function syncCards(grid,items,create) {
  const wanted = new Set(items)
  const nodes = new Map()
  for (const child of [...grid.children]) {
    const item = owners.get(child)
    if (wanted.has(item)) nodes.set(item,child)
    else child.remove()
  }
  const added = document.createDocumentFragment()
  let cursor = grid.firstElementChild
  for (const item of items) {
    const card = nodes.get(item)
    if (!card) {
      const node = create(item)
      owners.set(node,item)
      added.append(node)
    } else {
      if (added.firstChild) grid.insertBefore(added,cursor)
      if (cursor === card) cursor = card.nextElementSibling
      else grid.insertBefore(card,cursor)
    }
  }
  if (added.firstChild) grid.insertBefore(added,cursor)
}
