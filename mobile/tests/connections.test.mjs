import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

// chrome.mjs denies all external traffic. All requests below use synthetic keys.
function installMock() {
  const $ = selector => document.querySelector(selector)
  const click = selector => $(selector).click()
  function check(ok,description) {
    if (!ok) throw new Error(description + ' · ' + $('#toast').textContent)
  }
  const calls = []
  const gemini = 'AIza' + 'offline'.repeat(4)
  function paste(selector,text) {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain',text)
    const event = new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true})
    $(selector).dispatchEvent(event)
    check(event.defaultPrevented,'Split clipboard text before line breaks are lost')
  }
  window.ShangAndroid = {
    setSystemBars() {},
    cancelRequest() {},
    httpRequest(id,payload) {
      const {url,headers,body,method} = JSON.parse(payload)
      const data = body && JSON.parse(body)
      // Public top-up requests on opening settings aren't model connection probes.
      if (method === 'GET' && !body && !new Headers(headers).has('Authorization') &&
          /^https:\/\/nai\.shangworlds\.com\/v1\/(products|pricing)$/.test(url)) {
        const catalog = url.endsWith('/products') ? {items:[],channels:{}} : {rates:[]}
        queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({status:200,body:JSON.stringify(catalog)})))
        return
      }
      calls.push(url)
      let result, status = 200
      if (method === 'GET') {
        check(!body && url.endsWith('/models'),'Only read-only model lists')
        if (url === 'https://relay.one.test/v1/models') {
          check(headers.authorization === 'Bearer sk-proj-relay','URL wins over official key prefix')
          result = {data:['whisper-1','local-chat','text-embedding-3','gpt-4o-mini','tts-1'].map(id => ({id}))}
          Object.assign(result.data.find(row => row.id === 'local-chat'), {
            supported_reasoning_levels:['minimal','high'], service_tiers:['flex']
          })
        } else if (url === 'https://login.test/v1/models') {
          queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({status,body:'<html>login</html>'})))
          return
        } else {
          check(url === 'https://api.deepseek.com/v1/models' || url === 'https://unlisted.test/v1/models',
            'Unexpected model list')
          status = 404
          result = {}
        }
      } else if (url === 'https://relay.one.test/v1/chat/completions') {
        check(method === 'POST' && data.model === 'gpt-4o-mini' && data.messages[1].content === 'Ping' &&
          headers.authorization === 'Bearer sk-proj-relay','Probe best chat model exactly once')
        result = {choices:[{message:{content:'OK'}}]}
      } else if (url === 'https://relay.two.test/v1/messages') {
        check(method === 'POST' && data.model === 'relay-chat' && data.messages[0].content[0].text === 'Ping' &&
          headers['x-api-key'] === 'relay-two','Automatic Claude path and isolated key')
        result = {content:[{type:'text',text:'OK'}]}
      } else if (url === 'https://api.deepseek.com/v1/chat/completions') {
        check(method === 'POST','Only mocked text requests are allowed')
        check(headers.authorization === 'Bearer deep-demo','Isolate the DeepSeek key')
        const ping = data.messages[1].content === 'Ping'
        check(data.model === 'deepseek-chat','Default DeepSeek model')
        result = {choices:[{message:{content:ping ? 'OK' : '<think>skip</think>Prompt: woodland, rain'}}]}
      } else {
        check(url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
          'Unexpected provider')
        check(method === 'POST' && ['gemini-demo',gemini].includes(headers['x-goog-api-key']) && data.contents[0].parts[0].text === 'Ping',
          'Isolate the Gemini probe')
        result = {candidates:[{content:{parts:[{text:'OK'}]}}]}
      }
      queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({status,body:JSON.stringify(result)})))
    }
  }
  async function idle() {
    while (!$('#cancel').hidden) await new Promise(resolve => setTimeout(resolve,10))
  }
  async function connect(id,key) {
    click('[data-provider=' + id + ']')
    check($('#rememberAI').checked && !$('#key').value,'Remember new accounts without copying another key')
    $('#key').value = key
    click('#providerForm .primary')
    await idle()
    check(!$('#config').open,'Connection activated')
  }
  function active(id,model) {
    const current = JSON.parse(localStorage.provider)
    const rail = $('#providerRail')
    check(!rail.hidden && $('#connectGuide').hidden && !$('#addAPI').hidden,'Configured platform controls')
    check(rail.firstChild.dataset.value === id && rail.firstChild.ariaPressed === 'true','MRU pill first')
    check(current.id === id && current.model === model && $('#aiModel').textContent === model,'Persist model ' + model)
    return current
  }
  Object.assign(window,{$,click,check,connect,active,idle,calls,paste,gemini})
}

