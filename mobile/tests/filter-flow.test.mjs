import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

// Offline 1 × 1 PNG fixture: zip([['result.png',8,png()]]) from novelai.test.mjs.
// No network fallback: all requests reach this fake native bridge, with CSP and
// request interception in withChrome independently blocking external traffic.
function mockBridge() {
  const archive = 'UEsDBBQACAAIAAAAAAAAAAAAAAAAAAAAAAAKAAAAcmVzdWx0LnBuZ+sM8HPn5ZLiYmBg4PX0cAliYGBgBGEONgYGBnnRI51gCRfHkIo5yQ+ud/ziZ2DKYZzYaHbPnYGBgcHT1c9lnVNCEwBQSwcIQbpnqUMAAABGAAAAUEsBAhQAFAAIAAgAAAAAAEG6Z6lDAAAARgAAAAoAAAAAAAAAAAAAAAAAAAAAAHJlc3VsdC5wbmdQSwUGAAAAAAEAAQA4AAAAewAAAAQAdGVzdA=='
  localStorage.provider = JSON.stringify({
    id:'openai', protocol:'openai', model:'gpt-4o-mini', baseUrl:'https://offline.invalid/v1', key:'offline'
  })
  localStorage.nai = 'offline'
  localStorage.autoNameOnGenerate = 'true'
  localStorage.galleryNamingMode = 'ai'
  window.calls = {ai:[], generation:[], cancel:[], haptics:[], subscriptions:0}
  window.ShangAndroid = {
    setSystemBars() {},
    haptic(kind) { calls.haptics.push(kind) },
    cancelRequest(id) { calls.cancel.push(id) },
    exportJsonAsync(id,filename,data) {
      check(filename.endsWith('.json'),'JSON extension')
      calls.exported = new TextDecoder().decode(Uint8Array.from(atob(data),c => c.charCodeAt(0)))
      window.__shangActionCallback(id,JSON.stringify({ok:true}))
    },
    httpRequest(id,json) {
      const {url,body} = JSON.parse(json)
      const reply = data => queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({
        status:200, body:typeof data === 'string' ? data : JSON.stringify(data)
      })))
      if (url.endsWith('/subscription')) {
        calls.subscriptions++
        return reply({
          tier:3, active:true, usage:{isNegative:false}, trainingStepsLeft:{fixedTrainingStepsLeft:30,purchasedTrainingSteps:0}
        })
      }
      if (url === 'https://offline.invalid/v1/chat/completions') {
        calls.ai.push(JSON.parse(body).messages[1].content)
        if (calls.holdAI) { calls.pending = id; return }
        if (calls.failure) return window.__shangHttpCallback(id,JSON.stringify(calls.failure))
        return reply({choices:[{message:{content:window.answer}}]})
      }
      if (url.endsWith('/generate-image')) {
        calls.generation.push(JSON.parse(body))
        if (calls.holdImage) { calls.pending = id; return }
        if (calls.imageFailure) return window.__shangHttpCallback(id,JSON.stringify(calls.imageFailure))
        return reply(archive)
      }
      throw new Error('Unexpected request: ' + url)
    }
  }
  window.$ = selector => document.querySelector(selector)
  window.click = selector => $(selector).click()
  window.input = (selector,value) => {
    $(selector).value = value
    $(selector).dispatchEvent(new Event('input',{bubbles:true}))
  }
  window.check = (ok, why) => {
    if (!ok) throw new Error(why + ' · ' + $('#toast').textContent)
  }
  window.until = async (predicate,why) => {
    for (let i = 0; i < 300; i++) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve,10))
    }
    check(false,why)
  }
  window.idle = () => until(() => $('#cancel').hidden,'Task timeout')
}

