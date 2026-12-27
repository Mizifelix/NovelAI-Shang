import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { withChrome } from './chrome.mjs'

const script = readFileSync(new URL('../android/app/src/main/assets/codex-picker.js',import.meta.url),'utf8')

test('QuickTag: persistent return, zoom-safe fold, repeated saves, AI and external return', async () => {
  await withChrome(async ({ send, evalJS, errors, url:home }) => {
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true})
    const url = 'https://assets.quicktagcloud.com/cards/artist_nai5_personal/example.webp'
    const characters = [{name:'A',prompt:'smile',negative:'frown'}]
    const options = {nonce:'offline',origin:'null',dark:false,back:'← 返回 App',
      save:'收藏到画师串',saving:'收藏中…',ai:'AI 填入',toggle:'收起'}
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
      window.returns = []
      window.ShangCodex = {sendPick: json => picks.push(JSON.parse(json)),closeBrowser: nonce => returns.push(nonce)}
      window.zoomClicks = 0
      document.querySelector('[data-zoom]').onclick = () => zoomClicks++
      window.hostBar = () => document.querySelector('#shangCodexBar')
      window.find = selector => document.querySelector(selector) || hostBar().shadowRoot.querySelector(selector)
    `)
    const settle = () => evalJS('new Promise(done => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done())), 30))')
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
    await settle()
    assert.equal(await evalJS('document.querySelectorAll("#shangCodexBar").length'),1)
    const actions = () => evalJS('[...hostBar().shadowRoot.querySelectorAll("button")].filter(b => b.offsetWidth).map(b => b.dataset.action)')
    assert.deepEqual(await actions(),['back','toggle'])
    assert.equal(await evalJS('find("[data-action=back]").textContent'),options.back)
    assert.equal(await evalJS('hostBar().getBoundingClientRect().bottom < find("[data-zoom]").getBoundingClientRect().top'),true)
    await evalJS('find("[data-action=back]").click()')
    assert.deepEqual(await evalJS('returns'),[])
    await tap('[data-action=back]')
    assert.deepEqual(await evalJS('returns'),['offline'])
    await tap('[data-action=toggle]')
    assert.deepEqual(await actions(),['toggle'])
    assert.equal(await evalJS('find("[data-action=toggle]").getAttribute("aria-expanded")'),'false')
    await tap('[data-action=toggle]')
    await tap('html')
    await tap('img[alt=other]')
    assert.deepEqual(await actions(),['back','toggle'])
    await tap('article img')
    assert.deepEqual(await actions(),['save','ai','back','toggle'])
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
    assert.deepEqual(await actions(),['toggle'])
    assert.equal(await evalJS('getComputedStyle(hostBar()).bottom'),'12px')
    await tap('[data-action=toggle]')
    assert.deepEqual(await actions(),['save','ai','back','toggle'])
    await evalJS('find("[data-action=ai]").click()')
    assert.equal(await evalJS('picks.length'),0)
    await tap('[data-action=save]')
    assert.equal(await evalJS('find("[data-action=save]").textContent'),options.saving)
    await tap('[data-tag]')
    await tap('[data-action=save]')
    assert.deepEqual(await evalJS('returns'),['offline'])
    await tap('[data-action=back]')
    assert.deepEqual(await evalJS('returns'),['offline','offline'])
    await tap('[data-action=ai]')
    assert.deepEqual(await evalJS('picks'),[
      {nonce:'offline',action:'save',url,title:'Forest',artist:'artist:test',prompt:'forest',negative:'rain',characters},
      {nonce:'offline',action:'save',url:'',title:'',artist:'',prompt:'artist:second',negative:'',characters:[]},
      {nonce:'offline',action:'ai',url:'',title:'',artist:'',prompt:'artist:second',negative:'',characters:[]}
    ])

    // Exercise the other side of the bridge in the same offline Chrome session.
    await send('Emulation.setDeviceMetricsOverride',{width:320,height:720,deviceScaleFactor:2,mobile:true})
    await send('Page.navigate',{url:home})
    for (let i=0; i<100 && !await evalJS('document.body?.dataset.ready'); i++) await settle()
    assert.equal(await evalJS('document.body.dataset.ready'),'true')
    await evalJS(`
      window.byId = id => document.getElementById(id)
      byId('artistBadge').click()
      byId('openQuicktagBtn').click()
    `)
    assert.equal(await evalJS('byId("quicktagBack").textContent'),'← 返回创作')
    assert.equal(await evalJS('byId("quicktagSheet").scrollWidth <= byId("quicktagSheet").clientWidth'),true)
    await evalJS('byId("quicktagBack").click()')
    assert.equal(await evalJS('!byId("quicktagSheet").open && document.body.dataset.page === "write"'),true)
    await evalJS(`
      byId('prompt').value = 'untouched'
      window.reads = 0
      window.notices = []
      window.clip = 'artist:paper, mist'
      window.ShangAndroid = {
        readCodexClipboard() { reads++; return clip },
        showCodexToast(message) { notices.push(message) }
      }
      __shangCodexReturn()
    `)
    assert.equal(await evalJS('!reads && !byId("quicktagSheet").open && byId("quicktagPaste").offsetHeight >= 44'),true)
    await evalJS('byId("quicktagPaste").click()')
    assert.equal(await evalJS('reads === 1 && byId("quicktagSheet").open && byId("quicktagInput").value === clip'),true)
    await evalJS('clip = "https://assets.quicktagcloud.com.invalid/images/a/b.webp"; byId("quicktagPaste").click()')
    assert.equal(await evalJS('byId("quicktagInput").value'),'artist:paper, mist')
    await evalJS('clip = "' + url + '"; byId("quicktagPaste").click()')
    assert.equal(await evalJS('byId("quicktagInput").value'),url)
    await evalJS(`
      byId('quicktagBack').click()
      byId('artistBadge').click()
      window.pick = (action,prompt) => __shangCodexPick(JSON.stringify({action,prompt}))
      window.cardCount = () => document.querySelectorAll('.artist-card').length
      window.before = cardCount()
      Promise.all([pick('save','artist:one'),pick('save','artist:two')])
    `)
    assert.deepEqual(await evalJS('[document.body.dataset.page,cardCount()-before,notices.length]'),['palette',2,2])
    await evalJS('pick("ai","artist:two")')
    assert.deepEqual(await evalJS('[document.body.dataset.page,byId("artistBadge").textContent,byId("prompt").value]'),
      ['write','artist:two','untouched'])
    assert.deepEqual(errors,[])
  })
})
