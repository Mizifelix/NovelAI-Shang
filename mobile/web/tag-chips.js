const split = text => text.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)

function kind(tag, negative) {
  if (negative) return 'negative'
  if (/^(artist:|by |@)/i.test(tag)) return 'artist'
  if (/[{}[\]]|::/.test(tag)) return 'weight'
  if (/shot|view|angle|close[- ]?up|camera|perspective|focus|pov|lens|portrait/i.test(tag)) return 'camera'
  return 'normal'
}

export function adjust(tag, direction) {
  const numeric = /^(-?\d+(?:\.\d+)?)::(.+?)::$/.exec(tag)
  if (numeric) {
    const weight = Math.round((Number(numeric[1]) + direction * 0.1) * 10) / 10
    return weight === 1 ? numeric[2] : weight + '::' + numeric[2] + '::'
  }
  const [start, end, opposite, last] = direction > 0 ? ['{','}','[',']'] : ['[',']','{','}']
  return tag.startsWith(opposite) && tag.endsWith(last) ? tag.slice(1,-1) : start + tag + end
}

export function mountTags(root, t) {
  const area = root.querySelector('textarea')
  const box = root.querySelector('.chip-box')
  const list = box.querySelector('.chips')
  const input = box.querySelector('input')
  const negative = root.id === 'negative'
  let tags = []
  let editing = -1
  let prefix, suffix

  function sync(changed) {
    if (changed) {
      const pos = editing < 0 ? tags.length : editing
      prefix = tags.slice(0, pos).join(', ')
      suffix = tags.slice(pos).join(', ')
    }
    area.value = [prefix, input.value, suffix].filter(Boolean).join(', ')
    if (changed) area.dispatchEvent(new Event('change', { bubbles:true }))
  }
  function insert(pos, words) {
    const fragment = document.createDocumentFragment()
    for (const tag of words) {
      const chip = document.createElement('span')
      chip.className = 'chip ' + kind(tag, negative)
      for (const [label,hint] of [['−','less'],[tag,'editTag'],['+','more'],['×','remove']]) {
        const el = document.createElement('button')
        el.textContent = label
        el.title = t(hint)
        el.dataset.action = hint
        chip.append(el)
      }
      fragment.append(chip)
    }
    list.insertBefore(fragment, list.children.item(pos))
  }
  function commitInput() {
    const pos = editing < 0 ? tags.length : editing
    const words = split(input.value)
    tags.splice(pos, 0, ...words)
    insert(pos, words)
    editing = -1
    input.value = ''
  }
  function commit() {
    commitInput()
    sync(true)
  }
  list.onclick = e => {
    const action = e.target.dataset.action
    if (!action) return
    const chip = e.target.parentElement
    if (action === 'editTag') commitInput()
    const i = Array.prototype.indexOf.call(list.children, chip)
    if (action === 'more' || action === 'less') {
      const tag = tags[i] = adjust(tags[i], action === 'more' ? 1 : -1)
      chip.className = 'chip ' + kind(tag, negative)
      chip.children[1].textContent = tag
    } else {
      const [value] = tags.splice(i, 1)
      chip.remove()
      if (editing > i) editing--
      if (action === 'editTag') {
        editing = i
        input.value = value
        input.focus()
        input.select()
      }
    }
    sync(true)
  }
  input.addEventListener('keydown', e => {
    if (!e.isComposing && ['Enter', ',', '，'].includes(e.key)) {
      e.preventDefault()
      commit()
    }
  })
  function type(e) {
    if (!e.isComposing && /[,，]/.test(input.value)) commit()
    else sync()
  }
  input.oninput = type
  input.oncompositionend = type
  return chips => {
    area.hidden = chips
    box.hidden = !chips
    if (!chips) return
    tags = split(area.value)
    prefix = tags.join(', ')
    suffix = ''
    editing = -1
    input.value = ''
    list.replaceChildren()
    insert(0, tags)
  }
}