function connections(scenario) {
  return withChrome(async ({send,evalJS,errors,url}) => {
    const run = fn => evalJS('(' + fn + ')()')
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + installMock + ')()'})
    async function load(name,width) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:780,mobile:true,deviceScaleFactor:1})
      const href = url + '?case=' + name
      await send('Page.navigate',{url:href})
      for (let i = 0; i < 150; i++) {
        await sleep(20)
        assert.deepEqual(errors,[])
        if (await evalJS('location.href === ' + JSON.stringify(href) + ' && document.body?.dataset.ready')) {
          await run(() => click('nav [data-page=write]'))
          return
        }
      }
      assert.fail('Mobile UI did not start: ' + name)
    }
    await scenario(load,run)
    assert.deepEqual(errors,[])
  })
}

test('Chrome: API guides, DeepSeek default, model memory, instant switching, deletion fallback', () =>
  connections(async (load,run) => {
    await load('first',360)
    await run(async () => {
      check($('#apiShortcut').textContent.includes('API') && $('#settings').offsetWidth,'Header API and settings')
      click('#apiShortcut')
      check($('#config').open && $('#modelsTab').offsetWidth && $('#providerForm').offsetWidth &&
        !$('#channels').offsetWidth && !$('#relayAuth').offsetWidth && !$('#relayPricingShortcut').offsetWidth,
        'API shortcut opens only the model page')
      check($('#providerForm').getBoundingClientRect().top >= $('#config h2').getBoundingClientRect().bottom,
        'API form below the heading')
      const visible = () => [...document.querySelectorAll('[data-provider]')].filter(b => b.offsetWidth)
      check(visible().map(b => b.dataset.provider).join() === 'deepseek,gemini,openai,claude,siliconflow,auto' &&
        !$('#allProviders').open && $('#connectedProviders').hidden,'Only six common presets')
      check($('#endpoint').offsetWidth && $('#key').offsetWidth && !$('#apiAdvanced').open &&
        !$('#protocol').offsetWidth && !$('#headers').offsetWidth,'Advanced details initially hidden')
      click('#allProviders summary')
      click('#apiAdvanced summary')
      check(visible().length === 21 && document.querySelectorAll('#protocol button').length === 6 &&
        $('#protocol').offsetWidth && $('#headers').offsetWidth,'All providers and protocols on demand')
      click('#config [data-close]')
      click('nav [data-page=studio]')
      click('#connectNovel')
      check(document.activeElement === $('#token') && $('#credentials').textContent.includes('Get Persistent API Token'),
        'Canvas shortcut focuses the token field')
      click('#config [data-close]')
      click('nav [data-page=write]')
      click('#aiQuickFold')
      check($('#connectGuide').offsetWidth && $('#providerRail').hidden,'Empty AI guide')
      click('#connectGuide')
      check($('#config').open && $('#providerForm').offsetWidth && !$('#channels').offsetWidth && !$('#preset').value && !$('#allProviders').open && !$('#apiAdvanced').open,
        'Start with no implicit destination')
      await connect('deepseek','deep-demo')
      click('#aiQuickFold')
      active('deepseek','deepseek-chat')
      check(calls.length === 1,'One connection probe only')
    })
    await load('single',430)
    await run(async () => {
      active('deepseek','deepseek-chat')
      $('#instruction').value = 'woods'
      click('[data-ai=write]')
      await idle()
      check($('#prompt').value === 'woodland, rain','Write immediately after reload')
      check($('#positive .chips').textContent.includes('woodland'),'Chips refreshed even in text mode')
      click('[data-for=ai]')
      click('#chooseAI')
      check($('#modelList').firstElementChild.dataset.group === 'connected' &&
        $('[data-group=connected] [data-refresh=deepseek]') && !$('#modelList details').open,'Connected first')
      click('[data-group=deepseek] [data-model=deepseek-reasoner]')
      click('#chooseAI')
      click('#modelOptions [data-thinking=off]')
      click('#modelSwitcher [data-close]')
      click('#addAPI')
      check($('#connectedProviders [data-value=deepseek]') && !$('#preset').value,'Add without reusing previous keys')
      await connect('gemini','gemini-demo')
      active('gemini','gemini-2.5-flash')
      click('#chooseAI')
      click('#modelOptions [data-thinking=on]')
      click('#modelOptions [data-effort=high]')
      click('#modelSwitcher [data-close]')
      click('#aiQuickFold')
      click('#providerRail [data-value=deepseek]')
      check(active('deepseek','deepseek-reasoner').thinking === 'off','Restore DeepSeek model and thinking')
      click('#providerRail [data-value=gemini]')
      check(active('gemini','gemini-2.5-flash').effort === 'high','Restore Gemini effort')
      check(calls.length === 2,'Switching is local')
    })
    await load('multiple',360)
    await run(() => {
      check(active('gemini','gemini-2.5-flash').effort === 'high','Persist quick switch and settings')
      click('#apiShortcut')
      check($('#key').value === 'gemini-demo','Edit active platform')
      click('#forgetAI')
      check($('#preset').value === 'deepseek' && $('#key').value === 'deep-demo','Fallback settings')
      click('#config [data-close]')
      active('deepseek','deepseek-reasoner')
      check(!localStorage.providers.includes('gemini-demo') && !calls.length,'Remove the forgotten key locally')
    })
    await load('fallback',430)
    await run(() => {
      check(active('deepseek','deepseek-reasoner').thinking === 'off','Reload fallback account')
      click('#settings')
      check(!$('#config').scrollTop && $('#channels').offsetWidth && !$('#providerForm').offsetWidth,
        'Settings defaults to account after direct model access')
      click('#modelsTab')
      click('#forgetAI')
      click('#config [data-close]')
      check(!localStorage.provider && !$('#connectGuide').hidden && $('#providerRail').hidden,'Return to guide')
    })
  }))

