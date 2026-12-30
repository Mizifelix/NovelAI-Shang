import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { generateKeyPairSync, sign } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

// The native bridge is the only network boundary. No actual mail, payments,
// credentials, clipboard access or external browser launches are needed.
async function installRelay({ota,quickTopup} = {}) {
  const {t} = await import('./i18n.js')
  const {DEFAULT_RELAY,getRelayConfig} = await import('./relay-client.js')
  const $ = selector => document.querySelector(selector)
  const click = selector => $(selector).click()
  const input = (selector,value) => {
    const field = $(selector)
    field.value = value
    for (const type of ['input','change']) field.dispatchEvent(new Event(type,{bubbles:true}))
  }
  const check = (ok,why) => { if (!ok) throw new Error(why) }
  const wait = async (predicate,label) => {
    for (let i=0;i<200;i++) {
      if ($('#cancel').hidden && predicate()) return
      await new Promise(resolve => setTimeout(resolve,10))
    }
    throw new Error(label + ' · ' + $('#relayReport').textContent + ' · ' + $('#toast').textContent)
  }
  const state = {calls:[],orders:[],keys:[],credits:720,refreshes:0,otp:0,login:0,confirm:true,paymentReceived:false}
  const official = crypto.randomUUID(), proxy = crypto.randomUUID()
  const password = crypto.randomUUID(), downstream = ['sk','shang',crypto.randomUUID()].join('-')
  const email = ['example','mail.invalid'].join('@')
  const manual = {manual_pay_title:'QR',manual_pay_note:'Receipt',manual_pay_qr_url:'https://pay.invalid/qr'}
  state.channels = {...manual,manual_pay_enabled:true,epay_enabled:true,cdk_enabled:true}
  const product = {sku:'studio',name:'Studio',price_fen:1000,credits:9200,bonus_credits:800,max_per_user:1,currency:'CNY'}
  state.products = [product,{...product,sku:'other',name:'LongPackageNameForNarrowScreens',price_fen:129,
    credits:1200,bonus_credits:300,max_per_user:0,afdian_ready:false}]
  if (quickTopup) {
    state.channels.afdian_enabled = true
    state.products.push({...product,sku:'trial',name:'Trial',price_fen:100,credits:900,bonus_credits:100})
  }
  state.rates = [{name:'V5 Medium',credits:11},{name:'V5 Full / Curated',credits:47},{name:'V4.5 Full / Curated',credits:17}]
  let access, refresh
  function tokens() {
    access = crypto.randomUUID()
    refresh = crypto.randomUUID()
    return {user_id:42,access_token:access,refresh_token:refresh,expires_in:3600}
  }
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const png = canvas.toDataURL().split(',')[1]
  state.jobs = []
  state.dialogs = []
  window.confirm = text => { state.dialogs.push(text); return state.confirm }
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text => {state.copied = text}}})
  window.ShangAndroid = {
    haptic() {}, setSystemBars() {}, cancelRequest() {}, getAppInfo:() => JSON.stringify({version:'2.0.162'}),
    openPaymentUrl(url) {
      check(arguments.length === 1 && ![access,refresh,official,proxy].some(token => url.includes(token)),'URL only, no credentials')
      state.opened = url
      return true
    },
    httpRequest(id,json) {
      const {url,method,body,headers,responseType} = JSON.parse(json)
      const {origin,pathname,search} = new URL(url)
      const route = method + ' ' + pathname + search
      state.calls.push(route)
      const data = body && JSON.parse(body)
      const send = (result,status = 200) => {
        const text = typeof result === 'string' ? result : JSON.stringify(result)
        queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({status,body:text})))
      }
      const auth = headers.Authorization
      if (origin === 'https://proxy.invalid' && route === 'POST /v1/chat/completions') {
        check(headers.authorization === 'Bearer ' + state.ownKey && data.model === 'own-model','Own API credentials')
        return send({choices:[{message:{content:'Prompt: autumn forest'}}]})
      }
      if (route === 'GET /nai/user/subscription') {
        check(origin === 'https://proxy.invalid' && auth === 'Bearer ' + proxy,'Dedicated key at compatible prefix')
        return send({tier:3,active:true,shang_relay:{available:93}})
      }
      if (route === 'GET /user/subscription' || route === 'GET /user/data') {
        if (origin === 'https://image.novelai.net') {
          check(auth === 'Bearer ' + official,'Official token isolation')
          return send({active:true,tier:3,trainingStepsLeft:{fixedTrainingStepsLeft:100,purchasedTrainingSteps:23}})
        }
        check(origin === 'https://proxy.invalid' && auth === 'Bearer ' + proxy,'Third-party token isolation')
        return send({error:'NOT_FOUND'},404)
      }
      const station = getRelayConfig().relayUrl
      if (url === station+'/v1/products' || url === station+'/v1/pricing') {
        check(method === 'GET' && !body && !Object.keys(headers).some(k => k.toLowerCase() === 'authorization'),
          'Anonymous catalog and rates only')
        return send(url.endsWith('/products') ? {items:state.products,seats:state.seats,channels:state.channels} : {rates:state.rates})
      }
      check(origin === (quickTopup ? DEFAULT_RELAY : 'https://relay.invalid'),'Only the selected station')
      if (pathname.endsWith('/result')) {
        check(headers['X-Claim-Token'] === 'claim' && responseType === 'base64' && !auth,'Claim only')
        return send(png)
      }
      if (/^\/v1\/(auth|artists|ota)\//.test(pathname)) check(!auth,'Unexpected Authorization')
      else check(auth === 'Bearer ' + access,'Session isolation: ' + route)
      if (pathname.endsWith('/check')) {
        const order = state.orders.find(o => pathname === '/v1/payments/orders/' + o.order_id + '/check')
        check(method === 'POST' && order.channel === 'afdian' && order.review_status === 'PENDING_PAYMENT','Check pending Afdian only')
        if (state.rateLimited) return send({error:'CHECK_RATE_LIMIT'},429)
        if (!state.paymentReceived) return send({paid:false,message:'untrusted echo'})
        order.review_status = 'CONFIRMED'
        const granted_credits = state.grant ?? product.credits + product.bonus_credits
        state.credits += granted_credits
        return send({paid:true,order_id:order.order_id,granted_credits:state.alreadySettled ? undefined : granted_credits})
      }
      switch (route) {
        case 'POST /v1/jobs/quote':
          check(data.operation === 'generate' && data.pool_mode === 'auto','Automatic quote')
          return send({pool_mode:'economy',quoted_credits:50})
        case 'POST /v1/jobs':
          check(data.max_approved_credits === 50 && data.idempotency_key && data.pool_mode === 'auto','Capped automatic job')
          state.jobs.push(data)
          return send({job_id:'job_' + state.jobs.length})
        case 'GET /v1/jobs/job_1':
        case 'GET /v1/jobs/job_2':
          return send({status:'SETTLED',claim_token:'claim'})
        case 'POST /v1/auth/email/otp':
          check(data.email === email,'Email')
          return ++state.otp === 1 ? send({error:'MAIL_DISABLED',message:'untrusted echo'},503) : send({cooldown_seconds:60})
        case 'POST /v1/auth/email/register':
          check(data.email === email && data.otp_code === '012345' && data.password === password,'Registration')
          return send({user_id:42})
        case 'POST /v1/auth/login':
          if (quickTopup && data.password === 'incorrect') return send({error:'LOGIN_FAILED'},401)
          check(data.username === 'studio' && data.password === password,'Login')
          state.login++
          return send(tokens())
        case 'POST /v1/auth/refresh':
          check(data.refresh_token === refresh,'Refresh token')
          state.refreshes++
          return send(tokens())
        case 'GET /v1/account/summary': {
          if (!state.refreshes) return send({error:'TOKEN_EXPIRED'},401)
          const ai = state.ai && {ai_hosted_enabled:state.hosted ?? true,ai_paid_credits:state.ai.ai_paid_credits}
          return send({available:state.credits,balance:state.credits+15,reserved:15,daily_remaining:5,daily_credit_limit:8,
            membership:state.membership,...ai})
        }
        case 'GET /v1/ai/config': return send(state.ai)
        case 'POST /v1/ai/quote': {
          const {ai_paid_credits} = state.ai
          const eligible = ai_paid_credits >= 8
          check(!body.includes('mist') && !body.includes(state.ownKey),'Quote only filtered text and draft')
          state.quote = data
          state.onQuote?.()
          return send({max_credits:8,typical_credits:3,ai_paid_credits,eligible,reason:eligible ? '' : 'INSUFFICIENT_PAID_CREDITS'})
        }
        case 'POST /v1/ai/chat': {
          check(headers['Idempotency-Key'] && data.max_approved_credits === 8 && data.max_output_tokens === 1024,'Capped chat')
          check(!body.includes('mist') && !body.includes(state.ownKey) && data.text === state.quote.text &&
            JSON.stringify(data.draft) === JSON.stringify(state.quote.draft),'Chat matches filtered quote')
          check(data.model === state.quote.model && data.thinking === state.quote.thinking,'Chat matches quoted model and thinking')
          state.chat = data
          const charged_credits = data.thinking ? 4 : 3
          state.credits -= charged_credits
          state.ai.ai_paid_credits -= charged_credits
          const prompt = data.action === 'write' ? 'sunrise' : 'moonlight'
          return send({content:JSON.stringify({prompt,negative:'rain',characters:[]}),
            billing:{charged_credits,paid_balance_after:state.ai.ai_paid_credits}})
        }
        case 'POST /v1/payments/orders': {
          const item = state.products.find(p => p.sku === data.sku)
          check(item && item.afdian_ready !== false,'Product SKU')
          const order = {order_id:'ord_' + (state.orders.length + 1),channel:data.channel,sku:data.sku,
            amount_fen:item.price_fen,currency:'CNY',review_status:'PENDING_PAYMENT'}
          state.orders.push(order)
          if (data.channel === 'manual') return send({...order,...manual})
          order.pay_url = data.channel === 'afdian' ? 'https://pay.invalid/afdian?order=' + order.order_id : 'https://pay.invalid/checkout'
          return send(order)
        }
        case 'POST /v1/payments/orders/ord_1/proof':
          check(data.proof_note === 'receipt-1','Proof note')
          state.orders[0].review_status = 'PENDING_REVIEW'
          return send({order_id:'ord_1',review_status:'PENDING_REVIEW',status:'PENDING_REVIEW'})
        case 'GET /v1/payments/orders': return send({items:state.orders,next_before:null})
        case 'POST /v1/cdk/redeem':
          check(data.code === 'voucher','CDK')
          state.credits += 50
          return send({balance:state.credits+15})
        case 'POST /v1/api-keys': {
          check(data.credit_limit === 80 && data.daily_credit_limit === 15,'Independent API key limits')
          const key = {id:'key_1',name:data.name,prefix:downstream.slice(0,17),status:'ACTIVE',credit_limit:80,daily_credit_limit:15,credit_used:0}
          state.keys.push(key)
          return send({...key,key:downstream})
        }
        case 'GET /v1/api-keys': return send({items:state.keys})
        case 'POST /v1/api-keys/key_1/revoke':
          state.keys[0].status = 'REVOKED'
          return send(state.keys[0])
        case 'GET /v1/artists/sync?since=0': return send({sequence:3,items:[{id:1,seq:3,name:'Dawn',tags:'sunrise'}]})
        case 'GET /v1/artists/sync?since=3': return send({sequence:4,items:[{id:1,seq:4,deleted:1}]})
        case 'GET /v1/ota/mobile/manifest':
          check(responseType === 'base64','Manifest exact bytes')
          return send(ota.manifest)
        case 'GET /v1/ota/mobile/manifest.sig': return send(ota.sig)
        default: throw new Error('Unexpected route: ' + route)
      }
    }
  }
  const buy = async () => {
    const count = state.orders.length
    await wait(() => $('#relayShop').open && !$('#relayProducts').disabled,'Automatic catalog request completed')
    state.channels.afdian_enabled = true
    click('#relayProducts')
    await wait(() => $('#relayPayment [data-value=afdian]').ariaPressed === 'true' && $('#relayOrderList .relay-product'),
      'Afdian preferred when all channels are available')
    click('#relayOrderList .relay-product')
    await wait(() => state.orders.length === count+1 && !$('#relayWaiting').hidden,'Pending checkout')
  }
  Object.assign(window,{$,t,click,input,check,wait,buy,state,official,proxy,password,downstream,email,ota})
  check($('#channelChip').textContent === t('shang_relayChip') && $('#connectRelay').offsetWidth,'New Studio defaults to relay')
  click('#connectRelay')
  await Promise.all($('#config').getAnimations().map(animation => animation.finished))
  check($('#credentials').hidden && !$('#relayPanel').hidden && $('#thirdCredentials').hidden,'Relay shortcut')
}

