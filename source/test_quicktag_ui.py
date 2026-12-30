"""Offline WebView injections: use actual Chromium DOM and a local stub of the narrow bridge."""
import html
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

from quicktag import ARTIST_SITES, INJECT_JS


ROOT = Path(__file__).resolve().parent
CASES = {
    'quicktag': ('https://assets.quicktagcloud.com/images/pack/style.webp',
                 '<article><h2>法典</h2>{img}{copy}</article>', ''),
    'prompt_vault': ('https://prompt-vault-gallery.pages.dev/images/style.jpg',
                     '<article><h2>外部法典</h2>{img}{copy}</article>', ''),
    'tags_gallery': ('https://tags.gallery/sample.webp',
                     '<div class="gallery-item">{img}<button id="native">abcxyz COPY</button></div>',
                     'artist:abcxyz'),
    'nai_bot': ('https://nai-bot.pages.dev/sample.png',
                '<div class="sl-markdown-content"><h3>淡彩</h3><pre><code>artist:bot, watercolor</code></pre>'
                '<p>{img}{copy}</p><h3>另一组</h3><pre>artist:other</pre></div>', 'artist:bot, watercolor'),
    'taste_universe': ('https://example.org/art.webp',
                       '<div role="dialog"><h2>配方</h2>{img}<code>artist:one, 0.8::artist:two::</code>'
                       '{copy}</div>', 'artist:one, 0.8::artist:two::'),
}

SETUP = r"""
const $=id=>document.getElementById(id),wait=(ms=0)=>new Promise(resolve=>setTimeout(resolve,ms));
const check=(ok,msg)=>{if(!ok)throw new Error(msg);};
const saves=[],drafts=[],ai=[],catalog=[],writes=[];
let frame,navigated,auto=false;
window.requestAnimationFrame=cb=>{frame=cb;return 1;};
Object.defineProperty($('photo'),'currentSrc',{get:()=>src});
Object.defineProperty(navigator,'clipboard',{value:{async writeText(value){writes.push(value);}}});
document.execCommand=cmd=>{
  if(cmd!=='copy')return false;
  writes.push(document.activeElement.value);
  document.dispatchEvent(new Event('copy',{bubbles:true}));
  return true;
};
window.pywebview={api:{
  sites:async()=>sites,
  navigate:async id=>{navigated=id;},
  auto_collect:async value=>{if(value!==undefined)auto=value;return auto;},
  import_web_entry:async entry=>{saves.push(entry);return {source_key:'web:'+id,has_image:!!entry.image_url};},
  send_web_entry:async entry=>{drafts.push(entry);},
  send_web_ai:async entry=>{ai.push(entry);return {status:'with_image'};},
  import_entry:async url=>{catalog.push(['save',url]);return {source_key:'known',text:''};},
  send_entry:async url=>{catalog.push(['send',url]);return {};},
  entry_data:async url=>{catalog.push(['lookup',url]);return {positive:'artist:catalog'};},
  send_ai:async url=>{catalog.push(['ai',url]);return {status:'with_image'};}
}};
"""
CHECKS = r"""
(async()=>{
  await wait();
  const nav=$('naiDeskSiteBar'),offer=$('naiDeskOffer');
  check(nav.querySelectorAll('[data-site]').length===5,'five sites');
  check(nav.querySelector('[aria-current=page]').dataset.site===id,'active site');
  for (const lang of ['en','ja','zh-CN']) {
    window.__naiDeskArtist(lang);
    for (const item of sites) {
      const pill=nav.querySelector('[data-site="'+item.id+'"]');
      const [name,description]=lang==='zh-CN'?[item.name,item.description]:item[lang];
      check(pill.textContent===name&&pill.title===description,'localized site '+lang+' '+item.id);
    }
    const autoLabel=nav.querySelector('label').textContent;
    check(autoLabel.includes({'zh-CN':'复制自动收藏',en:'Favorite on copy',ja:'コピーで自動保存'}[lang]),'localized toggle '+lang);
  }
  const other=nav.querySelector('[data-site]:not([aria-current])');other.click();await wait();
  check(navigated===other.dataset.site,'whitelist navigation by id');
  nav.lastChild.click();check(!nav.firstChild.offsetWidth,'fold');nav.lastChild.click();

  $('native').click();
  await navigator.clipboard.writeText('artist:manual');
  check(!offer.hidden&&offer.children.length===3&&!saves.length,'manual offer only');
  offer.children[1].click();await wait();
  check(drafts.pop().positive==='artist:manual'&&offer.hidden,'manual draft');
  $('native').click();await navigator.clipboard.writeText('artist:expires');
  await wait(5001);check(offer.hidden,'five-second timeout');

  $('naiDeskAutoCollect').click();await wait();check(auto,'persistent setting');
  $('native').click();
  for(const text of ['https://invalid.example/a,cat','a,b','not a tag','password: artist:secret'])
    await navigator.clipboard.writeText(text);
  check(!saves.length,'unrelated or sensitive text');
  for(let i=0;i<2;i++)await navigator.clipboard.writeText('artist:sample, cloud');
  await wait();
  check(writes.length===8&&saves.length===1,'native writes preserved, duplicate save suppressed');
  const entry=saves.pop();
  check(entry.favorite&&entry.auto_captured&&entry.site_id===id&&entry.page_url===location.href,'capture flags');
  check(entry.image_url===src&&$('naiDeskToast').textContent.includes('含例图'),'nearest preview');
  if(id==='tags_gallery'){
    await navigator.clipboard.writeText('abcxyz');await wait();
    check(saves.pop().positive==='artist:abcxyz','native single-tag copy');
  }
  const data=new DataTransfer();data.setData('text/plain','artist:event');
  document.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true}));await wait();
  check(saves.pop().positive==='artist:event','copy event');
  $('area').select();check(document.execCommand('copy'),'execCommand result');await wait();
  check(saves.length===1&&saves.pop().positive==='artist:selection','copy command');
  $('secret').focus();await navigator.clipboard.writeText('artist:private');
  check(!saves.length,'password field');$('secret').blur();

  const move=el=>{
    const r=el.getBoundingClientRect();
    document.dispatchEvent(new MouseEvent('mousemove',{clientX:r.left+10,clientY:r.top+10}));
    frame();
  };
  move($('photo'));check($('naiDeskBar').offsetWidth,'toolbar');
  const key=key=>document.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
  key('s');await wait();key('D');await wait();
  $('naiDeskAI').click();await wait();
  $('naiDeskCopy').click();await wait();
  if(expected){
    check(!catalog.length&&saves.length===1&&drafts.length===1&&ai.length===1,'web routes');
    for(const card of [saves[0],drafts[0],ai[0]]){
      check(card.positive===expected&&card.image_url===src&&card.favorite&&!card.auto_captured,
            'wrong entry: '+JSON.stringify(card));
      if(id==='nai_bot')check(card.title==='淡彩','section heading');
    }
    check(JSON.parse(writes.at(-1)).positive===expected,'copy only');
    if(id==='taste_universe'){
      document.querySelector('code').outerHTML='<span data-artist="first"></span><span data-artist="second" data-weight="1.2"></span>';
      key('d');await wait();
      check(drafts.at(-1).positive==='artist:first, 1.2::artist:second::','artist weights');
    }
    if(id==='tags_gallery'){
      const sample=$('photo');
      sample.parentElement.innerHTML='<h2>晨雾</h2><p class="prompt">artist:cloud, rainy day</p><p class="negative">bad hands</p>';
      document.querySelector('.gallery-item').prepend(sample);
      move(sample);key('s');await wait();key('D');await wait();$('naiDeskAI').click();await wait();
      for(const card of [saves.at(-1),drafts.at(-1),ai.at(-1)])
        check(card.positive==='artist:cloud, rainy day'&&card.negative==='bad hands'&&card.title==='晨雾','positive / negative');
      sample.parentElement.replaceWith(sample);
      const row=document.createElement('div');
      sample.replaceWith(row);
      row.innerHTML='<div><img width=72 height=72><code>artist:wrong</code></div><div data-negative="rain" data-prompt="artist:right"></div>';
      row.lastChild.append(sample);move(sample);key('D');await wait();
      check(drafts.at(-1).positive==='artist:right'&&drafts.at(-1).negative==='rain','card isolation');
    }
    move($('tiny'));check(!$('naiDeskBar').offsetWidth,'tiny image ignored');
  }else{
    check(!saves.length&&!drafts.length&&!ai.length,'no generic fallback for precise sites');
    check(catalog.map(([op])=>op).join(',')==='save,send,ai,lookup'&&catalog.every(([,url])=>url===src),'precise routes');
  }
})().then(()=>parent.done(id,'ok'),error=>parent.done(id,String(error.stack)));
"""


