import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { crc32, deflateRawSync, deflateSync } from 'node:zlib'
import { withChrome } from './chrome.mjs'
import {
  MODELS, SAMPLERS, generate, generationPayload, subscription, probeThird, estimate, generationQuote,
  directorQuote, fitsUpscale, upscale, upscaleQuote, unzipImages
} from '../web/novelai-client.js'
import { readPngMeta, writePngMeta } from '../web/png-meta.js'

const v5Models = ['nai-diffusion-5-full', 'nai-diffusion-5-curated']

const draft = {
  model: 'nai-diffusion-4-5-full', prompt: 'garden', negative: 'fog',
  width: 832, height: 1216, steps: 28, scale: 5, sampler: 'k_euler_ancestral', seed: 0,
  characters: [
    { prompt: 'red coat', negative: 'hat', x: 0, y: 1 },
    { prompt: 'blue coat', negative: 'glasses', x: 0.74, y: 0.4 }
  ]
}

const opus = { active:true, tier:3, usage:{isNegative:false}, anlas:42 }

test('NovelAI: V5 Full first, Curated, V4.5, V4, V3, samplers and mirrored character positions', () => {
  assert.deepEqual(Object.keys(MODELS), [
    ...v5Models,
    'nai-diffusion-4-5-full', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-full', 'nai-diffusion-3'
  ])
  assert.deepEqual(Object.values(MODELS), ['V5 Full', 'V5 Curated', 'V4.5 Full', 'V4.5 Curated', 'V4 Full', 'V3'])
  for (const model of Object.keys(MODELS)) {
    for (const sampler of Object.keys(SAMPLERS)) {
      const { action, input, parameters: p } = generationPayload({ ...draft, model, sampler })
      assert.equal(action, 'generate')
      assert.equal(p.sampler, sampler)
      assert.equal(p.seed, 0)
      assert.equal(p.n_samples, 1)
      if (model === 'nai-diffusion-3') {
        assert.equal(input, 'garden, red coat, blue coat')
        assert.equal(p.negative_prompt, 'fog, hat, glasses')
        assert.ok(!('v4_prompt' in p) && !('v4_negative_prompt' in p))
      } else {
        assert.equal(p.v4_prompt.use_coords, true)
        for (const [caption, key] of [[p.v4_prompt.caption, 'prompt'], [p.v4_negative_prompt.caption, 'negative']]) {
          assert.equal(caption.base_caption, draft[key])
          assert.deepEqual(caption.char_captions, draft.characters.map(c => ({
            char_caption: c[key], centers: [{ x: c.x, y: c.y }]
          })))
        }
      }
    }
  }
  assert.throws(() => generationPayload({ ...draft, seed: 2 ** 32 }), RangeError)
  assert.throws(() => generationPayload({ ...draft, characters: [{ x: -1, y: 1 }] }), RangeError)
  const seed = generationPayload({ ...draft, seed: '' }).parameters.seed
  assert.ok(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32)
})

test('NovelAI: character-only positive captions and desktop payload constants', () => {
  for (const model of [...v5Models, draft.model]) {
    const { input, parameters:p } = generationPayload({ ...draft, model, prompt:'' })
    assert.equal(input, '')
    assert.equal(p.v4_prompt.caption.base_caption, '')
    assert.equal(p.v4_prompt.caption.char_captions[0].char_caption, 'red coat')
    assert.equal(p.v4_negative_prompt.caption.char_captions[1].char_caption, 'glasses')
    assert.equal(p.params_version, 3)
    assert.equal(p.noise_schedule, 'karras')
    assert.equal(p.cfg_rescale, 0)
    assert.equal(p.image_format, 'png')
    assert.equal(generationPayload({ ...draft, model, noise_schedule:'native' }).parameters.noise_schedule, 'native')
  }
  assert.throws(() => generationPayload({ ...draft, prompt:'  ', characters:[] }), /提示词/)
  assert.throws(() => generationPayload({ ...draft, noise_schedule:'unsupported' }), /noise schedule/)
})

test('NovelAI: desktop estimate_cost modes, eligibility, references and allowance boundaries', () => {
  const v5 = { ...draft, model:v5Models[0] }
  assert.deepEqual(generationQuote(v5, null), { known:false, account:null })
  assert.equal(generationQuote(draft).known, false)
  for (const [params, account, mode, note, cost] of [
    [draft, opus, 'free', 'opusFree', 0],
    [v5, opus, 'allowance', 'quotaFree', 0],
    [v5, { ...opus, usage:null }, 'uncertain', 'quotaUnknown', 30],
    [v5, { ...opus, usage:{isNegative:true} }, 'paid', 'quotaSpent', 30],
    [v5, { ...opus, active:false, opus:true }, 'paid', 'paidGeneration', 30],
    [v5, { ...opus, tier:2, opus:true }, 'paid', 'paidGeneration', 30],
    [{ ...v5, steps:29 }, opus, 'paid', 'overSteps', 30],
    [{ ...v5, width:1024, height:1024 }, opus, 'allowance', 'quotaFree', 0],
    [{ ...v5, width:1024, height:1536 }, opus, 'paid', 'overSize', 45],
    [{ ...draft, width:1024, height:1536, steps:29 }, opus, 'paid', 'overStepsSize', 31],
    [{ ...v5, referenceCount:2 }, opus, 'reference', 'quotaFree', 10],
    [{ ...draft, referenceCount:4 }, opus, 'reference', 'opusFree', 20],
    [{ ...v5, image:true, strength:0.5 }, opus, 'paid', 'image', 15],
    [{ ...v5, image:true, mask:true, strength:0.65, referenceCount:2 }, opus, 'paid', 'inpaint', 30]
  ]) {
    const q = generationQuote(params, account)
    assert.deepEqual([q.known,q.mode,q.note,q.cost], [true,mode,note,cost])
  }
  const q = generationQuote({ ...v5, image:true, mask:true, strength:0.65, referenceCount:2, count:3 }, opus)
  assert.deepEqual([q.inpaintRef,q.referenceCount,q.referenceCost,q.total,q.after,q.affordable],
    [true,2,10,90,-48,false])
  assert.equal(generationQuote({ ...draft, width:2048, height:1536 }, opus).overLimit, false)
  assert.equal(generationQuote({ ...draft, width:2048, height:1600 }, opus).overLimit, true)
})

