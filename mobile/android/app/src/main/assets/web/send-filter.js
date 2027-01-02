// Only the prepared text leaves the editor. The restoration plan belongs to one request.
export const FILTER_FIELDS = ['common','scenePositive','sceneNegative','characterPositive','characterNegative']
export const FILTER_PRESETS = {
  people: ['loli','shota','child','children','kid','toddler','infant','baby','preteen','minor','underage','幼女','萝莉','正太','儿童','小孩'],
  school: ['under 18','未成年','未满18','schoolgirl','schoolboy','elementary school','middle school','junior high','kindergarten','小学生','初中生','中学生','幼儿园'],
  appearance: ['young girl','young boy','little girl','little boy','童颜']
}

export function draftFilter() {
  return {enabled:true, common:'', scenePositive:'', sceneNegative:'', characterPositive:'', characterNegative:''}
}

export function defaultFilter() {
  return {...draftFilter(), enabled:false, minorProtection:true, filterArtistReferences:true,
    stripStyleReferenceCharacters:true, presets:[]}
}

const regions = {
  scenePositive:'scene_positive', sceneNegative:'scene_negative',
  characterPositive:'character_positive', characterNegative:'character_negative'
}
const switches = {
  minorProtection:'minor_protection', filterArtistReferences:'filter_artist_references',
  stripStyleReferenceCharacters:'strip_style_reference_characters'
}

function invalid(code, message, field = '') {
  throw Object.assign(new Error(field ? field + ': ' + message : message), {code,field})
}
function checkKeys(row, keys) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !keys.includes(key))) {
    invalid('filterInvalidShape','Expected a filter object with only supported fields')
  }
}
function readField(row, key, type) {
  const value = row[key]
  if (typeof value !== type) invalid('filterInvalidType','Expected ' + type,key)
  if (type === 'string' && value.length > 32768) invalid('filterTooLong','Maximum length is 32768',key)
  return value
}
function readSlots(slots) {
  checkKeys(slots,Array.from({length:22},(_,i) => String(i+1)))
  const rules = {}
  for (const [id,row] of Object.entries(slots)) {
    checkKeys(row,['positive','negative'])
    rules[id] = {positive:readField(row,'positive','string'),negative:readField(row,'negative','string')}
  }
  return rules
}

function readFilter(row, current) {
  const legacy = Object.hasOwn(row,'keywords')
  const desktop = legacy || Object.hasOwn(row,'scene_positive')
  const keys = legacy ? ['positive','negative','keywords'] : Object.values(regions)
  checkKeys(row,desktop ? ['enabled',...keys,...Object.values(switches),'character_rules'] :
    ['enabled',...FILTER_FIELDS,...Object.keys(switches),'presets','characterRules'])
  const result = {enabled:readField(row,'enabled','boolean')}
  for (const [field,snake] of Object.entries(switches)) {
    const key = desktop ? snake : field
    result[field] = Object.hasOwn(row,key) ? readField(row,key,'boolean') : current[field]
  }
  if (legacy) {
    const words = readField(row,'keywords','string')
    result.scenePositive = result.characterPositive = readField(row,'positive','boolean') ? words : ''
    result.sceneNegative = result.characterNegative = readField(row,'negative','boolean') ? words : ''
  } else {
    for (const [field,snake] of Object.entries(regions)) {
      result[field] = readField(row,desktop ? snake : field,'string')
    }
  }
  result.common = Object.hasOwn(row,'common') ? readField(row,'common','string') : current.common
  const presets = Object.hasOwn(row,'presets') ? row.presets : current.presets
  if (!Array.isArray(presets) || presets.some(id => typeof id !== 'string' || !Object.hasOwn(FILTER_PRESETS,id)) ||
      new Set(presets).size !== presets.length) {
    invalid('filterInvalidType','Expected a list of unique preset IDs','presets')
  }
  result.presets = [...presets]
  const slots = desktop ? 'character_rules' : 'characterRules'
  if (Object.hasOwn(row,slots)) result.characterRules = readSlots(row[slots])
  return result
}

