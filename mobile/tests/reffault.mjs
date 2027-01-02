import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
const root=process.argv[2]
assert.ok(!root||root==='a'||root==='candidate')
const {withChrome}=await import(root?'./'+root+'/mobile/tests/chrome.mjs':'./chrome.mjs')
await withChrome(async ({url,send,evalJS,errors})=>{
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:810,mobile:true,deviceScaleFactor:1})
  await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+shim+')()'})
  const call=(fn,...args)=>evalJS('('+fn+')(...'+JSON.stringify(args)+')')
  async function open(stage){
    await send('Page.navigate',{url:url+'?stage='+stage})
    for(let i=0;i<200;i++){
      assert.deepEqual(errors,[])
      if(await evalJS("location.search==='?stage="+stage+"'&&document.body?.dataset.ready")){
        await call(setup)
        return
      }
      await sleep(20)
    }
    throw Error('page not ready '+stage)
  }
  await open(1)
  console.log('INTERRUPTION',await call(interruption))
  await open(1)
  console.log('RESUME',await call(resume))
  await open(2)
  console.log('RESTORE_FAIL',await call(restoreFault))
  await open(2)
  console.log('RESTORE_RETRY',await call(restoreRetry))
  assert.deepEqual(errors,[])
  console.log('REFERENCE_INTERRUPTION_OK')
})
function shim(){
  const prefix=location.search+'-'
  const orig=indexedDB.open.bind(indexedDB)
  indexedDB.open=(name,...args)=>orig(prefix+name,...args)
}
async function setup(){
  const store=await import('./gallery-store.js')
  const check=(ok,label)=>{if(!ok)throw Error(label)}
  const pause=ms=>new Promise(r=>setTimeout(r,ms))
  const until=async(test,label)=>{
    for(let i=0;i<130;i++){if(await test())return;await pause(25)}
    throw Error('timeout: '+label)
  }
  const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)]
  const menu=()=>all('#refOptions .reference-card')
  const grid=()=>all('#refGrid .reference-card')
  const titles=()=>grid().map(card=>card.querySelector('b').textContent)
  const favorite=i=>menu()[i].querySelector('[data-ref-action=star]').click()
  const toggle=i=>menu()[i].querySelector('[data-ref-action=pause]').click()
  const data=async blob=>{
    const bytes=new Uint8Array(await blob.arrayBuffer())
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
  }
  const result=q=>new Promise((ok,err)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>err(q.error)})
  const records=async()=>{
    const db=await result(indexedDB.open('NovelAI-Shang-References'))
    const tx=db.transaction(['refs','blobs'])
    const rows=await result(tx.objectStore('refs').getAll())
    const refs=[]
    for(const row of rows) {
      const blob=await result(db.transaction('blobs').objectStore('blobs').get(row.id))
      refs.push({...row,actualHash:blob instanceof Blob?await data(blob):blob.hash,mime:blob.type,
        external:!(blob instanceof Blob),vault:blob.vault,thumbSize:row.thumb?.size})
    }
    db.close()
    return refs
  }
  const photo=async(name,color,type='image/png')=>{
    const cv=document.createElement('canvas')
    cv.width=240;cv.height=188
    const ctx=cv.getContext('2d')
    ctx.fillStyle=color;ctx.fillRect(0,0,240,188);ctx.fillStyle='#fff';ctx.fillRect(33,17,60,60)
    const blob=await new Promise(ok=>cv.toBlob(ok,type))
    return new File([blob],name,{type})
  }
  const add=async list=>{
    const before=menu().length
    const files=new DataTransfer()
    for(const file of list)files.items.add(file)
    $('#refImage').files=files.files
    $('#refImage').dispatchEvent(new Event('change'))
    await until(()=>menu().length===before+list.length,'attach images')
  }
  const id='00000000-0000-4000-8000-000000000001'
  const events=[],ops=[]
  const idx=()=>JSON.parse(sessionStorage.index)
  const saved=()=>idx().collections?.references
  const err=code=>{throw Object.assign(Error(code),{code})}
  const count=op=>ops.filter(item=>item.op===op).length
  const bridge=async(op,arg)=>{
    ops.push({op,hash:arg.hash})
    if(window.failAt===op)err('io')
    if(op==='status')return {linked:sessionStorage.linked==='1',id}
    if(op==='choose'){sessionStorage.linked='1';return {id}}
    check(arg.id===id,'unexpected directory')
    if(op==='load')return sessionStorage.index?{index:sessionStorage.index}:err('missing')
    if(op==='put'){
      const bytes=Uint8Array.from(atob(arg.data),c=>c.charCodeAt(0))
      check(await data(new Blob([bytes]))===arg.hash,'put checksum')
      sessionStorage[arg.hash]=arg.data
      return {ok:true}
    }
    if(op==='get'){
      if(window.onGet)await window.onGet()
      const raw=sessionStorage[arg.hash]
      if(!raw)err('missing')
      return {data:window.damage?'z'+raw.slice(1):raw}
    }
    if(op==='commit'){sessionStorage.index=arg.index;if(window.failAt==='after')err('io');return {ok:true}}
    throw Error(op)
  }
  const start=()=>store.connectVault(bridge,state=>events.push(state))
  const act=action=>store.vaultAction(action)
  const expect=async(task,code)=>{
    const error=await task.then(()=>'success',e=>e.code)
    check(error===code,'wanted '+code+', got '+error)
  }
  const exported=async()=>{
    let list
    const prior=window.ShangAndroid
    window.ShangAndroid={
      exportJsonAsync(id,name,base64){
        check(name==='SHANG-references.json','wrong export')
        list=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base64),c=>c.charCodeAt(0))))
        window.__shangActionCallback(id,JSON.stringify({ok:true}))
      }
    }
    try {
      $('#refExport').click()
      await until(()=>list,'read actual source via export')
      check(list.length===2,'export favorites only')
      for(const item of list){
        check(item.image.startsWith('data:image/png;base64,'),'source MIME')
        const raw=item.image.split(',')[1]
        check(raw===sessionStorage[sessionStorage.first],'byte for byte export')
        const bytes=Uint8Array.from(atob(raw),x=>x.charCodeAt(0))
        check(await data(new Blob([bytes]))===sessionStorage.first,'actual checksum')
      }
    } finally {
      if(prior)window.ShangAndroid=prior;else delete window.ShangAndroid
    }
    return list
  }
  const validate=async(stage,restored)=>{
    const local=await records()
    const fav=local.filter(row=>row.favorite).sort((a,b)=>a.used-b.used)
    check(fav.length===2 && local.length===(restored?2:3),stage+' counts')
    const expected=JSON.parse(sessionStorage.expected)
    for(let i=0;i<2;i++){
      const row=fav[i]
      check(row.external && row.vault===id && row.thumbSize>0 && row.actualHash===sessionStorage.first,stage+' original pointer')
      for (const key of ['id','title','type','strength','fidelity','enabled','used']){
        check(row[key]===expected[i][key],stage+' '+key+' differs')
      }
      if(restored)check(!row.slot,stage+' auto mounted')
    }
    check(JSON.stringify(titles())===sessionStorage.order,stage+' changed saved order: '+JSON.stringify(titles()))
    if(restored)check(menu().length===0 && $('#refOptions').hidden,stage+' active references')
    const list=await exported()
    check(list.find(row=>row.title==='A.png').strength===.61,stage+' exported strength')
    return {stars:fav.length,order:titles(),mounted:menu().length,export:'byte-identical'}
  }
  const reset=()=>{sessionStorage.linked='0';sessionStorage.index=sessionStorage.clean}
  Object.assign(window,{$,all,check,pause,until,store,menu,grid,titles,favorite,toggle,data,records,photo,add,events,ops,idx,saved,count,start,act,expect,reset,exported,validate})
  $('nav [data-page=palette]').click()
  $('[data-source=references]').click()
  $('[data-ref-source=saved]').click()
}
async function interruption(){
  await start()
  await act('new')
  const f=await photo('protected.png','#3872af')
  sessionStorage.expectedHash=await data(f)
  const noChange=sessionStorage.index
  await add([f])
  window.failAt='put'
  favorite(0)
  await until(()=>events.at(-1)?.error==='io','failed put')
  check(!(await records())[0].external && sessionStorage.index===noChange,'put lost original')
  window.failAt='commit'
  await expect(act('sync'),'io')
  check(!(await records())[0].external && sessionStorage.index===noChange,'commit lost original')
  window.failAt='after'
  await expect(act('sync'),'io')
  check(!(await records())[0].external && saved()?.length===1,'postcommit interrupted')
  return 'original bytes retained at put, commit and postcommit interruption'
}
async function resume(){
  await start()
  const rows=await records()
  check(rows.length===1&&rows[0].external&&rows[0].actualHash===sessionStorage.expectedHash,'migration not resumed')
  check(events.at(-1)?.state==='ready','resume not ready')
  sessionStorage.linked='0'
  sessionStorage.clean=sessionStorage.index
  return 'reopen finished pending migration'
}
async function restoreFault(){
  await start()
  const original=IDBObjectStore.prototype.add
  IDBObjectStore.prototype.add=function(...args){
    const request=original.apply(this,args)
    if(this.name==='blobs'&&this.transaction.db.name.endsWith('-References'))original.apply(this,args)
    return request
  }
  const result=await act('restore').then(()=>'',e=>e.name)
  IDBObjectStore.prototype.add=original
  check(result==='ConstraintError','missing injected fault: '+result)
  check((await records()).length===0,'metadata partially restored')
  check(count('commit')===0&&sessionStorage.index===sessionStorage.clean,'damaged index')
  return 'atomic abort preserved index and refs'
}
async function restoreRetry(){
  await start()
  const rows=await records()
  check(rows.length===1&&rows[0].external&&!rows[0].slot&&rows[0].actualHash===sessionStorage.expectedHash,'restore not resumed')
  check(events.at(-1)?.state==='ready'&&grid().length===1&&count('commit')===0,'recovery state')
  return 'reopen recovered without index write or auto-mount'
}