test('Chrome: paste setup, automatic chat model discovery, multi-relay isolation and missing lists', () =>
  connections(async (load,run) => {
    await load('paste',360)
    await run(async () => {
      click('#apiShortcut')
      paste('#key','Bearer "pst-offline"')
      check($('#token').value === 'pst-offline' && !$('#key').value && !$('#endpoint').value &&
        $('#toast').textContent.includes('NovelAI') && !localStorage.nai && !calls.length,
        'Route a misplaced NovelAI token locally without saving or probing')
      paste('#endpoint','relay.one.test///')
      paste('#key','Bearer sk-proj-relay')
      check($('#endpoint').value === 'https://relay.one.test' && $('#key').value === 'sk-proj-relay' &&
        $('#preset').value === 'auto' && $('#protocol').value === 'auto' && !$('#modelName').value &&
        $('#apiDetection').textContent.includes('自定义服务') && !calls.length,'URL first, no preset or model required')
      click('#providerForm .primary')
      await idle()
      check(calls.join() === 'https://relay.one.test/v1/models,https://relay.one.test/v1/chat/completions',
        'Discover before the single connection probe')
      active('auto:relay.one.test','gpt-4o-mini')
      click('#apiShortcut')
      click('#fetchModels')
      await idle()
      const suggestions = $('#modelSuggestions')
      check(suggestions.children.length === 2 && suggestions.firstChild.textContent === 'gpt-4o-mini' &&
        suggestions.lastChild.textContent === 'local-chat','Non-chat models filtered, chat models ranked')
      suggestions.lastChild.click()
      check($('#modelName').value === 'local-chat' && calls.length === 3,'Suggestion only edits the model')
      $('#headers').value = '{"x-extra":"do-not-copy"}'
      paste('#endpoint','unlisted.test')
      check(!$('#key').value && !$('#headers').value && !$('#modelName').value && suggestions.hidden,
        'A different host inherits neither secrets nor model suggestions')
      paste('#key','relay-demo')
      click('#providerForm .primary')
      await idle()
      check($('#config').open && $('#toast').textContent.includes('模型') && calls.length === 4,
        'Unknown relay without a catalog asks for a model without probing')
      click('#config [data-close]')
      click('#addAPI')
      paste('#key',gemini)
      check($('#preset').value === 'gemini' && $('#protocol').value === 'gemini' &&
        $('#endpoint').value === 'https://generativelanguage.googleapis.com/v1beta' &&
        $('#modelName').value === 'gemini-2.5-flash','Gemini key alone is sufficient')
      click('#providerForm .primary')
      await idle()
      active('gemini','gemini-2.5-flash')
      click('#addAPI')
      paste('#key','OPENAI_BASE_URL=deepseek.com\nOPENAI_API_KEY=deep-demo')
      check($('#preset').value === 'deepseek' && $('#endpoint').value === 'https://api.deepseek.com/v1' &&
        $('#key').value === 'deep-demo' && !$('#modelName').value && $('#apiDetection').textContent.includes('DeepSeek'),
        'Multiline env values fill both fields')
      click('#providerForm .primary')
      await idle()
      check(calls.slice(-2).join() === 'https://api.deepseek.com/v1/models,https://api.deepseek.com/v1/chat/completions',
        'An official preset can supply a model after a missing catalog')
      active('deepseek','deepseek-chat')
      click('#addAPI')
      paste('#endpoint','curl https://relay.two.test/v1/messages -H "Authorization: Bearer relay-two" -d \'{"model":"relay-chat"}\'')
      check($('#key').value === 'relay-two' && $('#modelName').value === 'relay-chat' &&
        $('#protocol').value === 'auto','A full command in the URL field keeps its explicit model and path')
      click('#providerForm .primary')
      await idle()
      active('auto:relay.two.test','relay-chat')
      check(calls.length === 8 && Object.keys(JSON.parse(localStorage.providers)).length === 4,
        'Two independent relays and two official providers')
    })
    await load('relays',390)
    await run(() => {
      active('auto:relay.two.test','relay-chat')
      click('#apiShortcut')
      check($('#connectedProviders').children.length === 4 && !$('#connectedProviders').hidden,'Four editing shortcuts')
      paste('#endpoint','pst-from-url')
      check($('#token').value === 'pst-from-url' && $('#key').value === 'relay-two' &&
        $('#endpoint').value === 'https://relay.two.test/v1/messages','Misplaced token leaves a saved AI account intact')
      click('#connectedProviders [data-value="auto:relay.one.test"]')
      check($('#key').value === 'sk-proj-relay' && $('#endpoint').value === 'https://relay.one.test',
        'Edit a saved relay without overwriting others')
      click('#config [data-close]')
      click('#chooseAI')
      check($('[data-refresh="auto:relay.two.test"]'),'Custom slots appear in the model drawer')
      click('#modelSwitcher [data-close]')
      click('#aiQuickFold')
      click('#providerRail [data-value="auto:relay.one.test"]')
      active('auto:relay.one.test','gpt-4o-mini')
      click('#apiShortcut')
      click('#forgetAI')
      active('auto:relay.two.test','relay-chat')
      check(!calls.length && !localStorage.providers.includes('sk-proj-relay'),'Switch and remove offline')
    })
  }))

