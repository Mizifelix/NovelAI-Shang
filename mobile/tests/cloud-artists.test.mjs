import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

const local = [
  {id:1,name:'Local',text:'ink',prompt:'ink',negative:'mist',characters:[],category:'artist',favorite:true},
  {id:2,name:'QuickTag',text:'sky',prompt:'sky',negative:'',characters:[],category:'style',favorite:true,
    sourceKey:'codex:album/sky.png'}
]

function seed(rows) {
  const req = indexedDB.open('NovelAI-Shang-Artists',2)
  req.onupgradeneeded = () => {
    const store = req.result.createObjectStore('artists',{keyPath:'id',autoIncrement:true})
    for (const row of rows) store.add(row)
  }
  req.onsuccess = () => req.result.close()
}

async function setup() {
  const {cloudArtistSequence,syncCloudArtists} = await import('./artist-store.js')
  const $ = selector => document.querySelector(selector)
  const click = selector => $(selector).click()
  const names = () => [...document.querySelectorAll('.artist-card strong')].map(el => el.textContent)
  const filter = key => { click('#artistFilters [data-filter=' + key + ']'); return names() }
  const readLocal = () => new Promise(resolve => {
    const req = indexedDB.open('NovelAI-Shang-Artists')
    req.onsuccess = () => {
      const all = req.result.transaction('artists').objectStore('artists').getAll()
      all.onsuccess = () => resolve(all.result)
      req.result.close()
    }
  })
  const site = 'https://one.invalid', other = 'https://two.invalid'
  const sync = (rows,sequence,source = site) => syncCloudArtists(rows,sequence,source)
  Object.assign(window,{$,click,names,filter,readLocal,site,other,sync,seq:cloudArtistSequence})
  click('nav [data-page=palette]')
  click('[data-source=artists]')
}

test('Cloud artists: isolated deltas, tombstones, site cursors, reload and explicit local copies', () =>
  withChrome(async ({send,evalJS,url,errors}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + seed + ')(' + JSON.stringify(local) + ')'})
    async function open(width) {
      const address = url + '?cloud=' + width
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:2})
      await send('Page.navigate',{url:address})
      for (let i=0;i<200;i++) {
        if (await evalJS('location.href === "' + address + '" && document.body?.dataset.ready')) break
        assert.deepEqual(errors,[])
        await sleep(20)
      }
      assert.equal(await evalJS('document.body.dataset.ready'),'true')
      await evalJS('(' + setup + ')()')
    }
    await open(360)
    assert.equal(await evalJS('seq(site)'),0)
    assert.equal(await evalJS(`sync([
      {id:1,name:'Mist',tags:'white',sourceKey:'codex:album/sky.png',favorite:true},
      {id:2,name:'Light',tags:'day',cover_url:'https://remote.invalid/image'}
    ],2)`),2)
    assert.deepEqual(await evalJS('names()'),['Mist','Light'])
    assert.deepEqual(await evalJS('filter("favorites")'),['QuickTag','Local'])
    assert.deepEqual(await evalJS('filter("cloud")'),['Mist','Light'])
    assert.ok(await evalJS('document.documentElement.scrollWidth <= innerWidth && $("#artistFilters").scrollWidth <= $("#artistFilters").clientWidth'))
    await evalJS('click(".artist-card [data-action=mix]")')
    assert.equal(await evalJS(`sync([{id:1,deleted:true,seq:3},{id:2,name:'Night',tags:'stars',negative_tags:'haze',seq:4}],4)`),1)
    assert.deepEqual(await evalJS('names()'),['Night'])
    assert.match(await evalJS('$("#mixPreview").value'),/stars/)
    await assert.rejects(evalJS(`sync([{id:1,name:'Old',tags:'stale'}],3)`))
    await assert.rejects(evalJS('sync([{id:2,deleted:true},{id:3,name:"Invalid"}],6)'))
    assert.equal(await evalJS('seq(site)'),4)
    assert.equal(await evalJS('seq(other)'),0)
    await evalJS('sync([{id:2,name:"Other",tags:"day"}],1,other)')
    assert.deepEqual(await evalJS('names()'),['Other'])
    assert.equal(await evalJS('sync([],4)'),1)
    assert.deepEqual(await evalJS('readLocal()'),local)
    await open(390)
    assert.deepEqual(await evalJS('Promise.all([seq(site),seq(other)])'),[4,1])
    assert.deepEqual(await evalJS('filter("cloud")'),['Night'])
    assert.ok(await evalJS('document.documentElement.scrollWidth <= innerWidth'))
    await evalJS('click(".artist-card [data-action=edit]")')
    assert.equal(await evalJS('$("#artistDelete").hidden'),true)
    await evalJS('$("#artistEditor").close(); click(".artist-card [data-action=favorite]")')
    for (let i=0;i<100 && !await evalJS('$("#artistFilters [data-filter=all]").ariaPressed === "true"');i++) await sleep(10)
    assert.equal(await evalJS('sync([{id:2,deleted:1}],5)'),0)
    const rows = await evalJS('readLocal()')
    assert.deepEqual(rows.slice(0,2),local)
    assert.deepEqual(rows[2],{id:3,category:'artist',name:'Night',text:'stars',prompt:'stars',negative:'haze',characters:[],favorite:true})
    assert.deepEqual(await evalJS('filter("favorites")'),['Night','QuickTag','Local'])
    assert.deepEqual(errors,[])
  }))
