import { lookup } from './tag-lexicon.js'

// Keep the default (IndexedDB) order for unranked folders, including new ones.
export function orderedFolders(names, order) {
  const remaining = new Set(names)
  return [...order.filter(name => remaining.delete(name)), ...remaining]
}

export function changedOrder(order, from, to) {
  if (!to || order.includes(to)) return order.filter(name => name !== from)
  return order.map(name => name === from ? to : name)
}

const negative = /(?:negative(?:[ _]+prompt)?|uc|undesired(?: content)?|(?:反向|负面|負面|负向)(?:提示[词詞])?|ネガティブ(?:プロンプト)?)\s*[:：]/i
const noise = /^(?:artist\s*[:：].*|by\s+.*|(?:rating|source|year)\s*[:：].*|score \d+(?: up)?|masterpiece|(?:best|high|amazing|great|good|top|normal|low|worst|very high) quality|(?:very )?aesthetic|(?:extremely |highly |ultra )?detailed|(?:high|low|absurd|incredibly ?absurd)res|(?:4|8|16)k|newest|recent|official art|no text|solo(?: focus)?|(?:\d+\+?|multiple) *(?:girls?|boys?|others?|women|men|people)|looking at viewer|simple background|no humans|sensitive|[n]?sfw|杰作|最佳质量|高质量|超高分辨率)$/i
const key = name => name.normalize('NFKC').toLowerCase().replace(/[\s_]+/g, '')

// A weight can cover several comma-separated tags. Remove negative groups
// before splitting so none of their contents become image or role hints.
export function namingTags(text) {
  const tags = text.split(negative, 1)[0]
    .replace(/-(?:\d+(?:\.\d*)?|\.\d+)::[\s\S]*?(?:::|$)/g, '')
    .replace(/(?<!\w)(?:\+?(?:\d+(?:\.\d*)?|\.\d+)|w)::|::|[{}\[\]]/gi, '')
    .replace(/[_\t ]+/g, ' ')
    .split(/[,，;；\n]/)
    .map(tag => tag.trim().replace(/^\((.*?)(?::[\d.]+)?\)$/, '$1').trim())
    .filter(tag => tag && !noise.test(tag) && !placeholder.test(tag) && !/^[\d.+\s-]+$/.test(tag))
  return [...new Set(tags)]
}

export function galleryLabel(value, limit) {
  const label = value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim()
    .replace(/\.(?:png|jpe?g|webp)$/i, '').replace(/^[. ]+|[. ]+$/g, '')
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(label)) return ''
  return Array.from(label).slice(0, limit).join('').replace(/[. ,·、]+$/, '')
}

const separator = /[+＋&＆、,，/／|;；]|\s+(?:and|x|×)\s+/i
const placeholder = /^(?:(?:character|char|role|角色|人物|キャラ)\s*#?\d*|unknown|none|null|n\/a|no (?:role|character)|未命名|无(?:(?:明确)?角色)?|未知|不明|路人|配角|girl|boy|woman|man|female|male)$/i
const prefix = /^(?:character|char|role|角色|人物)\s*\d*\s*[:：]\s*/i
const series = /\s*\\?\([^()]+\)$/

function roleParts(tag) {
  if (placeholder.test(tag)) return []
  return tag.split(separator).map(name => galleryLabel(name.replace(prefix, '').replace(series, ''), 64))
    .filter(name => name && !placeholder.test(name) && !noise.test(name))
}

function folderMap(folders) {
  return new Map(folders.filter(name => !separator.test(name)).map(name => [key(name), name]))
}

export function firstRole(value, folders) {
  const [role] = roleParts(value.trim())
  return role ? folderMap(folders).get(key(role)) || role : ''
}

// Attribute tags can describe a picture without identifying a character.
const feature = /\b(?:hair|eyes?|braid|ponytail|bangs|glasses|ears|ribbon|dress|shirt|skirt|uniform|hat|jacket|coat|boots|smile|blush|pose|portrait|body|background|lighting|sky|beach|garden|forest|rain|night|snow|street|sunset|lake|city|sea|outdoors|indoors)\b|[发髮瞳眼裙服衣]|背景/i
const properName = /^[A-Z][a-z]*(?: [A-Z][a-z]*)*$|^角色\D/

// Free-form positive prompts can mention a known name inside a sentence.
// Match whole words, longest first: "Ash Wind" must win over "Ash".
function mentions(name, folders) {
  if (!folders.size || !name.includes(' ')) return []
  const words = name.split(' ').map(key), found = []
  for (let i = 0; i < words.length; i++) {
    let phrase = '', hit
    for (let j = i; j < words.length; j++) {
      phrase += words[j]
      if (folders.has(phrase)) {
        hit = folders.get(phrase)
        i = j
      }
    }
    if (hit) found.push(hit)
  }
  return found
}

export function localOrganizeRecord({ params }, existingFolders) {
  const folders = folderMap(existingFolders)
  const scene = namingTags(params.prompt || '')
  const roles = new Map(), traits = []
  function add(names) {
    for (const name of names) {
      const id = key(name)
      if (!roles.has(id)) roles.set(id, folders.get(id) || name)
    }
  }
  function infer(tags, slot) {
    const matched = [], subjects = [], hints = []
    for (const tag of tags) {
      const knownTag = lookup(tag)
      const labeled = prefix.test(tag) || (!knownTag && series.test(tag))
      for (const name of roleParts(tag)) {
        const names = labeled || folders.has(key(name)) ? [name] : mentions(name, folders)
        if (names.length) {
          matched.push(...names)
          subjects.push(...names)
        } else if (!knownTag && !feature.test(name)) {
          if (properName.test(name)) subjects.push(name)
          else if (slot) hints.push(name)
        }
      }
    }
    if (slot) return (matched.length ? matched : subjects.length ? subjects : hints).slice(0, 1)
    // With multiple people, a later role already in the catalog must not
    // displace the first named subject simply because it is already known.
    const counts = params.prompt.split(negative, 1)[0].match(/\b(?:\d+|multiple)[ _]*(?:girls?|boys?|others?|people)\b/gi) || []
    const multi = counts.length > 1 || counts.some(value => !/^1\D/.test(value))
    return matched.length && !multi ? matched : subjects
  }
  for (const character of params.characters || []) {
    const tags = namingTags(character.prompt || character.positive || '')
    const names = namingTags(character.name || '').flatMap(roleParts)
    add(names.length ? names : infer(tags, true))
    traits.push(...tags)
  }
  if (!roles.size && scene.length) add(infer(scene, false))
  const describes = tag => !roleParts(tag).some(name => roles.has(key(name)) || mentions(name, roles).length)
  const details = scene.filter(describes)
  if (!details.length) details.push(...new Set(traits.filter(describes)))
  const summary = [...roles.values()].join('、')
  const title = galleryLabel([summary, details.slice(0, 2).join(', ')].filter(Boolean).join(' · '), 120)
  return { title, role:roles.values().next().value || '' }
}