async function studioFlow() {
  const {listImages,getImage} = await import('./gallery-store.js')
  await idle()
  check($('#studioInput').offsetWidth && $('#studioPolarity .active').dataset.value === 'positive','Start with tags')
  click('#studioPolarity [data-value=ai]')
  input('#studioInput','add morning mist')
  click('#studioPolarity [data-value=positive]')
  input('#studioInput','quiet lake')
  check($('#prompt').value === 'quiet lake' && $('#instruction').value === 'add morning mist' &&
    $('#run span').textContent === '生成图片','Tags override a pending AI instruction')
  click('#run')
  await idle()
  const [first] = await listImages()
  check(!calls.ai.length && calls.generation.length === 1 && calls.generation[0].input === 'quiet lake' &&
    first.title.startsWith('生成图片 · '),'Direct generation ignores legacy AI naming')

  click('nav [data-page=gallery]')
  await until(() => $('.tile button'),'Find generated image')
  click('.tile button')
  click('#rename')
  const title = $('#title')
  check(document.activeElement === title && title.selectionStart === 0 && title.selectionEnd === first.title.length,
    'Quick rename selects the existing title')
  input('#title','Morning')
  click('#update')
  await idle()
  check((await getImage(first.id)).title === 'Morning' && !calls.ai.length,'Local rename makes no AI requests')

  click('nav [data-page=studio]')
  click('#studioPolarity [data-value=ai]')
  check($('#studioInput').value === 'add morning mist' && $('#run span').textContent === 'AI 写词并生成',
    'Switching back to AI restores the instruction')
  window.answer = JSON.stringify({prompt:'misty lake',negative:'',characters:[]})
  click('#run')
  await idle()
  check(calls.ai.length === 1 && calls.ai[0].includes('add morning mist') && $('#prompt').value === 'misty lake' &&
    calls.generation.length === 2 && calls.generation[1].input === 'misty lake','Write and generate exactly once')
  check($('#run span').textContent === '生成图片','Filled instruction consumed')
  click('#run')
  await idle()
  check(calls.ai.length === 1 && calls.generation.length === 3 && calls.generation[2].input === 'misty lake',
    'Generate again from the filled tags without another AI call')
}

