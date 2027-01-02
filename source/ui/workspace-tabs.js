'use strict';
let v2WorkspaceBound=false, v2WorkspaceTracked='', v2WorkspaceSaveSignature='';
let v2WorkspaceCurrentImage=null;
let v2WorkspaceNavigation=Promise.resolve(), v2WorkspaceSaving=Promise.resolve();
const v2WorkspaceImages=new Map(), v2WorkspaceNodes=new Map();
const v2WorkspaceDeletedImages=new Set();

function queueV2WorkspaceNavigation(action) {
  const pending=v2WorkspaceNavigation.then(action,action);
  v2WorkspaceNavigation=pending;
  return pending;
}
function v2WorkspaceSnapshot() {
  return {ids:[...v2WorkspaceImages.keys()].filter(id=>!v2WorkspaceDeletedImages.has(id)),active:v2WorkspaceDeletedImages.has(draftImageId)?null:draftImageId};
}
function saveV2WorkspaceTabs() {
  const snapshot=v2WorkspaceSnapshot(),signature=JSON.stringify(snapshot);
  if(signature===v2WorkspaceSaveSignature)return v2WorkspaceSaving;
  v2WorkspaceSaveSignature=signature;
  const write=async()=>{
    if(v2WorkspaceSaving!==pending)return;
    const saved=await api.save_workspace_tabs(snapshot),valid=new Set(saved.ids);
    if(v2WorkspaceSaving!==pending)return saved;
    const removed=snapshot.ids.filter(id=>!valid.has(id));
    if(snapshot.active!==null&&saved.active===null)removed.push(snapshot.active);
    if(v2WorkspaceSaveSignature===signature)v2WorkspaceSaveSignature=JSON.stringify(saved);
    if(removed.length)refreshV2WorkspaceTabs(removed);
    return saved;
  };
  const pending=v2WorkspaceSaving.then(write,write);
  v2WorkspaceSaving=pending;
  pending.catch(error=>{
    if(v2WorkspaceSaveSignature===signature)v2WorkspaceSaveSignature='';
    toast('工作区标签保存失败：'+(error.message||String(error)),true);
  });
  return pending;
}
function v2WorkspaceTitle(id) {
  if(selected?.id===id)return selected.title;
  const image=images.find(image=>image.id===id);
  if(image)return image.title;
  const ai=[...aiRequests.values()].find(task=>(task.target?.image_id===id||task.workspaceId==='image:'+id)&&(task.running||task.applying));
  const generation=[...generationJobs.values()].find(task=>task.imageId===id);
  return ai?.workspaceTitle||generation?.job?.title||v2WorkspaceImages.get(id)?.title||(v2WorkspaceCurrentImage?.id===id?v2WorkspaceCurrentImage.title:'')||'未命名图片';
}
function rememberV2WorkspaceImage(id,title) {
  v2WorkspaceImages.set(id,{id,title});
  if(id===draftImageId)v2WorkspaceCurrentImage={id,title};
}
function closeV2WorkspaceTab(id) {
  if(galleryTaskImageIds().has(id))return false;
  const node=v2WorkspaceNodes.get(id),focused=node&&node.row.contains(document.activeElement);
  const keys=[...v2WorkspaceImages.keys()],idx=keys.indexOf(id);
  const closingActive=!workflowActive&&draftImageId===id;
  const nextId=closingActive?(keys[idx+1]??keys[idx-1]??null):null;
  v2WorkspacePinnedClosed.add(id);
  v2WorkspaceImages.delete(id);
  refreshV2WorkspaceTabs();
  if(closingActive){
    if(nextId!==null)activateGalleryImage(nextId).catch(error=>toast('切换图片工作区失败：'+(error.message||String(error)),true));
    else newDraft('blank').catch(error=>toast('新建空白画布失败：'+(error.message||String(error)),true));
  }else if(focused){
    const next=[...v2WorkspaceNodes.values()].find(item=>item.tab.getAttribute('aria-selected')==='true')||v2WorkspaceNodes.values().next().value;
    (next?next.tab:$('v2WorkspaceContext').disabled?$('v2WorkspaceBar'):$('v2WorkspaceContext')).focus();
  }
  return true;
}
function createV2WorkspaceTab(id) {
  const row=document.createElement('div');row.className='v2-workspace-tab';row.dataset.workspaceImage=id;
  const tab=document.createElement('button');tab.type='button';tab.className='v2-workspace-select';tab.setAttribute('role','tab');tab.dataset.workspaceImage=id;
  const dot=document.createElement('span');dot.className='v2-workspace-busy';dot.setAttribute('aria-hidden','true');
  const label=document.createElement('span');label.className='v2-workspace-title';tab.append(dot,label);
  const close=document.createElement('button');close.type='button';close.className='v2-workspace-close';close.textContent='×';
  tab.onclick=()=>activateGalleryImage(id).catch(error=>toast('切换图片工作区失败：'+(error.message||String(error)),true));
  close.onclick=event=>{event.stopPropagation();closeV2WorkspaceTab(id);};
  row.addEventListener('keydown',event=>{
    if(event.isComposing||event.ctrlKey||event.altKey||event.metaKey)return;
    const nodes=[...v2WorkspaceNodes.values()],index=nodes.findIndex(item=>item.row===row);
    if(event.key==='Delete'){
      event.preventDefault();event.stopPropagation();closeV2WorkspaceTab(id);return;
    }
    const target=event.key==='Home'?0:event.key==='End'?nodes.length-1:event.key==='ArrowLeft'?(index+nodes.length-1)%nodes.length:event.key==='ArrowRight'?(index+1)%nodes.length:null;
    if(target!==null){event.preventDefault();event.stopPropagation();nodes[target].tab.focus();}
  });
  row.append(tab,close);$('v2WorkspaceTabs').append(row);
  const node={row,tab,dot,label,close};v2WorkspaceNodes.set(id,node);return node;
}
const V2_WORKSPACE_MAX_TABS=8;
const v2WorkspacePinnedClosed=new Set();