test('NovelAI: 1–50 steps and batch quotes charge one single-image request at a time', () => {
  for (const [steps, cost] of [[1, 0], [23, 0], [28, 0], [35, 36], [50, 50]]) {
    for (const count of [1, 2, 3, 4, 8, 50]) {
      const params = { ...draft, model:v5Models[0], steps, count }
      const q = generationQuote(params, opus)
      assert.deepEqual([q.count, q.cost, q.total, q.after, q.affordable],
        [count, cost, cost * count, opus.anlas - cost * count, opus.anlas >= cost * count])
      assert.equal(q.note, steps > 28 ? 'overSteps' : 'quotaFree')
      const { parameters } = generationPayload(params)
      assert.equal(parameters.steps, steps)
      assert.equal(parameters.n_samples, 1)
    }
  }
  for (const steps of [0, 1.5, 51]) assert.throws(() => generationPayload({ ...draft, steps }), RangeError)
})

test('NovelAI: paid ceiling rounds pixels before model and edit multipliers for every step', () => {
  for (const model of [draft.model, ...v5Models]) {
    for (const [width,height] of [[64,64],[832,1216],[1024,1024],[1152,896],[2048,2048]]) {
      const pixels = width * height
      for (let steps=1; steps<=50; steps++) {
        const base = Math.ceil(2.951823174884865e-6 * pixels + 5.753298233447344e-7 * pixels * steps)
        for (const strength of [0.01,0.55,0.65,1]) {
          const paid = Math.max(2,Math.ceil(base * (model === draft.model ? 1 : 1.5) * strength))
          const params = { model,width,height,steps,image:true,mask:true,strength,referenceCount:2 }
          const q = generationQuote(params,opus)
          assert.equal(q.paidPerImage, paid + 10)
          assert.equal(q.cost, q.paidPerImage)
        }
      }
    }
  }
})

test('NovelAI: V5 22-character limit, 1.5× billing, Opus quotas and paid inpaint with references', () => {
  const cast = Array.from({ length:23 }, (_, i) => ({ prompt:'p' + i, negative:'n' + i, x:i/24, y:0.5 }))
  for (const model of Object.keys(MODELS)) {
    const limit = v5Models.includes(model) ? 22 : 6
    const params = { ...draft, model, characters:cast.slice(0,limit) }
    const payload = generationPayload(params)
    assert.equal(payload.model, model)
    assert.throws(() => generationPayload({ ...params, characters:cast.slice(0,limit + 1) }), RangeError)
    if (!v5Models.includes(model)) continue
    assert.equal(payload.parameters.v4_prompt.caption.char_captions.length, 22)
    assert.equal(payload.parameters.v4_negative_prompt.caption.char_captions[21].char_caption, 'n21')
    assert.equal(estimate(params), 30)
    assert.equal(estimate({ ...params, width:64, height:64, steps:1 }), 2)
    assert.equal(estimate(params, true), 0)
    assert.equal(estimate({ ...params, width:1024, height:1024, usage:{ isNegative:false } }, true), 0)
    assert.equal(estimate({ ...params, steps:29 }, true), 30)
    assert.equal(estimate({ ...params, steps:50 }, true), 50)
    assert.equal(estimate({ ...params, width:1024, height:1536 }, true), 45)
    assert.equal(generationQuote(params, { ...opus, usage:null }).cost, 30)
    assert.equal(generationQuote(params, { ...opus, usage:{ isNegative:true } }).cost, 30)
    assert.equal(generationQuote({ ...params, referenceCount:4 }, opus).cost, 20)
    assert.deepEqual(generationQuote({ ...params, usage:null }, true), { cost:30, note:'quotaUnknown' })
    assert.deepEqual(generationQuote({ ...params, usage:{ isNegative:true } }, true), { cost:30, note:'quotaSpent' })
    assert.deepEqual(generationQuote({ ...params, referenceCount:4, usage:{ isNegative:false } }, true),
      { cost:20, note:'quotaFree' })
    const reference = { image:'PNG', type:'style', strength:0.5, fidelity:0.8 }
    const edit = { ...params, image:'base', strength:0.65, reference }
    assert.equal(estimate(edit, true), 25)
    assert.equal(generationPayload(edit).action, 'img2img')
    const infill = generationPayload({ ...edit, mask:'mask' })
    assert.equal(infill.model, model + '-inpainting')
    assert.equal(infill.action, 'infill')
    assert.equal(infill.parameters.mask, 'mask')
    assert.deepEqual(infill.parameters.director_reference_images, ['PNG'])
  }
})

test('NovelAI: img2img, full & partial inpaint and cost boundaries', () => {
  const edit = { ...draft, image: 'AQ==', strength: 0.5 }
  const img = generationPayload(edit)
  assert.equal(img.action, 'img2img')
  assert.equal(img.parameters.extra_noise_seed, 0)
  assert.equal(img.parameters.strength, 0.5)
  assert.equal(img.parameters.noise, 0)
  for (const noise of [0, 0.25, 1]) assert.equal(generationPayload({ ...edit, noise }).parameters.noise, noise)
  for (const noise of [-0.01, 1.01]) assert.throws(() => generationPayload({ ...edit, noise }), RangeError)
  assert.ok(!('mask' in img.parameters))
  const painted = generationPayload({ ...edit, mask: 'Ag==', noise: 0.25 })
  assert.equal(painted.action, 'infill')
  assert.equal(painted.parameters.noise, 0)
  assert.equal(painted.model, draft.model + '-inpainting')
  assert.equal(painted.parameters.mask, 'Ag==')
  assert.equal(painted.parameters.inpaintImg2ImgStrength, 0.5)
  assert.deepEqual(painted.parameters.img2img, { strength: 0.5, color_correct: true })
  const full = generationPayload({ ...edit, mask: 'Ag==', strength: 1 })
  assert.equal(full.parameters.add_original_image, true)
  assert.ok(!('img2img' in full.parameters))
  assert.equal(estimate(draft), 20)
  assert.equal(estimate(draft, true), 0)
  assert.equal(estimate({ ...draft, steps: 50 }, true), 33)
  assert.equal(estimate({ ...draft, width: 1024, height: 1536 }, true), 30)
  assert.equal(estimate(edit, true), 10)
})

