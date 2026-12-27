import assert from 'node:assert/strict'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {deflateSync} from 'node:zlib'
import {chunk} from './novelai.test.mjs'
import {withChrome} from './chrome.mjs'

function fixture(marked) {
  const width = 6, height = 131, stride = width * 4 + 1
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height,4)
  header[8] = 8
  header[9] = 6
  const rows = Buffer.alloc(stride * height)
  const marker = Buffer.from('stealth_pngcomp')
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const bit = marked && y < marker.length * 8 ? (marker[y >> 3] >> (7-y%8)) & 1 : y%2
      const offset = y * stride + x * 4 + 1
      rows[offset] = 255
      rows[offset+3] = [254+bit, 0, 128, 128+bit, 255, 254][x]
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR',header),
    chunk('tEXt',Buffer.from('Description\0lake')),
    chunk('iTXt',Buffer.from('Comment\0\0\0\0\0{"prompt":"sunrise","seed":7}')),
    chunk('zTXt',Buffer.concat([Buffer.from('Note\0\0'),deflateSync('fixture')])),
    chunk('eXIf',Buffer.from('49492a0008000000000000000000','hex')),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))
  ]).toString('base64')
}

async function inspect(input) {
  const {readPngMeta,stripPngMeta} = await import('./png-meta.js')
  const original = new Blob([Uint8Array.from(atob(input),c=>c.charCodeAt(0))],{type:'image/png'})
  const clean = await stripPngMeta(original)
  const view = new DataView(await clean.arrayBuffer())
  const chunks = []
  for (let pos=8; pos<view.byteLength; pos+=12+view.getUint32(pos)) {
    chunks.push(new TextDecoder().decode(new Uint8Array(view.buffer,pos+4,4)))
  }
  const bitmap = await createImageBitmap(clean)
  const {width,height} = bitmap
  const canvas = document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  const ctx=canvas.getContext('2d')
  ctx.drawImage(bitmap,0,0)
  bitmap.close()
  const {data} = ctx.getImageData(0,0,width,height)
  return {width,height,chunks,type:clean.type,before:await readPngMeta(original),after:await readPngMeta(clean),
    alphas:[...data.filter((_,i)=>i%4===3)],pixel:[...data.slice(0,4)]}
}

test('Clean PNG: remove text, compressed metadata, EXIF and alpha message; retain real transparency', async () => {
  await withChrome(async ({send,evalJS,url,errors})=>{
    await send('Page.navigate',{url})
    for (let i=0;i<150;i++) {
      await sleep(20)
      assert.deepEqual(errors,[])
      if (await evalJS('document.body?.dataset.ready')) break
    }
    assert.equal(await evalJS('document.body?.dataset.ready'),'true')
    for (const marked of [true,false]) {
      const out = await evalJS('('+inspect+')("'+fixture(marked)+'")')
      assert.deepEqual(out.before,{metaSource:'novelai',prompt:'sunrise',seed:7})
      assert.deepEqual(out.after,{metaSource:'none'})
      assert.deepEqual([out.width,out.height,out.type],[6,131,'image/png'])
      assert.ok(out.chunks.includes('IDAT'))
      assert.ok(out.chunks.every(kind=>!['tEXt','iTXt','zTXt','eXIf'].includes(kind)))
      assert.deepEqual(out.pixel,[255,0,0,255])
      for (let y=0;y<out.height;y++) {
        assert.deepEqual(out.alphas.slice(y*6,y*6+6),[255,0,128,marked ? 128 : 128+y%2,255,255])
      }
    }
    assert.deepEqual(errors,[])
  })
})
