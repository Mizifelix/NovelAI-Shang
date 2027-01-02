import { LEXICON, lookup, suggest, related } from './tag-lexicon.js'

// A weighted group is a single movable unit, even when it contains commas.
function split(text, typing = false) {
  const words = [], stack = []
  let start = 0, token = 0
  for (const {0:part, index} of text.matchAll(/::|[{}[\],，\n]/g)) {
    // A number just before a group terminator can itself be the final tag.
    if (part === '::' && /^[-+]?(?:\d*\.)?\d+$/.test(text.slice(token,index).trim()) &&
        (stack.at(-1) !== part || !/^\s*(?:[,，\n}\]]|::|$)/.test(text.slice(index+2)))) stack.push(part)
    else if (part === stack.at(-1)) stack.pop()
    else if (part === '{') stack.push('}')
    else if (part === '[') stack.push(']')
    else if (!stack.length && /[,，\n]/.test(part)) {
      words.push(text.slice(start,index).trim())
      start = index + 1
    }
    token = index + part.length
  }
  if (typing && (!start || stack.length)) return
  words.push(text.slice(start).trim())
  return words.filter(Boolean)
}

const numeric = /^([-+]?(?:\d*\.)?\d+)::([\s\S]+?)::$/
function unpack(value) {
  let word = value, badge = '', start = 0
  for (;;) {
    const match = numeric.exec(word)
    let inner
    if (match) {
      badge += '×' + match[1]
      start += match[1].length + 2
      inner = match[2]
    } else if (/^\{[\s\S]+\}$|^\[[\s\S]+\]$/.test(word)) {
      badge += word[0] + word.at(-1)
      start++
      inner = word.slice(1,-1)
    } else break
    start += inner.length - inner.trimStart().length
    word = inner.trim()
  }
  const replace = en => value.slice(0,start) + en + value.slice(start + word.length)
  return {word, badge, replace}
}

export function adjust(tag, direction) {
  const match = numeric.exec(tag)
  if (match) {
    const weight = Number((Number(match[1]) + direction / 10).toFixed(6))
    return weight === 1 ? match[2] : weight + '::' + match[2] + '::'
  }
  const [start, end, opposite, last] = direction > 0 ? ['{','}','[',']'] : ['[',']','{','}']
  return tag.startsWith(opposite) && tag.endsWith(last) ? tag.slice(1,-1) : start + tag + end
}

const hues = {style:'artist', camera:'camera', lighting:'lighting', scene:'scene', effect:'effect',
  hair_eye:'person', pose:'person', outfit:'person'}
function category(word) {
  if (/^(artist:|by |@)/i.test(word)) return 'style'
  if (/shot|view|angle|close[- ]?up|camera|perspective|focus|pov|lens|portrait/i.test(word)) return 'camera'
  return 'normal'
}

function el(name, style, text) {
  const node = document.createElement(name)
  if (style) node.className = style
  if (text) node.textContent = text
  return node
}
function label(en, zh) {
  const text = el('span','chip-label',en)
  if (zh) text.append(el('small','chip-zh',' · ' + zh))
  return text
}

function choices(className) {
  const row = el('div','tag-options ' + className)
  row.dataset.hscroll = ''
  row.hidden = true
  return row
}
function fill(row, entries, select) {
  row.replaceChildren(...entries.map(({en, zh, cat}) => {
    const button = el('button',hues[cat])
    button.dataset.tag = en
    button.dataset.cat = cat
    button.append(label(en, zh))
    button.onmousedown = e => e.preventDefault()
    button.onclick = () => select(en)
    return button
  }))
  row.hidden = !entries.length
  row.scrollLeft = 0
}

