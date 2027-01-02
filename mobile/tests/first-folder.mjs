import {withChrome} from './chrome.mjs'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
function init(mode,lang) {
  localStorage.autoWalkthrough='false'
  localStorage.language=lang
  window.operations=[]
  window.opens=[]
  const id='00000000-0000-4000-8000-000000000001'
  window.ShangAndroid={
    setSystemBars(){},haptic(){},getOtaStatus(){return '{}'},
    openPaymentUrl(target){opens.push(target);return true},
    vaultAutoSupported(){return true},
    vaultAsync(r,op,payload){
      const args=JSON.parse(payload)
      operations.push(op)
      let ret={ok:true}
      if(op==='status')ret={ok:true,id,linked:sessionStorage.linked==='true'}
      if(op==='choose'){
        if(args.mode!=='auto')throw Error('not auto')
        ret={ok:true,id,existing:mode==='conflict'||mode==='bad'}
        if(mode==='cancel') ret={ok:false,error:'cancelled'}
        if(mode==='unknown') ret={ok:true,id}
        if(ret.ok)sessionStorage.linked=true
      }
      if(op==='load')ret=mode==='bad'?{ok:true,index:'broken'}:sessionStorage.content?{ok:true,index:sessionStorage.content}:{ok:false,error:'missing'}
      if(op==='commit')sessionStorage.content=args.index
      queueMicrotask(()=>__shangActionCallback(r,JSON.stringify(ret)))
    }
  }
  if(mode==='legacy')delete ShangAndroid.vaultAsync
}
for(const [mode,lang,width] of [['legacy','zh-CN',390],['cancel','en',320],['bad','ja',360],['unknown','zh-CN',390],['conflict','en',430],['ok','zh-CN',360]]) {
  await withChrome(async({send,evalJS,errors,url})=>{
    await send('Emulation.setDeviceMetricsOverride',{width,height:690,mobile:true,deviceScaleFactor:1})
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+init+')('+JSON.stringify(mode)+','+JSON.stringify(lang)+')'})
    const wait=async query=>{
      for(let i=0;i<100;i++) {
        assert.deepEqual(errors,[])
        if(await evalJS(query))return
        await sleep(25)
      }
      throw Error(mode+': '+query)
    }
    const open=async stage=>{
      await send('Page.navigate',{url:url+'?stage='+stage})
      await wait("document.body?.dataset.ready==='true'")
    }
    await open(1)
    await wait('vaultWelcome.open')
    assert.equal(await evalJS('document.documentElement.lang'),lang)
    assert.equal(await evalJS('vaultWelcome.scrollWidth<=vaultWelcome.clientWidth+1 && vaultChoose.clientWidth>200'),true)
    if(mode==='conflict')await evalJS('import("./gallery-store.js").then(m=>m.changeFolder("unused","local"))')
    await evalJS('vaultChoose.click()')
    if(mode==='legacy') {
      assert.deepEqual(await evalJS('opens'),['https://nai.shangworlds.com/downloads/'])
      assert.deepEqual(await evalJS('operations'),[])
    } else {
      await wait('operations.includes("choose") && !vaultChoose.disabled')
      assert.equal(await evalJS('operations.filter(op=>op==="choose").length'),1)
      assert.deepEqual(await evalJS('opens'),[])
      if(mode==='ok'){
        await wait('!vaultWelcome.open && vaultOpen.dataset.state==="ready"')
        assert.equal(await evalJS('operations.filter(op=>op==="commit").length'),1)
        await open(2)
        await wait('vaultOpen.dataset.state==="ready"')
        assert.equal(await evalJS('vaultWelcome.open||!vaultReminder.hidden||operations.includes("choose")'),false)
      } else {
        assert.equal(await evalJS('vaultWelcome.open&&!operations.includes("commit")&&!operations.includes("put")'),true)
        if(mode==='conflict')assert.deepEqual(await evalJS('import("./gallery-store.js").then(async m=>[...(await m.listFolders()).keys()].filter(Boolean))'),['local'])
        if(mode==='cancel'){
          await evalJS('vaultLater.click()')
          await wait('!vaultWelcome.open && !vaultReminder.hidden && localStorage.vaultFolderPrompt==="seen"')
          await open(2)
          await wait('!vaultReminder.hidden&&vaultOpen.dataset.state==="off"')
          assert.equal(await evalJS('vaultWelcome.open'),false)
          await evalJS('vaultReminder.click()')
          await wait('vaultWelcome.open')
        }else assert.equal(await evalJS('vaultMessage.dataset.error'), 'true')
      }
    }
    assert.deepEqual(errors,[])
    console.log('PASS',mode,lang,width)
  })
}
