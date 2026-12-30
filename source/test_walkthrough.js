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
  $('walkthroughStart').click();
  const targets = [['accountBtn'], ['chatQuickActions','chatInput'], ['aiQuickSwitcherBtn'],
    ['positive','addCharacter'], ['artistQuickBtn','preciseReferenceQuickBtn','artistPanel'],
    ['imageStage','gallerySection'], ['walkthroughPage','mangaStudioDialog'], ['generateBtn']];
  for (const [i, ids] of targets.entries()) {
    await wait(300);
    check(tour.open && tour.dataset.step === String(i+1), 'step '+(i+1));
    check($('walkthroughCount').textContent === (i+1)+' / 8', 'counter');
    for (const id of ids) check($(id).checkVisibility(), 'visible: '+id);
    check($('liveMangaBoard').hidden === (i !== 6), 'manga transition');
    check(!$('mangaStudioDialog').open, 'no editor session');
    check($('artistPanel').checkVisibility() === (i === 4), 'artist panel cleanup');
    if (i === 1) {
      key('ArrowLeft');
      check(tour.dataset.step === '1', 'previous');
      key('Enter');
    }
    if (i === 6) {
      $('walkthroughBack').click();
      check($('liveMangaBoard').hidden && !$('walkthroughPage'), 'leave preview backwards');
      key('ArrowRight');
    }
    if (i === 2) key('ArrowRight');
    else $('walkthroughNext').click();
    result.steps++;
    log();
  }
  check(clean() && saved.at(-1) === 'completed' && localStorage.getItem(pref) === 'completed', 'complete');
  key('k', true);
  check($('quickCommandDialog').open, 'Ctrl+K');
  $('quickCommandInput').value = 'walkthrough';
  $('quickCommandInput').dispatchEvent(new Event('input'));
  $('quickCommandList').firstElementChild.click();
  check(tour.open, 'replay via command palette');
  for (let n=1; n<7; ++n) key('ArrowRight');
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
      for (const [title,text] of walkthroughSteps) {
        await wait(5);
        check($('walkthroughTitle').textContent !== title && $('walkthroughText').textContent !== text, lang+' '+title);
        $('walkthroughNext').click();
      }
      check(clean(), 'translated tour exits');
    }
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
  result.done = true;
  log();
})();
