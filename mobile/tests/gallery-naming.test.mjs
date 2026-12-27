import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { localOrganizeRecord, orderedFolders, changedOrder } from '../web/gallery-naming.js'
import { withChrome } from './chrome.mjs'

test('Local: strip quality, artist, population, weight and negative tags; reuse exact folder spelling', () => {
  const record = { params:{
    prompt:'masterpiece, {best quality}, [amazing quality], 2::very aesthetic, absurdres::, highres, 1girl, 1boy, ' +
      '2girls, solo, artist:sketch, by painter, -0.5::mist, boats::, [rain], 1.2::{aSH_wIND}::, rain\nNegative prompt: fog',
    negative:'shadow'
  } }
  const before = structuredClone(record)
  assert.deepEqual(localOrganizeRecord(record, ['Ash', 'Ash Wind']), { title:'Ash Wind · rain', role:'Ash Wind' })
  assert.deepEqual(record, before)
  assert.deepEqual(localOrganizeRecord({ params:{ prompt:'1girl, solo, masterpiece' } }, []), { title:'', role:'' })
  assert.deepEqual(localOrganizeRecord({ params:{ prompt:'night, lake' } }, []), { title:'night, lake', role:'' })
})

test('Local: summarize every slot but file by the first role only, even when a later one already exists', () => {
  const params = {
    prompt:'2girls, {夜航}',
    characters:[
      { name:'角色A', prompt:'blue hair', negative:'角色C' },
      { name:'角色B', prompt:'green eyes' }
    ]
  }
  assert.deepEqual(localOrganizeRecord({ params }, ['角色B', '角色A + 角色B']), {
    title:'角色A、角色B · 夜航', role:'角色A'
  })
  params.characters = [
    { name:'角色 1', prompt:'solo, red hair, 0.8::snow rose::, looking at viewer' },
    { prompt:'character:角色B, green eyes' }
  ]
  const result = localOrganizeRecord({ params }, ['Snow_Rose'])
  assert.equal(result.role, 'Snow_Rose')
  assert.match(result.title, /^Snow_Rose、角色B · 夜航/)
  params.characters = [{ name:'角色A + 角色B' }]
  assert.deepEqual(localOrganizeRecord({ params }, []), { title:'角色A、角色B · 夜航', role:'角色A' })
})

test('Local: prompt-only casts and word-boundary matches do not steal the first role', () => {
  const organize = (prompt, folders) => localOrganizeRecord({ params:{ prompt } }, folders)
  assert.deepEqual(organize('2girls, w::{Aster}, [Bloom]::, at sea', ['Bloom']), {
    title:'Aster、Bloom · at sea', role:'Aster'
  })
  assert.deepEqual(organize('portrait of ash_wind carrying flowers, at sea', ['Ash', 'Ash Wind']), {
    title:'Ash Wind · at sea', role:'Ash Wind'
  })
  assert.deepEqual(organize('ashore, yellow flowers', ['Ash']), { title:'ashore, yellow flowers', role:'' })
  const params = { characters:[{ name:'Character 1', prompt:'1girl, red hair, blue eyes' }] }
  assert.deepEqual(localOrganizeRecord({ params }, []), { title:'red hair, blue eyes', role:'' })
})

test('Folder rank: add, rename, merge into existing position, delete and reset without mutating inputs', () => {
  const names = ['A','B','C','D']
  const original = ['C','A','B']
  assert.deepEqual(orderedFolders(names, original), ['C','A','B','D'])
  assert.deepEqual(changedOrder(original, 'C', 'E'), ['E','A','B'])
  assert.deepEqual(changedOrder(original, 'C', 'B'), ['A','B'])
  assert.deepEqual(changedOrder(original, 'A', ''), ['C','B'])
  assert.deepEqual(changedOrder([], 'A', 'E'), [])
  assert.deepEqual(orderedFolders(names, []), ['A','B','C','D'])
  assert.deepEqual(original, ['C','A','B'])
  assert.deepEqual(orderedFolders(['B','C'], ['B','A','B']), ['B','C'])
})

test('Chrome offline: compact vision payload, robust JSON, refusal and cancellation', async () => {
  await withChrome(async ({ send, evalJS, url, errors }) => {
    await send('Page.navigate', { url })
    for (let i = 0; i < 150; i++) {
      await sleep(20)
      if (await evalJS('document.body?.dataset.ready')) break
      assert.deepEqual(errors, [])
    }
    const result = await evalJS('(' + exerciseVision + ')()')
    assert.deepEqual(result.image, ['image/jpeg', 0.78, 224, 448, 'low', false])
    assert.deepEqual(result.hint, ['海边', 30, 64, true])
    assert.deepEqual(result.fenced, { title:'月海', role:'Ash Wind' })
    assert.deepEqual(result.embedded, { title:'星空', role:'' })
    assert.deepEqual(result.rejected, ['Error','Error','Error','Error','Error','AbortError'])
    assert.equal(result.requests, 7)
    assert.deepEqual(errors, [])
  })
})

async function exerciseVision() {
  const { organizeImage } = await import('./ai-client.js')
  const { writePngMeta } = await import('./png-meta.js')
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 1536
  const { blob } = await writePngMeta(await new Promise(resolve => canvas.toBlob(resolve)), {
    model:'nai-diffusion-4-5-full', prompt:'metadata-marker', negative:'fog', characters:[],
    width:768, height:1536, steps:28, scale:5, sampler:'k_euler_ancestral', seed:1
  })
  let body, response, type, quality, requests = 0
  const encode = HTMLCanvasElement.prototype.toDataURL
  HTMLCanvasElement.prototype.toDataURL = function(mime, q) {
    type = mime
    quality = q
    return encode.call(this, mime, q)
  }
  window.fetch = async (url, options) => {
    requests++
    body = JSON.parse(options.body)
    return Response.json({ choices:[{ message:{ content:response } }] })
  }
  const config = { protocol:'openai', baseUrl:'https://example.invalid/v1', model:'offline-vision' }
  const input = {
    image:blob, lang:'zh-CN', existingFolders:['Ash Wind', ...Array.from({ length:33 }, (_, i) => 'F' + i)],
    prompt:'masterpiece, artist:sample, 1girl, solo, 海边, by artist, best quality\nNegative prompt: fog'
  }
  response = '<think>{"title":"ignored","role":"ignored"}</think>Result:\n```json\n' +
    '{"title":"月/海:*.png","role":"ASH_WIND + Moon",}\n```'
  const fenced = await organizeImage(config, input)
  const [system, message] = body.messages
  const data = JSON.parse(message.content[0].text)
  const hint = [data.tags, data.folders.length, body.max_tokens, system.content.includes('zh-CN')]
  const { url, detail } = message.content[1].image_url
  const jpeg = new Image()
  jpeg.src = url
  await jpeg.decode()
  const image = [type, quality, jpeg.naturalWidth, jpeg.naturalHeight, detail, atob(url.split(',')[1]).includes('metadata-marker')]
  response = 'answer {invalid} {"title":"星空","role":""} end'
  const embedded = await organizeImage(config, input)
  const rejected = []
  for (response of ['I cannot help with this request.', '{"title":"抱歉，无法完成","role":""}',
    '{"title":"bad"}', '{"title":"...","role":"Sky"}', '{"title":42,"role":""}']) {
    await organizeImage(config, input).catch(error => rejected.push(error.name))
  }
  await organizeImage(config, { ...input, signal:AbortSignal.abort() }).catch(error => rejected.push(error.name))
  return { image, hint, fenced, embedded, rejected, requests }
}