async function compose() {
  await idle()
  click('nav [data-page=write]')
  click('[data-for=positive]')
  input('#prompt','lake, 1.5::mist::, summer')
  click('[data-for=negative]')
  input('#undesired','{rain}, snow')
  click('[data-for=cast]')
  click('#addChar')
  const positive = '#people [data-field=prompt] > input', negative = '#people [data-field=negative] > input'
  input(positive,'[blue_eyes], scarf')
  input(negative,'-2::glasses::, hat')
  click('[data-mode=chips]')
  click('[data-for=ai]')
  input('#instruction','请在mist中加入阳光')
  click('#sendFilter')
  click('#filterSettings')
  check($('#filterSheet').open && $('#sheetEnabled').checked,'Filter sheet and master switch')
  check([...document.querySelectorAll('#protections input')].every(box => box.checked),'Default protections')
  check($('#filterPresets').children.length === 3 && $('#filterFields').children.length === 5,'Presets and regions')
  click('#filterPresets [value=school]')
  input('#rule-common','mist')
  input('#rule-characterNegative','glasses')
  click('[data-scope=draft]')
  input('#rule-sceneNegative','rain')
  input('#rule-characterPositive','blue eyes')
  check($('#filterCount').textContent.includes('+2'),'Local rule count')
  click('#sendPreview summary')
  await until(() => $('#sendText').textContent.includes('lake'),'Preview loaded')
  click('#draftEnabled')
  check($('#sendText').textContent.includes('blue_eyes'),'Local rules can be paused')
  click('#draftEnabled')
  click('#sheetEnabled')
  check(!$('#sendFilter').checked && $('#sendText').textContent.includes('1.5::mist::'),'Master off is a pass-through')
  click('#sheetEnabled')
  for (const action of ['optimize','angle','style','write']) {
    click('#previewActions [data-value=' + action + ']')
    check(!/mist|rain|glasses|blue_eyes/.test($('#sendText').textContent),'Filtered ' + action)
  }
  const preview = $('#sendText').textContent
  check(calls.ai.length === 0 && calls.generation.length === 0,'Preview makes no requests')
  check(['lake','scarf','snow','hat','阳光'].every(t => preview.includes(t)),'Keep unaffected fields')
  check(['1.5::mist::','{rain}','[blue_eyes]','-2::glasses::','#1'].every(t => $('#restoreList').textContent.includes(t)) &&
    $('#blockedList').textContent.includes('mist'),'Preview distinguishes local restoration from prose')
  click('#filterSheet [data-close]')
  window.answer = '<think>not part of the answer</think>改好了：\n' +
    '{"scene_positive":"coast, mist, golden hour","uc":"storm","cast":[{"caption":"red coat","uc":"hood","x":0.2,"y":0.8,}],}\n完成。'
  check(!$('#autoRun').checked && $('#run span').textContent === 'AI 写词并生成','Linked CTA without auto switch')
  for (const name of ['positive','negative','cast']) {
    click('[data-for=' + name + ']')
    check($('#run span').textContent === '生成图片','Direct generation outside AI')
  }
  click('[data-for=ai]')
  const phases = []
  const observer = new MutationObserver(() => phases.push($('#livePhase').textContent))
  observer.observe($('#livePhase'),{childList:true})
  click('#run')
  await idle()
  observer.disconnect()
  check(['正在应用总过滤','正在等待 AI','正在解析并无损回填','正在提交 NovelAI','正在生成图片','图片已生成并归档']
    .every(text => phases.some(phase => phase.includes(text))),'Live phases: ' + phases.join(','))
  check(document.body.dataset.page === 'studio' && $('#run span').textContent === '生成图片' && calls.subscriptions === 2,
    'Filled instruction consumed, balance refreshed, image on canvas')
  check(calls.ai.length === 1 && calls.ai[0] === preview,'Preview equals exact outbound text')
  check($('#prompt').value === 'coast, 1.5::mist::, golden hour' && $('#undesired').value === '{rain}, storm','Weighted scene restored')
  check($(positive).value === '[blue_eyes], red coat' && $(negative).value === '-2::glasses::, hood','Weighted cast restored')
  check($('#positions button').title === '0.20, 0.80','Character coordinates')
  check($('#positive .chips').textContent.includes('coast') && $('#negative .chips').textContent.includes('storm') &&
    $('#people .chips').textContent.includes('red coat'),'Text and tag chips agree')
  check(!$('#aiResult').hidden && $('#fillStatus').textContent.includes('1 位角色'),'Fill notification')
  check(calls.generation.length === 1 && calls.generation[0].input === $('#prompt').value &&
    calls.generation[0].parameters.v4_negative_prompt.caption.char_captions[0].char_caption === $(negative).value &&
    !JSON.stringify(calls.generation[0]).includes('sendFilter'),'Auto-run uses restored draft, not private rules')
  click('#viewPositive')
  check(!$('#positive').hidden,'Review prompt')
  click('#undoFill')
  check($('#aiResult').hidden && $('#prompt').value === 'lake, 1.5::mist::, summer' &&
    $('#studioInput').value === $('#prompt').value &&
    $('#undesired').value === '{rain}, snow' && $(positive).value === '[blue_eyes], scarf' &&
    $(negative).value === '-2::glasses::, hat' && $('#positions button').title === '0.50, 0.50','Undo all four regions')
  check($('#positive .chips').textContent.includes('lake') && $('#people .chips').textContent.includes('scarf'),'Undo refreshes chips')
  click('[data-for=ai]')
  check($('#run span').textContent === 'AI 写词并生成','Undo also restores pending description')
  input('#instruction','')
}

