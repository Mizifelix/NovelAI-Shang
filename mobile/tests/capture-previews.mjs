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

function offline(provider, gemini, openai) {
  localStorage.clear()
  if (location.search === '?models') {
    localStorage.theme = 'dark'
    const current = {...gemini, key:'demo', thinking:'on', effort:'medium'}
    localStorage.provider = JSON.stringify(current)
    localStorage.providers = JSON.stringify({gemini:current, openai:{...openai,key:'demo'}, deepseek:{...provider,key:'demo'}})
    localStorage.modelRecent = JSON.stringify([current,provider,openai].map(({id,model,thinking='default',effort='default'}) =>
      ({id,model,thinking,effort})))
  } else if (location.search === '?demo') {
    localStorage.nai = 'demo'
    localStorage.provider = JSON.stringify({ ...provider, key:'demo' })
  }
  window.ShangAndroid = {
    setSystemBars() {},
    httpRequest(id, payload) {
      const { url } = JSON.parse(payload)
      let result
      if (url.endsWith('/subscription')) {
        result = { tier:3, active:true, usage:{isNegative:false}, trainingStepsLeft:{fixedTrainingStepsLeft:680,purchasedTrainingSteps:0} }
      } else if (url === provider.baseUrl + '/chat/completions') {
        const content = JSON.stringify({ prompt:'{mountains}, atmospheric perspective', negative:'blur', characters:[] })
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

// Offline topographic pigment studies, drawn at source resolution and passed through real IndexedDB.
async function studies() {
  const { addImage, saveImage } = await import('./gallery-store.js')
  const canvas = document.createElement('canvas')
  const w = canvas.width = 1344, h = canvas.height = 768
  const ctx = canvas.getContext('2d')
  let seed = 141
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const png = () => new Promise(resolve => canvas.toBlob(resolve))
  const scenes = [
    ['银雾', '#A2A7B6','#FBF9F3','#282D39'],
    ['暮色', '#6D6681','#E8DCD1','#1C1D31'],
    ['岩层', '#CBC1B2','#FBF9F4','#383433'],
    ['远山', '#7797B1','#F1F3F2','#0C192A']
  ]
  for (const [title,sky,haze,ink] of scenes) {
    const wash = ctx.createLinearGradient(0,0,0,h*.67)
    wash.addColorStop(0,sky)
    wash.addColorStop(.66,haze)
    ctx.fillStyle = wash
    ctx.fillRect(0,0,w,h)
    for (let layer = 0; layer < 9; layer++) {
      const angle = layer % 2 ? 1 : -1
      const peak = 280 + rnd()*800, y = 100 + layer*62
      const heights = new Float32Array(w)
      for (let span = 512; span >= 1; span /= 2) {
        let a = rnd()-.5, b
        for (let x = 0; x < w; x++) {
          if (x % span === 0) { b = a; a = rnd()-.5 }
          heights[x] += (b + (a-b)*(x%span)/span) * (span ** .87) * (layer < 5 ? .84 : .48)
        }
      }
      const ridge = new Path2D()
      ridge.moveTo(0,h)
      for (let x = 0; x < w; x++) {
        const slope = layer < 4 ? Math.abs(x-peak)*.31 : (x/w-.5)*angle*(160 + 35*rnd())
        ridge.lineTo(x, y + slope + heights[x])
      }
      ridge.lineTo(w,h)
      ridge.closePath()
      const mist = ctx.createLinearGradient(0,y-30,0,y+215)
      mist.addColorStop(0,ink)
      mist.addColorStop(1,layer < 7 ? haze : ink)
      ctx.fillStyle = mist
      ctx.globalAlpha = .14 + layer*.095
      ctx.fill(ridge)
      if (layer === 8 && title === '远山') window.ridge = ridge
    }
    ctx.globalAlpha = 1
    const grain = ctx.getImageData(0,0,w,h)
    for (let i=0; i<grain.data.length; i+=4) {
      const d = (rnd()-.5)*12
      for (let c=0; c<3; c++) grain.data[i+c] += d
    }
    ctx.putImageData(grain,0,0)
    const row = await addImage(await png(),title,{width:w,height:h,prompt:'mountains, atmospheric perspective'})
    row.folder = '光与地形'
    row.favorite = title === '远山' || title === '银雾'
    await saveImage(row)
  }
  ctx.clearRect(0,0,w,h)
  ctx.translate(0,-240)
  ctx.fillStyle = '#36485C'
  ctx.fill(ridge)
  window.cutout = await png()
}

await withChrome(async ({ evalJS, send, errors, url }) => {
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:true,deviceScaleFactor:2})
  await send('Emulation.setTouchEmulationEnabled',{ enabled:true })
  const presets = ['deepseek','gemini','openai'].map(id => PRESETS.find(p => p.id === id))
  await send('Page.addScriptToEvaluateOnNewDocument', { source:'(' + offline + ')(...' + JSON.stringify(presets) + ')' })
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
    await evalJS(`(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      while (document.getAnimations().length) await Promise.allSettled(document.getAnimations().map(a=>a.finished))
    })()`)
    assert.ok(await evalJS('document.documentElement.scrollWidth <= innerWidth'), name)
    assert.equal(await evalJS('document.querySelectorAll(".bottom-nav button").length'), 4)
    await capture(send,name)
  }

  await send('Emulation.setScrollbarsHidden',{hidden:true})
  await navigate('?demo')
  await evalJS(`input('#instruction','清晨，薄雾从山谷间升起。远山在蓝灰色的天光中若隐若现。')`)
  await shoot('01-home-light', `$('#photo').naturalWidth === 1200 && $('#instruction').offsetWidth`)
  await evalJS("click('#theme')")
  await shoot('15-home-dark', "document.documentElement.dataset.theme === 'dark'")
  await evalJS(`click('#theme'); $('#advanced').open=true; window.scrollTo(0,document.documentElement.scrollHeight)`)
  await shoot('16-v5-light', "$('#model').value === 'nai-diffusion-5-full' && $('#seed').offsetWidth")
  await evalJS("$('#advanced').open=false; window.scrollTo(0,0); click('#quicktagShortcut')")
  await shoot('17-quicktag-light', "$('#quicktagSheet').open")
  await evalJS("$('#quicktagSheet').close()")
  await evalJS('(' + studies + ')()')
  await evalJS(`click('nav [data-page=gallery]')`)
  await shoot('03-gallery-light', `document.querySelectorAll('.tile').length === 4`)
  await evalJS(`click('.tile button')`)
  await shoot('12-detail-light', `$('#full').naturalWidth === 1344`)
  await evalJS(`click('#retouch'); click('nav [data-page=write]'); click('[data-for=ai]')
    input('#instruction','雾气笼罩远山，水墨般的渐层。')`)
  await evalJS(`click('[data-ai=write]')`)
  await until(`$('#cancel').hidden && $('#prompt').value.includes('mountains')`)
  await evalJS(`click('[data-for=positive]'); click('[data-mode=chips]'); window.scrollTo(0,0)`)
  await shoot('02-ai-light', `document.querySelectorAll('#positive .chip').length === 2`)
  await evalJS(`click('#toEdit'); click('#theme'); input('#editPrompt','distant peaks, soft fog')`)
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
    files.items.add(new File([cutout],'山脊.png',{type:'image/png'}))
    $('#upload').files = files.files
    $('#upload').dispatchEvent(new Event('change'))`)
  await until(`$('#cancel').hidden && $('#photo').naturalWidth === 1344`)
  await shoot('05-checker-light', `$('#preview').dataset.bg === 'grid'`)
  await evalJS(`click('#backgrounds [data-bg=white]')`)
  await shoot('06-white-light', `$('#preview').dataset.bg === 'white'`)
  await evalJS(`click('nav [data-page=palette]'); click('.artist-card [data-action=favorite]')`)
  await shoot('09-artists-light', `$('.artist-card [data-action=favorite]').ariaPressed === 'true'`)
  await evalJS(`click('#theme'); click('#artistMixer')
    const set = (selector,value) => {
      $(selector).value = value
      $(selector).dispatchEvent(new Event('change'))
    }
    set('#mixCount',3)
    for (const [i,id,weight] of [[1,2,.85],[2,3,1.25],[3,7,.55]]) {
      set('.mix-slot:nth-child('+i+') select',id)
      input('.mix-slot:nth-child('+i+') input',weight)
    }
    click('.mix-lock'); click('#mixBan')`)
  await shoot('11-mixer-dark', `$('#mixPreview').value.includes('artist collaboration')`)
  await evalJS(`click('#artistMixer'); click('#theme'); click('[data-source=references]'); click('[data-ref-source=gallery]')`)
  await until(`document.querySelectorAll('#refGrid .reference-card').length === 2`)
  for (const n of [1,2]) {
    const star = '#refGrid .reference-card:nth-child(' + n + ') [data-ref-action=star]'
    await evalJS(`click('${star}')`)
    await until(`$('${star}').ariaPressed === 'true'`)
  }
  await evalJS(`click('[data-ref-source=saved]'); click('#refGrid [data-ref-action=toggle]')`)
  await until(`!$('#refOptions').hidden`)
  await evalJS(`input('.ref-type','style'); input('.ref-strength','.8'); input('.ref-fidelity','.65')`)
  await shoot('10-references-light', `$('#refCost').textContent.startsWith('+5')`)
  await evalJS("click('#refClear')")
  await until("$('#refOptions').hidden")
  await navigate('?setup')
  await evalJS(`click('#settings')`)
  await shoot('08-api-light', `$('#config').open && $('#key').checkVisibility() && !$('#apiAdvanced').open && !$('#endpoint').checkVisibility()`)
  await send('Emulation.setScrollbarsHidden',{hidden:true})
  await navigate('?demo')
  await evalJS(`click('[data-for=positive]')
    input('#prompt','watercolor (medium), kimono, blue eyes, sunset, from below, 1.3::backlighting::')
    click('[data-mode=chips]')
    click('.chip.weight button')
    input('#positive .chip-box input','银')
    $('#positive .chip-box input').focus({preventScroll:true})
    scrollTo(0,document.documentElement.scrollHeight)`)
  await shoot('13-tags-light', `$('.tag-tools').offsetHeight && $('.tag-suggest [data-tag="silver hair"]').offsetWidth`)
  await navigate('?models')
  await evalJS(`click('#chooseAI')
    click('[data-group=openai] [data-star="gpt-4o-mini"]')
    click('[data-group=deepseek] [data-star="deepseek-chat"]')`)
  await shoot('14-model-switcher-dark', `$('#modelSwitcher').open && $('#effortRow').offsetHeight &&
    document.querySelectorAll('[data-group=starred] [data-model]').length === 2`)
  assert.deepEqual(errors, [])
})

// Use a fresh renderer for the large sheet. All four screens are real captures, not mockups.
await withChrome(async ({ send, evalJS, errors }) => {
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1024,mobile:false,deviceScaleFactor:2})
  const sheet = `
    <style>
      * {box-sizing:border-box}
      body {margin:0; padding:0 62px; color:#111113; font:18px "Segoe UI","Microsoft YaHei",sans-serif; background:#F6F6F7}
      header,main,header div,figure div,footer {display:flex; align-items:center}
      header {height:132px; gap:30px}
      header div {gap:22px; font-size:46px; font-weight:600; letter-spacing:.14em}
      header strong {font-size:20px; font-weight:500; letter-spacing:3px}
      header i {flex:auto; height:1px; background:#11111318}
      header span {font:16px monospace; letter-spacing:2px; color:#5C5C66}
      main,footer {justify-content:space-between}
      figure {margin:0}
      img {display:block; width:338px; border:6px solid #141416; border-radius:34px; box-shadow:0 18px 26px -18px #11111340}
      figure div {gap:14px; margin:32px 0 7px; font-weight:600; font-size:25px}
      em {font:18px monospace; color:#9A7448}
      p {margin:0; color:#5C5C66; letter-spacing:1px}
      footer {margin-top:28px; padding-top:18px; border-top:1px solid #1111131D; font:14px monospace; letter-spacing:2px}
    </style>
    <header><div>SHANG</div><strong>移动创作工作室</strong><i></i><span>NOVELAI-SHANG　/　ANDROID 2.0.141</span></header>
    <main></main>
    <footer><span>STUDIO WHITE　 /　 OBSIDIAN DARKROOM</span><span>V5 FULL　 /　 V5 CURATED</span></footer>`
  await evalJS('document.body.innerHTML=' + JSON.stringify(sheet))
  const screens = [
    ['01-home-light', '创作', '写下画面描述，交给 AI 写词'],
    ['04-edit-dark', '局部重绘', '在原图上绘制蒙版，修改局部'],
    ['09-artists-light', '法典图鉴', '收藏画师串，随心混搭画风'],
    ['14-model-switcher-dark', '模型快切', '星标置顶，切换思考与推理档位']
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
