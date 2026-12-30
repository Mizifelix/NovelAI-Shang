import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { withChrome } from './chrome.mjs'

const script = readFileSync(new URL('../android/app/src/main/assets/codex-picker.js',import.meta.url),'utf8')

test('Five galleries: pick the tapped card, observe opt-in copies without reading the clipboard', async () => {
  await withChrome(async ({ send, evalJS, errors }) => {
    const fixtures = [
      ['quicktag', '<article data-positive="artist:ink"><img></article>', 'artist:ink'],
      ['tags_gallery', '<figure><img alt="「mist」 — sample"></figure>', 'artist:mist'],
      ['nai_bot', '<p><img></p><div><pre>artist:water, sky\nNegative: rain</pre></div>', 'artist:water, sky'],
      ['taste_universe', '<div class="style-card"><img><i data-artist="sea" data-weight="1.3"></i><span class="artist-name">sun</span></div>',
        '1.3::artist:sea::, artist:sun'],
      ['prompt_vault', '<article><img data-src="https://prompt-vault-gallery.pages.dev/images/cloud.png"><code data-copy="artist:cloud"></code></article>',
        'artist:cloud']
    ]
    const tap = async expression => {
      const [x,y] = await evalJS(`(() => {
        const rect = ${expression}.getBoundingClientRect()
        return [rect.x + rect.width/2, rect.y + rect.height/2]
      })()`)
      for (const type of ['mousePressed','mouseReleased'])
        await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
    }
    for (const [site,card,prompt] of fixtures) {
      const page = '<style>img { width:160px; height:130px }</style>' + card +
        '<article data-positive="artist:other"></article><input type="password">'
      const url = 'data:text/html;charset=UTF-8,' + encodeURIComponent(page)
      await send('Page.navigate',{url})
      // Page.navigate can resolve before the new document has parsed the card.
      await evalJS(`new Promise(resolve => {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',() => resolve(),{once:true})
        else resolve()
      })`)
      assert.equal(await evalJS('location.href'),url)
      await evalJS(`
        window.picks = []
        window.writes = []
        Object.defineProperty(navigator,'clipboard',{value:{
          writeText:async text => { if (text === 'denied') throw new Error('denied'); writes.push(text) },
          readText:() => { throw new Error('unexpected clipboard read') }
        }})
        window.ShangCodex = {sendPick:json => picks.push(JSON.parse(json))}
      `)
      const options = {site,nonce:'offline',origin:'null',state:{keys:[],autoSave:false,save:'★ Save'}}
      await evalJS(`(${script})(${JSON.stringify(options)})`)
      await tap('document.querySelector("img")')
      await tap('document.querySelector("#shangCodexBar").shadowRoot.querySelector("[data-action=save]")')
      const pick = await evalJS('picks[0]')
      assert.equal(pick.action,'save',site)
      assert.equal(pick.prompt,prompt,site)
      assert.equal(pick.negative,site === 'nai_bot' ? 'rain' : '',site)
      assert.equal(pick.url,site === 'prompt_vault' ? 'https://prompt-vault-gallery.pages.dev/images/cloud.png' : '',site)
      await evalJS('navigator.clipboard.writeText("artist:disabled")')
      await evalJS('__shangCodexSync({keys:[],autoSave:true})')
      await evalJS('navigator.clipboard.writeText("denied").catch(e => e.message)')
      await evalJS('document.dispatchEvent(new ClipboardEvent("copy"))')
      assert.equal(await evalJS('picks.length'),1)
      const copied = site === 'tags_gallery' ? 'mist' : prompt
      await evalJS(`navigator.clipboard.writeText(${JSON.stringify(copied)})`)
      assert.deepEqual(await evalJS('picks[1]'),{action:'save',nonce:'offline',auto:true,clipboard:prompt})
      await evalJS('document.querySelector("input").focus(); navigator.clipboard.writeText("artist:private")')
      await evalJS('__shangCodexSync({keys:[],autoSave:false}); document.activeElement.blur(); navigator.clipboard.writeText("artist:off")')
      assert.equal(await evalJS('picks.length'),2)
      assert.deepEqual(await evalJS('writes'),['artist:disabled',copied,'artist:private','artist:off'])
    }
    assert.deepEqual(errors,[])
  })
})

