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
  const first=await call(fixture)
  console.log('PROBE',JSON.stringify(first))
  assert.deepEqual(errors,[])
  assert.deepEqual([first.local,first.favorites,first.recentOnly],[3,2,1])
  if(root==='a'||process.argv.includes('--probe'))return
  assert.equal(first.protected,2)
  console.log('EDIT',await call(edit))
  await open(2)
  console.log('RESTORE',await call(restore))
  await open(2)
  console.log('REOPEN',await call(reopen))
  await open(3)
  console.log('CORRUPT',await call(corrupt))
  await open(4)
  console.log('OLD_INDEX',await call(legacy))
  await open(5)
  console.log('CONFLICT',await call(conflict))
  assert.deepEqual(errors,[])
  console.log('REFERENCE_REGRESSION_OK')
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
    if(op==='commit'){sessionStorage.index=arg.index;return {ok:true}}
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
async function fixture(){
  await start()
  localStorage.setItem('accountTestOnly','account-is-not-a-reference')
  localStorage.draft=JSON.stringify({prompt:'draft-is-not-a-reference'})
  await act('new')
  const first=await photo('A.png','#5393cc')
  const second=new File([first],'B.png',{type:first.type})
  const transient=await photo('recent-only.jpg','#be7733','image/jpeg')
  sessionStorage.first=await data(first)
  sessionStorage.transient=await data(transient)
  await add([first,second,transient])
  favorite(0)
  await until(()=>grid().length===1,'first star')
  favorite(1)
  await until(()=>grid().length===2,'second star')
  await pause(800)
  const initial=await records()
  check(initial.filter(row=>row.actualHash===sessionStorage.first).length===2,'source duplicate')
  check(initial.filter(row=>row.actualHash===sessionStorage.transient).length===1,'source transient')
  return {local:initial.length,favorites:initial.filter(row=>row.favorite).length,
    recentOnly:initial.filter(row=>!row.favorite && row.used).length,protected:saved()?.length??null,puts:count('put')}
}
async function edit(){
  check(!/(?:recent-only|account-is-not|draft-is-not|data:image|base64)/.test(sessionStorage.index),'private material in index')
  check(!ops.some(item=>item.op==='put' && item.hash===sessionStorage.transient),'recent photo exported')
  check(count('put')===1 && saved().every(r=>r.hash===sessionStorage.first),'same content not deduped')
  const set=(i,key,value)=>{
    const field=menu()[i].querySelector('.ref-'+key)
    field.value=value
    field.dispatchEvent(new Event('input',{bubbles:true}))
  }
  menu()[0].querySelector('[data-value=style]').click()
  menu()[1].querySelector('[data-value=character]').click()
  set(0,'strength',.61)
  set(0,'fidelity',.47)
  set(1,'strength',.78)
  set(1,'fidelity',0)
  toggle(0)
  await until(()=>saved().some(r=>r.title==='A.png'&&r.type==='style'&&r.strength===.61&&r.fidelity===.47&&!r.enabled)
    &&saved().some(r=>r.title==='B.png'&&r.type==='character'&&r.strength===.78&&r.fidelity===0),'parameter metadata update')
  check(count('put')===1,'parameter edit should not write duplicate originals')
  favorite(1)
  await until(()=>grid().length===1 && saved().length===1,'unstar')
  check(saved()[0].title==='A.png','wrong unstar')
  check((await records()).some(row=>row.title==='B.png'&&!row.favorite&&row.actualHash===sessionStorage.first),'unstar lost recent photo')
  favorite(1)
  await until(()=>grid().length===2 && saved().length===2,'restar')
  const rows=(await records()).filter(row=>row.favorite).sort((a,b)=>a.used-b.used)
  sessionStorage.expected=JSON.stringify(rows.map(({id,title,type,strength,fidelity,enabled,used})=>({id,title,type,strength,fidelity,enabled,used})))
  sessionStorage.order=JSON.stringify(titles())
  const report=await validate('edit',false)
  const current=saved()
  check(new Set(current.map(r=>r.id)).size===2 && current.every(r=>r.hash===sessionStorage.first),'independent IDs')
  check(current.every(r=>r.size>0&&r.mime==='image/png'),'stored hash metadata')
  check(!sessionStorage[sessionStorage.transient] && !sessionStorage.index.includes(sessionStorage.transient),'private original escaped')
  const recent=(await records()).find(r=>r.title==='recent-only.jpg')
  check(recent&&!recent.external,'transient should remain local')
  sessionStorage.clean=sessionStorage.index
  reset()
  return {...report,distinctPayloads:new Set(ops.filter(r=>r.op==='put').map(r=>r.hash)).size,uploads:count('put')}
}
async function restore(){
  await start()
  await act('restore')
  const report=await validate('restore',true)
  check(events.at(-1).state==='ready','restore ready')
  check(!count('commit') && !count('put'),'restore wrote originals or index')
  return report
}
async function reopen(){
  await start()
  const report=await validate('reopen',true)
  check(count('put')===0,'reopen rewrote originals')
  const prior=sessionStorage.index
  sessionStorage.index+=' '
  await expect(act('sync'),'mismatch')
  check(sessionStorage.index===prior+' ','conflicting index overwritten')
  reset()
  return {...report,conflict:'not overwritten'}
}
async function corrupt(){
  await start()
  window.damage=true
  await expect(act('restore'),'corrupt')
  window.damage=false
  check((await records()).length===0,'bad original partially restored')
  const index=idx()
  index.collections.references[0].strength=42
  sessionStorage.index=JSON.stringify(index)
  await expect(act('restore'),'corrupt')
  check((await records()).length===0,'illegal strength partially restored')
  check(!count('commit'),'failure wrote index')
  reset()
  return 'rejected damaged bytes and invalid strength'
}
async function legacy(){
  const index=idx()
  delete index.collections.references
  sessionStorage.index=JSON.stringify(index)
  await start()
  await act('restore')
  check(events.at(-1).state==='ready' && (await records()).length===0,'older index without references')
  await add([await photo('first-after-upgrade.png','#f06050')])
  favorite(0)
  await until(()=>saved()?.length===1,'upgrade on first star')
  check(saved()[0].title==='first-after-upgrade.png','incorrect upgrade')
  reset()
  return 'old index restored, new favorite synced'
}
async function conflict(){
  await start()
  window.onGet=async()=>{
    window.onGet=null
    await add([await photo('new-on-device.png','#ff4060')])
    favorite(0)
    await until(()=>grid().length===1,'concurrent star')
  }
  await expect(act('restore'),'nonempty')
  const local=await records()
  check(local.length===1 && local[0].title==='new-on-device.png' && !local[0].external,'concurrent favorite lost')
  const before=count('choose')
  await expect(act('restore'),'nonempty')
  check(count('choose')===before,'opened picker with local favorites')
  check(sessionStorage.index===sessionStorage.clean && !count('commit'),'overwrote original index')
  return 'exclusive restore checked before chooser and after concurrent save'
}
