'use strict';
const workflowParameterKeys = ['model','width','height','steps','scale','seed','sampler','noise_schedule','cfg_rescale','count','precise_references','use_coords'];
let normalDraft, workflowCharacter = 0, workflowPreviews = {}, workflowList = [];
let workflowOutputsSerial=0, workflowPreviewsSerial=0;
const workflowScene = () => workflow.scenes.find(s => s.id === workflow.active);
const joinPrompts = (base, current) => [base.trim(), current.trim()].filter(Boolean).join(', ');
const sceneStatusLabel = s => ({draft:'草稿',ready:'已出图',done:'已定稿'}[s.status]);

function composeWorkflowDraft() {
  const s = workflowScene(), index = workflow.scenes.indexOf(s), previous = workflow.scenes[index - 1];
  if(!Object.hasOwn(s.parameters,'precise_references'))s.parameters.precise_references=[];
  ensurePromptCores(s.basis);
  return {...clone(s.parameters), model:canonicalImageModel(s.parameters.model), title:`${workflow.name}_${String(index+1).padStart(2,'0')}_${s.title}`,
    core:clone(s.basis.core),prompt_chunks:clone(s.basis.prompt_chunks),core_review:s.core_review || '',
    positive:joinPrompts(s.basis.positive,s.positive), negative:joinPrompts(s.basis.negative,s.negative),
    characters:s.basis.characters.map((c,i)=>({...clone(c),core_review:s.actions[i].core_review || '',positive:joinPrompts(c.positive,s.actions[i].positive),negative:joinPrompts(c.negative,s.actions[i].negative)})),
    workflow:{project_id:workflow.id,project_name:workflow.name,scene_id:s.id,scene:clone(s),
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
  const write=()=>api.save_workflow(clone(project));
  return queueDraftSave(write,'● 分镜已保存');
}
function workflowEdited() { syncWorkflowDraft(); persist(); }

function hasMangaCast(project=workflow){
  return !!(project.cast_bible?.length||project.unified_style?.positive||project.unified_style?.negative);
}
function needsCastInheritance(project){
  const scene=project.scenes.find(s=>s.id===project.active);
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
const mangaStrategies={
  clean:['纯净画面（禁 AI 乱码字）','留出干净背景，后期再贴矢量气泡。'],
  blank:['V5 空气泡','请用 V5 画空白气泡，后期自行填字。'],
  panels:['V5 多格分镜','请用 V5 在一张图中画多格，按格数排版。']
};
const mangaAssistDefaults={safe_space:'auto',style:'original',strategy:'clean',panel_count:4,diagonal:false};
let manualMangaAssist={...mangaAssistDefaults,enabled:false};
function mangaOptions(){
  return {safe_space:$('mangaSafeSpace').value,style:$('mangaStyle').value,strategy:$('mangaStrategy').value,
    panel_count:Number($('mangaPanelCount').value),diagonal:$('mangaDiagonal').checked};
}
function loadMangaAssist(options){
  $('mangaSafeSpace').value=options.safe_space;
  $('mangaStyle').value=options.style;
  $('mangaStrategy').value=options.strategy;
  $('mangaPanelCount').value=options.panel_count;
  $('mangaDiagonal').checked=options.diagonal;
  renderMangaAssist();
}
function renderMangaAssist(){
  const stage=!$('stageMangaLayer').hidden,control=$('mangaAssistEnabled'),prompt=aiChatMode==='prompt';
  control.checked=stage||(workflowActive?workflowScene().mangaClean!==false:manualMangaAssist.enabled);
  control.disabled=stage;
  const strategy=$('mangaStrategy').value,[label,note]=mangaStrategies[strategy];
  $('mangaPanelOptions').hidden=strategy!=='panels';
  $('mangaStrategyLabel').textContent=label;
  $('mangaAssistStatus').textContent=!prompt?'已暂停':stage?'本图自动启用':workflowActive?'仅本镜':'普通画稿';
  $('mangaAssistNote').textContent=prompt?note+' 随画幅调整构图，留白避开人脸。':'仅在「提示词」模式联动，专注执行与纯净对话不加词。';
  for(const button of document.querySelectorAll('[popovertarget=mangaAssist]'))
    button.classList.toggle('is-on',prompt&&control.checked);
  syncCoordSafeSpace();
}
function mangaAspect(ratio,diagonal){
  return diagonal?'diagonal':ratio===1?'square':ratio<1?'portrait':'landscape';
}
function activeMangaContext(frame=draft){
  const scene=frame.workflow?.scene,stage=!$('stageMangaLayer').hidden;
  if(aiChatMode!=='prompt'||(!stage&&!(scene?scene.mangaClean!==false:$('mangaAssistEnabled').checked)))return null;
  const options=mangaOptions(),image=$('mainImage'),cell=scene?.mangaFrame;
  const matched=cell&&cell.sceneId===scene.id&&cell.width===frame.width&&cell.height===frame.height;
  const ratio=stage?image.naturalWidth/image.naturalHeight:matched?cell.ratio:frame.width/frame.height;
  const aspect=stage||(matched&&cell.original)?'original':mangaAspect(ratio,matched&&cell.diagonal);
  return {...options,ratio,aspect,panel_count:options.strategy==='panels'?options.panel_count:1,
    diagonal:options.strategy==='panels'?options.diagonal:aspect==='diagonal'};
}
function mangaBubbleHint(cell){
  const image=$('mainImage'),ratio=cell?cell.ratio:image.naturalWidth/image.naturalHeight;
  const aspect=cell&&!cell.original?mangaAspect(ratio,cell.diagonal):'original';
  const label=id=>DeskI18n.original($(id).selectedOptions[0]);
  return [mangaAspects[aspect]+' '+ratio.toFixed(3)+':1',label('mangaSafeSpace'),label('mangaStyle'),'避开脸部，尾尖指向说话者'].join('，');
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
function renderMangaLooks(){
  const scene=workflowScene();
  $('mangaClean').checked=scene.mangaClean!==false;
  const preset=scene.mangaStyle?.sceneId===scene.id&&scene.mangaStyle.id;
  loadMangaAssist(scene.mangaAssist||{...mangaAssistDefaults,style:preset&&preset!=='page'?preset:'original',
    strategy:preset==='page'?'panels':'clean',diagonal:preset==='page'});
  for(const b of $('mangaStylePresets').children)
    b.setAttribute('aria-pressed',String(scene.mangaStyle?.sceneId===scene.id&&scene.mangaStyle.id===b.dataset.mangaStyle));
}
function applyMangaLook(id){
  const scene=workflowScene(),style=mangaLooks[id],added={id,sceneId:scene.id};
  scene.mangaClean=$('mangaClean').checked;
  scene.mangaAssist=mangaOptions();
  const protection=mangaStrategyTerms(scene.mangaAssist);
  // Keep the panel count and cut off the editable preset; returning from a
  // different layout may change both before the actual request.
  if(scene.mangaAssist.strategy==='panels')protection.positive=mangaNoText.positive;
  for(const side of ['positive','negative']){
    // Only replace our own intact suffix; keep user edits, locked bases and all actors.
    const old=scene.mangaStyle?.sceneId===scene.id&&scene.mangaStyle[side];
    if(old&&scene[side].endsWith(old))scene[side]=scene[side].slice(0,-old.length);
    const terms=style?style[side==='positive'?1:2]:'';
    const clean=scene.mangaClean?(id==='color'&&side==='negative'&&scene.mangaAssist.strategy==='clean'?
      'speech bubble, text, '+protection.negative:protection[side]):'';
    added[side]=mangaSuffix(scene,side,joinPrompts(terms,clean));
    scene[side]+=added[side];
  }
  scene.mangaStyle=added;
  workflowEdited();renderWorkflowPromptFields();renderMangaLooks();refreshPromptTags();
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
  // Search the complete legal grid; break equal-aspect ties by pixel count.
  let best=Infinity,area=0,size;
  for(let width=64;width<=2048;width+=64)for(let height=64;height<=2048;height+=64){
    const pixels=width*height;
    if(economy&&pixels>1048576)continue;
    const distance=Math.abs(Math.log(width/height/ratio));
    if(distance<best||(distance===best&&pixels>area)){
      best=distance;area=pixels;size={width,height};
    }
  }
  return size;
}
function showMangaScenes(){
  showLineageEditor();
  closeEditorOverlays();
  document.body.classList.remove('focus-editor','ai-hidden');
  $('toggleAI').setAttribute('aria-pressed','true');
  showLeftPanel('story');
  document.querySelector('.editor-scroll').scrollTop=0;
}
async function editMangaFrame(sceneId,index,ratio,economy,cell){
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
  scene.mangaFrame={sceneId,ratio,...size,diagonal:cell.diagonal,original:cell.original};
  scene.mangaAssist={...mangaOptions(),diagonal:cell.diagonal,panel_count:Math.min(8,Math.max(2,cell.panelCount))};
  loadMangaAssist(scene.mangaAssist);
  if(!draft.model.startsWith('nai-diffusion-5-'))draft.model='nai-diffusion-5-full';
  if(economy)draft.steps=Math.min(28,draft.steps);
  workflowEdited();renderDraft();showMangaScenes();
  if(await flush()===false)throw Error('本格设置未能保存');
  toast(`第 ${index+1} 格 · V5 · ${size.width} × ${size.height} · 请核对提示词与点数后生成`);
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
  const action = s.actions[workflowCharacter];
  const owner=s.basis.characters[workflowCharacter];
  $('actionPositive').value = action ? ordinaryPromptText(action,owner,'positive') : '';
  $('actionNegative').value = action ? ordinaryPromptText(action,owner,'negative') : '';
  $('actionPositive').disabled = !action;
  $('actionNegative').disabled = !action;
  renderCoreFields();
  schedulePromptTokens();
  renderPresetUndo();
  renderCharacterSendFilter();
  renderCharacterCoords();
  if(hasMangaCast())syncCastHealth(s);
}
function renderWorkflowPromptFields() {
  const s=workflowScene();
  for(const side of ['positive','negative'])$('scene'+(side==='positive'?'Positive':'Negative')).value=ordinaryPromptText(s,s.basis,side);
  renderWorkflowCharacters();
}
function renderWorkflowTimeline() {
  $('sceneList').innerHTML = workflow.scenes.map((s,i)=>`<button data-scene="${s.id}" class="scene-card ${s.id===workflow.active?'active':''}"><span>${String(i+1).padStart(2,'0')}</span><strong>${escapeHTML(s.title)}</strong><small>${sceneStatusLabel(s)}</small><span class="cast-health"></span></button>`).join('');
  if(hasMangaCast())workflow.scenes.forEach((scene,index)=>syncCastHealth(scene,index));
}
async function refreshWorkflowPreviews(local=false) {
  const projectId=workflow.id,sceneId=workflow.active,serial=++workflowPreviewsSerial;
  const index=workflow.scenes.findIndex(s=>s.id===sceneId),current=workflow.scenes[index],previous=workflow.scenes[index-1];
  $('previousLabel').textContent = previous ? `上一镜 · ${index} ${previous.title}` : '上一镜';
  $('previousState').textContent = previous ? previous.state || '上一镜未填写结束状态' : '—';
  $('previousPrompts').textContent = previous ? [composeCoreOwner({...previous.basis,positive:joinPrompts(previous.basis.positive,previous.positive)}).positive,...previous.basis.characters.map((c,i)=>`${c.name}：${composeCoreOwner({...c,positive:joinPrompts(c.positive,previous.actions[i].positive)}).positive}`)].join('\n\n') : '—';
  let previews;
  if(local){
    // A scene switch needs only the current image and the preceding thumbnail.
    $('previousImage').hidden=true;$('previousImageBtn').disabled=true;$('finishScene').disabled=true;
    delete $('previousImageBtn').dataset.galleryId;
    $('previousEmpty').hidden=false;$('previousEmpty').textContent=previous?.image_id?'正在读取上一镜…':previous?'上一镜尚未选图':'这是第一镜';
    const id=current.image_id,prev=previous?.image_id;
    const thumb=galleryCards.get(prev)?.image.thumb||lineageThumbCache.get(prev);
    const [titles,thumbs]=await Promise.all([
      id?api.image_titles([id]):{},
      prev&&!thumb?api.image_lineage_thumbnails([prev]):{}
    ]);
    const present=!!id&&Object.hasOwn(titles,id);
    previews={[sceneId]:{id,present,missing:!present}};
    if(previous){
      const src=thumb||thumbs[prev];
      previews[previous.id]={id:prev,thumb:src,missing:!src};
    }
  }else previews=await api.workflow_previews(projectId);
  if(serial!==workflowPreviewsSerial||!workflowActive||workflow.id!==projectId||workflow.active!==sceneId)return false;
  workflowPreviews=previews;
  const preview = previous && workflowPreviews[previous.id];
  const visible = preview && preview.thumb && !preview.missing;
  $('previousImage').hidden = !visible;
  if (visible) {
    $('previousImageBtn').dataset.galleryId=preview.id;
    $('previousImage').src = preview.thumb;
  } else {
    delete $('previousImageBtn').dataset.galleryId;
    $('previousImage').removeAttribute('src');
  }
  $('previousEmpty').hidden = !!visible;
  $('previousEmpty').textContent = !previous ? '这是第一镜' : (preview.id ? '图片已删除或原图缺失' : '上一镜尚未选图');
  $('previousImageBtn').disabled = !visible;
  $('finishScene').disabled = !workflowPreviews[workflow.active].id || workflowPreviews[workflow.active].missing;
  return true;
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
async function renderWorkflow(selectCurrent = true) {
  renderWorkflowEditor();
  await renderWorkflowOutputs(selectCurrent);
}
async function renderWorkflowOutputs(selectCurrent,local=false) {
  const s=workflowScene(),project=workflow,selection=gallerySelectionRevision;
  if(!await refreshWorkflowPreviews(local))return;
  if(!workflowActive||workflow!==project||workflow.active!==s.id)return;
  if (selectCurrent) {
    if(selection!==gallerySelectionRevision)return;
    const preview = workflowPreviews[s.id];
    if(preview.present){
      if(!await selectImage(preview.id)||!workflowActive||workflow!==project||workflow.active!==s.id)return;
      preview.missing=selected.missing;
    }else if(selected)clearImage();
  }
  lockWorkflowControls();syncWorkflowCoreUI();renderPresetUndo();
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
  const load=async()=>{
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
  };
  await queueDocumentWrite(load);
  showMangaScenes();
  $('workflowToggle').textContent = '返回普通画稿';
  $('reuseBtn').textContent = '设为本镜'; $('inspectReuse').textContent = '设为本镜图片';
  await api.set_workflow_mode(true,workflow.id);
  await renderWorkflowIndex(); await renderWorkflowOutputs(true,true);
}
async function leaveWorkflow() {
  flushSendFilterWrites();
  if(await saveEditorDraft()===false)throw Error('分镜未保存，未切换');
  await api.set_workflow_mode(false,workflow.id);
  workflowActive = false; draft = normalDraft;
  loadMangaAssist(manualMangaAssist);
  document.body.classList.remove('workflow-on');
  $('workflowToggle').textContent = '漫画流';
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
  $('workflowFromImage').checked = !!selected && !selected.missing;
  $('newWorkflowDialog').showModal(); $('workflowName').focus();
}
async function createWorkflow() {
  const name = $('workflowName').value.trim();
  if (!name) { $('workflowName').focus(); return; }
  $('createWorkflow').disabled = true;
  try {
    await flush();
    const useImage = $('workflowFromImage').checked;
    const startDraft=useImage?ensurePromptCores(clone(selected.snapshot)):clone(draft);
    const project = await api.create_workflow(name,startDraft,useImage ? selected.id : null);
    $('newWorkflowDialog').close();
    await enterWorkflow(project); await refreshImages();
    toast('故事已创建 · 已继承核心与可变提示词');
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
  await Promise.all([saved,renderWorkflowOutputs(true,true)]);
  // 切镜期间，前一镜可能刚插入或换图。只刷新预览，不重新选图。
  if(workflowActive&&workflow===project&&project.active===id&&(previous()!==before||before?.image_id!==imageId))
    await renderWorkflowOutputs(false,true);
}
async function nextWorkflowScene() {
  const project=workflow,projectId=project.id,sceneId=project.active;
  const selection=gallerySelectionRevision,revision=draftDirtyRevision;
  $('nextScene').disabled = true;
  try {
    // 后续切镜保存必须看见新镜头，否则后端会拒绝旧的分镜列表。
    const nextId=await trackDocumentWrite(saveEditorDraft().then(async()=>{
      const saved=await api.next_workflow_scene(projectId,sceneId);
      const next=saved.scenes.find(s=>s.id===saved.active);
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
    await renderWorkflowOutputs(true,true);
    if(!workflowActive||workflow!==project||project.active!==nextId)return;
    $('scenePositive').focus();toast('已继承角色、画风和参数 · 填写本镜内容');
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
  if(finish){toast('本镜已定稿');return;}
  if(selection===gallerySelectionRevision&&selected?.id===imageId)$('inspectDialog').close();
  await renderWorkflowOutputs(false);
  if(!workflowActive||workflow!==project||project.active!==sceneId||workflowScene().image_id!==imageId)return;
  toast('已设为本镜图片 · 锁定基础不变');requestWorkflowCore();
}
function useWorkflowImage() {return commitWorkflowOutput(false);}
async function refreshWorkflowOutputs(projectId) {
  if(!workflowActive||workflow.id!==projectId)return;
  const serial=++workflowOutputsSerial;
  // 仅跳过读取期间已经收到定稿或换图回执的镜头，其余镜头仍接收生成结果。
  const outputs=new Map(workflow.scenes.map(scene=>[scene.id,scene.images]));
  const saved=await api.workflow(projectId);
  if(serial!==workflowOutputsSerial||!workflowActive||workflow.id!==projectId)return;
  for(const scene of workflow.scenes){
    const output=saved.scenes.find(item=>item.id===scene.id);
    if(output&&scene.images===outputs.get(scene.id))mergeSceneOutput(scene,output);
  }
  renderWorkflowTimeline(); $('sceneStatus').textContent = sceneStatusLabel(workflowScene());
  await refreshWorkflowPreviews();
}
function lockWorkflowControls() {
  $('archiveFolder').disabled=true; $('newFolderBtn').disabled=true;
  const p = workflowPreviews[workflow.active];
  $('finishScene').disabled = !p || !p.id || p.missing;
  const i = workflow.scenes.findIndex(s=>s.id===workflow.active);
  const previous = i ? workflowPreviews[workflow.scenes[i-1].id] : null;
  $('previousImageBtn').disabled = !previous || previous.missing;
  $('reuseBtn').disabled = !selected || selected.missing;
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
  for (const id of ['removeBasisCharacter','applyCharacterPreset']) $(id).disabled=s.locked||!c;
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
async function applyWorkflowPreset(preset) { return togglePreset(preset); }
async function bindWorkflow(initial) {
  const openingSelection=gallerySelectionRevision;
  await renderWorkflowIndex();
  bindCastBible();
  $('workflowToggle').onclick=async()=>{
    if (workflowActive) await leaveWorkflow();
    else if (workflowList.length) await enterWorkflow(await api.workflow(workflow ? workflow.id : workflowList[0].id));
    else openNewWorkflow();
  };
  $('newWorkflow').onclick=openNewWorkflow;
  $('newWorkflowDialog').querySelector('form').onsubmit=e=>{e.preventDefault();createWorkflow();};
  $('workflowSelect').onchange=()=>enterWorkflow({id:$('workflowSelect').value});
  $('sceneList').onclick=e=>{const b=e.target.closest('[data-scene]');if(b)void switchWorkflowScene(b.dataset.scene).catch(error=>toast('切镜失败：'+error.message,true));};
  $('nextScene').onclick=nextWorkflowScene;
  $('finishScene').onclick=()=>commitWorkflowOutput(true);
  $('workflowFolder').onclick=()=>api.open_folder(workflow.folder);
  $('topMangaBtn').onclick=()=>openMangaStudio();
  $('viewerMangaBtn').onclick=()=>openMangaStudio(undefined,'',!workflowActive&&selected?{imageId:selected.id}:null);
  $('mangaScenesView').onclick=showMangaScenes;
  $('mangaCanvasView').onclick=()=>openMangaStudio();
  $('workflowMangaBtn').onclick=()=>openMangaStudio(workflowMangaItems(),workflow.id);
  $('mangaAssist').onchange=event=>{
    const enabled=$('mangaAssistEnabled').checked,options=mangaOptions();
    if(!workflowActive){
      manualMangaAssist={...options,enabled:$('stageMangaLayer').hidden?enabled:manualMangaAssist.enabled};
      renderMangaAssist();
      return;
    }
    const scene=workflowScene();
    if(event.target===$('mangaAssistEnabled'))$('mangaClean').checked=enabled;
    scene.mangaClean=$('mangaClean').checked;
    scene.mangaAssist=options;
    if(scene.mangaStyle?.sceneId===scene.id&&['mangaAssistEnabled','mangaStyle','mangaStrategy'].includes(event.target.id)){
      const id=options.style==='original'?(options.strategy==='panels'?'page':null):options.style;
      applyMangaLook(id);
    }else{
      workflowEdited();renderMangaAssist();
    }
  };
  $('mangaStylePresets').replaceChildren(...Object.entries(mangaLooks).map(([id,[name,terms]])=>{
    const b=document.createElement('button');
    b.type='button';b.className='quiet';b.dataset.mangaStyle=id;b.textContent=name;b.title=terms;
    b.onclick=()=>{
      $('mangaStyle').value=id==='page'?'original':id;
      if(id==='page'){
        $('mangaStrategy').value='panels';
        $('mangaDiagonal').checked=true;
      }else if(workflowScene().mangaStyle?.id==='page')$('mangaStrategy').value='clean';
      applyMangaLook(id);
    };
    return b;
  }));
  $('mangaClean').onchange=()=>{
    const s=workflowScene();
    applyMangaLook(s.mangaStyle?.sceneId===s.id?s.mangaStyle.id:null);
  };
  $('mangaGenerateFrame').onclick=()=>{
    if(imageEdit||editLoading)return toast('请先退出改图，再生成本格',true);
    return generate(1);
  };
  $('previousImageBtn').onclick=async()=>{const i=workflow.scenes.findIndex(s=>s.id===workflow.active);await selectImage(workflow.scenes[i-1].image_id);toast('正在查看上一镜 · 当前编辑分镜不变');};
  for (const [id,key] of [['sceneTitle','title'],['scenePositive','positive'],['sceneNegative','negative'],['sceneState','state']]) {
    $(id).oninput=()=>{
      if(key==='positive'||key==='negative'){if(!acceptPromptInput(promptEntries().find(e=>e.field===id),$(id)))return;}
      else workflowScene()[key]=$(id).value;
      if(key==='title'||key==='state'){
        syncWorkflowDraft();persist(false);
        if(key==='title')renderWorkflowTimeline();
      }else workflowEdited();
    };
  }
  $('workflowCharacterTabs').onclick=e=>{const b=e.target.closest('[data-workflow-char]');if(b){workflowCharacter=Number(b.dataset.workflowChar);renderWorkflowCharacters();}};
  for (const id of ['actionPositive','actionNegative']) $(id).oninput=()=>{if(acceptPromptInput(promptEntries().find(e=>e.field===id),$(id)))workflowEdited();};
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
  $('applyStylePreset').onclick=()=>{const p=presets.find(p=>p.id===$('stylePreset').value);if(p)applyWorkflowPreset(p);};
  $('applyCharacterPreset').onclick=()=>{const p=presets.find(p=>p.id===$('characterPreset').value);if(p)applyWorkflowPreset(p);};
  if(initial.workflow_mode&&initial.workflow_id&&openingSelection===gallerySelectionRevision&&!switchingImage){
    const project=await api.workflow(initial.workflow_id);
    if(!workflowActive&&!switchingImage&&openingSelection===gallerySelectionRevision)await enterWorkflow(project,false);
  }
}