class QuickTagBrowserTest(unittest.TestCase):
    def test_five_injected_pages(self):
        children = []
        for site in ARTIST_SITES:
            key = site['id']
            src, markup, expected = CASES[key]
            markup = markup.format(img='<img id="photo" style="width:560px;height:220px">',
                                   copy='<button id="native">复制画师串</button>')
            args = json.dumps([site['url'], ARTIST_SITES, key, src, expected], ensure_ascii=False)
            # Shadow location only; no external resources are fetched.
            script = ('const [url,sites,id,src,expected]=' + args + ';\n((location)=>{\n'
                      + SETUP + INJECT_JS + CHECKS + '\n})(new URL(url));')
            if not children:
                subprocess.run(['node', '--check', '-'], input=script, encoding='utf-8', check=True)
            children.append('<!doctype html><meta charset=utf-8><body>' + markup +
                            '<textarea id="area">artist:selection</textarea><input id="secret" type="password">'
                            '<img id="tiny" width="45" height="48" src="data:,"><script>' + script + '</script>')
        shell = """<!doctype html><meta charset=utf-8><body><pre id="result"></pre><script>
const reports={};
function done(id,outcome){
  reports[id]=outcome;document.getElementById('result').textContent=JSON.stringify(reports);
}
</script>"""
        frames = ''.join('<iframe width="1000" height="620" srcdoc="' + html.escape(child) + '"></iframe>'
                         for child in children)
        with tempfile.TemporaryDirectory(prefix='quicktag_ui_', dir=ROOT) as temp:
            page = Path(temp) / 'test.html'
            page.write_text(shell + frames, encoding='utf-8')
            chrome = Path(os.environ['PROGRAMFILES']) / 'Google/Chrome/Application/chrome.exe'
            run = subprocess.run([os.environ.get('CHROME_BIN', str(chrome)), '--headless=new',
                                  '--disable-gpu', '--in-process-gpu', '--no-sandbox',
                                  '--disable-background-networking', '--disable-sync', '--disable-extensions',
                                  '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
                                  '--user-data-dir=' + str(page.parent / 'profile'), '--window-size=1140,800',
                                  '--virtual-time-budget=6500', '--dump-dom', page.as_uri()],
                                 timeout=30, check=True, encoding='utf-8', capture_output=True)
            result = re.search(r'<pre id="result">(.*?)</pre>', run.stdout, re.S)
            self.assertTrue(result and result[1], run.stderr)
            self.maxDiff = None
            self.assertEqual(json.loads(html.unescape(result[1])), dict.fromkeys(CASES, 'ok'))