test('Chrome: five imported providers including relay:host survive boot and drawer navigation unchanged', () =>
  connections(async (load,run) => {
    await load('legacy-setup',360)
    await run(async () => {
      const {PRESETS} = await import('./ai-client.js')
      const configs = PRESETS.filter(p => ['deepseek','grok','claude','openai'].includes(p.id))
      const relay = {id:'relay:relay.one.test',model:'demo-model',protocol:'auto',baseUrl:'https://relay.one.test/v1'}
      configs.splice(3,0,relay)
      localStorage.providers = JSON.stringify(Object.fromEntries(configs.map(p => [p.id,p])))
      localStorage.provider = JSON.stringify(configs[0])
      sessionStorage.before = localStorage.providers
    })
    await load('legacy-boot',360)
    await run(async () => {
      click('#aiQuickFold')
      await Promise.all($('#aiOptionsPanel').getAnimations().map(a => a.finished))
      check($('#providerRail').offsetWidth && $('#providerRail').childElementCount === 5 && $('#providerRail').innerText.includes('relay.one.test'),
        'All connected platforms appear')
      click('#chooseAI')
      check($('[data-refresh="relay:relay.one.test"]'),'Imported relay has model chooser')
      click('#modelSwitcher [data-close]')
      click('#settings')
      click('#modelsTab')
      click('#connectedProviders [data-value="relay:relay.one.test"]')
      check($('#preset').value === 'auto' && $('#modelName').value === 'demo-model','Edit existing relay without migration')
      check(sessionStorage.before === localStorage.providers && !calls.length,'No provider rewrite or network probe')
    })
  }))