let v2WorkspaceResize=null;
function renderV2WorkspaceContext() {
  const ctx=$('v2WorkspaceContext');
  ctx.hidden=true;
  const bar=$('v2WorkspaceBar');
  if(!bar)return;
  const inSubView=workflowActive||document.body.classList.contains('manga-board-on')||document.body.classList.contains('lineage-browser-on');
  const busyCount=typeof galleryTaskImagePhases==='function'?galleryTaskImagePhases().size:0;
  const hasBlank=!workflowActive&&!draftImageId;
  // Auto-hide when single canvas / blank startup / inside Manga or Lineage so there is never an empty strip below topbar.
  const shouldShow=!inSubView&&(v2WorkspaceImages.size>=2||(v2WorkspaceImages.size>=1&&hasBlank)||busyCount>0);
  bar.hidden=!shouldShow;
  const blank=$('v2WorkspaceBlankTab');
  if(blank){
    blank.hidden=!hasBlank;
    blank.classList.toggle('active',hasBlank);
  }
  if(v2WorkspaceResize)requestAnimationFrame(v2WorkspaceResize);
}
function refreshV2WorkspaceTabs(deletedIds=[]) {
  for(const id of deletedIds){v2WorkspaceDeletedImages.add(id);v2WorkspaceImages.delete(id);}
  if(!v2WorkspaceBound)return;
  const phases=galleryTaskImagePhases();
  for(const id of v2WorkspaceDeletedImages)phases.delete(id);
  const busy=new Set(phases.keys());
  const current=editorAIWorkspace(),changed=current!==v2WorkspaceTracked;
  if(changed&&draftImageId)v2WorkspacePinnedClosed.delete(draftImageId);
  if(!workflowActive&&draftImageId&&!v2WorkspaceDeletedImages.has(draftImageId)&&!v2WorkspacePinnedClosed.has(draftImageId)){
    if(!v2WorkspaceImages.has(draftImageId))rememberV2WorkspaceImage(draftImageId,v2WorkspaceTitle(draftImageId));
  }
  for(const id of busy){
    v2WorkspacePinnedClosed.delete(id);
    if(!v2WorkspaceImages.has(id))rememberV2WorkspaceImage(id,v2WorkspaceTitle(id));
  }
  if(v2WorkspaceImages.size>V2_WORKSPACE_MAX_TABS){
    for(const id of [...v2WorkspaceImages.keys()]){
      if(v2WorkspaceImages.size<=V2_WORKSPACE_MAX_TABS)break;
      if(id!==draftImageId&&!busy.has(id))v2WorkspaceImages.delete(id);
    }
  }
  v2WorkspaceTracked=current;
  for(const [id,node] of v2WorkspaceNodes){
    if(!v2WorkspaceImages.has(id)){node.row.remove();v2WorkspaceNodes.delete(id);}
  }
  const first=workflowActive||!v2WorkspaceImages.has(draftImageId)?v2WorkspaceImages.keys().next().value:null;
  for(const [id,image] of v2WorkspaceImages){
    image.title=v2WorkspaceTitle(id);
    const node=v2WorkspaceNodes.get(id)||createV2WorkspaceTab(id),active=!workflowActive&&draftImageId===id,phase=phases.get(id)||'',running=!!phase;
    const tabIndex=active||id===first?0:-1;
    if(node.title===image.title&&node.phase===phase&&node.active===active&&node.tab.tabIndex===tabIndex&&node.close.hidden===running)continue;
    node.title=image.title;node.phase=phase;node.active=active;
    if(node.label.textContent!==image.title)node.label.textContent=image.title;
    node.row.classList.toggle('active',active);node.row.classList.toggle('busy',running);
    node.row.dataset.taskPhase=phase;
    node.dot.dataset.taskPhase=phase;
    node.tab.setAttribute('aria-selected',String(active));node.tab.tabIndex=tabIndex;
    node.tab.title=image.title+(phase==='generating'?' · 跑图中':phase==='waiting'?' · 等待回复':' · 点击切回画布');
    node.dot.hidden=!running;node.close.hidden=running;node.close.disabled=running;
    node.close.title=running?'后台任务进行中，完成后可关闭标签':'关闭标签（不删除图库图片）';
    node.close.setAttribute('aria-label','关闭 '+image.title+' 的工作区标签');
  }
  renderV2WorkspaceContext();
  if(changed&&!workflowActive&&v2WorkspaceNodes.has(draftImageId)){
    const row=v2WorkspaceNodes.get(draftImageId).row,list=$('v2WorkspaceTabs');
    if(row.offsetLeft<list.scrollLeft)list.scrollLeft=row.offsetLeft;
    else if(row.offsetLeft+row.offsetWidth>list.scrollLeft+list.clientWidth)list.scrollLeft=row.offsetLeft+row.offsetWidth-list.clientWidth;
  }
  return saveV2WorkspaceTabs();
}
async function bindV2Workspace() {
  if(v2WorkspaceBound)return;
  const stored=await api.workspace_tabs();
  for(const image of stored.images.slice(-V2_WORKSPACE_MAX_TABS))rememberV2WorkspaceImage(image.id,image.title);
  const id=draftImageId;
  if(id){
    const title=v2WorkspaceImages.get(id)?.title??(await api.image_titles([id]))[id];
    if(title!==undefined&&id===draftImageId){
      v2WorkspaceCurrentImage={id,title};
      if(!workflowActive&&stored.active!==id)rememberV2WorkspaceImage(id,title);
    }
  }
  if(v2WorkspaceBound)return;
  const bar=document.createElement('nav');bar.id='v2WorkspaceBar';bar.tabIndex=-1;bar.className='v2-workspace-bar';bar.setAttribute('aria-label','多画布工作区');
  const list=document.createElement('div');list.id='v2WorkspaceTabs';list.className='v2-workspace-tabs';list.setAttribute('role','tablist');list.setAttribute('aria-label','已打开的画布标签');
  const blank=document.createElement('span');blank.id='v2WorkspaceBlankTab';blank.className='v2-workspace-blank-pill';blank.textContent='✦ 独立新画布';blank.hidden=true;
  const actions=document.createElement('div');actions.className='v2-workspace-actions';
  const addBtn=document.createElement('button');addBtn.id='v2WorkspaceNewBtn';addBtn.type='button';addBtn.className='v2-workspace-action';addBtn.textContent='＋ 新画布';addBtn.title='新开空白画布（保留参数与 AI 设置）';
  addBtn.onclick=()=>newDraft('blank');
  const cloneBtn=document.createElement('button');cloneBtn.id='v2WorkspaceCloneBtn';cloneBtn.type='button';cloneBtn.className='v2-workspace-action';cloneBtn.textContent='⧉ 带词新开';cloneBtn.title='保留当前画风、角色与参考图新开画布，不改旧图';
  cloneBtn.onclick=()=>newDraft('copy');
  actions.append(addBtn,cloneBtn);
  const context=document.createElement('button');context.id='v2WorkspaceContext';context.type='button';context.className='v2-workspace-context';
  bar.append(blank,list,actions,context);
  const header=document.querySelector('.topbar');header.after(bar);document.body.classList.add('v2-workspaces-ready');
  const workspace=document.querySelector('.workspace');
  const resize=()=>{
    const top=workspace.getBoundingClientRect().top+'px';
    if(document.body.style.getPropertyValue('--v2-workspace-top')!==top)document.body.style.setProperty('--v2-workspace-top',top);
  };
  v2WorkspaceResize=resize;
  let resizeFrame=0;
  const scheduleResize=()=>{if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;resize();});};
  const observer=new ResizeObserver(scheduleResize);
  observer.observe(header);observer.observe(bar);
  new MutationObserver(()=>{renderV2WorkspaceContext();scheduleResize();}).observe(document.body,{attributeFilter:['class']});
  resize();
  v2WorkspaceSaveSignature=JSON.stringify({ids:stored.images.map(image=>image.id),active:stored.active});
  v2WorkspaceTracked=editorAIWorkspace();v2WorkspaceBound=true;return refreshV2WorkspaceTabs();
}
