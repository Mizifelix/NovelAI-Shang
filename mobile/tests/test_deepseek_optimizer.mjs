import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { askAI, buildAIRequest, planSeries, testProvider } from '../web/ai-client.js'
import { applyDeepSeekOptimization, sanitizeDeepSeekUserText } from '../web/deepseek-optimizer.js'

const draft = {prompt:'sky', negative:'', characters:[]}
const request = {action:'write', text:'NAI5 sunrise', systemPrompt:'Edit the draft.'}
const config = {baseUrl:'https://example.invalid/v1', protocol:'openai', model:'deepseek-reasoner'}

function capture(t) {
  const sent = []
  const content = JSON.stringify(draft)
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    sent.push(options.body)
    return Response.json({choices:[{message:{content}}], output_text:content, content, candidates:[{content:{parts:[{text:content}]}}]})
  })
  return sent
}

test('Unchanged wire bytes for other families and disabled optimization', async t => {
  const sent = capture(t)
  // SHA-256 of the serialized request bodies before adding the optimizer.
  for (const [protocol, model, digest] of [
    ['openai','gpt-4o','94640f2083614478ab0a484a0ed9134908a0a554138ceaf2092e73b0991a8cc5'],
    ['responses','gpt-5','4ddbd45edef7c6974ed0b03016c5bb34705ce64454db0b1a1c80a326787fcec4'],
    ['gemini','gemini-2.5-pro','e85aedbba59be3ec7029c9d4c77ae8f2486cbb41df1e5022eeb169f6e7fb8f80'],
    ['claude','claude-sonnet-4','caf921b4eb7594f447d72f6267210beba7552f17de2e45955e74a716a74ade58'],
    ['openai','deepseek-reasoner','ca4e9766d8b7117915dfbb59d13dfd6ee01244a86ccc95a61fd8323e277be922'],
  ]) {
    const enabled = model !== 'deepseek-reasoner'
    const body = {model, messages:[]}
    assert.strictEqual(applyDeepSeekOptimization(body, {enabled}), body)
    await askAI({...config, protocol, model, thinking:'on', effort:'high', deepseekOptimizationEnabled:enabled}, request)
    assert.equal(createHash('sha256').update(sent.pop()).digest('hex'), digest, model)
  }
})

test('Version annotations preserve literal tags, code, drafts, weights and coordinates', () => {
  for (const alias of ['NovelAI V5','NovelAI 5','NovelAI5','NAI V5','nai5','NovelAI v4.5']) {
    const text = '请用' + alias + '写词 1.2::red hair::\nCurrent draft: {"characters":[{"name":"NAI5","x":0.25}]}'
    const annotated = sanitizeDeepSeekUserText(text)
    assert.match(annotated, /Danbooru.*weight::tag::/)
    assert.ok(annotated.endsWith(text))
    assert.equal(sanitizeDeepSeekUserText(annotated), annotated)
  }
  for (const literal of ['{"name":"NAI5"}', 'Current draft: {"name":"NAI5"}', '```js\n"NAI5"\n```',
    'use `NAI5`', 'artist:nai5_artist', '1.2::NAI5::', 'NAI50', 'NAI5.1']) {
    assert.equal(sanitizeDeepSeekUserText(literal), literal)
  }
})

test('Substring matching, immutable user-only multimodal annotation and sampling cap', () => {
  for (const model of ['DeepSeek','deepseek/deepseek-chat','ds-DeEpSeEk-v3','deepseek-flash','deepseek-v4-pro','deepseek-reasoner']) {
    const body = {model, temperature:0.95, messages:[
      {role:'assistant', content:'NAI5'}, {role:'user', content:[
        {type:'text', text:'NAI5'}, {type:'image_url', image_url:{url:'NAI5'}},
      ]},
    ]}
    const before = structuredClone(body)
    const result = applyDeepSeekOptimization(body)
    assert.deepEqual(body, before)
    assert.equal(result.model, model)
    assert.equal(result.messages[0].role, 'system')
    assert.match(result.messages[0].content, /weight::tag::/)
    assert.deepEqual(result.messages[1], before.messages[0])
    assert.match(result.messages[2].content[0].text, /Danbooru/)
    assert.deepEqual(result.messages[2].content[1], before.messages[1].content[1])
    assert.equal(result.temperature, 0.6)
    assert.deepEqual(applyDeepSeekOptimization(result), result)
    assert.equal(applyDeepSeekOptimization({...body, temperature:0.2}).temperature, 0.2)
  }
})

test('Prompt-only routing respects native fields and preserves image parts', () => {
  for (const protocol of ['openai','azure','responses','claude','gemini']) {
    const {body} = buildAIRequest({...config, protocol}, {
      system:'JSON only', text:'NAI5', jpeg:'data:image/jpeg;base64,QQ==', promptTask:true,
    })
    const data = JSON.parse(body)
    const rows = data.messages ?? data.input ?? data.contents
    const system = data.instructions ?? data.system ?? data.systemInstruction?.parts[0].text ?? rows[0].content
    assert.match(system, /Danbooru[\s\S]*JSON only$/)
    assert.equal((data.generationConfig ?? data).temperature, 0.6)
    assert.equal(data.thinking, undefined)
    assert.match((rows.at(-1).content ?? rows.at(-1).parts)[0].text, /Danbooru/)
    assert.match(body, /QQ==/)
  }
})

test('Only ordinary prompt actions optimize. Explicit thinking and effort take precedence', async t => {
  const sent = capture(t)
  const direct = {...config, baseUrl:'https://api.deepseek.com/v1'}
  for (const action of ['write','angle','style','optimize']) {
    assert.deepEqual(await askAI(direct, {...request, action}), draft)
    const body = JSON.parse(sent.pop())
    assert.equal(body.model, direct.model)
    assert.equal(body.messages.length, 2)
    assert.match(body.messages[0].content, /Danbooru[\s\S]*Edit the draft\.[\s\S]*Return ONLY JSON: .*characters/)
    assert.equal(body.thinking.type, 'disabled')
    assert.equal(body.temperature, 0.6)
  }
  await askAI({...direct, thinking:'on'}, request)
  assert.equal(JSON.parse(sent.pop()).thinking.type, 'enabled')
  await askAI({...direct, effort:'high'}, request)
  const effort = JSON.parse(sent.pop())
  assert.equal(effort.reasoning_effort, 'high')
  assert.equal(effort.thinking, undefined)
  for (const chatMode of ['pure_chat','strict']) await askAI(direct, {...request, chatMode})
  await testProvider(direct)
  await planSeries(direct, {system:'plan', text:'NAI5', count:3})
  assert.equal(sent.length, 4)
  for (const raw of sent) assert.doesNotMatch(raw, /temperature|thinking|Danbooru/)
})

test('Each environment switch independently disables optimization', () => {
  const body = {model:'deepseek-chat', messages:[]}
  for (const name of ['DEEPSEEK_OPTIMIZATION_ENABLED','SHANG_DEEPSEEK_OPTIMIZATION']) {
    const original = process.env[name]
    process.env[name] = '0'
    try {
      assert.strictEqual(applyDeepSeekOptimization(body), body)
    } finally {
      if (original === undefined) delete process.env[name]
      else process.env[name] = original
    }
  }
})