async function layout(signedIn) {
  // Let the segmented pills remeasure after a viewport change.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const animations = $('#config').getAnimations({subtree:true})
  await Promise.allSettled(animations.filter(a => a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished))
  for (const lang of ['en','ja','zh-CN']) for (const theme of ['dark','light']) {
    click('#language [lang="' + lang + '"]')
    click('#themes [data-theme=' + theme + ']')
    check(document.documentElement.lang === lang && document.documentElement.dataset.theme === theme,'Locale and theme')
    for (const channel of signedIn ? ['shang_relay'] : ['official','third_party','shang_relay']) {
      const button = $('[data-channel=' + channel + ']')
      if (!button.classList.contains('active')) button.click()
      if (channel === 'shang_relay' && !signedIn) click('#relayTabs [data-value=register]')
      const label = [innerWidth,lang,theme,channel,signedIn ? 'account' : 'setup'].join(' / ')
      check(button.textContent === t(channel) && $('#channelChip').textContent === t(channel+'Chip'),label + ' labels')
      check(!!$('#relayGallery').offsetWidth === (channel === 'shang_relay'),label + ' gallery isolation')
      if (channel === 'shang_relay') {
        await wait(() => $('#relayOrderList .relay-product'),label + ' automatic public catalog')
        check($('#relayUtilities #relayGallery [data-i=relayGallery]').textContent === t('relayGallery') &&
          $('#relayGallery small').textContent === t('relayGalleryHint') &&
          $('#relayPricingShortcut').textContent === t('relayPricing'),label + ' gallery and pricing')
        const cards = [...document.querySelectorAll('#relayOrderList > .relay-product')]
        const [left,right] = cards.map(card => card.getBoundingClientRect())
        check($('#relayShop').open && cards.length === 2 && left.width > 0 && left.top === right.top && left.right < right.left,
          label + ' two columns')
        if (!signedIn) {
          check(!$('#relayUrl').offsetWidth && $('#relayEdit').offsetWidth && $('#relayHost').textContent === t('relayDefaultHost') &&
            !$('#relayUrl').value && !$('#relayApiUrl').value.includes('nai.shangworlds.com') &&
            !$('#config').innerText.includes('nai.shangworlds.com') && $('#relayPool').hidden && !$('#relayPool').offsetWidth,
            label + ' compact station')
          check(!cards[0].disabled && !$('#relayOrders').offsetWidth && !$('#relayCdk').offsetWidth &&
            !$('#relayAccount').offsetWidth && $('#relayAuth').offsetWidth,label + ' anonymous purchase controls')
        }
      }
      if (signedIn) {
        check($('#relayPricing').textContent === t('relayPricing') &&
          $('#relayWaiting').offsetWidth && ['#relayVerify','#relayReopen'].every(id => $(id).textContent === t($(id).dataset.i)) &&
          $('#relayPayment [data-value=afdian]').textContent === t('relayAfdian'),label + ' payment labels')
      }
      for (const el of [document.documentElement,$('#config'),$('#channels'),$('#relayPanel'),$('#relayShop'),$('#relayPayment'),
        $('#relayWaiting'),$('#relayOrderList'),$('#relayUtilities'),$('#thirdCredentials')]) {
        if (el.scrollWidth <= el.clientWidth) continue
        const clipped = [...el.querySelectorAll('*')].filter(node => node.getBoundingClientRect().right > innerWidth + 1 ||
          node.scrollWidth > node.clientWidth + 1)
        throw new Error(label + ' overflow ' + el.id + ' ' + el.scrollWidth + '/' + el.clientWidth + ' ' +
          clipped.slice(0,16).map(node => (node.id || node.tagName) + ':' + node.scrollWidth + '/' + node.clientWidth).join(','))
      }
      for (const el of document.querySelectorAll(':is(#channels,#credentials,#thirdCredentials,#relayPanel) :is(summary,button)')) {
        if (!el.offsetWidth) continue
        const r = el.getBoundingClientRect()
        check(r.left >= -1 && r.right <= innerWidth+1 && r.width >= 43.9 && r.height >= 43.9 &&
          el.scrollWidth <= el.clientWidth + 1,label + ' touch or clip: ' + (el.id || el.textContent))
      }
    }
  }
}