async function archive() {
  const {listImages} = await import('./gallery-store.js')
  const [first] = await listImages()
  check(first.params.sendFilter.sceneNegative === 'rain' && first.params.sendFilter.characterPositive === 'blue eyes',
    'First archive owns a rules snapshot')
  click('[data-for=ai]')
  click('#filterSettings')
  click('[data-scope=draft]')
  input('#rule-sceneNegative','snow')
  click('#filterSheet [data-close]')
  click('#run')
  await idle()
  const [second,original] = await listImages()
  check(second.params.sendFilter.sceneNegative === 'snow' && original.params.sendFilter.sceneNegative === 'rain',
    'Second archive is independent')
  for (const record of [first,second,first]) {
    click('nav [data-page=gallery]')
    const tile = '#tiles [data-id="' + record.id + '"] button'
    await until(() => $(tile),'Find archived draft')
    click(tile)
    click('#reuse')
    click('[data-for=ai]')
    click('#filterSettings')
    click('[data-scope=draft]')
    check($('#rule-sceneNegative').value === record.params.sendFilter.sceneNegative,'Reuse the selected image rules')
    click('#filterSheet [data-close]')
  }
  await until(() => JSON.parse(localStorage.draft).sendFilter.sceneNegative === 'rain','Current draft persisted')
}

async function resume() {
  await idle()
  click('nav [data-page=write]')
  check($('#sendFilter').checked,'Master state survived reload')
  click('#filterSettings')
  check($('#rule-common').value === 'mist' && $('#filterPresets [value=school]').checked,'Global rules survived reload')
  click('[data-scope=draft]')
  check($('#rule-sceneNegative').value === 'rain','Draft rules survived reload')
  click('#filterSheet [data-close]')
  const before = $('#prompt').value
  window.answer = '抱歉，我无法完成这个请求。'
  click('#autoRun')
  click('[data-ai=write]')
  await idle()
  check($('#prompt').value === before && $('#aiResult').hidden && !calls.generation.length,'Refusal cannot overwrite or run')
  check($('#aiLiveStatus').dataset.state === 'error' && $('#livePhase').textContent.includes('拒绝') &&
    $('#retryTask').offsetWidth && $('#checkApi').offsetWidth,'Persistent refusal')
  click('nav [data-page=params]')
  click('#model [data-value="nai-diffusion-4-full"]')
  click('nav [data-page=write]')
  window.answer = JSON.stringify({prompt:'new sky',characters:Array.from({length:7},(_,i) => ({prompt:'role ' + i}))})
  click('[data-ai=write]')
  await idle()
  check($('#model').value === 'nai-diffusion-5-full' && !$('#aiResult').hidden &&
    calls.ai.length === 2 && calls.generation.length === 1 && calls.generation[0].model === 'nai-diffusion-5-full' &&
    calls.generation[0].parameters.v4_prompt.caption.char_captions.length === 7 &&
    document.body.dataset.page === 'studio' && $('#photo').naturalWidth === 1,
    'Seven characters upgrade to V5 and generate immediately')
  click('nav [data-page=write]')
}

