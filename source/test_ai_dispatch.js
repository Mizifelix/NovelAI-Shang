'use strict';
// Offline smoke test: real send, draft commit, task polling and generation receipt.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fields = {}, timers = new Set();
const context = vm.createContext({
  MutationObserver: class { disconnect(){} observe(){} }, Event, Node: {TEXT_NODE:3,ELEMENT_NODE:1},
  assert, timers, tick: () => new Promise(resolve => setImmediate(resolve)),
  setTimeout(callback) { timers.add(callback); return callback; },
  clearTimeout(callback) { timers.delete(callback); },
  window: {addEventListener() {}}, ResizeObserver: class {}, IntersectionObserver: class {},
  Option: class { constructor(text, value) { Object.assign(this, {text, value}); } },
  document: {documentElement:{}, body:{}, dispatchEvent(){}, getElementById: id => fields[id] ??= {
    value:'', dataset:{}, options:[], setAttribute(){}, classList:{toggle(){},remove(){}},
    add(option) { this.options.push(option); }
  }}
});
for (const file of ['locale.js','i18n.js','app.js','ai-auto-generation.js','ai-workspaces.js','ai-status.js','chatgpt.js','v2-ai-composer.js',
                    'send-filter.js','prompt-import.js','prompt-chunks.js','prompt-core.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'ui',file),'utf8'), context, {filename:file});
}

async function run() {
  const quote = Promise.withResolvers(), applied = Promise.withResolvers(), rules = Promise.withResolvers();
  const held = new Promise(() => {}), noop = () => {};
  const events = [], warnings = [], jobs = [];
  let next = 0, gallery = 0, tabs = 0, workspaceWrites = 0;
  Object.assign(globalThis, {
    currentAI: () => 'demo', currentAIModel: () => 'model', newPromptCoreId: () => String(++next),
    aiRequestSelection: () => ({pid:'demo',model:'model',reasoning:{}}),
    aiAttachments: [], aiAttachmentPending: new Set(), aiOptions: {image_input:true},
    aiOptionsSaving:false, aiModelSaving:false,
    aiAttachmentScope: () => ({key:visibleChatKey()}), quicktagAIScope:visibleChatKey,
    usesImageInformation:noop, referenceSnapshots:() => [], aiSkillSelection:noop,
    rememberSentAIInstruction:async () => { throw Error('instruction'); },
    effectiveSendFilter:() => ({}), advancedPromptsActive:() => false, currentCoreReviewDraft:() => draft,
    captureWorkspaceSendFilter:sourceWorkspace => ({sourceWorkspace,sourceLocalFilter:null}),
    mergeWorkspaceSendFilter:() => ({}), renderAIAttachments:noop, updateAIAttachments:noop,
    conciseModeEnabled:false, renderFailureAnalysis:noop, maybeAnalyzeFailures:noop,canAnalyzeFailure:()=>false,
    refreshV2WorkspaceTabs:() => ++tabs, syncImageNamingUI:noop, syncWorkflowCoreUI:noop
  });
  renderChatTaskCounts = renderChatState = renderPresets = renderDraft = appendChatViewWarning = noop;
  refreshGalleryTaskOrder = () => ++gallery;
  chatActionsBusy = () => false;
  chatContext = () => ({});
  const planner = planChatReplacement;
  planChatReplacement = result => ({draft:result});
  toast = text => warnings.push(text);
  runGenerationTask = async task => { jobs.push(task); task.completed = task.count; };
  chatConversationWorkspace = 'draft'; chatConversationProvider = 'demo';
  chatConversations = {active:'c',items:[{id:'c',title:'test'}]};
  aiWorkspaceStates.set('draft',{active:'demo',profiles:{demo:{model:'model',options:{},profile_id:null}}});
  aiAutoGenerateEnabled = true;
  draft = {model:'model',positive:'before',negative:'',characters:[],seed:7,count:1};
  api = {
    quote_cost:() => { events.push('quote'); return quote.promise; },
    save_ai_workspace:() => { workspaceWrites++; return held; },
    ai_applied:() => applied.promise, ai_request_status:() => held,
    ai_generation_status:() => held,
    ai_conversations:() => { events.push('history'); return held; },
    ai_auto_generation_snapshot:async () => ({draft:clone(draft),filter:{}}),
    ai_ask:async () => { events.push('ask'); return {prompts:{...draft,positive:'after'}}; },
    checkpoint:async () => events.push('checkpoint'),
    save_draft:async () => { events.push('save'); return {saved:true,image_id:null}; }
  };
  async function send() {
    $('chatInput').value = 'edit';
    let done = false;
    const result = sendChatPrompt().then(() => { done = true; });
    await tick();
    assert.ok(done, 'a noncritical RPC blocked the send');
    await result;
    const task = selectedAIRequest();
    assert.equal(isAIRequestActive(task),false);
    assert.equal($('chatManualApply').disabled,false);
    assert.equal($('aiStatusClear').disabled,false);
    assert.doesNotMatch($('chatStatus').textContent,/正在发送|等待填入|正在填入/);
    assert.equal(timers.size,0);
    return task;
  }

  sendFilterWrite=rules.promise;
  const first = await send();
  assert.equal(workspaceWrites,1);
  assert.equal(await Promise.race([aiChoiceSaving,tick().then(() => 'blocked')]),undefined);
  assert.deepEqual(events,['quote','ask','checkpoint','save','history']);
  assert.equal(draft.positive,'after');
  assert.equal(first.activity.status,'applied');
  assert.equal(jobs.length,0);
  rules.resolve();
  sendFilterWrite=null;
  await tick();
  assert.ok(first.autoGenerationReceipt.snapshot);
  assert.equal(jobs.length,0);
  quote.resolve({known:true,per_image:9});
  await tick();
  assert.equal(jobs.length,1); assert.equal(jobs[0].maxCost,9);
  assert.equal(isAIRequestActive(first),false);
  applied.resolve({...first.activity,auto_generation:{status:'running'}});
  await tick();
  assert.equal(first.activity.auto_generation.status,'completed');
  assert.equal(isAIRequestActive(first),false);

  draftDirty = true; draft.positive = 'edited';
  let saves = 0;
  api.save_draft = async () => {
    if (++saves===1) throw Error('draft save');
    return {saved:true,image_id:null};
  };
  api.ai_conversations = async () => { throw Error('history read'); };
  api.quote_cost = async () => { throw Error('quote failed'); };
  api.ai_applied = async () => { throw Error('status write'); };
  assert.equal((await send()).activity.status,'applied');
  assert.equal(saves,2); assert.equal(draft.positive,'after'); assert.equal(jobs.length,1);
  for(const reason of ['draft save','history read','quote failed','status write','instruction'])
    assert.ok(warnings.some(message => message.includes(reason)),reason);

  aiAutoGenerateEnabled = draftDirty = false;
  api.checkpoint = async () => { throw Error('commit failed'); };
  assert.equal((await send()).activity.status,'not_applied');
  assert.equal($('chatManualApply').hidden,false);
  api.checkpoint = noop;
  await applyPendingChatResult();
  assert.equal(selectedAIRequest().activity.status,'applied');
  assert.equal(selectedAIRequest().applying,false);

  const reply = Promise.withResolvers();
  api.ai_ask = () => reply.promise;
  $('chatInput').value = 'slow';
  const waiting = sendChatPrompt(), task = selectedAIRequest();
  const baseline = [gallery,tabs];
  for(let i=1;i<=20;i++)updateAIRequest(task,{...task.activity,status:'receiving',received_chars:i,raw_text:'x'.repeat(i)});
  updateAIRequest(task,{...task.activity,elapsed:2});
  assert.equal($('aiResponseText').textContent,'x'.repeat(20));
  assert.deepEqual([gallery,tabs],baseline);
  draft.positive = 'newer edit';
  reply.resolve({prompts:{...draft,positive:'stale'}});
  await waiting;
  assert.equal(draft.positive,'newer edit');
  assert.equal(task.activity.status,'not_applied'); assert.equal(isAIRequestActive(task),false);
  const stale = Promise.withResolvers();
  api.ai_ask = async () => { throw Error('offline'); };
  api.ai_request_status = () => stale.promise;
  const failed = await send();
  assert.equal(failed.activity.status,'error');
  assert.equal($('chatInput').value,'edit');
  stale.resolve({...failed.activity,status:'receiving'});
  await tick();
  assert.equal(failed.activity.status,'error');

  const buttons=Object.keys(v2AIRules).map(key=>({
    dataset:{v2AiAction:key},classList:{toggle(name,on){assert.equal(name,'is-on');this.on=on;}},
    setAttribute(name,value){this[name]=value;},click(){stageV2AIInstruction(key);}
  }));
  document.querySelectorAll=selector=>{assert.equal(selector,'[data-v2-ai-action]');return buttons;};
  globalThis.syncReferenceStyleChoice=noop;
  const input=$('chatInput'),wire=[];
  input.focus=noop;
  api.ai_ask=async(pid,text)=>{wire.push(text);return {prompts:clone(draft)};};
  for(const button of buttons){
    input.value='  keep my text  ';
    button.click();
    assert.equal(input.value,'  keep my text  ');
    assert.equal(button['aria-pressed'],'true');assert.ok(button.classList.on);
    button.click();
    assert.equal(button['aria-pressed'],'false');assert.ok(!button.classList.on);
  }
  input.value='';
  stageV2AIInstruction('polish');
  assert.equal(input.value,'');
  assert.equal(isChatSendKey({key:'Enter'}),true);
  assert.equal(isChatSendKey({key:'Enter',shiftKey:true}),false);
  assert.equal(isChatSendKey({key:'Enter',isComposing:true}),false);
  await sendChatPrompt();
  assert.equal(wire[0],v2AIInstruction('polish'));
  assert.equal(v2AIDisplayText(selectedAIRequest().inputText),'[优化提示词]');
  assert.equal(isChatSendKey({key:'Enter'}),false);
  assert.equal(v2AIModes.size,0);
  conciseModeEnabled=true;
  input.value='改成夜晚下雪';
  for(const key of ['style','character_swap','style','viewpoint'])stageV2AIInstruction(key);
  assert.equal(input.value,'改成夜晚下雪');
  await sendChatPrompt();
  assert.equal(wire[1],[v2AIInstruction('style'),v2AIInstruction('viewpoint'),'改成夜晚下雪'].join('\n\n'));
  assert.equal(selectedAIRequest().instructionText,wire[1]);
  assert.equal(v2AIDisplayText(wire[1]),'[只换画风][换视角] 改成夜晚下雪');
  assert.equal(input.value,'');assert.equal(v2AIModes.size,0);
  assert.equal(refillV2AIMessage(wire[1]),'改成夜晚下雪');
  assert.equal(v2AIMessage('改成夜晚下雪'),wire[1]);
  resetV2AIModes();
  aiChatMode='pure_chat';
  const picker=$('uiLanguage');
  DeskI18n.init('zh-CN',{save_ui_language:async code=>code});
  for(const [code,label] of [['en','Free Release'],['ja','フリー解放'],['zh-CN','自由释放']]){
    picker.value=code;await picker.onchange();
    assert.equal(DeskI18n.translate('自由释放'),label);
    assert.equal(DeskI18n.translate('自由释放模式'),code==='zh-CN'?'自由释放模式':label);
    for(const key of [SHANG_FREE_HINT,SHANG_FREE_HINT+'，正在写词…','自由释放与进度','自由释放记录',
        ...Object.values(v2AIFreeIntents).map(intent=>'本轮仅添加短句：'+intent)]){
      const shown=DeskI18n.translate(key);
      assert.equal(shown===key,code==='zh-CN',key);
      if(code==='en')assert.doesNotMatch(shown,/[一-鿿]/);
    }
  }
  const settings={prompt:'base',strict_prompt:'strict',free_prompt:'custom'};
  $('chatFixedPromptDialog').showModal=noop;
  $('chatFixedPromptMode').children=[];
  api.ai_instructions=async()=>settings;
  api.ai_save_instructions=async(text,mode)=>{assert.equal(mode,'pure_chat');return {...settings,free_prompt:text};};
  api.ai_reset_instructions=async mode=>{assert.equal(mode,'pure_chat');return {...settings,free_prompt:'default'};};
  await openChatInstructions();
  const editor=$('chatFixedPromptText');
  assert.equal(editor.value,'custom');
  editor.value='edited';await saveChatInstructions();
  assert.equal(chatState.free_prompt,'edited');
  await saveChatInstructions(true);
  assert.equal(editor.value,'default');assert.equal(chatState.free_prompt,'default');
  assert.equal(v2AIMessage('plain'),'plain');
  for(const button of buttons){
    button.click();
    const intent=v2AIMessage('');
    assert.ok(intent.length>0&&intent.length<20);
    assert.doesNotMatch(intent,/协议|权重|冲突|删|四区|置顶/);
    assert.equal(v2AIMessage('plain'),intent+'\n\nplain');
    button.click();
  }
  for(const key of ['character_swap','style','viewpoint'])stageV2AIInstruction(key);
  input.value='雨夜';
  assert.equal(isChatSendKey({key:'Enter'}),true);
  const original=ensurePromptCores({model:'model',positive:'sun',negative:'blur,  rain,\nwind',
    characters:[newPromptCharacter('A')],seed:7,count:1});
  original.core={...original.core,positive_locked:true,positive:'watercolor'};
  original.prompt_chunks.negative.push({enabled:true,locked:true,text:'logo'});
  original.characters[0].core={...original.characters[0].core,negative_locked:true,negative:'mask'};
  original.characters[0].positive='red coat, standing';
  const filters={enabled:true,minor_protection:false,scene_positive:'',scene_negative:'rain',
    character_positive:'red coat',character_negative:''};
  const prompts={positive:'from behind, facing viewer',negative:'blur, wind',unchanged:['negative'],
    core:{positive:'oil'},characters:[{source_index:0,name:'A',positive:'looking at viewer',negative:'from behind',
      core:{negative:'glasses'}}],seed:111,count:99};
  draft=clone(original);
  const checkpoints=[];
  api.checkpoint=async value=>checkpoints.push(value);
  effectiveSendFilter=()=>filters;
  advancedPromptsActive=()=>true;
  planChatReplacement=planner;
  const reconcile=reconcileViewConflictsForInstruction;
  let cleanups=0;
  reconcileViewConflictsForInstruction=(...args)=>{cleanups++;return reconcile(...args);};
  api.ai_ask=async(...args)=>{
    wire.push(args);
    aiChatMode='prompt'; // Submission, not the current tab, determines the writeback policy.
    return {mode:'pure_chat',workspace_id:args[12],request_id:args[6],prompts};
  };
  await sendChatPrompt();
  assert.equal(selectedAIRequest().activity.status,'applied',$('chatStatus').textContent);
  assert.equal(wire[2][1],'只换画风。\n\n换个机位。\n\n雨夜');
  assert.equal(wire[2][14],null);assert.equal(wire[2][18],'pure_chat');
  assert.equal(v2AIModes.size,0);
  assert.deepEqual(checkpoints,[original]);
  assert.equal(cleanups,0);
  assert.equal(draft.positive,prompts.positive);assert.equal(draft.negative,original.negative);
  assert.equal(draft.characters[0].positive,'red coat, looking at viewer');
  assert.equal(draft.characters[0].negative,'from behind');
  assert.deepEqual(draft.core,original.core);
  assert.deepEqual(draft.characters[0].core,original.characters[0].core);
  assert.deepEqual(draft.prompt_chunks,original.prompt_chunks);
  assert.equal(draft.seed,7);assert.equal(draft.count,1);
  // The local bridge must know the original mode; the backend chooses the supported relay mode.
  aiChatMode='pure_chat';
  Object.assign(globalThis,{failureAutoSeen:new Set(),failureAnalysisKey:state=>state.request_id});
  PURE_LOCAL_WORKBENCH=false;
  Object.assign(shangAI,{selected:true,loggedIn:true,config:{enabled:true,model:'deepseek',ai_paid_credits:10}});
  renderShangAI();
  input.value='海边';stageV2AIInstruction('lighting');
  api.ai_ask=async(...args)=>{
    wire.push(args);
    return {prompts:{...prompts,positive:'seaside'},billing:{charged_credits:1,estimated_yuan:0.01,paid_balance_after:9}};
  };
  await sendShangPrompt();
  assert.equal(selectedAIRequest().activity.status,'applied',$('chatStatus').textContent);
  assert.equal(wire[3][1],'细化光影。\n\n海边');assert.equal(wire[3][2],'deepseek');
  assert.equal(wire[3][17],true);assert.equal(wire[3][18],'pure_chat');assert.equal(wire[3][20],true);
  assert.equal(cleanups,0);assert.equal(draft.positive,'seaside');
  shangAI.selected=false;
  for(const mode of ['prompt','strict'])planner(prompts,original,null,filters,null,true,'换成背面',mode);
  assert.equal(cleanups,2);
  aiChatMode='prompt';conciseModeEnabled=false;
  // A task discovered during a workspace restore has no local send() finally.
  const remote = {...failed,id:'remote',owned:false,running:true,activity:{...failed.activity,status:'waiting'}};
  aiRequests.set(remote.id,remote);
  api.ai_request_status = async () => null;
  watchAIRequest(remote);
  const [poll] = timers;
  timers.delete(poll); await poll();
  assert.equal(remote.activity.status,'incomplete');
  assert.equal(isAIRequestActive(remote),false); assert.equal(timers.size,0);

  // Account and history start together; no early publication or wait for the
  // still-held passive workspace save from the original submission.
  const account = Promise.withResolvers(), reads = [];
  const profile={id:'demo',model:'model'};
  Object.assign(globalThis,{
    aiState:{active:'demo',profiles:[profile]}, aiProfile:()=>profile, localAIProfiles:{},
    aiModelCatalogs:new Map(), aiModelCatalog:[], currentAIProfile:()=>profile,
    aiSelecting:false, aiModelsLoading:false, aiModelsError:false, aiModelsRequest:0,
    aiOptionsRequest:0, aiOptionsLoading:false, aiOptionsReady:()=>false,
    renderAPIModelPicker:noop, renderAIOptionChoices:noop, loadSelectedAIModels:noop,
    stageDefaultAIInstruction:noop, syncAIQuickWorkspacePreset:noop
  });
  aiWorkspaceDefaults={profiles:{chatgpt:{profile_id:null,model:''}}};
  aiWorkspaceReady=true;
  setChatModelCatalog=restoreAIWorkspaceView=loadAIActivity=noop;
  renderChatConversations=()=>reads.push('render');
  api.chatgpt_status=()=>{reads.push('account');return account.promise;};
  api.ai_conversations=async()=>{reads.push('history');return chatConversations;};
  const restoring=applyAIWorkspace();
  await tick(); assert.deepEqual(reads,['account','history']);
  account.resolve({sharing:false}); await tick();
  assert.equal(aiSelecting,false);
  await restoring;
  assert.deepEqual(reads,['account','history','render']);
}

vm.runInContext('('+run.toString()+')()',context).then(
  () => console.log('AI dispatch, writeback, generation, polling and one-shot shortcuts: OK'),
  error => { console.error(error); process.exitCode=1; }
);
