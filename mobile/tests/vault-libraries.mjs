import {withChrome} from './chrome.mjs'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
await withChrome(async ({url,send,evalJS,errors})=>{
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:800,mobile:true,deviceScaleFactor:1})
  await send('Page.addScriptToEvaluateOnNewDocument',{source:"("+shim+")()"})
  const call=(fn,...args)=>evalJS('('+fn+')(...'+JSON.stringify(args)+')')
  async function open(step) {
    await send('Page.navigate',{url:url+'?stage='+step})
    for(let i=0;i<200;i++){
      assert.deepEqual(errors,[])
      if(await evalJS("location.search==='?stage="+step+"' && document.body?.dataset.ready")){
        await call(install)
        return
      }
      await sleep(25)
    }
    throw Error('not ready '+step)
  }
  await open(1)
  console.log('sync',await call(create))
  assert.deepEqual(errors,[])
  await open(2)
  console.log('restore fault',await call(faults))
  assert.deepEqual(errors,[])
  await open(2)
  console.log('resume',await call(resumed))
  assert.deepEqual(errors,[])
  await open(3)
  console.log('v1',await call(legacy))
  assert.deepEqual(errors,[])
  await open(4)
  console.log('race',await call(race))
  assert.deepEqual(errors,[])
  console.log('ARTIST_PROMPT_VAULT_OK')
})
function shim(){
  const prefix=location.search+'-'
  const open=indexedDB.open.bind(indexedDB)
  indexedDB.open=(name,...args)=>open(prefix+name,...args)
  window.confirm=()=>true
}
async function install(){
  const d=await import('./gallery-store.js')
  const $=id=>document.getElementById(id), click=selector=>document.querySelector(selector).click()
  const check=(x,label)=>{if(!x)throw Error(label)}
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const until=async (test,label)=>{for(let i=0;i<100;i++) {if(test())return; await wait(25)} throw Error(label)}
  const events=[],ops=[],id='00000000-0000-4000-8000-000000000001'
  const idx=()=>JSON.parse(sessionStorage.index)
  const fail=code=>{throw Object.assign(Error(code),{code})}
  const bridge=async(op,payload)=>{
    ops.push(op)
    if(op==='status')return {linked:sessionStorage.linked==='1',id}
    if(op==='choose'){sessionStorage.linked='1';return {id}}
    check(id===payload.id,'vault match')
    if(op==='load'){if(!sessionStorage.index)fail('missing');return {index:sessionStorage.index}}
    if(op==='put'){sessionStorage[payload.hash]=payload.data;return {}}
    if(op==='get'){
      if(window.onGet)await window.onGet()
      const data=sessionStorage[payload.hash]
      return {data:window.tamper?'z'+data.slice(1):data}
    }
    if(op==='commit'){sessionStorage.index=payload.index;return {}}
    throw Error(op)
  }
  const expect=async(p,code)=>{
    const got=await p.then(()=>'',e=>e?.code)
    check(got===code,'error: expected '+code+', got '+got)
  }
  const read=async name=>{
    const req=indexedDB.open('NovelAI-Shang-'+(name==='artists'?'Artists':'Prompts'))
    const result=q=>new Promise((ok,err)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>err(q.error)})
    const db=await result(req)
    const rows=await result(db.transaction(name).objectStore(name).getAll())
    db.close()
    return rows
  }
  const start=()=>d.connectVault(bridge,s=>events.push(s))
  const checkCounts=(a,p)=>{
    const e=events.at(-1)
    check(e.state==='ready' && e.artistCount===a && e.promptCount===p,'wrong summary '+JSON.stringify(e))
  }
  const count=op=>ops.filter(o=>o===op).length
  Object.assign(window,{d,$,click,check,wait,until,events,ops,idx,expect,read,start,checkCounts,count})
}
async function create(){
  await start()
  localStorage.setItem('test-only-key','fake-secret')
  const {syncCloudArtists}=await import('./artist-store.js')
  await syncCloudArtists([{id:42,name:'remote-only',prompt:'not-local'}],1,'private-site')
  const canvas=document.createElement('canvas')
  const cover=canvas.toDataURL('image/png')
  const item={name:'Forest',category:'style',favorite:true,text:'forest',prompt:'artist:pine',negative:'snow',
    characters:[{name:'Pine',prompt:'green',negative:'gray',x:.4,y:.8,token:'fake-secret'}],
    sourceKey:'codex:external/item.jpg',apiKey:'fake-secret',cover}
  const file=new File([JSON.stringify([item])],'styles.json',{type:'application/json'})
  const files=new DataTransfer()
  files.items.add(file);$('artistImport').files=files.files
  await $('artistImport').onchange({target:$('artistImport')})
  click('#promptNew')
  $('promptTitle').value='Sea'
  $('promptPositive').value='waves'
  $('promptNegative').value='car'
  $('promptStar').checked=true
  click('#promptRoleAdd')
  for(const [key,value] of Object.entries({name:'Bird',prompt:'crane',negative:'crow',x:0,y:.7})){
    const el=document.querySelector('[data-role-field='+key+']')
    el.value=value
    el.dispatchEvent(new Event('input',{bubbles:true}))
  }
  click('#promptSave')
  await until(()=>!$('promptEditor').open,'save prompt')
  await expect(d.vaultAction('restore'),'nonempty')
  check(!count('choose'),'should not choose')
  await d.vaultAction('new')
  checkCounts(1,1)
  check(!/(?:base64|fake-secret|sourceKey|private-site|remote-only|not-local|codex:)/.test(sessionStorage.index),'private field')
  const first=idx().collections
  check(first.artists[0].cover.hash && first.prompts[0].characters[0].x===0,'metadata')
  check(count('put')===1,'cover upload')
  click('#artistGrid [data-action=edit]')
  $('artistName').value='Edited'
  $('artistPrompt').value='artist:pine, glow'
  click('#artistSave')
  await until(()=>!$('artistEditor').open,'edit artist')
  click('[data-prompt-action=edit]')
  $('promptTitle').value='Tide'
  $('promptPositive').value='waves and sun'
  click('#promptSave')
  await until(()=>idx().collections.prompts[0].title==='Tide','auto save')
  check(idx().collections.artists[0].name==='Edited','auto artist')
  click('#artistGrid [data-action=favorite]')
  click('[data-prompt-action=favorite]')
  await until(()=>!idx().collections.artists[0].favorite && !idx().collections.prompts[0].favorite,'unstar')
  click('#artistGrid [data-action=favorite]')
  click('[data-prompt-action=favorite]')
  await until(()=>idx().collections.artists[0].favorite && idx().collections.prompts[0].favorite,'restar')
  click('[data-prompt-action=copy]')
  await until(()=>idx().collections.prompts.length===2,'copy')
  click('[data-prompt-action=delete]')
  await until(()=>idx().collections.prompts.length===1,'delete')
  check(count('put')===1,'cover reuploaded')
  const prior=count('commit')
  await syncCloudArtists([{id:43,name:'other-remote',prompt:'not-local'}],2,'private-site')
  await wait(500)
  check(count('commit')===prior,'cloud triggered a write')
  sessionStorage.pristine=sessionStorage.index
  sessionStorage.linked='0'
  return {artists:1,prompts:1,put:count('put'),commits:prior,private:'excluded'}
}
async function faults(){
  await start()
  const invalid=idx()
  invalid.collections.artists.push(invalid.collections.artists[0])
  sessionStorage.index=JSON.stringify(invalid)
  await expect(d.vaultAction('restore'),'corrupt')
  sessionStorage.index=sessionStorage.pristine
  window.tamper=true
  await expect(d.vaultAction('restore'),'corrupt')
  window.tamper=false
  check(!(await read('artists')).length && !(await read('prompts')).length,'partial before validation')
  const add=IDBObjectStore.prototype.add
  IDBObjectStore.prototype.add=function(row){
    const req=add.call(this,row)
    if(this.name==='prompts')add.call(this,row)
    return req
  }
  const error=await d.vaultAction('restore').then(()=>'',e=>e.name)
  IDBObjectStore.prototype.add=add
  check(error==='ConstraintError','expected simulated interruption '+error)
  check((await read('artists')).length===1 && !(await read('prompts')).length,'staged interruption')
  check(count('commit')===0 && sessionStorage.pristine===sessionStorage.index,'partial commit')
  return {fault:'duplicate prompt insert',state:events.at(-1)}
}
async function resumed(){
  await start()
  checkCounts(1,1)
  const a=(await read('artists'))[0],p=(await read('prompts'))[0]
  check(a.name==='Edited' && a.favorite && a.category==='style' && a.prompt==='artist:pine, glow' && a.characters[0].x===.4,'artist')
  check(a.cover.startsWith('data:image/png;base64,') && !a.sourceKey,'cover')
  check(p.title==='Tide' && p.favorite && p.prompt==='waves and sun' && p.negative==='car' && p.characters[0].y===.7,'prompt')
  check(document.querySelector('#artistGrid strong').textContent==='Edited' && document.querySelector('#promptGrid strong').textContent==='Tide','visible UI refresh')
  check(count('commit')===0 && count('put')===0,'retry rewrote index')
  sessionStorage.linked='0'
  return {recovered:true,artist:a.name,prompt:p.title,ui:true,commits:count('commit')}
}
async function legacy(){
  const old=idx()
  delete old.collections
  sessionStorage.index=JSON.stringify(old)
  await start()
  await d.vaultAction('restore')
  checkCounts(0,0)
  click('#artistNew')
  $('artistName').value='Dawn'
  $('artistPrompt').value='sunlight'
  click('#artistSave')
  await until(()=>idx().collections?.artists.length===1,'auto create')
  checkCounts(1,0)
  click('#artistGrid [data-action=edit]')
  click('#artistDelete');click('#artistDelete')
  await until(()=>idx().collections.artists.length===0,'auto delete')
  checkCounts(0,0)
  sessionStorage.index=sessionStorage.pristine
  sessionStorage.linked='0'
  return {legacy:true,addDelete:true}
}
async function race(){
  await start()
  window.onGet=async()=>{
    click('#promptNew')
    $('promptTitle').value='Never overwrite'
    $('promptPositive').value='keep'
    click('#promptSave')
    await until(()=>!$('promptEditor').open,'local race')
  }
  await expect(d.vaultAction('restore'),'nonempty')
  check(!(await read('artists')).length && (await read('prompts'))[0].title==='Never overwrite','race clobbered data')
  return {race:'preserved'}
}
