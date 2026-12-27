import { checkAIRefusal, parseAIPromptResult } from './ai-client.js'
import { generationQuote, REFERENCE_POINTS } from './novelai-client.js'
import { prepareSend, promptTags, renderTags } from './send-filter.js'

export function newSeries() {
  return {
    mode:'continuous', story:'', novel:'', guide:'', count:4, autoCount:false, reason:'',
    styleLock:true, style:'', inherit:true, attach:false,
    preciseRefMode:'off', refSource:'initial', refType:'character&style', refStrength:0.6, refFidelity:1,
    cards:[]
  }
}

export function newCard(prompt = '') {
  return { title:'', scene:'', prompt, negative:'', characters:[], status:'pending', imageId:null }
}

export function splitScenes(text) {
  const lines = text.split(/[\r\n]+/).map(s => s.trim()).filter(Boolean)
  if (!lines.length || lines.length > 50) throw new Error('请每行填写一张正面提示词，最多 50 张')
  return lines.map(newCard)
}

export function extractStyle(text) {
  return renderTags(promptTags(text).filter(({key}) =>
    /^(?:artist\s*[:：]|by\s+|@)|\b(?:style|watercolou?r|oil painting|ink drawing|sketch|line ?art|cel shading|anime|illustration|digital art|pixel art|pastel|gouache|photorealistic|traditional media)\b|画风|水彩|水墨/i.test(key)))
}

// Compare complete, weighted tags across sources, not comma fragments inside a weight group.
export function mergeTags(...parts) {
  const seen = new Set(), out = []
  for (const part of parts) {
    for (const tag of promptTags(part)) {
      const key = renderTags([tag]).toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(tag)
    }
  }
  return renderTags(out)
}

function baseWords(series, draft) {
  return {
    prompt:mergeTags(series.styleLock ? series.style : '', series.inherit ? draft.prompt : ''),
    negative:series.inherit ? draft.negative : '',
    characters:series.inherit ? draft.characters : []
  }
}

export function seriesSend(series, draft, filters) {
  const novel = series.mode === 'novel'
  const input = novel ? series.novel : series.story
  if (!input.trim()) throw new Error(novel ? '请粘贴小说或脚本' : '请先填写剧情或场景变化')
  if (!series.autoCount && !(Number.isInteger(series.count) && series.count >= 2 && series.count <= 50)) {
    throw new Error('请设置 2–50 张')
  }
  const instruction = novel ? '原文：\n' + input + '\n镜头指导：' + series.guide : input
  // All user text, including the style anchor, crosses the same four-region filter as single drafts.
  const send = prepareSend({action:'write', instruction, draft:baseWords(series,draft)}, filters, draft.sendFilter)
  const system = [
    novel ? '将小说或脚本按节奏拆成连续分镜，忠实于原文和镜头指导。' : '将开场、剧情节点和结局规划为一组连续分镜。',
    series.autoCount ? '根据叙事节奏决定 2–50 张，在首项 count_reason 给出简短中文理由。' : '严格输出 ' + series.count + ' 张分镜。',
    '每一张都必须是独立、不同的 NovelAI 英文正面提示词。逐镜变化场景、动作、表情、机位、景别、构图和背景，禁止仅改序号或复用上一镜。',
    '延续人物编号、姓名、外貌、服饰与配色。已有画稿和画风词会在本地合并，只写本幕新增提示词，不要重复共同标签。角色按原槽位顺序，坐标 x,y 归一化到 0–1。',
    series.styleLock ? '所有分镜使用相同画师、画风和媒介，不要添加其他画风词。' : '',
    '只返回 JSON 数组，不要解释。格式：[{"title":"中文短标题","scene":"本幕中文镜头说明","prompt":"English tags","negative":"optional extra tags","characters":[{"name":"角色名","prompt":"action","negative":""}]}]。无角色变化时 characters 为 []。'
  ].join('\n')
  return { system, text:send.text, restore:send.restore, count:series.autoCount ? 50 : series.count }
}

