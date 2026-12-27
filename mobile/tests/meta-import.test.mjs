import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { deflateSync, gzipSync } from 'node:zlib'
import { readPngMeta, alignDimension } from '../web/png-meta.js'
import { chunk } from './novelai.test.mjs'
import { withChrome } from './chrome.mjs'

const width = 147, height = 113
const png = (alpha, ...text) => raster(width, height, alpha, ...text)

function raster(width, height, alpha, ...text) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 6], 8)
  const stride = 1 + width * 4
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = y * stride + x * 4 + 1
      rows.set([108, 147, 219, alpha(x * height + y)], start)
    }
  }
  const pixels = deflateSync(rows)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), ...text,
    chunk('IDAT', pixels.subarray(0, 33)), chunk('IDAT', pixels.subarray(33)), chunk('IEND', Buffer.alloc(0))
  ])
}

function encodeStealth(width, height, meta, compressed) {
  const json = Buffer.from(JSON.stringify(meta))
  const body = compressed ? gzipSync(json) : json
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length * 8)
  const message = Buffer.concat([Buffer.from(compressed ? 'stealth_pngcomp' : 'stealth_pnginfo'), length, body])
  assert.ok(message.length * 8 <= width * height)
  return raster(width, height, i => i < message.length * 8 ? 254 + (message[i >> 3] >> (7 - i % 8) & 1) : 255)
}

export const stealthPng = (meta, compressed = true) => encodeStealth(width, height, meta, compressed)

const read = bytes => readPngMeta(new Blob([bytes], { type:'image/png' }))
const comment = {
  model:'nai-diffusion-4-5-curated', steps:28, seed:0, scale:6.5, sampler:'k_euler', noise_schedule:'native',
  v4_prompt:{ caption:{ base_caption:'星空', char_captions:[
    { name:'A', char_caption:'blue coat', centers:[{ x:0, y:1 }] }, { char_caption:'red hat' }
  ] } },
  v4_negative_prompt:{ caption:{ base_caption:'fog', char_captions:[
    { char_caption:'scarf' }, { char_caption:'gloves', centers:[{ x:0.31, y:0.42 }] }
  ] } }
}
const expected = {
  model:comment.model, steps:28, seed:0, scale:6.5, sampler:'k_euler', noise_schedule:'native',
  prompt:'星空', negative:'fog',
  characters:[{ name:'A', prompt:'blue coat', negative:'scarf', x:0, y:1 },
    { prompt:'red hat', negative:'gloves', x:0.31, y:0.42 }]
}

test('Import: zTXt, tEXt and compressed/uncompressed iTXt preserve the same NovelAI draft', async () => {
  const value = Buffer.from(JSON.stringify(comment))
  for (const [kind, prefix, compressed] of [
    ['tEXt', '', false], ['iTXt', '\0\0zh\0标题\0', false],
    ['iTXt', '\x01\0\0\0', true], ['zTXt', '\0', true]
  ]) {
    const data = Buffer.concat([Buffer.from('Comment\0' + prefix), compressed ? deflateSync(value) : value])
    assert.deepEqual(await read(png(() => 255, chunk(kind, data))), { metaSource:'novelai', ...expected })
  }
})

test('Import: column-major gzip and plain alpha JSON, nested and flat captions, no ordinary-image matches', async () => {
  for (const fields of [comment, { Description:'fallback', Comment:JSON.stringify(comment) }, { Comment:comment }]) {
    for (const compressed of [true, false]) {
      assert.deepEqual(await read(stealthPng(fields, compressed)), { metaSource:'stealth', ...expected })
    }
  }
  assert.deepEqual(await read(stealthPng({ Description:'sea', Comment:{ uc:'rain', seed:0 } })), {
    metaSource:'stealth', prompt:'sea', negative:'rain', seed:0
  })
  assert.deepEqual(await read(png(i => i % 256)), { metaSource:'none' })
  assert.deepEqual(await read(png(() => 255)), { metaSource:'none' })
})