async function freeReleaseFlow() {
  const {t} = await import('./i18n.js')
  await idle()
  click('nav [data-page=params]')
  click('#model [data-value="nai-diffusion-4-full"]')
  click('nav [data-page=write]')
  click('[data-for=positive]')
  input('#prompt','  from above, 1.5::mist::  ')
  input('#undesired','rain')
  click('[data-for=cast]')
  for (const value of ['scarf','boots, {mist}']) {
    click('#addChar')
    input('#people > div:last-child [data-field=prompt] > input',value)
  }
  click('[data-for=ai]')
  click('[data-chat-mode=pure_chat]')
  check(!$('#freeModeHint').hidden && $('#instruction').placeholder === t('freeDescribe'),'Localized free mode')
  click('#sendFilter')
  click('#filterSettings')
  input('#rule-common','mist')
  click('#filterSheet [data-close]')
  input('#instruction','Change only the second character')
  const saved = () => JSON.parse(localStorage.draft)
  await until(() => localStorage.draft && saved().characters.length === 2,'Snapshot of two characters')
  const before = saved()
  // restore() supplies default coordinates before spreading the stored fields;
  // property order is not part of the draft.
  const serialize = draft => JSON.stringify({...draft,characters:draft.characters.map(c => ({x:c.x,y:c.y,...c}))})
  window.answer = '<prompt_json>{"prompt":null,"characters":[{"id":"2","prompt":"hat"}]}</prompt_json>'
  click('[data-ai=write]')
  await idle()
  const edited = saved()
  check(!calls.ai[0].includes('mist') && edited.prompt === before.prompt && edited.negative === before.negative &&
    edited.characters[0].prompt === 'scarf' && edited.characters[1].prompt === 'hat, {mist}' &&
    edited.characters.every((c,i) => c.x === before.characters[i].x && c.y === before.characters[i].y),
    'Partial response restores the correct filtered slot, original positions and untouched text')
  click('#autoRun')
  click('#undoFill')
  await idle()
  check(!calls.generation.length && serialize(saved()) === serialize(before),'Exact undo with no image request')
  click('[data-for=ai]')
  for (const [patch,key] of [
    [{characters:[]},'freeUnchanged'],
    [{prompt:'new sky',characters:Array.from({length:7},(_,i) => ({prompt:'role ' + i}))},'freeLimit']
  ]) {
    window.answer = JSON.stringify(patch)
    click('[data-ai=write]')
    await idle()
    check($('#toast').textContent === t(key).replace('{n}',6) && !calls.generation.length &&
      $('#model').value === before.model && serialize(saved()) === serialize(before),key)
  }
  window.answer = '{"prompt":"first"} {"prompt":"second"}'
  click('[data-ai=write]')
  await idle()
  check($('#aiLiveStatus').dataset.state === 'error' && $('#prompt').value === before.prompt &&
    !calls.generation.length,'Ambiguous patches cannot fill or generate')
}

async function liveFlow() {
  click('nav [data-page=write]')
  const state = () => $('#aiLiveStatus').dataset.state
  input('#instruction','  ')
  check($('#run span').textContent === '生成图片','Whitespace is not an instruction')
  input('#instruction','morning lake')
  calls.holdAI = true
  click('#run')
  await until(() => calls.pending,'AI started')
  const start = $('#liveTimer').textContent
  check(state() === 'running' && $('#liveSubject').textContent.includes('gpt-4o-mini') &&
    $('#cancel').innerText === '停止' && $('#run').ariaBusy === 'true','Actor, stop and busy state')
  await until(() => start !== $('#liveTimer').textContent,'Live stopwatch')
  const now = performance.now.bind(performance)
  performance.now = () => now()+13000
  await until(() => !$('#liveHint').hidden,'Deep thought hint')
  click('#cancel')
  await idle()
  delete performance.now
  window.__shangHttpCallback(calls.pending,JSON.stringify({status:200,body:'ignored late reply'}))
  check(state() === 'stopped' && !$('#run').disabled && calls.cancel[0] === calls.pending &&
    !calls.generation.length && !$('#prompt').value,'Abort and late callback cannot change the draft')
  calls.holdAI = false
  for (const [error,hint] of [[{status:401},'API Key'],[{status:404},'模型不存在'],[{status:429},'频繁'],
    [{error:'SocketTimeoutException'},'超时'],[{error:'UnknownHostException'},'DNS 解析失败']]) {
    calls.failure = error
    click('[data-ai=write]')
    await idle()
    check(state() === 'error' && $('#livePhase').textContent.includes(hint) && $('#liveActions').offsetWidth,hint)
  }
  click('#checkApi')
  check($('#config').open && $('#modelName').value === 'gpt-4o-mini','Check active API')
  click('#config [data-close]')
  calls.failure = null
  window.answer = JSON.stringify({prompt:'sunrise',negative:'rain',characters:[]})
  click('#retryTask')
  await idle()
  check(state() === 'done' && $('#livePhase').textContent.includes('已还原 0 条') &&
    $('#liveTimer').textContent.includes('耗时') && !$('#aiResult').hidden &&
    $('#run span').textContent === '生成图片' && calls.generation.length === 0,'Fill only and completion')
  input('#instruction','evening lake')
  check($('#run span').textContent === 'AI 写词并生成','Edited instruction re-arms CTA')
  calls.imageFailure = {status:402,body:'{}'}
  click('#run')
  await idle()
  const writes = calls.ai.length
  check(state() === 'error' && $('#livePhase').textContent.includes('AI 已成功填入提示词，生图时遇到：Anlas 余额不足 (402)') &&
    $('#retryTask').textContent === '🔄 直接重试生图' && calls.generation.length === 1,'Generation error')
  calls.imageFailure = null
  click('#retryTask')
  await idle()
  check(calls.ai.length === writes && calls.generation.length === 2 && state() === 'done','Retry only the failed step')
  click('nav [data-page=params]')
  input('#seed','42')
  click('#randomSeed')
  check(!$('#seed').value,'Random seed')
  input('#seed','42')
  click('nav [data-page=studio]')
  calls.holdImage = true
  click('#again')
  await until(() => calls.generation.length === 3,'Reroll')
  check(!$('#seed').value && Number.isInteger(calls.generation.at(-1).parameters.seed) &&
    calls.ai.length === writes && $('#liveSubject').textContent === 'NovelAI · V5 Full','New random seed without AI')
  click('#cancel')
  await idle()
  const {listImages} = await import('./gallery-store.js')
  check(state() === 'stopped' && calls.cancel.length === 2 && (await listImages()).length === 1,'Stopped generation was not archived')
  click('nav [data-page=write]')
  click('#sendFilter')
  check(['tap','tick','success','error'].every(k => calls.haptics.includes(k)),'All four haptic grades')
}