async function connect() {
  click('[data-channel=official]')
  input('#token',official)
  click('#remember')
  click('#credentials button')
  await wait(() => $('#status').textContent.includes('123'),'Official balance')
  click('[data-channel=third_party]')
  check(!$('#thirdToken').value && $('#credentials').hidden,'Separate credentials')
  const start = state.calls.length
  input('#thirdPaste','BASE_URL=https://proxy.invalid\nAPI_KEY=Bearer ' + proxy)
  check(!$('#thirdPaste').value && $('#thirdToken').value === proxy && state.calls.length === start,'Offline paste, clear and split')
  input('#thirdPaste','https://different.invalid')
  check(!$('#thirdToken').value,'Different host clears previous key')
  input('#thirdUrl','https://proxy.invalid')
  input('#thirdName','Studio')
  input('#thirdToken',proxy)
  click('#thirdTest')
  await wait(() => $('#thirdProbe').textContent.includes(t('noSubscription')),'Compatible relay 404')
  const client = await import('./relay-client.js')
  check(!client.getRelayConfig().thirdToken && $('#thirdSaveAnyway').offsetWidth,'Test does not persist on 404')
  click('#thirdSave')
  await wait(() => !client.getRelayConfig().thirdToken,'No implicit save for missing endpoints')
  click('#thirdSaveAnyway')
  check(client.getRelayConfig().thirdToken === proxy && $('#channelChip').textContent.includes('Studio'),'Explicit activation')
  check(state.calls.slice(start).join() === 'GET /user/subscription,GET /user/data','Exactly two read-only probes')
  click('[data-channel=shang_relay]')
  click('#relayEdit')
  check($('#relayUrl').offsetWidth && $('#relayDefault').offsetWidth && !$('#relayUrl').value &&
    $('#relayUrl').placeholder === t('relayPlaceholder'),'Blank default with a localized placeholder')
  input('#relayUrl','http://relay.invalid')
  click('#relayApply')
  await wait(() => $('#toast').textContent === t('relayUrlError') && $('#relayUrl').offsetWidth,'Invalid address stays editable')
  input('#relayUrl','https://other.invalid')
  click('#relayDefault')
  await wait(() => !$('#relaySite').hidden,'Restore public station')
  check(!$('#relayUrl').value && $('#relayHost').textContent === 'Shang 云端（默认）','Public station shortcut')
  click('#relayEdit')
  input('#relayUrl','https://relay.invalid')
  click('#relayApply')
  await wait(() => !$('#relaySite').hidden && $('#relayHost').textContent === 'relay.invalid','Apply relay URL')
  check($('#relayPool').hidden && !$('#relayPool button') && client.getRelayConfig().poolMode === 'auto','No manual routing')
  input('#relayUrl','')
  click('#relayApply')
  await wait(() => !$('#relaySite').hidden && $('#relayHost').textContent === t('relayDefaultHost'),'Clear to restore default')
  click('#relayEdit')
  input('#relayUrl','https://relay.invalid')
  click('#relayApply')
  await wait(() => !$('#relaySite').hidden && $('#relayHost').textContent === 'relay.invalid','Reapply custom URL')
  click('#relayTabs [data-value=register]')
  input('#relayEmail',email)
  click('#relaySend')
  await wait(() => $('#toast').textContent.includes(t('relayOtpDisabled')),'503 email hint')
  check(!$('#toast').textContent.includes('untrusted') && !$('#relaySend').disabled,'Safe retry')
  click('#relaySend')
  await wait(() => $('#relaySend').disabled && $('#relaySend').textContent.includes('60'),'60 second cooldown')
  click('#relaySend')
  check(state.otp === 2,'No duplicate OTP')
  await wait(() => /^5[89]/.test($('#relaySend').textContent),'Decreasing OTP cooldown')
  input('#relayOtp','012345')
  input('#relayUser','studio')
  input('#relayPassword',password)
  click('#relaySignIn')
  await wait(() => !$('#relayAccount').hidden && $('#relayCredits').textContent === '720','Registration and login')
  check(state.login === 1 && state.refreshes === 1 && state.calls.includes('POST /v1/auth/email/register'),'Login + refresh')
  check($('#relayReserved').textContent === '15' && $('#relayLimit').textContent === '5 / 8' &&
    $('#balance').textContent === 'Shang 云端 · 720 点','Wallet and quota')
}

async function ordersAndKeys() {
  const requests = state.calls.length
  click('#relayGallery')
  check(state.opened === 'https://relay.invalid/gallery/' && state.calls.length === requests,'Public gallery without session')
  click('#relayPricingShortcut')
  check(state.opened === 'https://relay.invalid/pricing','Pricing shortcut')
  state.opened = null
  click('#relayPricing')
  check(state.opened === 'https://relay.invalid/pricing' && state.calls.length === requests,'Public pricing on the selected site')
  await wait(() => $('#relayShop').open && $('#relayOrderList .relay-product')?.offsetWidth,'Automatic catalog after sign-in')
  const [promo,standard] = document.querySelectorAll('#relayOrderList > .relay-product')
  check(['Studio','¥10.00','9200','800','限购 1 次'].every(part => promo.textContent.replaceAll(',','').includes(part)),
    'Plan, price, principal, bonus and limit')
  check(!standard.textContent.includes('限购') && standard.textContent.includes('V4.5 ~88 · V5 ~31'),
    'Use full economy rates and both credit types')
  const afdian = $('#relayPayment [data-value=afdian]')
  check(afdian.disabled,'Older relay without Afdian')
  state.confirm = false
  click('#relayOrderList button')
  check(!state.orders.length,'Confirmation before payment')
  state.confirm = true
  click('#relayOrderList button')
  await wait(() => $('#relayOrderList textarea'),'Manual payment')
  check(!$('#relayOrderList [data-i=relayCheckOrder]'),'No automatic check for manual payments')
  click('#relayOrderList [data-i=relayQR]')
  check(state.orders[0].channel === 'manual' && state.opened === 'https://pay.invalid/qr','QR link')
  input('#relayOrderList textarea','receipt-1')
  click('#relayOrderList [data-i=relaySubmit]')
  await wait(() => state.orders[0].review_status === 'PENDING_REVIEW','Proof submission')
  click('#relayPayment [data-value=epay]')
  click('#relayProducts')
  await wait(() => $('#relayOrderList button'),'Epay products')
  click('#relayOrderList button')
  await wait(() => $('#relayOrderList [data-i=relayPay]'),'External checkout')
  check(!$('#relayOrderList [data-i=relayCheckOrder]'),'No Afdian check for Epay')
  click('#relayOrderList [data-i=relayPay]')
  check(state.orders[1].channel === 'epay' && state.opened === 'https://pay.invalid/checkout','Epay channel')
  Object.assign(state.channels,{manual_pay_enabled:false,epay_enabled:false,afdian_enabled:true})
  state.rates[1].credits = 33
  click('#relayProducts')
  await wait(() => $('#relayOrderList > button') && afdian.ariaPressed === 'true','Afdian auto-selected')
  check(!afdian.disabled && document.querySelectorAll('#relayPayment button:disabled').length === 2,'Only Afdian enabled')
  check($('#relayOrderList .relay-product:last-child').textContent.includes('V5 ~45') &&
    $('#relayOrderList .relay-product:last-child').disabled,'Rates and per-product Afdian availability refresh with the catalog')
  const dialogs = state.dialogs.length
  click('#relayOrderList button')
  await wait(() => state.orders.length === 3 && !$('#relayWaiting').hidden,'Afdian checkout')
  check(state.dialogs.length === dialogs && state.orders[2].channel === 'afdian' &&
    !$('#relayOrderList textarea') && !$('#relayOrderList [data-i=relaySubmit]'),'One tap opens Afdian without proof or prompt')
  const url = 'https://pay.invalid/afdian?order=ord_3'
  check(state.opened === url && !JSON.stringify(localStorage).includes(url),'Exact external Afdian URL, memory only')
  state.opened = null
  click('#relayReopen')
  check(state.opened === url && state.orders.length === 3,'Reopen the same checkout')
  const before = state.calls.length
  click('#relayVerify')
  click('#relayVerify')
  await wait(() => $('#toast').textContent === t('relayNotPaid'),'Payment not received yet')
  check(state.calls.length === before+1 && state.calls.at(-1) === 'POST /v1/payments/orders/ord_3/check' &&
    !$('#relayWaiting').hidden && $('#relayVerify').offsetWidth &&
    $('#relayCredits').textContent === '720','Unpaid order stays retryable without a balance change')
  Object.assign(state.channels,{manual_pay_enabled:true,epay_enabled:true})
  click('#relayProducts')
  await wait(() => !$('#relayPayment button:disabled'),'All channels enabled')
  check(afdian.ariaPressed === 'true','Keep an available selection')
  Object.assign(state.channels,{manual_pay_enabled:false,epay_enabled:false,afdian_enabled:false})
  click('#relayProducts')
  await wait(() => $('#relayOrderList').textContent === t('relayUnavailable'),'No payment channels')
  check(!$('#relayPayment .active') && !$('#relayOrderList button'),'No disabled selection or purchase')
  state.channels.epay_enabled = true
  click('#relayProducts')
  await wait(() => $('#relayPayment [data-value=epay]').ariaPressed === 'true','Epay re-enabled')
  click('#relayOrders')
  await wait(() => state.calls.includes('GET /v1/payments/orders') && $('#relayOrderList').textContent.includes('ord_1'),'My orders')
  check(!$('#relayOrderList textarea'),'No duplicate proof')
  check(document.querySelectorAll('#relayOrderList [data-i=relayPay]').length === 1 && $('#relayReopen').offsetWidth,
    'Pending Epay and Afdian orders')
  check(!$('#relayOrderList [data-i=relayCheckOrder]') && $('#relayVerify').offsetWidth,'Do not duplicate the active check')
  input('#relayCdk','voucher')
  click('#relayRedeem')
  await wait(() => $('#relayCredits').textContent === '770','Credits refreshed after redemption')
  click('#relayKeys summary')
  input('#relayKeyBudget','80')
  input('#relayKeyDaily','15')
  input('#relayKeyName','Studio')
  click('#relayCreate')
  await wait(() => $('#relayNewKey').value === downstream,'Key creation')
  check($('#relayNewKey').type === 'password' && state.copied !== downstream,'Masked without auto-copy')
  click('#relayReveal')
  check($('#relayNewKey').type === 'text','Reveal explicitly')
  click('#relayCopyUrl')
  await wait(() => state.copied === 'https://relay.invalid/nai','Copy actual compatible URL')
  click('#relayCopyConfig')
  await wait(() => state.copied === 'BASE_URL=https://relay.invalid/nai\nAPI_KEY=' + downstream,'Copy both fields')
  click('#relayCopy')
  await wait(() => state.copied === downstream,'Clipboard copy')
  check(!JSON.stringify(localStorage).includes(downstream),'Secret not persisted')
  click('#relayListKeys')
  await wait(() => $('#relayKeyList button') && $('#relayKeyList').textContent.includes('Studio'),'Key list')
  click('#relayProducts')
  await wait(() => $('#relayOrderList .relay-product'),'Keep checkout visible with the catalog')
}