test('NovelAI: V5 and V4.5 Precise Reference; +5 Anlas for generation and edits', () => {
  const reference = { image: 'AQ==', type: 'character&style', strength: 0.75, fidelity: 0.875 }
  const params = { ...draft, reference }
  for (const model of [...v5Models, 'nai-diffusion-4-5-full', 'nai-diffusion-4-5-curated']) {
    for (const type of ['character', 'style', 'character&style']) {
      const { parameters: p } = generationPayload({ ...params, model, reference: { ...reference, type } })
      assert.deepEqual(p.director_reference_images, ['AQ=='])
      assert.deepEqual(p.director_reference_descriptions, [{ caption: { base_caption: type, char_captions: [] }, legacy_uc: false }])
      assert.deepEqual(p.director_reference_information_extracted, [1])
      assert.deepEqual(p.director_reference_strength_values, [0.75])
      assert.deepEqual(p.director_reference_secondary_strength_values, [0.125])
    }
  }
  assert.equal(estimate(params, true), 5)
  assert.equal(estimate(params), 25)
  assert.equal(estimate({ ...params, steps: 50 }, true), 38)
  for (const mask of [undefined, 'Aw==']) {
    const edit = { ...params, image: 'Ag==', strength: 0.5, mask }
    assert.equal(estimate(edit, true), 15)
    assert.deepEqual(generationPayload(edit).parameters.director_reference_images, ['AQ=='])
    assert.equal(generationQuote(edit,opus).inpaintRef, false)
  }
  for (const model of ['nai-diffusion-3', 'nai-diffusion-4-full']) {
    assert.throws(() => generationPayload({ ...params, model }), /V4\.5/)
  }
  for (const invalid of [{ type: 'outfit' }, { strength: 1.01 }, { fidelity: -0.01 }]) {
    assert.throws(() => generationPayload({ ...draft, reference: { ...reference, ...invalid } }), /[Rr]eference/)
  }
})

test('NovelAI: ordered V4.5 multi-reference fields, quote and four-image limit', () => {
  const reference = ['style', 'character', 'character&style', 'style'].map((type, i) => ({
    image: 'PNG' + i, type, strength: [0.1, 0.4, 0.7, 1][i], fidelity: i / 4
  }))
  for (let n = 0; n <= 4; n++) {
    const params = { ...draft, reference: reference.slice(0, n) }
    assert.equal(estimate(params, true), 5 * n)
    assert.equal(estimate({ ...draft, referenceCount:n }), 20 + 5 * n)
    assert.equal(estimate({ ...params, image:'png', strength:0.5 }), 10 + 5 * n)
  }
  const { parameters:p } = generationPayload({ ...draft, reference })
  assert.deepEqual(p.director_reference_images, ['PNG0','PNG1','PNG2','PNG3'])
  assert.deepEqual(p.director_reference_descriptions.map(d => d.caption.base_caption),
    ['style','character','character&style','style'])
  assert.deepEqual(p.director_reference_information_extracted, [1,1,1,1])
  assert.deepEqual(p.director_reference_strength_values, [0.1,0.4,0.7,1])
  assert.deepEqual(p.director_reference_secondary_strength_values, [1,0.75,0.5,0.25])
  assert.ok(!('director_reference_images' in generationPayload({ ...draft, reference:[] }).parameters))
  assert.throws(() => generationPayload({ ...draft, reference:[...reference, reference[0]] }), RangeError)
  assert.throws(() => generationPayload({ ...draft, reference:[reference[0], { ...reference[1], strength:0 }] }), RangeError)
})

test('NovelAI: subscription sums fixed and purchased Anlas, checks Opus and V5 usage without network', async t => {
  let active = true, usage = { isNegative:false }
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://image.novelai.net/user/subscription')
    assert.equal(options.method, 'GET')
    assert.equal(options.headers.Authorization, 'Bearer offline')
    return Response.json({
      tier: 3, active, usage, trainingStepsLeft: { fixedTrainingStepsLeft: 41, purchasedTrainingSteps: 2 }
    })
  })
  assert.deepEqual(await subscription('offline'), { anlas: 43, opus: true, tier:3, active, usage })
  usage = { isNegative:true }
  assert.deepEqual(await subscription('offline'), { anlas: 43, opus: true, tier:3, active, usage })
  usage = { isNegative:'false' }
  await assert.rejects(subscription('offline'), /V5 额度/)
  usage = undefined
  active = false
  assert.deepEqual(await subscription('Bearer offline'), { anlas: 43, opus: false, tier:3, active, usage:null })
  assert.equal(mock.mock.callCount(), 4)
})

test('Third-party: read-only 404 fallback, billing separation and no tier-based Opus', async t => {
  const site = 'https://gateway.invalid/nai'
  const calls = []
  const info = {active:true,tier:3,usage:{isNegative:false},
    trainingStepsLeft:{fixedTrainingStepsLeft:15,purchasedTrainingSteps:4}}
  let replies = [new Response(null,{status:404}), Response.json({
    subscription:{...info,shang_relay:{available_credits:7}}, metadata:'private'
  })]
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls.push({url,...options})
    return replies.shift()
  })
  const probe = () => probeThird(site + '/','Bearer Bearer fixture')
  const account = await probe()
  assert.deepEqual(calls.map(c => c.url),[site + '/user/subscription',site + '/user/data'])
  assert.ok(calls.every(c => c.method === 'GET' && !c.body && c.headers.Authorization === 'Bearer fixture' &&
    c.credentials === 'omit' && c.redirect === 'error' && c.signal === calls[0].signal))
  assert.equal(account.credits,7)
  assert.equal(account.anlas,null)
  assert.equal(account.balance_unit,'credits')
  assert.equal(account.billing_kind,'shang_compatible')
  assert.doesNotMatch(JSON.stringify(account),/private|fixture/)
  replies = [Response.json(info), Response.json({shang_relay:{balance:0},subscription:info}),
    Response.json({}), new Response(null,{status:404}), new Response(null,{status:404})]
  const other = await probe(), zero = await probe(), unknown = await probe(), unavailable = await probe()
  assert.equal(other.anlas,19)
  assert.equal(other.credits,null)
  assert.equal(other.balance_unit,'anlas')
  assert.equal(zero.credits,0)
  assert.equal(unknown.balance_unknown,true)
  assert.ok(!unknown.unavailable)
  assert.equal(unavailable.unavailable,true)
  for (const result of [account,other,zero,unknown,unavailable]) {
    assert.equal(result.opus,false)
    assert.equal(result.official_free_entitlement,false)
    assert.equal(result.active,false)
    assert.equal(generationQuote(draft,{...result,active:true,tier:3}).known,false)
  }
})