async function exchangeFilters() {
  await idle()
  click('nav [data-page=write]')
  click('[data-for=ai]')
  click('#filterSettings')
  const picker = $('#filterFile')
  check(picker.type === 'file' && picker.accept.includes('application/json'),'Android JSON picker')
  async function choose(text) {
    let opened = false
    picker.addEventListener('click',e => { e.preventDefault(); opened = true },{once:true})
    click('#filterImport')
    check(opened,'Import opens the file picker')
    const files = new DataTransfer()
    files.items.add(new File([text],'example.json',{type:'application/json'}))
    picker.files = files.files
    $('#toast').textContent = ''
    picker.dispatchEvent(new Event('change',{bubbles:true}))
    await until(() => $('#toast').textContent,'Import result')
    await idle()
    check(!picker.value,'Allow selecting the same file again')
  }
  click('[data-scope=draft]')
  input('#rule-scenePositive','fixture_draft')
  click('#draftEnabled')
  const desktop = {
    enabled:true, minor_protection:true, filter_artist_references:false, strip_style_reference_characters:true,
    scene_positive:'示例甲01, 示例甲02', scene_negative:'fixture_b', character_positive:'fixture_c', character_negative:'fixture_d'
  }
  await choose(JSON.stringify(desktop))
  const saved = localStorage.sendFilter, rules = JSON.parse(saved)
  check($('#sheetEnabled').checked && $('#sendFilter').checked && $('#minorProtection').checked &&
    !$('#filterArtistReferences').checked && rules.enabled && rules.minorProtection,'Refresh switches')
  check($('[data-scope=global]').classList.contains('active') && $('#filterCount').textContent === '5' &&
    $('#toast').textContent.includes('5'),'Global scope, badge and import count')
  for (const key of ['scene_positive','scene_negative','character_positive','character_negative']) {
    const field = key.replace(/_(.)/,(_,c) => c.toUpperCase())
    check(rules[field] === desktop[key] && $('#rule-' + field).value === desktop[key],'Persist and display ' + field)
  }
  await choose('{')
  check(localStorage.sendFilter === saved && $('#rule-scenePositive').value === desktop.scene_positive &&
    $('#toast').textContent.includes('JSON'),'Invalid JSON reports an error without overwriting')
  input('#rule-common','fixture_common')
  click('[data-scope=draft]')
  check($('#rule-scenePositive').value === 'fixture_draft' && !$('#draftEnabled').checked,'Draft unchanged')
  click('#filterExport')
  await until(() => calls.exported,'Native JSON export')
  await idle()
  const payload = JSON.parse(calls.exported)
  check(payload.send_filter_v2.character_negative === desktop.character_negative + '\nfixture_common' &&
    payload.characterNegative === desktop.character_negative && payload.common === 'fixture_common' &&
    !/fixture_draft|offline/.test(calls.exported),'Desktop expands common rules; mobile retains separate fields')
  click('[data-scope=global]')
  input('#rule-common','')
  await choose(calls.exported)
  check($('#rule-common').value === 'fixture_common' && JSON.parse(localStorage.sendFilter).scenePositive === desktop.scene_positive,
    'Reimport mobile JSON without changing the region')
  check(!calls.ai.length && !calls.generation.length,'File exchange is offline')
  click('#filterSheet [data-close]')
}

