// node mobile/tests/capture-previews.mjs — local Headless Chrome; no keys or live services.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'
import { PRESETS } from '../web/ai-client.js'

const output = new URL('../docs/previews/', import.meta.url)
const frames = new Map()

async function capture(send, name, width = 780, height = 1688) {
  const { data } = await send('Page.captureScreenshot', { format:'png' })
  const bytes = Buffer.from(data, 'base64')
  assert.equal(bytes.readUInt32BE(16), width, name)
  assert.equal(bytes.readUInt32BE(20), height, name)
  frames.set(name, bytes)
}

function offline(provider) {
  localStorage.clear()
  if (location.search === '?demo') {
    localStorage.nai = 'demo'
    localStorage.provider = JSON.stringify({ ...provider, key:'demo' })
  }
  window.ShangAndroid = {
    setSystemBars() {},
    httpRequest(id, payload) {
      const { url } = JSON.parse(payload)
      let result
      if (url.endsWith('/subscription')) {
        result = { tier:3, active:true, trainingStepsLeft:{fixedTrainingStepsLeft:680,purchasedTrainingSteps:0} }
      } else if (url === provider.baseUrl + '/chat/completions') {
        const content = JSON.stringify({ prompt:'{hot air balloon}, wide shot at sunset', negative:'blur', characters:[] })
        result = { choices:[{ message:{content} }] }
      } else throw Error('Unexpected service in offline preview')
      window.__shangHttpCallback(id, JSON.stringify({ status:200, body:JSON.stringify(result) }))
    }
  }
  window.$ = selector => document.querySelector(selector)
  window.click = selector => $(selector).click()
  window.input = (selector,value) => {
    $(selector).value = value
    $(selector).dispatchEvent(new Event('input',{bubbles:true}))
  }
}

