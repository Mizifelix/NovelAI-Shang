import { withChrome } from './chrome.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
await withChrome(async ({url,send,evalJS,errors})=>{
  await send('Page.addScriptToEvaluateOnNewDocument',{source:"document.addEventListener('DOMContentLoaded',()=>document.head.append(Object.assign(document.createElement('link'),{rel:'icon',href:'data:,'})))"})
  await send('Page.navigate',{url:url.replace('index.html','gallery-store.js')})
  for(let i=0;i<100 && !await evalJS('location.pathname === "/gallery-store.js" && document.readyState === "complete"'); i++) await sleep(20)
  console.log(JSON.stringify(await evalJS('('+test+')()')))
  assert.deepEqual(errors, [])
})
async function test(){
  const check=(x,msg)=>{if(!x)throw new Error(msg)}
  const delay=ms=>new Promise(r=>setTimeout(r,ms))
  const raw=async (id)=>{
    const req=indexedDB.open('NovelAI-Shang',3)
    const result=q=>new Promise((ok,err)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>err(q.error)})
    const db=await result(req)
    const row=await result(db.transaction('blobs').objectStore('blobs').get(id))
    db.close()
    return row
  }
  let d=await import('./gallery-store.js')
  const canvas=document.createElement('canvas')
  canvas.width=380;canvas.height=200
  const png=await new Promise(r=>canvas.toBlob(r))
  const webp=await new Promise(r=>canvas.toBlob(r,'image/webp'))
  const a=await d.addImage(png,'one',{prompt:'花园',seed:21,characters:[{name:'test',x:.25,y:.6,prompt:'trees'}],apiKey:'test-not-a-key'})
  const b=await d.addImage(webp,'two',{negative:'cloud'})
  await d.createFolder('empty')
  await d.batchImages([a.id],{folder:'flowers',favorite:true})
  localStorage.galleryCols='3'
  localStorage.gallerySort='name'
  localStorage.currentImageId=String(b.id)
  localStorage.galleryFolderOrder='["flowers","empty"]'
  check((await d.getImage(a.id)).favorite && (await raw(a.id)).blob.size===png.size,'baseline')
  const report={ids:await d.matchingIds(),png:png.size,webp:webp.size,vault:typeof d.connectVault}
  if(!d.connectVault)return report

  const vault='00000000-0000-4000-a001-000000000001'
  const files=new Map(),ops=[],events=[]
  const fail=code=>{throw Object.assign(new Error(code),{code})}
  let cancel=true, connected=false, permission=true, failCommit=true, failPut=false, badRead=false, fixture='', crash=false, race=false, raceInstall=false, chooseOther=false
  const state=s=>events.push(s)
  const call=async (op,payload)=>{
    ops.push(op)
    if(op==='status') {
      if(!permission)fail('permission')
      return connected?{linked:true,id:vault}:{linked:false}
    }
    if(op==='choose'){
      if(cancel)fail('cancelled')
      connected=true
      check(payload.mode!=='relink'||payload.expected===vault,'relink should require original id')
      return {id:chooseOther?'different':vault}
    }
    if(!permission)fail('permission')
    check(payload.id===vault,'vault id')
    if(op==='load')return fixture?{index:fixture}:fail('missing')
    if(op==='put') {
      if(failPut)fail('io')
      const digest=await crypto.subtle.digest('SHA-256',Uint8Array.from(atob(payload.data),c=>c.charCodeAt(0)))
      check(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')===payload.hash,'hash')
      files.set(payload.hash,payload.data)
      return {ok:true}
    }
    if(op==='commit'){
      if(failCommit)fail('io')
      const index=JSON.parse(payload.index)
      check(index.version===1 && index.id===vault && !/test-not-a-key|thumb|apiKey|data:image/.test(payload.index),'metadata contains secret or thumb')
      check(index.images.every(image=>files.has(image.hash)),'commit before put')
      fixture=payload.index
      if(crash){crash=false;fail('io')}
      if(race){
        race=false
        const late=index.images.at(-1)
        await d.deleteImage(late.id)
      }
      return {ok:true}
    }
    if(op==='get'){
      if(raceInstall){raceInstall=false;await d.createFolder('concurrent')}
      const raw=files.get(payload.hash)
      return {data:badRead?'z'+raw.slice(1):raw}
    }
    throw new Error('unexpected '+op)
  }
  const expected=async(p,code)=>{
    let caught=null
    try{await p}catch(e){caught=e.code}
    check(caught===code,'expected '+code+', got '+caught)
    check(events.at(-1).error===code,'state missing '+code)
  }
  const reopen=async ()=>{
    d=await import('./gallery-store.js?round='+crypto.randomUUID())
    await d.connectVault(call,state)
  }
  const fresh=async ()=>{
    // Temporary CDP test profile is created per execution; discard only that profile's test DB.
    await new Promise((resolve,reject)=>{
      const request=indexedDB.deleteDatabase('NovelAI-Shang')
      request.onsuccess=resolve
      request.onerror=reject
    })
    localStorage.clear()
    await reopen()
    check(events.at(-1).error==='mismatch','missing binding overwrote existing SAF')
  }
  await d.connectVault(call,state)
  check(events.at(-1).state==='off' && ops.length===1,'off')
  check(!events.at(-1).bound,'off bound')
  const cancelResult=await d.vaultAction('new').then(()=>'',e=>e.code)
  check(cancelResult==='cancelled' && events.at(-1).state==='off' && !events.at(-1).bound,'cancelled')
  cancel=false
  const beforeChoose=ops.length
  await expected(d.vaultAction('restore'),'nonempty')
  check(ops.length===beforeChoose,'nonempty should not launch picker')
  await expected(d.vaultAction('new'),'io')
  check((await raw(a.id)).blob.size===png.size && !fixture,'failed commit swapped originals')
  check(events.at(-1).bound,'post-bind commit failure should still be bound')
  report.failedCommit='local intact'
  failCommit=false
  crash=true
  await expected(d.vaultAction('sync'),'io')
  check((await raw(a.id)).blob.size===png.size && fixture,'interruption after commit should retain local bytes')
  await reopen()
  check(events.at(-1).state==='ready' && files.size===2,'relaunch did not resume: '+JSON.stringify(events))
  check(!(await raw(a.id)).blob && !(await raw(b.id)).blob,'duplicate local bytes')
  check((await d.getImageBlob(a.id)).size===png.size && (await d.getImageBlob(b.id)).type==='image/webp','file download')
  const index=()=>JSON.parse(fixture)
  const getImage=id=>index().images.find(x=>x.id===id)
  check(index().order.join(',')==='flowers,empty'&&getImage(a.id).favorite && getImage(a.id).params.characters[0].x===.25,'initial metadata')
  const count=op=>ops.filter(x=>x===op).length
  const commits=count('commit'), puts=count('put')
  await d.vaultAction('sync')
  check(count('commit')===commits && count('put')===puts,'no-op should not write')
  report.resume='success after commit, duplicate bytes removed'
  await d.changeFolder('flowers','garden')
  localStorage.galleryFolderOrder='["empty","garden"]'
  d.vaultChanged()
  await d.saveImage({...await d.getImage(a.id),title:'renamed'})
  await d.batchImages([b.id],{folder:'garden',favorite:true})
  await delay(700)
  check(getImage(a.id).title==='renamed' && getImage(b.id).folder==='garden'&&getImage(b.id).favorite,'incremental')
  check(count('commit')===commits+1 && count('put')===puts,'metadata change should not upload files')
  report.edit='automatic, no upload'
  const saved=await d.getImage(a.id)
  await d.deleteImage(a.id)
  await d.vaultAction('sync')
  check(!getImage(a.id)&&files.size===2,'deletion should not destroy originals')
  await d.restoreImage(saved,png)
  await d.vaultAction('sync')
  check(getImage(a.id).title==='renamed' && !(await raw(a.id)).blob,'undo')
  report.deleteUndo='OK'
  const c=await d.addImage(png,'three',{seed:8})
  failPut=true
  await delay(700)
  check((await raw(c.id)).blob.size===png.size && events.at(-1).error==='io','new import failure fallback')
  failPut=false
  race=true
  await d.vaultAction('sync')
  check(!(await raw(c.id))&&!getImage(c.id),'concurrent delete resurrected')
  report.deleteDuringCommit='not resurrected'
  permission=false
  await reopen()
  check(events.at(-1).state==='disconnected' && events.at(-1).bound,'permission')
  await expected(d.getImageBlob(b.id),'permission')
  const backup=fixture
  await d.batchImages([a.id],{favorite:false})
  await delay(500)
  check(fixture===backup,'lost permission changed index')
  permission=true;chooseOther=true
  await expected(d.vaultAction('relink'),'mismatch')
  chooseOther=false
  await d.vaultAction('relink')
  check(!getImage(a.id).favorite && (await d.getImageBlob(b.id)).type==='image/webp','relink failed')
  const before=fixture
  fixture+=' '
  await expected(d.vaultAction('sync'),'mismatch')
  check(fixture===before+' ','concurrent sync overwritten')
  fixture=before
  report.relink='rejected mismatch, applied edits'
  await fresh()
  await expected(d.vaultAction('relink'),'missing')
  badRead=true
  await expected(d.vaultAction('restore'),'corrupt')
  badRead=false
  check((await d.matchingIds()).length===0 && !events.at(-1).bound,'partial restore')
  raceInstall=true
  await expected(d.vaultAction('restore'),'nonempty')
  check((await d.matchingIds()).length===0 && (await d.listFolders()).has('concurrent'),'concurrent import overwritten')
  await fresh()
  const bad=index()
  bad.galleryCols='999'
  fixture=JSON.stringify(bad)
  await expected(d.vaultAction('restore'),'corrupt')
  fixture=before
  await d.vaultAction('restore')
  check(events.at(-1).state==='ready' && events.at(-1).bound,'restore not ready')
  check((await d.matchingIds()).join(',')==='1,2','ids')
  check((await d.getImage(a.id)).thumb.type==='image/webp' && (await d.getImage(b.id)).thumb.size>0,'thumb')
  check((await d.getImage(b.id)).favorite && (await d.getImage(a.id)).params.characters[0].y===.6 && (await d.getImage(a.id)).created===a.created,'params')
  check((await d.listFolders()).get('empty')===0 && (await d.listFolders()).get('garden')===2,'folders')
  check(localStorage.galleryCols==='3' && localStorage.gallerySort==='name' && localStorage.galleryFolderOrder==='["empty","garden"]' && localStorage.currentImageId==='2','preferences')
  check((await d.getImageBlob(b.id)).type==='image/webp' && !(await raw(b.id)).blob,'webp')
  await expected(d.vaultAction('restore'),'nonempty')
  await expected(d.vaultAction('new'),'exists')
  report.restore='empty gallery only, preserve IDs, dates, thumbs, favorites, params, empty folders, order, columns, sort, current image'
  const e=await d.addImage(png,'last',{seed:7})
  await delay(700)
  check(e.id>2 && getImage(e.id).params.seed===7 && !(await raw(e.id)).blob,'auto sync after restore')
  report.lastId=e.id
  return report
}