test('Third-party: non-404 statuses, invalid replies and byte limits never retry or echo upstream',async t => {
  let response
  const requests = t.mock.method(globalThis,'fetch',async () => response)
  const probe = () => probeThird('https://image.novelai.net','fixture')
  const statuses = [201,204,302,401,403,429,500,502,503]
  for (const status of statuses) {
    response = new Response(status === 204 ? null : '{"message":"private"}',{status})
    await assert.rejects(probe(),error => error.status === status &&
      error.message.includes(String(status)) && !/private|fixture/.test(error.message))
  }
  assert.equal(requests.mock.callCount(),statuses.length)
  for (response of [new Response(' \n <html>private'),new Response('{}',{headers:{'Content-Type':'text/html'}})]) {
    await assert.rejects(probe(),e => e.html === true && e.status === 200 && !e.message.includes('private'))
  }
  for (response of [Response.json([]),Response.json(null),new Response('private'),
    new Response('{}',{headers:{'Content-Length':'5'}})]) {
    await assert.rejects(probe(),e => e.status === 200 && !e.message.includes('private'))
  }
  response = new Response('{}',{headers:{'Content-Length':'262145'}})
  await assert.rejects(probe(),/256 KiB/)
  const full = JSON.stringify({data:'字'.repeat(87377) + 'ab'})
  assert.equal(Buffer.byteLength(full),256*1024)
  response = new Response(full)
  assert.equal((await probe()).balance_unknown,true)
  response = new Response(full + ' ')
  await assert.rejects(probe(),/256 KiB/)
})

test('Third-party: private literals and invalid bases rejected offline; one 10 s deadline and caller cancellation', async t => {
  const requests = t.mock.method(globalThis,'fetch',async (url,{signal}) =>
    new Promise((resolve,reject) => signal.addEventListener('abort',() => reject(signal.reason))))
  for (const host of ['localhost.','sub.localhost','127.1','0x7f000001','10.0.0.1','100.64.0.1','169.254.169.254',
    '172.16.0.1','192.168.0.1','192.0.2.1','198.18.0.1','203.0.113.1','224.1.2.3','[::1]','[::ffff:127.0.0.1]',
    '[fd01::1]','[fe80::1]','[2001:db8::1]','[2002:7f00::1]','[3fff::1]','gateway.invalid:0']) {
    await assert.rejects(probeThird('https://' + host,'fixture'),/HTTPS/)
  }
  for (const site of ['http://gateway.invalid','https://gateway.invalid?x=1','https://name@proxy']) {
    await assert.rejects(probeThird(site,'fixture'),/HTTPS/)
  }
  assert.equal(requests.mock.callCount(),0)
  const site = 'https://gateway.invalid'
  const controller = new AbortController()
  const pending = probeThird(site,'fixture',controller.signal)
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  let expire
  t.mock.method(globalThis,'setTimeout',(fn,delay) => {
    assert.equal(delay,10000)
    expire = fn
  })
  const timed = probeThird(site,'fixture')
  expire()
  await assert.rejects(timed,/超时/)
  assert.equal(requests.mock.callCount(),2)
})

test('NovelAI: HTTP hints, JSON message redaction, invalid subscription and abort (offline)', async t => {
  let response
  const mock = t.mock.method(globalThis, 'fetch', async (url, {method,headers}) => {
    if (method === 'POST') {
      assert.equal(url, 'https://image.novelai.net/ai/generate-image')
      assert.equal(headers['Content-Type'], 'application/json')
      assert.equal(headers.Accept, 'application/zip')
    }
    return response
  })
  const token = 'offline-fixture'
  for (const [status,hint] of [[401,'Token 无效'],[402,'Anlas 余额不足'],[404,'模型'],[429,'过于频繁'],[500,'官网繁忙'],[502,'官网繁忙']]) {
    response = Response.json({ message:'upstream: ' + token + ' Bearer ' + token }, { status })
    await assert.rejects(generate(token,draft), error => {
      assert.equal(error.status, status)
      assert.ok(error.message.includes(hint) && error.message.includes('upstream:'))
      assert.ok(!error.message.includes(token))
      return true
    })
  }
  response = new Response('<html>' + token + '</html>', { status:502 })
  await assert.rejects(subscription(token), { status:502, message:'NovelAI 官网繁忙，请稍后再试 (502)' })
  response = new Response(token)
  await assert.rejects(subscription(token), /有效的 JSON/)
  response = Response.json({ tier:3, active:true })
  await assert.rejects(subscription(token), /余额信息不完整/)
  response = Response.json({ tier:3, active:'true' })
  await assert.rejects(subscription(token), /订阅信息不完整/)
  const count = mock.mock.callCount()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(generate(token,draft,controller.signal), { name:'AbortError' })
  assert.equal(mock.mock.callCount(),count)
})