// Desktop validates an exact set of keys. Expand shared terms there, but keep
// the unexpanded mobile fields alongside it for a lossless phone round trip.
function desktopFilter(settings) {
  const row = {enabled:settings.enabled}
  for (const [field,key] of Object.entries(switches)) row[key] = settings[field]
  const shared = [settings.common, ...settings.presets.flatMap(id => FILTER_PRESETS[id])]
  for (const [field,key] of Object.entries(regions)) {
    row[key] = [settings[field],...shared].filter(Boolean).join('\n')
    readField(row,key,'string')
  }
  if (settings.characterRules) row.character_rules = settings.characterRules
  return row
}

export function parseFilterImport(raw, currentSettings = defaultFilter()) {
  if (typeof raw === 'string') {
    if (raw.length > 2 * 1024 * 1024) invalid('filterTooLong','Filter JSON exceeds 2 MiB')
    try {
      raw = JSON.parse(raw.replace(/^\uFEFF/,''))
    } catch {
      invalid('filterInvalidJson','Invalid JSON')
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('filterInvalidShape','Expected a filter object')
  if (!Object.hasOwn(raw,'send_filter_v2')) return readFilter(raw,currentSettings)
  const {send_filter_v2:desktop,...mobile} = raw
  if (!desktop || !['keywords','scene_positive'].some(key => Object.hasOwn(desktop,key))) {
    invalid('filterInvalidShape','Expected desktop filter fields','send_filter_v2')
  }
  if (!Object.keys(mobile).length) return readFilter(desktop,currentSettings)
  const settings = readFilter(mobile,currentSettings)
  const nested = readFilter(desktop,defaultFilter())
  if (JSON.stringify(desktopFilter(settings)) !== JSON.stringify(desktopFilter(nested))) {
    invalid('filterConflict','Desktop and mobile rules disagree')
  }
  return settings
}

export function exportFilterPayload(settings) {
  const mobile = readFilter(settings,defaultFilter())
  return {...mobile,send_filter_v2:desktopFilter(mobile)}
}

const identity = text => text.replaceAll('_',' ').trim().replace(/\s+/g,' ').toLowerCase()

// Pair wrappers before splitting. Unweighted parentheses are literal (e.g.
// "watercolor (medium)"); escaped punctuation is not a delimiter.
function groups(text) {
  const pairs = new Map(), stack = []
  const close = { '{':'}', '[':']', '(':')' }
  for (const {0:token,index} of text.matchAll(/\\[\s\S]|[-+]?(?:\d*\.)?\d+::|::|[{}()[\]]/g)) {
    if (token.startsWith('\\')) continue
    const top = stack.at(-1)
    const after = index + token.length
    // A number just before the closing :: may be part of a tag, not a new weight.
    const endWeight = top?.close === '::' && token.endsWith('::') &&
      (token === '::' || /^\s*(?:[,，}\])]|::|$)/.test(text.slice(after)) || /[a-z_]/i.test(text[index-1]))
    if (token === top?.close || endWeight) {
      stack.pop()
      let end = endWeight ? after - 2 : index
      let literal = false
      if (token === ')') {
        const weight = /:\s*[-+]?(?:\d*\.)?\d+\s*$/.exec(text.slice(top.content,end))
        if (weight) end = top.content + weight.index
        else literal = true
      }
      pairs.set(top.start, {content:top.content, end, after, literal})
    } else if (close[token] || token.length > 2) {
      stack.push({start:index, content:after, close:close[token] || '::'})
    }
  }
  return pairs
}

