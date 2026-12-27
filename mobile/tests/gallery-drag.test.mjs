import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

async function seed() {
  const {addImage,saveImage,createFolder} = await import('./gallery-store.js')
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const blob = await new Promise(resolve => canvas.toBlob(resolve))
  for (const folder of ['Ari','Bea','']) {
    const image = await addImage(blob,'Study',{prompt:'sea'})
    await saveImage({...image,folder})
  }
  await createFolder('Cia')
}

test('Chrome: touch and mouse gallery drops, mixed-folder undo, persistent rail and manager reorder', async () => {
  await withChrome(async ({send,evalJS,errors,url}) => {
    const call = (fn,...args) => evalJS('('+fn+')(...'+JSON.stringify(args)+')')
    const click = selector => call(s => document.querySelector(s).click(),selector)
    async function until(expression) {
      for (let i=0;i<150;i++) {
        await sleep(20)
        assert.deepEqual(errors,[])
        if (await evalJS(expression)) return
      }
      assert.fail('Timed out: '+expression)
    }
    async function open(id) {
      await send('Page.navigate',{url:url+'?drag='+id})
      await until('location.search === "?drag='+id+'" && document.body?.dataset.ready')
      if (id === 1) await call(seed)
      await click('nav [data-page=gallery]')
      await until('document.querySelectorAll(".tile").length === 3')
    }
    const point = selector => call(async s => {
      await new Promise(resolve => requestAnimationFrame(resolve))
      await Promise.allSettled(document.getAnimations()
        .filter(a => a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished))
      const item = document.querySelector(s)
      const b = item.getBoundingClientRect()
      const x = b.left+b.width/2, y = b.top+b.height/2
      const hit = document.elementFromPoint(x,y)
      if (!item.contains(hit)) throw new Error('Covered drag target '+s+' @ '+x+','+y+': '+hit?.outerHTML.slice(0,120))
      return {x,y}
    },selector)
    const touch = (type,p) => send('Input.dispatchTouchEvent',{type:'touch'+type,touchPoints:p ? [p] : []})
    const mouse = (type,p) => send('Input.dispatchMouseEvent',{
      type:'mouse'+type,button:'left',buttons:type === 'Released' ? 0 : 1,clickCount:type === 'Moved' ? 0 : 1,...p
    })
    const locations = () => call(async () => {
      const {listImages} = await import('./gallery-store.js')
      return (await listImages({sort:'oldest'})).map(r => r.folder)
    })
    const rail = () => call(() => [...document.querySelectorAll('#folder [data-value]')].map(b => b.dataset.value))
    const stored = () => evalJS('JSON.parse(localStorage.getItem("galleryFolderOrder"))')
    const tile = id => '.tile[data-id="'+id+'"]'
    async function move(id,name,count=1,withMouse=false) {
      const at = await point(tile(id)+' img')
      const y = await evalJS('pulses.length=0; scrollY')
      if (withMouse) {
        await mouse('Pressed',at)
        await mouse('Moved',{...at,x:at.x+12})
      } else await touch('Start',at)
      await until('!galleryDropZones.hidden')
      assert.equal(await evalJS('pulses[0]'),'tick')
      assert.equal(await evalJS('document.querySelector(".gallery-drag-card b")?.textContent'),
        count > 1 ? '×'+count+' 张' : undefined)
      const target = name === null ? '[data-drop-new]' : '[data-drop-folder="'+name+'"]'
      const to = await point(target)
      if (withMouse) await mouse('Moved',to)
      else await touch('Move',to)
      await until('document.querySelector(\''+target+'.drop-hover\') !== null')
      assert.ok(await call(() => document.querySelector('.gallery-drag-card').getBoundingClientRect().top >=
        document.querySelector('#galleryDropZones').getBoundingClientRect().bottom))
      assert.equal(await evalJS('pulses.at(-1)'),'tick')
      if (withMouse) await mouse('Released',to)
      else await touch('End')
      assert.equal(await evalJS('scrollY'),y)
      assert.ok(await evalJS('galleryDropZones.hidden && !detail.open && document.body.dataset.page === "gallery"'))
      if (name === null) {
        await until('dropCreateDialog.open')
        await evalJS('dropName.value="Ava"; dropConfirm.click()')
      }
      await until('pulses.at(-1) === "success" && document.querySelector("#toastUndo") !== null')
    }
    async function undo() {
      await evalJS('pulses.length=0; toastUndo.click()')
      await until('pulses.at(-1) === "success"')
    }

    await send('Page.addScriptToEvaluateOnNewDocument',{source:
      'window.pulses=[]; window.ShangAndroid={setSystemBars(){},haptic(kind){pulses.push(kind)}}'})
    await send('Emulation.setTouchEmulationEnabled',{enabled:true})
    await send('Emulation.setDeviceMetricsOverride',{width:430,height:932,mobile:true,deviceScaleFactor:1})
    await open(1)
    assert.deepEqual(await rail(),['','Ari','Bea','Cia'])
    const first = await point(tile(3)+' img')
    await touch('Start',first)
    await touch('Move',{x:first.x+200,y:first.y})
    await touch('End')
    await until('document.body.dataset.page === "palette"')
    await click('nav [data-page=gallery]')
    await touch('Start',await point(tile(3)+' img'))
    await until('!galleryDropZones.hidden')
    assert.equal(await evalJS('document.querySelector("[data-drop-folder=Ari] small").textContent'),'1')
    await touch('Cancel')
    await until('galleryDropZones.hidden')
    assert.deepEqual(await locations(),['Ari','Bea',''])

    await move(3,'Ari')
    assert.deepEqual(await locations(),['Ari','Bea','Ari'])
    await undo()
    assert.deepEqual(await locations(),['Ari','Bea',''])
    await click('#galleryMulti')
    for (const id of [3,2]) await click(tile(id)+' button')
    await move(3,'Cia',2)
    assert.deepEqual(await locations(),['Ari','Cia','Cia'])
    await undo()
    assert.deepEqual(await locations(),['Ari','Bea',''])
    await move(2,'',1,true)
    assert.deepEqual(await locations(),['Ari','',''])
    await undo()
    await move(3,null)
    assert.deepEqual(await locations(),['Ari','Bea','Ava'])

    const defaults = ['Ari','Ava','Bea','Cia']
    assert.deepEqual(await rail(),['',...defaults])
    const next = await point('#folder [data-value=Ava]')
    await touch('Start',await point('#folder [data-value=Ari]'))
    await until('!!document.querySelector(".gallery-drag-folder")')
    await touch('Move',next)
    await until('!!document.querySelector("#folder [data-value=Ava].insert-after")')
    await touch('End')
    assert.deepEqual(await stored(),['Ava','Ari','Bea','Cia'])
    assert.equal(await evalJS('folder.value'),'')
    await click('#manageFolders')
    const grip = name => point('[data-folder-name='+name+'] .folder-grip')
    const top = await grip('Ava')
    await mouse('Pressed',await grip('Cia'))
    await mouse('Moved',top)
    await until('!!document.querySelector("#folderRows [data-folder-name=Ava].insert-before")')
    await mouse('Released',top)
    const custom = ['Cia','Ava','Ari','Bea']
    assert.deepEqual(await stored(),custom)
    assert.deepEqual(await rail(),['',...custom])
    await open(2)
    assert.deepEqual(await rail(),['',...custom])
    assert.deepEqual(await locations(),['Ari','Bea','Ava'])
    await click('#manageFolders')
    await click('#resetFolderOrder')
    assert.deepEqual(await rail(),['',...defaults])
    assert.equal(await stored(),null)
    await undo()
    assert.deepEqual(await stored(),custom)
    assert.deepEqual(await rail(),['',...custom])
    await touch('Start',await grip('Cia'))
    await touch('Move',await grip('Ava'))
    await touch('End')
    assert.deepEqual(await stored(),['Ava','Cia','Ari','Bea'])
    assert.ok(await evalJS('folderManagerDialog.open'))
    await click('#resetFolderOrder')
    await open(3)
    assert.deepEqual(await rail(),['',...defaults])
    assert.deepEqual(errors,[])
  })
})
