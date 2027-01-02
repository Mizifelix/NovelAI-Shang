import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {withChrome}=await import(pathToFileURL(resolve('mobile/tests/chrome.mjs')))
const mock=readFileSync(resolve('mobile/tests/relay-ui.test.mjs'),'utf8')
const setup=mock.slice(mock.indexOf('async function installRelay'),mock.indexOf('async function layout'))
 .replace("check(data.username === 'studio' && data.password", "check(data.username === email && data.platform === 'android' && data.device_id && data.password")
 .replace("case 'POST /v1/jobs/quote':", "case 'POST /v1/account/portal-ticket': check(body==='{}','body');return state.fail ? send({error:'NOT_FOUND'},404) : send({ticket:'a'.repeat(43)}); case 'POST /v1/jobs/quote':")
for (const width of [360,390,430]) {
 await withChrome(async({url,send,evalJS:js,errors})=>{
  await send('Emulation.setDeviceMetricsOverride',{width,height:820,mobile:true,deviceScaleFactor:1})
  await send('Page.navigate',{url})
  for(let i=0;i<200&&!await js('document.body?.dataset.ready');i++)await sleep(20)
  assert.equal(await js('document.body.dataset.ready'),'true')
  await js('('+setup+')({defaultSite:true})')
  async function scenario() {
    const login=$('#relaySignIn'), message=$('#relayAuthMessage'), link=$('#relayPricingShortcut')
    check($('#relayUser').placeholder === t('authUserHint'),'email label')
    login.click()
    check(message.offsetWidth && message.dataset.error==='true','missing fields')
    input('#relayUser',email)
    input('#relayPassword','incorrect')
    login.click()
    await wait(()=>message.textContent.includes(t('relayLoginFailed'))&&!login.disabled,'error feedback')
    check(message.offsetWidth && $('#relayAuth').offsetWidth && $('#relayUser').value===email,'retained error')
    const original=ShangAndroid.httpRequest, timer=window.setTimeout
    window.setTimeout=(f,ms,...args)=>timer(f,ms===25000?120:ms,...args)
    ShangAndroid.httpRequest=(id,raw)=>{if(!JSON.parse(raw).url.endsWith('/v1/auth/login'))original(id,raw)}
    input('#relayPassword',password)
    login.click()
    check(login.disabled && login.getAttribute('aria-busy')==='true','login busy')
    await wait(()=>message.textContent===t('authWait')&&!login.disabled,'timeout feedback')
    window.setTimeout=timer
    ShangAndroid.httpRequest=original
    login.click()
    await wait(()=>$('#relayCredits').textContent==='720','balance')
    let count=0
    ShangAndroid.openAccountPortal=function(id,ticket) {
      check(arguments.length===2 && ticket==='a'.repeat(43),'bridge accepts only one-time proof')
      count++
      timer(()=>window.__shangActionCallback(id,JSON.stringify({ok:true})),30)
    }
    link.click()
    link.click()
    await wait(()=>!link.disabled && count===1,'authenticated portal')
    check(!state.opened && state.calls.filter(s=>s.includes('portal-ticket')).length===1,'no duplicate login')
    state.fail=true;state.confirm=false
    link.click()
    await wait(()=>!link.disabled && state.dialogs.at(-1)===t('portalFail'),'legacy warning')
    check(count===1 && !state.opened,'no auto redirect on failure')
    state.confirm=true
    link.click()
    await wait(()=>!link.disabled && state.opened,'manual redirect')
    check(state.opened==='https://nai.shangworlds.com/pricing#quota-center','no proof on URL')
    check(!state.calls.some(s=>/\/(payments|products|orders|pricing|cdk)/.test(s)),'no order')
    return {singleOpen:count,credits:$('#relayCredits').textContent,inlineError:true,timeout:true,legacyManual:true}
  }
  console.log(width,await js('('+scenario+')()'))
  assert.deepEqual(errors,[])
 })
}