async function fitFilterSheet() {
  const captions = new Set()
  for (const language of ['en','ja','zh-CN']) {
    click('#settings')
    click('#language [lang="' + language + '"]')
    click('#config [data-close]')
    click('#filterSettings')
    for (const id of ['#filterImport','#filterExport']) {
      const label = $(id).textContent.trim()
      check(label && !captions.has(label),'Localized ' + id + ' in ' + language)
      captions.add(label)
    }
    click('[data-scope=draft]')
    const sheet = $('#filterSheet')
    $('#sendPreview').open = true
    await new Promise(resolve => requestAnimationFrame(resolve))
    await Promise.allSettled(sheet.getAnimations().map(a => a.finished))
    check(sheet.scrollWidth <= sheet.clientWidth && sheet.clientWidth <= innerWidth,'Sheet overflow ' + language)
    for (const item of sheet.querySelectorAll('button, label, summary, pre')) {
      if (item.matches('button, label, summary')) {
        check(item.offsetWidth >= 40 && item.offsetHeight >= 40,'Small target: ' + item.outerHTML.slice(0,90))
      }
      check(item.scrollWidth <= item.clientWidth + 1,'Clipped ' + language + ': ' + item.outerHTML.slice(0,90))
    }
    click('#filterSheet [data-close]')
  }
}

function runPages(pages) {
  return withChrome(async ({send, evalJS, url, errors}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + mockBridge + ')()'})
    for (const [width,steps] of pages) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:780,mobile:true,deviceScaleFactor:1})
      await send('Page.navigate',{url:url + '?width=' + width})
      for (let i=0; i<250; i++) {
        await sleep(20)
        if (await evalJS('location.search === "?width=' + width + '" && document.body?.dataset.ready')) break
        assert.deepEqual(errors,[])
      }
      assert.equal(await evalJS('document.body.dataset.ready'),'true')
      for (const run of steps) await evalJS('(' + run + ')()')
      assert.deepEqual(errors,[])
    }
  })
}

test('Chrome: studio direct generation, local rename and one-shot AI writing', () =>
  runPages([[390,[studioFlow]]]))

test('Chrome: Free Release merges by ID, preserves filters and never switches the model or generates on undo', () =>
  runPages([[360,[freeReleaseFlow]]]))

test('Chrome: desktop filter import, invalid file isolation and Android JSON round trip', () =>
  runPages([[360,[exchangeFilters]]]))

test('Chrome: linked CTA, AI and generation cancellation, persistent errors and step-specific retry', () =>
  runPages([[360,[liveFlow]]]))

test('Chrome: filter preview, weighted fill and undo, archive isolation, refusal and automatic V5 generation', () =>
  runPages([[360,[compose,archive,fitFilterSheet]],[430,[resume,fitFilterSheet]]]))
