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
  const canvas=document.createElement('canvas')
  canvas.width=380;canvas.height=200
  const ctx=canvas.getContext('2d')
  const pixels = ctx.createImageData(canvas.width,canvas.height)
  for(let i=0;i<pixels.data.length;i+=16384)crypto.getRandomValues(pixels.data.subarray(i,i+16384))
  ctx.putImageData(pixels,0,0)
  const png=await new Promise(r=>canvas.toBlob(r))
  const webp=await new Promise(r=>canvas.toBlob(r,'image/webp'))
  check(png.size>24576,'need multi-block PNG')
  const old=indexedDB.open('NovelAI-Shang',1)
  old.onupgradeneeded=()=>old.result.createObjectStore('images',{keyPath:'id',autoIncrement:true}).add({
    id:42,blob:png,thumb:webp,title:'v1',params:{prompt:'sky',seed:0,noise:0.13,strength:0.17,
      apiToken:'do-not-store',characters:[{x:.35,y:.56,name:'person',secret:'do-not-store'}]},
    folder:'archive',width:380,height:200,favorite:true,created:321
  })
  await new Promise((ok,err)=>{old.onsuccess=()=>{old.result.close();ok()};old.onerror=()=>err(old.error)})
  let d=await import('./gallery-store.js')
  const original=(await d.listImages())[0]
  check(original.id===42 && original.params.seed===0 && (await raw(42)).blob.size===png.size,'v1')
  for(let i=0;i<34;i++)await d.addImage(png,'test'+i,{seed:i})
  const id='00000000-0000-4000-8000-000000000001'
  const states=[],checkpoints=[],files=new Map()
  let text='', linked=false, puts=0
  const fail=code=>{throw Object.assign(new Error(code),{code})}
  const status=s=>states.push(s)
  const call=async(op,arg)=>{
    if(op==='status')return {linked,id}
    if(op==='choose'){linked=true;return {id}}
    check(arg.id===id,'id')
    if(op==='load')return text?{index:text}:fail('missing')
    if(op==='put'){
      if(++puts===20)fail('io')
      files.set(arg.hash,arg.data)
      return {}
    }
    if(op==='get')return {data:files.get(arg.hash)}
    if(op==='commit'){
      text=arg.index
      checkpoints.push(JSON.parse(text).images.length)
      check(!text.includes('do-not-store'),'sensitive data leak')
      return {}
    }
    throw new Error(op)
  }
  const expect=async(p,code)=>check((await p.then(()=>'',err=>err.code))===code && states.at(-1).error===code,'wanted '+code)
  await d.connectVault(call,status)
  await expect(d.vaultAction('new'),'io')
  check(checkpoints.join(',')==='1,17' && !(await raw(58)).blob && (await raw(59)).blob.size===png.size,'retain original until checkpoint')
  d=await import('./gallery-store.js?reload')
  await d.connectVault(call,status)
  check(states.at(-1).state==='ready' && files.size===1 && puts===38 && checkpoints.at(-1)===35,'resume')
  const resume=checkpoints.slice()
  check((await d.getImageBlob(42)).size===png.size && (await d.getImageBlob(76)).size===png.size,'binary chunk integrity')
  const saved=text
  const jumbo=await d.addImage(new Blob([png,new Uint8Array(16*1024*1024)],{type:'image/png'}),'oversize',{})
  await expect(d.vaultAction('sync'),'tooLarge')
  check((await raw(jumbo.id)).blob.size===png.size+16*1024*1024 && text===saved,'file size cap')
  await d.deleteImage(jumbo.id)
  await d.saveImage({...original,params:{prompt:'蓝'.repeat(3000000)}})
  await expect(d.vaultAction('sync'),'tooLarge')
  check(text===saved && (await d.getImage(42)).params.prompt.length===3000000,'UTF-8 index cap')
  await d.saveImage(original)
  localStorage.currentImageId=''
  d.vaultChanged()
  await d.vaultAction('sync')
  check(JSON.parse(text).currentImageId==='','explicit empty canvas')
  await new Promise((ok,err)=>{const q=indexedDB.deleteDatabase('NovelAI-Shang');q.onsuccess=ok;q.onerror=()=>err(q.error)})
  localStorage.clear()
  d=await import('./gallery-store.js?clean')
  await d.connectVault(call,status)
  await d.vaultAction('restore')
  const first=await d.getImage(42)
  check(first.created===321 && first.params.seed===0 && first.params.characters[0].x===.35 && first.params.noise===.13 && first.favorite && first.folder==='archive','v1 metadata restore')
  check(first.thumb.size>0 && (await d.matchingIds()).length===35 && localStorage.getItem('currentImageId')==='','restore all')
  return {v1id:first.id,restored:35,originalSize:png.size,files:files.size,checkpoints:resume,puts,over16MiB:'local intact',over8MiB:'old index intact',blank:true}
}