test('NovelAI: native transport diagnostics keep only kind and request host across three languages', async t => {
  globalThis.window = globalThis
  globalThis.document = {documentElement:{lang:'zh-CN'}}
  t.after(() => {
    delete globalThis.ShangAndroid
    delete globalThis.__shangHttpCallback
    delete globalThis.window
    delete globalThis.document
  })
  let reply
  let calls = 0
  globalThis.ShangAndroid = {httpRequest(id) {
    calls++
    window.__shangHttpCallback(id,JSON.stringify(reply))
  }}
  const {request} = await import('../web/http.js?diagnostics')
  const host = 'image.novelai.net'
  const send = () => request({url:'https://' + host + '/ai/generate-image?key=private',method:'POST',
    headers:{Authorization:'Bearer fixture'},body:'{}'})
  for (const [kind,hint] of Object.entries({offline:'手机未联网',timeout:'连接 image.novelai.net 超时',
    dns:'DNS 解析失败',ssl:'SSL 证书异常',refused:'无法连接目标服务器',io:'网络连接中断'})) {
    reply = {error:'IOException private',errorKind:kind,host:'private.invalid?key=private'}
    await assert.rejects(send(),error => {
      assert.equal(error.errorKind,kind)
      assert.equal(error.host,host)
      assert.ok(error.message.includes(hint))
      assert.doesNotMatch(error.message,/fixture|private|Authorization|Exception/)
      return true
    })
  }
  assert.equal(calls,6,'No automatic POST retry')
  const probe = () => request({url:'https://relay.invalid/user/subscription',method:'GET',thirdParty:true})
  reply = {status:200,headers:{'content-type':['text/html']},body:'{}'}
  await assert.rejects(probe(),{html:true})
  reply = {status:200,body:'字'.repeat(90000)}
  await assert.rejects(probe(),/256 KiB/)
  reply = {error:'TooLarge',errorKind:'tooLarge'}
  await assert.rejects(probe(),/256 KiB/)
  reply = {status:403}
  await assert.rejects(probe(),{status:403})
  for (const [status,hint] of [[401,'NovelAI Token 无效 (401)'],[402,'Anlas 余额不足 (402)'],[429,'请求过于频繁']]) {
    reply = {status,body:JSON.stringify({message:'Authorization: Bearer fixture'})}
    await assert.rejects(send(),e => e.status === status && e.message.includes(hint) && !e.message.includes('fixture'))
  }
  for (const [lang,hint,limited] of [['en','timed out','Rate limited'],['ja','タイムアウト','リクエストが多すぎます']]) {
    document.documentElement.lang = lang
    reply = {error:'SocketTimeoutException',errorKind:'timeout',host}
    await assert.rejects(send(),e => e.message.includes(hint))
    reply = {status:429,body:'{}'}
    await assert.rejects(send(),e => e.message.includes(limited))
  }
})

test('NovelAI: Director saver fits ≤1 MP; background removal stays paid', () => {
  for (const [w, h] of [[832, 1216], [4000, 3000], [1344, 768], [203, 99], [1024, 1024]]) {
    const { width, height, cost } = directorQuote(w, h, 'sketch', true, true)
    assert.ok(width * height <= 1048576)
    assert.ok(Math.abs(width / height - w / h) < 0.005)
    assert.equal(cost, 0)
  }
  assert.deepEqual(directorQuote(2048, 2048, 'bg-removal', true, true), { width: 1024, height: 1024, cost: 65 })
  assert.deepEqual(directorQuote(2048, 2048, 'line-art', false, true), { width: 1773, height: 1773, cost: 60 })
  assert.equal(directorQuote(832, 1216, 'emotion').cost, 20)
})

test('NovelAI: 2× quotes one request per ≤1 MP tile within the output limits', () => {
  assert.deepEqual(upscaleQuote(832, 1216, 2), { width: 1664, height: 2432, cost: 1 })
  assert.deepEqual(upscaleQuote(1024, 1024, 2), { width: 2048, height: 2048, cost: 1 })
  assert.deepEqual(upscaleQuote(1025, 1024, 2), { width: 2050, height: 2048, cost: 2 })
  assert.deepEqual(upscaleQuote(2048, 2048, 2), { width: 4096, height: 4096, cost: 6 })
  assert.ok(fitsUpscale(8192, 2048, 2))
  assert.throws(() => upscaleQuote(4097, 4096, 2), /64 MP/)
  assert.throws(() => upscaleQuote(8193, 64, 2), /16384/)
})

test('NovelAI: reject any factor but numeric 2 before decoding or billing', async () => {
  const error = { name:'RangeError', message:'Upscale: 2× only' }
  for (const scale of [4, 3, 1, 0, 2.5, '2', null, undefined]) {
    assert.equal(fitsUpscale(256, 256, scale), false)
    assert.throws(() => upscaleQuote(256, 256, scale), error)
    await assert.rejects(upscale('offline', new Blob(), scale), error)
  }
})

export function chunk(kind, data) {
  const body = Buffer.concat([Buffer.from(kind), data])
  const prefix = Buffer.alloc(4), checksum = Buffer.alloc(4)
  prefix.writeUInt32BE(data.length)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([prefix, body, checksum])
}

function png(...text) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), ...text,
    chunk('IDAT', deflateSync(Buffer.from([0, 15, 40, 90, 255]))), chunk('IEND', Buffer.alloc(0))
  ])
}

test('PNG: tEXt, uncompressed & zlib iTXt, JSON captions and zero-valued seeds', async () => {
  const simple = png(
    chunk('tEXt', Buffer.from('Description\0café', 'latin1')),
    chunk('tEXt', Buffer.from('Comment\0{"uc":"rain","seed":0,"steps":28}'))
  )
  assert.deepEqual(await readPngMeta(new Blob([simple])), {
    metaSource:'novelai', prompt:'café', negative:'rain', steps:28, seed:0
  })
  const comment = Buffer.from(JSON.stringify({
    ...generationPayload(draft).parameters, image: 'must-not-propagate', v4_prompt: {
      caption: { base_caption: '山と街', char_captions: [{ char_caption: '青い服' }] }
    }
  }))
  for (const flag of [0, 1]) {
    const text = Buffer.concat([
      Buffer.from('Comment\0'), Buffer.from([flag, 0]), Buffer.from('ja\0説明\0'),
      flag ? deflateSync(comment) : comment
    ])
    const bytes = png(chunk('iTXt', text), chunk('tEXt', Buffer.from('Source\0NovelAI Diffusion V4.5 Full')))
    const parsed = await readPngMeta(new Blob([bytes]))
    assert.equal(parsed.metaSource, 'novelai')
    assert.equal(parsed.prompt, '山と街')
    assert.equal(parsed.negative, 'fog')
    assert.equal(parsed.model, draft.model)
    assert.equal(parsed.sampler, draft.sampler)
    assert.equal(parsed.seed, 0)
    assert.deepEqual(parsed.characters[0], { prompt: '青い服', negative: 'hat', x: 0, y: 1 })
    assert.deepEqual(parsed.characters[1], { prompt: '', negative: 'glasses', x: 0.74, y: 0.4 })
    assert.ok(!('image' in parsed))
  }
  assert.deepEqual(await readPngMeta(new Blob([png()])), { metaSource:'none' })
  assert.deepEqual(await readPngMeta(new Blob(['not PNG'])), { metaSource:'none' })
  await assert.rejects(readPngMeta(new Blob([simple.subarray(0, 24)])), /Truncated/)
})

