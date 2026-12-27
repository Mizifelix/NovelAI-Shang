'use strict';
const workflowParameterKeys = ['model','width','height','steps','scale','seed','sampler','noise_schedule','cfg_rescale','count','precise_references','use_coords'];
let normalDraft, workflowCharacter = 0, workflowPreviews = {}, workflowList = [];
let workflowOutputsSerial=0, workflowPreviewsSerial=0;
const workflowScene = (project=workflow) => project.scenes.find(s => s.id === project.active);
const joinPrompts = (base, current) => [base.trim(), current.trim()].filter(Boolean).join(', ');
const sceneStatusLabel = s => ({draft:'草稿',ready:'已出图',done:'已定稿'}[s.status]);

function composeWorkflowDraft(s=workflowScene(),project=workflow) {
  const index = project.scenes.indexOf(s), previous = project.scenes[index - 1];
  if(!Object.hasOwn(s.parameters,'precise_references'))s.parameters.precise_references=[];
  ensurePromptCores(s.basis);
  return {...clone(s.parameters), model:canonicalImageModel(s.parameters.model), title:`${project.name}_${String(index+1).padStart(2,'0')}_${s.title}`,
    core:clone(s.basis.core),prompt_chunks:clone(s.basis.prompt_chunks),core_review:s.core_review || '',
    positive:joinPrompts(s.basis.positive,s.positive), negative:joinPrompts(s.basis.negative,s.negative),
    characters:s.basis.characters.map((c,i)=>({...clone(c),core_review:s.actions[i].core_review || '',positive:joinPrompts(c.positive,s.actions[i].positive),negative:joinPrompts(c.negative,s.actions[i].negative)})),
    workflow:{project_id:project.id,project_name:project.name,scene_id:s.id,scene:clone(s),
      previous_state:previous ? previous.state : '',previous_image_id:previous ? previous.image_id : null}};
}
function syncWorkflowDraft() {
  const s = workflowScene();
  for (const key of workflowParameterKeys) s.parameters[key] = key==='precise_references'?clone(draft[key]):draft[key];
  if(s.cast_reference_ids)reconcileCastReferences(s);
  draft = composeWorkflowDraft();
  if(hasMangaCast())syncCastHealth(s);
}
function flushWorkflow() {
  syncWorkflowDraft();
  const project = workflow;
  return queueDraftSave(()=>api.save_workflow(clone(project)),'● 分镜已保存');
}
function workflowEdited() { syncWorkflowDraft(); persist(); }

function hasMangaCast(project=workflow){
  return !!(project.cast_bible?.length||project.unified_style?.positive||project.unified_style?.negative);
}
function needsCastInheritance(project){
  const scene=workflowScene(project);
  return project.consistency_lock&&hasMangaCast(project)&&!scene.images.length&&!scene.state.trim()&&
    [scene,...scene.actions].every(item=>!item.positive.trim()&&!item.negative.trim())&&castDrift(scene,project).length;
}

function workflowMangaItems(){
  return workflow.scenes.flatMap((scene,i)=>scene.image_id?[{
    id:scene.image_id,sceneId:scene.id,
    title:[`第 ${i+1} 镜`,scene.title,sceneStatusLabel(scene),scene.state].filter(Boolean).join(' · ')
  }]:[]);
}

const mangaLooks={
  mono:['黑白网点日漫','manga, monochrome, greyscale, screentone, halftone dots, ink lines, clean lineart','color'],
  color:['全彩日系漫/条漫','full color comic, vibrant anime coloring, clean lineart, dramatic lighting','monochrome'],
  action:['热血动作分镜','dynamic angle, foreshortening, speed lines, impact frame, dramatic shading, manga',''],
  shojo:['少女漫柔光网点','shojo manga, delicate lineart, soft screentone, sparkling highlights, emotional framing',''],
  page:['一图多格草图（V5 原生多格）','comic page, multi-panel, sequential art','']
};
const mangaNoText={positive:'silent comic, no text',
  negative:'speech bubble, gibberish text, watermark, text, dialogue, english text, japanese text, gibberish, comic border'};
const mangaSpaceTags={
  auto:'negative space',
  upper_right:'off-center composition, negative space in upper right, subject on left',
  upper_left:'off-center composition, negative space in upper left, subject on right',
  top:'negative space at top, subject in lower half',
  bottom:'negative space at bottom, subject in upper half',
  sides:'negative space on both sides, centered subject'
};
const mangaAspects={portrait:'竖长条',landscape:'横宽幅',square:'方形',diagonal:'斜切特写',original:'当前图原比例'};
// These controls also back the legacy scene editor and the coordinates panel.
function mangaOptions(){
  return {safe_space:$('mangaSafeSpace').value,style:$('mangaStyle').value,strategy:$('mangaStrategy').value,
    panel_count:Number($('mangaPanelCount').value),diagonal:$('mangaDiagonal').checked};
}
const mangaAssistDefaults=mangaOptions();
const assistForScene=()=>workflowActive&&!$('liveMangaBoard').dataset.sourceImage;
let manualMangaAssist={...mangaAssistDefaults,enabled:false},imageMangaAssist;
function loadMangaAssist({safe_space,style,strategy,panel_count,diagonal}){
  $('mangaSafeSpace').value=safe_space;
  $('mangaStyle').value=style;
  $('mangaStrategy').value=strategy;
  $('mangaPanelCount').value=panel_count;
  $('mangaDiagonal').checked=diagonal;
  renderMangaAssist();
}
function renderMangaAssist(){
  const strategy=$('mangaStrategy'),prompt=aiChatMode==='prompt';
  const options=$('liveMangaBoard').dataset.sourceImage?imageMangaAssist:manualMangaAssist;
  $('mangaAssistEnabled').checked=assistForScene()?workflowScene().mangaClean!==false:options.enabled;
  $('mangaPanelOptions').hidden=strategy.value!=='panels';
  $('mangaStrategyLabel').textContent=DeskI18n.original(strategy.selectedOptions[0]);
  $('mangaAssistStatus').textContent=!prompt?'已暂停':assistForScene()?'仅本镜':'普通画稿';
  $('mangaAssistNote').textContent=prompt?'随画幅调整构图，留白避开人脸。':'仅在「提示词」模式联动。';
  syncCoordSafeSpace();
}
function mangaAspect(ratio,diagonal){
  return diagonal?'diagonal':ratio===1?'square':ratio<1?'portrait':'landscape';
}
function activeMangaContext(frame=draft){
  if(aiChatMode!=='prompt'||!$('mangaAssistEnabled').checked)return null;
  const options=mangaOptions(),cell=frame.workflow?.scene.mangaFrame;
  const matched=cell&&cell.sceneId===frame.workflow.scene_id&&cell.width===frame.width&&cell.height===frame.height;
  const ratio=matched?cell.ratio:frame.width/frame.height;
  const aspect=matched&&cell.original?'original':mangaAspect(ratio,matched&&cell.diagonal);
  return {...options,ratio,aspect,panel_count:options.strategy==='panels'?options.panel_count:1,
    diagonal:options.strategy==='panels'?options.diagonal:aspect==='diagonal'};
}
function mangaBubbleHint({ratio,diagonal,original}){
  const label=id=>DeskI18n.original($(id).selectedOptions[0]);
  return [mangaAspects[original?'original':mangaAspect(ratio,diagonal)]+' '+ratio.toFixed(3)+':1',
    label('mangaSafeSpace'),label('mangaStyle'),'避开脸部，尾尖指向说话者'].join('，');
}
function mangaStrategyTerms(options){
  if(options.strategy==='blank')return {positive:'blank speech bubble, empty speech bubble, no text',
    negative:'dialogue, text, english text, japanese text, gibberish, watermark'};
  if(options.strategy==='panels')return {
    positive:joinPrompts(mangaLooks.page[1],options.panel_count+' panels, '+(options.diagonal?'dynamic diagonal panels':'regular panel layout')+', silent comic, no text'),
    negative:'speech bubble, gibberish text, watermark, text, dialogue, english text, japanese text, gibberish'};
  return mangaNoText;
}