async function checkPayment() {
  state.paymentReceived = true
  state.grant = 9876
  state.membership = {active:true,name:'Studio Plus',remaining_days:9,daily_credits:40}
  const before = state.calls.length
  const now = Date.now
  Date.now = () => now()+6000
  click('#relayVerify')
  await wait(() => $('#relayCredits').textContent === '10646' && $('#relayOrderList [data-i=relayPaid]'),'Afdian receipt')
  Date.now = now
  const calls = state.calls.slice(before)
  check(calls.length === 3 && calls[0] === 'POST /v1/payments/orders/ord_3/check' &&
    calls.includes('GET /v1/account/summary') && calls.includes('GET /v1/payments/orders'),'Check once, refresh wallet and orders')
  check($('#relayMembership').textContent.includes('Studio Plus') && $('#relayWaiting').hidden &&
    $('#relaySuccess').offsetWidth && $('#relaySuccessText').textContent === '✓ 充值成功 · 已到账 +9876 点 · 可立即生图' &&
    !$('#relayUseAI').offsetWidth,'Actual grant, membership and no AI offer without feature support')
  const paid = $('#relayOrderList .relay-order:last-child')
  check(paid.querySelector('[data-i=relayPaid]') && !paid.querySelector('button,textarea'),'No checkout or proof after payment')
  check($('#relayOrderList [data-i=relayPay]'),'Other orders stay actionable')
  state.orders.push({...state.orders[2],order_id:'ord_4',review_status:'PENDING_PAYMENT',aftersale_status:'REFUNDED'})
  click('#relayOrders')
  await wait(() => $('#relayOrderList [data-i=relayClosed]'),'Refunded order')
  check($('#relayOrderList [data-i=relayPaid]') && !$('#relayOrderList [data-i=relayCheckOrder]'),'No recheck after payment or refund')
}

async function renderSeries() {
  const {listImages,getImageBlob} = await import('./gallery-store.js')
  const {readPngMeta} = await import('./png-meta.js')
  const before = state.dialogs.length
  click('#config [data-close]')
  check($('#studioInput').offsetWidth && $('#price').textContent.includes(t('relayQuote')),'Studio shows relay pricing')
  input('#studioInput','ink wash')
  state.confirm = false
  click('#run')
  await wait(() => state.dialogs.length === before+1,'Studio quote confirmation')
  check(state.dialogs.at(-1).includes(t('relayConfirm').replace('{n}',50)) && !state.jobs.length &&
    state.calls.at(-1) === 'POST /v1/jobs/quote','Declining the quote submits no job')
  state.confirm = true
  click('#openSeriesCanvas')
  click('#seriesMode [data-mode=novel]')
  input('#seriesNovel','lake at dawn\n\nriver at sunset')
  click('#seriesSplit')
  await wait(() => $('#seriesQuote').textContent === t('relaySeriesQuote'),'Series relay quote')
  click('#seriesStart')
  await wait(() => state.jobs.length === 2,'Relay storyboard generation')
  check(state.dialogs.length === before+2 && state.dialogs.at(-1).includes('50'),'Single approved per-frame cap')
  check(new Set(state.jobs.map(row => row.idempotency_key)).size === 2,'Per-shot idempotency')
  const images = await listImages()
  check(images.length === 2 && images[0].params.prompt.includes('sunset'),'Latest shot in gallery')
  check(images.every((image,i) => image.params.prompt.includes('ink wash') && image.title.startsWith('连续 ' + (2-i) + '/2 · ')),
    'Series inherits studio tags and preserves frame titles')
  const meta = await readPngMeta(await getImageBlob(images[0].id))
  check(meta.prompt.includes('sunset') && meta.seed === images[0].params.seed,'PNG metadata')
  click('#seriesDialog [data-close]')
  click('#settings')
  check(!$('#relayResume').hidden,'Last claim available')
  click('#relayResume')
  await wait(() => !$('#config').open,'Resume result')
  check((await listImages()).length === 3 && state.jobs.length === 2,'No extra charge for recovery')
  click('#settings')
}

async function finish() {
  click('#relayKeyList button')
  await wait(() => state.keys[0].status === 'REVOKED' && !$('#relayNewKey').value,'Key revocation')
  click('#relayCloud')
  await wait(() => $('.artist-card strong')?.textContent === 'Dawn','Cloud pull')
  click('#relayCloud')
  await wait(() => !$('.artist-card') && state.calls.includes('GET /v1/artists/sync?since=3'),'Incremental delete')
  click('#relayCheck')
  await wait(() => $('#relayReport').textContent.includes(t('otaBadSignature')),'Block untrusted signature')
  $('#otaKey').closest('details').open = true
  input('#otaKey',ota.publicKey)
  click('#relayCheck')
  await wait(() => $('#relayReport').textContent.includes(t('otaVerified')),'Verified custom key')
}

async function disconnect() {
  click('#relayLogout')
  click('#relayTabs [data-value=login]')
  input('#relayUser','studio')
  input('#relayPassword',password)
  click('#relaySignIn')
  await wait(() => state.login === 2 && !$('#relayAccount').hidden,'Password sign-in')
  input('#relayUrl','https://other.invalid/prefix/')
  click('#relayApply')
  await wait(() => !$('#relaySite').hidden,'Apply second station')
  check($('#relayAccount').hidden && !$('#relayPassword').value,'Switching sites clears the session')
  const bridge = window.ShangAndroid, open = window.open
  delete window.ShangAndroid
  window.open = (...args) => { state.popup = args }
  click('#relayGallery')
  window.open = open
  window.ShangAndroid = bridge
  check(state.popup.join(' ') === 'https://other.invalid/prefix/gallery/ _blank noopener,noreferrer','Safe browser gallery on second station')
  click('#relayDefault')
  await wait(() => !$('#relaySite').hidden && $('#relayApply').hidden,'One tap applies the default site')
  const {getRelayConfig,DEFAULT_RELAY} = await import('./relay-client.js')
  check(getRelayConfig().relayUrl === DEFAULT_RELAY && getRelayConfig().thirdToken === proxy,'Default applied; proxy key intact')
  click('[data-channel=official]')
  check($('#token').value === official && localStorage.nai === official,'Official credential preserved')
  check(!JSON.stringify(localStorage).includes(password),'Password not persisted')
}