test('PNG: V5 Source, Curated inpaint, non-destructive UTF-8 metadata round trip and chunk CRC', async () => {
  for (const model of v5Models) {
    const source = 'NovelAI Diffusion ' + MODELS[model]
    const bytes = png(chunk('tEXt', Buffer.from('Source\0' + source)))
    assert.equal((await readPngMeta(new Blob([bytes]))).model, model)
    for (const name of [model + '-inpainting', MODELS[model]]) {
      const comment = chunk('tEXt', Buffer.from('Comment\0' + JSON.stringify({ model_name:name })))
      assert.equal((await readPngMeta(new Blob([png(comment)]))).model, model)
    }
    const params = { ...draft, model, prompt:'冬の光', negative:'散焦' }
    const original = png()
    const { blob, meta } = await writePngMeta(new Blob([original]), {
      ...params, image:'raw-image', reference:'private-reference', token:'private-key'
    })
    assert.deepEqual(meta, { ...params, metaSource:'novelai' })
    assert.deepEqual(await readPngMeta(blob), meta)
    const output = Buffer.from(await blob.arrayBuffer())
    assert.ok(output.includes(source))
    assert.doesNotMatch(output.toString(), /raw-image|private-reference|private-key/)
    let cursor = 33
    for (const kind of ['tEXt','iTXt']) {
      const size = output.readUInt32BE(cursor)
      const piece = output.subarray(cursor, cursor + size + 12)
      assert.deepEqual(piece, chunk(kind, piece.subarray(8, -4)))
      cursor += piece.length
    }
    assert.deepEqual(output.subarray(cursor), original.subarray(33))
    assert.equal((await writePngMeta(blob, params)).blob, blob)
  }
})

// Generate standard archives in memory, including streamed data descriptors.
export function zip(entries) {
  const files = [], directory = []
  let offset = 0
  for (const [name, method, data] of entries) {
    const file = Buffer.from(name)
    const compressed = method === 8 ? deflateRawSync(data) : data
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(file.length, 26)
    const descriptor = Buffer.alloc(16)
    descriptor.writeUInt32LE(0x08074b50)
    descriptor.writeUInt32LE(crc32(data), 4)
    descriptor.writeUInt32LE(compressed.length, 8)
    descriptor.writeUInt32LE(data.length, 12)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(20, 4)
    local.copy(record, 6, 4, 30)
    descriptor.copy(record, 16, 4)
    record.writeUInt32LE(offset, 42)
    files.push(local, file, compressed, descriptor)
    directory.push(record, file)
    offset += local.length + file.length + compressed.length + descriptor.length
  }
  const central = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(4, 20)
  return Buffer.concat([...files, central, end, Buffer.from('test')])
}

test('ZIP: STORE + DEFLATE, descriptors, multiple PNGs, non-image files and invalid archives', async () => {
  const a = png(), b = png(chunk('tEXt', Buffer.from('Description\0sunrise')))
  const [raw] = await unzipImages(a)
  assert.equal(raw.type, 'image/png')
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()), a)
  const archive = zip([['0.png', 0, a], ['notes.txt', 0, Buffer.from('ignore')], ['folder/b.PNG', 8, b]])
  const images = await unzipImages(archive)
  assert.equal(images.length, 2)
  for (const [i, expected] of [a, b].entries()) {
    assert.equal(images[i].type, 'image/png')
    assert.deepEqual(Buffer.from(await images[i].arrayBuffer()), expected)
  }
  await assert.rejects(unzipImages(archive.subarray(0, -8)), /Invalid NovelAI ZIP/)
  await assert.rejects(unzipImages(zip([['x.png', 12, b]])), /Invalid NovelAI ZIP/)
})

async function checkV5UI(archive) {
  const get = id => document.getElementById(id)
  const check = (ok, message) => { if (!ok) throw new Error(message + ': ' + get('toast').textContent) }
  const change = (id, value) => {
    if (id === 'model') return get(id).querySelector('[data-value="' + value + '"]').click()
    get(id).value = value
    get(id).dispatchEvent(new Event('input', { bubbles:true }))
  }
  const idle = async () => {
    while (!get('cancel').hidden) await new Promise(resolve => setTimeout(resolve,10))
  }
  const price = () => get('price').textContent
  let usage, submitted
  const catalog = new Set()
  window.ShangAndroid = {
    cancelRequest(id) { check(catalog.delete(id), 'Cancel only pending relay requests') },
    httpRequest(id, json) {
      const { url, body, method, headers } = JSON.parse(json)
      const reply = body => queueMicrotask(() => window.__shangHttpCallback(id, JSON.stringify({ status:200, body })))
      if (/^https:\/\/nai\.shangworlds\.com\/v1\/(products|pricing)$/.test(url)) {
        check(method === 'GET' && !body && !new Headers(headers).has('Authorization'), 'Public relay catalog')
        return catalog.add(id) // Switching to NovelAI should cancel both in-flight requests.
      }
      if (url === 'https://image.novelai.net/user/subscription') return reply(JSON.stringify({
        tier:3, active:true, usage, trainingStepsLeft:{ fixedTrainingStepsLeft:120, purchasedTrainingSteps:3 }
      }))
      check(url === 'https://image.novelai.net/ai/generate-image', 'Unexpected request')
      submitted = JSON.parse(body)
      reply(archive)
    }
  }
  check(get('model').value === 'nai-diffusion-5-full' && get('modelBadge').textContent === 'V5' &&
    get('caption').textContent === '832 × 1216 · V5 Full' && price().includes('刷新余额后估算') &&
    !price().includes('30'), 'V5 default and unknown account')
  get('settings').click()
  check(catalog.size === 2, 'Public catalog started')
  change('token','offline')
  for (const [quota,expected] of [[undefined,'30 点 · V5 额度未返回按上限预估'], [true,'30 点 · V5 额度已耗尽'], [false,'0 点 · V5 额度内']]) {
    usage = quota === undefined ? undefined : { isNegative:quota }
    get('credentials').requestSubmit()
    await idle()
    check(!catalog.size, 'No relay request left after switching to NovelAI')
    check(price().includes(expected), 'V5 quota ' + quota)
  }
  get('config').close()
  get('advanced').open = true
  change('steps',50)
  check(price().includes(' 50 '), 'V5 paid steps')
  change('steps',28)
  change('model','nai-diffusion-4-5-full')
  check(get('modelBadge').textContent === 'V4.5' && price().includes(' 0 '), 'V4.5 Opus')
  document.querySelector('[data-for=cast]').click()
  for (let i=0; i<7; i++) get('addChar').click()
  check(get('people').childElementCount === 6 && get('toast').textContent.includes('6'), 'V4.5 cast cap')
  change('model','nai-diffusion-5-curated')
  check(get('caption').textContent === '832 × 1216 · V5 Curated', 'V5 Curated caption')
  for (let i=6; i<23; i++) get('addChar').click()
  const coords = new Set(Array.from(get('positions').children, p => p.style.left + '/' + p.style.top))
  check(get('people').childElementCount === 22 && coords.size === 22 &&
    get('toast').textContent.includes('22') && get('model').children[2].disabled, 'V5 cap and distinct pins')
  check(document.documentElement.scrollWidth <= innerWidth, '22-character overflow')
  change('prompt','winter')
  change('seed','0')
  get('run').click()
  await idle()
  check(submitted?.model === 'nai-diffusion-5-curated' &&
    submitted.parameters.v4_prompt.caption.char_captions.length === 22, 'V5 Curated submission')
  const { listImages, getImageBlob } = await import('./gallery-store.js')
  const { readPngMeta } = await import('./png-meta.js')
  const [record] = await listImages()
  const restored = await readPngMeta(await getImageBlob(record.id))
  check(restored.model === submitted.model && restored.seed === 0 &&
    restored.characters.length === 22 && restored.prompt === 'winter',
    'Generated V5 PNG metadata in IndexedDB')
  while (get('people').childElementCount > 6) get('people').lastElementChild.lastElementChild.click()
  check(!get('model').children[2].disabled, 'Unlock older models without dropping roles')
  change('model','nai-diffusion-3')
  check(!get('refModel').hidden && get('refModel').textContent.includes('V5 或 V4.5'), 'V3 reference warning')
  change('model','nai-diffusion-5-full')
  check(get('refModel').hidden && get('modelBadge').textContent === 'V5', 'Return to V5')
}