test('Chrome: active platform opens its model group; refresh, manual IDs and reasoning stay isolated', () =>
  connections(async (load,run) => {
    await load('connect-models',360)
    await run(async () => {
      click('#apiShortcut')
      await connect('gemini','gemini-demo')
      click('#addAPI')
      paste('#endpoint','relay.one.test')
      paste('#key','Bearer sk-proj-relay')
      click('#providerForm .primary')
      await idle()
      active('auto:relay.one.test','gpt-4o-mini')
    })
    await load('refresh-relay',360)
    await run(async () => {
      const id = 'auto:relay.one.test'
      click('#aiQuickFold')
      click('#providerRail [aria-pressed=true]')
      const current = $('#modelList [data-current=true]')
      const list = $('#modelList').getBoundingClientRect()
      const heading = current.querySelector('.model-heading').getBoundingClientRect()
      check($('#modelSwitcher').open && current.dataset.group === id &&
        heading.top >= list.top - 1 && heading.bottom <= list.bottom,'Active provider group in view')
      check(document.querySelectorAll('.model-heading [data-refresh]').length === 2 &&
        current.querySelector('[data-refresh]').textContent === '刷新模型','A refresh action per connected header')
      check(current.querySelector('input').placeholder === '手动输入模型 ID' &&
        current.querySelector('[data-use-model]').disabled,'Empty manual model disabled')
      current.querySelector('[data-refresh]').click()
      await idle()
      check(calls.join() === 'https://relay.one.test/v1/models' &&
        $('[data-current=true] [data-model=local-chat]'),'Fresh relay models from one GET only')
      click('[data-current=true] [data-model=local-chat]')
      active(id,'local-chat')
      check($('#aiInlineOptions [data-effort=minimal]') && !$('#aiInlineOptions [data-effort=medium]') &&
        $('#aiInlineOptions [data-speed=flex]'),'Dynamic model capabilities from relay')
      click('#aiInlineOptions [data-effort=minimal]')
      click('#aiInlineOptions [data-speed=flex]')
      click('#chooseAI')
      check($('#modelList [data-current=true]').dataset.group === id,'Choose model opens active group')
      const query = $('#modelSearch')
      query.value = '  Custom/vendor:Latest  '
      query.dispatchEvent(new Event('input'))
      check(!$('#modelList [data-model]') && $('[data-current=true] input').value === 'Custom/vendor:Latest',
        'Use unmatched search verbatim, without lowercasing or spaces')
      click('[data-current=true] [data-use-model]')
      check(active(id,'Custom/vendor:Latest').speed === 'default' && $('#inlineSpeedRow').hidden &&
        $('#aiInlineOptions [data-thinking=on]') && $('#aiInlineOptions [data-effort=medium]') &&
        !$('#aiInlineOptions [data-effort=minimal]'),'Custom IDs have full generic controls, not relay metadata')
      click('#providerRail [data-value=gemini]')
      check(!$('#modelSwitcher').open,'Inactive platform switches immediately')
      click('#providerRail [data-value=gemini]')
      check($('#modelSwitcher').open && $('[data-current=true]').dataset.group === 'gemini','Re-tap opens Gemini')
      click('#modelOptions [data-thinking=on]')
      click('#modelOptions [data-effort=high]')
      check(active('gemini','gemini-2.5-flash').effort === 'high','Effort saved immediately')
      click('#modelSwitcher [data-close]')
      for (const selector of ['#providerRail [aria-pressed=true]','#aiSelection']) {
        const title = $(selector).textContent
        check(title.includes('Gemini') && title.includes('gemini-2.5-flash') &&
          title.includes('思考开') && title.includes('高强度'),'Active model and effort visible: ' + selector)
      }
      check(calls.length === 1,'No chat or connection probe during refresh, selection and configuration')
    })
    await load('manual-model',360)
    await run(() => {
      check(active('gemini','gemini-2.5-flash').effort === 'high','Effort persists')
      click('#chooseAI')
      click('[data-filter="auto:relay.one.test"]')
      const box = $('#modelList [data-manual]')
      check($('[data-model="Custom/vendor:Latest"]') && box.dataset.manual === 'auto:relay.one.test',
        'Persist custom selection per provider')
      box.value = '  My.Vendor/Chat-2  '
      box.dispatchEvent(new Event('input'))
      click('#modelList [data-use-model]')
      check(active('auto:relay.one.test','My.Vendor/Chat-2').key === 'sk-proj-relay' &&
        !$('#modelSwitcher').open && !calls.length,'Manual ID without sending the new ID or credentials')
      click('#chooseAI')
      click('[data-group=recent] [data-model=local-chat]')
      check(active('auto:relay.one.test','local-chat').speed === 'flex' &&
        $('#aiInlineOptions [data-effort=minimal]').ariaPressed === 'true' &&
        !localStorage.modelCapabilities.includes('sk-proj-relay') && !calls.length,
      'Declared capabilities and selected tiers survive reload without storing credentials in metadata')
    })
  }))