async function openRelay({send,evalJS,url,errors},fixture) {
  await send('Page.navigate',{url})
  for (let i=0;i<200;i++) {
    if (await evalJS('document.body?.dataset.ready')) break
    assert.deepEqual(errors,[])
    await sleep(20)
  }
  assert.equal(await evalJS('document.body.dataset.ready'),'true')
  await evalJS('(' + installRelay + ')(' + JSON.stringify(fixture) + ')')
}

test('Relay UI: channel isolation, OTP, wallet, checkout, keys, cloud, signed OTA and mobile layout', () =>
  withChrome(async browser => {
    const {send,evalJS,errors} = browser
    const pair = generateKeyPairSync('ed25519')
    const manifest = Buffer.from(JSON.stringify({algorithm:'ed25519',channel:'stable',sequence:3,
      min_shell_version:'1.0.0',bundle_version:'2.0.153'}))
    const fixture = {
      publicKey:Buffer.from(pair.publicKey.export({format:'jwk'}).x,'base64url').toString('base64'),
      manifest:manifest.toString('base64'),sig:sign(null,manifest,pair.privateKey).toString('base64')
    }
    await openRelay(browser,{ota:fixture})
    for (const signedIn of [false,true]) {
      for (const width of [360,390,430]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:2})
        await evalJS('(' + layout + ')(' + signedIn + ')')
      }
      for (const run of signedIn ? [checkPayment,finish,renderSeries,disconnect] : [connect,ordersAndKeys]) await evalJS('(' + run + ')()')
      assert.deepEqual(errors,[])
    }
  }))

test('Cloud seats: all labels have matching slots and Android ships the exact web files', async () => {
  const {t} = await import('../web/i18n.js')
  for (const file of ['app.js','i18n.js']) {
    const synced = new URL('../android/app/src/main/assets/web/'+file,import.meta.url)
    if (existsSync(synced)) {
      assert.deepEqual(readFileSync(new URL('../web/'+file,import.meta.url)), readFileSync(synced))
    }
  }
  const saved = globalThis.document
  try {
    for (const suffix of ['Title','Support','Price','Anlas','Daily','Unlimited','Left','SoldOut','Buy']) {
      const texts = ['zh-CN','en','ja'].map(lang => {
        globalThis.document = {documentElement:{lang}}
        return t('relaySeat'+suffix)
      })
      for (const text of texts) {
        assert.ok(text.trim())
        assert.deepEqual(text.match(/\{\w+\}/g),texts[0].match(/\{\w+\}/g))
      }
    }
  } finally {
    if (saved) globalThis.document = saved
    else delete globalThis.document
  }
})

async function cloudSeats() {
  const {getRelayConfig} = await import('./relay-client.js')
  const packs = () => [...document.querySelectorAll('#relayOrderList > .relay-product')]
  const seats = () => [...document.querySelectorAll('#relayOrderList section button')]
  const refresh = async () => {
    click('#relayProducts')
    await wait(() => !$('#relayProducts').disabled,'Updated catalog')
  }
  await wait(() => packs().length === 3,'Legacy catalog')
  check(!seats().length,'No seat group when omitted')
  const pack = {...state.products[0],afdian_ready:true}
  const seat = {sku:'cloud',name:'Shang 图像工作台 · Pro',price_fen:4900,seat_monthly_anlas:1500,
    seat_daily_v5_full:15,remaining_seats:6,purchase_url:'/pricing#pro'}
  state.products = [pack,{...seat,sku:'units',seat_units:1,remaining_seats:0,purchase_url:''},
    {...seat,sku:'web',web_only:true,sold_out:true,purchase_url:''},{...pack,sku:seat.sku}]
  state.seats = [seat]
  Object.assign(state.channels,{seat_portal_url:'/pricing#portal',seat_support_qq:'513978792',manual_pay_enabled:false})
  await refresh()
  check(packs().length === 1 && seats().length === 3 && $('#relayPayment').value === 'afdian','Separated SKUs and Afdian')
  for (const lang of ['en','ja','zh-CN']) {
    click('#language [lang="' + lang + '"]')
    const group = $('#relayOrderList section')
    check(group.textContent.includes(t('relaySeatTitle')) && group.textContent.includes('513978792') &&
      seats()[0].textContent.includes(t('relaySeatLeft').replace('{n}',6)) &&
      seats().slice(1).every(card => card.textContent.includes(t('relaySeatSoldOut'))),lang + ' stock and support')
    check(group.scrollWidth <= group.clientWidth + 1,lang + ' narrow layout')
  }
  for (const text of ['Pro','¥49/月','1,500 Anlas/月','每日 15 次 V5','V4.5 无限','前往官网购买 ↗']) {
    check(seats()[0].textContent.includes(text),text)
  }
  check(!seats()[0].textContent.includes('图像工作台'),'Display name')
  const visit = (card,path) => {
    state.opened = ''
    const count = state.calls.length
    card.click()
    check(state.opened === getRelayConfig().relayUrl + path && state.calls.length === count &&
      $('#relayPendingTopup').hidden && !state.orders.length && !state.dialogs.length,'External only: '+path)
  }
  visit(seats()[0],'/pricing#pro')
  visit(seats()[1],'/pricing#portal')
  visit(seats()[2],'/pricing#portal')
  state.channels = {}
  state.products = []
  state.seats = [{...seat,purchase_url:''}]
  await refresh()
  visit(seats()[0],'/pricing#cloud-seats')
  state.channels = {afdian_enabled:true}
  state.products = [pack]
  state.seats = []
  await refresh()
  check(!seats().length,'Empty group removed')
  packs()[0].click()
  check(!$('#relayPendingTopup').hidden,'Afdian intent')
  state.products[0].web_only = true
  state.opened = ''
  input('#relayUser','studio')
  input('#relayPassword',password)
  click('#relaySignIn')
  await wait(() => $('#toast').textContent === t('relayPlanChanged') && seats().length,'Reject reclassified SKU')
  check(!state.opened && !state.calls.includes('POST /v1/orders'),'Never submit a seat order')
  visit(seats()[0],'/pricing#cloud-seats')
}

test('Cloud seats: website only before and after login, including legacy products', () =>
  withChrome(async browser => {
    await browser.send('Emulation.setDeviceMetricsOverride',{width:360,height:800,mobile:true,deviceScaleFactor:2})
    await openRelay(browser,{quickTopup:true})
    await browser.evalJS('(' + cloudSeats + ')()')
    assert.deepEqual(browser.errors,[])
  }))