function mangaSuffix(scene,side,terms){
  const owner=scene.basis||scene;
  const known=new Set(coreAtoms([scene[side],owner[side],ownerProtectedText(owner,side)].join(', ')));
  const added=[...new Set(terms.split(', '))].filter(word=>word&&!known.has(word));
  return added.length?(scene[side].trim()?', ':'')+added.join(', '):'';
}
const sceneLook=scene=>scene.mangaStyle?.sceneId===scene.id?scene.mangaStyle:null;
function renderMangaLooks(){
  const scene=workflowScene(),preset=sceneLook(scene)?.id,page=preset==='page';
  $('mangaClean').checked=scene.mangaClean!==false;
  loadMangaAssist(scene.mangaAssist||{...mangaAssistDefaults,style:page||!preset?'original':preset,
    strategy:page?'panels':'clean',diagonal:page});
  for(const b of $('mangaStylePresets').children)b.setAttribute('aria-pressed',String(preset===b.dataset.mangaStyle));
}
function updateMangaLook(event){
  const options=mangaOptions(),enabled=event.target===$('mangaClean')?event.target.checked:$('mangaAssistEnabled').checked;
  if(!assistForScene()){
    if($('liveMangaBoard').dataset.sourceImage)imageMangaAssist={...options,enabled};
    else manualMangaAssist={...options,enabled};
    return renderMangaAssist();
  }
  const scene=workflowScene(),previous=sceneLook(scene);
  const preset=event.target.dataset.mangaStyle;
  if(preset){
    options.style=preset==='page'?'original':preset;
    if(preset==='page')Object.assign(options,{strategy:'panels',diagonal:true});
    else if(previous?.id==='page')options.strategy='clean';
  }
  scene.mangaClean=enabled;
  scene.mangaAssist=options;
  if(previous||preset||event.target===$('mangaClean')){
    const id=options.style==='original'?(options.strategy==='panels'?'page':null):options.style;
    const style=mangaLooks[id],added={id,sceneId:scene.id},clean={...mangaStrategyTerms(options)};
    if(options.strategy==='panels')clean.positive=mangaNoText.positive;
    if(id==='color'&&options.strategy==='clean')clean.negative='speech bubble, text, '+clean.negative;
    // Remove only an intact suffix inserted by this scene. Never strip edited text.
    for(const [side,index] of [['positive',1],['negative',2]]){
      const old=previous?.[side];
      if(old&&scene[side].endsWith(old))scene[side]=scene[side].slice(0,-old.length);
      added[side]=mangaSuffix(scene,side,joinPrompts(style?.[index]||'',enabled?clean[side]:''));
      scene[side]+=added[side];
    }
    scene.mangaStyle=added;
  }
  workflowEdited();renderMangaLooks();
  if(sceneLook(scene)){renderWorkflowPromptFields();refreshPromptTags();}
}
// Manual and AI-generated frames share this immutable dispatch snapshot. Recompose
// both fields from the same scene so the backend can verify the locked basis.
function mangaRequestDraft(frame,context=activeMangaContext(frame)){
  if(!context)return frame;
  const result=clone(frame),scene=result.workflow?.scene,style=mangaLooks[context.style];
  const terms=mangaStrategyTerms(context);
  const aspect=context.aspect==='original'?mangaAspect(context.ratio,false):context.aspect;
  const layout={portrait:'vertical composition',landscape:'wide composition',square:'square composition',diagonal:'dynamic angle, close-up'};
  const prompt={
    positive:[mangaSpaceTags[context.safe_space],'unobstructed face',layout[aspect],style?.[1],terms.positive].filter(Boolean).join(', '),
    negative:style?joinPrompts(style[2],terms.negative):terms.negative
  };
  for(const side of ['positive','negative']){
    const owner=scene||result;
    owner[side]+=mangaSuffix(owner,side,prompt[side]);
    if(scene)result[side]=joinPrompts(scene.basis[side],scene[side]);
  }
  return result;
}
function mangaFrameSize(ratio,economy){
  // For each width only the two grid heights bracketing the requested aspect can win.
  let best=Infinity,area=0,size;
  for(let width=64;width<=2048;width+=64){
    const limit=economy?Math.min(32,Math.floor(1048576/width/64)):32;
    const units=Math.max(1,Math.min(limit,width/ratio/64));
    for(let h=Math.floor(units);h<=Math.ceil(units);h++){
      const height=h*64,distance=Math.abs(Math.log(width/height/ratio)),pixels=width*height;
      if(distance<best||distance===best&&pixels>area){best=distance;area=pixels;size={width,height};}
    }
  }
  return size;
}
const mangaAISelection=()=>({...aiRequestSelection(),chatgpt_profile_id:chatState.active});
// Capture before the first await: later pages may belong to another model,
// workspace, source image or scene. Never transmit this local snapshot to AI.
function captureMangaDispatch(job,context,useAI=true){
  const project=workflowActive?clone(workflow):null;
  const imageId=context.source_image_id||context.anchor_source?.image_id;
  const review=typeof capturePostGenReview==='function'&&capturePostGenReview();
  const model=(useAI||review)&&currentAIModel()?clone(mangaAISelection()):{};
  function capture(workspace){
    const source=captureWorkspaceSendFilter(workspace);
    return {...source,filter:mergeWorkspaceSendFilter(sendFilter,source.sourceLocalFilter)};
  }
  const source=capture(imageId?'image:'+imageId:editorAIWorkspace());
  const scenes=new Map();
  if(project)for(const scene of project.scenes)
    scenes.set(scene.id,capture('workflow:'+project.id+':'+scene.id));
  job.dispatch={model,review:review&&model.model?clone(review):null,filter:source.filter,
    source,scenes,project,draft:clone(draft),imageId:project?null:draftImageId,
    advanced:advancedPromptsActive(),options:mangaOptions(),assist:$('mangaAssistEnabled').checked};
}
const planMangaBoard=(context,{dispatch})=>api.ai_plan_manga(dispatch.model,context,dispatch.filter);
const fillMangaPanel=(context,{dispatch})=>api.ai_fill_manga_panel(dispatch.model,context,dispatch.filter);
const mangaPageLayouts={
  三格整页:'three-panel comic, one wide top panel, two panels below',
  四格整页:'four-panel comic, regular grid',
  少年多格整页:'shounen manga, dynamic diagonal panels, speed lines, impact frame',
  少女多格整页:'shojo manga, asymmetrical panels, full bleed, soft screentone',
  跨页大构图:'double-page spread, panoramic composition, splash panel'
};
function mangaPagePrompt({layout,panels,rtl,clean}){
  const positive=[panels.length===1?'manga illustration':mangaLooks.page[1],mangaPageLayouts[layout],panels.length===1?'splash page':panels.length+' panels',
    rtl?'right-to-left reading order':'left-to-right reading order'];
  const negative=new Set();
  if(clean){
    positive.push('empty speech bubble, no text');
    negative.add(mangaStrategyTerms({strategy:'blank'}).negative);
  }
  // Dialogue belongs to the vector overlay, not to the image model.
  panels.forEach(({positive:tags,description,negative:avoid,positions},i)=>{
    if(tags||description)positive.push('panel '+(i+1)+': '+(tags||description));
    positions.forEach((cell,j)=>{
      if(!cell)return;
      const {x,y}=gridCenter(cell);
      positive.push('character '+(j+1)+' at '+(y<.4?'top ':y>.6?'bottom ':'')+(x<.4?'left':x>.6?'right':'center'));
    });
    if(avoid)negative.add(avoid);
  });
  return {positive:positive.join(', '),negative:[...negative].join(', ')};
}
function mangaBoardScene(spec,project){
  if(!spec.sceneId||spec.fullPage)return null;
  const scene=project?.scenes.find(s=>s.id===spec.sceneId);
  if(!scene)throw Error('对应分镜已切换，请回到原漫画流');
  return scene;
}
function mangaBoardParams({width,height,economy,precise_references,sourceImageId},source){
  const {model,steps}=source;
  return {model:model.startsWith('nai-diffusion-5-')?model:'nai-diffusion-5-full',
    width,height,count:1,steps:economy?Math.min(28,steps):steps,
    precise_references:precise_references??(sourceImageId?[]:source.precise_references)};
}
async function quoteMangaBoard(specs,owner){
  const requests=new Map();
  const project=owner?owner.dispatch.project:workflowActive?workflow:null;
  const basis=owner?owner.dispatch.draft:draft;
  const quotes=await Promise.all(specs.map(spec=>{
    const params=mangaBoardParams(spec,mangaBoardScene(spec,project)?.parameters||basis);
    const key=JSON.stringify(params);
    if(!requests.has(key))requests.set(key,api.quote_manga_cost(params));
    return requests.get(key);
  }));
  const prices=quotes.map(q=>q.per_image);
  return {total:prices.reduce((sum,price)=>sum+price,0),prices,balance:quotes[0].balance};
}
function mangaBoardFrame(spec,index,owner){
  const dispatch=owner?.dispatch,project=dispatch?dispatch.project:workflowActive?workflow:null;
  const source=mangaBoardScene(spec,project),job=source?composeWorkflowDraft(source,project):clone(dispatch?.draft??draft);
  // Standalone boards must never inherit a different editor's locked text, actors or paid references.
  const isolated=!source&&spec.sourceImageId;
  const basis=!isolated&&job.workflow?.scene.basis;
  if(!source)delete job.workflow;
  if(isolated)Object.assign(job,{characters:[],core:emptyPromptCore(),prompt_chunks:emptyPromptChunks(),core_review:'',use_coords:false});
  delete job.image_edit;
  const scene=job.workflow?.scene;
  Object.assign(job,mangaBoardParams(spec,job),{title:spec.title,cast_bible:spec.cast_bible,advanced_prompts_enabled:dispatch?.advanced??advancedPromptsActive()});
  job.seed=spec.redraw||spec.continuation||String(job.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:(Number(job.seed)+index)>>>0;
  if(spec.characters){
    job.characters=clone(spec.characters);
    if(scene){
      scene.basis.characters=clone(job.characters);
      scene.actions=job.characters.map(role=>({positive:'',negative:'',core_review:role.core_review||''}));
      for(const role of job.characters){
        role.positive=role.positive.trim();role.negative=role.negative.trim();
        role.core_review||='';
      }
    }
  }
  job.characters.forEach((role,i)=>{
    const cell=spec.positions?.[i];
    if(!cell)return;
    job.use_coords=true;
    role.centers=[gridCenter(cell)];
    if(scene)scene.basis.characters[i].centers=role.centers;
  });
  if(spec.continuation){
    // The panel already contains the restored style and cast. Keep the scene link,
    // but never append another editor's basis, chunks or page-layout prompts.
    Object.assign(job,{positive:spec.positive.trim(),negative:spec.negative.trim(),use_coords:spec.positions.some(Boolean),
      core:emptyPromptCore(),prompt_chunks:emptyPromptChunks(),core_review:''});
    if(scene){
      Object.assign(scene,{positive:job.positive,negative:job.negative,core_review:''});
      Object.assign(scene.basis,{positive:'',negative:'',core:job.core,prompt_chunks:job.prompt_chunks});
      scene.parameters.precise_references=job.precise_references;
      delete scene.cast_reference_ids;
    }
    return job;
  }
  const page=spec.fullPage&&mangaPagePrompt(spec.fullPage);
  const options=dispatch?{...dispatch.options}:mangaOptions(),assist=dispatch?.assist??$('mangaAssistEnabled').checked;
  if(spec.cast_bible.lock_style&&spec.cast_bible.unified_style)options.style='original';
  for(const side of ['positive','negative']){
    const owner=scene||job;
    owner[side]=basis&&!scene?joinPrompts(basis[side],spec[side]):spec[side];
    if(page){
      const style=assist&&mangaLooks[options.style];
      const terms=[page[side],style&&style[side==='positive'?1:2],
        assist&&side==='positive'&&mangaSpaceTags[options.safe_space]];
      owner[side]+=mangaSuffix(owner,side,terms.filter(Boolean).join(', '));
    }
    if(scene)job[side]=joinPrompts(scene.basis[side],scene[side]);
  }
  if(page||!assist)return job;
  const ratio=job.width/job.height;
  return mangaRequestDraft(job,{...options,ratio,aspect:mangaAspect(ratio,spec.diagonal)});
}
let mangaBoardTask=null;
// app.js uses the active task identity for manga archive routing and notices.
// Serialize just the NovelAI frames, never page navigation, AI or editor jobs.
const mangaFrameQueue=[];
async function drainMangaFrames(){
  if(mangaBoardTask)return;
  while(mangaFrameQueue.length){
    const {task,resolve,reject}=mangaFrameQueue.shift();
    mangaBoardTask=task;
    try{
      await runGenerationTask(task,false);
      resolve();
    }catch(error){reject(error);}
    finally{mangaBoardTask=null;}
  }
}
async function generateMangaBoard(specs,prices,fill,owner,manualReview=false){
  if(owner.cancelled)return 0;
  if(!$('accountBtn').classList.contains('connected'))throw Error('请先连接 NovelAI 账号');
  const {dispatch}=owner;
  // Snapshot every request before awaiting the first one. Editing another panel cannot
  // redirect a queued image, its local send filter or its approved price.
  const jobs=specs.map((spec,index)=>{
    const job=mangaBoardFrame(spec,index,owner);
    const source=job.workflow&&!spec.sourceImageId?dispatch.scenes.get(job.workflow.scene_id):dispatch.source;
    return {...source,job,frames:[clone(job)],count:1,maxCost:prices[index],
      ...(spec.continuation?{characterSortOptions:null}:{}),
      imageId:'sourceImageId' in spec?spec.sourceImageId:dispatch.imageId,
      reviewSelection:dispatch.model,
      onImage(id){
        // Continuation already evaluates each image. A separate review could
        // submit paid automatic redraws outside the approved one-image budget.
        if(spec.continuation||manualReview||!dispatch.review)this.review=null;
        else if(this.review)this.review.settings=dispatch.review;
        return fill(id,index);
      }};
  });
  let completed=0;
  for(const job of jobs){
    if(owner.cancelled)break;
    const task={...job,id:++generationJobSerial,mangaJobId:owner.jobId,started:0,completed:0,cancelled:false,
      pending:new Set(),states:{},failed:[]};
    await new Promise((resolve,reject)=>{
      mangaFrameQueue.push({task,resolve,reject});
      void drainMangaFrames();
    });
    completed+=task.completed;
    if(task.cancelled)owner.cancelled=true;
    if(!task.completed)break;
  }
  return completed;
}
async function stopMangaBoard(owner){
  owner.cancelled=true;
  const index=mangaFrameQueue.findIndex(({task})=>task.mangaJobId===owner.jobId);
  if(index!==-1)mangaFrameQueue.splice(index,1)[0].resolve();
  const task=mangaBoardTask;
  if(task?.mangaJobId!==owner.jobId)return;
  task.cancelled=true;
  renderGenerationJobs();
  await Promise.all([task.pending.size&&api.cancel_generation([...task.pending]),task.review&&cancelTaskReviews(task)]);
}
function showMangaScenes(){
  showLineageEditor();
  closeEditorOverlays();
  document.body.classList.remove('focus-editor','ai-hidden');
  $('toggleAI').setAttribute('aria-pressed','true');
  showLeftPanel('story');
  syncMangaEntries();
  document.querySelector('.editor-scroll').scrollTop=0;
}
async function editMangaFrame(sceneId,economy,{ratio,diagonal,original,panelCount}){
  if(!workflowActive){
    if(sceneId)throw Error('请先切回此格所属漫画流');
    if(await flush()===false)throw Error('画稿未保存，未新建漫画流');
    const project=await api.create_workflow(DeskI18n.translate('漫画拼页'),clone(draft),null);
    await enterWorkflow(project,false);
    sceneId=project.active;
  }
  const project=workflow;
  if(!sceneId)sceneId=await nextWorkflowScene();
  if(!project.scenes.some(s=>s.id===sceneId))throw Error('对应分镜已改变，请重新打开漫画流');
  await switchWorkflowScene(sceneId,false);
  if(!workflowActive||workflow!==project||project.active!==sceneId)throw Error('分镜已切换，未改动其他镜头');
  const size=mangaFrameSize(ratio,economy);
  Object.assign(draft,size);
  const scene=workflowScene();
  scene.mangaFrame={sceneId,ratio,...size,diagonal,original};
  scene.mangaAssist={...mangaOptions(),diagonal,panel_count:Math.min(8,Math.max(2,panelCount))};
  loadMangaAssist(scene.mangaAssist);
  if(!draft.model.startsWith('nai-diffusion-5-'))draft.model='nai-diffusion-5-full';
  if(economy)draft.steps=Math.min(28,draft.steps);
  workflowEdited();renderDraft();showMangaScenes();
  if(await flush()===false)throw Error('本格设置未能保存');
  return {projectId:project.id,sceneId};
}

async function renderWorkflowIndex() {
  workflowList = await api.workflow_index();
  $('workflowSelect').innerHTML = workflowList.map(p=>`<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join('');
  if (workflow) $('workflowSelect').value = workflow.id;
}
function renderWorkflowFolder() {
  const value = JSON.stringify(workflow.folder);
  if (![...$('archiveFolder').options].some(o=>o.value===value)) $('archiveFolder').add(new Option(workflow.folder,value));
  $('archiveFolder').value = value;
  $('archiveFolder').disabled = true;
  $('newFolderBtn').disabled = true;
}
function renderWorkflowBasisSummary() {
  const s = workflowScene();
  $('basisLabel').textContent = s.locked ? '🔒 角色基础与画风已锁定' : '🔓 基础可编辑 · 点此锁定';
  $('basisSummary').textContent = [s.basis.core.positive || s.basis.positive || '未设画风',...s.basis.characters.map(c=>c.name)].join(' · ');
  $('basisSummary').title = [joinPrompts(s.basis.core.positive,s.basis.positive),...s.basis.characters.map(c=>`${c.name}：${joinPrompts(c.core.positive,c.positive)}`)].join('\n');
}
function renderWorkflowCharacters() {
  const s = workflowScene();
  workflowCharacter = Math.min(workflowCharacter,Math.max(0,s.actions.length-1));
  $('workflowCharacterTabs').innerHTML = s.basis.characters.length ? s.basis.characters.map((c,i)=>`<button data-workflow-char="${i}" class="${i===workflowCharacter?'active':''}">${escapeHTML(c.name || `角色 ${i+1}`)}</button>`).join('') : '<span class="empty-tab">点「管理角色」添加角色基础</span>';
  const action=s.actions[workflowCharacter],owner=s.basis.characters[workflowCharacter];
  for(const [id,side] of [['actionPositive','positive'],['actionNegative','negative']]){
    $(id).value=action?ordinaryPromptText(action,owner,side):'';
    $(id).disabled=!action;
  }
  renderCoreFields();schedulePromptTokens();renderPresetUndo();
  renderCharacterSendFilter();renderCharacterCoords();
  if(hasMangaCast())syncCastHealth(s);
}
function renderWorkflowPromptFields() {
  const s=workflowScene();
  for(const side of ['positive','negative'])$('scene'+(side==='positive'?'Positive':'Negative')).value=ordinaryPromptText(s,s.basis,side);
  renderWorkflowCharacters();
}
function renderWorkflowTimeline() {
  $('sceneList').innerHTML = workflow.scenes.map((s,i)=>`<button data-scene="${escapeHTML(s.id)}" class="scene-card ${s.id===workflow.active?'active':''}"><span>${String(i+1).padStart(2,'0')}</span><strong>${escapeHTML(s.title)}</strong><small>${sceneStatusLabel(s)}</small><span class="cast-health"></span></button>`).join('');
  if(hasMangaCast())workflow.scenes.forEach(syncCastHealth);
}
async function refreshWorkflowPreviews(local=false,selectCurrent=false) {
  const project=workflow,current=workflowScene(),serial=++workflowPreviewsSerial,selection=gallerySelectionRevision;
  const index=project.scenes.indexOf(current),previous=project.scenes[index-1],button=$('previousImageBtn');
  const stale=()=>serial!==workflowPreviewsSerial||!workflowActive||workflow!==project||project.active!==current.id;
  $('previousLabel').textContent=previous?`上一镜 · ${index} ${previous.title}`:'上一镜';
  $('previousState').textContent=previous?previous.state||'上一镜未填写结束状态':'—';
  $('previousPrompts').textContent=previous?[composeCoreOwner({...previous.basis,positive:joinPrompts(previous.basis.positive,previous.positive)}).positive,
    ...previous.basis.characters.map((c,i)=>`${c.name}：${composeCoreOwner({...c,positive:joinPrompts(c.positive,previous.actions[i].positive)}).positive}`)].join('\n\n'):'—';
  let previews;
  if(local){
    // A scene switch needs only the current image and the preceding thumbnail.
    const id=current.image_id,prev=previous?.image_id,thumb=galleryCards.get(prev)?.image.thumb||lineageThumbCache.get(prev);
    $('previousImage').hidden=button.disabled=$('finishScene').disabled=true;
    delete button.dataset.galleryId;
    $('previousEmpty').hidden=false;
    $('previousEmpty').textContent=prev?'正在读取上一镜…':previous?'上一镜尚未选图':'这是第一镜';
    const [titles,thumbs]=await Promise.all([id?api.image_titles([id]):{},prev&&!thumb?api.image_lineage_thumbnails([prev]):{}]);
    const present=!!id&&Object.hasOwn(titles,id),src=thumb||thumbs[prev];
    previews={[current.id]:{id,present,missing:!present}};
    if(previous)previews[previous.id]={id:prev,thumb:src,missing:!src};
  }else previews=await api.workflow_previews(project.id);
  if(stale())return;
  workflowPreviews=previews;
  const preview=workflowPreviews[current.id],prior=previous&&workflowPreviews[previous.id],visible=!!prior?.thumb&&!prior.missing;
  $('previousImage').hidden=button.disabled=!visible;
  $('previousEmpty').hidden=visible;
  if(visible){
    button.dataset.galleryId=prior.id;
    $('previousImage').src=prior.thumb;
  }else{
    delete button.dataset.galleryId;
    $('previousImage').removeAttribute('src');
    $('previousEmpty').textContent=!previous?'这是第一镜':prior.id?'图片已删除或原图缺失':'上一镜尚未选图';
  }
  if(selectCurrent&&selection===gallerySelectionRevision){
    if(preview.present){
      if(!await selectImage(preview.id)||stale())return;
      preview.missing=selected.missing;
    }else if(selected)clearImage();
  }
  $('finishScene').disabled=!preview.id||preview.missing;
  $('reuseBtn').disabled=!selected||selected.missing;
  syncWorkflowCoreUI();renderPresetUndo();
}
function renderWorkflowEditor(){
  const s=workflowScene();
  draft = composeWorkflowDraft();
  renderDraft(); renderWorkflowTimeline(); renderWorkflowBasisSummary(); renderWorkflowFolder();renderMangaLooks();renderCastBible();
  $('sceneNumber').textContent = `第 ${workflow.scenes.indexOf(s)+1} 镜`;
  $('sceneTitle').value = s.title;
  $('sceneStatus').textContent = sceneStatusLabel(s);
  $('sceneState').value = s.state;
}
function renderWorkflow(selectCurrent=true){
  renderWorkflowEditor();
  return refreshWorkflowPreviews(false,selectCurrent);
}
function restoreWorkflowAI(recognize=false){
  const id=editorAIWorkspace();
  void switchAIWorkspace(id).then(()=>{
    if(recognize&&editorAIWorkspace()===id&&currentAIWorkspace()===id)return requestWorkflowCore();
  }).catch(error=>{if(editorAIWorkspace()===id)toast('AI 工作区恢复失败：'+error.message,true);});
}
async function enterWorkflow(project,recognize=true) {
  flushSendFilterWrites();
  if(await saveEditorDraft()===false)throw Error('画稿未保存，未切换');
  await queueDocumentWrite(async()=>{
    project=await api.workflow(project.id);
    if(needsCastInheritance(project))project=await api.save_workflow(project,null,project.active);
    if(!workflowActive){
      rememberCharacterFields();displayedSlot=null;
      normalDraft=clone(draft);
    }
    workflow=project;workflowActive=true;workflowCharacter=0;
    document.body.classList.add('workflow-on');
    renderWorkflowEditor();
    restoreWorkflowAI(recognize);
  });
  showMangaScenes();
  $('reuseBtn').textContent = '设为本镜'; $('inspectReuse').textContent = '设为本镜图片';
  await api.set_workflow_mode(true,workflow.id);
  await renderWorkflowIndex(); await refreshWorkflowPreviews(true,true);
}
async function leaveWorkflow() {
  flushSendFilterWrites();
  if(await saveEditorDraft()===false)throw Error('分镜未保存，未切换');
  await api.set_workflow_mode(false,workflow.id);
  hideLiveMangaBoard();
  workflowActive = false; draft = normalDraft;
  loadMangaAssist(manualMangaAssist);
  document.body.classList.remove('workflow-on');
  syncMangaEntries();
  if(chatLeftTab==='story')showLeftPanel('chat');
  $('reuseBtn').textContent = '载入 ↗'; $('inspectReuse').textContent = '载入这张图';
  $('archiveFolder').disabled = false; $('newFolderBtn').disabled = false;
  renderDraft(); renderFolders();
  $('saveStatus').textContent = '● 已返回普通画稿';syncWorkflowCoreUI();
  restoreWorkflowAI();
}
function openNewWorkflow() {
  $('workflowName').value = '';
  $('workflowFromImage').disabled = !selected || selected.missing;
  $('workflowFromImage').checked = !$('workflowFromImage').disabled;
  $('newWorkflowDialog').showModal(); $('workflowName').focus();
}
async function createWorkflow() {
  const name = $('workflowName').value.trim();
  if (!name) { $('workflowName').focus(); return; }
  $('createWorkflow').disabled = true;
  try {
    if(await flush()===false)throw Error('画稿未保存，未新建漫画流');
    const useImage = $('workflowFromImage').checked;
    const startDraft=useImage?ensurePromptCores(clone(selected.snapshot)):clone(draft);
    const project = await api.create_workflow(name,startDraft,useImage ? selected.id : null);
    $('newWorkflowDialog').close();
    closeLiveMangaBoard();
    await enterWorkflow(project); await refreshImages();
  } finally { $('createWorkflow').disabled = false; }
}
async function switchWorkflowScene(id,recognize=true) {
  if(workflow.active===id)return;
  // Preserve the previous scene's live parameters; one queued project write saves both scenes.
  syncWorkflowDraft();workflow.active=id;workflowCharacter=0;
  const project=workflow,previous=()=>project.scenes[project.scenes.indexOf(workflowScene())-1];
  const before=previous(),imageId=before?.image_id;
  renderWorkflowEditor();clearImage();syncWorkflowCoreUI();
  const saved=needsCastInheritance(project)?alignMangaCast(id):flush();
  restoreWorkflowAI(recognize);
  await Promise.all([saved,refreshWorkflowPreviews(true,true)]);
  // 切镜期间，前一镜可能刚插入或换图。只刷新预览，不重新选图。
  if(workflowActive&&workflow===project&&project.active===id&&(previous()!==before||before?.image_id!==imageId))
    await refreshWorkflowPreviews(true);
}
async function nextWorkflowScene() {
  const project=workflow,projectId=project.id,sceneId=project.active;
  const selection=gallerySelectionRevision,revision=draftDirtyRevision;
  $('nextScene').disabled = true;
  try {
    // 后续切镜保存必须看见新镜头，否则后端会拒绝旧的分镜列表。
    const nextId=await trackDocumentWrite(saveEditorDraft().then(async()=>{
      const saved=await api.next_workflow_scene(projectId,sceneId);
      const next=workflowScene(saved);
      project.scenes.splice(project.scenes.findIndex(s=>s.id===sceneId)+1,0,next);
      return next.id;
    }));
    if(!workflowActive||workflow!==project)return;
    if(project.active!==sceneId||selection!==gallerySelectionRevision||revision!==draftDirtyRevision){
      renderWorkflowTimeline();
      $('sceneNumber').textContent='第 '+(project.scenes.indexOf(workflowScene())+1)+' 镜';
      if(project.active===sceneId)await flush();
      return;
    }
    project.active=nextId;workflowCharacter=0;renderWorkflowEditor();
    restoreWorkflowAI();
    await refreshWorkflowPreviews(true,true);
    if(!workflowActive||workflow!==project||project.active!==nextId)return;
    $('scenePositive').focus();
    return nextId;
  } finally { $('nextScene').disabled = false; }
}
function mergeSceneOutput(scene,output) {
  for(const key of ['images','image_id','status'])scene[key]=clone(output[key]);
}
async function commitWorkflowOutput(finish) {
  const project=workflow,projectId=project.id,sceneId=project.active,selection=gallerySelectionRevision;
  const imageId=finish?workflowScene().image_id:selected?.id;
  if(!imageId||(!finish&&selected.missing)){toast('请先选择可用的分镜图片',true);return;}
  await trackDocumentWrite(saveEditorDraft().then(async()=>{
    const saved=finish?await api.finish_workflow_scene(projectId,sceneId,imageId):
      await api.use_workflow_image(projectId,sceneId,imageId);
    mergeSceneOutput(project.scenes.find(s=>s.id===sceneId),saved.scenes.find(s=>s.id===sceneId));
  }));
  if(!workflowActive||workflow!==project)return;
  renderWorkflowTimeline();
  if(project.active!==sceneId)return;
  $('sceneStatus').textContent=sceneStatusLabel(workflowScene());
  if(finish)return;
  if(selection===gallerySelectionRevision&&selected?.id===imageId)$('inspectDialog').close();
  await refreshWorkflowPreviews();
  if(!workflowActive||workflow!==project||project.active!==sceneId||workflowScene().image_id!==imageId)return;
  requestWorkflowCore();
}
function useWorkflowImage() {return commitWorkflowOutput(false);}
async function refreshWorkflowOutputs(projectId) {
  if(!workflowActive||workflow.id!==projectId)return;
  const serial=++workflowOutputsSerial;
  // 仅跳过读取期间已经收到定稿或换图回执的镜头，其余镜头仍接收生成结果。
  const outputs=new Map(workflow.scenes.map(scene=>[scene.id,scene.images]));
  const saved=await api.workflow(projectId);
  if(serial!==workflowOutputsSerial||!workflowActive||workflow.id!==projectId)return;
  const updated=new Map(saved.scenes.map(scene=>[scene.id,scene]));
  for(const scene of workflow.scenes){
    const output=updated.get(scene.id);
    if(output&&scene.images===outputs.get(scene.id))mergeSceneOutput(scene,output);
  }
  renderWorkflowTimeline(); $('sceneStatus').textContent = sceneStatusLabel(workflowScene());
  await refreshWorkflowPreviews();
}
function renderBasisDialog() {
  const s = workflowScene(), c = s.basis.characters[workflowCharacter];
  $('basisLockState').textContent = s.locked ? '🔒 已锁定' : '🔓 可编辑';
  $('toggleBasisLock').textContent = s.locked ? '解锁修改' : '保存并锁定';
  $('basisPositive').value = s.basis.positive; $('basisNegative').value = s.basis.negative;
  $('basisCharacterSelect').innerHTML = s.basis.characters.map((ch,i)=>`<option value="${i}">${escapeHTML(ch.name || `角色 ${i+1}`)}</option>`).join('');
  $('basisCharacterSelect').value = workflowCharacter;
  for (const [id,key] of [['basisCharacterName','name'],['basisCharacterPositive','positive'],['basisCharacterNegative','negative']]) {$(id).value=c?c[key]:''; $(id).readOnly=s.locked; $(id).disabled=!c;}
  for (const id of ['basisPositive','basisNegative']) $(id).readOnly=s.locked;
  for (const id of ['addBasisCharacter','applyStylePreset','stylePreset','characterPreset']) $(id).disabled=s.locked;
  $('applyCharacterPreset').disabled=s.locked||!c;
  $('removeBasisCharacter').disabled=s.locked||!c||hasLockedCore(c);
  schedulePromptTokens();
  refreshPromptTags();
}
function openBasisDialog() {
  for (const [id,kind] of [['stylePreset','base'],['characterPreset','character']]) {
    $(id).innerHTML = '<option value="">从预设库选择…</option>' + presets.filter(p=>p.kind===kind).map(p=>`<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join('');
  }
  renderBasisDialog(); $('basisDialog').showModal();
}

// Every current-image shortcut shares this route. Story creation is explicit only.
const mangaEntrySelector='#workflowToggle,#topMangaBtn,#mangaAssistBtn,#leftStoryTab,#viewerMangaBtn,#mangaCanvasView,[data-manga-open],[data-workflow-toggle]';
let pendingMangaEntry=false;
function syncMangaEntries(){
  const board=$('liveMangaBoard'),open=!board.hidden;
  if(board.dataset.sourceImage){
    if(open)loadMangaAssist(imageMangaAssist);
    else{
      delete board.dataset.sourceImage;
      if(workflowActive)renderMangaLooks();else loadMangaAssist(manualMangaAssist);
    }
  }
  for(const button of document.querySelectorAll(mangaEntrySelector)){
    button.setAttribute('aria-pressed',String(open));
    button.setAttribute('aria-expanded',String(open));
  }
  if($('topMangaBtn'))$('topMangaBtn').title=open?'再次点击返回普通画稿':'打开漫画创作台（再次点击返回）';
  $('mangaScenesView').setAttribute('aria-pressed',String(workflowActive&&!open));
}
async function switchMangaView(button,action){
  if(pendingMangaEntry)return;
  pendingMangaEntry=true;
  button.setAttribute('aria-busy','true');
  try{
    $('theaterPreview').close();
    $('galleryTheaterDialog').close();
    showLineageEditor();
    closeEditorOverlays();
    await action();
  }catch(error){
    toast('切换失败：'+error.message,true);
  }finally{
    pendingMangaEntry=false;
    button.removeAttribute('aria-busy');
  }
}
async function bindWorkflow(initial) {
  if(initial.manga_tag_rules)setMangaTagRules(initial.manga_tag_rules);
  const openingSelection=gallerySelectionRevision,indexReady=renderWorkflowIndex();
  bindCastBible();
  for(const button of document.querySelectorAll(mangaEntrySelector))
    button.onclick=()=>switchMangaView(button,()=>
      $('liveMangaBoard').hidden?openMangaStudio():closeLiveMangaBoard());
  syncMangaEntries();
  const exit=document.querySelector('[data-leave-workflow]');
  exit.onclick=()=>switchMangaView(exit,leaveWorkflow);
  $('mangaNewStory').onclick=$('newWorkflow').onclick=openNewWorkflow;
  $('newWorkflowDialog').querySelector('form').onsubmit=e=>{e.preventDefault();return switchMangaView($('createWorkflow'),createWorkflow);};
  $('workflowSelect').onchange=()=>switchMangaView($('workflowSelect'),()=>enterWorkflow({id:$('workflowSelect').value}));
  $('sceneList').onclick=e=>{const b=e.target.closest('[data-scene]');if(b)void switchWorkflowScene(b.dataset.scene).catch(error=>toast('切镜失败：'+error.message,true));};
  $('nextScene').onclick=nextWorkflowScene;
  $('finishScene').onclick=()=>commitWorkflowOutput(true);
  $('workflowFolder').onclick=()=>api.open_folder(workflow.folder);
  $('mangaScenesView').onclick=showMangaScenes;
  $('workflowMangaBtn').onclick=()=>switchMangaView($('workflowMangaBtn'),()=>
    selected&&!selected.missing&&selected.id!==workflowScene().image_id?
      openMangaStudio():openMangaStudio(workflowMangaItems(),workflow.id));
  $('mangaAssist').onchange=$('mangaClean').onchange=updateMangaLook;
  $('mangaStylePresets').innerHTML=Object.entries(mangaLooks).map(([id,[name,terms]])=>
    `<button type="button" class="quiet" data-manga-style="${id}" title="${terms}">${name}</button>`).join('');
  $('mangaStylePresets').onclick=e=>{if(e.target.dataset.mangaStyle)updateMangaLook(e);};
  $('mangaGenerateFrame').onclick=()=>{
    if(imageEdit||editLoading)return toast('请先退出改图，再生成本格',true);
    return generate(1);
  };
  $('previousImageBtn').onclick=()=>selectImage($('previousImageBtn').dataset.galleryId);
  for(const id of ['scenePositive','sceneNegative','actionPositive','actionNegative'])
    $(id).oninput=()=>{if(acceptPromptInput(promptEntries().find(e=>e.field===id),$(id)))workflowEdited();};
  for(const [id,key] of [['sceneTitle','title'],['sceneState','state']])$(id).oninput=()=>{
    workflowScene()[key]=$(id).value;
    syncWorkflowDraft();persist(false);
    if(key==='title')renderWorkflowTimeline();
  };
  $('workflowCharacterTabs').onclick=e=>{const b=e.target.closest('[data-workflow-char]');if(b){workflowCharacter=Number(b.dataset.workflowChar);renderWorkflowCharacters();}};
  $('basisBtn').onclick=openBasisDialog; $('workflowAddCharacter').onclick=openBasisDialog;
  $('toggleBasisLock').onclick=async()=>{await flush();workflowScene().locked=!workflowScene().locked;await flush();renderBasisDialog();renderWorkflowBasisSummary();};
  for (const [id,key] of [['basisPositive','positive'],['basisNegative','negative']]) $(id).oninput=()=>{workflowScene().basis[key]=$(id).value;workflowEdited();renderWorkflowBasisSummary();};
  $('basisCharacterSelect').onchange=()=>{workflowCharacter=Number($('basisCharacterSelect').value);renderBasisDialog();renderWorkflowCharacters();};
  for (const [id,key] of [['basisCharacterName','name'],['basisCharacterPositive','positive'],['basisCharacterNegative','negative']]) $(id).oninput=()=>{
    const s=workflowScene();s.basis.characters[workflowCharacter][key]=$(id).value;
    syncWorkflowDraft();persist(key!=='name');renderWorkflowBasisSummary();
    if(key==='name'){
      $('basisCharacterSelect').selectedOptions[0].textContent=$(id).value;
      $('workflowCharacterTabs').children[workflowCharacter].textContent=$(id).value||'角色 '+(workflowCharacter+1);
      renderCharacterSendFilterSummary();
    }
  };
  $('addBasisCharacter').onclick=()=>{const s=workflowScene();s.basis.characters.push(newPromptCharacter(`角色 ${s.basis.characters.length+1}`));s.actions.push({positive:'',negative:''});workflowCharacter=s.actions.length-1;workflowEdited();renderBasisDialog();renderWorkflowCharacters();renderWorkflowBasisSummary();};
  $('removeBasisCharacter').onclick=()=>{const s=workflowScene();if(hasLockedCore(s.basis.characters[workflowCharacter])){toast(hasLockedChunks(s.basis.characters[workflowCharacter])?'先解锁该角色提示词块':'先解锁该角色核心');return;}s.basis.characters.splice(workflowCharacter,1);s.actions.splice(workflowCharacter,1);workflowCharacter=Math.max(0,workflowCharacter-1);workflowEdited();renderBasisDialog();renderWorkflowCharacters();renderWorkflowBasisSummary();};
  for(const [id,picker] of [['applyStylePreset','stylePreset'],['applyCharacterPreset','characterPreset']]){
    $(id).onclick=()=>{const p=presets.find(p=>p.id===$(picker).value);if(p)return togglePreset(p);};
  }
  await indexReady;
  if(initial.workflow_mode&&initial.workflow_id&&openingSelection===gallerySelectionRevision&&!switchingImage&&
      !workflowActive&&!pendingMangaEntry&&$('liveMangaBoard').hidden)
    await switchMangaView($('workflowToggle'),()=>enterWorkflow({id:initial.workflow_id},false));
}
