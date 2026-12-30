'use strict';
(async () => {
  const report = document.createElement('pre');
  report.id = 'walk-report';
  report.hidden = true;
  document.body.append(report);
  const result = {steps: 0, errors: []};
  const log = () => { report.textContent = JSON.stringify(result); };
  const fail = e => { result.errors.push(String(e?.stack || e)); log(); };
  addEventListener('error', e => fail(e.error || e.message));
  addEventListener('unhandledrejection', e => fail(e.reason));
  console.error = (...items) => fail(items.map(v => v?.stack || v).join(' '));
  log();
  const [reads, pictures, views] = walkthroughFixture;
  const items = ['one', 'two'].map(id => ({id, title: id, turns: 0}));
  const chats = active => ({active, items, history: []});
  const saved = [];
  window.pywebview = {api: {
    ...Object.fromEntries(Object.entries(reads).map(([name, value]) => [name, async () => structuredClone(value)])),
    image: async id => structuredClone(pictures[id]),
    image_lineage_thumbnails: async ids => Object.fromEntries(ids.map(id => [id, pictures[id].image])),
    image_reverse_state: async () => ({}),
    ai_default_instruction: async () => '',
    gallery_previews: async ids => Object.fromEntries(ids.map(id => [id, pictures[id].image])),
    gallery_snapshot: async (_, __, folder) => structuredClone(views[folder ?? 'None']),
    set_gallery_folder: async () => {},
    save_workspace_tabs: async tabs => tabs,
    save_ai_workspace: async (_, state) => state,
    ai_conversations: async () => chats('one'),
    ai_select_chat: async (_, id) => chats(id),
    activate_image_draft: async id => structuredClone(pictures[id].snapshot),
    save_ui_language: async code => code,
    artist_open_quicktag: async () => { throw Error('tour must not open an external site'); },
    save_walkthrough: async value => saved.push(value)
  }};
  // Explicitly exercise both the automated and the first-run path in a fresh profile.
  if(location.hash === '#first') Object.defineProperty(navigator, 'webdriver', {value: false});
  else window.__DESK_TEST__ = true;
  dispatchEvent(new Event('pywebviewready'));
  if (!location.hash) return;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const check = (ok, name) => { if (!ok) throw Error(name); };
  for (let i = 0; i < 80 && !window.__deskInitDone; i++) await wait(20);
  check(window.__deskInitDone && $('aiWorkspaceRetry').hidden, 'desktop initialized');
  const key = (key, ctrlKey = false) => document.body.dispatchEvent(
    new KeyboardEvent('keydown', {key, ctrlKey, bubbles: true, cancelable: true}));
  const tour = $('walkthrough'), pref = 'desk.walkthrough.v1';
  await wait(800);
  if (location.hash === '#first') {
    check(tour.open && tour.dataset.step === '1', 'first visit starts automatically');
    key('Escape');
    check(!tour.open && localStorage.getItem(pref) === 'skipped', 'first visit dismissed');
    result.steps = 1;
    log();
    return;
  }
  check(!tour.open, 'no automatic tour on test pages');
  const input = $('chatInput');
  input.value = '  trees  ';
  for (const b of document.querySelectorAll('#chatQuickActions [data-v2-ai-action]')) {
    b.click();
    check(b.classList.contains('is-on') && b.ariaPressed === 'true', 'quick on');
    check(input.value === '  trees  ', 'typed text untouched');
    b.click();
    check(b.ariaPressed === 'false' && !b.classList.contains('is-on'), 'quick off');
  }
  const clean = () => !tour.open && $('liveMangaBoard').hidden && !$('walkthroughPage')
    && !$('artistPanel').checkVisibility() && !document.querySelector('dialog[open],:popover-open');
  const before = JSON.stringify(draft);
  $('appGuideBtn').click();
  check($('walkthroughStart').checkVisibility(), 'help entry');
  const cards = [...$('appGuideList').querySelectorAll('.app-guide-card')];
  check(cards.length === 48 && reads.artist_sites.length === 5, '44 original and 4 quick guides; five sites');
  check(document.querySelector('[data-relay="open_gallery"]').textContent.includes('画风图鉴 · 投稿赚积分'),
    'account gallery link preserved');
  for (const [index, terms] of [
    ['新手必看第一课', 'V5 Curated', '23–28', '5.0–6.5', '832×1216', 'Seed', 'Euler Ancestral', 'Noise Schedule', 'Anlas'],
    ['5 大开源画师图鉴','自动保存', ...reads.artist_sites.map(site => site.name), '复制自动收藏', '仅看收藏', '随机混搭'],
    ['DeepSeek', 'Gemini', '21 个', '提示词', '专注执行', '自由释放'],
    ['工作台核心功能速查表', '核心锁定', '5×5', '2×', '42', 'A/B', 'Ctrl+K']
  ].entries()) {
    const card = cards[index];
    check(terms.every(term => card.textContent.includes(term)), 'guide card '+index);
    check(card.querySelector('p strong') && !card.textContent.includes('**'), 'guide emphasis '+index);
    check(card.querySelector('p').textContent.split('\n').every(line => line.length <= 60), 'quick list '+index);
    check(card.querySelector('[data-guide-jump]'), 'direct shortcut '+index);
  }
  const jump = target => $('appGuideList').querySelector('[data-guide-jump="'+target+'"]').click();
  jump('artist');
  check($('artistPanel').checkVisibility() && $('appGuidePopover').hidden, 'jump to local atlas');
  $('artistBack').click();
  $('appGuideBtn').click();
  jump('ai');
  check($('aiQuickSwitcherPopover').open, 'jump to AI switcher');
  $('aiQuickClose').click();
  $('appGuideBtn').click();
  jump('search');
  check($('quickCommandDialog').open, 'jump to command search');
  $('quickCommandDialog').close();
  $('appGuideBtn').click();
  jump('params');
  check($('starterTaskName').textContent.includes('参数调校'), 'jump to parameter tasks');
  $('starterTaskBack').click();
  const drawer = $('model').closest('.parameter-drawer');
  const initialOpen = drawer.open;
  drawer.open = false;
  document.querySelector('[data-start-route="params"]').click();
  const paramSteps = ['model', 'size', 'steps', 'scale', 'seed', 'generateBtn'];
  check($('starterSteps').children.length === paramSteps.length, 'all parameter steps');
  for (const [i, id] of paramSteps.entries()) {
    $('starterSteps').children[i].click();
    check($(id).checkVisibility() && $(id).classList.contains('starter-highlight'), 'locate '+id);
    check($('starterTipText').textContent.length > 15 && $('starterHint').checkVisibility(), 'hint '+id);
    $('starterStepBack').click();
  }
  for (const id of [...paramSteps.slice(0,-1),'sampler','noise_schedule','noiseSchedule']) {
    check($(id).title.length > 15, 'tooltip '+id);
  }
  $('appGuideStart').click();
  drawer.open = false;
  $('walkthroughStart').click();
  const targets = [
    [1,'accountBtn'], [2,'chatQuickActions','chatInput','aiChatMode'], [3,'aiQuickSwitcherBtn'],
    [4,'positive','addCharacter'], [5,'model','size'], [6,'steps'], [7,'scale','seed'], [8,'sampler','noise_schedule'],
    [9,'artistQuickBtn','preciseReferenceQuickBtn','artistPanel','artistQuicktag','artistSitePicker'],
    [10,'imageStage','gallerySection'], [11,'walkthroughPage','mangaStudioDialog'],
    [12,'advancedPromptsToggle','topSendFilterToggle','appGuideBtn','conciseModeToggle'], [13,'costPanel','generateBtn']
  ];
  result.screens = 0;
  for (const [step, ...ids] of targets) {
    // Headless virtual time need not deliver ResizeObserver. Lay out, scroll, then remeasure.
    dispatchEvent(new Event('resize'));
    await wait(300);
    dispatchEvent(new Event('resize'));
    check(tour.open && tour.dataset.step === String(step), 'step '+step);
    check($('walkthroughCount').textContent === step+' / '+targets.length, 'counter');
    const lines = [...$('walkthroughText').children];
    const lineHeight = parseFloat(getComputedStyle($('walkthroughText')).lineHeight);
    const boxes = lines.map(row => row.getBoundingClientRect());
    check(lines.length === 3 && lines.every((row, i) => row.querySelector('strong') &&
      boxes[i].height <= lineHeight+1 && (!i || boxes[i].top >= boxes[i-1].bottom)),
      'three short labeled rows '+step+': '+boxes.map(box => [box.top,box.bottom]));
    const text = $('walkthroughText').textContent;
    if(step === 5)check(['V5 Full','1MP','832×1216','2×'].every(term => text.includes(term)), 'size tips');
    if(step === 6)check(['23–28','Opus','扣点'].every(term => text.includes(term)), 'step tips');
    if(step === 7)check(['5.0–6.5','留空','锁定'].every(term => text.includes(term)), 'scale and seed tips');
    const spot = $('walkthroughSpot').getBoundingClientRect();
    const card = $('walkthroughCard').getBoundingClientRect();
    check(card.left >= spot.right || card.right <= spot.left || card.top >= spot.bottom || card.bottom <= spot.top,
      'text does not cover spotlight '+step);
    for (const id of ids) {
      check($(id).checkVisibility(), 'visible: '+id);
      if (id === 'artistPanel' || id === 'mangaStudioDialog') continue;
      const box = $(id).getBoundingClientRect();
      check(box.left >= spot.left && box.right <= spot.right && box.top >= spot.top && box.bottom <= spot.bottom,
        'inside spotlight: '+id);
    }
    if(step>=5 && step<=8){
      const rects = ids.map(id => $(id).getBoundingClientRect());
      const bounds = side => rects.map(rect => rect[side]);
      check(spot.width <= Math.max(...bounds('right'))-Math.min(...bounds('left'))+14 &&
        spot.height <= Math.max(...bounds('bottom'))-Math.min(...bounds('top'))+14, 'tight parameter focus '+step);
    }
    check($('liveMangaBoard').hidden === (step !== 11), 'manga transition');
    check(!$('mangaStudioDialog').open, 'no editor session');
    check($('artistPanel').checkVisibility() === (step === 9), 'artist panel cleanup');
    check(drawer.open === (step >= 5 && step <= 8), 'parameters open only on parameter steps');
    if (step === 2) {
      key('ArrowLeft');
      check(tour.dataset.step === '1', 'previous');
      key('Enter');
    }
    if (ids.includes('sampler')) {
      check($('walkthroughText').textContent.includes('Euler Ancestral'), 'sampling explanation');
      key('ArrowLeft');
      check($('walkthroughText').textContent.includes('5.0–6.5'), 'back from sampling');
      key('ArrowLeft');
      check($('walkthroughText').textContent.includes('23–28'), 'back to steps');
      key('ArrowRight');
      key('ArrowRight');
    }
    if (step === 11) {
      $('walkthroughBack').click();
      check($('liveMangaBoard').hidden && !$('walkthroughPage'), 'leave preview backwards');
      key('ArrowRight');
    }
    if (step === 3) key('ArrowRight');
    else $('walkthroughNext').click();
    result.steps = step;
    result.screens++;
    log();
  }
  check(clean() && saved.at(-1) === 'completed' && localStorage.getItem(pref) === 'completed', 'complete');
  drawer.open = initialOpen;
  key('k', true);
  check($('quickCommandDialog').open, 'Ctrl+K');
  $('quickCommandInput').value = 'walkthrough';
  $('quickCommandInput').dispatchEvent(new Event('input'));
  $('quickCommandList').firstElementChild.click();
  check(tour.open, 'replay via command palette');
  for (let n=1; n<11; ++n) key('ArrowRight');
  check($('walkthroughPage') && !$('liveMangaBoard').hidden, 'manga preview on replay');
  $('walkthroughSkip').click();
  check(clean() && localStorage.getItem(pref) === 'skipped', 'skip from manga');
  check(input.value === '  trees  ' && JSON.stringify(draft) === before && !draftDirty, 'no draft changes');
  $('walkthroughStart').click();
  $('walkthroughNever').click();
  check(clean() && localStorage.getItem(pref) === 'off', 'opt out');
  $('walkthroughAuto').click();
  check(!localStorage.getItem(pref) && saved.at(-1) === '', 'enable auto again');
  $('walkthroughAuto').click();
  check(localStorage.getItem(pref) === 'off', 'disable auto again');
  if (typeof DeskI18n !== 'undefined') {
    for (const lang of ['en','ja']) {
      $('uiLanguage').value = lang;
      await $('uiLanguage').onchange();
      $('walkthroughStart').click();
      for (const [title,...rows] of walkthroughSteps) {
        await wait(5);
        check($('walkthroughTitle').textContent !== title && !$('walkthroughText').textContent.includes(rows[0][1]), lang+' '+title);
        $('walkthroughNext').click();
      }
      check(clean(), 'translated tour exits');
    }
    $('uiLanguage').value = 'zh-CN';
    await $('uiLanguage').onchange();
  }
  const list = $('chatMessages');
  const history = Array.from({length: 20}, (_, i) => [
    {role:'user',request_id:'demo'+i,content:v2AIInstruction('polish')+'\n\nclouds '+i},
    {role:'assistant',request_id:'demo'+i,content:JSON.stringify({positive:'clouds', negative:'', characters:[]})}
  ]).flat();
  window.pywebview.api.ai_select_chat = async (_, id) => ({...chats(id),history});
  await changeChatConversation('two');
  const settled = async () => {
    // --dump-dom advances virtual timers without necessarily painting a frame.
    // Drive the same post-layout hook there; in real time await the ResizeObserver.
    if(location.hash === '#verify') restoreChatListView(list);
    else for(let i = 0; i < 24 && list.dataset.restore; ++i) await wait(40);
    check(!list.dataset.restore, 'chat history restored after layout');
  };
  await settled();
  check(list.children.length === history.length && list.firstChild.textContent.endsWith('] clouds 0'), 'short restored history');
  check(!list.textContent.includes(v2AIInstruction('polish')), 'no rule in bubbles');
  list.querySelector('details').open = true;
  list.scrollTop = 46;
  // Chromium's virtual clock does not always dispatch programmatic scroll events.
  if(location.hash === '#verify') list.dispatchEvent(new Event('scroll'));
  else await wait(120);
  const top = list.scrollTop;
  check(top > 0, 'history scrolls');
  await changeChatConversation('one');
  await settled();
  await changeChatConversation('two');
  await settled();
  check(list.querySelector('details').open && Math.abs(list.scrollTop-top) < 2,'restore reading position '+JSON.stringify([list.querySelector('details').open,top,list.scrollTop,list.dataset.restore,chatListViews.get(list.id+list.dataset.scope)]));
  await quickBrowseFolder('A');
  check(images.length === 2 && images.every(im => im.folder === 'A'), 'show folder');
  await activateGalleryImage(images[0].id);
  await aiWorkspaceRestoring;
  check(!switchingImage && draftImageId === images[0].id && aiWorkspaceRestoredId === editorAIWorkspace(), 'switch image');
  const opened = [], picker = $('artistSitePicker');
  api.artist_open_quicktag = async id => opened.push(id);
  $('artistQuickBtn').click();
  check(picker.options[0].textContent === '5 站' && picker.options.length === reads.artist_sites.length+1,
    'five sites and one placeholder');
  $('artistQuicktag').click();
  for (const option of [...picker.options].slice(1)) {
    picker.value = option.value;
    picker.dispatchEvent(new Event('change'));
  }
  check(opened.join() === ['quicktag', ...reads.artist_sites.map(site => site.id)].join(), 'five local shortcuts');
  const local = ['ink','sky'].map(id => ({id, name:id, text:'artist:'+id, category:'v5_artist', favorite:false}));
  api.artist_styles = async () => structuredClone(local);
  api.artist_toggle_favorite = async (id, favorite) => ({...local.find(item => item.id === id), favorite});
  await loadArtistStyles(false);
  const star = () => $('artistList').querySelector('[data-artist-favorite]');
  star().click();
  await wait(0);
  check(star().textContent === '★' && $('artistFavoriteCount').textContent === '1', 'star on card');
  $('artistFavoriteFilter').click();
  check($('artistList').querySelectorAll('.artist-card').length === 1, 'favorites only');
  star().click();
  await wait(0);
  check(!star() && $('artistFavoriteCount').textContent === '0', 'unstarring hides card');
  $('artistFavoriteFilter').click();
  check(star().textContent === '☆' && $('artistList').querySelectorAll('.artist-card').length === 2, 'all cards again');
  draft.core.positive = 'fixed style';
  draft.core.positive_locked = true;
  draft.positive = 'sky';
  draft.negative = 'noise';
  const stableFields = () => JSON.stringify({...draft, positive:null, negative:null});
  const snapshot = stableFields();
  for (let i = 0; i < 2; i++) receiveWebArtistEntry({title:'ink',positive:'artist:ink, sky',negative:'fog'});
  check(draft.positive === 'sky, artist:ink' && draft.negative === 'noise, fog', 'merge once by side');
  check(snapshot === stableFields() && !$('artistPanel').checkVisibility(), 'preserve core lock, characters and parameters');
  result.done = true;
  log();
})();