async function quickTopup() {
  const catalog = () => [...document.querySelectorAll('#relayOrderList > .relay-product')]
  const ready = () => $('#relayShop').open && catalog().length === 3 && catalog()[2].offsetWidth
  const publicOnly = start => check(state.calls.slice(start).sort().join() === 'GET /v1/pricing,GET /v1/products',
    'Fetch both public resources without account requests')
  await wait(ready,'Public catalog on opening settings')
  publicOnly(0)
  check($('#relayRemember').checked && !$('#relayUrl').offsetWidth && !$('#relayDefault').offsetWidth &&
    !$('#relayApply').offsetWidth && !$('#relayShop').closest('#relayAccount'),'Compact default with a public shop')
  check(catalog()[0].getBoundingClientRect().top < innerHeight &&
    catalog()[2].getBoundingClientRect().bottom <= $('#relayAuth').getBoundingClientRect().top,
    'Top-up before the sign-in form, not below the fold')
  click('[data-channel=official]')
  const start = state.calls.length
  click('[data-channel=shang_relay]')
  await wait(ready,'Public catalog on channel switch')
  publicOnly(start)
  catalog()[0].click()
  check($('#relayPendingTopup').offsetWidth && $('#relayPendingTopup').textContent.includes('Studio'),'Selected first SKU')
  click('#relayCancelTopup')
  check(!$('#relayPendingTopup').offsetWidth && !state.orders.length,'Cancel without creating an order')
  catalog()[2].click()
  click('#relayEdit')
  input('#relayUrl','https://other.invalid')
  check($('#relaySite').hidden && $('#relayPendingTopup').hidden && !catalog().length,'An edit clears the old selection and prices')
  click('#relayEdit')
  await wait(ready,'Cancel address change and reload the original station')
  check(!$('#relayUrl').value && !$('#relayUrl').offsetWidth,'Cancel keeps the default hidden')
  click('#relayRemember')
  for (const [mode,index,price] of [['login',2,'¥1.00'],['register',0,'¥10.00']]) {
    await wait(ready,'Catalog before ' + mode)
    const count = state.orders.length
    const item = state.products[index]
    catalog()[index].click()
    const hint = $('#relayPendingTopup')
    check(document.activeElement === $('#relayUser') && hint.offsetWidth && hint.textContent.includes(item.name) &&
      hint.textContent.includes(price) && state.orders.length === count,'Remember exact SKU and focus login')
    if (mode === 'register') {
      click('#relayTabs [data-value=register]')
      input('#relayEmail',email)
      input('#relayOtp','012345')
      check(hint.offsetWidth,'Selection follows registration tab')
    }
    input('#relayUser','studio')
    if (mode === 'login') {
      input('#relayPassword','incorrect')
      click('#relaySignIn')
      await wait(() => $('#toast').textContent.includes(t('relayLoginFailed')),'Failed login')
      check(hint.offsetWidth && hint.textContent.includes(item.name) && !state.orders.length,'Keep selection for a retry without ordering')
    }
    input('#relayPassword',password)
    click('#relaySignIn')
    await wait(() => $('#relayWaiting').offsetWidth && $('#relayVerify').offsetWidth,mode + ' proceeds to payment')
    const order = state.orders[count]
    check(state.orders.length === count+1 && order.sku === item.sku && order.channel === 'afdian' &&
      state.opened === order.pay_url && !state.dialogs.length && !hint.offsetWidth,'Exactly one direct checkout for the chosen SKU')
    check(!JSON.stringify(localStorage).includes(order.pay_url) && !JSON.parse(localStorage['shang.relay.v1']).session,
      'Checkout URL and opted-out session stay in memory')
    click('#config [data-close]')
    const before = state.calls.length
    click('#settings')
    await wait(() => ready() && $('#relayWallet').offsetWidth,'Signed-in catalog opens automatically')
    publicOnly(before)
    check($('#relayWallet').getBoundingClientRect().bottom <= $('#relayShop').getBoundingClientRect().top &&
      !$('#relayRemember').checked && state.orders.length === count+1,'Wallet above catalog, remember preference preserved, no replay')
    if (mode === 'login') click('#relayLogout')
  }
  check(state.calls.includes('POST /v1/auth/email/register'),'Registration checkout exercised')
  catalog()[2].click()
  await wait(() => state.orders.length === 3 && state.opened === state.orders[2].pay_url,'Signed-in checkout without refreshing plans')
  check(state.orders[2].sku === 'trial' && state.orders[2].channel === 'afdian' && !state.dialogs.length,'One tap to Afdian')
}

test('Relay UI: public plans, selected SKU, sign-in or registration and one direct checkout', () =>
  withChrome(async browser => {
    await browser.send('Emulation.setDeviceMetricsOverride',{width:360,height:800,mobile:true,deviceScaleFactor:2})
    await openRelay(browser,{quickTopup:true})
    await browser.evalJS('(' + quickTopup + ')()')
    assert.deepEqual(browser.errors,[])
  }))

async function changedPlanAndProfiles() {
  const {getRelayConfig} = await import('./relay-client.js')
  await wait(() => $('#relayOrderList .relay-product'),'Public catalog')
  click('#relayOrderList .relay-product')
  state.products[0].price_fen++
  input('#relayUser','studio')
  input('#relayPassword',password)
  click('#relaySignIn')
  await wait(() => $('#toast').textContent === t('relayPlanChanged'),'Price change stops resumed checkout')
  check(!state.orders.length && !state.opened && $('#relayPendingTopup').hidden,'No payment or stale selection')
  click('[data-channel=official]')
  check($('#relayPanel').hidden && $('#relayKeys').offsetWidth,'API key management without changing image mode')
  click('#relayKeys summary')
  input('#relayKeyName','Station')
  input('#relayKeyBudget','80')
  input('#relayKeyDaily','15')
  click('#relayCreate')
  await wait(() => $('#relayNewKey').value === downstream,'Cross-channel creation')
  check(getRelayConfig().mode === 'official' && $('#relayKeyList').textContent.includes('15'),'Daily usage on official channel')
  click('#relayDismiss')
  check(!$('#relayNewKey').value && $('#relaySecret').hidden,'Dismiss clears the key')
  click('[data-channel=third_party]')
  click('#relayKeys summary')
  click('#relayListKeys')
  await wait(() => $('#relayKeyList button')?.offsetWidth,'List keys on third-party channel')
  click('#relayKeyList button')
  await wait(() => state.keys[0].status === 'REVOKED','Revoke without switching image mode')
  const before = state.calls.length
  for (const name of ['First','Second']) {
    click('#thirdNew')
    input('#thirdPaste',JSON.stringify({apiKey:proxy,base_url:'https://proxy.invalid/nai/'}))
    input('#thirdName',name)
    if (!$('#thirdRemember').checked) click('#thirdRemember')
    click('#thirdSave')
    await wait(() => $('#channelChip').textContent === '🌐 自定义服务 · ' + name,'Activate ' + name)
    check($('#thirdStatus').textContent.includes('93 尚积分') && !$('#balance').title.includes('Anlas') &&
      !$('#opusSize').textContent.includes('Opus') && !$('#priceDetail').textContent.includes('免费'),'No official entitlement')
  }
  check(JSON.stringify(localStorage).includes(proxy),'Explicit plaintext opt-in')
  click('#thirdRemember')
  check(!JSON.stringify(localStorage).includes(proxy),'Immediately scrub old keys on opt-out')
  click('#thirdProfiles button')
  check($('#channelChip').textContent.includes('First') && !$('#thirdStatus').textContent,'Local switch clears balance')
  state.confirm = false
  click('#thirdProfiles button:last-child')
  check(getRelayConfig().thirdProfiles.length === 2,'Cannot delete active profile by accident')
  state.confirm = true
  click('#thirdProfiles .row:last-child button:last-child')
  check(getRelayConfig().thirdProfiles.length === 1,'Remove inactive profile')
  check(state.calls.slice(before).join() === 'GET /nai/user/subscription,GET /nai/user/subscription','No requests on local switch or delete')
  check(document.documentElement.scrollWidth <= innerWidth,'Narrow active-profile layout')
}

test('Relay UI: reject changed top-up, manage keys across modes, switch profiles offline and forget credentials', () =>
  withChrome(async browser => {
    await browser.send('Emulation.setDeviceMetricsOverride',{width:360,height:800,mobile:true,deviceScaleFactor:2})
    await openRelay(browser,{quickTopup:true})
    await browser.evalJS('(' + changedPlanAndProfiles + ')()')
    assert.deepEqual(browser.errors,[])
  }))