test('Import: portrait rows spanning deflate blocks and a multi-column compressed payload', async () => {
  const portrait = encodeStealth(832, 1216, comment, true)
  assert.deepEqual(await read(portrait), { metaSource:'stealth', ...expected })
})

test('Import: reject impossible alpha lengths, oversized headers, invalid captions and compressed text overflow', async () => {
  const impossible = Buffer.concat([Buffer.from('stealth_pngcomp'), Buffer.from('fffffff8', 'hex')])
  const badLength = png(i => 254 + (impossible[i >> 3] >> (7 - i % 8) & 1))
  await assert.rejects(read(badLength), /Invalid stealth metadata length/)
  const broad = png(() => 255)
  broad.writeUInt32BE(0x7fffffff, 16)
  await assert.rejects(read(broad), /PNG too large/)
  const invalid = { v4_prompt:{ caption:{ char_captions:[{ char_caption:42 }] } } }
  await assert.rejects(read(stealthPng(invalid)), /Invalid PNG character text/)
  const bomb = Buffer.concat([Buffer.from('Description\0\0'), deflateSync('a'.repeat(4 * 1024 * 1024 + 1))])
  await assert.rejects(read(png(() => 255, chunk('zTXt', bomb))), /4 MiB/)
})

test('Import: WebUI/Civitai multiline prompts, original size and nearest legal 64px generation size', async () => {
  const parameters = 'sky, sea\r\nclouds\r\nNegative prompt: blur,\r\nfog\r\nSteps: 32, Sampler: DPM++ 2M Karras, ' +
    'CFG scale: 7.5, Seed: 0, Size: 1440x901, Model hash: abcd, Model: Example'
  const text = Buffer.concat([Buffer.from('parameters\0\0'), deflateSync(parameters)])
  const parsed = await read(png(() => 255, chunk('zTXt', text)))
  assert.deepEqual(parsed, {
    metaSource:'sd', prompt:'sky, sea\r\nclouds', negative:'blur,\r\nfog', steps:32,
    scale:7.5, seed:0, width:1440, height:901, sampler:'DPM++ 2M Karras', model:'Example'
  })
  assert.deepEqual([1, width, height, parsed.width, parsed.height, 4096].map(alignDimension), [64,128,128,1472,896,2048])
  const noNegative = chunk('tEXt', Buffer.from('parameters\0lake\nSteps: 18, Sampler: Euler a, Seed: 14'))
  assert.deepEqual(await read(png(() => 255, noNegative)), {
    metaSource:'sd', prompt:'lake', negative:'', steps:18, sampler:'Euler a', seed:14
  })
  assert.deepEqual(await read(png(() => 255, chunk('tEXt', Buffer.from('parameters\0unrelated')))), { metaSource:'none' })
})

async function transcode(input) {
  const { readPngMeta, stripPngMeta } = await import('./png-meta.js')
  const file = new Blob([Uint8Array.from(atob(input), c => c.charCodeAt(0))], { type:'image/png' })
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext('2d').drawImage(image, 0, 0)
  image.close()
  const encode = type => new Promise(resolve => canvas.toBlob(resolve, type))
  const webp = await encode('image/webp')
  return [webp.type, await readPngMeta(webp), await readPngMeta(await encode('image/png')),
    await readPngMeta(await stripPngMeta(webp))]
}

test('Chrome: WebP and filtered PNG alpha survive transcoding; a clean export has no prompt', async () => {
  await withChrome(async ({ send, evalJS, url, errors }) => {
    await send('Page.navigate', { url })
    for (let i = 0; i < 150; i++) {
      await sleep(20)
      if (await evalJS('document.body?.dataset.ready')) break
    }
    const hidden = { metaSource:'stealth', ...expected }
    const none = { metaSource:'none' }
    for (const [file, params] of [
      [stealthPng(comment), hidden],
      [stealthPng({ ...comment, Description:'a'.repeat(1450) }, false), hidden],
      [png(() => 255), none]
    ]) {
      const result = await evalJS('(' + transcode + ')("' + file.toString('base64') + '")')
      assert.deepEqual(result, ['image/webp', params, params, none])
    }
    assert.deepEqual(errors, [])
  })
})