// Scan complete top-level JSON values; ignore brackets in strings and surrounding prose.
function planJSON(raw) {
  const text = raw.match(/(?:```|~~~)(?:json)?\s*([\s\S]*?)(?:```|~~~)/i)?.[1] || raw
  let depth = 0, start, quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted && ch === '\\') i++
    else if (depth && ch === '"') quoted = !quoted
    else if (quoted) continue
    else if (ch === '[' || ch === '{') {
      if (!depth) start = i
      depth++
    } else if (depth && (ch === ']' || ch === '}')) {
      if (--depth) continue
      const json = text.slice(start,i + 1).replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g, s => s.startsWith(',') ? '' : s)
      let value
      try {
        value = JSON.parse(json)
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        continue
      }
      const rows = Array.isArray(value) ? value : value.frames ?? value.steps ?? value.scenes ?? value.cards
      if (Array.isArray(rows)) return {rows, reason:value.count_reason ?? value.reason ?? rows[0]?.count_reason}
    }
  }
  throw new Error('AI 未返回有效分镜数组，已保留原队列')
}

const label = value => typeof value === 'string' ? value.trim() : ''
export function parseSeriesPlan(raw, series, restore) {
  checkAIRefusal(raw)
  const {rows,reason} = planJSON(raw)
  if (rows.length < 2 || rows.length > 50 || !series.autoCount && rows.length !== series.count) {
    throw new Error('分镜数量应为 ' + (series.autoCount ? '2–50' : series.count) + ' 张，已保留原队列')
  }
  const cards = rows.map(item => {
    const row = typeof item === 'string' ? {prompt:item} : item
    if (!label(row?.prompt)) throw new Error('存在空分镜，已保留原队列')
    const parsed = parseAIPromptResult(row)
    const words = restore(parsed)
    return {...newCard(), ...words, title:label(row.title), scene:label(row.scene)}
  })
  checkPrompts(cards)
  return {cards, reason:series.autoCount ? label(reason) : ''}
}

export function checkPrompts(rows) {
  const seen = new Set()
  for (const [index,row] of rows.entries()) {
    const key = row.prompt.trim().replace(/[\s_]+/g,' ').replace(/\s*[,，]\s*/g,',').toLowerCase()
    if (!key) throw new Error('请填写第 ' + (index + 1) + ' 张的正面提示词')
    if (seen.has(key)) throw new Error('第 ' + (index + 1) + ' 张提示词重复，请修改分镜')
    seen.add(key)
  }
}

export function frameDraft(series, draft, index) {
  const { model, width, height, steps, scale, sampler, noise_schedule, sendFilter, seed } = draft
  const base = baseWords(series,draft)
  const card = series.cards[index]
  const size = Math.max(base.characters.length,card.characters.length)
  const characters = Array.from({length:size}, (_,i) => {
    const role = base.characters[i], change = card.characters[i]
    return {
      x:(i + 1) / (size + 1), y:0.5, ...role, ...change,
      prompt:mergeTags(role?.prompt ?? '',change?.prompt ?? ''),
      negative:mergeTags(role?.negative ?? '',change?.negative ?? '')
    }
  })
  // Explicit allow-list: never inherit a draft image, mask, reference list or request.
  return {
    model, width, height, steps, scale, sampler, noise_schedule, sendFilter,
    seed:seed === '' ? crypto.getRandomValues(new Uint32Array(1))[0] : (Number(seed) + index) >>> 0,
    prompt:mergeTags(base.prompt,card.prompt), negative:mergeTags(base.negative,card.negative), characters
  }
}

// Quotes and execution must resolve exactly the same dependency, even for a partial retry.
export function referenceSource(mode, index) {
  if (mode === 'canvas') return 'canvas'
  if (index && mode === 'initial') return 0
  if (index && mode === 'previous') return index - 1
  return null
}

export function referenceId(series, index, canvasId) {
  const source = referenceSource(series.preciseRefMode,index)
  if (source === null) return null
  const id = source === 'canvas' ? canvasId : series.cards[source].imageId
  if (!id) throw new Error(source === 'canvas' ? '当前画布无图，请先导入或生成图片' : '请先生成第 ' + (source + 1) + ' 张参考图')
  return id
}

export function seriesQuote(draft, account, mode, indices) {
  const {model,width,height,steps} = draft
  let referenceCount = 0
  const quotes = indices.map(index => {
    const use = Number(referenceSource(mode,index) !== null)
    referenceCount += use
    return generationQuote({model,width,height,steps,referenceCount:use},account)
  })
  const cost = {count:indices.length, referenceCount, referenceCost:referenceCount * REFERENCE_POINTS}
  if (!account) return {...cost, known:false}
  const total = quotes.reduce((n,row) => n + row.total,0)
  return {...cost, known:true, total, after:account.anlas-total, note:quotes[0]?.note}
}