async function paymentTiming() {
  const {getRelayConfig} = await import('./relay-client.js')
  const login = async () => {
    input('#relayUser','studio')
    input('#relayPassword',password)
    click('#relaySignIn')
    await wait(() => !$('#relayAccount').hidden && $('#relayCredits').textContent === String(state.credits),'Signed in')
  }
  click('#relayEdit')
  input('#relayUrl','https://relay.invalid')
  click('#relayApply')
  await wait(() => !$('#relaySite').hidden,'Select station')
  await login()

  // Advance long timers only; let the bridge and rendering finish each turn normally.
  const later = window.setTimeout, cancel = window.clearTimeout, timers = new Map()
  let now = Date.now(), serial = 0
  Date.now = () => now
  window.setTimeout = (fn,ms,...args) => {
    if (!(ms >= 1000)) return later(fn,ms,...args)
    timers.set(--serial,{at:now+ms,run:() => fn(...args)})
    return serial
  }
  window.clearTimeout = id => { if (!timers.delete(id)) cancel(id) }
  async function advance(ms) {
    const until = now+ms
    for (;;) {
      const [next] = [...timers].sort((a,b) => a[1].at-b[1].at)
      if (!next || next[1].at > until) break
      timers.delete(next[0])
      now = next[1].at
      next[1].run()
      await new Promise(resolve => later(resolve,0))
    }
    now = until
  }
  const checks = () => state.calls.filter(route => route.endsWith('/check')).length
  const resume = () => document.dispatchEvent(new Event('visibilitychange'))
  await buy()
  for (const [i,period] of [6,6,6,6,6,15,15,15,15,15].entries()) {
    await advance(period*1000-1)
    check(checks() === i,'No early check before interval ' + i)
    await advance(1)
    check(checks() === i+1,'Polling interval ' + i)
  }
  await advance(15000)
  const timedOut = checks()
  await advance(60000)
  resume()
  check(checks() === timedOut && $('#relayCheckHint').textContent === t('relayManualCheck'),'Automatic verification ends at two minutes')
  state.paymentReceived = true
  state.ai = {enabled:true,ai_paid_credits:0,max_output_tokens:1024,typical_range_credits:[2,5]}
  click('#relayVerify')
  await wait(() => $('#relayPaidCredits').textContent === '0' && $('#relaySuccess').offsetWidth,'Manual check after timeout')
  check(!$('#relayUseAI').offsetWidth,'No recommendation with only bonus credits')

  state.ai.ai_paid_credits = 123
  state.hosted = false
  state.alreadySettled = true
  await buy()
  await advance(6000)
  check(!$('#relaySuccess').hidden && $('#relaySuccessText').textContent.includes('+10000') &&
    $('#relayUseAI').hidden,'Already settled: use the purchased plan, respect disabled AI despite a paid balance')
  state.hosted = true
  state.alreadySettled = false
  state.paymentReceived = false
  await buy()
  await advance(5100)
  state.rateLimited = true
  resume()
  click('#relayVerify')
  resume()
  await wait(() => $('#relayCheckHint').textContent === t('relayBackoff'),'429 pauses verification')
  check(checks() === timedOut+3,'One foreground check shared with manual verification')
  state.rateLimited = false
  await advance(29999)
  resume()
  click('#relayVerify')
  check(checks() === timedOut+3,'429 backoff covers automatic, foreground and manual checks')
  state.paymentReceived = true
  await advance(1)
  await wait(() => $('#relayUseAI').offsetWidth,'Resume after backoff and offer hosted writing')
  check(getRelayConfig().mode === 'shang_relay' && getRelayConfig().poolMode === 'auto' &&
    $('#relayPaidCredits').textContent === '123' && $('#settingsHostedAI').ariaPressed === 'false','Keep auto routing without enabling AI')
  click('#relayUseAI')
  check($('#writeHostedAI').ariaPressed === 'true' && !localStorage.provider,'Explicit hosted opt-in')
  const paid = checks()
  await advance(40000)
  resume()
  check(checks() === paid,'Stop on payment')

  if (!$('#config').open) click('#settings')
  await buy()
  click('[data-channel=official]')
  await advance(6000)
  check(checks() === paid+1 && state.orders.at(-1).review_status === 'CONFIRMED' &&
    getRelayConfig().mode === 'official' && !$('#credentials').hidden,'Do not take over a manual channel switch')
  click('[data-channel=shang_relay]')
  await buy()
  click('#relayLogout')
  await advance(16000)
  resume()
  check(checks() === paid+1 && $('#relayWaiting').hidden && $('#relaySuccess').hidden,'Logout clears checkout')
  await login()
  await buy()
  click('#relayDefault')
  await wait(() => $('#relayAccount').hidden,'Change stations during checkout')
  await advance(16000)
  resume()
  check(checks() === paid+1 && $('#relayWaiting').hidden,'Switching stations stops verification')
}

test('Relay UI: bounded polling, manual and foreground checks, cooldown, activation and cancellation', () =>
  withChrome(async browser => {
    await openRelay(browser)
    await browser.evalJS('(' + paymentTiming + ')()')
    assert.deepEqual(browser.errors,[])
  }))

async function hostedWriting() {
  state.ownKey = crypto.randomUUID()
  state.ai = {enabled:false,ai_paid_credits:116,min_credits:2,max_output_tokens:1024,typical_range_credits:[2,5]}
  click('[data-channel=shang_relay]')
  click('#relayEdit')
  input('#relayUrl','https://relay.invalid')
  click('#relayApply')
  await wait(() => !$('#relaySite').hidden,'Set station')
  input('#relayUser','studio')
  input('#relayPassword',password)
  click('#relaySignIn')
  await wait(() => state.calls.includes('GET /v1/ai/config'),'Read feature flag')
  check(!$('#hostedAI') || $('#hostedAI').hidden,'Config disabled despite account flag')
  state.ai.enabled = true
  click('#relayRefresh')
  await wait(() => $('#hostedAI') && !$('#hostedAI').hidden,'Feature enabled')
  click('#config [data-close]')
  input('#studioInput','lake, 1.5::mist::')
  click('#studioPolarity [data-value=ai]')
  check($('#studioHostedAI').ariaPressed === 'false' && !localStorage.provider,'No automatic selection')
  check(!$('.hosted-options') && $('#relayRemember').checked,'Legacy config has no model controls; remember by default')
  click('[data-chat-mode=pure_chat]')
  click('#studioHostedAI')
  check($('[data-chat-mode=pure_chat]').disabled && $('[data-chat-mode=prompt]').ariaPressed === 'true' &&
    localStorage.aiChatMode === 'pure_chat','Relay uses prompt without overwriting the personal mode')
  click('#seePrompt')
  click('#sendFilter')
  click('#filterSettings')
  input('#rule-common','mist')
  click('#filterSheet [data-close]')
  click('nav [data-page=studio]')
  input('#studioInput','sunrise in mist')
  click('#run')
  await wait(() => state.jobs.length === 1 && $('#aiLiveStatus').dataset.state === 'done','Studio writing and generation')
  check(state.chat.action === 'write' && state.chat.text.includes('sunrise') && state.chat.draft.prompt === 'lake' &&
    !('model' in state.chat) && !('thinking' in state.chat) &&
    state.chat.mode === 'prompt' && state.quote.mode === 'prompt' && state.chat.language === 'zh-CN' &&
    $('#prompt').value.includes('1.5::mist::') && $('#prompt').value.includes('sunrise'),'Write and restore filtered tags')
  check(state.dialogs.length === 1 && state.dialogs[0].includes(t('relayConfirm').replace('{n}',50)),
    'Only the image quote needs confirmation')
  check($('#hostedReceipt').textContent === '内置 AI 消耗 3 点 · 充值余额 113 点' && $('#hostedReceipt').offsetWidth &&
    $('#relayCredits').textContent === '717' && !localStorage.provider,'Receipt and refreshed wallet without own API')

  click('nav [data-page=write]')
  click('[data-for=ai]')
  click('#addAPI')
  input('#endpoint','https://proxy.invalid/v1')
  input('#key',state.ownKey)
  input('#modelName','own-model')
  click('#providerForm .primary')
  await wait(() => !$('#config').open,'Connect own API')
  state.saved = {provider:localStorage.provider,providers:localStorage.providers,modelRecent:localStorage.modelRecent}
  check($('#writeHostedAI').ariaPressed === 'false' && $('#aiSelection').textContent.includes('own-model'),'Own API selected')
  click('#settings')
  await buy()
  state.paymentReceived = true
  click('#relayVerify')
  await wait(() => $('#relaySuccess').offsetWidth && $('#relayOrderList [data-i=relayPaid]'),'Top up with an own API')
  check(!$('#relayUseAI').offsetWidth && $('#writeHostedAI').ariaPressed === 'false' &&
    Object.entries(state.saved).every(([k,v]) => localStorage[k] === v),'No offer or changes to an existing API')
  click('#config [data-close]')
  click('#chooseAI')
  click('#hostedAI')
  check($('#writeHostedAI').ariaPressed === 'true' && !$('#modelSwitcher').open,'Explicit opt-in from model selector')
  state.before = $('#prompt').value
  click('[data-chat-mode=strict]')
  for (const lang of ['en','ja','zh-CN']) {
    click('#language [lang="' + lang + '"]')
    const before = state.calls.length
    click('[data-ai=optimize]')
    check(state.calls.length === before && $('[data-ai=optimize]').ariaPressed === 'true','Selecting is free')
    click('[data-ai=write]')
    await wait(() => state.chat.language === lang && $('#prompt').value.includes('moonlight'),'Optimize in editor')
    check($('[data-ai=optimize]').ariaPressed === 'false' && state.chat.text.includes('Refine the prompt'),'One-shot task in strict mode')
    const amount = t('hostedReceipt').replace('{cost}',3).replace('{balance}',state.ai.ai_paid_credits)
    const line = document.createRange()
    line.selectNodeContents($('#taskAlertMeta'))
    check(state.chat.action === 'optimize' && state.chat.mode === 'strict' && $('#taskAlertMeta').textContent === amount &&
      line.getClientRects().length === 1,lang + ' one-line charge notification')
    if (lang !== 'zh-CN') {
      click('#undoFill')
      click('[data-for=ai]')
    }
  }
  check($('#prompt').value.includes('1.5::mist::') && state.dialogs.length === 1,'Filter restoration without AI dialogs')
}