test('Chrome: V5 paid / Opus quota states, 6 → 22 roles, Curated request and saved PNG', async () => {
  const archive = zip([['result.png', 8, png()]]).toString('base64')
  await withChrome(async ({ send, evalJS, url, errors }) => {
    await send('Emulation.setDeviceMetricsOverride', { width:390, height:844, mobile:true, deviceScaleFactor:2 })
    await send('Page.navigate', { url })
    for (let i=0; i<150; i++) {
      await sleep(20)
      if (await evalJS('document.body?.dataset.ready')) break
      assert.deepEqual(errors, [])
    }
    assert.equal(await evalJS('document.body.dataset.ready'), 'true')
    await evalJS('(' + checkV5UI + ')(' + JSON.stringify(archive) + ')')
    assert.deepEqual(errors, [])
  })
})

// Serialized into the real Chrome page by test_mobile_standalone.mjs.
export async function checkImagePipeline() {
  const web = file => new URL(file, document.baseURI).href
  const { prepareGeneration, prepareDirector, foreground, director, upscale, upscaleQuote } =
    await import(web('novelai-client.js'))
  const { base64 } = await import(web('http.js'))
  const check = (ok, msg) => { if (!ok) throw new Error(msg) }
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  canvas.width = 1536
  canvas.height = 1024
  const take = () => new Promise(resolve => canvas.toBlob(resolve))
  const decode = async base64 => createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))]))
  ctx.fillStyle = '#88bbee'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const opaque = await take()
  ctx.clearRect(0, 0, 768, 1024)
  const color = await take()
  ctx.fillStyle = 'white'
  ctx.fillRect(768, 0, 768, 1024)
  const grayscale = await take()
  check(await foreground([opaque, grayscale, color]) === color, 'Transparent color selection')
  check(await foreground([opaque, grayscale]) === grayscale, 'Monochrome selection')
  for (const tool of ['line-art', 'sketch', 'emotion', 'colorize', 'bg-removal', 'declutter']) {
    const payload = await prepareDirector(color, { tool, emotion: 'sad', prompt: ' coat ', defry: 2 })
    check(payload.req_type === (tool === 'line-art' ? 'lineart' : tool), tool)
    check(payload.width * payload.height <= 1048576, 'Saver size')
    if (tool === 'emotion') check(payload.prompt === 'sad;;coat' && payload.defry === 2, tool)
    if (tool === 'colorize') check(payload.prompt === 'coat', tool)
    const image = await decode(payload.image)
    check(image.width === payload.width && image.height === payload.height, 'Actual resized PNG dimensions')
    image.close()
  }
  const edit = {
    model: 'nai-diffusion-4-full', prompt: 'garden', negative: '', characters: [],
    width: 768, height: 512, sampler: 'k_euler', seed: 1, steps: 25, scale: 5,
    image: opaque, strength: 0.5, mask: canvas
  }
  const { parameters } = await prepareGeneration(edit)
  const infill = await prepareGeneration({
    ...edit, model:'nai-diffusion-5-curated', reference:{ image:opaque, type:'style', strength:1, fidelity:1 }
  })
  check(infill.model === 'nai-diffusion-5-curated-inpainting' &&
    infill.parameters.director_reference_images.length === 1 && infill.parameters.mask, 'V5 inpainting and reference')
  const mask = await decode(parameters.mask)
  check(mask.width === edit.width && mask.height === edit.height, 'Mask size')
  ctx.drawImage(mask, 0, 0)
  mask.close()
  const pixel = x => Array.from(ctx.getImageData(x, 100, 1, 1).data).join(',')
  check(pixel(100) === '0,0,0,255' && pixel(700) === '255,255,255,255', 'Binary mask')

  for (const [w, h, width, height] of [[80, 40, 1536, 1024], [40, 80, 1024, 1536], [40, 40, 1472, 1472]]) {
    canvas.width = w
    canvas.height = h
    ctx.fillStyle = 'red'
    ctx.fillRect(w / 4, 0, w * 3 / 4, h)
    const reference = { image: await take(), type: 'style', strength: 1, fidelity: 1 }
    const payload = await prepareGeneration({
      ...edit, model: 'nai-diffusion-4-5-full', image: undefined, mask: undefined, reference
    })
    const ref = await decode(payload.parameters.director_reference_images[0])
    check(ref.width === width && ref.height === height, 'Reference bucket')
    canvas.width = width
    canvas.height = height
    ctx.drawImage(ref, 0, 0)
    ref.close()
    const at = (x, y) => ctx.getImageData(x, y, 1, 1).data.join(',')
    check(at(0, height / 2) === '0,0,0,255' && at(width / 2, height / 2) === '255,0,0,255', 'Opaque matte')
    check(at(width - 1, 0) === (w === h ? '255,0,0,255' : '0,0,0,255'), 'Keep aspect ratio')
  }
  const multiple = await prepareGeneration({
    ...edit, model:'nai-diffusion-4-5-curated', image:undefined, mask:undefined,
    reference:[
      { image:opaque, type:'character', strength:0.5, fidelity:0.75 },
      { image:await take(), type:'style', strength:0.1, fidelity:0.5 }
    ]
  })
  const refs = multiple.parameters.director_reference_images
  check(refs.length === 2, 'Two encoded references')
  for (const [index, width] of [1536,1472].entries()) {
    const bitmap = await decode(refs[index])
    check(bitmap.width === width, 'Multi-reference PNG order and dimensions')
    bitmap.close()
  }

  // Feed the native HTTP callback STORE archives with actual Chrome-generated PNGs.
  async function storeZip(images) {
    const files = [], directory = []
    let offset = 0, size = 0
    for (const [index, image] of images.entries()) {
      const name = new TextEncoder().encode(index + '.png')
      const local = new DataView(new ArrayBuffer(30)), central = new DataView(new ArrayBuffer(46))
      let crc = -1
      for (const byte of new Uint8Array(await image.arrayBuffer())) {
        crc ^= byte
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
      }
      local.setUint32(0, 0x04034b50, true)
      local.setUint16(4, 20, true)
      local.setUint32(14, ~crc, true)
      local.setUint32(18, image.size, true)
      local.setUint32(22, image.size, true)
      local.setUint16(26, name.length, true)
      central.setUint32(0, 0x02014b50, true)
      central.setUint16(4, 20, true)
      central.setUint32(42, offset, true)
      new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6)
      files.push(local, name, image)
      directory.push(central, name)
      offset += 30 + name.length + image.size
      size += 46 + name.length
    }
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(8, images.length, true)
    end.setUint16(10, images.length, true)
    end.setUint32(12, size, true)
    end.setUint32(16, offset, true)
    return base64(new Blob([...files, ...directory, end]))
  }

  let calls = 0
  const cutouts = await storeZip([opaque, grayscale, color])
  async function simulate({ method, url, headers, responseType, body }) {
    check(method === 'POST' && responseType === 'base64', 'Image transport')
    check(headers.Authorization === 'Bearer offline' && headers.Accept === 'application/zip', 'Headers')
    const data = JSON.parse(body)
    if (url === 'https://image.novelai.net/ai/augment-image') {
      check(data.req_type === 'bg-removal', 'Cutout endpoint')
      return cutouts
    }
    check(url === 'https://image.novelai.net/ai/upscale', 'Upscale endpoint')
    check(data.model === 'nai-diffusion-5-curated' && data.declared_blur_sigma === 0 &&
      Object.keys(data).length === 3, 'Official upscale request shape')
    calls++
    const source = await decode(data.image)
    check(source.width * source.height <= 1048576, 'Tile input ≤1 MP')
    canvas.width = 2 * source.width
    canvas.height = 2 * source.height
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    source.close()
    return storeZip([await take()])
  }
  const original = window.ShangAndroid.httpRequest
  try {
    window.ShangAndroid.httpRequest = (id, payload) => {
      const reply = result => window.__shangHttpCallback(id, JSON.stringify(result))
      simulate(JSON.parse(payload)).then(body => reply({ status: 200, body }), e => reply({ error: e.message }))
    }
    const cut = await director('offline', opaque, { tool: 'bg-removal' })
    check(cut.length === 1 && await base64(cut[0]) === await base64(color), 'Default cutout only')
    const all = await director('offline', opaque, { tool: 'bg-removal', saveAll: true })
    check(all.length === 3, 'Optional save all')
    canvas.width = 8193
    canvas.height = 1
    let oversized
    try {
      await upscale('offline', await take(), 2)
    } catch (e) { oversized = e }
    check(oversized instanceof RangeError && calls === 0, 'Reject oversize output before the first paid tile')
    canvas.width = canvas.height = 1024
    const progress = []
    const track = ({ tile, total }) => progress.push(tile + '/' + total)
    const [double] = await upscale('offline', await take(), 2, undefined, track)
    const direct = await createImageBitmap(double)
    check(direct.width === 2048 && direct.height === 2048 && calls === 1 && progress.join() === '1/1',
      'One official 2× request at 1 MP')
    direct.close()
    calls = 0
    progress.length = 0
    canvas.width = 1283
    canvas.height = 911
    ctx.fillStyle = 'red'
    ctx.fillRect(0, 0, 641, 911)
    ctx.fillStyle = 'blue'
    ctx.fillRect(641, 0, 642, 911)
    const large = await take()
    const [scaled] = await upscale('offline', large, 2, undefined, track)
    check(progress.join() === '1/2,2/2', 'One 2× request per tile')
    const result = await createImageBitmap(scaled)
    check(calls === 2 && calls === upscaleQuote(1283, 911, 2).cost, 'Tile count and quote')
    check(result.width === 2566 && result.height === 1822, 'Actual 2× output size')
    canvas.width = result.width
    canvas.height = result.height
    ctx.drawImage(result, 0, 0)
    result.close()
    check(pixel(0) === '255,0,0,255' && pixel(1281) === '255,0,0,255' &&
      pixel(1282) === '0,0,255,255' && pixel(2565) === '0,0,255,255', 'Seam and edge coverage')
    const controller = new AbortController()
    let interrupted
    try {
      await upscale('offline', large, 2, controller.signal, step => {
        if (step.tile === 2) controller.abort()
      })
    } catch (e) { interrupted = e.name }
    check(interrupted === 'AbortError' && calls === 3,'Cancel before next paid tile')
  } finally {
    window.ShangAndroid.httpRequest = original
  }
  return true
}
