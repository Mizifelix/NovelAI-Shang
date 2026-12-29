// node mobile/tests/capture-previews.mjs — local Headless Chrome; no keys or live services.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'
import { PRESETS } from '../web/ai-client.js'

// Only offline fixtures reach the checked-in preview gallery.
const output = new URL('../docs/previews/', import.meta.url)
await mkdir(output,{recursive:true})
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
  // The status light breathes continuously; only layout/interaction motion needs to settle.
  window.settle = async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const pending = () => document.getAnimations().filter(a => a.effect.getComputedTiming().iterations !== Infinity)
    for (let batch = pending(); batch.length; batch = pending()) await Promise.allSettled(batch.map(a => a.finished))
  }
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
  const fixtures = []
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
    const row = await addImage(await png(),title,{width:w,height:h,prompt:'mountains, atmospheric perspective',negative:'text, watermark'})
    fixtures.push({name:title,text:'landscape, ' + title,cover:canvas.toDataURL('image/webp',.65)})
    row.folder = title === '银雾' || title === '暮色' ? '暮色与雾' : '光与地形'
    row.favorite = title === '远山' || title === '银雾'
    await saveImage(row)
  }
  // The new library starts empty. Import only these local preview fixtures.
  const data = new DataTransfer()
  data.items.add(new File([JSON.stringify(fixtures)],'landscapes.json',{type:'application/json'}))
  $('#artistImport').files = data.files
  $('#artistImport').dispatchEvent(new Event('change'))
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
    await evalJS('settle()')
    assert.ok(await evalJS('document.documentElement.scrollWidth <= innerWidth'), name)
    assert.equal(await evalJS('document.querySelectorAll(".bottom-nav button").length'), 5)
    assert.equal(await evalJS('document.querySelectorAll("select").length'), 0)
    assert.equal(await evalJS("$('#quickUpscale').textContent.trim()"), '2×', name)
    // Match a standalone scale, not a resolution such as 1344×768.
    assert.doesNotMatch(await evalJS('document.body.innerText'), /(?<!\d)4[×x]/i, name)
    assert.ok(await evalJS(`$('#apiShortcut .api-face').offsetHeight === 30 && $('#apiShortcut').offsetHeight >= 40`), name)
    assert.ok(await evalJS(`!$('#mediaBar').offsetWidth || ($('#mediaBar #quickUpscale') &&
      $('#mediaBar').scrollWidth <= $('#mediaBar').clientWidth && $('#mediaBar').offsetHeight <= 48)`), name)
    assert.ok(await evalJS(`[...document.querySelectorAll('.seg')].filter(group => group.offsetWidth).every(group => {
      const active = group.querySelector('.active,[aria-pressed=true]')
      const pill = getComputedStyle(group,'::before')
      return active && Math.abs(parseFloat(pill.width) - active.offsetWidth) < 1 &&
        Math.abs(new DOMMatrix(pill.transform).e - active.offsetLeft) < 1
    })`), name + ': sliding segments')
    const [w,h] = await evalJS('[innerWidth,innerHeight]')
    await capture(send,name,w*2,h*2)
  }

  await send('Emulation.setScrollbarsHidden',{hidden:true})
  await navigate('?demo')
  await shoot('01-home-light', `$('#preview').offsetHeight >= innerHeight * .5 && !$('#write').offsetWidth && $('#studioInput').offsetHeight &&
    $('#studioPolarity .active').dataset.value === 'positive' && $('#seePrompt').offsetHeight &&
    $('#studioComposer').getBoundingClientRect().bottom <= $('#run').getBoundingClientRect().top &&
    $('#run').textContent.includes('生成图片') && $('#price').textContent.includes('V5 额度内')`)
  await evalJS("click('#theme')")
  await shoot('15-home-dark', "document.documentElement.dataset.theme === 'dark'")
  await evalJS(`click('#theme'); click('nav [data-page=params]')`)
  await shoot('16-v5-light', "$('#model').value === 'nai-diffusion-5-full' && $('#seed').offsetWidth")
  await evalJS("click('nav [data-page=write]'); click('#quicktagShortcut')")
  await shoot('17-quicktag-light', "$('#quicktagSheet').open")
  await evalJS("$('#quicktagSheet').close()")
  await evalJS('(' + studies + ')()')
  await evalJS(`click('nav [data-page=gallery]')`)
  await shoot('03-gallery-light', `document.querySelectorAll('.tile').length === 4`)
  await evalJS("click('#galleryOrganize')")
  await shoot('29-gallery-organize', "$('#startOrganize').offsetHeight && $('#namingMode').value === 'local' && !$('#autoNameOnGenerate')")
  await evalJS("click('#galleryOrganize'); settle()")
  await evalJS(`click('[data-cols="3"]'); click('#galleryMulti'); click('.tile button'); click('.tile:nth-child(3) button')`)
  await shoot('26-gallery-batch', `$('#batchCount').textContent.includes('2')`)
  const center = selector => evalJS(`(() => {
    const r = $(${JSON.stringify(selector)}).getBoundingClientRect()
    return {x:r.left+r.width/2, y:r.top+r.height/2}
  })()`)
  const touch = (type,touchPoints) => send('Input.dispatchTouchEvent',{type,touchPoints})
  await touch('touchStart',[await center('.tile img')])
  await until("$('.gallery-drag-card b')")
  await evalJS('settle()')
  await touch('touchMove',[await center('#galleryDropZones [data-drop-folder]')])
  await shoot('30-gallery-drag', "$('#galleryDropZones .drop-hover') && $('.gallery-drag-card b').textContent.includes('2')")
  await touch('touchCancel',[])
  await evalJS(`click('#galleryMulti'); click('[data-cols="2"]'); click('#manageFolders')`)
  await shoot('27-folders-light', `$('#folderManagerDialog').open && $('#folderRows').childElementCount === 2`)
  await evalJS("click('#folderManagerDialog [data-close]')")
  await evalJS(`click('.tile button')`)
  await shoot('12-detail-light', `$('#full').naturalWidth === 1344`)
  await evalJS("$('#detail').scrollTop=$('#detail').scrollHeight")
  await shoot('28-gallery-archive', `$('#detailPrompt').value && $('#detailNegative').value`)
  await evalJS(`click('#retouch'); click('#backStudio')`)
  // The opaque landscape shows the frame above and below the image.
  for (const [name,bg,color] of [['31-black-light','black','rgb(0, 0, 0)'],['32-gray-light','gray','rgb(181, 181, 181)']]) {
    await evalJS(`click('#backgrounds [data-bg=${bg}]')`)
    await shoot(name, `$('#photo').naturalWidth === 1344 && $('#photo').getBoundingClientRect().top > $('#preview').getBoundingClientRect().top &&
      getComputedStyle($('#preview')).backgroundColor === '${color}' &&
      getComputedStyle($('#mediaBar')).backgroundColor === 'rgb(255, 255, 255)'`)
  }
  await evalJS("click('#backgrounds [data-bg=grid]')")
  await evalJS(`click('#studioPolarity [data-value=ai]')
    input('#studioInput','雾气笼罩远山，水墨般的渐层。'); click('#seePrompt')`)
  await shoot('21-writing-light', "$('#instruction').offsetHeight && $('#instruction').value === $('#studioInput').value && $('#aiQuickFold').ariaExpanded === 'false'")
  await evalJS("click('#savePrompt'); input('#promptTitle','雨后远山'); click('#promptSave')")
  await until("!$('#promptEditor').open")
  await evalJS("click('#promptBadge')")
  await shoot('22-prompts-light', "$('#promptGrid .prompt-card')")
  await evalJS("click('#openGuide')")
  await shoot('23-guide-light', "$('#quickGuideDialog').open")
  await evalJS("click('#guideCards [data-jump=studio]')")
  await send('Emulation.setDeviceMetricsOverride',{width:932,height:430,mobile:true,deviceScaleFactor:2})
  await shoot('24-studio-landscape', "$('#write').offsetWidth && $('#studio').offsetWidth && !$('#studioComposer').offsetHeight && innerWidth === 932")
  await evalJS("click('nav [data-page=params]'); click('#sizeGroup [data-value=landscape]'); $('#sizeGroup').scrollIntoView()")
  await shoot('25-params-landscape', "$('#params').offsetWidth && $('#studio').offsetWidth")
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:true,deviceScaleFactor:2})
  await evalJS("click('nav [data-page=write]')")
  await evalJS(`click('[data-ai=write]')`)
  await until(`$('#cancel').hidden && $('#prompt').value.includes('mountains')`)
  await evalJS(`click('#taskAlertClose'); click('[data-for=positive]'); click('[data-mode=chips]'); window.scrollTo(0,0)`)
  await shoot('02-ai-light', `document.querySelectorAll('#positive .chip').length === 2`)
  await evalJS(`click('nav [data-page=studio]'); click('#toEdit'); click('#theme'); input('#editPrompt','distant peaks, soft fog')`)
  await until(`$('#mask').offsetWidth`)
  await evalJS('settle()')
  const rect = await evalJS(`$('#mask').getBoundingClientRect().toJSON()`)
  for (const [x,y,start] of [[.53,.19,true],[.61,.23],[.65,.29],[.62,.35],[.54,.35],[.59,.4]]) {
    await send('Input.dispatchTouchEvent',{type:start?'touchStart':'touchMove',
      touchPoints:[{x:rect.x+x*rect.width, y:rect.y+y*rect.height}]})
  }
  await send('Input.dispatchTouchEvent',{type:'touchEnd', touchPoints:[]})
  await shoot('04-edit-dark', `!$('#undo').disabled && !$('#studioComposer').offsetHeight && document.documentElement.dataset.theme === 'dark' &&
    getComputedStyle($('#brushSize')).appearance === 'none' && $('#mediaBar #quickUpscale').offsetWidth`)
  await evalJS(`click('[data-tool=director]'); $('#tools').scrollIntoView()`)
  await shoot('07-director-dark', `$('#director').offsetWidth`)
  await evalJS(`click('#backStudio'); click('#theme')
    const files = new DataTransfer()
    files.items.add(new File([cutout],'山脊.png',{type:'image/png'}))
    $('#upload').files = files.files
    $('#upload').dispatchEvent(new Event('change'))`)
  await until(`$('#cancel').hidden && $('#photo').naturalWidth === 1344`)
  await shoot('05-checker-light', `getComputedStyle($('#preview')).backgroundImage.includes('conic-gradient')`)
  await evalJS(`click('#backgrounds [data-bg=white]')`)
  await shoot('06-white-light', `getComputedStyle($('#preview')).backgroundColor === 'rgb(255, 255, 255)'`)
  await evalJS(`click('nav [data-page=palette]'); click('.artist-card [data-action=favorite]')`)
  await shoot('09-artists-light', `$('.artist-card [data-action=favorite]').ariaPressed === 'true'`)
  await evalJS(`click('#theme'); click('#artistMixer')
    click('#mixCount [data-value="3"]')
    for (const [i,id,weight] of [[1,2,.85],[2,3,1.25],[3,4,.55]]) {
      click('.mix-slot:nth-child('+i+') [data-value="'+id+'"]')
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
  await evalJS(`click('.ref-type [data-value=style]'); input('.ref-strength','.8'); input('.ref-fidelity','.65')`)
  await shoot('10-references-light', `$('#refCost').textContent.startsWith('+5')`)
  await evalJS("click('#refClear')")
  await until("$('#refOptions').hidden")
  await navigate('?setup')
  await evalJS(`click('nav [data-page=write]'); click('#addAPI'); input('#endpoint','deepseek.com')
    $('#endpoint').dispatchEvent(new Event('change',{bubbles:true}))`)
  await shoot('08-api-light', `$('#config').open && $('#key').checkVisibility() && $('#endpoint').checkVisibility() &&
    !$('#apiAdvanced').open && !$('#allProviders').open && $('#popular').childElementCount === 6 &&
    $('#apiDetection').textContent.includes('DeepSeek') && $('#modelSuggestions button') && $('#fetchModels').offsetWidth &&
    $('#providerForm .primary').getBoundingClientRect().bottom <= innerHeight`)
  await send('Emulation.setScrollbarsHidden',{hidden:true})
  await navigate('?demo')
  await evalJS(`click('nav [data-page=write]'); click('[data-for=positive]')
    input('#prompt','watercolor (medium), kimono, blue eyes, sunset, from below, 1.3::backlighting::')
    click('[data-mode=chips]')
    click('.chip.weight button')
    input('#positive .chip-box input','银')
    $('#positive .chip-box input').focus({preventScroll:true})
    scrollTo(0,document.documentElement.scrollHeight)`)
  await shoot('13-tags-light', `$('.tag-tools').offsetHeight && $('.tag-suggest [data-tag="silver hair"]').offsetWidth`)
  await navigate('?models')
  await evalJS(`click('nav [data-page=write]'); click('#chooseAI')
    click('[data-group=openai] [data-star="gpt-4o-mini"]')
    click('[data-group=deepseek] [data-star="deepseek-chat"]')
    $('#modelList [data-current=true]').scrollIntoView({block:'start'})`)
  await shoot('14-model-switcher-dark', `$('#modelSwitcher').open && $('#effortRow').offsetHeight &&
    document.querySelectorAll('[data-group=starred] [data-model]').length === 2`)
  await evalJS(`$('#modelSwitcher').close(); click('#aiQuickFold'); click('[data-chat-mode=strict]')
    input('#instruction','只把薄雾换成细雨，保留其他标签和权重。')
    $('#polarity').scrollIntoView({block:'center'})`)
  await shoot('18-strict-dark', `$('#aiChatMode .active').dataset.chatMode === 'strict' && $('#aiInlineOptions').offsetHeight`)
  await evalJS(`click('#theme'); click('#openSystemPrompt')`)
  await shoot('19-system-prompt-light', `$('#systemPromptDialog').open && $('#systemPromptTabs .active').dataset.promptMode === 'strict'
    && $('#systemPromptText').value && !$('#systemPromptBadge.custom')`)
  // Use a portrait study on the portrait canvas; the landscape preview above shows the full ridge.
  await navigate('?demo')
  await evalJS(`(async () => {
    const {listImages,getImageBlob} = await import('./gallery-store.js')
    const mountain = (await listImages()).find(row=>row.title==='远山')
    const image = await createImageBitmap(await getImageBlob(mountain.id))
    const portrait = document.createElement('canvas')
    portrait.width=832; portrait.height=1216
    portrait.getContext('2d').drawImage(image,420,0,525,768,0,0,832,1216)
    image.close()
    const files=new DataTransfer()
    files.items.add(new File([await new Promise(r=>portrait.toBlob(r))],'远山.png',{type:'image/png'}))
    $('#upload').files=files.files
    $('#upload').dispatchEvent(new Event('change'))
    input('#studioInput','misty mountains, sunrise, atmospheric perspective')
  })()`)
  await shoot('20-canvas-light', `$('#photo').naturalHeight === 1216 && $('#exportBar').offsetHeight &&
    $('#studioInput').offsetHeight && $('#prompt').value === $('#studioInput').value &&
    $('#studioComposer').getBoundingClientRect().bottom <= $('#run').getBoundingClientRect().top`)
  await evalJS("click('#quickUpscale'); $('#quote').scrollIntoView({block:'end'})")
  await shoot('33-upscale-light', `$('#factor button:only-child')?.offsetWidth &&
    $('#factor').textContent.includes('2× 官方高清') && $('#factor').textContent.includes('1664×2432') &&
    $('#factor small').textContent && $('#upscale').getBoundingClientRect().bottom <= $('#run').getBoundingClientRect().top`)
  await evalJS(`click('nav [data-page=params]'); click('#stepPresets [data-step="50"]'); $('#advanced').scrollIntoView()`)
  await shoot('34-steps-batch-light', `$('#steps').value === '50' && $('#stepsLabel').innerText === '步数 (1–50)' &&
    $('#stepsNotice').offsetHeight && $('#stepPresets .active').dataset.step === '50' &&
    $('#seed').getBoundingClientRect().bottom <= $('#run').getBoundingClientRect().top`)
  await send('Emulation.setDeviceMetricsOverride',{width:430,height:932,mobile:true,deviceScaleFactor:2})
  await evalJS(`click('#stepPresets [data-step="28"]'); click('nav [data-page=write]'); click('#openSeries')
    input('#seriesStory',['dawn, mountain trail, wide shot','bamboo grove, low angle',
      'misty river, overhead view','sunset, distant village'].join('\\n'))
    click('#seriesSplit')
    input('#seriesStyle','ink wash painting, muted colors, soft light')
    click('#seriesPreciseToggle'); click('#seriesRefSource [data-source=initial]')
    settle()`)
  await evalJS(`$('#seriesDialog').scrollTop += $('#seriesPlan').getBoundingClientRect().top -
    $('.series-head').getBoundingClientRect().bottom - 8`)
  await shoot('35-series-light', `$('#seriesDialog').open && $('#seriesStyleLock').checked &&
    $('#seriesRefOptions').offsetWidth && document.querySelectorAll('.series-card').length === 4 &&
    $('#seriesQuote').textContent.includes('预计 15 点') &&
    $('#seriesRefFidelity').getBoundingClientRect().bottom <= $('.series-checkout').getBoundingClientRect().top`)
  assert.deepEqual(errors, [])
})

// Use a fresh renderer for the large sheet. All four screens are real captures, not mockups.
await withChrome(async ({ send, evalJS, errors }) => {
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1024,mobile:false,deviceScaleFactor:2})
  const sheet = `
    <style>
      * {box-sizing:border-box}
      body {margin:0; padding:0 62px; color:#1E1A17; font:18px "Segoe UI","Microsoft YaHei",sans-serif; background:#F7F4EE}
      header,main,header div,figure div,footer {display:flex; align-items:center}
      header {height:132px; gap:30px}
      header div {gap:22px; font-size:46px; font-weight:600; letter-spacing:.14em}
      header strong {font-size:20px; font-weight:500; letter-spacing:3px}
      header i {flex:auto; height:1px; background:#1E1A1718}
      header span {font:16px monospace; letter-spacing:2px; color:#6D6258}
      main,footer {justify-content:space-between}
      figure {margin:0}
      img {display:block; width:338px; border:6px solid #231D18; border-radius:34px; box-shadow:0 18px 26px -18px #1E1A1740}
      figure div {gap:14px; margin:32px 0 7px; font-weight:600; font-size:25px}
      em {font:18px monospace; color:#96642D}
      p {margin:0; color:#6D6258; letter-spacing:1px}
      footer {margin-top:28px; padding-top:18px; border-top:1px solid #1E1A171D; font:14px monospace; letter-spacing:2px}
    </style>
    <header><div>SHANG</div><strong>移动创作工作室</strong><i></i><span>NOVELAI-SHANG　/　ANDROID 2.0.160</span></header>
    <main></main>
    <footer><span>WARM IVORY　 /　 WARM OBSIDIAN</span><span>V5 FULL　 /　 V5 CURATED</span></footer>`
  await evalJS('document.body.innerHTML=' + JSON.stringify(sheet))
  const screens = [
    ['20-canvas-light', '画布', '一键切换画幅，去信息分享'],
    ['18-strict-dark', '写词', '三种模式，随时切换 AI 模型'],
    ['16-v5-light', '参数', '按画幅选尺寸，实时估算费用'],
    ['03-gallery-light', '图库', '自由归档，批量管理作品']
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
assert.equal(frames.size, 36)
for (const [name, bytes] of frames) {
  await writeFile(new URL(name + '.png',output), bytes)
  console.log(name, bytes.readUInt32BE(16), '×', bytes.readUInt32BE(20))
}