async function hostedModels() {
  click('#undoFill')
  click('[data-for=ai]')
  click('#settings')
  Object.assign(state.ai,{thinking_allowed:true,default_model:'flash',models:[
    {id:'v4-pro',label:'DeepSeek V4 Pro',typical_range_credits:[3,5],thinking_range_credits:{min:5,max:7}},
    {id:'flash',label:'Flash',typical_range_credits:[1,3],thinking_allowed:false}
  ]})
  const refresh = async () => {
    const previous = $('.hosted-options')
    click('#relayRefresh')
    await wait(() => $('.hosted-options') && $('.hosted-options') !== previous,'Load model catalog')
  }
  await refresh()
  check($('#settingsHostedAI + .hosted-options input').disabled &&
    $('#settingsHostedAI').textContent.includes('1~3'),'Station default and per-model thinking restriction')
  click('#config [data-close]')
  const panel = '#writeHostedAI + .hosted-options '
  click(panel + '[data-value="v4-pro"]')
  check($('#writeHostedAI').textContent.includes('3~5') && !$(panel + 'input').checked,'Model estimate before thinking')
  click(panel + 'input')
  check($('#writeHostedAI').textContent.includes('5~7'),'Thinking estimate')
  click('#settings')
  state.ai.thinking_allowed = false
  await refresh()
  check($(panel + 'input').disabled && !$(panel + 'input').checked,'Station override disables thinking')
  state.ai.thinking_allowed = true
  await refresh()
  check($(panel + 'input').checked && $(panel + '[aria-pressed=true]').dataset.value === 'v4-pro',
    'Re-read saved preferences after config refresh')
  click('#config [data-close]')
  click('#chooseAI')
  click('#hostedAI + .hosted-options [data-value=flash]')
  click('#modelSwitcher [data-close]')
  check(!$(panel + 'input').checked && $(panel + 'input').disabled,'Model switch gates stored thinking')
  state.onQuote = () => click(panel + '[data-value="v4-pro"]')
  click('[data-ai=optimize]')
  click('[data-ai=write]')
  await wait(() => state.chat.model === 'flash','Flash request')
  delete state.onQuote
  check(state.chat.thinking === false && $('#hostedReceipt').textContent === 'Flash · 实扣 3 点 · 充值余额 101 点',
    'Quote snapshot and receipt stay on the requested model, even if the next choice changes')
  click('#undoFill')
  click('[data-for=ai]')
  click('[data-ai=optimize]')
  click('[data-ai=write]')
  click(panel + '[data-value=flash]')
  await wait(() => state.chat.model === 'v4-pro' && $('#relayCredits').textContent === String(state.credits),'Refresh wallet')
  check(state.chat.thinking === true && state.ai.ai_paid_credits === 97 &&
    $('#hostedReceipt').textContent === 'V4 Pro · 思考开 · 实扣 4 点 · 充值余额 97 点','Use the selection at send time and actual charge')
  click(panel + '[data-value="v4-pro"]')
  check(Object.entries(state.saved).every(([k,v]) => localStorage[k] === v),'Hosted choices preserve personal models')
}

async function hostedLayout(studio) {
  if (studio) {
    click('nav [data-page=studio]')
    click('#studioPolarity [data-value=ai]')
  }
  for (const lang of ['en','ja','zh-CN']) for (const theme of ['light','dark']) {
    click('#settings')
    click('#language [lang="' + lang + '"]')
    click('#themes [data-theme=' + theme + ']')
    const label = [innerWidth,lang,theme].join(' / ')
    check(document.documentElement.lang === lang && document.documentElement.dataset.theme === theme,label + ' locale/theme')
    function fit(...selectors) {
      for (const selector of selectors) {
        const el = $(selector), box = el.getBoundingClientRect()
        check(box.width > 0 && box.left >= -1 && box.right <= innerWidth+1 && el.scrollWidth <= el.clientWidth+1,
          label + ' overflow: ' + selector)
      }
    }
    const modern = !!state.ai.models
    fit('#config','#providerForm','#settingsHostedAI')
    if (modern) fit('#settingsHostedAI + .hosted-options')
    click('#config [data-close]')
    if (studio) {
      fit('html','#studioComposer','#studioHostedAI')
      if (modern) {
        fit('#studioHostedAI + .hosted-options')
        click('#studioPolarity [data-value=positive]')
        check(!$('#studioHostedAI').offsetWidth && !$('#studioHostedAI + .hosted-options').offsetWidth,label + ' clean home')
        click('#studioPolarity [data-value=ai]')
      }
      continue
    }
    fit('html','#write','#ai','#writeHostedAI','#hostedReceipt')
    const amount = modern ? 'V4 Pro · ' + t('thinkingEnabled') + ' · ' + t('hostedCharge').replace('{cost}',4).replace('{balance}',97)
      : t('hostedReceipt').replace('{cost}',3).replace('{balance}',104)
    if (modern) fit('#writeHostedAI + .hosted-options','#taskAlertMeta')
    for (const selector of ['#hostedReceipt','#taskAlertMeta']) {
      const receipt = $(selector)
      check(receipt.textContent === amount,label + ' receipt: ' + receipt.textContent)
      const line = document.createRange()
      line.selectNodeContents(receipt)
      const runs = [...line.getClientRects()]
      check(runs.length && runs.every(r => r.top < runs[0].bottom),label + ' one line: ' + selector)
      if (modern) check(receipt.firstChild.scrollWidth <= receipt.firstChild.clientWidth,label + ' model visible')
    }
    click('#chooseAI')
    await Promise.resolve()
    fit('#modelSwitcher','#hostedAI')
    check(!$('#modelList [data-model][aria-pressed=true]'),label + ' only one active writer')
    if (modern) fit('#hostedAI + .hosted-options')
    check($('#hostedAI').textContent.includes(String(state.ai.ai_paid_credits)) &&
      $('#hostedAI').textContent.includes(modern ? '5~7' : '2~5'),label + ' paid balance and estimate')
    click('#modelSwitcher [data-close]')
  }
  if (studio) click('nav [data-page=write]')
}

async function hostedFallback() {
  click('#undoFill')
  check($('#prompt').value === state.before,'Undo optimized draft')
  click('[data-for=ai]')
  state.ai.ai_paid_credits = 0
  const before = state.calls.length
  click('[data-ai=write]')
  await wait(() => $('#livePhase').textContent === t('hostedInsufficient'),'Top up or use own API')
  const posts = state.calls.slice(before).filter(route => route.startsWith('POST '))
  check(posts.join() === 'POST /v1/ai/quote' && $('#prompt').value === state.before &&
    $('#writeHostedAI').ariaPressed === 'true','Gift credits cannot fund chat or trigger fallback')
  click('#aiQuickFold')
  click('#providerRail [data-value="auto:proxy.invalid"]')
  check($('#writeHostedAI').ariaPressed === 'false' && Object.entries(state.saved).every(([k,v]) => localStorage[k] === v),
    'Own API and history intact')
  const after = state.calls.length
  click('[data-ai=write]')
  await wait(() => $('#prompt').value.includes('autumn forest'),'Write with own API')
  check(state.calls.slice(after).join() === 'POST /v1/chat/completions' && !$('#hostedReceipt').offsetWidth,
    'No relay requests or charge notice for own API')
  click('#writeHostedAI')
  click('#settings')
  await wait(() => $('#relayOrderList .relay-product')?.offsetWidth,'Reopen signed-in catalog')
  click('#relayLogout')
  check(!$('#hostedAI') || $('#hostedAI').hidden,'Logout clears hosted access')
  click('#config [data-close]')
  click('[data-ai=write]')
  check($('#modelSwitcher').open && state.calls.slice(after+1).every(route => ['GET /v1/products','GET /v1/pricing'].includes(route)),
    'Only public catalog requests, no silent routing to a saved API after logout')
}

test('Relay UI: opt-in writing, paid-only quote, filtered fill, receipts, undo and independent own API', () =>
  withChrome(async browser => {
    const {send,evalJS,errors} = browser
    await openRelay(browser)
    for (const setup of [hostedWriting,hostedModels]) {
      // Navigation dismisses the notification, so measure both receipts before leaving the editor.
      for (const studio of [false,true]) for (const width of [360,390,430]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:2})
        if (!studio && width === 360) await evalJS('(' + setup + ')()')
        await evalJS('(' + hostedLayout + ')(' + studio + ')')
      }
    }
    await evalJS('(' + hostedFallback + ')()')
    assert.deepEqual(errors,[])
  }))