test('Chrome: inline model options and the drawer stay in sync at 360px without a probe', () =>
  connections(async (load,run) => {
    await load('inline-setup',360)
    await run(async () => {
      const {PRESETS} = await import('./ai-client.js')
      const grok = {...PRESETS.find(p => p.id === 'grok'),model:'grok-4.6'}
      const claude = {...PRESETS.find(p => p.id === 'claude'),model:'claude-sonnet-4-5'}
      localStorage.providers = JSON.stringify({grok,claude})
      localStorage.provider = JSON.stringify(grok)
    })
    await load('inline',360)
    await run(() => {
      const fold = $('#aiQuickFold')
      check(fold.ariaExpanded === 'false' && fold.offsetHeight >= 40 && fold.offsetHeight <= 48 &&
        $('#aiOptionsPanel').inert && !$('#aiOptionsPanel').offsetHeight && !$('#aiAttachImage').checked &&
        $('#chooseAI').offsetWidth && $('#addAPI').offsetWidth && $('#aiSelection').innerText.includes('grok-4.6'),
        'Collapsed model summary, text-only default and accessible actions')
      click('#aiQuickFold')
      check(fold.ariaExpanded === 'true' && $('#providerRail').offsetWidth && $('#aiAttachImage').offsetWidth,
        'Quick controls expand inline')
      const feedback = []
      window.ShangAndroid.haptic = kind => feedback.push(kind)
      check($('#aiInlineOptions').offsetHeight && $('#inlineSpeedRow').offsetHeight,'Grok inline controls')
      click('#aiInlineOptions [data-thinking=on]')
      click('#aiInlineOptions [data-effort=xhigh]')
      click('#aiInlineOptions [data-speed=priority]')
      check(feedback.join() === 'tick,tick,tick' && $('#aiSelection').textContent.includes('极高强度') &&
        $('#aiSelection').textContent.includes('优先'),'Tactile changes and header tags')
      click('#chooseAI')
      for (const field of ['thinking=on','effort=xhigh','speed=priority']) {
        check($('#modelOptions [data-' + field + ']').ariaPressed === 'true','Inline to drawer: ' + field)
      }
      click('#modelOptions [data-thinking=off]')
      check($('#effortRow').hidden && $('#inlineEffortRow').hidden &&
        active('grok','grok-4.6').effort === 'default','Thinking off clears the conflicting effort')
      click('#modelOptions [data-thinking=on]')
      click('#modelOptions [data-effort=high]')
      click('#modelSwitcher [data-close]')
      check($('#aiInlineOptions [data-effort=high]').ariaPressed === 'true','Drawer to inline')
      click('#providerRail [data-value=claude]')
      click('#aiInlineOptions [data-thinking=adaptive]')
      click('#aiInlineOptions [data-effort=max]')
      check(active('claude','claude-sonnet-4-5').thinking === 'adaptive' && $('#inlineSpeedRow').hidden &&
        document.documentElement.scrollWidth <= 360 && !calls.length,'Claude options fit without page overflow')
    })
    await load('inline-restore',360)
    await run(() => {
      check($('#aiQuickFold').ariaExpanded === 'true' && $('#aiInlineOptions').offsetHeight &&
        $('#aiInlineOptions [data-effort=max]').ariaPressed === 'true','Expanded controls and Claude max restored')
      click('#providerRail [data-value=grok]')
      check(active('grok','grok-4.6').speed === 'priority' &&
        $('#aiInlineOptions [data-effort=high]').ariaPressed === 'true' && !calls.length,
      'Independent speed and effort survive reload without a network call')
      function manual(model) {
        click('#chooseAI')
        const box = $('[data-current=true] [data-manual]')
        box.value = model
        box.dispatchEvent(new Event('input'))
        click('[data-current=true] [data-use-model]')
      }
      manual('grok-4.3')
      check(active('grok','grok-4.3').speed === 'default' &&
        !$('#aiInlineOptions [data-effort=xhigh]'),'Separate settings for another model on the same platform')
      click('#aiInlineOptions [data-thinking=on]')
      click('#aiInlineOptions [data-effort=none]')
      check(active('grok','grok-4.3').thinking === 'default' &&
        $('#aiInlineOptions [data-effort=none]').ariaPressed === 'true','No enabled + none conflict')
      manual('grok-4.6')
      check(active('grok','grok-4.6').speed === 'priority' &&
        $('#aiInlineOptions [data-effort=high]').ariaPressed === 'true' && !calls.length,
      'Restore independent tiers even when typing a model ID again')
      click('#aiQuickFold')
    })
    await load('inline-closed',360)
    await run(() => {
      check($('#aiQuickFold').ariaExpanded === 'false' && $('#aiOptionsPanel').inert && !$('#aiOptionsPanel').offsetHeight &&
        $('#aiSelection').innerText.includes('grok-4.6') && !calls.length,'Collapsed controls survive reload')
    })
  }))

test('Chrome: optional protocol overrides survive URL cleanup; invalid catalogs do not cause probes', () =>
  connections(async (load,run) => {
    await load('advanced',390)
    await run(async () => {
      click('#apiShortcut')
      click('#allProviders summary')
      click('[data-provider=responses]')
      paste('#endpoint','api.openai.com/v1///')
      check($('#protocol').value === 'responses' && $('#preset').value === 'responses','Keep explicit Responses')
      click('[data-provider=compatible]')
      paste('#endpoint','https://relay.test')
      check($('#protocol').value === 'openai','Keep explicit OpenAI compatibility')
      click('[data-provider=auto]')
      click('#apiAdvanced summary')
      click('#protocol [data-value=claude]')
      paste('#endpoint','https://relay.test')
      check($('#protocol').value === 'claude','Keep a manual protocol for a custom endpoint')
      paste('#endpoint','https://login.test')
      paste('#key','local-demo')
      click('#providerForm .primary')
      await idle()
      check(calls.length === 1 && !localStorage.provider && $('#config').open &&
        $('#toast').textContent.includes('模型') && !$('#toast').textContent.includes('html'),
        'HTML login gate gives a friendly hint, no HTML disclosure or billable test')
    })
  }))