test('QuickTag: persistent return, zoom-safe fold, repeated saves, AI and external return', async () => {
  await withChrome(async ({ send, evalJS, errors, url:home }) => {
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true})
    const url = 'https://assets.quicktagcloud.com/cards/artist_nai5_personal/example.webp'
    const characters = [{name:'A',prompt:'smile',negative:'frown'}]
    const state = {keys:['community:album/night'],save:'＋ 收藏画师串',saved:'✓ 已收藏',
      badge:'＋ 收藏',badgeSaved:'✓ 已藏',draft:'填入画稿'}
    const options = {nonce:'offline',origin:'null',dark:false,back:'← 返回 App',state,
      saving:'收藏中…',ai:'AI 填入',toggle:'收起'}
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
      window.cardClicks = 0
      document.querySelector('article').onclick = () => cardClicks++
      document.querySelector('[data-zoom]').onclick = () => zoomClicks++
      window.hostBar = () => document.querySelector('#shangCodexBar')
      window.corners = () => document.querySelector('#shangCodexBadges').shadowRoot
      window.find = selector => document.querySelector(selector) || hostBar().shadowRoot.querySelector(selector)
        || corners().querySelector(selector)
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
    assert.equal(await evalJS('corners().querySelectorAll("button").length'),1)
    assert.equal(await evalJS('find("[data-action=badge]").textContent'),state.badge)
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
    assert.deepEqual(await actions(),['save','ai','draft','back','toggle'])
    assert.equal(await evalJS('getComputedStyle(hostBar()).pointerEvents'),'none')
    assert.equal(await evalJS('getComputedStyle(find("[data-action=save]")).backgroundColor'),'rgb(35, 29, 24)')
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
    assert.deepEqual(await actions(),['save','ai','draft','back','toggle'])
    await evalJS('find("[data-action=ai]").click()')
    assert.equal(await evalJS('picks.length'),0)
    await tap('[data-action=save]')
    assert.equal(await evalJS('find("[data-action=save]").textContent'),options.saving)
    await evalJS(`__shangCodexSync({keys:['codex:artist_nai5_personal/example.webp','community:album/night'],done:'${url}'})`)
    assert.equal(await evalJS('find("[data-action=save]").textContent'),state.saved)
    assert.equal(await evalJS('find("[data-action=badge]").textContent'),state.badgeSaved)
    await tap('[data-action=badge]')
    assert.equal(await evalJS('cardClicks'),1)
    assert.equal(await evalJS('picks.length'),1)
    await tap('[data-action=draft]')
    await tap('[data-tag]')
    await tap('[data-action=save]')
    assert.deepEqual(await evalJS('returns'),['offline'])
    await tap('[data-action=back]')
    assert.deepEqual(await evalJS('returns'),['offline','offline'])
    await tap('[data-action=ai]')
    assert.deepEqual(await evalJS('picks'),[
      {nonce:'offline',action:'save',url,title:'Forest',artist:'artist:test',prompt:'forest',negative:'rain',characters},
      {nonce:'offline',action:'draft',url,title:'Forest',artist:'artist:test',prompt:'forest',negative:'rain',characters},
      {nonce:'offline',action:'save',url:'',title:'',artist:'',prompt:'artist:second',negative:'',characters:[]},
      {nonce:'offline',action:'ai',url:'',title:'',artist:'',prompt:'artist:second',negative:'',characters:[]}
    ])
    // A virtual list reuses the element; a lightbox inserts its own zoom control.
    const community = 'https://novelai.quicktagcloud.com/r2/community/img/album/night.preview-q80.webp?ver=1'
    await evalJS(`find('article img').dataset.src = '${community}'
      document.body.insertAdjacentHTML('beforeend','<button data-zoom style="position:fixed;left:75px;top:12px;width:40px;height:40px">+</button>')`)
    await settle()
    assert.equal(await evalJS('find("[data-action=badge]").textContent'),state.badgeSaved)
    assert.equal(await evalJS('find("[data-action=badge]").getBoundingClientRect().top >= find("[data-zoom]").getBoundingClientRect().bottom'),true)
    const second = community.replace('night','sunrise')
    await evalJS(`find('article img').dataset.src = '${second}'`)
    await settle()
    assert.equal(await evalJS('find("[data-action=badge]").textContent'),state.badge)
    await tap('[data-action=badge]')
    assert.deepEqual(await evalJS('[cardClicks,picks.at(-1).url,picks.at(-1).action,returns.length]'),[1,second,'save',2])
    await evalJS('find("article").remove()')
    await settle()
    assert.equal(await evalJS('corners().children.length'),0)
    await evalJS(`const lightbox = document.createElement('dialog')
      document.body.append(lightbox)
      lightbox.innerHTML = '<img data-src="${url}" width="260" height="300">'
      lightbox.showModal()`)
    await settle()
    assert.equal(await evalJS('find("[data-action=badge]").textContent'),state.badgeSaved)
    await tap('dialog img')
    assert.equal(await evalJS('find("[data-action=save]").textContent'),state.saved)
    await evalJS('lightbox.close(); lightbox.remove()')
    await settle()
    assert.deepEqual(await actions(),['save','ai','draft','back','toggle'])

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
