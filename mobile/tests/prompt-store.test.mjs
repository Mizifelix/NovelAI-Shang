import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

function mockLibrary() {
  window.ShangAndroid = {
    setSystemBars() {},
    haptic() {},
    exportJsonAsync(id,filename,data) {
      window.exported = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data),c => c.charCodeAt(0))))
      window.__shangActionCallback(id,JSON.stringify({ok:true}))
    }
  }
  const $ = s => document.querySelector(s)
  const click = s => $(s).click()
  const input = (s,value) => {
    $(s).value = value
    $(s).dispatchEvent(new Event('input',{bubbles:true}))
  }
  const check = (ok,why) => { if (!ok) throw new Error(why) }
  async function until(fn,why) {
    for (let n = 0; n < 200; n++) {
      if (fn()) return
      await new Promise(resolve => setTimeout(resolve,10))
    }
    throw new Error(why)
  }
  const library = () => {
    click('nav [data-page=palette]')
    click('[data-source=prompts]')
    check($('#prompts').offsetWidth && $('#artists').hidden && $('#references').hidden,'Independent prompts section')
  }
  const action = name => click('[data-prompt-action=' + name + ']')
  const save = async (button = '#promptSave') => {
    click(button)
    await until(() => !$('#promptEditor').open,'Commit prompt')
  }
  Object.assign(window,{$,click,input,check,until,library,action,save})
}

async function createAndUse() {
  library()
  check(!$('#promptWelcome').hidden && $('#promptExport').disabled,'Empty on a fresh install')
  click('#promptNew')
  input('#promptTitle','测试 · Alpine')
  input('#promptPositive','lake, 1.3::fog::')
  input('#promptNegative','rain')
  click('#promptRoleAdd')
  for (const [key,value] of Object.entries({name:'Walker',prompt:'red scarf',negative:'hat',x:0,y:.7})) {
    input('[data-role-field=' + key + ']',value)
  }
  click('#promptRoleAdd')
  click('#promptRoles>div:last-child button')
  check($('#promptEditor').scrollWidth <= $('#promptEditor').clientWidth,'Role editor fits')
  await save()
  action('favorite')
  await until(() => $('[data-prompt-action=favorite]').ariaPressed === 'true','Star saved')
  input('#promptSearch','HAT')
  check($('#promptGrid').childElementCount === 1,'Find character negative')
  input('#promptSearch','absent')
  check(!$('#promptNoMatch').hidden,'Empty search')
  input('#promptSearch','')
  action('edit')
  input('#promptTitle','Alpine')
  input('#promptPositive','valley, 1.3::fog::')
  input('[data-role-field=prompt]','blue scarf')
  await save()
  action('ai')
  check(document.body.dataset.page === 'write' && !$('#aiReference').hidden &&
    $('#detachArtist span').textContent === 'Alpine' && $('#styleSummary').textContent.includes('blue scarf'),
    'Attach full text reference without making an AI request')
  click('#detachArtist')
  click('#promptBadge')
  action('load')
  check(document.body.dataset.page === 'write' && $('#prompt').value === 'valley, 1.3::fog::' &&
    $('#undesired').value === 'rain' && $('#people [data-field=prompt] input').value === 'blue scarf' &&
    $('#positions button').title === '0.00, 0.70','Load prompt, negative, role and placement')
  input('#prompt','ridge, 1.3::fog::')
  click('#savePrompt')
  check(!$('#promptSaveAs').hidden && $('#promptTitle').value === 'Alpine','Save preselects loaded entry')
  await save()
  click('nav [data-page=studio]')
  click('#saveStudioPrompt')
  input('#promptTitle','Version B')
  click('#promptStar')
  await save('#promptSaveAs')
  library()
  check($('#promptGrid').childElementCount === 2,'Update plus Save as')
  click('#promptFavorites')
  check($('#promptGrid').childElementCount === 1 && $('.prompt-card strong').textContent === 'Alpine','Favorite filter')
  click('#promptFavorites')
  action('copy')
  await until(() => $('#promptGrid').childElementCount === 3,'Copy draft')
  window.confirm = () => false
  action('delete')
  check($('#promptGrid').childElementCount === 3,'Deletion requires confirmation')
  window.confirm = () => true
  action('delete')
  await until(() => $('#promptGrid').childElementCount === 2,'Confirmed deletion')
}

async function reloadAndExchange() {
  library()
  check((await indexedDB.databases()).some(db => db.name === 'NovelAI-Shang-Prompts'),'Separate prompts database')
  check($('#promptGrid').childElementCount === 2,'Survives reload')
  click('#promptExport')
  await until(() => window.exported,'Export via Android file callback')
  const saved = exported.find(item => item.title === 'Alpine')
  check(saved.favorite && saved.prompt === 'ridge, 1.3::fog::' && saved.negative === 'rain' &&
    saved.characters.length === 1 && saved.characters[0].name === 'Walker' && saved.characters[0].x === 0 &&
    saved.characters[0].y === .7 && saved.characters[0].prompt === 'blue scarf' && saved.characters[0].negative === 'hat',
    'Preserve prompt, role, positions and favorite across edits')
  check(Object.keys(saved).sort().join() === 'characters,favorite,negative,prompt,title','Prompt export excludes other settings')
  const upload = data => {
    const files = new DataTransfer()
    files.items.add(new File([JSON.stringify(data)],'library.json',{type:'application/json'}))
    $('#promptFile').files = files.files
    $('#promptFile').dispatchEvent(new Event('change'))
  }
  const {t} = await import('./i18n.js')
  upload([saved,{...saved,characters:[{prompt:'test',x:2,y:1}]}])
  await until(() => $('#toast').textContent === t('libraryInvalid'),'Reject invalid slot before any insert')
  check($('#promptGrid').childElementCount === 2,'No partial imports')
  upload(exported)
  await until(() => $('#promptGrid').childElementCount === 4,'Round trip without overwriting existing entries')
  action('load')
  window.confirm = () => true
  click('#newPrompt')
  check(!$('#prompt').value && !$('#undesired').value && !$('#people').children.length,'Clear draft')
  input('#prompt','summit')
  click('#savePrompt')
  check($('#promptSaveAs').hidden,'New draft does not overwrite a previously loaded record')
  input('#promptTitle','Summit')
  await save()
  library()
  check($('#promptGrid').childElementCount === 5 && !document.querySelector('select'),'New save is independent')
}

test('Prompt library: create, edit roles, attach, load, update, save as, duplicate, confirm, reload and exchange JSON', () =>
  withChrome(async ({send,evalJS,url,errors}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + mockLibrary + ')()'})
    for (const [width,height,run] of [[360,720,createAndUse],[844,390,reloadAndExchange]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
      const address = url + '?library=' + width
      await send('Page.navigate',{url:address})
      for (let i=0; i<200; i++) {
        if (await evalJS('location.href === "' + address + '" && document.body?.dataset.ready')) break
        assert.deepEqual(errors,[])
        await sleep(20)
      }
      assert.equal(await evalJS('document.body.dataset.ready'),'true')
      await evalJS('(' + run + ')()')
      assert.deepEqual(errors,[])
      assert.ok(await evalJS('document.documentElement.scrollWidth <= innerWidth && $("#prompts").scrollWidth <= $("#prompts").clientWidth'))
    }
  }))
