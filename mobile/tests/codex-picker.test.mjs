import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { withChrome } from './chrome.mjs'

const script = readFileSync(new URL('../android/app/src/main/assets/codex-picker.js',import.meta.url),'utf8')

test('QuickTag overlay: trusted picks only, zoom and gaps pass through, isolated actions', async () => {
  await withChrome(async ({ send, evalJS, errors }) => {
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true})
    const url = 'https://assets.quicktagcloud.com/cards/artist_nai5_personal/example.webp'
    const characters = [{name:'A',prompt:'smile',negative:'frown'}]
    const options = {nonce:'offline',origin:'null',dark:false,save:'收藏到画师串',ai:'AI 填入',toggle:'收起'}
    const install = config => evalJS(`(${script})(${JSON.stringify(config)})`)
    await evalJS(`
      document.head.innerHTML = '<meta name="viewport" content="width=device-width,initial-scale=1">'
      document.body.innerHTML = \`
        <article data-artist="artist:test" data-positive="forest" data-negative="rain">
          <img data-src="${url}" alt="Forest" width="120" height="100">
        </article>
        <button data-tag="artist:second">Second</button>
        <button style="position:fixed;left:134px;bottom:12px;height:44px" data-zoom>放大</button>
        <img alt="other" width="90" height="90" data-src="https://assets.quicktagcloud.com.invalid/images/a/b.webp">
      \`
      document.querySelector('article').dataset.characters = '${JSON.stringify(characters)}'
      window.picks = []
      window.ShangCodex = {sendPick: json => picks.push(JSON.parse(json))}
      window.zoomClicks = 0
      document.querySelector('[data-zoom]').onclick = () => zoomClicks++
      window.hostBar = () => document.querySelector('#shangCodexBar')
      window.find = selector => document.querySelector(selector) || hostBar().shadowRoot.querySelector(selector)
    `)
    const settle = () => evalJS('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))')
    const tap = async selector => {
      const [x,y] = await evalJS(`(() => {
        const r = find('${selector}').getBoundingClientRect()
        return [r.x + r.width/2, r.y + r.height/2]
      })()`)
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
      }
      await settle()
    }
    await install({...options,origin:'https://novelai.quicktagcloud.com'})
    assert.equal(await evalJS('hostBar() === null'),true)
    await install(options)
    await install(options)
    assert.equal(await evalJS('document.querySelectorAll("#shangCodexBar").length'),1)
    await tap('html')
    await tap('img[alt=other]')
    assert.equal(await evalJS('getComputedStyle(hostBar()).display'),'none')
    await tap('article img')
    assert.equal(await evalJS('getComputedStyle(hostBar()).pointerEvents'),'none')
    assert.equal(await evalJS('getComputedStyle(find("[data-action=save]")).backgroundColor'),'rgb(20, 20, 22)')
    assert.equal(await evalJS(`(() => {
      const r = find('[data-action=save]').getBoundingClientRect()
      return document.elementFromPoint(r.right+3, r.top+20) !== hostBar()
    })()`),true)
    assert.equal(await evalJS('hostBar().getBoundingClientRect().bottom < find("[data-zoom]").getBoundingClientRect().top'),true)
    await tap('[data-zoom]')
    assert.equal(await evalJS('zoomClicks'),1)
    await evalJS('find("[data-zoom]").remove()')
    await settle()
    await tap('[data-action=toggle]')
    assert.equal(await evalJS('find("[data-action=save]").hidden'),true)
    assert.equal(await evalJS('getComputedStyle(hostBar()).bottom'),'12px')
    await tap('[data-action=toggle]')
    await evalJS('find("[data-action=ai]").click()')
    assert.equal(await evalJS('picks.length'),0)
    await tap('[data-action=save]')
    await tap('[data-tag]')
    await tap('[data-action=ai]')
    assert.deepEqual(await evalJS('picks'),[
      {nonce:'offline',action:'save',url,title:'Forest',artist:'artist:test',prompt:'forest',negative:'rain',characters},
      {nonce:'offline',action:'ai',url:'',title:'',artist:'',prompt:'artist:second',negative:'',characters:[]}
    ])
    assert.deepEqual(errors,[])
  })
})