export { leaves as promptTags, render as renderTags }
function leaves(text) {
  const pairs = groups(text), result = []
  function parse(start, end, wrappers) {
    for (let i = start; i <= end; i++) {
      if (text[i] === '\\' && i < end) { i++; continue }
      if (i < end && pairs.has(i)) { i = pairs.get(i).after - 1; continue }
      if (i < end && !/[,，\r\n]/.test(text[i])) continue
      const raw = text.slice(start,i).trim()
      if (raw) {
        const first = text.indexOf(raw,start)
        const pair = pairs.get(first)
        if (pair && !pair.literal && pair.after === first + raw.length) {
          const wrapper = {open:text.slice(first,pair.content), close:text.slice(pair.end,pair.after)}
          parse(pair.content, pair.end, [...wrappers,wrapper])
        } else result.push({raw, key:identity(raw), wrappers})
      }
      start = i + 1
    }
  }
  parse(0,text.length,[])
  return result
}

function render(tags) {
  let text = '', active = []
  for (const {raw,wrappers} of tags) {
    let shared = 0
    while (shared < active.length && active[shared] === wrappers[shared]) shared++
    for (let i = active.length - 1; i >= shared; i--) text += active[i].close
    if (text) text += ', '
    for (let i = shared; i < wrappers.length; i++) text += wrappers[i].open
    text += raw
    active = wrappers
  }
  return text + active.slice().reverse().map(wrapper => wrapper.close).join('')
}

function terms(settings, field) {
  const keys = leaves(settings[field]).map(tag => tag.key)
  if (field === 'common' && settings.presets) {
    for (const id of settings.presets) keys.push(...FILTER_PRESETS[id])
  }
  return keys.filter(Boolean)
}

export function ruleCount(settings) {
  if (!settings.enabled) return 0
  let count = FILTER_FIELDS.reduce((n,field) => n + new Set(terms(settings,field)).size,0)
  for (const row of Object.values(settings.characterRules || {})) {
    for (const side of ['positive','negative']) count += new Set(terms(row,side)).size
  }
  return count
}

function rulesFor(settings, local) {
  const merge = field => [...terms(settings,field), ...(local.enabled ? terms(local,field) : [])]
  const shared = merge('common')
  const fields = Object.fromEntries(FILTER_FIELDS.slice(1).map(field => [field, new Set([...shared,...merge(field)])]))
  const positive = new Set([...fields.scenePositive,...fields.characterPositive])
  const negative = new Set([...fields.sceneNegative,...fields.characterNegative])
  // A draft slot is one-based on disk. Reference casts have unrelated slots.
  const slots = {}
  for (const [id,row] of Object.entries(settings.characterRules || {})) {
    const pos = terms(row,'positive'), neg = terms(row,'negative')
    slots[id] = {characterPositive:new Set(pos), characterNegative:new Set(neg)}
    for (const word of pos) positive.add(word)
    for (const word of neg) negative.add(word)
  }
  return {draft:fields, slots, reference:{scenePositive:positive, sceneNegative:negative,
    characterPositive:positive, characterNegative:negative}, instruction:new Set([...positive,...negative])}
}

// Compliance matching is deliberately broader than user-defined exact tags. Keep
// offsets into the unnormalized string so full-width letters and emoji survive.
const gap = '[\\s_./\\\\-]*'
const variants = words => words.map(word => [...word.replaceAll(' ','')].join(gap)).join('|')
const presetWords = Object.values(FILTER_PRESETS).flat()
const english = variants([...presetWords.filter(word => /^[a-z ]+$/.test(word)),
  'schoolgirls','schoolboys','young girls','young boys','little girls','little boys','toddlers',
  'preteens','infants','babies','minors','kids','lolis','shotas'])