// Small, original postcard fixtures. Rasterize locally and exercise the real PNG/thumbnail path.
async function postcards() {
  const { addImage, saveImage } = await import('./gallery-store.js')
  const canvas = document.createElement('canvas')
  canvas.width = 1344
  canvas.height = 768
  const ctx = canvas.getContext('2d')
  const balloon = (x, y, size, color) => `
    <g transform="translate(${x} ${y}) scale(${size})">
      <path fill="${color}" d="M-15 113C-32 74-95 37-94-24C-93-142 93-142 94-24C95 37 32 74 15 113Z"/>
      <path fill="#ffedbf" d="M-13 113C-22 70-67 32-63-33Q-59-105 0-111Q-25-100-23-26Q-22 45-4 113Zm26 0C22 70 67 32 63-33Q59-105 0-111Q25-100 23-26Q22 45 4 113Z"/>
      <path fill="url(#shade)" d="M-15 113C-32 74-95 37-94-24C-93-142 93-142 94-24C95 37 32 74 15 113Z"/>
      <path fill="#593038" d="M-16 109H16V118H-16ZM-14 134H14L11 151H-11Z"/>
      <path fill="#efab59" d="M-14 134H14V139H-14Z"/>
      <path stroke="#593038" stroke-width="3" d="M-12 118V134M12 118V134"/>
      <path fill="none" stroke="#ffd48c" stroke-width="3" d="M-93-11Q-78 19-62-10Q-44 28-23-9Q0 34 23-9Q44 28 62-10Q78 19 93-11"/>
    </g>`
  const fleet = balloon(170,308,.68,'#314772') + balloon(1010,365,.48,'#f79a40') + balloon(680,259,1.68,'#d54626')
  const sail = `<path d="M541 590H765L730 613H572Z" fill="#291f41"/>
    <path d="M653 315V595" stroke="#291f41" stroke-width="8"/>
    <path fill="#fffad5" d="M643 342L640 578L535 578Q623 456 643 342M666 400L757 578H666Z"/>
    <path fill="#f16d52" d="M648 313L581 330L648 339Z"/>
    <path fill="#291f41" opacity=".45" d="M572 618H750L576 631H694L622 639H714L611 648L727 658L628 656L578 650L606 642L555 633L635 628Z"/>`
  const gate = `<path fill="#471e38" d="M339 261Q600 299 861 261L823 298Q600 330 377 298Z"/>
    <path fill="#bd3821" d="M391 299Q600 330 809 299L796 323H404ZM428 321H465V633H428ZM735 321H772V633H735ZM381 385H819V404H381Z"/>
    <path fill="#471e38" d="M424 581H469V643H424ZM731 581H776V643H731ZM576 314H624V372H576Z"/>
    <path d="M453 402Q610 510 746 402" stroke="#471e38" fill="none" stroke-width="5"/>`
  const lighthouse = `<path fill="#251d3c" d="M347 562L473 510L510 499L540 513L633 496L740 584Z"/>
    <path fill="#fff2d8" d="M483 515L511 259H576L605 515Z"/>
    <path fill="#da4b36" d="M489 460L499 370L591 404L601 498ZM492 211L543 172L595 211Z"/>
    <path fill="#251d3c" d="M496 252H591V278H496ZM505 212H582V252H505ZM533 305H554V332H533Z"/>
    <path fill="#fff9dc" d="M517 213H570V247H517Z"/>
    <path fill="#fff9dc" opacity=".6" d="M567 215L1216 98V287L567 240Z"/>`

  let state = 139
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647
  const repeat = (n, draw) => Array.from({length:n},draw).join('')
  const scenes = [
    ['湖上鸟居', '#752741', '#de6441', '#ffeaa8', '#47213c', 634, gate],
    ['海岸灯塔', '#185e94', '#85d4da', '#fff6c4', '#29416a', 395, lighthouse],
    ['星月渡口', '#160e40', '#5f60a9', '#e6aabb', '#211537', 483, sail],
    ['落日航行', '#315786', '#f99072', '#ffe59e', '#3b2742', 389, fleet]
  ]
  for (const [title,sky,haze,light,ink,sun,subject] of scenes) {
    const scene = `<rect width="1216" height="832" fill="url(#sky)"/>
      <g fill="#fffbdc">${repeat(160,()=>`<circle cx="${random()*1216}" cy="${random()*400}" r="${random()*2}"/>`)}</g>
      <circle cx="${sun}" cy="346" r="265" fill="url(#halo)"/>
      <circle cx="${sun}" cy="346" r="112" fill="#fff7d2"/>
      <path stroke="${ink}" stroke-width="3" fill="none" d="M316 182q16-1 23 13q7-16 26-17M376 138q12 0 19 10q6-11 20-12M273 154q9 1 13 9q4-10 17-12"/>
      <g fill="#fffbe7" opacity=".55">${repeat(32,()=>`<ellipse cx="${random()*1216}" cy="${random()*330+98}" rx="${random()*151}" ry="${random()*3}"/>`)}</g>
      <g fill="${ink}">${repeat(3,(_,i)=>`<path opacity="${.26+i*.2}" d="M0 560 ${repeat(90,(_,j)=>`${j*14} ${297+i*56+random()*21+Math.sin(j*.18+i)*40+Math.sin(j*.036)*145} `)}V560Z"/>`)}</g>
      <path fill="url(#water)" d="M0 548H1216V832H0Z"/>
      <g fill="#fff8d8">${repeat(230,()=>`<ellipse cx="${random()*1216}" cy="${548+random()*284}" rx="${random()*70}" ry="${random()*2}" opacity="${random()*.45}"/>`)}
      ${repeat(135,()=>`<ellipse cx="${sun+random()*156-78}" cy="${548+random()*284}" rx="${random()*53}" ry="${random()*4}" opacity="${random()*.8}"/>`)}</g>
      <path fill="${ink}" d="M0 545L97 574L193 658L358 701L526 832H0ZM1216 597L1082 640L983 765L780 832H1216Z"/>
      <g fill="#ffd483">${repeat(85,()=>`<circle cx="${random()*1216}" cy="${random()*192+633}" r="${random()*3.5}"/>`)}</g>`
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1216" height="832">
      <defs>
        <linearGradient id="sky" x2="0" y2=".66"><stop stop-color="${sky}"/><stop offset=".56" stop-color="${haze}"/><stop offset="1" stop-color="${light}"/></linearGradient>
        <linearGradient id="water" x2="0" y2="1"><stop stop-color="${light}"/><stop offset="1" stop-color="${sky}"/></linearGradient>
        <radialGradient id="halo"><stop stop-color="#fff3bf"/><stop offset="1" stop-color="#fff3bf" stop-opacity="0"/></radialGradient>
        <radialGradient id="shade" cx=".32" cy=".23" r=".8"><stop stop-color="#fff" stop-opacity=".35"/><stop offset=".48" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#391138" stop-opacity=".65"/></radialGradient>
      </defs>`
    const image = new Image()
    const render = async body => {
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg + body + '</svg>')
      await image.decode()
      ctx.clearRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(image,0,34,1216,695,0,0,canvas.width,canvas.height)
      return new Promise(resolve => canvas.toBlob(resolve))
    }
    const row = await addImage(await render(scene + subject), title, {width:canvas.width,height:canvas.height,prompt:'sunset'})
    row.folder = '旅行手记'
    row.favorite = title === '落日航行' || title === '湖上鸟居'
    await saveImage(row)
    if (title === '落日航行') window.cutout = await render(`<g transform="translate(-67 35) scale(1.14)">${subject}</g>`)
  }
}

await withChrome(async ({ evalJS, send, errors, url }) => {
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:true,deviceScaleFactor:2})
  await send('Emulation.setTouchEmulationEnabled',{ enabled:true })
  const preset = PRESETS.find(p => p.id === 'deepseek')
  await send('Page.addScriptToEvaluateOnNewDocument', { source:'(' + offline + ')(' + JSON.stringify(preset) + ')' })
  async function until(test) {
    for (let i=0; i<200; i++) {
      await sleep(25)
      assert.deepEqual(errors, [])
      if (await evalJS(test)) return
    }
    assert.fail('Preview timeout: ' + test)
  }
  const navigate = async query => {
    await send('Page.navigate',{url:url + query})
    await until(`location.search === '${query}' && document.body?.dataset.ready && $('#cancel').hidden`)
  }
  const shoot = async (name, test) => {
    await until(`$('#toast').hidden && ${test}`)
    await evalJS(`Promise.all([...document.images].filter(img => img.offsetWidth).map(img=>img.decode()))`)
    await evalJS('Promise.all(document.getAnimations().map(a=>a.finished)).then(()=>true)')
    assert.ok(await evalJS('document.documentElement.scrollWidth <= innerWidth'), name)
    assert.equal(await evalJS('document.querySelectorAll(".bottom-nav button").length'), 3)
    await capture(send,name)
  }

  await navigate('?demo')
  await evalJS('(' + postcards + ')()')
  await evalJS(`click('nav [data-page=gallery]')`)
  await shoot('03-gallery-light', `document.querySelectorAll('.tile').length === 4`)
  await evalJS(`click('.tile button'); click('#retouch'); click('nav [data-page=write]'); click('[data-for=ai]')
    input('#instruction','夕阳下，红色热气球飞过群山，湖面闪着金色的光。')`)
  await shoot('01-home-light', `$('#photo').naturalWidth === 1344 && $('#instruction').offsetWidth`)
  await evalJS(`click('[data-ai=write]')`)
  await until(`$('#cancel').hidden && $('#prompt').value.includes('hot air balloon')`)
  await evalJS(`click('[data-for=positive]'); click('[data-mode=chips]'); window.scrollTo(0,0)`)
  await shoot('02-ai-light', `document.querySelectorAll('#positive .chip').length === 2`)
  await evalJS(`click('#toEdit'); click('#theme'); input('#editPrompt','striped balloon, golden light')`)
  await until(`$('#mask').offsetWidth && !document.getAnimations().length`)
  const rect = await evalJS(`$('#mask').getBoundingClientRect().toJSON()`)
  for (const [x,y,start] of [[.53,.19,true],[.61,.23],[.65,.29],[.62,.35],[.54,.35],[.59,.4]]) {
    await send('Input.dispatchTouchEvent',{type:start?'touchStart':'touchMove',
      touchPoints:[{x:rect.x+x*rect.width, y:rect.y+y*rect.height}]})
  }
  await send('Input.dispatchTouchEvent',{type:'touchEnd', touchPoints:[]})
  await shoot('04-edit-dark', `!$('#undo').disabled && document.documentElement.dataset.theme === 'dark'`)
  await evalJS(`click('[data-tool=director]')`)
  await shoot('07-director-dark', `$('#director').offsetWidth`)
  await evalJS(`click('#theme')
    const files = new DataTransfer()
    files.items.add(new File([cutout],'逐风.png',{type:'image/png'}))
    $('#upload').files = files.files
    $('#upload').dispatchEvent(new Event('change'))`)
  await until(`$('#cancel').hidden && $('#photo').naturalWidth === 1344`)
  await shoot('05-checker-light', `$('#preview').dataset.bg === 'grid'`)
  await evalJS(`click('#backgrounds [data-bg=white]')`)
  await shoot('06-white-light', `$('#preview').dataset.bg === 'white'`)
  await navigate('?setup')
  await evalJS(`click('#settings')`)
  await shoot('08-api-light', `$('#config').open && $('#key').checkVisibility() && !$('#apiAdvanced').open && !$('#endpoint').checkVisibility()`)
  assert.deepEqual(errors, [])
})

// Use a fresh renderer for the large sheet. All four screens are real captures, not mockups.
await withChrome(async ({ send, evalJS, errors }) => {
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1024,mobile:false,deviceScaleFactor:2})
  const sheet = `
    <style>
      body {margin:0; padding:0 58px; color:#342619; font:20px "Segoe UI","Microsoft YaHei",sans-serif;
        background:radial-gradient(ellipse at 70% 68%,#dfa86166,transparent 65%),linear-gradient(135deg,#fffdf8,#faedda)}
      header,main,header div,figure div {display:flex; align-items:center}
      header {height:120px; justify-content:space-between}
      header div {gap:18px; font-size:34px; font-weight:700; letter-spacing:-1.2px}
      b {display:grid; place-items:center; width:55px; height:55px; border-radius:18px; font:italic bold 39px Georgia,serif;
        color:#543709; background:linear-gradient(135deg,#ffebbe,#dca550); box-shadow:0 6px 16px #b772211c,inset 0 1px #fff9}
      span,em {color:#906634}
      main {justify-content:space-between}
      figure {margin:0}
      img {display:block; width:330px; border:9px solid #211c18; border-radius:34px;
        box-shadow:0 0 0 2px #e1c398,0 0 0 3px #9f8258,0 18px 36px -12px #4f2a094d}
      figure div {gap:13px; margin:33px 0 10px; font-size:27px; font-weight:650}
      em {font:italic 25px Georgia,serif}
      p {margin:0; color:#74614c}
    </style>
    <header><div><b>N</b>NovelAI-Shang</div><span>独立 Android 客户端　 /　 2.0.139</span></header>
    <main></main>`
  await evalJS('document.body.innerHTML=' + JSON.stringify(sheet))
  const screens = [
    ['01-home-light', '创作', '中文写词，原地出图'],
    ['03-gallery-light', '图库', '收藏、筛选与 A/B 对比'],
    ['04-edit-dark', '改图', '指尖涂抹，局部重绘'],
    ['08-api-light', '连接设置', '选择平台，粘贴 API Key']
  ]
  for (const [index,[file,label,hint]] of screens.entries()) {
    const html = `<figure><img src="data:image/png;base64,${frames.get(file).toString('base64')}">
      <div><em>0${index+1}</em>${label}</div><p>${hint}</p></figure>`
    await evalJS(`document.querySelector('main').insertAdjacentHTML('beforeend',${JSON.stringify(html)})
      document.images[document.images.length-1].decode()`)
  }
  assert.deepEqual(errors, [])
  await capture(send,'showcase-sheet',3200,2048)
})
for (const [name, bytes] of frames) {
  await writeFile(new URL(name + '.png',output), bytes)
  console.log(name, bytes.readUInt32BE(16), '×', bytes.readUInt32BE(20))
}