export function mountTags(root, t, icon) {
  const area = root.firstElementChild
  const negative = root.id === 'negative' || root.dataset.field === 'negative'
  const box = el('div','chip-box')
  const list = el('div','chips')
  const entry = el('div','tag-entry')
  const suggestions = choices('tag-suggest')
  const input = el('input')
  input.autocomplete = 'off'
  input.autocapitalize = 'none'
  input.spellcheck = false
  entry.append(suggestions,input)
  box.append(list,entry)
  root.append(box)
  let tags = []
  let snapshot, editing, selected
  const tools = el('div','tag-tools')

  function sync() {
    const output = tags.filter(tag => !tag.muted).map(tag => tag === editing ? input.value : tag.value)
    if (!editing) output.push(input.value)
    snapshot = area.value = output.filter(Boolean).join(', ')
    area.dispatchEvent(new Event('change', {bubbles:true}))
  }
  function paint(tag) {
    const {chip, value, muted} = tag
    const {word, badge} = unpack(value)
    const hit = lookup(word)
    const cat = hit?.cat || category(word)
    chip.dataset.cat = cat
    chip.className = 'chip ' + (hues[cat] || 'normal')
    chip.classList.toggle('weight', !!badge)
    chip.classList.toggle('negative', negative)
    chip.classList.toggle('muted', muted)
    const button = chip.firstElementChild
    button.replaceChildren(label(word, hit?.zh))
    if (badge) button.append(el('b','chip-weight',badge))
    button.title = value
    button.setAttribute('aria-expanded',tag === selected)
  }
  function create(value) {
    const chip = el('span')
    const tag = {value, chip, muted:false}
    chip.append(el('button'))
    chip.onclick = () => {
      if (editing) commit()
      if (selected === tag) close()
      else open(tag)
    }
    paint(tag)
    return tag
  }

  function close() {
    if (!selected) return
    selected.chip.firstElementChild.setAttribute('aria-expanded',false)
    selected = null
    tools.remove()
  }
  function open(tag) {
    close()
    selected = tag
    const {chip} = tag
    const step = el('div','tag-step')
    const weight = el('output')
    const actions = el('div','tag-actions')
    const swaps = choices('tag-related')
    function action(row, name, hint, text, run) {
      const button = el('button','',text)
      button.dataset.action = name
      button.title = t(hint)
      if (!text) {
        icon(button,{more:'plus',less:'minus',left:'arrow',right:'arrow'}[name])
        button.setAttribute('aria-label',button.title)
      }
      button.onclick = run
      row.append(button)
      return button
    }
    function refresh() {
      paint(tag)
      weight.textContent = unpack(tag.value).badge || '×1'
      mute.textContent = mute.title = t(tag.muted ? 'unmuteTag' : 'muteTag')
      left.disabled = tags[0] === tag
      right.disabled = tags.at(-1) === tag
    }
    function change(direction) {
      const base = unpack(tag.value).badge ? tag.value : '1::' + tag.value + '::'
      tag.value = adjust(base,direction)
      refresh()
      sync()
    }
    function move(direction) {
      const i = tags.indexOf(tag)
      const other = tags[i + direction]
      tags[i] = other
      tags[i + direction] = tag
      if (direction < 0) other.chip.before(chip,tools)
      else other.chip.after(chip,tools)
      refresh()
      sync()
    }
    action(step,'less','less','',() => change(-1))
    step.append(weight)
    action(step,'more','more','',() => change(1))
    const swap = action(step,'swap','swapTag',t('swapTag'),() => {
      if (!swaps.hidden) {
        swaps.hidden = true
        return
      }
      const {word} = unpack(tag.value)
      const options = lookup(word) ? related(word) : LEXICON.filter(item => item.cat === chip.dataset.cat).slice(0,6)
      fill(swaps,options,en => {
        tag.value = unpack(tag.value).replace(en)
        swaps.hidden = true
        refresh()
        sync()
      })
      tools.scrollIntoView({block:'nearest'})
    })
    swap.disabled = chip.dataset.cat === 'normal'
    action(actions,'editTag','editTag',t('renameTag'),() => {
      close()
      if (input.value) commit()
      editing = tag
      chip.replaceWith(entry)
      input.value = tag.value
      input.focus()
      input.select()
    })
    const mute = action(actions,'mute','muteTag',t('muteTag'),() => {
      tag.muted = !tag.muted
      refresh()
      sync()
    })
    const left = action(actions,'left','moveLeft','',() => move(-1))
    const right = action(actions,'right','moveRight','',() => move(1))
    action(actions,'remove','remove',t('remove'),() => {
      close()
      tags.splice(tags.indexOf(tag),1)
      chip.remove()
      sync()
    })
    tools.replaceChildren(step,actions,swaps)
    refresh()
    chip.after(tools)
    tools.scrollIntoView({block:'nearest'})
  }

  function commit(words = split(input.value)) {
    const added = words.map(create)
    if (editing) {
      tags.splice(tags.indexOf(editing),1,...added)
      for (const tag of added) {
        tag.muted = editing.muted
        paint(tag)
        entry.before(tag.chip)
      }
      box.append(entry)
      editing = null
    } else {
      tags.push(...added)
      list.append(...added.map(tag => tag.chip))
    }
    close()
    input.value = ''
    suggestions.hidden = true
    sync()
  }
  input.onkeydown = e => {
    if (e.isComposing) return
    if (e.key === 'Enter' || ([',','，'].includes(e.key) && split(input.value + e.key,true))) {
      e.preventDefault()
      commit()
    }
  }
  function type(e) {
    const words = !e.isComposing && split(input.value,true)
    if (words) return commit(words)
    const {word,replace} = unpack(input.value.trim())
    fill(suggestions, suggest(word), en => commit([replace(en)]))
    sync()
  }
  input.oninput = type
  input.oncompositionend = type
  return (chips, reset = false) => {
    area.hidden = chips
    box.hidden = !chips
    close()
    if (reset) {
      // AI, imported images and full drafts replace the entire prompt, including muted tags.
      snapshot = undefined
      tags = []
      list.replaceChildren()
    }
    if (!chips && !reset) {
      if (snapshot === area.value && (editing || input.value)) commit()
      return
    }
    input.placeholder = root.dataset.field ? area.placeholder : t('addTag')
    if (snapshot === area.value) return
    snapshot = area.value
    editing = null
    input.value = ''
    suggestions.hidden = true
    box.append(entry)
    // Plain text contains enabled tags only. Keep A/B alternatives while editing that text.
    const words = split(snapshot)
    const active = tags.filter(tag => !tag.muted)
    if (active.length === words.length && tags.length === list.childElementCount) {
      words.forEach((value,i) => {
        if (active[i].value === value) return
        active[i].value = value
        paint(active[i])
      })
      return
    }
    const next = words.map((word,i) => active[i]?.value === word ? active[i] : create(word))
    tags.forEach((tag,index) => {
      if (tag.muted) next.splice(index,0,tag)
    })
    tags = next
    list.replaceChildren(...tags.map(tag => tag.chip))
  }
}