const cjk = variants([...presetWords.filter(word => !/[a-z0-9]/.test(word)),'蘿莉','兒童','小學生','中學生','幼兒園','童顏','子供'])
const age = '(?:1[0-7]|[0-9]|' + variants('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen'.split(' ')) + ')'
const minorPattern = new RegExp([
  '(?<![a-z0-9.])(?:' + english + '|' + age + gap + '(?:y' + gap + 'o|years?' + gap + 'old)|age' + gap + ':?' + gap + age + '|under' + gap + '(?:18|eighteen))(?![a-z0-9])',
  cjk, '(?<![0-9零〇一二三四五六七八九十百千万.])(?:1[0-7]|[0-9]|十[一二三四五六七]?|[零〇一二三四五六七八九])\\s*[岁歲歳]',
  '未\\s*[满滿]\\s*(?:18|十八)\\s*[岁歲歳]?'
].join('|'), 'gu')
const hidden = /[\x00-\x08\x0e-\x1f\x7f-\x9f\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/
function minorSpans(text) {
  const offsets = []
  let normalized = '', offset = 0
  for (const char of text) {
    for (const part of char.normalize('NFKC').toLowerCase()) {
      if (hidden.test(part)) continue
      normalized += '‐‑‒–—−'.includes(part) ? '-' : part
      for (let i = 0; i < part.length; i++) offsets.push([offset,offset + char.length])
    }
    offset += char.length
  }
  return Array.from(normalized.matchAll(minorPattern), ({index,0:value}) =>
    [offsets[index][0],offsets[index + value.length - 1][1]])
}

function filterTags(text, matches, record) {
  const original = leaves(text), kept = [], blocked = new Set()
  for (const leaf of original) {
    if (matches(leaf)) {
      blocked.add(leaf.key)
      record(render([leaf]))
    } else kept.push(leaf)
  }
  return {text:blocked.size ? render(kept) : text, original, blocked}
}

// A Latin tag can touch Chinese prose but not an ASCII identifier or artist prefix.
function phrasePattern(rules) {
  const patterns = [...rules].sort((a,b) => b.length - a.length).map(key => {
    const escaped = key.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&').replaceAll(' ','[ _\\t]+')
    const left = /^[a-z0-9]/.test(key) ? '(?<![a-z0-9_:\\\\])' : ''
    const right = /[a-z0-9]$/.test(key) ? '(?![a-z0-9_:]|[.-][a-z0-9_])' : ''
    return left + escaped + right
  })
  return new RegExp(patterns.join('|'), 'giu')
}

function filterProse(text, rules, protect, record) {
  if (!rules.size && !protect) return text
  const pattern = rules.size && phrasePattern(rules)
  function clean(value, hit = record) {
    if (protect) {
      for (const [start,end] of minorSpans(value).reverse()) {
        hit(value.slice(start,end))
        value = value.slice(0,start) + value.slice(end)
      }
    }
    return pattern ? value.replace(pattern, phrase => { hit(phrase); return '' }) : value
  }
  const pairs = groups(text)
  let out = '', start = 0
  for (let i = 0; i < text.length; i++) {
    const pair = pairs.get(i)
    if (!pair || pair.literal) continue
    out += clean(text.slice(start,i))
    const group = text.slice(i,pair.after)
    const kept = []
    let changed = false
    for (const leaf of leaves(group)) {
      const raw = clean(leaf.raw, phrase => record(render([{...leaf,raw:phrase}]))).trim()
      if (raw !== leaf.raw) changed = true
      if (raw) kept.push({...leaf,raw})
    }
    out += changed ? render(kept) : group
    start = pair.after
    i = start - 1
  }
  out += clean(text.slice(start))
  return out === text ? text : out.replace(/(^|[,，])(?:[ \t]*[,，])+/g,'$1').replace(/[,，]\s*$/,'').trim()
}

export function filterText(text, settings, local = draftFilter()) {
  if (!settings.enabled) return text
  return filterProse(text, rulesFor(settings,local).instruction, settings.minorProtection, () => {})
}

// Place hidden leaves next to surviving neighbors. Equal tags supplied by the AI
// never override local weights, including deliberately repeated weighted tags.
function restoreTags(answer, {original,blocked,text,raw}) {
  const kept = leaves(answer).filter(leaf => !blocked.has(leaf.key))
  if (render(kept) === text) return raw
  const positions = new Map()
  kept.forEach(({key},i) => {
    if (!positions.has(key)) positions.set(key,[])
    positions.get(key).push(i)
  })
  const anchors = original.map(leaf => positions.get(leaf.key)?.shift())
  // A partially retained weight group may have new neighbors in the reply.
  // Rejoin it only when the anchor still carries the exact original wrappers.
  const shared = new Map()
  original.forEach((leaf,i) => {
    const anchor = kept[anchors[i]]
    if (!anchor) return
    for (const [depth,wrapper] of leaf.wrappers.entries()) {
      const current = anchor.wrappers[depth]
      if (wrapper.open !== current?.open || wrapper.close !== current.close) break
      shared.set(wrapper,current)
    }
  })
  const slots = Array.from({length:kept.length + 1}, () => [])
  let previous = -1, next = 0, slot = 0
  original.forEach((leaf,i) => {
    if (!blocked.has(leaf.key)) {
      if (anchors[i] !== undefined) previous = anchors[i]
      return
    }
    while (next < original.length && (next <= i || anchors[next] === undefined)) next++
    const target = previous >= 0 ? previous + 1 : anchors[next] ?? Math.min(i,kept.length)
    slot = Math.max(slot,target)
    slots[slot].push({...leaf, wrappers:leaf.wrappers.map(w => shared.get(w) || w)})
  })
  kept.forEach((leaf,i) => slots[i].push(leaf))
  return render(slots.flat())
}

const personTag = /^(?:\d*(?:girls?|boys?|men|women|persons?|people)|solo|couple|multiple (?:girls|boys)|.* (?:hair|eyes|hairstyle))$/

// The phone normally stores characters by position. Keep imported IDs and give
// unnamed slots request-local IDs so a partial reply can target just one row.
function patchIds(cast) {
  const assigned = new Set(cast.filter(c => c.id != null).map(c => String(c.id)))
  return cast.map((row,i) => {
    if (row.id != null) return String(row.id)
    let id = String(i + 1)
    while (assigned.has(id)) id = '#' + id
    return id
  })
}

function mergePromptPatch(draft, patch, ids) {
  const words = (row,edit) => ({
    prompt:edit.prompt ?? row.prompt, negative:edit.negative ?? row.negative
  })
  const characters = structuredClone(draft.characters)
  const used = new Set()
  for (const [i,edit] of (patch.characters ?? []).entries()) {
    const id = edit.id == null ? ids[i] : String(edit.id)
    const slot = ids.indexOf(id)
    if (id != null) {
      if (used.has(id) || slot !== ids.lastIndexOf(id)) throw new SyntaxError('Ambiguous character ID')
      used.add(id)
    }
    if (slot !== -1) {
      Object.assign(characters[slot],words(characters[slot],edit))
    } else if (edit.prompt || edit.negative) {
      const row = words({prompt:'',negative:''},edit)
      if (id != null) row.id = id
      if (edit.name) row.name = edit.name
      if (edit.x != null && edit.y != null) Object.assign(row,{x:edit.x,y:edit.y})
      characters.push(row)
    }
  }
  return {...words(draft,patch),characters}
}

export function prepareSend({action, instruction, draft, reference, freeRelease = false}, settings, local = draftFilter()) {
  const removed = [], plans = []
  const rules = settings.enabled && rulesFor(settings,local)
  const record = (source,field,slot) => text => removed.push({source,field,slot,text,restore:source === 'draft'})
  const body = [rules ? filterProse(instruction,rules.instruction,settings.minorProtection,record('instruction','common',null)) : instruction]
  const context = action !== 'reverse'
  const ids = freeRelease && patchIds(draft.characters)
  const strip = rules && reference && settings.filterArtistReferences && settings.stripStyleReferenceCharacters &&
    (action === 'style' || reference.purpose === 'style')
  const identities = new Set()
  if (strip) {
    for (const c of reference.characters) {
      if (c.name) identities.add(identity(c.name))
      for (const tag of leaves(c.prompt)) identities.add(tag.key)
    }
  }

  function section(owner, source, slot = null) {
    const sync = rules && (source === 'draft' || settings.filterArtistReferences)
    function side(key, suffix) {
      const raw = owner[key]
      if (!sync) return raw
      const field = (slot === null ? 'scene' : 'character') + suffix
      const extra = source === 'draft' && slot !== null && rules.slots[slot+1]?.[field]
      const hide = leaf => rules[source][field].has(leaf.key) || (extra && extra.has(leaf.key)) ||
        (settings.minorProtection && minorSpans(leaf.raw).length) ||
        (source === 'reference' && strip && (slot !== null || identities.has(leaf.key) || personTag.test(leaf.key)))
      const result = filterTags(raw,hide,record(source,field,slot))
      if (source === 'draft' && result.blocked.size) plans.push({...result,raw,key,slot})
      return result.text
    }
    const row = {prompt:side('prompt','Positive'), negative:side('negative','Negative')}
    if (slot !== null) {
      if (freeRelease && source === 'draft') row.id = ids[slot]
      if (owner.name) row.name = sync ? 'Role ' + (slot + 1) : owner.name
      row.x = owner.x
      row.y = owner.y
    } else if (owner.characters) {
      const cast = owner.characters.map((c,i) => section(c,source,i))
      row.characters = source === 'reference' && strip ? [] : cast
    }
    return row
  }

  if (context && (draft.prompt || draft.negative || draft.characters.length)) {
    body.push('Current draft: ' + JSON.stringify(section(draft,'draft')))
  }
  if (context && reference) {
    const row = section(reference,'reference')
    const style = reference.text === reference.prompt ? row.prompt :
      section({prompt:reference.text,negative:''},'reference').prompt
    if (style) body.push((freeRelease ? 'Style reference: ' : 'Style reference (preserve weights and repetitions): ') + style)
    if (row.prompt !== style || row.negative || row.characters.length) {
      body.push('Reference draft: ' + JSON.stringify(row))
    }
  }

  const before = rules && context && structuredClone(draft.characters)
  function restore(answer) {
    // Resolve IDs before restoring per-slot tags. Never apply a filter plan for
    // character #1 to an edit for character #2 just because it arrived first.
    if (freeRelease) answer = mergePromptPatch(draft,answer,ids)
    if (!before) return answer
    const result = freeRelease ? answer : structuredClone(answer)
    const cast = result.characters
    // Do not duplicate a protected character trait if the AI echoes it into
    // another slot. Positive and negative captions remain independent.
    for (const key of ['prompt','negative']) {
      const hidden = new Set()
      for (const plan of plans) {
        if (plan.key === key && plan.slot !== null) for (const term of plan.blocked) hidden.add(term)
      }
      if (!hidden.size) continue
      for (const [i,row] of cast.entries()) {
        if (freeRelease && row[key] === before[i]?.[key]) continue
        // A slot-only rule may hide a term that was visible in another slot.
        const original = settings.characterRules && before[i] && new Set(terms(before[i],key))
        row[key] = filterTags(row[key],tag => hidden.has(tag.key) && !original?.has(tag.key),() => {}).text
      }
    }
    for (const plan of plans) {
      const {slot,key} = plan
      if (slot !== null && slot >= cast.length) {
        // A missing slot must not move its protected tags to the preceding character.
        cast.push(...structuredClone(before.slice(cast.length,slot + 1)))
      }
      const row = slot === null ? result : cast[slot]
      if (freeRelease && row[key] === plan.raw) continue
      row[key] = restoreTags(row[key],plan)
    }
    cast.forEach((row,i) => {
      const original = before[i]
      if (original?.name && (!row.name || /^Role \d+$/i.test(row.name))) row.name = original.name
      if (original?.x !== undefined && row.x === undefined) Object.assign(row,{x:original.x, y:original.y})
    })
    return result
  }
  return {text:body.filter(Boolean).join('\n'), removed, restore}
}
