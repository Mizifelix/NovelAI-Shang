'use strict';
const $ = id => document.getElementById(id);
const clone = obj => JSON.parse(JSON.stringify(obj));
const escapeHTML = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let api, draft, presets = [], images = [], selected = null;
let imageModelAliases = {};
let draftImageId = null;

// A small cache of immutable RPC results; selected snapshots are private copies.
const galleryImageCache=new Map();
const galleryCards=new Map(),galleryFolderSelections=new Map(),favoriteWrites=new Map();
const GALLERY_PAGE_SIZE=150;
let hideManga=true;
const isMangaFolder=name=>/^漫画(?:\/|$)/.test(name);
let galleryTotal=0, galleryLoadingMore=false, galleryLoadMoreError='';
let galleryMoreSerial=0, galleryTailTarget=GALLERY_PAGE_SIZE;
let activeGalleryButton=null, galleryHasMore=false, favoriteRevision=0;
let gallerySelectionRevision=0,galleryActivationRevision=0;
let draftDirty=false,draftDirtyRevision=0,draftSaveRevision=0,draftSavePending=null;
let draftCreation=null;
let ordinaryDraftRevision=0;
const ordinaryDraftTargets=new WeakMap();
function invalidateGalleryImages(ids=null){
  for(const id of ids===null?[...galleryImageCache.keys()]:ids){
    const entry=galleryImageCache.get(id);
    if(entry)entry.invalidated=true;
    galleryImageCache.delete(id);
  }
}
function galleryImageEntry(id){
  let entry=galleryImageCache.get(id);
  if(entry){galleryImageCache.delete(id);galleryImageCache.set(id,entry);}
  else{
    entry={invalidated:false,image:null,promise:null};
    entry.promise=api.image(id).then(image=>{entry.image=image;return image;},error=>{
      if(galleryImageCache.get(id)===entry)galleryImageCache.delete(id);
      throw error;
    });
    galleryImageCache.set(id,entry);
    if(galleryImageCache.size>12)galleryImageCache.delete(galleryImageCache.keys().next().value);
  }
  return entry;
}
async function cachedGalleryImage(id){
  const entry=galleryImageEntry(id),image=await entry.promise;
  if(entry.invalidated)return cachedGalleryImage(id);
  return {...image,snapshot:clone(image.snapshot)};
}
function preloadAdjacentGalleryImages(id){
  const revision=gallerySelectionRevision;
  // Start the shared RPC before the next keypress. Only pixel decoding waits for idle.
  queueMicrotask(()=>{
    if(revision!==gallerySelectionRevision)return;
    const ordered=galleryDisplayImages(),index=ordered.findIndex(image=>image.id===id);
    if(index<0||ordered[index].missing)return;
    for(const step of [-1,1]){
      let i=index+step;
      while(ordered[i]?.missing)i+=step;
      if(!ordered[i])continue;
      const entry=galleryImageEntry(ordered[i].id);
      void entry.promise.then(image=>{
        if(entry.warmed||image.missing||revision!==gallerySelectionRevision||image.snapshot.width*image.snapshot.height>4194304)return;
        requestIdleCallback(()=>{
          if(revision!==gallerySelectionRevision||entry.invalidated||document.hidden)return;
          entry.warmed=true;
          const preview=new Image();
          preview.decoding='async';preview.src=image.image;
          void preview.decode().catch(()=>{entry.warmed=false;});
        });
      },()=>{}); // Navigation reports read errors on demand.
    }
  });
}
// Mutations anywhere in the app (including AI/background jobs) cross this boundary.
// Invalidate both sides of the RPC, so an in-flight pre-write read cannot refill it.
function galleryCacheAPI(bridge){
  const uploadingExamples=new Map();
  const research=new Set(['reverse_research_run','reverse_trial_generate','reverse_auto_prepare','reverse_auto_step','reverse_auto_generate','reverse_auto_close']);
  const firstID=new Set(['favorite','rename_image','move_image','delete_image','auto_name_image_from_prompt','image_reverse_use','generated_character_sort_result']);
  const firstIDs=new Set(['move_images','delete_images','batch_auto_name_from_prompt','batch_unify_name_images','save_image_lineage_settings','set_image_parent']);
  const secondID=new Set(['ai_name_image','ai_organize_image','ai_sort_image_by_character','save_draft']);
  const imageTargets=new Set(['ai_apply_target','append_precise_references']);
  const folderChanges=new Set(['rename_folder','merge_folders','delete_folder','batch_rename_folder_character']);
  const resultChanges=new Set(['generate','upscale_image','run_director_tool','reverse_auto_generate','reverse_trial_generate','continuous_generate','import_images','import_bytes','image_reverse_import','artist_style_import_to_gallery','restore_image','unify_naming_from_reference','reclassify_by_first_character','apply_character_sort_groups','cleanup_redundant_image_sidecars']);
  const originalLoad=bridge.load_image_draft,originalSwitch=bridge.switch_image_prompt_version;
  return new Proxy(bridge,{get(target,name){
    if(name==='activate_image_draft'&&(target.load_image_draft!==originalLoad||target.switch_image_prompt_version!==originalSwitch))return undefined;
    const method=target[name];
    // Post-review additionally compares balance >= approved cost. An absent
    // third-party subscription is not a spending limit; keep the price cap.
    if(name==='quote_cost')return async(job,refresh)=>{
      const quote=await method.call(target,job,refresh);
      if(refresh&&quote.account?.balance_unknown){
        quote.balance={toString:()=>'未知',valueOf:()=>Number.POSITIVE_INFINITY};
      }
      return quote;
    };
    // Empty-folder cleanup must retain the virtual destinations for new manga.
    if(name==='folders')return ()=>method.call(target,true);
    // Artist examples use a single captured scope argument. A card removed while
    // reading still releases its late receipt in the original conversation.
    if(name==='ai_import_attachment_bytes')return async(file,data,scope,...rest)=>{
      if(!Array.isArray(scope))return method.call(target,file,data,scope,...rest);
      const item=await method.call(target,file,data,...scope);
      uploadingExamples.set(item.id,scope);
      return item;
    };
    if(name==='ai_remove_attachment')return (id,...scope)=>{
      const owner=scope.length?scope:uploadingExamples.get(id);
      uploadingExamples.delete(id);
      return method.call(target,id,...owner);
    };
    if(name==='ai_ask')return (...args)=>{
      for(const id of args[5])uploadingExamples.delete(id);
      return method.apply(target,args);
    };
    // Sequence planning bypasses the ordinary draft flush.
    if(name==='continuous_create'&&sendFilterWrite)return async(...args)=>{
      await flushSendFilterWrites();
      return method.apply(target,args);
    };
    if(!firstID.has(name)&&!firstIDs.has(name)&&!secondID.has(name)&&!folderChanges.has(name)&&!resultChanges.has(name)&&!imageTargets.has(name)&&!research.has(name))return method;
    return async(...args)=>{
      const ids=firstID.has(name)?[args[0]]:firstIDs.has(name)?args[0]:secondID.has(name)?[args[1]]:imageTargets.has(name)?[args[0].image_id]:folderChanges.has(name)?[...galleryImageCache].filter(([,entry])=>entry.image&&(entry.image.folder===args[0]||entry.image.folder.startsWith(args[0]+'/'))).map(([id])=>id):[];
      invalidateGalleryImages(ids);
      try{
        const result=research.has(name)&&window.taskNotify
          ?await observeReverseCall(name,args,()=>method.apply(target,args)):await method.apply(target,args);
        if((name==='upscale_image'||name==='run_director_tool')&&result.message&&
           (result.status==='failed'||result.status==='retry_timeout'))throw Error(result.message);
        if((name==='upscale_image'||name==='run_director_tool')&&result.status==='generated'){
          const requestId=args[name==='upscale_image'?5:8];
          for(const task of generationJobs.values())if(task.pending.has(requestId))task.resultIds=result.ids;
        }
        if(resultChanges.has(name)||folderChanges.has(name)){
          const changed=typeof result==='string'?[result]:Array.isArray(result)?result:result?.ids||result?.items?.map(item=>item.id)||(result?.id?[result.id]:[]);
          invalidateGalleryImages(changed);
        }
        return result;
      }finally{invalidateGalleryImages(ids);}
    };
  }});
}
function flushPendingImageDraft(){
  const rules=flushSendFilterWrites();
  const saved=flushDirtyDraft()||draftSavePending;
  return rules?Promise.all([rules,saved]).then(([,result])=>result):saved||Promise.resolve();
}
function restoreImageAIWorkspace(){
  const id=editorAIWorkspace();
  void switchAIWorkspace(id).catch(error=>{if(editorAIWorkspace()===id)toast('AI 工作区恢复失败：'+error.message,true);});
}
function syncGalleryActiveSelection(){
  syncPreviewFolder();
  const next=galleryCards.get(selected?.id)?.button;
  if(next===activeGalleryButton)return;
  if(activeGalleryButton){
    activeGalleryButton.classList.remove('active');
    activeGalleryButton.removeAttribute('aria-current');
  }
  activeGalleryButton=next;
  if(next){next.classList.add('active');next.setAttribute('aria-current','true');}
}
function removeGalleryImageNodes(ids){
  clearGalleryDrag();
  for(const id of ids)dropGalleryCard(id);
  for(const [folder,id] of galleryFolderSelections)if(ids.includes(id))galleryFolderSelections.delete(folder);
  syncGalleryEmpty();
  syncGalleryChecks();
  syncGalleryActiveSelection();
}

function editorAIWorkspace() {
  return workflowActive ? `workflow:${workflow.id}:${workflow.active}` : draftImageId ? `image:${draftImageId}` : 'draft';
}
let kind = 'character', activeCharacter = 0, favoriteOnly = false;
let saveTimer, toastTimer, saveChain = Promise.resolve(), searchTimer;
let generating = false, saveKind, sourceIds = {};
const generationJobs = new Map();
const failedGenerationJobs = new Map();
let generationRetryTarget = null;
let generationJobSerial = 0;
let generationStatusTimer=null,generationStatusPolling=false,generationStatusError='';
let folders = [], galleryFolder = null, archiveFolder = null;
let accountInfo = null, displayedCost = null, costTimer, scheduledCost, costSerial = 0, advancedCostSerial = 0;
let imageEdit = null, editLoading = null;
let deletingImage = false, pendingDelete = null, renamingImage = false;
let movingImages = false, moveTargetIds = [];
let workflowActive = false, workflow = null;
let batchSelecting = false, batchSelection = new Set(), switchingImage = false;
let galleryRangeAnchor = null;
const GALLERY_DRAG_MIME='application/x-novelai-gallery';
let dragExportBase='';
let galleryDrag=null, galleryDropMark=null, galleryOrderBusy=false, galleryLoadedView='', galleryRefreshSerial=0;
let galleryScrollFrame=0, galleryScrollStep=0, galleryIgnoreClickUntil=0, galleryScrolled=false;
let galleryBrowseSerial=0, galleryFolderSave=Promise.resolve();
let previewScale = 1, previewFit = true, previewDrag = null;
let previewMode = 'gallery', previewArtist = null;
let sendFilter = {enabled:false,minor_protection:true,filter_artist_references:true,strip_style_reference_characters:true,scene_positive:'',scene_negative:'',character_positive:'',character_negative:''};
const REFERENCE_FILTER_FIELDS={sendFilterArtistRefs:'filter_artist_references',sendFilterStripStyleChars:'strip_style_reference_characters'};
let sendFilterPreviewTimer,sendFilterPreviewSerial=0;
let sendFilterWrite=null,releaseSendFilterWrite=null,sendFilterWriteTimer;
const SEND_FILTER_FIELDS={sendFilterScenePositive:'scene_positive',sendFilterSceneNegative:'scene_negative',sendFilterCharacterPositive:'character_positive',sendFilterCharacterNegative:'character_negative'};

function formatForAI(d) {
  const sections = [
    `【画面正面】\n${d.positive || '（空）'}`,
    `【画面负面】\n${d.negative || '（空）'}`,
    ...d.characters.map((c, i) => `【人物 ${i + 1}：${c.name}】\n正面：\n${c.positive || '（空）'}\n\n负面：\n${c.negative || '（空）'}`),
    `【生成参数】\n模型：${d.model}\n尺寸：${d.width} × ${d.height}\n步数：${d.steps}\nGuidance：${d.scale}\nSeed：${String(d.seed).trim() === '' ? '随机' : d.seed}\nSampler：${d.sampler}\nNoise schedule：${d.noise_schedule}\nGuidance Rescale：${d.cfg_rescale}`,
  ];
  if (d.workflow) {
    const w = d.workflow, s = w.scene;
    sections.unshift(`【故事：${w.project_name} / ${s.title}】\n上一镜结束状态：${w.previous_state || '（未填写）'}\n本镜结束状态：${s.state || '（未填写）'}`,
      `【锁定基础 · 画风】\n正面：${s.basis.positive}\n负面：${s.basis.negative}`,
      ...s.basis.characters.map(c => `【锁定基础 · ${c.name}】\n正面：${c.positive}\n负面：${c.negative}`));
  }
  return sections.join('\n\n');
}

function outboundFilterKeywords(key,settings=sendFilter) {
  return splitSendFilterKeywords(settings[key]);
}
function filterOutboundText(text,key,settings=sendFilter) {
  return settings.enabled?filterSendTags(text,outboundFilterKeywords(key,settings),settings.minor_protection!==false):{text,removed:[]};
}
function characterFilterSettings(settings,index) {
  const rule=settings.character_rules?.[String(index+1)]||{};
  return {...settings,...Object.fromEntries(['positive','negative'].map(side=>['character_'+side,[settings['character_'+side],rule[side]||''].filter(Boolean).join('\n')]))};
}
function filterOutboundCharacterName(name,index,settings=sendFilter,id=null) {
  if(!settings.enabled)return name;
  return '角色 '+(id||index+1);
}
function filterOutboundCharacter(owner,index,settings) {
  const local=characterFilterSettings(settings,index);
  filterOutboundOwner(owner,'character',local);
  if(typeof owner.name==='string')owner.name=filterOutboundCharacterName(owner.name,index,local,owner.id);
}
function hasOutboundProtection(value,settings) {
  if(!settings.enabled)return false;
  return [value,...value.characters].some((owner,index)=>{
    const local=index?characterFilterSettings(settings,index-1):settings,scope=index?'character':'scene';
    if(index&&typeof owner.name==='string'&&filterOutboundCharacterName(owner.name,index-1,local,owner.id)!==owner.name)return true;
    return ['positive','negative'].some(side=>[owner[side],owner.core?.[side]||'',...(owner.prompt_chunks?.[side]||[]).map(chunk=>chunk.text)]
      .some(text=>filterOutboundText(text,scope+'_'+side,local).removed.length));
  });
}
function filterOutboundOwner(owner,scope,settings=sendFilter) {
  for(const side of ['positive','negative']) {
    owner[side]=filterOutboundText(owner[side],scope+'_'+side,settings).text;
    if(owner.core&&owner.core[side]!==null)owner.core[side]=filterOutboundText(owner.core[side],scope+'_'+side,settings).text;
    if(owner.prompt_chunks){
      owner.prompt_chunks[side]=owner.prompt_chunks[side].filter(chunk=>chunk.enabled);
      for(const chunk of owner.prompt_chunks[side])chunk.text=filterOutboundText(chunk.text,scope+'_'+side,settings).text;
    }
  }
  return owner;
}
function filterOutboundDraft(value,settings=sendFilter) {
  const next=clone(value);filterOutboundOwner(next,'scene',settings);next.characters.forEach((owner,index)=>filterOutboundCharacter(owner,index,settings));return next;
}
function filterOutboundContext(value,settings=sendFilter) {
  const next=filterOutboundDraft(value,settings);
  filterOutboundOwner(next.readonly.style,'scene',settings);next.readonly.characters.forEach((owner,index)=>filterOutboundCharacter(owner,index,settings));
  if(next.readonly.basis){filterOutboundOwner(next.readonly.basis,'scene',settings);next.readonly.basis.characters.forEach((owner,index)=>filterOutboundCharacter(owner,index,settings));}
  return next;
}
function restoreOutboundField(target,source,key,settings=sendFilter) {
  if(!settings.enabled)return target;
  return restoreSendTags(target,source,outboundFilterKeywords(key,settings),settings.minor_protection!==false);
}
function replyCharacterName(name,original) {
  return !name.trim()||/^(?:角色|人物|Role)\s*[1-9][0-9]*$/i.test(name)?original:name;
}
function renumberCharacterNames(characters) {
  characters.forEach((c,i)=>{if(!c.name.trim()||/^角色\s*[1-9][0-9]*$/.test(c.name))c.name='角色 '+(i+1);});
}
function mapOutboundCharacters(characters,owners) {
  const roles=characters.map(c=>{
    if(typeof (c.name??'')!=='string'||typeof c.positive!=='string'||typeof c.negative!=='string')
      throw new Error('人物提示词格式无效，未替换');
    return {...c,name:(c.name??'').trim()};
  });
  const slots=roles.map(c=>c.source_index),used=new Set();
  if(slots.some(index=>index!==undefined)){
    // The server has already resolved aliases and renumbered final ids. Never rematch by name.
    for(const index of slots){
      if(index===null)continue;
      if(!Number.isInteger(index)||index<0||index>=owners.length||used.has(index))
        throw new Error('人物对应重复或无效，未替换');
      used.add(index);
    }
  }else{
    // Older/raw results follow the same precedence as _reply_slots in chatgpt_client.py.
    const ids=roles.map(c=>typeof c.id==='string'&&/^\d+$/.test(c.id.trim())?Number(c.id):c.id);
    const zeroBased=ids.length>=owners.length&&ids.every((_,i)=>ids.includes(i));
    const aliases=roles.map(c=>/^(?:角色|人物|Role)\s*([1-9][0-9]*)$/i.exec(c.name));
    const matches=roles.map((c,pos)=>{
      const id=ids[pos];
      ids[pos]=zeroBased?id+1:Number.isInteger(id)&&id>0?id:null;
      return owners.flatMap((owner,i)=>(aliases[pos]?Number(aliases[pos][1])===i+1:c.name&&c.name===owner.name)?[i]:[]);
    });
    const unique=matches.map(m=>m.length===1?m[0]:null);
    const named=unique.flatMap((i,p)=>i!==null&&unique.indexOf(i)===unique.lastIndexOf(i)?[[p,i]]:[]);
    const compact=ids.every((id,p)=>id===p+1)&&named.every(([p,i],n)=>i>=p&&(!n||i>=named[n-1][1]))&&named.some(([p,i])=>i>p);
    for(const [pos,index] of named){
      if(compact||!aliases[pos]||ids[pos]===null){slots[pos]=index;used.add(index);}
    }
    ids.forEach((id,pos)=>{
      if(slots[pos]!==undefined)return;
      if((compact&&pos>named.at(-1)[0]&&!matches[pos].length)||id>owners.length)slots[pos]=null;
      else if(id!==null&&!used.has(id-1)){slots[pos]=id-1;used.add(id-1);}
    });
    matches.forEach((candidates,pos)=>{
      if(slots[pos]!==undefined)return;
      const free=owners.flatMap((_,i)=>used.has(i)?[]:[i]);
      const matching=aliases[pos]?[]:free.filter(i=>candidates.includes(i));
      const available=matching.length?matching:free;
      slots[pos]=available.includes(pos)?pos:available[0]??null;
      if(slots[pos]!==null)used.add(slots[pos]);
    });
  }
  return roles.map((c,p)=>({...c,source_index:slots[p],name:slots[p]===null?replyCharacterName(c.name,''):c.name}))
    .sort((a,b)=>(a.source_index??owners.length)-(b.source_index??owners.length))
    .map((c,i)=>({...c,id:i+1}));
}
function restoreOutboundResult(result,current,settings=sendFilter,coreSource=current,pure=false,enabled=true) {
  const next=clone(result);
  next.characters=mapOutboundCharacters(next.characters,coreSource.characters);
  next.characters.forEach(owner=>{if(owner.source_index!==null)owner.name=replyCharacterName(owner.name,coreSource.characters[owner.source_index].name);});
  if(!settings.enabled&&!pure){renumberCharacterNames(next.characters);return next;}
  const minorProtection=settings.minor_protection!==false;
  const restoreOwner=(owner,before,fixed,scope,local=settings)=>{
    for(const side of ['positive','negative']) {
      // A null edit is not a request to reformat filtered tags or split their weights.
      const keep=pure&&owner.unchanged?.includes(side);
      if(keep)owner[side]=enabled?before[side]:ordinaryPromptText(before,fixed,side,false);
      if(!settings.enabled)continue;
      // Remove echoed protected tags across variable/core fields before restoring their original slots.
      const sources=[before[side],fixed.core?.[side]||'',fixed[side]===before[side]?'':fixed[side],...activePromptChunks(fixed,side).map(chunk=>chunk.text)];
      const [text,core]=restoreSendTagFields([owner[side],owner.core?.[side]],sources,outboundFilterKeywords(scope+'_'+side,local),minorProtection);
      if(!keep)owner[side]=text;
      if(typeof owner.core?.[side]==='string')owner.core[side]=core;
    }
  };
  restoreOwner(next,current,coreSource,'scene');
  next.characters.forEach(owner=>{
    const index=owner.source_index;
    if(index!==null){
      restoreOwner(owner,current.characters[index],coreSource.characters[index],'character',characterFilterSettings(settings,index));
    }
  });
  renumberCharacterNames(next.characters);
  return next;
}
function restoreChatReferences(result,protection,before,enabled){
  const slots=new Map(),checks=[];
  const added=result.characters.filter(c=>c.source_index===null);
  const tags=(text,keys)=>sendTagLeaves(text).filter(leaf=>keys.has(leaf.key)).map(leaf=>renderSendTags([leaf]));
  for(const ref of protection){
    const id=ref.target_id,original=id?before.characters[id-1]:before;
    let owner=result;
    if(id){
      // Reply IDs are compacted after deletions. New targets follow the original editor slots.
      owner=original?result.characters.find(c=>c.source_index===id-1):added[id-before.characters.length-1];
      if(!owner||slots.has(id)){
        const role=ref.target_mode==='action_only'?'只换动作的引用角色':'引用角色「'+ref.name+'」';
        throw new Error(role+'未能唯一对应目标角色 '+id+'，未填入');
      }
      if(ref.target_mode==='action_only'){
        if(!original)throw new Error('只换动作必须选择已有的目标角色，未填入');
        owner.name=original.name;
        // In ordinary mode the editor folds the original core into the editable text.
        owner.core=enabled?undefined:original.core;
        slots.set(id,{owner,original,positive:[],negative:[]});
        continue;
      }
      if(!original)owner.name=replyCharacterName(owner.name,ref.name);
    }
    if(!slots.has(id))slots.set(id,{owner,original,positive:[],negative:[]});
    for(const side of ['positive','negative'])if(ref[side])slots.get(id)[side].push(ref[side]);
  }
  for(const [i,c] of before.characters.entries()){
    if(hasLockedCore(c,enabled)&&!result.characters.some(r=>r.source_index===i&&replyCharacterName(r.name,c.name)===c.name))
      throw new Error('引用改图不能移除或替换已锁定的角色 '+(i+1)+'，未填入');
  }
  for(const slot of slots.values())for(const side of ['positive','negative']){
    if(!slot[side].length)continue;
    const {owner,original}=slot,source=slot[side].join(', '),leaves=sendTagLeaves(source);
    const keys=new Set(leaves.map(leaf=>leaf.key)),expected=tags(source,keys);
    const opposite=side==='positive'?'negative':'positive';
    const locked=field=>original?[enabled&&original.core?.[field+'_locked']?original.core[field]:'',
      ...activePromptChunks(original,field).filter(c=>c.locked).map(c=>c.text)].join(', '):'';
    const fixed=locked(side);
    if(tags(locked(opposite),keys).length||
      (leaves.some(l=>/^artist\s*[:：]/i.test(l.raw))&&sendTagLeaves(fixed).some(l=>/^artist\s*[:：]/i.test(l.raw)&&!keys.has(l.key))))
      throw new Error('引用保护项与锁定核心或词块冲突，未填入');
    const raw=leaves.map(l=>l.raw);
    owner[side]=restoreSendTags(owner[side],source,raw,false);
    if(typeof owner.core?.[side]==='string')owner.core[side]=filterSendTags(owner.core[side],raw,false).text;
    checks.push({index:owner===result?-1:result.characters.indexOf(owner),side,keys,expected});
  }
  // A locked core, read-only basis or later view cleanup must not silently change a restored weight.
  return composed=>{
    for(const {index,side,keys,expected} of checks){
      const owner=index<0?composed:composed.characters[index];
      if(JSON.stringify(tags(owner[side],keys))!==JSON.stringify(expected))
        throw new Error('引用保护项与锁定、只读内容或视角清理冲突，无法保留原权重，未填入');
    }
  };
}
function bindReferenceFilterControls(){
  document.addEventListener('desk-language-change',showSendFilterPreview);
  for(const [id,key] of Object.entries(REFERENCE_FILTER_FIELDS))$(id).onchange=()=>{
    sendFilter[key]=$(id).checked;
    return persistSendFilter();
  };
  $('sendFilterDialog').addEventListener('close',()=>{
    if(!$('aiReferenceCards').hidden)renderAIReferenceCards();
  });
}
function renderSendFilter(includeAI=true) {
  if($('sendFilterDialog').open){
    $('sendFilterMinorProtection').checked=sendFilter.minor_protection!==false;
    for(const [id,key] of Object.entries(REFERENCE_FILTER_FIELDS))$(id).checked=sendFilter[key]!==false;
    for(const [id,key] of Object.entries(SEND_FILTER_FIELDS))if($(id).value!==sendFilter[key])$(id).value=sendFilter[key];
    renderSendFilterPresets();
  }
  renderCharacterSendFilter();
  renderSendFilterBadges(includeAI);
}
function flushSendFilterWrites() {
  if(releaseSendFilterWrite){
    clearTimeout(sendFilterWriteTimer);
    releaseSendFilterWrite();releaseSendFilterWrite=null;
    renderConciseAutoAudit();
  }
  return sendFilterWrite;
}
function persistSendFilter(typing=false) {
  // All global/slot fields share one record. Capture it once, at the end of the burst.
  if(!releaseSendFilterWrite){
    const settings=sendFilter;
    const snapshot=new Promise(resolve=>{releaseSendFilterWrite=()=>resolve(clone(settings));});
    const write=async()=>api.save_send_filter(await snapshot);
    // Filter preferences have their own ordering; never put the typing debounce on the draft queue.
    const pending=(sendFilterWrite||Promise.resolve()).then(write,write).finally(()=>{if(sendFilterWrite===pending)sendFilterWrite=null;});
    sendFilterWrite=pending;
    pending.catch(error=>toast('发送过滤设置保存失败：'+error.message,true));
  }
  clearTimeout(sendFilterWriteTimer);
  if(typing)sendFilterWriteTimer=setTimeout(flushSendFilterWrites,180);
  else flushSendFilterWrites();
  scheduleSendFilterPreview();
  return sendFilterWrite;
}
function scheduleSendFilterPreview() {
  scheduleCharacterSendFilterPreview();
  clearTimeout(sendFilterPreviewTimer);++sendFilterPreviewSerial;
  if($('sendFilterDialog').open&&$('sendFilterPreview').open){
    $('sendFilterPreviewContent').textContent=DeskI18n.translate('更新中…');
    sendFilterPreviewTimer=setTimeout(showSendFilterPreview,120);
  }
}
function referenceFilterStatus(settings){
  if(!settings.enabled)return DeskI18n.translate('画师串 / 引用资料卡：总过滤已关闭');
  if(settings.filter_artist_references===false)return DeskI18n.translate('画师串 / 引用资料卡：未开启跨区合并过滤');
  return DeskI18n.translate('画师串 / 引用资料卡：跨四区合并过滤 · 画风参考'+(settings.strip_style_reference_characters===false?'保留并过滤人物词':'剥离人物词'));
}
function previewContextText(context,settings=effectiveSendFilter()) {
  const sections=[referenceFilterStatus(settings),chatOutputText(context), '【提示词块 · 画面】\n正面：'+context.readonly.style.positive+'\n负面：'+context.readonly.style.negative,
    ...context.readonly.characters.map(c=>'【提示词块 · '+c.name+'】\n正面：'+c.positive+'\n负面：'+c.negative)];
  if(context.readonly.basis)sections.push('【分镜基础】\n'+chatOutputText(context.readonly.basis));
  if(context.active_manga_context?.manga_continuity)
    sections.push(DeskI18n.translate('【漫画跨格连贯】')+'\n'+JSON.stringify(context.active_manga_context.manga_continuity,null,2));
  return sections.join('\n\n');
}
async function showSendFilterPreview() {
  if(!$('sendFilterDialog').open||!$('sendFilterPreview').open)return;
  clearTimeout(sendFilterPreviewTimer);
  const serial=++sendFilterPreviewSerial;
  const current=()=>serial===sendFilterPreviewSerial&&$('sendFilterDialog').open&&$('sendFilterPreview').open;
  try{
    const enabled=advancedPromptsActive(),settings=effectiveSendFilter(sendFilter),context=chatContext(enabled);
    const target=$('sendFilterPreviewTarget').value,full={...clone(currentCoreReviewDraft()),advanced_prompts_enabled:enabled};
    const references=target==='references'?previewChatReferences(context,full,settings):null;
    if(references?.length===0){
      $('sendFilterPreviewContent').textContent=referenceFilterStatus(settings)+'\n'+DeskI18n.translate('当前没有引用资料卡。可先将任意画师串「引用给 AI」再预览。');
      return;
    }
    const result=await api.preview_send_filter(context,full,settings,references);
    if(!current())return;
    if(target==='context')$('sendFilterPreviewContent').textContent=previewContextText(result.context,settings);
    else if(target==='references')$('sendFilterPreviewContent').textContent=referenceFilterStatus(settings)+'\n\n'+result.references;
    else {delete result.draft.workflow;$('sendFilterPreviewContent').textContent=formatForAI(result.draft);}
  }catch(error){
    if(current())$('sendFilterPreviewContent').textContent=DeskI18n.translate('发送内容预览失败：'+DeskI18n.translate(error.message||String(error)));
  }
}

function toastError(error){toast(error.message,true);}
function toastFailure(error){toast(error.message||String(error),true);}
function toast(message, error = false) {
  const theaterDialog=$('galleryTheaterDialog');
  if(theaterDialog.open){
    $('theaterStatus').textContent=message;
    $('theaterStatus').classList.toggle('error',error);
  }else if(theaterDialog.contains($('toast'))){
    // The dialog is already inert while its close event is still queued.
    document.body.append($('toast'));
  }
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').title = message;
  $('toast').classList.toggle('billing-receipt',message.startsWith('本次内置 AI（'));
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, error ? 9000 : 2300);
}
window.addEventListener('unhandledrejection', event => {
  toast(event.reason.message || String(event.reason), true);
});
window.addEventListener('error', event => toast(event.message, true));

function copyText(text) {
  const focused = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text;
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  (focused.closest('dialog[open]') || document.body).append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  focused.focus();
  if (!copied) throw new Error('复制失败');
  toast('已复制');
}

function copyAllEditorPrompts() {
  const d = composePromptCores(currentCoreReviewDraft());
  copyText([
    `【画面正面】\n${d.positive || '（空）'}`,
    `【画面负面】\n${d.negative || '（空）'}`,
    ...d.characters.map((c, i) => `【人物 ${i + 1}：${c.name}】\n正面：\n${c.positive || '（空）'}\n\n负面：\n${c.negative || '（空）'}`),
  ].join('\n\n'));
}

function persist(promptsChanged=true) {
  $('undoNewDraftBtn')?.remove();
  draftDirty=true;++draftDirtyRevision;
  ++chatEditorRevision;
  if(promptsChanged){
    syncPromptBridges();
    scheduleSendFilterPreview();
    schedulePromptTokens();
  }
  clearTimeout(saveTimer);
  $('saveStatus').textContent = '保存中…';
  saveTimer = setTimeout(()=>flush().catch(reportSaveFailure), 250);
  renderV2ParameterDiff();
}
function reportSaveFailure(error){toast('画稿保存失败：'+error.message,true);}
async function saveBoundDraft(snapshot,imageId,enabled=null) {
  const result=await api.save_draft(snapshot,imageId,enabled);
  if(result.saved&&draftImageId===imageId){
    if(imageId!==null&&result.image_id===null)++ordinaryDraftRevision;
    draftImageId=result.image_id;
  }
  if(result.saved&&result.image_id!==null)savedImagePromptVersion(snapshot,imageId,result);
  return result.saved;
}
function flushDirtyDraft() {
  if(!draftDirty)return null;
  if(draftSavePending&&draftSaveRevision===draftDirtyRevision)return draftSavePending;
  return saveEditorDraft();
}
function saveEditorDraft() {
  if(draftCreation)return draftCreation;
  clearTimeout(saveTimer);
  const source=draft,imageId=draftImageId;
  // Read revision metadata at dispatch, after any preceding image save has completed.
  const write=()=>saveBoundDraft(clone(imageId===draftImageId?(workflowActive?normalDraft:draft):source),imageId);
  return workflowActive?flushWorkflow():queueDraftSave(write,'● 已保存到本地');
}
function flush() {
  const rules=flushSendFilterWrites(),saved=saveEditorDraft();
  return rules?Promise.all([rules,saved]).then(([,result])=>result):saved;
}
function queueDraftSave(write,message) {
  const revision=draftDirtyRevision;draftSaveRevision=revision;
  const pending=saveChain.then(write,write).then(result=>{
    if(revision===draftDirtyRevision&&draftSavePending===pending){
      draftDirty=!result;
      $('saveStatus').textContent=result?message:'保存失败';
    }
    return result;
  },error=>{
    if(revision===draftDirtyRevision&&draftSavePending===pending){
      draftDirty=true;$('saveStatus').textContent='保存失败';
    }
    throw error;
  }).finally(()=>{if(draftSavePending===pending)draftSavePending=null;});
  draftSavePending=pending;
  return trackDocumentWrite(pending);
}

function chatTargetContent(current,scene=null) {
  if(scene)return JSON.stringify({basis:scene.basis,positive:scene.positive,negative:scene.negative,actions:scene.actions,locked:scene.locked,model:scene.parameters.model});
  return JSON.stringify(Object.fromEntries(['positive','negative','core','prompt_chunks','characters','model'].map(key=>[key,current[key]])));
}
function captureChatTarget() {
  if(workflowActive)syncWorkflowDraft();
  const current={...clone(currentCoreReviewDraft()),advanced_prompts_enabled:advancedPromptsActive()},scene=workflowActive?clone(workflowScene()):null;
  const target={kind:scene?'workflow':draftImageId?'image':'draft',image_id:scene?null:draftImageId,
    project_id:scene?workflow.id:null,scene_id:scene?scene.id:null,draft:current,scene};
  if(target.kind==='draft')ordinaryDraftTargets.set(target,ordinaryDraftRevision);
  if(aiAutoGenerateEnabled)aiAutoGenerationCosts.set(target,quoteAIAutoGeneration(target));
  return target;
}
function localChatTarget(target) {
  if(target.kind==='workflow') {
    if(!workflow||workflow.id!==target.project_id)return null;
    const scene=workflow.scenes.find(s=>s.id===target.scene_id);
    return scene?{draft:target.draft,scene}:null;
  }
  if((target.image_id||null)!==draftImageId)return null;
  return {draft:workflowActive?normalDraft:draft,scene:null};
}
function chatTargetMatches(target,current) {
  return chatTargetContent(current.draft,current.scene)===chatTargetContent(target.draft,target.scene);
}
async function applyChatTargetPlan(target,plan,request=null) {
  if(request?.imageInformation)plan.image_information=true;
  // Only the short local commit is serialized; AI network requests stay independent.
  const commit=async()=>{
    if(target.kind==='image')return applyImagePromptVersion(target,plan);
    // A copied/blank new document may have identical text but is not the submitted document.
    if(target.kind==='draft'&&ordinaryDraftTargets.has(target)&&ordinaryDraftTargets.get(target)!==ordinaryDraftRevision)return false;
    const local=localChatTarget(target);
    if(!local)return api.ai_apply_target(target,plan);
    if(!chatTargetMatches(target,local))return false;
    // Never replace visible text before the checkpoint and write have succeeded.
    const current=()=>{
      if(target.kind==='workflow'&&workflowActive&&draftDirty&&workflow.id===target.project_id&&workflow.active===target.scene_id)
        syncWorkflowDraft();
      const live=localChatTarget(target);
      return live&&live.draft===local.draft&&live.scene===local.scene&&chatTargetMatches(target,live);
    };
    await api.checkpoint(clone(local.draft),'AI 填入对应任务前');
    if(!current())return false;
    if(target.kind==='workflow') {
      const snapshot=clone(workflow),scene=snapshot.scenes.find(s=>s.id===target.scene_id);
      const fields=['basis','positive','negative','actions'];
      for(const key of fields)scene[key]=clone(plan.scene[key]);
      await api.save_workflow(snapshot,target.draft.advanced_prompts_enabled);
      if(!current())return false;
      for(const key of fields)local.scene[key]=scene[key];
      if(workflowActive&&workflow.active===target.scene_id)
        void renderWorkflow(false).catch(error=>toast('分镜预览更新失败：'+error.message,true));
    } else {
      const next=clone(local.draft);
      const fields=['positive','negative','core','prompt_chunks','characters'].filter(key=>Object.hasOwn(plan.draft,key));
      for(const key of fields)next[key]=clone(plan.draft[key]);
      if(!await saveBoundDraft(next,target.image_id,target.draft.advanced_prompts_enabled)||!current())return false;
      // Keep parameter edits made while the bridge was saving.
      for(const key of fields)local.draft[key]=next[key];
      if(!workflowActive){sourceIds={};renderDraft();renderPresets();}
    }
    return true;
  };
  const applied=await queueDocumentWrite(commit);
  rememberAIAppliedTarget(target,plan,applied,request);
  return applied;
}
function trackDocumentWrite(pending) {
  // Callers receive the real result/error. Only the ordering barrier always settles successfully.
  saveChain=Promise.allSettled([pending]);
  return pending;
}
function queueDocumentWrite(write) {
  return trackDocumentWrite(saveChain.then(write,write));
}
async function applyChatTargetResult(result,target,filterSettings,protectionSource=null,request=null) {
  const plan=planChatReplacement(result,target.draft,target.scene,filterSettings,protectionSource,
    target.draft.advanced_prompts_enabled,request?.instructionText||'',request?.chat_mode||request?.operation);
  if(request)request.viewCleanup=plan.viewCleanup||null;
  const applied=await applyChatTargetPlan(target,plan,request);
  if(applied&&localChatTarget(target)&&(!request||aiSelectedRequestId===request.id))appendChatViewWarning(plan.draft,plan.viewCleanup);
  return applied;
}
async function applyAIPasteTarget(result,target,request=null) {
  return applyChatTargetPlan(target,planAIPaste(result,target.draft,target.scene,target.draft.advanced_prompts_enabled),request);
}

function draftEditBinding() {
  const source=draft,workspace=editorAIWorkspace(),selection=gallerySelectionRevision,imageId=selected?.id;
  const revision=draftDirtyRevision,editor=chatEditorRevision,advanced=advancedPromptsActive();
  return ()=>draft===source&&editorAIWorkspace()===workspace&&gallerySelectionRevision===selection&&selected?.id===imageId&&
    draftDirtyRevision===revision&&chatEditorRevision===editor&&advancedPromptsActive()===advanced;
}
function galleryImportBinding() {
  const current=draftEditBinding(),browse=galleryBrowseSerial,wasSwitching=switchingImage;
  const input=chatInputRevision,workspace=aiWorkspaceRevision;
  return ()=>!wasSwitching&&!switchingImage&&browse===galleryBrowseSerial&&current()&&
    input===chatInputRevision&&workspace===aiWorkspaceRevision;
}
async function checkpoint(label) {
  const saved=flush(),source=draft;
  await saved;
  await api.checkpoint(clone(source), label);
}

// These are view coordinates only. Reopening a photo still loads the original branch.
const characterViews=new Map();
const characterInputs=['characterName','characterPositive','characterNegative','characterCorePositive','characterCoreNegative'];
let displayedSlot=null;
function rememberCharacterFields(){
  if(!displayedSlot)return;
  displayedSlot.fields=characterInputs.map(id=>{
    const area=$(id);
    return [area.selectionStart,area.selectionEnd,area.selectionDirection,area.scrollTop,area.scrollLeft];
  });
}
function restoreCharacterFocus(){
  if(displayedSlot?.focus&&document.activeElement!==$('chatInput')&&!document.querySelector('dialog[open]'))$(displayedSlot.focus).focus({preventScroll:true});
}
function restoreCharacterFields(){
  const fields=displayedSlot.fields;
  if(!fields)return;
  restoreCharacterFocus();
  characterInputs.forEach((id,i)=>{
    const area=$(id),[start,end,direction,top,left]=fields[i];
    area.setSelectionRange(start,end,direction);
    if(area.value){
      area.scrollTop=top;area.scrollLeft=left;
    }
  });
}
function updateCharacterTab(index){
  const button=$('characterTabs').children[index],label=draft.characters[index].name||'角色 '+(index+1);
  if(button.textContent!==label)button.textContent=label;
  button.classList.toggle('active',index===activeCharacter);
}
function renderCharacterName(){
  updateCharacterTab(activeCharacter);
  renderCharacterCoords();
  renderCharacterSendFilterSummary();
  renderGenerationDestination();
}
function beginCharacterNameEdit(index){
  if($('characterTabs').querySelector('input'))return;
  if(index!==activeCharacter){activeCharacter=index;renderCharacters();}
  const boundDraft=draft,owner=draft.characters[index],original=owner.name;
  const button=$('characterTabs').querySelector('[data-char="'+index+'"]');
  const input=document.createElement('input');input.className='character-tab-name';input.value=original;
  input.setAttribute('aria-label','角色名称');input.autocomplete='off';
  button.replaceWith(input);let finished=false;
  input.oninput=()=>{owner.name=input.value;if(draft===boundDraft){$('characterName').value=input.value;renderCharacterSendFilterSummary();renderGenerationDestination();}};
  const finish=cancel=>{
    if(finished)return;finished=true;
    owner.name=cancel?original:input.value.trim()||original;
    if(draft===boundDraft&&draft.characters[index]===owner){
      input.replaceWith(button);$('characterName').value=owner.name;renderCharacterName();
      persist(false);void flush().catch(toastFailure);
    }
  };
  input.onkeydown=event=>{
    if(event.isComposing)return;
    if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(event.key==='Escape');}
  };
  input.onblur=()=>finish(false);input.focus();input.select();
}
function bindCharacterTabEditing(){
  for(const id of characterInputs)$(id).onfocus=()=>{if(displayedSlot&&!workflowActive)displayedSlot.focus=id;};
  $('characterTabs').onclick=event=>{
    const button=event.target.closest('[data-char]');if(!button)return;
    const index=Number(button.dataset.char);
    if(index===activeCharacter)beginCharacterNameEdit(index);
    else{activeCharacter=index;renderCharacters();}
  };
  $('characterTabs').ondblclick=event=>{
    const button=event.target.closest('[data-char]');if(button)beginCharacterNameEdit(Number(button.dataset.char));
  };
}

function renderDraftContext(){
  if(!draft)return;
  const linked=draftImageId&&selected?.id===draftImageId;
  const context=workflowActive?'分镜场景':linked?`联动本图 · ${selected.title}`:'独立新画稿';
  for(const tag of [$('draftContextTag'),$('concisePromptContext')]){
    if(tag&&tag.textContent!==context)tag.textContent=tag.title=context;
  }
  renderGenerationDestination();
}
function renderGenerationDestination(){
  const role=draft.characters.find(character=>character.name.trim()&&!/^角色\s*\d+$/.test(character.name.trim()));
  const destination=archiveFolder!==null?archiveFolder:role?.name.trim();
  $('generateDestHint').textContent='将存入：'+(destination||'未分类');
  $('generateDestHint').title=$('generateDestHint').textContent;
}
function syncRemoveCharacter() {
  const c=draft.characters[activeCharacter];
  $('removeCharacter').disabled=!c||hasLockedCore(c);
  $('removeCharacter').title=c&&hasLockedChunks(c)?'先解锁角色提示词块':c&&hasLockedCore(c)?'先解锁角色核心':'';
}
async function removeActiveCharacter() {
  const source=draft,workspace=editorAIWorkspace(),selection=gallerySelectionRevision,owner=draft.characters[activeCharacter];
  if(workflowActive||!owner)return;
  const coreId=owner.core_id;
  function locked(c){
    if(!hasLockedCore(c))return false;
    toast(hasLockedChunks(c)?'先解锁角色提示词块再移出画面':'先解锁角色核心再移出画面');
    return true;
  }
  if(locked(owner))return;
  await checkpoint('移出角色前');
  if(source!==draft||workspace!==editorAIWorkspace()||selection!==gallerySelectionRevision)return;
  const index=draft.characters.findIndex(c=>c.core_id===coreId);
  if(index<0||locked(draft.characters[index]))return;
  draft.characters.splice(index,1);
  renumberCharacterNames(draft.characters);
  if(activeCharacter>=index)activeCharacter=Math.max(0,activeCharacter-1);
  renderCharacters();persist();
}
function renderCharacters() {
  ensurePromptCores(draft);
  if(!characterViews.has(draftImageId))characterViews.set(draftImageId,{slots:[]});
  const view=characterViews.get(draftImageId);
  view.index=activeCharacter;
  const next=view.slots[activeCharacter]??={};
  const changed=next!==displayedSlot;
  if(changed&&!switchingImage)rememberCharacterFields();
  displayedSlot=next;
  const tabs=$('characterTabs');
  if(!draft.characters.length)tabs.innerHTML='<span class="empty-tab">从左侧选角色，或直接填写</span>';
  else{
    if(tabs.children.length!==draft.characters.length||tabs.querySelector('.empty-tab,input')){
      tabs.replaceChildren(...draft.characters.map((_,i)=>{
        const button=document.createElement('button');button.dataset.char=i;return button;
      }));
    }
    draft.characters.forEach((_,i)=>updateCharacterTab(i));
  }
  const c = draft.characters[activeCharacter];
  $('characterName').value = c ? c.name : '';
  $('characterPositive').value = c ? ordinaryPromptText(c,c,'positive') : '';
  $('characterNegative').value = c ? ordinaryPromptText(c,c,'negative') : '';
  renderCharacterCoords();
  renderCoreFields();
  schedulePromptTokens();
  renderPresetUndo();
  renderCharacterSendFilter();
  renderDraftContext();
  if(changed)restoreCharacterFields();
}
function canonicalImageModel(model) {
  const key = model.trim().toLowerCase();
  return Object.hasOwn(imageModelAliases,key) ? imageModelAliases[key] : model;
}
function renderDraft() {
  $('undoNewDraftBtn')?.remove();
  renderConciseAutoAudit();
  renderSendFilterBadges(false);
  syncImagePromptVersionUI();
  draft.model = canonicalImageModel(draft.model);
  ++chatEditorRevision;
  scheduleSendFilterPreview();
  if(!workflowActive)for (const side of ['positive','negative']) $(side).value=ordinaryPromptText(draft,draft,side);
  for (const id of ['steps','scale','seed','count']) $(id).value = draft[id];
  $('draftTitle').value = draft.title;
  if (![...$('model').options].some(o => o.value === draft.model)) {
    $('model').add(new Option(draft.model, draft.model));
  }
  $('model').value = draft.model;
  renderSize();
  renderSampling();
  renderPreciseReferences();
  if(workflowActive){
    renderWorkflowPromptFields();renderDraftContext();
  }else{
    activeCharacter = Math.min(activeCharacter, Math.max(0, draft.characters.length - 1));
    renderCharacters();
  }
  scheduleCost();
  refreshV2WorkspaceTabs();
  syncV2AIComposer();
  rememberV2ParameterBaseline();
}
function renderSampling() {
  for (const id of ['sampler','noise_schedule']) {
    const select = $(id);
    if (![...select.options].some(option => option.value === draft[id])) {
      select.add(new Option(draft[id], draft[id]));
    }
    select.value = draft[id];
  }
}
function alignGenerationSize(params) {
  for(const key of ['width','height'])if(key in params)
    params[key]=Math.max(64,Math.min(2048,Math.round(params[key]/64)*64));
}
async function loadImageParameters(item,scope) {
  const values=item.image_info.parameters;
  const supported=['model','width','height','steps','scale','seed','sampler','noise_schedule','cfg_rescale'];
  const changes=Object.fromEntries(supported.filter(key=>Object.hasOwn(values,key)).map(key=>[key,values[key]]));
  if('model' in changes){
    const model=canonicalImageModel(changes.model);
    if(!Object.values(imageModelAliases).includes(model))throw Error('原图模型不受支持，未载入参数');
    if(draft.characters.length>(model.startsWith('nai-diffusion-5-')?22:6))throw Error('角色数量超过原图模型上限，未载入参数');
    changes.model=model;
  }
  alignGenerationSize(changes);
  const sizeNote=changes.width!==values.width||changes.height!==values.height
    ? `原图尺寸 ${values.width}×${values.height} 已对齐为 ${changes.width}×${changes.height}，` : '';
  for(const [key,min,max] of [['steps',1,50],['scale',0,10],['seed',0,4294967295],['cfg_rescale',0,1]])
    if(key in changes&&(changes[key]<min||changes[key]>max))throw Error('原图 '+key+' 超出范围，未载入参数');
  // Flushing a workflow synchronously recomposes its draft. Bind the resulting
  // object, then reject edits or navigation made while the checkpoint is pending.
  const saving=checkpoint('载入原图参数前'),current=draftEditBinding();
  await saving;
  if(!current()||switchingImage||quicktagAIScope()!==scope.key||!aiAttachments.includes(item))
    throw Error('画稿或资料已变化，未载入原图参数');
  Object.assign(draft,changes);
  renderDraft();persist();
  if(!await flush())throw Error('原图参数已载入，但画稿未保存');
  toast(`已载入原图参数，${sizeNote}提示词和张数未改动`);
}
function renderStageSpec() {
  $('stageSpec').textContent = selected?.missing ? '原图缺失 · 提示词与参数仍可载入'
    : `${draft.width} × ${draft.height} · ${$('model').selectedOptions[0].textContent}`;
}
function renderSize() {
  renderStageSpec();
  syncCharacterCoordsStage();
  syncImageEdit();
  const size = `${draft.width},${draft.height}`;
  const options = [...$('size').options];
  options.find(o => o.value === 'custom').textContent = `自定 · ${draft.width} × ${draft.height}…`;
  $('size').value = options.some(o => o.value === size) ? size : 'custom';
  $('size').title = $('size').selectedOptions[0].textContent;
}
function swapSize() {
  [draft.width,draft.height] = [draft.height,draft.width];
  renderSize(); persist(); scheduleCost();
}
async function applyAdvanced() {
  const current=draftEditBinding(),serial=advancedCostSerial;
  const fields=['width','height','cfg_rescale'];
  const values=Object.fromEntries(fields.map(id=>[id,Number($(id).value)]));
  await api.quote_cost({...costDraft(draft,editorAIWorkspace()),...values},false);
  if(!$('advancedDialog').open||serial!==advancedCostSerial)return;
  if(!current()||fields.some(id=>Number($(id).value)!==values[id])){
    toast('画稿或参数已变化，未应用旧设置，请重新确认',true);return;
  }
  Object.assign(draft,values);
  $('advancedDialog').close();renderSize();persist();scheduleCost();
}
function character() {
  if (!draft.characters.length) {
    draft.characters.push(newPromptCharacter('角色 1'));
    activeCharacter = 0;
  }
  return draft.characters[activeCharacter];
}

// Library entries are replaced, not mutated, on save. Index payloads only on demand.
const presetSearchIndex=new WeakMap();
function presetMatches(preset,query){
  if(!query)return true;
  if(!presetSearchIndex.has(preset))
    presetSearchIndex.set(preset,(preset.name+JSON.stringify(preset.payload)).toLowerCase());
  return presetSearchIndex.get(preset).includes(query);
}
let presetView;
function renderPresets() {
  const query = $('presetSearch').value.trim().toLowerCase();
  if(presetView?.items===presets&&presetView.kind===kind&&presetView.query===query)return renderPresetUndo();
  presetView={items:presets,kind,query};
  const visible = presets.filter(p => p.kind === kind && presetMatches(p,query));
  $('presetCount').textContent = visible.length;
  $('presetList').innerHTML = visible.length ? visible.map(p => {
    const summary = p.payload.positive || (p.kind === 'full' ? `${p.payload.characters.length} 个角色` : '—');
    return `<button class="preset-card" data-preset="${p.id}"><span class="preset-avatar">${escapeHTML(p.name[0])}</span><div><strong>${escapeHTML(p.name)}</strong><p>${escapeHTML(summary.slice(0,80))}</p></div></button>`;
  }).join('') : `<div class="empty-small">${query ? '没有匹配的预设' : '还没有预设<br>写好后点「保存」'}</div>`;
  document.querySelectorAll('#presetTabs button').forEach(b => b.classList.toggle('active', b.dataset.kind === kind));
  renderPresetUndo();
}

function openSave(type) {
  saveKind = type;
  if (type === 'character') {
    if (!draft.characters.length || !(character().positive.trim() || character().negative.trim() || hasPromptCore(character()))) {
      toast('先填写角色提示词'); return;
    }
  }
  const labels = {character:'保存角色',base:'保存正负面',full:'保存整套'};
  $('saveDialogTitle').textContent = labels[type];
  const existing = presetById(sourceIds[type]);
  $('presetName').value = type === 'character' ? character().name : (existing ? existing.name : draft.title);
  $('overwritePreset').hidden = !existing;
  $('saveDialog').showModal();
  $('presetName').focus(); $('presetName').select();
}
async function savePreset(overwrite) {
  const name = $('presetName').value.trim();
  if (!name) { $('presetName').focus(); return; }
  let payload;
  if (saveKind === 'character') { character().name = name; payload = clone(character()); }
  else if (saveKind === 'base') payload = {positive:draft.positive,negative:draft.negative,core:clone(draft.core),prompt_chunks:clone(draft.prompt_chunks)};
  else payload = presetPromptPayload(draft);
  presets = await api.save_preset(saveKind, name, payload, overwrite ? sourceIds[saveKind] : null);
  sourceIds[saveKind] = presets[0].id;
  kind = saveKind;
  $('saveDialog').close();
  renderPresets(); renderCharacters(); persist(); toast('已保存');
}

function continuousOrderBadge(im) {
  const cg = im?.continuous, root = im?.continuous_root;
  if (cg) {
    const kind = cg.mode === 'novel' ? '小说' : '连续';
    const tail = cg.frame === 1 ? ' · 首图' : (root ? ' · 起点' : '');
    const cls = (cg.frame === 1 || root) ? ' is-first' : '';
    const desc = `${cg.mode === 'novel' ? '小说生图' : '连续出图'} · 第 ${cg.frame}/${cg.total} 张${cg.instruction ? ' · ' + cg.instruction : ''}`;
    return `<i class="thumb-seq${cls}" title="${escapeHTML(desc)}">${kind} ${cg.frame}/${cg.total}${tail}</i>`;
  }
  if (root) {
    const kind = root.mode === 'novel' ? '小说' : '连续';
    return `<i class="thumb-seq is-root" title="${escapeHTML(`${kind}生图首图 · 本轮已保存 ${root.completed_count}/${root.count} 张`)}">首图 · ${root.count}张</i>`;
  }
  return '';
}

// The JPEG remains in src. Only visible pictures get a higher-resolution srcset.
const galleryDetail=(()=>{
  const visible=new Map(),ids=new WeakMap();
  let timer,reading=false;
  function schedule(){
    clearTimeout(timer);timer=setTimeout(read,120);
  }
  const resize=new ResizeObserver(entries=>{
    for(const {target,borderBoxSize:[box]} of entries){
      const item=visible.get(target);
      if(item)item.extent=Math.max(box.inlineSize,box.blockSize);
    }
    schedule();
  });
  function release(node){
    resize.unobserve(node);visible.delete(node);node.removeAttribute('srcset');
  }
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting,boundingClientRect:box} of entries){
      if(!isIntersecting||!target.isConnected||!ids.has(target)){release(target);continue;}
      visible.set(target,{id:ids.get(target),edge:0,extent:Math.max(box.width,box.height)});
      resize.observe(target);
    }
    schedule();
  });
  window.addEventListener('resize',schedule);
  function desired(extent){
    const pixels=extent*devicePixelRatio;
    if(pixels<112)return 0;
    return [384,512,768,1024].find(size=>size>=pixels*1.25)??1280;
  }
  async function read(){
    if(reading)return;
    reading=true;
    try{
      while(true){
        const batch=[];
        let edge=0;
        for(const [node,item] of visible){
          const size=desired(item.extent);
          if(item.edge>=size||edge&&size!==edge)continue;
          edge=size;batch.push([node,item]);item.edge=edge;
          if(batch.length===4)break;
        }
        if(!batch.length)break;
        const urls=await api.gallery_previews(batch.map(([,item])=>item.id),edge);
        for(const [node,item] of batch){
          const url=urls[item.id];
          if(url&&visible.get(node)===item&&node.isConnected)node.srcset=url+' 1x';
        }
      }
    }catch(error){toast('高清预览读取失败：'+error.message,true);}
    finally{reading=false;}
  }
  return {
    watch(node,id){ids.set(node,id);observer.observe(node);},
    remove(node){ids.delete(node);observer.unobserve(node);release(node);}
  };
})();

// Only mounted, near-viewport cards own thumbnail data. Keep a single bridge
// request in flight; scrolling out while queued cancels the read.
const galleryThumbQueue=new Set();
let galleryThumbObserver, galleryThumbLoading=false;
function onGalleryVisibility(entries){
  for(const {target,isIntersecting} of entries){
    const card=galleryCards.get(target.dataset.image);
    if(card?.button!==target||card.loaded||card.loading)continue;
    if(isIntersecting)galleryThumbQueue.add(card);
    else galleryThumbQueue.delete(card);
  }
  void readGalleryThumbnails();
}
async function readGalleryThumbnails(){
  if(galleryThumbLoading)return;
  galleryThumbLoading=true;
  try{
    while(galleryThumbQueue.size){
      const batch=[];
      for(const card of galleryThumbQueue){
        galleryThumbQueue.delete(card);
        galleryThumbObserver.unobserve(card.button);
        card.loading=true;
        if(batch.push(card)===24)break;
      }
      let thumbs;
      try{thumbs=await api.image_lineage_thumbnails(batch.map(card=>card.image.id));}
      catch(error){toast('缩略图读取失败：'+error.message,true);continue;}
      finally{for(const card of batch)card.loading=false;}
      for(const card of batch){
        const {image,picture}=card;
        if(galleryCards.get(image.id)!==card)continue;
        card.loaded=true;
        const src=thumbs[image.id];
        if(src){image.thumb=src;picture.src=src;}
      }
      refreshContinuousResultsUI();
    }
  }finally{galleryThumbLoading=false;}
}
const thumbDeleteHTML='<button type="button" class="thumb-delete" title="永久删除图片 · Delete">×</button>';
function createGalleryCard(id){
  const item=document.createElement('div');
  item.className='thumb-item';
  // Dynamic text and IDs are assigned through DOM properties, never interpolated.
  item.innerHTML='<button class="thumbnail" draggable="true"><img draggable="false"><small class="thumb-caption"></small></button>'+
    '<button type="button" class="thumb-folder-jump" hidden></button>'+thumbDeleteHTML;
  const [button,jump,trash]=item.children,check=document.createElement('i');
  button.dataset.image=jump.dataset.jumpFolderImage=trash.dataset.deleteImage=id;
  check.className='thumb-check';check.setAttribute('aria-hidden','true');
  const card={item,button,jump,trash,check,picture:button.firstElementChild,caption:button.lastElementChild};
  galleryCards.set(id,card);
  card.picture.decoding='async';galleryDetail.watch(card.picture,id);
  return card;
}
function dropGalleryCard(id){
  const card=galleryCards.get(id);
  if(!card)return;
  galleryThumbQueue.delete(card);
  galleryThumbObserver?.unobserve(card.button);
  galleryDetail.remove(card.picture);
  galleryCards.delete(id);
  card.item.remove();
}
function patchGalleryCheck(card){
  const {item,button,check,image}=card;
  const checked=batchSelecting&&batchSelection.has(image.id);
  syncGalleryFolderJump(card);
  if(batchSelecting!==card.batch){
    card.batch=batchSelecting;
    if(batchSelecting)button.append(check);
    else{check.remove();button.removeAttribute('aria-pressed');}
    card.checked=null;
  }
  if(card.checked!==checked){
    card.checked=checked;
    item.classList.toggle('checked',checked);
    if(batchSelecting){
      button.setAttribute('aria-pressed',String(checked));
      check.textContent=checked?'✓':'';
    }
  }
  const hint=batchSelecting?(checked?' · 拖动所选图片到文件夹':' · 拖动 1 张图片到文件夹'):' · 拖动排序或移入文件夹';
  const title=image.title+(card.task?' · 任务进行中':'')+hint+'，拖到 AI 助手引用';
  if(button.title!==title)button.title=title;
}
function patchGalleryCard(image,task=galleryTaskImageIds().has(image.id)){
  const card=galleryCards.get(image.id);
  if(!card)return;
  const {item,button,picture,caption,jump,trash}=card;
  if(card.loaded&&card.image.thumb)image.thumb=card.image.thumb;
  card.image=image;card.task=task;
  const folderTitle='切入所属文件夹：'+(image.folder||'未分类');
  if(jump.dataset.folderLocation!==image.folder){
    jump.dataset.folderLocation=image.folder;
    jump.title=folderTitle;
    jump.textContent='📁 '+folderLabel(image.folder,true).replace(/^　└ /,'');
  }
  if(caption.textContent!==image.title){
    caption.textContent=picture.alt=image.title;
    const label='永久删除 '+image.title;
    if(armedDelete?.button===trash)armedDelete.label=label;
    else trash.setAttribute('aria-label',label);
  }
  if(!card.loaded&&!card.loading){
    if(image.thumb){picture.src=image.thumb;card.loaded=true;}
    else{
      galleryThumbObserver??=new IntersectionObserver(onGalleryVisibility,{root:$('gallery'),rootMargin:'100px 0px'});
      galleryThumbObserver.observe(button);
    }
  }
  const badges=characterSortBadge(image)+continuousOrderBadge(image);
  if(card.badges!==badges){
    card.badges=badges;
    item.classList.toggle('is-continuous',!!image.continuous);
    item.classList.toggle('is-continuous-root',!!image.continuous_root);
    for(const badge of button.querySelectorAll('.thumb-character-status,.thumb-seq'))badge.remove();
    if(badges)caption.insertAdjacentHTML('afterend',badges);
  }
  if(!!image.favorite!==!!card.star){
    jump.classList.toggle('has-star',!!image.favorite);
    if(image.favorite){card.star=document.createElement('span');card.star.textContent='★';button.append(card.star);}
    else{card.star.remove();card.star=null;}
  }
  patchGalleryCheck(card);
}
function syncGalleryEmpty(){
  const gallery=$('gallery'),empty=gallery.querySelector('.empty-small');
  if(images.length){empty?.remove();return;}
  const note=empty||document.createElement('div');
  note.className='empty-small';
  note.textContent=$('imageSearch').value.trim()||favoriteOnly||galleryFolder!==null||galleryLineage||galleryCharacter!==null?'没有符合筛选条件的图片':'图片会保存在这里';
  if(!empty)gallery.append(note);
}
function renderGallery(added=null){
  if(deletingImage)return;
  const gallery=$('gallery'),tasks=galleryTaskImageIds();
  syncGalleryEmpty();
  // Only task promotions can place a new card ahead of the mounted prefix.
  if(added&&!added.some(image=>tasks.has(image.id))){
    const page=document.createDocumentFragment();
    for(const image of added){
      page.append(createGalleryCard(image.id).item);
      patchGalleryCard(image,false);
    }
    gallery.insertBefore(page,$('galleryLocatedPreview')||$('galleryMoreBar'));
  }else{
    const visible=new Set(images.map(image=>image.id));
    for(const id of galleryCards.keys())if(!visible.has(id))dropGalleryCard(id);
    for(const id of batchSelection)if(!visible.has(id))batchSelection.delete(id);
    let cursor=gallery.firstElementChild;
    for(const image of galleryDisplayImages(tasks)){
      const {item}=galleryCards.get(image.id)||createGalleryCard(image.id);
      if(cursor!==item){
        if(item.parentNode&&gallery.moveBefore)gallery.moveBefore(item,cursor);
        else gallery.insertBefore(item,cursor);
      }
      cursor=item.nextElementSibling;
      patchGalleryCard(image,tasks.has(image.id));
    }
  }
  syncGalleryControls(false,tasks);syncGalleryActiveSelection();
  if(previewMode==='gallery'&&$('imagePreviewDialog').open)syncPreviewNavigation(previewRequest?.id??selected?.id);
  syncArmedGalleryDelete();
  refreshContinuousResultsUI();
}
function syncGalleryMoreBar(){
  const gallery=$('gallery');
  let bar=$('galleryMoreBar');
  if(!bar){
    bar=document.createElement('div');bar.id='galleryMoreBar';
    bar.innerHTML='<span id="galleryMoreStatus" role="status"></span>'+
      '<button type="button" class="quiet" id="galleryLoadMoreBtn"></button>'+
      '<button type="button" class="quiet" id="galleryLoadAllBtn">加载全部</button>';
    gallery.append(bar);
    $('galleryLoadMoreBtn').onclick=()=>loadMoreGallery();
    $('galleryLoadAllBtn').onclick=()=>loadMoreGallery(true);
  }else if(gallery.lastElementChild!==bar)gallery.append(bar);
  const more=$('galleryLoadMoreBtn'),all=$('galleryLoadAllBtn'),status=$('galleryMoreStatus');
  bar.hidden=!galleryHasMore&&images.length<=GALLERY_PAGE_SIZE;
  more.hidden=all.hidden=!galleryHasMore;
  bar.classList.toggle('error',!!galleryLoadMoreError);
  if(!galleryHasMore){
    status.textContent=bar.hidden?'':`已显示全部 ${images.length} 张`;
    return;
  }
  const left=galleryTotal-images.length;
  const progress=left>0?`${images.length} / 共 ${galleryTotal}`:images.length;
  status.textContent=galleryLoadingMore?'正在加载更多图片…':galleryLoadMoreError||`已加载 ${progress} 张 · 向下滚动自动加载`;
  more.disabled=all.disabled=galleryLoadingMore;
  more.textContent=galleryLoadMoreError?'重试':left>0&&left<GALLERY_PAGE_SIZE?`加载剩余 ${left} 张`:`加载更多 (+${GALLERY_PAGE_SIZE})`;
  all.title=left>0?`一次加载当前筛选下全部 ${galleryTotal} 张图片`:'一次加载当前筛选下全部图片';
}
function syncGalleryChecks(changed=galleryCards.keys()){
  for(const id of changed)patchGalleryCheck(galleryCards.get(id));
  syncGalleryControls(true);
}
function syncGalleryControls(checksOnly=false,taskImages=checksOnly?null:galleryTaskImageIds()) {
  const knownMore=galleryHasMore&&galleryTotal>images.length;
  if(!checksOnly){
    const count=$('imageCount'),loaded=images.length;
    count.textContent=!galleryHasMore?String(loaded):knownMore?`${loaded} / ${galleryTotal}`:`${loaded}+`;
    count.title=!galleryHasMore?`当前筛选共 ${loaded} 张（已全部加载）`:
      `已加载 ${loaded} 张`+(knownMore?`，当前筛选共 ${galleryTotal} 张`:'')+'；向下滚动自动加载更多';
    syncGalleryMoreBar();
  }
  $('gallery').classList.toggle('batch-selecting', batchSelecting);
  $('batchBar').hidden = !batchSelecting;
  $('batchSelectBtn').textContent = batchSelecting ? '取消多选' : '多选';
  $('batchSelectBtn').setAttribute('aria-pressed', String(batchSelecting));
  $('batchCount').textContent = `已选 ${batchSelection.size} / ${images.length}`+(knownMore?`（共 ${galleryTotal} 张）`:'');
  const busy=deletingImage||movingImages;
  $('batchSelectBtn').disabled=$('cancelImageSelection').disabled=busy;
  $('batchCompareBtn').disabled=busy||batchSelection.size!==2;
  $('batchMangaBtn').disabled=$('selectAllImages').disabled=busy||!images.length;
  $('moveBatchBtn').disabled=$('deleteBatchBtn').disabled=$('clearImageSelection').disabled=busy||!batchSelection.size;
  syncBatchDeleteLabel($('deleteBatchBtn'),batchSelection);
  syncImageNamingUI();
  if(checksOnly){
    $('manageImageLineage').disabled=lineageSaving||(!batchSelection.size&&!galleryCards.has(selected?.id));
    return;
  }
  const taskIds=images.filter(image=>taskImages.has(image.id)).map(image=>image.id),previousTaskIds=new Set(JSON.parse(galleryTaskOrderSignature));
  galleryTaskOrderSignature=JSON.stringify(taskIds);
  if(taskIds.some(id=>!previousTaskIds.has(id)))showGalleryPromotion();
  refreshV2WorkspaceTabs();
  renderImageLineageControls();renderGalleryNavigation();
}
function galleryView() {return {query:$('imageSearch').value.trim(),favorite:favoriteOnly,folder:galleryFolder,lineage:galleryLineage,character:galleryCharacter,hideManga:galleryFolder===null&&hideManga};}
function galleryDropOrder(ids,source,target,after) {
  if(source===target)return ids.slice();
  const next=ids.filter(id=>id!==source),index=next.indexOf(target);
  next.splice(index+(after?1:0),0,source);
  return next;
}
function clearGalleryDropMark() {
  galleryDropMark?.classList.remove('drop-before','drop-after');
  galleryDropMark=null;
}
function clearGalleryDrag() {
  const drag=galleryDrag;
  galleryDrag=null;galleryScrollStep=0;
  cancelAnimationFrame(galleryScrollFrame);galleryScrollFrame=0;
  clearGalleryDropMark();
  document.querySelectorAll('.folder-drop-hover').forEach(node=>node.classList.remove('folder-drop-hover'));
  if(!drag)return;
  for(const id of drag.moveIds)galleryCards.get(id)?.item.classList.remove('dragging');
  renderGalleryNavigation();resumeGalleryRefresh();
}
function scrollGalleryDrag() {
  galleryScrollFrame=0;
  if(!galleryDrag||!galleryScrollStep)return;
  $('gallery').scrollTop+=galleryScrollStep;
  galleryScrollFrame=requestAnimationFrame(scrollGalleryDrag);
}
async function saveGalleryOrder(ids,view) {
  if(galleryOrderBusy)return;
  galleryOrderBusy=true;const serial=++galleryRefreshSerial,key=JSON.stringify(view),revision=favoriteRevision;
  try {
    const ordered=await api.reorder_images(ids,view.query,view.favorite,view.folder,view.lineage,view.character,view.hideManga);
    if(serial===galleryRefreshSerial&&key===JSON.stringify(galleryView())) {
      mergeGalleryRows(ordered,revision);galleryLoadedView=key;renderGallery();toast('顺序已保存');
    } else await refreshImages('view');
  } catch(error) {
    toast(error.message||String(error),true);
  } finally {galleryOrderBusy=false;refreshGalleryTaskOrder();resumeGalleryRefresh();}
}
function galleryDragData(ids) {
  return ids.length===1?ids[0]:JSON.stringify(ids);
}
function attachExternalImageDrag(dataTransfer,imageId,title){
  dataTransfer.effectAllowed='copyMove';
  if(!dragExportBase||!imageId)return;
  let stem=Array.from((title||imageId).replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_').trim()
    .replace(/\.png$/i,'').replace(/^[. ]+|[. ]+$/g,'')).slice(0,120).join('');
  if(!stem)stem=imageId;
  if(/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem))stem='_'+stem;
  const safeName=stem+'.png';
  dataTransfer.setData('DownloadURL','image/png:'+safeName+':'+dragExportBase+'/'+encodeURIComponent(imageId)+'/'+encodeURIComponent(safeName));
}
async function copyImageFile(imageId){
  try{
    await api.copy_image_file(imageId);
    toast('已复制图片文件，可直接 Ctrl+V 粘贴到聊天或文件夹');
  }catch(error){toast('复制图片文件失败：'+DeskI18n.translate(error.message),true);}
}
function showGalleryDrag(drag) {
  galleryDrag=drag;
  for(const id of drag.moveIds)galleryCards.get(id)?.item.classList.add('dragging');
  renderGalleryNavigation();
}
function bindGalleryDrag() {
  const gallery=$('gallery');
  if(gallery.ondragstart)return;
  gallery.ondragstart=e=>{
    const button=e.target.closest('[data-image]'),view=galleryView();
    if(!button||galleryOrderBusy||movingImages||folderOperationBusy||deletingImage||switchingImage||JSON.stringify(view)!==galleryLoadedView){e.preventDefault();return;}
    const id=button.dataset.image,moveIds=batchSelection.has(id)?[...batchSelection]:[id];
    e.dataTransfer.effectAllowed='copyMove';e.dataTransfer.setData(GALLERY_DRAG_MIME,galleryDragData(moveIds));
    const first=selected?.id===moveIds[0]?selected:galleryCards.get(moveIds[0])?.image;
    if(first&&!first.missing)attachExternalImageDrag(e.dataTransfer,first.id,first.title);
    showGalleryDrag({id,view,ids:images.map(im=>im.id),moveIds,reorder:!batchSelecting&&moveIds.length===1&&!galleryTaskImageIds().has(id)});
  };
  gallery.addEventListener('dragover',e=>{
    if(!galleryDrag)return;
    e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect=galleryDrag.reorder?'move':'none';
    const button=e.target.closest('[data-image]'),bounds=gallery.getBoundingClientRect();
    if(galleryDrag.reorder&&button&&button.dataset.image!==galleryDrag.id&&!galleryTaskImageIds().has(button.dataset.image)) {
      const rect=button.getBoundingClientRect(),item=button.closest('.thumb-item');
      const side=e.clientX<rect.left+rect.width/2?'drop-before':'drop-after';
      if(item!==galleryDropMark||!item.classList.contains(side)){
        clearGalleryDropMark();
        galleryDropMark=item;
        item.classList.add(side);
      }
    }else clearGalleryDropMark();
    galleryScrollStep=e.clientY<bounds.top+28?-9:e.clientY>bounds.bottom-28?9:0;
    if(!galleryScrollFrame&&galleryScrollStep)galleryScrollFrame=requestAnimationFrame(scrollGalleryDrag);
  });
  gallery.addEventListener('dragleave',e=>{
    if(!gallery.contains(e.relatedTarget)){galleryScrollStep=0;clearGalleryDropMark();}
  });
  gallery.addEventListener('drop',e=>{
    if(!galleryDrag)return;
    e.preventDefault();e.stopPropagation();
    const drag=galleryDrag,button=e.target.closest('[data-image]');
    clearGalleryDrag();galleryIgnoreClickUntil=performance.now()+300;
    if(!drag.reorder||!button||galleryTaskImageIds().has(drag.id)||galleryTaskImageIds().has(button.dataset.image)||JSON.stringify(drag.view)!==JSON.stringify(galleryView())||JSON.stringify(drag.ids)!==JSON.stringify(images.map(im=>im.id)))return;
    const rect=button.getBoundingClientRect(),ids=galleryDropOrder(drag.ids,drag.id,button.dataset.image,e.clientX>=rect.left+rect.width/2);
    if(ids.some((id,i)=>id!==drag.ids[i]))void saveGalleryOrder(ids,drag.view);
  });
  gallery.addEventListener('dragend',()=>{clearGalleryDrag();galleryIgnoreClickUntil=performance.now()+300;refreshGalleryTaskOrder();});
}
function renderFolders() {
  const options = sortedGalleryFolders().map(f => `<option value="${escapeHTML(JSON.stringify(f.name))}">${escapeHTML(folderLabel(f.name, true))} · ${f.count}</option>`).join('');
  $('archiveFolder').innerHTML = '<option value="null">按角色自动</option>' + options;
  $('archiveFolder').value = JSON.stringify(archiveFolder);
  if (workflowActive) renderWorkflowFolder();
  renderGalleryNavigation();
  if($('moveDialog').open)renderMoveTargets();
  renderDraftContext();
}
function syncStageActions() {
  const disabled = $('mainImage').hidden;
  $('imageEditTools').disabled = disabled;
  for (const button of $('stageOverlayBar').querySelectorAll('[data-stage-action]')) button.disabled = disabled;
  renderStageSpec();
}
function clearImage() {
  clearArmedDelete('gallery');
  stageManga.changeImage();
  ++gallerySelectionRevision;++reversePromptEpoch;++reversePreviewEpoch;
  selected = null;syncGalleryActiveSelection();
  syncFavoriteButton();
  renderDraftContext();
  if ($('imagePreviewDialog').open&&previewMode==='gallery') $('imagePreviewDialog').close();
  syncImageEditSourceBadge();
  $('mainImage').draggable = false;
  $('mainImage').hidden = true; $('imageEmpty').hidden = false;
  syncCharacterCoordsStage();
  syncStageActions();
  $('imageTitle').value = ''; $('imageTitle').title = '';
  syncImageTitleState();
  $('imageSummary').textContent = '—'; $('imageSummary').title = '';
  for (const id of ['favoriteBtn','exportBtn','copyImageFileBtn','inspectBtn','reuseBtn','moveImageBtn','deleteImageBtn','imageTitle','renameImageBtn','promptAutoNameBtn','locateImageBtn']) $(id).disabled = true;
  syncImageNamingUI();
  syncPreciseReferenceSource();
  if(typeof renderContinuousViewerBar==='function')renderContinuousViewerBar();
}
let galleryRefreshBatch=null,galleryRefreshDeferred=false,foregroundGalleryRead=0;
function mergeGalleryRows(rows,revision){
  // A snapshot can predate a favorite that already finished while it travelled.
  for(const row of rows){
    const card=galleryCards.get(row.id),pending=favoriteWrites.get(row.id);
    if(pending)row.favorite=pending.value;
    else if(card?.favoriteRevision>revision)row.favorite=card.image.favorite;
  }
  images=rows;
}
function queueGalleryRefresh(){
  // Coalesce parallel frame completions and task promotions in one short window.
  return galleryRefreshBatch??=new Promise(resolve=>setTimeout(resolve,32)).then(()=>{
    galleryRefreshBatch=null;
    return refreshImages(true);
  });
}
function resumeGalleryRefresh(){
  if(galleryRefreshDeferred)void queueGalleryRefresh().catch(error=>toast('图库刷新失败：'+error.message,true));
}
function busyGalleryRefresh(pageRefresh){
  if(!galleryDrag&&!folderOrderDrag&&!galleryOrderBusy&&!deletingImage&&!foregroundGalleryRead&&(!galleryLoadingMore||pageRefresh))return false;
  galleryRefreshDeferred=true;return true;
}
async function refreshImages(mode='force',options=null){
  const background=mode===true,force=mode==='force';
  if(background&&busyGalleryRefresh(options))return;
  if(force)invalidateGalleryImages();
  if(!background)clearGalleryDrag();
  galleryRefreshDeferred=false;
  const view=galleryView(),key=JSON.stringify(view),serial=++galleryRefreshSerial,revision=favoriteRevision;
  const sameView=key===galleryLoadedView;
  if(!sameView){
    galleryLoadingMore=false;galleryMoreSerial=null;
    galleryTailTarget=GALLERY_PAGE_SIZE;
  }
  galleryLoadMoreError='';
  // Leave room for new arrivals after reaching the end, without growing every partial page on each poll.
  const extra=background&&!galleryHasMore&&images.length>GALLERY_PAGE_SIZE?10:0;
  const keepLimit=sameView?Math.max(galleryTailTarget,images.length+extra):GALLERY_PAGE_SIZE;
  const limit=options?.limit??keepLimit,full=options?.full||limit>50000;
  if(!background)foregroundGalleryRead=serial;
  try{
    const knownLineage=force?null:imageLineages.version??null;
    const state=await api.gallery_snapshot(view.query,view.favorite,view.folder,view.lineage,view.character,
      knownLineage,force,full,limit,view.hideManga);
    if(serial!==galleryRefreshSerial||key!==JSON.stringify(galleryView()))return false;
    if(background&&busyGalleryRefresh(options))return false;
    if(background&&sameView&&!full&&images.length>limit)return queueGalleryRefresh();
    // A separate lineage editor can commit while this snapshot is in transit.
    if((state.lineages?.version??knownLineage)<imageLineages.version){
      galleryRefreshDeferred=true;
      if(background)resumeGalleryRefresh();
      return false;
    }
    mergeGalleryRows(state.images,revision);
    folders=state.folders;galleryHasMore=state.hasMore;
    galleryTotal=state.total??images.length;
    galleryTailTarget=GALLERY_PAGE_SIZE;
    if(state.lineages)imageLineages=state.lineages;
    galleryCharacters=state.characters;galleryLoadedView=key;
    if(!sameView&&galleryScrolled)$('gallery').scrollTop=0;
    renderFolders();
    renderGallery();
    if($('galleryTheaterDialog').open&&mode!=='manga-filter')await refreshTheater(mode==='favorite');
    return true;
  }finally{
    if(foregroundGalleryRead===serial){foregroundGalleryRead=0;resumeGalleryRefresh();}
  }
}
function currentGalleryPage(serial,key){
  return serial===galleryRefreshSerial&&key===galleryLoadedView&&key===JSON.stringify(galleryView());
}
function galleryPageBusy(){
  return galleryDrag||galleryOrderBusy||deletingImage||movingImages||armedDelete||foregroundGalleryRead;
}
function appendGalleryPage(page){
  const added=[];
  const seen=new Set(images.map(image=>image.id));
  for(const image of page.images){
    if(seen.has(image.id))continue;
    seen.add(image.id);added.push(image);images.push(image);
  }
  galleryHasMore=!!page.hasMore;
  galleryTotal=typeof page.total==='number'?page.total:Math.max(galleryTotal,images.length);
  galleryTailTarget=GALLERY_PAGE_SIZE;
  clearTimeout(galleryTailTimer);
  renderGallery(added);
}
// A preview step at the boundary must await the same page already requested by scrolling.
let galleryPageRequest;
function loadMoreGallery(all=false){
  if(!galleryLoadingMore)galleryPageRequest=requestGalleryPage(all);
  return galleryPageRequest;
}
async function requestGalleryPage(all){
  if(!galleryHasMore||galleryPageBusy())return;
  const view=galleryView(),key=JSON.stringify(view),serial=galleryRefreshSerial;
  if(key!==galleryLoadedView)return;
  galleryLoadingMore=true;galleryMoreSerial=serial;galleryLoadMoreError='';
  syncGalleryMoreBar();
  const limit=images.length+GALLERY_PAGE_SIZE;
  try{
    if(typeof api.gallery_more!=='function')return await refreshImages('view',{full:all,limit});
    const next=await api.gallery_more(view.query,view.favorite,view.folder,view.lineage,view.character,
      images.map(image=>image.id),GALLERY_PAGE_SIZE,all,view.hideManga);
    if(!currentGalleryPage(serial,key)||galleryPageBusy())return;
    if(!next)return await refreshImages(true,{limit:all?null:limit,full:all});
    appendGalleryPage(next);
    return true;
  }catch(error){
    if(galleryMoreSerial===serial&&key===JSON.stringify(galleryView())){
      galleryLoadMoreError='加载失败：'+error.message;
      if($('imagePreviewDialog').open)toast(galleryLoadMoreError,true);
    }
    return false;
  }finally{
    if(galleryMoreSerial===serial){
      galleryLoadingMore=false;
      syncGalleryMoreBar();
      resumeGalleryRefresh();
    }
  }
}
let galleryTailTimer;
function scheduleGalleryTail(serial){
  clearTimeout(galleryTailTimer);
  if(!galleryHasMore)return;
  galleryTailTimer=setTimeout(()=>refillGalleryTail(serial).catch(error=>toast('图库补图失败：'+error.message,true)),180);
}
async function refillGalleryTail(serial){
  const view=galleryView(),key=JSON.stringify(view);
  if(!currentGalleryPage(serial,key)||!galleryHasMore)return;
  if(galleryPageBusy()||galleryLoadingMore){scheduleGalleryTail(serial);return;}
  const target=galleryTailTarget,size=images.length;
  if(target>50000)return refreshImages(true,{full:true});
  const tail=await api.gallery_tail(view.query,view.favorite,view.folder,view.lineage,view.character,
    images.map(im=>im.id),target,view.hideManga);
  if(!currentGalleryPage(serial,key)||size!==images.length)return;
  if(galleryPageBusy()||galleryLoadingMore){scheduleGalleryTail(serial);return;}
  if(!tail)return refreshImages(true,{limit:target});
  appendGalleryPage(tail);
}
function syncBatchDeleteLabel(button,chosen){
  if(armedDelete?.button===button){
    const ids=JSON.parse(armedDelete.key)[1];
    if(ids.length===chosen.size&&ids.every(id=>chosen.has(id)))return;
    clearArmedDelete('gallery');
  }
  button.textContent=`🗑️ 删除选中 (${chosen.size})`;
}
function isGalleryDeleteKey(event){
  return event.key==='Delete'&&!event.defaultPrevented&&!event.repeat&&!event.isComposing&&event.keyCode!==229&&
    !event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.shiftKey&&
    !isTextEntry(event.target)&&!isTextEntry(document.activeElement);
}
function deleteImage(id, button=$('deleteImageBtn')) {
  return requestPermanentDelete('image',id,button);
}
function syncQuickDelete(enabled,saving=false){
  const preview=$('seamlessDirectDelete');
  preview.checked=enabled;preview.disabled=saving;
  for(const button of [$('galleryQuickDelete'),$('theaterQuickDelete')]){
    button.setAttribute('aria-pressed',String(enabled));button.disabled=saving;
  }
}
async function setQuickDelete(enabled){
  clearArmedDelete();
  syncQuickDelete(enabled,true);
  try{await api.set_seamless_delete(enabled);}
  catch(error){syncQuickDelete(!enabled);toast(error.message||String(error),true);return;}
  syncQuickDelete(enabled);
}
let galleryQuickActionsBound=false;
function bindGalleryQuickActions() {
  if (galleryQuickActionsBound) return;
  galleryQuickActionsBound = true;
  if ($('promptAutoNameBtn')) $('promptAutoNameBtn').onclick=autoNameImageFromPrompt;
  if ($('seamlessDeleteConfirm')) $('seamlessDeleteConfirm').onclick=confirmPermanentDelete;
  if ($('seamlessDeleteCancel')) $('seamlessDeleteCancel').onclick=cancelSeamlessDelete;
  $('seamlessDirectDelete').onchange=event=>setQuickDelete(event.target.checked);
  $('galleryQuickDelete').onclick=$('theaterQuickDelete').onclick=()=>setQuickDelete(!$('seamlessDirectDelete').checked);
  for(const type of ['pointerdown','click'])document.addEventListener(type,event=>{
    if(armedDelete&&!armedDelete.button.contains(event.target))clearArmedDelete();
  },true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')clearArmedDelete();},true);
  document.addEventListener('change',()=>clearArmedDelete(),true);
  // Native close is queued and can arrive after a dialog has reopened.
  const disarm=panel=>{if(armedDelete&&panel.contains(armedDelete.button))clearArmedDelete();};
  document.addEventListener('beforetoggle',e=>{if(e.newState==='closed')disarm(e.target);},true);
  $('galleryBrowseDialog').addEventListener('close',e=>disarm(e.target));

}
// One physical trigger owns the armed state; no DOM replacement or confirmation UI.
let armedDelete=null;
function clearArmedDelete(scope) {
  if (!armedDelete || (scope && armedDelete.scope!==scope)) return;
  const {button,text,title,label,width}=armedDelete;
  button.classList.remove('is-armed');button.setAttribute('aria-pressed','false');
  if(text!==null)button.textContent=text;
  for(const [name,value] of [['title',title],['aria-label',label]]) {
    if(value===null)button.removeAttribute(name);else button.setAttribute(name,value);
  }
  button.style.width=width;
  armedDelete=null;
  syncArmedGalleryDelete();
}
function syncArmedGalleryDelete() {
  $('gallery').querySelectorAll('.is-armed-mirror').forEach(button=>button.classList.remove('is-armed-mirror'));
  if(armedDelete?.scope!=='gallery')return;
  const {button,key}=armedDelete,[kind,id]=JSON.parse(key);
  if(kind!=='image')return;
  const thumb=$('gallery').querySelector(`[data-delete-image="${CSS.escape(id)}"]`);
  if(button.matches('[data-delete-image]')){
    if(!thumb){clearArmedDelete('gallery');return;}
    // A redraw replaces the node, not the physical delete trigger's identity.
    if(button!==thumb)armDeleteButton(thumb,'gallery',key,'再点删','再点一次永久删除');
  }else if(button===$('deleteImageBtn')&&selected?.id===id&&thumb){
    thumb.classList.add('is-armed-mirror');
  }
}
function armDeleteButton(button,scope,key,text,title) {
  const confirmed=armedDelete?.button===button&&armedDelete.key===key;
  clearArmedDelete();
  if(confirmed)return true;
  armedDelete={button,scope,key,text:text===null?null:DeskI18n.original(button),title:DeskI18n.original(button,'title'),label:DeskI18n.original(button,'aria-label'),width:button.style.width};
  button.style.width=button.getBoundingClientRect().width+'px';
  button.classList.add('is-armed');button.setAttribute('aria-pressed','true');
  button.title=title;button.setAttribute('aria-label',title);
  if(text!==null)button.textContent=text;
  return false;
}
function cancelSeamlessDelete() {
  clearArmedDelete('gallery');
  if (!deletingImage) pendingDelete=null;
  $('seamlessDeleteBar').hidden=true;
  if($('deleteDialog').open&&!deletingImage)$('deleteDialog').close();
}
function requestPermanentDelete(kind,id,button,rows=images,requireConfirmation=false) {
  if (deletingImage||movingImages||folderOperationBusy) return;
  if (switchingImage) { toast('图片切换完成后再删除'); return; }
  $('seamlessDeleteBar').hidden=true;
  const direct=!requireConfirmation&&(kind==='image'||kind==='batch')&&$('seamlessDirectDelete').checked;
  const key=JSON.stringify([kind,id]);
  const text=kind==='batch'?`再点删除（${id.length}）`:kind==='all'?`再点清空（${$('trashList').querySelectorAll('[data-purge-image]').length}）`:'再点删';
  if(!direct&&!armDeleteButton(button,'gallery',key,text,'再点一次永久删除')){syncArmedGalleryDelete();return;}
  clearArmedDelete();
  pendingDelete={kind,id,rows};
  return confirmPermanentDelete();
}
async function confirmPermanentDelete() {
  if (deletingImage || !pendingDelete) return;
  if (switchingImage) { toast('图片切换完成后再删除'); return; }
  const action = pendingDelete;
  clearArmedDelete('gallery');
  deletingImage = true;
  $('deleteConfirm').disabled = true;
  $('deleteCancel').disabled = true;
  if ($('seamlessDeleteConfirm')) $('seamlessDeleteConfirm').disabled = true;
  if ($('seamlessDeleteCancel')) $('seamlessDeleteCancel').disabled = true;
  try {
    if (action.kind === 'image' || action.kind === 'batch') {
      const removed = action.kind === 'batch' ? action.id : [action.id];
      const removedIds=new Set(removed);
      const neighbor=nextGalleryImageId(removedIds,selected?.id);
      const {rows=images}=action;
      const deleted = rows.filter(image=>removedIds.has(image.id));
      if(selected&&removedIds.has(selected.id)&&!deleted.some(image=>image.id===selected.id))deleted.push(selected);
      const folderDeletes = new Map(),characterDeletes = new Map();
      for(const image of deleted){
        folderDeletes.set(image.folder,(folderDeletes.get(image.folder)||0)+1);
        if(image.folder.startsWith('漫画/'))folderDeletes.set('漫画',(folderDeletes.get('漫画')||0)+1);
        for(const name of image.character_names)characterDeletes.set(name,(characterDeletes.get(name)||0)+1);
      }
      const cleanupNeeded=$('autoCleanupEmptyFolders').checked&&folders.some(folder=>folder.name&&folderDeletes.has(folder.name)&&folder.count<=folderDeletes.get(folder.name));
      ++galleryRefreshSerial;
      if(workflowActive||!removedIds.has(draftImageId))await flushPendingImageDraft();
      else clearTimeout(saveTimer);
      invalidateGalleryImages(removed);
      const remove=async()=>{
        await workspaceSendFilterSave;
        await folderOrderSave;
        if(action.kind==='batch')await api.delete_images(removed,$('autoCleanupEmptyFolders').checked);
        else await api.delete_image(action.id,$('autoCleanupEmptyFolders').checked);
        for(const id of removed){
          workspaceSendFilters.delete('image:'+id);
          characterViews.delete(id);
        }
        if(removedIds.has(draftImageId)){
          draftImageId=null;++ordinaryDraftRevision;draftDirty=false;clearTimeout(saveTimer);
          restoreImageAIWorkspace();
        }
      };
      await queueDocumentWrite(remove);
      forgetImageEdits(removed);
      refreshV2WorkspaceTabs(removed);
      for(const id of removed)batchSelection.delete(id);
      galleryRangeAnchor=null;
      ++galleryRefreshSerial;
      const focused=$('gallery').contains(document.activeElement)
        ?document.activeElement.closest('.thumb-item')?.querySelector('[data-delete-image]')?.dataset.deleteImage:null;
      const focusNext=focused===selected?.id?neighbor:nextGalleryImageId(removedIds,focused);
      const loaded=images.length;
      images=images.filter(image=>!removedIds.has(image.id));
      galleryTotal=Math.max(images.length,galleryTotal-(loaded-images.length));
      if(galleryHasMore){
        galleryTailTarget=Math.max(galleryTailTarget,loaded);
        if(loaded-images.length<removed.length)galleryRefreshDeferred=true;
      }
      removeGalleryImageNodes(removed);
      for(const folder of folders)folder.count-=folderDeletes.get(folder.name)||0;
      galleryCharacters=galleryCharacters.map(item=>({...item,count:item.count-(characterDeletes.get(item.name)||0)})).filter(item=>item.count>0);
      pruneDeletedLineages(removed);
      const previousFolder=galleryFolder;
      if(cleanupNeeded)await syncAutoCleanedFolders();
      if(previousFolder!==galleryFolder)galleryRefreshDeferred=true;
      else galleryLoadedView=JSON.stringify(galleryView());
      renderFolders();
      if($('galleryTheaterDialog').open)removeTheaterImages(removedIds);
      if (selected && removedIds.has(selected.id)) {
        if (images.length) await activateGalleryImage(images.some(im=>im.id===neighbor)?neighbor:images[0].id);
        else clearImage();
      } else if (selected && $('imagePreviewDialog').open) updateImagePreview();
      if(focusNext&&document.activeElement===document.body)galleryCards.get(focusNext)?.button.focus();
      if (!images.length) batchSelecting=false;
      const serial=galleryRefreshSerial;
      setTimeout(()=>{
        void api.image_lineages().then(state=>{
          if(serial!==galleryRefreshSerial)return;
          applyGalleryLineages(state);
        }).catch(error=>toast('谱系更新失败：'+error.message,true));
      },0);
      scheduleGalleryTail(serial);
    } else {
      if (action.kind === 'all') await api.empty_trash();
      else await api.purge_deleted_image(action.id);
      await showTrash();
    }
    if ($('deleteDialog').open) $('deleteDialog').close();
    if ($('seamlessDeleteBar')) $('seamlessDeleteBar').hidden = true;
    pendingDelete = null;
    if (workflowActive) await refreshWorkflowPreviews();
    return true;
  } catch(error) {
    // A failed filesystem/cleanup transaction may have changed disk state.
    if(action.kind==='image'||action.kind==='batch'){deletingImage=false;await refreshImages();}
    throw error;
  } finally {
    deletingImage = false;
    $('deleteConfirm').disabled = false;
    $('deleteCancel').disabled = false;
    if ($('seamlessDeleteConfirm')) $('seamlessDeleteConfirm').disabled = false;
    if ($('seamlessDeleteCancel')) $('seamlessDeleteCancel').disabled = false;
    $('deleteImageBtn').disabled = !selected;
    syncGalleryControls();syncGalleryActiveSelection();resumeGalleryRefresh();
  }
}
async function showTrash() {
  clearArmedDelete('gallery');
  const records = await api.deleted_images();
  $('emptyTrashBtn').disabled = records.length === 0;
  $('emptyTrashBtn').textContent = records.length ? `全部永久删除（${records.length}）` : '全部永久删除';
  $('trashList').innerHTML = records.length ? records.map(im => `<div class="trash-row">${im.thumb ? `<img src="${im.thumb}" alt="">` : '<span class="trash-empty-thumb">图</span>'}<div><strong>${escapeHTML(im.title)}</strong><small>${escapeHTML(im.folder || '未分类')} · ${new Date(im.deleted*1000).toLocaleString('zh-CN')}</small></div><button class="quiet danger" data-purge-image="${im.id}" data-title="${escapeHTML(im.title)}">永久删除</button></div>`).join('') : '<div class="empty-small">旧回收站已清空</div>';
  if (!$('trashDialog').open) $('trashDialog').showModal();
}
async function browseFolder(name) {
  const serial=++galleryBrowseSerial;
  galleryLineage=null;
  galleryFolder=name;clearGalleryDrag();
  const write=()=>api.set_gallery_folder(name);
  galleryFolderSave=galleryFolderSave.then(write,write);
  await galleryFolderSave;
  if(serial!==galleryBrowseSerial)return;
  if(!await refreshImages('view')||serial!==galleryBrowseSerial)return;
  const last=galleryFolderSelections.get(name);
  if(images.length){
    const id=galleryCards.has(last)?last:images[0].id;
    await activateGalleryImage(id);
    if(serial===galleryBrowseSerial)galleryCards.get(id)?.item.scrollIntoView({block:'nearest'});
  }else clearImage();
}
async function createFolder() {
  const inTheater=$('galleryTheaterDialog').open;
  const name = await api.create_folder(folderInputPath('folderName','folderParent'));
  if(inTheater){
    $('folderDialog').close();
    await refreshImages('view');
    return;
  }
  await api.set_archive_folder(name); archiveFolder = name;
  await browseFolder(name);
  $('folderDialog').close();
  toast(`存入：${name}`);
}
function renderMoveControls() {
  for(const node of $('moveDialog').querySelectorAll('button,input'))node.disabled=movingImages;
  $('moveDialogTitle').textContent=movingImages?'正在移入…':`移至文件夹 · ${moveTargetIds.length} 张`;
}
function openMoveDialog(ids=null) {
  if(movingImages||deletingImage||folderOperationBusy||ids?.length===0||(ids===null&&!selected))return;
  moveTargetIds=ids===null?[selected.id]:ids.slice();
  $('moveFolderSearch').value='';
  renderMoveTargets();
  if(!$('moveDialog').open)$('moveDialog').showModal();
  $('moveFolderSearch').focus();
}
function moveImage(name,create=false) {
  return moveImagesToFolder(moveTargetIds.slice(),name,create);
}
async function moveImagesToFolder(ids,name,create=false) {
  if(movingImages||deletingImage||folderOperationBusy||!ids.length)return;
  movingImages=true;renderMoveControls();syncGalleryControls(true);
  let completed=false;
  try {
    if(create){
      name=await api.create_folder(name);
      ++galleryRefreshSerial;folders.push({name,count:0,empty:true});renderFolders();
    }
    await folderOrderSave;
    const moved=await api.move_images(ids,name,true,$('autoCleanupEmptyFolders').checked);
    completed=true;
    const current=moved.find(im=>selected&&im.id===selected.id);
    if(current){Object.assign(selected,current);$('imageTitle').title=selected.path;syncPreviewFolder();}
    ids.forEach(id=>batchSelection.delete(id));galleryRangeAnchor=null;
    if($('galleryTheaterDialog').open)ids.forEach(id=>theater.chosen.delete(id));
    recentMoveTargets=[name,...recentMoveTargets.filter(value=>value!==name)].slice(0,6);
    if($('moveDialog').open)$('moveDialog').close();
    const cleaned=$('autoCleanupEmptyFolders').checked?await syncAutoCleanedFolders():[];
    await refreshImages('view');
    toast(`已移入 ${name||'未分类'}（${moved.length} 张）`+(cleaned.length?'；自动清理空文件夹：'+cleaned.join('、'):''));
    return true;
  } catch(error) {
    toast((completed?'图片已移动，刷新失败：':'')+(error.message||String(error)),true);
    return false;
  } finally {
    movingImages=false;renderMoveControls();syncGalleryChecks();
  }
}
async function revealImage(id) {
  if(!await selectImage(id))return;
  if (galleryFolder !== null && galleryFolder !== selected.folder) {
    galleryFolder = selected.folder;
    await api.set_gallery_folder(galleryFolder);
  }
  await refreshImages('view');
}
async function selectImage(id,keepContinuousWindow=false,revision=++gallerySelectionRevision) {
  clearArmedDelete('gallery');
  ++reversePromptEpoch;++reversePreviewEpoch;
  const image = await cachedGalleryImage(id);
  if(revision!==gallerySelectionRevision)return false;
  const continuousPanel = $('continuousPanel'), novelPanel = $('novelGenPanel');
  if(selected?.id!==id||image.missing)stageManga.changeImage();
  if(!keepContinuousWindow&&selected?.id!==id&&((continuousPanel&&!continuousPanel.hidden)||(novelPanel&&!novelPanel.hidden)))setContinuousPanelVisible(false);
  selected = image;
  if(favoriteWrites.has(id))selected.favorite=favoriteWrites.get(id).value;
  if(galleryFolder===null||galleryFolder===image.folder)galleryFolderSelections.set(galleryFolder,id);
  renderDraftContext();
  if (!selected.missing&&$('mainImage').getAttribute('src')!==selected.image) $('mainImage').src = selected.image;
  $('mainImage').draggable = !selected.missing && $('stageInpaintLayer').hidden && $('stageMangaLayer').hidden;
  $('mainImage').hidden = selected.missing; $('imageEmpty').hidden = !selected.missing;
  syncCharacterCoordsStage();
  syncStageActions();
  syncImageEditSourceBadge();
  $('imageTitle').value = selected.title;
  $('imageTitle').title = selected.path;
  syncImageTitleState();
  const d = selected.snapshot;
  const model=[...$('model').options].find(option=>option.value===d.model)?.text || d.model;
  $('imageSummary').textContent = $('imageSummary').title = [
    `${d.width} × ${d.height}`, model, `${d.steps} steps`, d.seed!==''&&d.seed!=null&&`Seed ${d.seed}`
  ].filter(Boolean).join(' · ');
  syncFavoriteButton();
  for (const id of ['favoriteBtn','inspectBtn','reuseBtn','deleteImageBtn']) $(id).disabled = false;
  for (const id of ['exportBtn','copyImageFileBtn','moveImageBtn','imageTitle','renameImageBtn','promptAutoNameBtn','locateImageBtn']) $(id).disabled = selected.missing;
  syncGalleryActiveSelection();
  if(!switchingImage)syncImageNamingUI();
  syncPreciseReferenceSource();
  if(typeof renderContinuousViewerBar==='function')renderContinuousViewerBar();
  if(typeof refreshContinuousResultsUI==='function')refreshContinuousResultsUI();
  void loadReversePromptState(id).catch(error=>{if(revision===gallerySelectionRevision)toast('示例图状态读取失败：'+error.message,true);});
  return true;
}
function setEditorSwitching(busy){
  // Snapshot scroll positions before invalidating the editor, not halfway through renderDraft.
  if(busy&&!switchingImage)rememberCharacterFields();
  switchingImage=busy;
  // Keep the two navigation actions reachable even while a gallery read is pending.
  for(const node of document.querySelectorAll(`
    .editor > :not(.editor-quickbar), .editor-actions > :not(#newDraftBtn,#editorMoreBtn),
    #editorMoreMenu > :is(button,#promptTagModeBar):not(#newCopyDraftBtn)`))
    node.inert=busy;
}
function finishEditorSwitch(revision){
  if(galleryActivationRevision!==revision)return;
  setEditorSwitching(false);
  if(aiWorkspaceReady&&chatPendingRestore&&chatPendingRestore.workspace!==currentAIWorkspace()&&
     !(aiModelChange&&chatPendingRestore.workspace===aiExpectedWorkspace)){
    // A failed or superseded local activation never took ownership of the editor.
    stashChatConversationDraft();chatPendingRestore=null;
    restoreChatDraft(chatConversationWorkspace,chatConversationProvider,chatConversations.active);
  }
  syncGalleryActiveSelection();refreshV2WorkspaceTabs();syncReversePromptUI();syncImageNamingUI();syncV2AIComposer();
}
function offerDraftUndo(revisionId){
  const current=draftEditBinding(),undo=document.createElement('button');
  undo.type='button';undo.title='取回上稿内容，仍作为独立画稿';
  undo.onclick=async()=>{
    undo.disabled=true;
    const before=await api.revision(revisionId);
    if(switchingImage||!current()){toast('画稿已变化，未覆盖当前内容');return;}
    // Use the new document's fields, not image version or workflow metadata.
    for(const key of Object.keys(draft))if(Object.hasOwn(before,key))draft[key]=before[key];
    renderDraft();renderPresets();persist();
    await flush();toast('已取回上稿内容');
  };
  undo.id='undoNewDraftBtn';undo.className='quiet';undo.textContent='撤回新建';
  $('newCopyDraftBtn').after(undo);
}
async function newDraft(mode){
  if(draftCreation)return draftCreation;
  if(imagePromptVersionBusy||deletingImage){toast('当前图片操作完成后再新建');return;}
  clearArmedDelete('gallery');
  const revision=++gallerySelectionRevision;galleryActivationRevision=revision;
  setEditorSwitching(true);
  $('newDraftBtn').disabled=$('newCopyDraftBtn').disabled=true;
  $('imagePromptVersions').inert=true;
  // Capture what is visible, not the selected thumbnail or a late image response.
  // The transaction checkpoints unsaved edits; flushing them to the image would change its AI version.
  clearTimeout(saveTimer);
  const lastChoice=aiAssistantChoice;
  if(workflowActive){
    syncWorkflowDraft();
    // Storyboards normally keep their own settings. Only this explicit transition
    // carries the confirmed choice through leaveWorkflow's workspace restore.
    const workspace=editorAIWorkspace();
    if(aiWorkspaceRestoredId===workspace)confirmAssistantModel('draft',aiWorkspaceStates.get(workspace),false);
  }
  const snapshot=clone(draft);
  flushSendFilterWrites();
  const leaving=workflowActive?leaveWorkflow():null;
  const create=async()=>{
    await leaving;
    const result=await api.new_draft(mode,snapshot);
    draft=ensurePromptCores(result.draft);draftImageId=null;activeCharacter=0;sourceIds={};
    draftDirty=false;++draftDirtyRevision;++ordinaryDraftRevision;characterViews.delete(null);
    for(const key of presetUndoRecords.keys())if(key.startsWith('draft|'))presetUndoRecords.delete(key);
    forgetV2ParameterBaseline('draft');
    renderDraft();renderPresets();$('saveStatus').textContent='● 已新建';
    restoreImageAIWorkspace();
    offerDraftUndo(result.revision_id);
    return true;
  };
  try{
    draftCreation=queueDocumentWrite(create);
    await draftCreation;
  }catch(error){
    if(workflowActive)aiAssistantChoice=lastChoice;
    if(draftDirty)$('saveStatus').textContent='未保存';
    toast('新建画稿失败：'+error.message,true);
  }finally{
    draftCreation=null;$('newDraftBtn').disabled=$('newCopyDraftBtn').disabled=false;
    $('imagePromptVersions').inert=false;
    finishEditorSwitch(revision);
  }
}
async function activateGalleryImage(id,keepContinuousWindow=false,original=true) {
  if(draftCreation)await draftCreation;
  clearArmedDelete('gallery');
  const revision=++gallerySelectionRevision;galleryActivationRevision=revision;
  setEditorSwitching(true);
  try {
    showLineageEditor();
    // The user can already type in the side pane while the local image is loading.
    if(aiWorkspaceReady&&!workflowActive&&!aiSelecting&&!chatBusy&&currentAIWorkspace()!=='image:'+id)
      beginChatRestore('image:'+id);
    flushSendFilterWrites();
    const saved=workflowActive?null:flushDirtyDraft()||draftSavePending;
    const [shown,success]=await Promise.all([selectImage(id,keepContinuousWindow,revision),saved]);
    if(!shown||revision!==gallerySelectionRevision)return;
    if(success===false)throw Error('画稿未保存，未切换');
    if(workflowActive)await leaveWorkflow();
    if(revision!==gallerySelectionRevision)return;
    // Serialize only local document commits, never AI/network restoration.
    const load=async()=>{
      if(revision!==gallerySelectionRevision)return;
      let next;
      if(api.activate_image_draft)next=await api.activate_image_draft(id,original?'original':null);
      else{
        if(original)await api.switch_image_prompt_version(id,'original');
        if(revision!==gallerySelectionRevision)return;
        next=await api.load_image_draft(id);
      }
      if(revision!==gallerySelectionRevision)return;
      draft=ensurePromptCores(next);draftImageId=id;activeCharacter=characterViews.get(id)?.index??0;sourceIds={};draftDirty=false;
      renderDraft();renderPresets();$('saveStatus').textContent='● 已保存到本地';
      restoreImageAIWorkspace();
      preloadAdjacentGalleryImages(id);
    };
    await queueDocumentWrite(load);
    if(revision!==gallerySelectionRevision)return;
    if ($('imagePreviewDialog').open&&previewMode==='gallery') {
      if (!selected||selected.missing) $('imagePreviewDialog').close();
      else await updateImagePreview();
    }
  } catch(error) {
    if(revision===gallerySelectionRevision)throw error;
  } finally {
    finishEditorSwitch(revision);
    if(revision===gallerySelectionRevision&&draftImageId===id)restoreCharacterFocus();
  }
}

function nextGalleryImageId(removed,id) {
  if(!removed.has(id))return null;
  const ordered=galleryDisplayImages(),index=ordered.findIndex(im=>im.id===id);
  for(let i=index+1;i<ordered.length;i++)if(!removed.has(ordered[i].id))return ordered[i].id;
  for(let i=index-1;i>=0;i--)if(!removed.has(ordered[i].id))return ordered[i].id;
  return null;
}
function toggleBatchImage(id, range=false) {
  clearArmedDelete('gallery');
  if (deletingImage || movingImages) return;
  const wasSelecting=batchSelecting;
  batchSelecting=true;
  const ordered=galleryDisplayImages(),anchor=ordered.findIndex(im=>im.id===galleryRangeAnchor),target=ordered.findIndex(im=>im.id===id);
  const changed=range&&anchor>=0?ordered.slice(Math.min(anchor,target),Math.max(anchor,target)+1).map(im=>im.id):[id];
  if(range&&anchor>=0){
    for(const key of changed)batchSelection.add(key);
  }else{
    if(batchSelection.has(id))batchSelection.delete(id);
    else batchSelection.add(id);
    galleryRangeAnchor=id;
  }
  syncGalleryChecks(wasSelecting?changed:galleryCards.keys());
  galleryCards.get(id).button.focus({preventScroll:true});
}
function cancelGallerySelection() {
  clearArmedDelete('gallery');
  if (movingImages) return;
  batchSelecting=false;batchSelection.clear();galleryRangeAnchor=null;syncGalleryChecks();
}
function deleteSelectedImages() {
  const ids=images.filter(image=>batchSelection.has(image.id)).map(image=>image.id);
  if(ids.length)return requestPermanentDelete('batch',ids,$('deleteBatchBtn'));
}
let previewRequest=null, cancelPreviewDecode=null, finishPreviewClick=null;
function syncPreviewNavigation(id) {
  const index = galleryDisplayImages().findIndex(im => im.id === id);
  const nextPage=previewMode==='gallery'&&galleryHasMore&&index>=0&&index===images.length-1;
  $('previewPrevious').disabled = index <= 0;
  $('previewNext').disabled = index < 0 || (index >= images.length - 1 && !nextPage);
  $('previewNext').title=nextPage?'下一张（自动加载更多）':'下一张 · →';
}
function bindPreviewImage(image) {
  image.onload=()=>{if($('imagePreviewDialog').open&&previewFit)fitImagePreview();};
  image.ondragstart=e=>e.preventDefault();
}
async function updateImagePreview() {
  if(previewMode!=='gallery')return;
  const id=selected.id,revision=gallerySelectionRevision;
  let image=$('previewImage');
  if(image.dataset.galleryId&&image.dataset.galleryId!==id&&$('imagePreviewDialog').open){
    // Keep the last decoded frame visible; a later navigation owns the swap.
    const next=image.cloneNode(false);
    next.src=selected.image;
    // Closing the viewer releases only the decode wait, not the draft activation.
    cancelPreviewDecode?.();
    let cancelled=false;
    const closed=new Promise(resolve=>{
      cancelPreviewDecode=()=>{cancelled=true;cancelPreviewDecode=null;resolve();};
    });
    try{await Promise.race([next.decode(),closed]);}
    catch(error){
      if(!cancelled&&revision===gallerySelectionRevision&&previewMode==='gallery'&&image.isConnected&&$('imagePreviewDialog').open)
        toast('预览解码失败：'+error.message,true);
      return;
    }finally{
      if(!cancelled)cancelPreviewDecode=null;
    }
    if(cancelled||revision!==gallerySelectionRevision||selected?.id!==id||previewMode!=='gallery'||!$('imagePreviewDialog').open||!image.isConnected)return;
    const position=previewPosition();
    closeGalleryFolderMenu();
    image.replaceWith(next);image=next;bindPreviewImage(image);
    if(previewFit)fitImagePreview();else applyPreviewScale(previewScale,position);
  }else if(!image.dataset.galleryId||!$('imagePreviewDialog').open){
    previewFit=true;
    image.src=selected.image;
    if(image.complete&&image.naturalWidth&&$('imagePreviewDialog').open)fitImagePreview();
  }
  image.dataset.galleryId=id;image.alt=selected.title;
  $('previewTitle').textContent=selected.title;
  syncPreviewNavigation(id);
}
function openImagePreview() {
  if (!selected || selected.missing) return;
  finishPreviewClick?.();cancelPreviewDecode?.();
  delete $('previewImage').dataset.galleryId;
  previewRequest=null;$('previewDelete').disabled=false;
  previewMode='gallery';previewArtist=null;$('previewDelete').hidden=false;
  clearArmedDelete('gallery');
  $('imagePreviewDialog').showModal();
  updateImagePreview();
  $('previewClose').focus();
}
function openArtistImagePreview(item, stepList, fetchFull) {
  finishPreviewClick?.();cancelPreviewDecode?.();
  clearArmedDelete('gallery');
  previewRequest=null;delete $('previewImage').dataset.galleryId;
  previewMode='artist';
  const current=previewArtist={item,stepList,fetchFull};
  $('previewDelete').hidden=true;
  $('previewTitle').textContent=artistLabel(item);
  const image=$('previewImage');
  image.alt=artistLabel(item);image.style.width='';image.style.height='';
  previewFit=true;previewDrag=null;$('previewViewport').classList.remove('dragging');
  $('previewZoom').textContent='—';$('previewDimensions').textContent='';
  if(item.thumb)image.src=item.thumb;else image.removeAttribute('src');
  if(!$('imagePreviewDialog').open)$('imagePreviewDialog').showModal();
  if(image.complete&&image.naturalWidth)fitImagePreview();
  const index=stepList.findIndex(entry=>entry.id===item.id);
  $('previewPrevious').disabled=index<=0;
  $('previewNext').disabled=index<0||index>=stepList.length-1;
  $('previewNext').title='下一张 · →';
  $('previewClose').focus();
  if(item.has_example)void fetchFull(item.id).then(src=>{
    if(previewArtist===current&&($('imagePreviewDialog').open||finishPreviewClick))image.src=src;
  }).catch(error=>{
    if($('imagePreviewDialog').open&&previewArtist===current)toast('例图加载失败：'+error.message,true);
  });
}
function previewPosition(anchorX, anchorY) {
  const stage = $('previewViewport'), image = $('previewImage');
  const oldWidth = image.offsetWidth, oldHeight = image.offsetHeight;
  const x = anchorX === undefined ? stage.clientWidth / 2 : anchorX;
  const y = anchorY === undefined ? stage.clientHeight / 2 : anchorY;
  const px = oldWidth ? (stage.scrollLeft + x - Math.max(0, (stage.clientWidth - oldWidth) / 2)) / oldWidth : .5;
  const py = oldHeight ? (stage.scrollTop + y - Math.max(0, (stage.clientHeight - oldHeight) / 2)) / oldHeight : .5;
  return {x,y,px,py};
}
function applyPreviewScale(scale, {x,y,px,py}=previewPosition()) {
  const stage=$('previewViewport'),image=$('previewImage');
  previewScale = Math.max(.05, Math.min(8, scale));
  const width=image.naturalWidth*previewScale,height=image.naturalHeight*previewScale;
  image.style.width=width+'px';image.style.height=height+'px';
  stage.scrollTo(px*Math.round(width)-x,py*Math.round(height)-y);
  $('previewZoom').textContent = `${Math.round(previewScale * 100)}%`;
  $('previewDimensions').textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
}
function fitImagePreview() {
  const stage = $('previewViewport'), image = $('previewImage');
  previewFit = true;
  applyPreviewScale(Math.min(1, (stage.clientWidth - 24) / image.naturalWidth, (stage.clientHeight - 24) / image.naturalHeight));
}
function zoomImagePreview(scale, x, y) {
  previewFit = false;
  applyPreviewScale(scale,previewPosition(x,y));
}
async function stepImagePreview(direction) {
  if(previewMode==='artist'){
    const {item,stepList,fetchFull}=previewArtist;
    const index=stepList.findIndex(entry=>entry.id===item.id)+direction;
    if(index>=0&&index<stepList.length)openArtistImagePreview(stepList[index],stepList,fetchFull);
    return;
  }
  const id=previewRequest?.id??selected.id;
  let order=galleryDisplayImages(),index=order.findIndex(im=>im.id===id);
  if(index<0||deletingImage)return;
  if(direction>0&&index===order.length-1&&galleryHasMore){
    if(!await loadMoreGallery()||!$('imagePreviewDialog').open||previewMode!=='gallery'||
       (previewRequest?.id??selected?.id)!==id)return;
    // A new image can have shifted the entire prefix while the page was in flight.
    order=galleryDisplayImages();index=order.findIndex(im=>im.id===id);
  }
  if(index<0||!order[index+direction])return;
  const request=previewRequest={id:order[index+direction].id};
  $('previewDelete').disabled=true;syncPreviewNavigation(request.id);
  try{await activateGalleryImage(request.id);}
  finally{
    if(previewRequest===request){
      previewRequest=null;
      $('previewDelete').disabled=$('previewImage').dataset.galleryId!==selected?.id;
      syncPreviewNavigation(selected?.id);
    }
  }
}
function deletePreviewImage() {
  if(previewMode==='gallery'&&!previewRequest&&!switchingImage&&$('previewImage').dataset.galleryId===selected?.id)
    deleteImage(selected.id,$('previewDelete'));
}
function bindStageBackdrops() {
  const key='stage_backdrop_mode_v1', source=$('stageBackdropSwitch');
  const stages=[$('imageStage'),$('previewViewport'),$('theaterImageStage'),$('imageCompareDialog')];
  const buttons=[];
  function apply(mode) {
    for(const stage of stages)stage.dataset.stageBackdrop=mode;
    for(const button of buttons)button.setAttribute('aria-pressed',String(button.dataset.backdrop===mode));
  }
  for(const group of document.querySelectorAll('.stage-backdrop-switch')){
    if(group!==source)group.replaceChildren(...Array.from(source.children,button=>button.cloneNode(true)));
    for(const button of group.children){
      buttons.push(button);
      button.onclick=()=>{
        const mode=button.dataset.backdrop;
        apply(mode);
        localStorage.setItem(key,mode);
      };
    }
  }
  const saved=localStorage.getItem(key);
  apply(buttons.some(button=>button.dataset.backdrop===saved)?saved:'checker');
}
function bindImagePreview() {
  bindStageBackdrops();
  $('zoomImageBtn').onclick = openImagePreview;
  const stageActions = {inpaint:'inpaintBtn', manga:'stageMangaToggleBtn', coords:'stageCoordsShortcutBtn', export:'exportBtn', copy:'copyImageFileBtn'};
  for (const [action, id] of Object.entries(stageActions)) {
    $('stageOverlayBar').querySelector(`[data-stage-action="${action}"]`).onclick = () => $(id).click();
  }
  $('mainImage').onclick = () => { if($('stageInpaintLayer').hidden)openImagePreview(); };
  $('mainImage').tabIndex = 0;
  $('mainImage').setAttribute('role', 'button');
  $('mainImage').title = '点击放大预览 · 可拖到桌面、AI 助手、「参考图」或「改图」';
  $('mainImage').draggable = !!selected&&!selected.missing&&$('stageInpaintLayer').hidden;
  $('mainImage').ondragstart = e => {
    if(!selected||selected.missing||switchingImage||!$('stageInpaintLayer').hidden){e.preventDefault();return;}
    // Strip the browser's data URL; internal tools still consume only the saved ID.
    e.dataTransfer.clearData();
    e.dataTransfer.setData(GALLERY_DRAG_MIME,selected.id);
    attachExternalImageDrag(e.dataTransfer,selected.id,selected.title);
  };
  $('mainImage').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') {e.preventDefault();$('mainImage').click();} };
  bindPreviewImage($('previewImage'));
  $('previewFit').title='适应窗口并居中 · 0';
  $('previewActual').title='原始比例 · 1';
  $('previewFit').onclick = fitImagePreview;
  $('previewActual').onclick = () => zoomImagePreview(1);
  $('previewZoomIn').onclick = () => zoomImagePreview(previewScale * 1.25);
  $('previewZoomOut').onclick = () => zoomImagePreview(previewScale / 1.25);
  $('previewPrevious').onclick = () => stepImagePreview(-1);
  $('previewNext').onclick = () => stepImagePreview(1);
  $('previewDelete').onclick = deletePreviewImage;
  const stage = $('previewViewport'),dialog = $('imagePreviewDialog');
  let panned=false,resumed=false;
  stage.addEventListener('wheel', e => {e.preventDefault();const r=stage.getBoundingClientRect();zoomImagePreview(previewScale * (e.deltaY < 0 ? 1.15 : 1/1.15),e.clientX-r.left,e.clientY-r.top);}, {passive:false});
  stage.onpointerdown=e=>{
    if(e.button!==0||previewDrag)return;
    panned=resumed=false;
    previewDrag={id:e.pointerId,x:e.clientX,y:e.clientY,left:stage.scrollLeft,top:stage.scrollTop};
    e.target.setPointerCapture(e.pointerId);
    stage.classList.add('dragging');e.preventDefault();
  };
  stage.onpointermove=e=>{
    if(previewDrag?.id!==e.pointerId)return;
    const dx=previewDrag.x-e.clientX,dy=previewDrag.y-e.clientY;
    if(Math.hypot(dx,dy)>5)panned=true;
    if(panned){stage.scrollLeft=previewDrag.left+dx;stage.scrollTop=previewDrag.top+dy;}
  };
  stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
    if(previewDrag?.id!==e.pointerId)return;
    if(e.type!=='pointerup'||Math.hypot(previewDrag.x-e.clientX,previewDrag.y-e.clientY)>5)panned=true;
    previewDrag=null;stage.classList.remove('dragging');
  };
  const resetPreview=()=>{
    panned=resumed=false;previewRequest=null;delete $('previewImage').dataset.galleryId;$('previewDelete').disabled=false;
    previewMode='gallery';previewArtist=null;$('previewDelete').hidden=false;
    previewDrag=null;stage.classList.remove('dragging');$('previewImage').removeAttribute('src');
  };
  const toggleZoom=()=>previewFit ? zoomImagePreview(1) : fitImagePreview();
  stage.onclick=e=>{
    if(previewArtist?.item.precise&&e.target!==$('previewImage')&&!panned&&!resumed){dialog.close();return;}
    if(e.target!==$('previewImage')||panned||resumed)return;
    dialog.close();
    cancelPreviewDecode?.();
    if(!e.isTrusted||!e.detail)return;

    // Keep the decoded frame, not the modal, for a second press at the same spot.
    const doublePressMs=280;
    const events=new AbortController(),options={capture:true,signal:events.signal};
    const finish=finishPreviewClick=()=>{
      events.abort();clearTimeout(timer);finishPreviewClick=null;
      if(!dialog.open)resetPreview();
    };
    const timer=setTimeout(finish,doublePressMs);
    window.addEventListener('blur',finish,{signal:events.signal});
    for(const type of ['keydown','wheel'])window.addEventListener(type,finish,options);
    window.addEventListener('pointerdown',next=>{
      if(next.button!==0||!next.isPrimary||next.pointerType!==e.pointerType||
         next.timeStamp-e.timeStamp>doublePressMs||Math.hypot(next.clientX-e.clientX,next.clientY-e.clientY)>5){
        finish();return;
      }
      // Capture the release too: the second click must not hit the editor underneath.
      next.preventDefault();next.stopImmediatePropagation();
      if(previewMode==='gallery'&&(!selected||selected.missing)){finish();return;}
      resumed=true;dialog.showModal();finish();
      stage.setPointerCapture(next.pointerId);
      if(previewMode==='gallery'&&$('previewImage').dataset.galleryId!==selected.id){
        updateImagePreview().then(()=>{
          if(dialog.open&&!previewRequest&&$('previewImage').dataset.galleryId===selected?.id)$('previewDelete').disabled=false;
        });
      }
      toggleZoom();
    },options);
  };
  dialog.addEventListener('click',e=>{
    if(e.target===dialog&&previewArtist?.item.precise)dialog.close();
  });
  // Chromium can also deliver a native dblclick after the captured second press.
  stage.ondblclick=()=>{if(dialog.open&&!panned&&!resumed)toggleZoom();};
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if(isTextEntry(e.target))return;
    if(isGalleryDeleteKey(e)){e.preventDefault();deletePreviewImage();return;}
    const actions={ArrowLeft:()=>stepImagePreview(-1),ArrowRight:()=>stepImagePreview(1),'+':()=>zoomImagePreview(previewScale*1.25),'=':()=>zoomImagePreview(previewScale*1.25),'-':()=>zoomImagePreview(previewScale/1.25),'0':fitImagePreview,'1':()=>zoomImagePreview(1)};
    if(actions[e.key]){e.preventDefault();actions[e.key]();}
  });
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    cancelPreviewDecode?.();
    if(!finishPreviewClick)resetPreview();
  });
  window.addEventListener('resize',()=>{if($('imagePreviewDialog').open&&previewFit)fitImagePreview();});
}
async function autoNameImageFromPrompt() {
  if (renamingImage || !selected) return;
  const imageId = selected.id;
  const cleanup = $('autoCleanupEmptyFolders')?.checked !== false;
  renamingImage = true;
  $('renameImageBtn').disabled = true;
  if ($('promptAutoNameBtn')) $('promptAutoNameBtn').disabled = true;
  try {
    const inputTitle=$('imageTitle').value;
    await flush();
    const updated = await api.auto_name_image_from_prompt(imageId, cleanup);
    applyNamingItem(updated,updated.renamed_roles,inputTitle);
    syncImageTitleState();
    if ((updated.auto_archived_to || updated.cleaned_folders?.length) && typeof syncAutoCleanedFolders === 'function') {
      await syncAutoCleanedFolders();
    }
    await refreshImages(true);
    let notice = '已按提示词命名：' + updated.title;
    if (updated.auto_archived_to) notice += ' · 已按首角色归入「' + updated.auto_archived_to + '」';
    toast(notice);
  } catch (error) {
    toast(error.message || String(error), true);
  } finally {
    renamingImage = false;
    $('renameImageBtn').disabled = !selected || selected.missing;
    if ($('promptAutoNameBtn')) $('promptAutoNameBtn').disabled = !selected || selected.missing;
  }
}
function syncFavoriteButton(){
  const active=!!selected?.favorite;
  $('favoriteBtn').textContent=active?'★':'☆';
  $('favoriteBtn').title=active?'取消图库收藏（保留画师串）':'收藏并将完整提示词与例图存入画师串';
  $('favoriteBtn').setAttribute('aria-pressed',String(active));
}
function paintFavorite(id,value){
  const row=images.find(im=>im.id===id);
  if(row){
    row.favorite=value;
    const card=galleryCards.get(id);
    if(card)card.favoriteRevision=++favoriteRevision;
    patchGalleryCard(row);
  }
  if(selected?.id===id){
    selected.favorite=value;
    syncFavoriteButton();
  }
}
async function toggleFavorite(){
  if(!selected)return;
  const id=selected.id;
  const result=await toggleGalleryFavorite(selected);
  if(result?.saved&&result.confirmed){
    await result.artistRefresh;
    if(selected?.id===id&&selected.favorite){
      const item=artistStyles.find(entry=>entry.source_key==='gallery:'+id);
      if(!item)toast('图库已收藏，未确认画师串同步。可右键「存入画师串（完整信息）」重试。',true);
      else if(!artistHasExample(item))toast('已收藏并存入画师串，原图缺失，未保存例图。',true);
      else if(item.category!=='my_favorites')toast('已收藏并更新「画师串 · '+artistSectionLabel(item)+'」（含完整提示词与例图）');
      else toast('已收藏并存入「画师串 · 我的收藏」（含完整提示词与例图）');
    }
  }
  if(result&&favoriteOnly)await refreshImages('view');
}
function toggleGalleryFavorite({id,favorite}){
  const value=!favorite;
  // Serialize writes only for this image. A failed earlier write cannot roll
  // back a later intent, and two failures restore the last confirmed value.
  const state=favoriteWrites.get(id)||{confirmed:favorite,version:0,pending:Promise.resolve()};
  const version=++state.version;
  state.value=value;favoriteWrites.set(id,state);
  paintFavorite(id,value);
  state.pending=state.pending.then(async()=>{
    let saved=false;
    try{
      await api.favorite(id,value);
      state.confirmed=value;saved=true;
    }catch(error){
      toast('收藏写入失败：'+(error.message||String(error)),true);
    }
    // Even a newer unstar intent keeps the artist entry saved by this write.
    const artistRefresh=saved&&value&&refreshArtistAfterGallerySave();
    if(state.version!==version)return;
    favoriteWrites.delete(id);
    paintFavorite(id,state.confirmed);
    if(saved&&$('preciseReferencePanel').open)void loadReferenceGallery();
    return {saved,confirmed:state.confirmed,artistRefresh};
  });
  return state.pending;
}
async function renameImage(silent=false) {
  if (renamingImage || !selected || selected.missing) return;
  const imageId=selected.id,name=$('imageTitle').value;
  renamingImage = true;
  $('renameImageBtn').disabled = true;
  try {
    const renamed=await api.rename_image(imageId,name);
    if(selected?.id===imageId){
      selected.title=renamed.title;selected.path=renamed.path;
      if($('imageTitle').value===name)$('imageTitle').value=selected.title;
      $('imageTitle').title=selected.path;
      syncImageTitleState();
      if(typeof setViewerNamingDrawer==='function')setViewerNamingDrawer(false);
      if($('imagePreviewDialog').open)updateImagePreview();
    }
    const row=images.find(im=>im.id===imageId);
    if(row){row.title=renamed.title;patchGalleryCard(row);}
    await refreshImages('view');
    if(!silent)toast('已更新 PNG 文件名和内嵌标题');
  } catch(error) {
    toast(error.message,true);
  } finally { renamingImage = false; $('renameImageBtn').disabled = !selected || selected.missing; }
}
function showImageImportProgress(index,total) {
  toast(`正在导入 ${index}/${total}`);
  clearTimeout(toastTimer);
}
function droppedGalleryImages(files){
  // Only pair explicitly dropped files. Never infer a local path from an untrusted filename.
  const key=file=>(file.webkitRelativePath||file.name).toLowerCase().replace(/\.[^.]+$/,'');
  const images=[],pngs=new Map(),sidecars=[];
  for(const file of files){
    if(/\.json$/i.test(file.name)){sidecars.push(file);continue;}
    const item={file};
    images.push(item);
    if(/\.png$/i.test(file.name)){
      const name=key(file);
      pngs.set(name,pngs.has(name)?null:item);
    }
  }
  for(const json of sidecars){
    const item=pngs.get(key(json));
    if(!item||item.sidecar)throw new Error('「'+json.name+'」无法唯一匹配同名 PNG，请分组拖入');
    item.sidecar=json;
  }
  return images;
}
function readDroppedFile(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(file);
  });
}
async function showImageImportFailure(message) {
  try { await refreshImages(); }
  catch(error) { message+='；图库刷新失败：'+error.message; }
  toast(message,true);
}
async function importImages() {
  let ids;
  try { ids=await api.import_images(); }
  catch(error) { return showImageImportFailure(error.message); }
  return finishImageImport(ids);
}
async function finishImageImport(ids) {
  if (!ids.length) return;
  await queueV2WorkspaceNavigation(async()=>{
    switchingImage=true;
    try {
      await revealImage(ids[ids.length-1]);
      await reuseImage();
      toast(`已导入 ${ids.length} 张`);
    } finally { switchingImage=false;refreshV2WorkspaceTabs(); }
  });
}
async function reuseImage(original = false) {
  if (workflowActive) return useWorkflowImage();
  if(!selected)return;
  const imageId=selected.id,revision=gallerySelectionRevision;
  if(await flushPendingImageDraft()===false)throw Error('画稿未保存，未载入图片');
  if(revision!==gallerySelectionRevision)return;
  await queueDocumentWrite(async()=>{
    if(revision!==gallerySelectionRevision)return;
    if(original)await api.switch_image_prompt_version(imageId,'original');
    if(revision!==gallerySelectionRevision)return;
    // Unlike browsing, explicit imports checkpoint the prior editor state.
    const next=await api.load_image_draft(imageId);
    if(revision!==gallerySelectionRevision)return;
    draft=ensurePromptCores(next);draftImageId=imageId;activeCharacter=characterViews.get(imageId)?.index??0;sourceIds={};
    restoreImageAIWorkspace();
  });
  if(revision!==gallerySelectionRevision)return;
  renderDraft();renderPresets();
  $('inspectDialog').close();
  toast('已载入图片参数');
}
function showRecord() {
  const d = composePromptCores(archivedPromptDraft(selected.snapshot));
  const pair = (positive, negative) => `<div class="record-grid"><div><div class="record-label">正面</div><div class="record-text">${escapeHTML(positive || '—')}</div></div><div><div class="record-label">负面</div><div class="record-text">${escapeHTML(negative || '—')}</div></div></div>`;
  $('inspectContent').innerHTML = `<div class="record-params">${[d.model,`${d.width} × ${d.height}`,`Steps ${d.steps}`,`Guidance ${d.scale}`,`Seed ${d.seed}`,d.sampler,d.noise_schedule,`Rescale ${d.cfg_rescale}`].map(x=>`<span>${escapeHTML(x)}</span>`).join('')}</div>${pair(d.positive,d.negative)}${d.characters.map(c=>`<div class="record-label">${escapeHTML(c.name)}</div>${pair(c.positive,c.negative)}`).join('')}<details><summary class="record-label">原始元数据</summary><pre class="record-text">${escapeHTML(JSON.stringify(selected.metadata,null,2))}</pre></details>`;
  $('inspectDialog').showModal();
}
function openAdvanced() {
  for (const id of ['width','height','cfg_rescale']) $(id).value = draft[id];
  $('advancedDialog').showModal();
  previewAdvancedCost();
}
const relayLabels={official:'官方账号',third_party:'自定义服务',shang_relay:'Shang 云端'};
let connectionMode='official';
let thirdProfileId='',thirdProfileName='',routeEpoch=0,balanceRequest=0;
function channelLabel(mode){
  return mode==='third_party'&&thirdProfileName?'🌐 自定义服务 · '+thirdProfileName:relayLabels[mode];
}
let PURE_LOCAL_WORKBENCH = true;
const SHANG_FREE_HINT='自由释放专为 GPT / Gemini / Claude 优化；当前内置 AI 走 DeepSeek 常规链路';
const shangAI={loggedIn:false,selected:false,config:null,model:'',thinking:false,
  session:0,revision:0,sending:false,saving:false,refreshing:false};
function setShangAIConfig(config){
  shangAI.config=config;
  const models=config.enabled?(config.models?.length?config.models:[config]):[];
  $('relayAiModel').innerHTML=models.map(item=>
    '<option value="'+escapeHTML(item.model)+'">'+escapeHTML(item.model_label)+'</option>').join('');
}
function shangAIUnitPrice(item,thinking){
  if(thinking&&item.thinking_price_label)return item.thinking_price_label;
  const label=item.price_label||item.unit_price_label||item.unit_price_text||item.price_text||item.pricing_label;
  if(label)return label;
  const input=item.input_yuan_per_million??item.input_price_yuan_per_million;
  const output=item.output_yuan_per_million??item.output_price_yuan_per_million;
  return input!=null&&output!=null?'每百万 Token · 输入 ¥'+input+' · 输出 ¥'+output:'';
}
function renderShangAI(){
  if(PURE_LOCAL_WORKBENCH){
    shangAI.loggedIn=false;shangAI.selected=false;
    $('relayAiCard').hidden=true;
    $('relayAiSend').hidden=true;
    $('chatSend').hidden=false;
    return;
  }
  const {loggedIn,selected,config,sending,saving,model,thinking}=shangAI;
  const busy=sending||saving||shangAI.refreshing;
  $('relayAiCard').hidden=!loggedIn;
  $('relayAiEnabled').checked=selected;
  $('relayAiEnabled').disabled=busy||(!selected&&!config?.enabled);
  $('relayAiRefresh').disabled=busy;
  $('relayAiOptions').hidden=!selected||!config?.enabled;
  // Preserve the provider's own readiness/disabled state, including when no API is configured.
  $('chatSend').hidden=selected||saving;
  $('relayAiSend').hidden=!selected&&!saving;
  $('relayAiSend').disabled=busy||!config?.enabled;
  $('relayAiSend').textContent=sending?'写词中…':'内置 AI 写入';
  $('relayAiPaid').textContent=config?'充值 '+config.ai_paid_credits+' 点':'';
  let price=shangAI.refreshing?'正在读取…':'未读取价格，请刷新',unit='';
  if(config?.enabled){
    const item=config.models?.find(m=>m.model===model)||config.models?.find(m=>m.model===config.model)||config;
    const allowed=config.thinking_allowed===true&&item.thinking_allowed!==false&&!!config.models?.length;
    const active=allowed&&thinking;
    $('relayAiModel').value=item.model;
    $('relayAiModel').disabled=busy||!(config.models?.length>1);
    $('relayAiThinking').checked=active;
    $('relayAiThinking').disabled=busy||!allowed;
    $('relayAiThinking').title=allowed?'深度思考可能增加耗时和点数':'当前服务或模型不支持深度思考';
    const field=active?'thinking_typical_range_credits':'typical_range_credits';
    const range=item[field]??(item.model===config.model?config[field]:null);
    const points=Array.isArray(range)?range.join('~'):range&&typeof range==='object'?range.min+'~'+range.max:range;
    price=[item.period_label||config.period_label,points!=null?'预计 '+points+' 点/次':'以实时报价为准'].filter(Boolean).join(' ');
    unit=shangAIUnitPrice(item,active);
    if(!unit&&item.model===config.model)unit=shangAIUnitPrice(config,active);
    if(config.ai_paid_credits<(item.min_credits??config.min_credits))price+=' · 赠点不可用，请充值或切换自有 API';
  }else if(config)price='暂未开放，请使用自有 API';
  $('relayAiPrice').textContent=price;
  $('relayAiUnitPrice').textContent=unit;
  $('relayAiUnitPrice').hidden=!selected||!unit;
}
async function refreshShangAI(){
  const revision=++shangAI.revision;
  shangAI.refreshing=true;
  renderShangAI();
  try{
    const config=await api.relay_ai_config();
    if(revision!==shangAI.revision)return;
    setShangAIConfig(config);
  }catch(error){
    if(revision===shangAI.revision)chatStatus('内置 AI 价格刷新失败：'+error.message,true);
  }finally{
    if(revision===shangAI.revision){shangAI.refreshing=false;renderShangAI();}
  }
}
function shangAILogin(loggedIn){
  if(PURE_LOCAL_WORKBENCH){shangAI.loggedIn=false;shangAI.selected=false;renderShangAI();return;}
  ++shangAI.session;
  ++shangAI.revision;
  shangAI.loggedIn=loggedIn;
  shangAI.refreshing=false;
  shangAI.config=null;
  if(!loggedIn)shangAI.selected=false;
  renderShangAI();
  if(loggedIn)void refreshShangAI();
}
function showShangBilling({billing,model_label,thinking},session){
  if(session!==shangAI.session)return;
  const {charged_credits,estimated_yuan,paid_balance_after}=billing;
  const mode=model_label+' · 思考'+(thinking?'开':'关');
  toast('本次内置 AI（'+mode+'）消耗 '+charged_credits+' 点（约 ¥'+Number(estimated_yuan).toFixed(3)+'）· 充值余额 '+paid_balance_after+' 点');
  if(shangAI.config){
    shangAI.config.ai_paid_credits=paid_balance_after;
    renderShangAI();
  }
  // The header includes gifts, less reservations. Never substitute the principal balance.
  if(connectionMode==='shang_relay')void refreshBalance().catch(error=>{
    $('relayAiPrice').textContent='顶栏余额刷新失败：'+error.message;
  });
}
async function sendShangPrompt(){
  if(!shangAI.selected||$('relayAiSend').disabled)return;
  const input=$('chatInput'),text=input.value,message=v2AIMessage(text),revision=chatInputRevision,session=shangAI.session;
  if(!message.trim()){input.focus();return;}
  if(switchingImage||chatActionsBusy()){chatStatus('请等当前工作区加载完成再发送');return;}
  const key=aiAttachmentScope().key;
  if(aiAttachments.length||aiAttachmentPending.has(key)||chatReferenceDrafts.get(key)?.length||
     $('chatUseCurrentImage').checked||($('aiUseEditSourceToggle').checked&&aiActiveEdit()?.source)){
    chatStatus('内置 AI 仅支持文字写词和优化，图片、附件请切换自有 API',true);
    return;
  }
  let request,failure;
  const model=$('relayAiModel').value,thinking=$('relayAiThinking').checked,pure=isPureChat();
  shangAI.sending=true;
  renderShangAI();
  try{
    const target=captureChatTarget(),context=chatContext(),filterSettings=effectiveSendFilter(sendFilter);
    const protectionSource=target.scene?clone({positive:target.scene.positive,negative:target.scene.negative,characters:target.scene.actions}):clone(draft);
    if(aiChatMode==='strict')protectionSource.strictTurn=true;
    // A hosted task has no workspace model to pin when the user switches documents.
    request=beginAIRequest({pid:currentAI(),model:''},pure?'pure_chat':'prompt',{target,context,filterSettings,protectionSource,
      message,instructionText:message,chat_mode:aiChatMode});
    resetV2AIModes();
    failureAutoSeen.add(failureAnalysisKey(request.activity));
    chatStatus(pure?SHANG_FREE_HINT+'，正在写词…':'Shang 内置 AI 正在写词…');
    await flushDirtyDraft();
    if(request.conversationDeleted)throw Error('原对话已删除，未发送');
    if(session!==shangAI.session||!shangAI.selected)throw Error('内置 AI 连接已变更，未发送');
    request.dispatched=true;
    const reply=await api.ai_ask(request.pid,message,model,context,{thinking},[],request.id,null,target.draft,filterSettings,
      request.cid,null,request.workspaceId,null,null,null,null,pure,request.chat_mode,null,true);
    showShangBilling(reply,session);
    if(reply.error)throw Error(reply.error);
    request.result=reply.prompts;
    if(pure)request.text=reply.prompts.reply||chatOutputText(reply.prompts);
    request.applying=true;
    const applied=await applyChatTargetResult(reply.prompts,target,filterSettings,protectionSource,request);
    if(applied)notifyActiveFlowApplied(request);
    recordAIApply(request,applied,applied?'已填入对应任务':'原任务已编辑，结果已保留');
    const visible=!chatPendingRestore&&key===aiAttachmentScope().key;
    if(visible?revision===chatInputRevision&&input.value===text:chatInputDrafts.get(key)===text){
      if(visible)input.value='';
      chatInputDrafts.delete(key);chatEditedDrafts.delete(key);
    }
    if(aiSelectedRequestId===request.id)chatStatus(request.message,false,request.viewCleanup);
  }catch(error){
    failure=error;
    if(request?.result&&!request.applied)recordAIApply(request,false,error.message);
    if(!request||aiSelectedRequestId===request.id)chatStatus(error.message,true);
  }finally{
    shangAI.sending=false;
    renderShangAI();
    if(request)endAIRequest(request,failure);
  }
}
async function saveShangAIOptions(event){
  const {session,model,thinking}=shangAI;
  shangAI.saving=true;
  // An empty preference follows the provider default until the user picks a model.
  if(event.target===$('relayAiModel')||model)shangAI.model=$('relayAiModel').value;
  shangAI.thinking=$('relayAiThinking').checked;
  renderShangAI();
  try{
    const saved=await api.set_shang_hosted_ai_options(shangAI.model,$('relayAiThinking').checked);
    if(session!==shangAI.session)return;
    shangAI.model=saved.model;
    shangAI.thinking=saved.thinking;
    setShangAIConfig(saved.config);
  }catch(error){
    if(session===shangAI.session){
      Object.assign(shangAI,{model,thinking});
      chatStatus(error.message,true);
    }
  }finally{shangAI.saving=false;renderShangAI();}
}
function bindShangAI(initial){
  if(document.body.classList.contains('remote-web-client')||!api.relay_ai_config)return;
  shangAI.selected=initial.shang_hosted_ai;
  shangAI.model=initial.shang_hosted_ai_model;
  shangAI.thinking=initial.shang_hosted_ai_thinking;
  shangAILogin(initial.shang_logged_in);
  $('relayAiEnabled').onchange=async event=>{
    shangAI.saving=true;
    const enabled=event.target.checked,session=shangAI.session;
    renderShangAI();
    try{
      const selected=await api.set_shang_hosted_ai(enabled);
      if(session!==shangAI.session)return;
      shangAI.selected=selected;
      if(selected)await refreshShangAI();
    }catch(error){chatStatus(error.message,true);}
    finally{shangAI.saving=false;renderShangAI();}
  };
  $('relayAiModel').onchange=$('relayAiThinking').onchange=saveShangAIOptions;
  $('relayAiRefresh').onclick=refreshShangAI;
  $('relayAiSend').onclick=sendShangPrompt;
  $('chatInput').addEventListener('keydown',event=>{
    if(!(shangAI.selected||shangAI.saving)||!isChatSendKey(event))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(!event.repeat)void sendShangPrompt();
  },true);
}
function buildRelayQuotaBarsHTML(account, includePortalBtn=false){
  const m=account?.mode==='shang_relay'&&account.membership?.active&&account.membership.seat_v5_cap>0?account.membership:null;
  if(!m){
    const pts=escapeHTML(String(account?.anlas??0));
    const aiPts=escapeHTML(String(account?.ai_paid_credits??0));
    return '<div class="aqp-head"><strong>Shang 云端钱包</strong><span>按量点数</span></div>'+
      '<div class="aqp-row"><span>可用绘图积分</span><b>'+pts+' 积分</b></div>'+
      '<div class="aqp-row"><span>内置写词本金</span><b>'+aiPts+' 积分</b></div>'+
      '<small class="aqp-sub">积分永久不过期 · 支持微信 / 支付宝充值</small>'+
      (includePortalBtn?'<button type="button" class="aqp-portal-btn" data-quick-portal="quota-center">免密进官网充值 / 开月卡 ↗</button>':'');
  }
  const v5Cap=Number(m.seat_v5_cap)||0;
  const v5Left=Math.floor((Number(m.seat_v5_balance_hundredths)||0)/100);
  const v5Pct=v5Cap?Math.max(0,Math.min(100,Math.round(v5Left*100/v5Cap))):0;
  const stdCap=Number(m.standard_24h)||0;
  const stdLeft=Number(m.standard_24h_remaining??stdCap);
  const stdPct=stdCap?Math.max(0,Math.min(100,Math.round(stdLeft*100/stdCap))):0;
  const anlasCap=Number(m.seat_anlas_total)||0;
  const anlasLeft=Number(m.seat_anlas_remaining??0);
  const anlasPct=anlasCap?Math.max(0,Math.min(100,Math.round(anlasLeft*100/anlasCap))):0;
  const tierName=(m.name||m.plan_name||'月度会员').replace(/^Shang 图像工作台\s*·\s*/,'');
  return '<div class="aqp-head"><strong>'+escapeHTML(tierName)+'</strong><span>余 '+escapeHTML(String(m.remaining_days??'—'))+' 天</span></div>'+
    '<div class="aqp-row"><span>V5 体力</span><b>'+v5Left+' / '+v5Cap+' 张</b></div>'+
    '<div class="aqp-bar"><i style="width:'+v5Pct+'%"></i></div>'+
    '<small class="aqp-sub">每天自动涨 '+(Number(m.seat_v5_refill)||0)+' 张</small>'+
    (stdCap?'<div class="aqp-row"><span>V4.5 今日</span><b>'+stdLeft+' / '+stdCap+' 张</b></div><div class="aqp-bar"><i style="width:'+stdPct+'%"></i></div>':'')+
    '<div class="aqp-row"><span>改图额度</span><b>'+anlasLeft+' / '+anlasCap+' 改图点</b></div>'+
    '<div class="aqp-bar"><i style="width:'+anlasPct+'%"></i></div>'+
    '<small class="aqp-sub">约可垫 '+Math.floor(anlasLeft/5)+' 张参考图 · 钱包 '+escapeHTML(String(account.anlas??0))+' 积分</small>'+
    (includePortalBtn?'<button type="button" class="aqp-portal-btn" data-quick-portal="quota-center">免密进官网额度中心 ↗</button>':'');
}
let relayPortalWatchUntil=0,relayLastFocusRefresh=0;
function markRelayPortalVisit(){relayPortalWatchUntil=Date.now()+20*60*1000;}
function renderRelaySeatPopover(account){
  let card=$('accountQuotaPopover');
  const valid=account?.mode==='shang_relay';
  if(!valid){if(card)card.hidden=true;return;}
  if(!card){
    const btn=$('accountBtn');
    if(!btn?.parentElement?.append)return;
    card=document.createElement('aside');
    card.id='accountQuotaPopover';
    card.className='account-quota-popover';
    card.setAttribute('aria-label','Shang 云端实时额度');
    card.hidden=true;
    btn.parentElement.append(card);
    let hideTimer=null;
    const show=()=>{clearTimeout(hideTimer);if(accountInfo?.mode==='shang_relay')card.hidden=false;};
    const hide=()=>{clearTimeout(hideTimer);hideTimer=setTimeout(()=>{card.hidden=true;},180);};
    btn.addEventListener('mouseenter',show);btn.addEventListener('mouseleave',hide);
    card.addEventListener('mouseenter',show);card.addEventListener('mouseleave',hide);
    card.addEventListener('click',event=>{
      const trigger=event.target.closest('[data-quick-portal]');
      if(!trigger)return;
      card.hidden=true;
      markRelayPortalVisit();
      void api.relay('open_pricing',{anchor:trigger.dataset.quickPortal}).catch(toastFailure);
    });
  }
  card.innerHTML=buildRelayQuotaBarsHTML(account,true);
}
function showRelayWallet(account){
  const member=account.membership,badge=$('relayWallet').querySelector('[data-membership]'),daily=$('relayDaily');
  const label=typeof member==='string'?member:
    member?.active===false?'':member?.plan_name||member?.name||(member?.active?'会员':'');
  badge.textContent=label;
  badge.hidden=!label;
  $('relayBalance').textContent=account.anlas;
  $('relayAiPrincipal').textContent=account.ai_paid_credits;
  if(account.ai_hosted_enabled!==true||account.ai_paid_credits<=0)$('relayEnableDeepSeek').hidden=true;
  if(shangAI.config){
    shangAI.config.ai_paid_credits=account.ai_paid_credits;
    if(!account.ai_hosted_enabled)shangAI.config.enabled=false;
    renderShangAI();
  }
  daily.textContent=(account.daily_remaining??'—')+' / '+(account.daily_credit_limit??'—');
  daily.parentElement.hidden=account.daily_remaining==null&&account.daily_credit_limit==null;
  const walletBox=$('relayWallet');
  if(walletBox&&typeof walletBox.append==='function'){
    let prog=$('relaySeatProgress');
    const hasSeat=account?.mode==='shang_relay'&&account.membership?.active&&account.membership.seat_v5_cap>0;
    if(hasSeat){
      if(!prog){
        prog=document.createElement('div');
        prog.id='relaySeatProgress';
        prog.className='relay-seat-progress';
        walletBox.append(prog);
      }
      prog.hidden=false;
      prog.innerHTML=buildRelayQuotaBarsHTML(account,false);
    }else if(prog){
      prog.hidden=true;
    }
  }
  renderRelaySeatPopover(account);
  return label;
}
function setAccount(account) {
  const names = {0:'Paper',1:'Tablet',2:'Scroll',3:'Opus'};
  const mode=account.mode||'official';
  if(routeEpoch&&mode!==connectionMode)return;
  if(mode==='third_party'&&thirdProfileId&&account.profile_id!==thirdProfileId)return;
  if(mode==='third_party'&&account.profile_name)thirdProfileName=account.profile_name;
  accountInfo = account;
  connectionMode=mode;
  const unit=mode==='shang_relay'?'积分':account.balance_unit==='credits'?'尚积分':'Anlas';
  const amount=account.balance_unknown?(unit==='尚积分'?'尚积分余额未知':'余额未知'):account.anlas+' '+unit;
  const channel=channelLabel(mode)+(mode==='official'?' '+names[account.tier]:'');
  const seatM=mode==='shang_relay'&&account.membership?.active&&account.membership.seat_v5_cap>0?account.membership:null;
  const seatTag=seatM?'<span class="seat-mini-tag">V5 '+Math.floor((Number(seatM.seat_v5_balance_hundredths)||0)/100)+'张</span>':'';
  $('accountLabel').innerHTML=escapeHTML(channel)+'<span> · </span><b>'+escapeHTML(amount)+'</b>'+seatTag;
  $('accountBtn').title=channel+' · '+amount;
  if(mode==='shang_relay'){
    const label=showRelayWallet(account),daily=$('relayDaily');
    if(label)$('accountBtn').title+=' · '+label;
    if(seatM)$('accountBtn').title+=' · V5 '+Math.floor((Number(seatM.seat_v5_balance_hundredths)||0)/100)+'/'+seatM.seat_v5_cap+'张 · 改图点 '+seatM.seat_anlas_remaining;
    if(!daily.parentElement.hidden)$('accountBtn').title+=' · 今日剩余 '+daily.textContent;
  }else{
    renderRelaySeatPopover(null);
  }
  $('accountBtn').classList.add('connected');
  $('freePreset').hidden = mode!=='official'||account.official_free_entitlement===false||!!imageEdit ||
    !(account.active && account.tier >= 3) || preciseReferences().some(reference=>reference.enabled);
}
function costDraft(job, workspace) {
  const {model,width,height,steps,count,precise_references}=job;
  const copy={model,width,height,steps,count,precise_references};
  if(job===draft&&imageEdit&&imageEdit.mode!=='director')copy.image_edit=imageEditParameters();
  else if(job.image_edit)copy.image_edit=job.image_edit;
  if(workspace.startsWith('image:'))alignGenerationSize(copy);
  return copy;
}
function costKey(job, workspace) {
  const {model,width,height,steps,image_edit}=costDraft(job,workspace);
  const active=preciseReferences(job).filter(ref=>ref.enabled),canonical=canonicalImageModel(model);
  return JSON.stringify([workspace,canonical,width,height,steps,new Set(active.map(ref=>ref.id)).size,
    canonical.startsWith('nai-diffusion-4-5-')&&active.some(ref=>ref.type==='outfit'),image_edit?.mode,image_edit?.strength]);
}
function renderCost(quote) {
  displayedCost = quote.known ? {key:costKey(draft,editorAIWorkspace()), unit:quote.per_image, total:quote.total, count:quote.count} : null;
  $('costPanel').classList.toggle('paid', quote.known && quote.total > 0);
  if (!quote.known) {
    $('costTotal').textContent = '连接后显示预计点数';
    $('costDetail').textContent = '模型 · 尺寸 · Steps · 张数联动';
    $('costBalance').textContent = '';
    $('freePreset').hidden = true;
    return;
  }
  setAccount(quote.account);
  $('costTotal').textContent = `预计 ${quote.total} 点 · ${quote.count} 张`;
  $('costDetail').textContent = `${quote.per_image} 点/张 · ${quote.reason}`;
  const usage = quote.account.usage;
  const allowance = connectionMode==='official' && !imageEdit && quote.model.startsWith('nai-diffusion-5-') && usage !== null
    ? ` · V5 额度 ${usage.percent}%${usage.purchasedPercent ? ` + ${usage.purchasedPercent}%` : ''}` : '';
  $('costBalance').textContent = quote.account.balance_unknown?'自定义服务未提供余额，按实际用量结算':
    quote.account.balance_unit==='credits'&&connectionMode==='third_party'?'余额 '+quote.balance+' 尚积分 · 以服务商结算为准':
    `余额 ${quote.balance} → 预计剩余 ${quote.after}${quote.affordable ? '' : ' · 点数不足'}${allowance}`;
}
async function updateDisplayedCost(serial) {
  if(imageEdit?.mode==='director')return updateDirectorCost(serial);
  const workspace=editorAIWorkspace(),job=costDraft(draft,workspace),account=accountInfo;
  job.precise_references=clone(preciseReferences(draft));
  const quote=await api.quote_cost(job,false);
  if(serial===costSerial&&account===accountInfo&&job.count===draft.count&&costKey(job,workspace)===costKey(draft,editorAIWorkspace())){
    renderCost(quote);
    scheduledCost={key:costKey(job,workspace),count:job.count,account:accountInfo};
  }
}
function scheduleCost() {
  if(workflowActive)$('mangaFrameInfo').textContent=$('model').selectedOptions[0].textContent+' · '+draft.width+' × '+draft.height;
  if(imageEdit?.mode==='director'){
    clearTimeout(costTimer);
    scheduledCost=displayedCost=null;
    return updateDirectorCost(++costSerial);
  }
  const key=costKey(draft,editorAIWorkspace()),count=draft.count;
  if(scheduledCost?.key===key&&scheduledCost.count===count&&scheduledCost.account===accountInfo)return;
  clearTimeout(costTimer);
  scheduledCost={key,count,account:accountInfo};
  if(imageEdit){
    $('costTotal').textContent='正在估算改图点数…';
    $('costDetail').textContent='改图按张计点，不使用 Opus 免费额度';
    $('costBalance').textContent='';
    $('freePreset').hidden=true;
  }
  if(displayedCost&&displayedCost.key!==key)displayedCost=null;
  const serial = ++costSerial;
  costTimer = setTimeout(async () => {
    if(serial!==costSerial)return;
    try {
      await updateDisplayedCost(serial);
    } catch (error) {
      if (serial === costSerial) {
        scheduledCost=null;
        displayedCost = null;
        $('costTotal').textContent = error.message;
        $('costDetail').textContent = '';
        $('costBalance').textContent = '';
      }
    }
  }, 150);
}
async function refreshBalance() {
  const request=++balanceRequest;
  $('refreshBalance').disabled = true;
  clearTimeout(costTimer);++costSerial;scheduledCost=null;
  try {
    const account=await api.account();
    if(request!==balanceRequest)return;
    setAccount(account);
  } catch (error) {
    if(request!==balanceRequest)return;
    accountInfo = null;
    $('accountBtn').classList.remove('connected');
    $('accountBtn').title=$('accountLabel').textContent=channelLabel(connectionMode)+' · 连接失败';
    renderCost({known:false});
    throw error;
  } finally { if(request===balanceRequest)$('refreshBalance').disabled = false; }
  // A price error does not invalidate a successful account refresh.
  scheduleCost();
}
async function previewAdvancedCost() {
  const serial = ++advancedCostSerial;
  const candidate = {...costDraft(draft,editorAIWorkspace()), width:Number($('width').value), height:Number($('height').value)};
  try {
    const quote = await api.quote_cost(candidate, false);
    if (serial === advancedCostSerial) $('advancedCost').textContent = quote.known
      ? `预计 ${quote.per_image} 点/张 · ${quote.total} 点/${quote.count} 张 · ${quote.reason}`
      : '连接账号后显示预计点数';
  } catch (error) { if (serial === advancedCostSerial) $('advancedCost').textContent = error.message; }
}
async function showStepCosts() {
  const job = costDraft(draft,editorAIWorkspace());
  const rows = await api.cost_steps(job);
  $('stepCostContext').textContent = `${$('model').selectedOptions[0].textContent} · ${job.width} × ${job.height} · ${job.count} 张`;
  $('stepCosts').innerHTML = rows.map(q => `<button data-steps="${q.steps}" class="step-cost ${q.steps === Number(job.steps) ? 'active' : ''}"><strong>${q.steps} Steps</strong><span>${q.known ? `${q.per_image} 点/张 · ${q.total} 点` : '未连接'}</span></button>`).join('');
  $('stepCostDialog').showModal();
}
async function useFreePreset() {
  if (imageEdit) return toast('改图始终计点，退出改图后可使用 Opus 0 点设置');
  if (preciseReferences().some(reference=>reference.enabled)) { toast('精确参考会计点；停用参考后可使用 Opus 0 点设置'); return; }
  if (draft.characters.length > 6) { toast('V4.5 最多 6 个角色，请先移出多余角色'); return; }
  await checkpoint('应用 Opus 0 点设置前');
  draft.model = draft.model.endsWith('-curated') ? 'nai-diffusion-4-5-curated' : 'nai-diffusion-4-5-full';
  [draft.width,draft.height] = draft.width === draft.height ? [1024,1024] : draft.width > draft.height ? [1216,832] : [832,1216];
  draft.steps = 28;
  renderDraft(); persist(); toast('V4.5 · 标准画幅 · 28 Steps');
}
function recoveryLabel(state){
  return state==='result_downloaded'?'重试保存':'继续领取';
}
function rememberFailedFrames(task,frames,recovery){
  const id=recovery?++generationJobSerial:task.id;
  failedGenerationJobs.set(id,{id,imageId:task.imageId,editPixels:task.editPixels,manga:task.manga,
    sourceWorkspace:task.sourceWorkspace,sourceLocalFilter:clone(task.sourceLocalFilter),job:clone(task.job),
    filter:clone(task.filter),folder:task.folder,generateFrame:task.generateFrame,frames,inFlight:false,
    relayKey:recovery?.relay_key,recovery:recovery?.recovery});
}
async function resumeRelayResult(key){
  const task=[...failedGenerationJobs.values()].find(item=>item.relayKey===key);
  if(task){task.inFlight=true;renderFailedGenerationJobs();}
  try{
    const result=await api.relay('resume',{key});
    if(result.status!=='archived'){
      if(task&&result.recovery)task.recovery=result.recovery;
      throw Error(result.message||'已取消领取，未重新提交');
    }
    if(task)failedGenerationJobs.delete(task.id);
    invalidateGalleryImages(result.ids);
    await Promise.all([refreshImages(),refreshBalance()]).catch(error=>toast('已入库，刷新失败：'+error.message,true));
    return result.message;
  }finally{
    if(task){task.inFlight=false;renderFailedGenerationJobs();}
  }
}
function renderFailedGenerationJobs() {
  const tasks=[...failedGenerationJobs.values()];
  $('failedGenerationJobs').hidden=!tasks.length;
  $('failedGenerationJobs').innerHTML=tasks.map(task=>{
    const disabled=task.inFlight?'disabled':'';
    const resume=task.relayKey?`<button class="accent-btn" data-claim-generation="${task.id}" ${disabled}>${recoveryLabel(task.recovery)}</button>`:'';
    return `<div class="generation-failed-row"><span>任务 ${task.id} · 未保存 ${task.frames.length} 张</span>${resume}<button class="text-btn" data-retry-generation="${task.id}" ${disabled}>${resume?'重新付费生成':'重试失败'}</button><button class="text-btn" data-dismiss-generation="${task.id}" ${disabled}>忽略</button></div>`;
  }).join('');
}
async function openGenerationRetry(id) {
  if(generationRetryTarget)return;
  const task=failedGenerationJobs.get(id);
  if(!task||task.inFlight)return;
  if(!$('accountBtn').classList.contains('connected')){$('accountDialog').showModal();return;}
  const target={task,maxCost:null};generationRetryTarget=target;
  $('generationRetryConfirm').disabled=true;
  $('generationRetryStatus').textContent='正在读取重试点数…';
  $('generationRetryDialog').showModal();
  try{
    const quote=await api.quote_cost({...clone(task.job),count:task.frames.length},true);
    if(generationRetryTarget!==target)return;
    setAccount(quote.account);target.maxCost=quote.per_image;
    const warning=task.relayKey?'原任务可免费'+recoveryLabel(task.recovery)+'。此操作会重新付费生成。':'';
    $('generationRetryStatus').textContent=warning+`仅重试任务 ${task.id} 未保存的 ${task.frames.length} 张，保留原提示词和 Seed。当前连接预计额外 ${quote.total} 点${quote.affordable?'':'，余额不足'}。`;
    $('generationRetryConfirm').disabled=!quote.affordable;
  }catch(error){if(generationRetryTarget===target)$('generationRetryStatus').textContent=error.message;}
}
async function confirmGenerationRetry() {
  if(!generationRetryTarget||!$('generationRetryDialog').open||$('generationRetryConfirm').disabled)return;
  const {task:before,maxCost}=generationRetryTarget;
  generationRetryTarget=null;$('generationRetryDialog').close();
  before.inFlight=true;renderFailedGenerationJobs();
  const task={id:++generationJobSerial,imageId:before.imageId,editPixels:before.editPixels,manga:before.manga,sourceWorkspace:before.sourceWorkspace,sourceLocalFilter:clone(before.sourceLocalFilter),job:clone(before.job),filter:clone(before.filter),folder:before.folder,
    ...(before.generateFrame?{generateFrame:before.generateFrame,characterSortOptions:null}:{}),frames:before.frames.map(clone),count:before.frames.length,started:0,completed:0,cancelled:false,pending:new Set(),states:{},failed:[],maxCost};
  try{return await runGenerationTask(task,false);}
  finally{
    if(task.started&&!before.relayKey)failedGenerationJobs.delete(before.id);else before.inFlight=false;
    renderFailedGenerationJobs();
  }
}
// Upscale and director jobs use the same queue, but finish outside runGenerationTask.
// Match results by request ID, never by whichever image is currently selected.
const generationNotices=new Map();
function syncGenerationNotices(jobs,message){
  if(!window.taskNotify)return;
  for(const task of jobs){
    if(task.continuous||Object.hasOwn(task,'mangaJobId'))continue;
    const name=task.upscaleSource?'放大':task.directorRequest?'导演工具':task.job.image_edit?'改图':'跑图';
    const next=Math.min(task.completed+1,task.count);
    const title=`🎨 正在${name==='导演工具'?'使用':''}${name} (${next}/${task.count})`;
    const stages=Object.values(task.states).map(state=>state.status);
    const stage=task.cancelled?'正在停止':task.completed===task.count?'已保存 · 正在收尾':
      stages.includes('retrying')?'等待重试':stages.includes('running')?'生成中':task.pending.size?'排队中':'准备中';
    const detail=`NovelAI · ${stage} · 已保存 ${task.completed} 张`;
    const active=generationNotices.get(task);
    if(active)active.handle.update(title,detail);
    else generationNotices.set(task,{name,handle:window.taskNotify.start(title,detail)});
  }
  for(const [task,{name,handle}] of generationNotices){
    if(generationJobs.has(task.id))continue;
    generationNotices.delete(task);
    const id=task.resultIds?.at(-1),view=id?()=>viewTaskImage(id):null;
    if(task.generationError||(!task.completed&&!task.cancelled&&!message.includes('已取消'))){
      handle.fail('❌ '+name+'失败',task.generationError||message,view);
    }else if(!task.completed)handle.dismiss();
    else{
      const suffix=task.completed<task.count?' · 已停止':'';
      handle.done(`✅ ${name}完成 · 共 ${task.completed} 张${suffix}`,id?'查看新图 ↗':message,view);
    }
  }
}
let renderedGenerationTasks='';
function renderGenerationJobs(message = '') {
  const jobs = [...generationJobs.values()];
  syncGenerationNotices(jobs,message);
  generating = jobs.length > 0;
  $('generateBtn').disabled = false;
  $('accountBtn').disabled = generating;
  $('connectBtn').disabled = generating;
  $('stopBtn').hidden = !jobs.some(task => !task.continuous && !task.cancelled && (task.pending.size || task.started < task.count));
  if (generating) {
    const completed = jobs.reduce((sum, task) => sum + task.completed, 0);
    const total = jobs.reduce((sum, task) => sum + task.count, 0);
    const states=jobs.flatMap(task=>[...task.pending].map(id=>task.states[id]?.status||'queued'));
    const running=states.filter(s=>s==='running').length,retrying=states.filter(s=>s==='retrying').length,queued=states.filter(s=>s==='queued').length;
    const progress=[running?'生成 '+running:'',queued?'等待 '+queued:'',retrying?'并发锁等待重试 '+retrying:'',generationStatusError].filter(Boolean).join(' · ');
    const text=`后台 ${jobs.length} 组 · 已保存 ${completed} / ${total} 张${progress?' · '+progress:''}`;
    if($('generationStatus').textContent!==text)$('generationStatus').textContent=text;
  } else if (message) $('generationStatus').textContent = message;
  const tasks=jobs.filter(job=>!job.cancelled||job.pending.size).map(job=>job.id).join(',');
  if(tasks!==renderedGenerationTasks||message){
    renderedGenerationTasks=tasks;
    renderFailedGenerationJobs();
    refreshGalleryTaskOrder();
    refreshV2WorkspaceTabs();
  }
}
async function refreshGenerationStatus() {
  const ids=[...generationJobs.values()].flatMap(task=>[...task.pending]);
  if(!ids.length)return;
  const states=await api.generation_status(ids);
  let changed=!!generationStatusError;
  for(const task of generationJobs.values())for(const id of task.pending){
    if(!states[id])continue;
    if(task.states[id]?.status!==states[id].status)changed=true;
    task.states[id]=states[id];
  }
  generationStatusError='';
  if(changed)renderGenerationJobs();
}
function watchGenerationStatus() {
  if(generationStatusTimer!==null||generationStatusPolling||![...generationJobs.values()].some(task=>task.pending.size))return;
  generationStatusTimer=setTimeout(async()=>{
    generationStatusTimer=null;generationStatusPolling=true;
    try{await refreshGenerationStatus();}
    catch(error){
      const message='状态读取失败：'+(error.message||String(error));
      if(generationStatusError!==message&&[...generationJobs.values()].some(task=>task.pending.size)){
        generationStatusError=message;renderGenerationJobs();
      }
    }
    finally{generationStatusPolling=false;watchGenerationStatus();}
  },600);
}
async function stopGenerationJobs(includeSequences=true) {
  const tasks=[...generationJobs.values()].filter(task=>includeSequences||!task.continuous);
  const ids=tasks.flatMap(task=>[...task.pending]);
  const stops=[...continuousViews.values()].filter(view=>includeSequences&&view.busy).map(view=>{
    const run=view.pendingRun||view.run,id=run?.id;
    return {label:sequenceMeta(view.mode).label+(id?' '+id:''),stop:()=>stopContinuousGeneration(view,run,id)};
  });
  for(const task of tasks)task.cancelled=true;
  for(const task of tasks)if(task.review)stops.push({label:'AI 审核',stop:()=>cancelTaskReviews(task)});
  if(ids.length)stops.push({label:'待发请求',stop:()=>api.cancel_generation(ids)});
  renderGenerationJobs();
  const results=await Promise.allSettled(stops.map(async item=>item.stop()));
  const errors=results.flatMap((result,i)=>result.status==='rejected'
    ? [stops[i].label+'：'+(result.reason.message||String(result.reason))] : []);
  if(errors.length)toast('取消等待失败：'+errors.join('；'),true);
}
let lastManualGeneration;
function registerManualGeneration(task){
  // Compare the user's inputs, not the random seeds assigned to individual frames.
  const key=JSON.stringify([task.job,task.imageId,task.filter,task.folder,task.manga,task.sourceWorkspace,connectionMode]);
  const now=Date.now(),previous=lastManualGeneration;
  if(previous&&previous.key===key&&previous.image===task.editPixels?.image&&previous.mask===task.editPixels?.mask&&
     (previous.registering||now-previous.time<700))return false;
  task.registration=lastManualGeneration={key,time:now,registering:true,image:task.editPixels?.image,mask:task.editPixels?.mask};
  return true;
}
async function generate(customCount = null) {
  if(draftCreation)await draftCreation;
  if(lineageBrowserOpen)return;
  if ($('coreExportDialog').open || $('accountDialog').open) return;
  if(imagePromptVersionBusy||switchingImage){toast('提示词切换完成后再生成');return;}
  if (!$('accountBtn').classList.contains('connected')) { $('accountDialog').showModal(); return; }
  if(imageEdit?.mode==='director')return confirmDirectorTool();
  if(imageEdit?.mode==='infill'&&imageEdit.paint?.ready){
    const paint=imageEdit.paint;
    await paint.ready;
    if(imageEdit?.mode!=='infill'||imageEdit.paint!==paint)return;
  }
  const count = Number(customCount === null ? draft.count : customCount);
  if (!Number.isInteger(count) || count < 1 || count > 50) { toast('张数范围 1–50'); return; }
  if (workflowActive) syncWorkflowDraft();
  if((imageEdit||editLoading)&&!imageEditReady())return;
  const job={...clone(draft),count,advanced_prompts_enabled:advancedPromptsActive()};
  if(imageEdit)job.image_edit=imageEditParameters();
  const task = {imageId:workflowActive?null:draftImageId, ...captureWorkspaceSendFilter(), job, filter:effectiveSendFilter(),
    folder:archiveFolder, count, started:0, completed:0, cancelled:false,pending:new Set(),states:{},failed:[]};
  if($('mangaAssistEnabled').checked)task.manga=activeMangaContext(job);
  if(imageEdit)captureImageEdit(task);
  if(!registerManualGeneration(task))return toast('相同任务刚刚已登记，稍后可再次追加');
  task.id=++generationJobSerial;
  task.frames=Array.from({length:count},(_,index)=>{
    const frame=clone(job);frame.count=1;
    frame.seed=String(job.seed).trim()===''?crypto.getRandomValues(new Uint32Array(1))[0]:(Number(job.seed)+index)>>>0;
    return frame;
  });
  try{return await runGenerationTask(task,true);}
  finally{
    if(lastManualGeneration===task.registration){
      if(!task.started||Date.now()-task.registration.time>=700)lastManualGeneration=null;
      else setTimeout(()=>{if(lastManualGeneration===task.registration)lastManualGeneration=null;},700);
    }
  }
}
function generationSavedText(task) {
  return `已保存 ${task.completed} 张`+(task.balanceError?'，余额刷新失败：'+task.balanceError:'');
}
async function runGenerationTask(task,saveDraft) {
  // The board shares the generation queue, not the editor's archive preference.
  // Consume the dispatch-only field before quoting, retry capture or submission.
  if(Object.hasOwn(task,'mangaJobId')){
    task.folder=task.job.mangaArchiveKind==='page'?'漫画/成品页':'漫画/分镜素材';
    delete task.job.mangaArchiveKind;
    for(const frame of task.frames)delete frame.mangaArchiveKind;
  }
  if(task.job.cast_bible)task.characterSortOptions=null;
  // Manual generation is bound to the displayed unit AND total. AI, retries
  // and sequences already carry their own per-image ceiling.
  const explicit = Object.hasOwn(task,'maxCost');
  const ceiling = explicit ? task.maxCost : displayedCost && displayedCost.key === costKey(task.job,task.sourceWorkspace)
    ? Math.min(displayedCost.unit, displayedCost.total / task.count) : 0;
  if(!task.continuous&&typeof capturePostGenReview==='function'){
    if(task.autoGeneration&&task.reviewSelection?.model===''&&capturePostGenReview()){
      chatStatus('内置 AI 仅支持写词，本次自动生图不进行看图审核');
    }else task.review=captureFrameReview(task);
  }
  const characterSorting=Object.hasOwn(task,'characterSortOptions')?Promise.resolve(task.characterSortOptions):captureGeneratedCharacterSort();
  const job = task.job, projectId = job.workflow ? job.workflow.project_id : null;
  generationJobs.set(task.id, task);
  renderGenerationJobs();
  let message = '';
  try {
    const characterSortOptions=await characterSorting;
    let approved=ceiling;
    const destination={folder:task.folder};
    // Sequence frames are assembled and live-quoted by the scheduler after
    // resolving their Director Reference. The editor draft has no such slot.
    if(!task.continuous){
      if(saveDraft)await flush();
      else await flushSendFilterWrites();
      const quote = await api.quote_cost({...clone(job),count:task.count}, true);
      if(quote.account_binding)destination.account_binding=quote.account_binding;
      setAccount(quote.account);
      const withinLimit=quote.per_image<=ceiling;
      if(!saveDraft&&(!explicit||task.autoGeneration)&&!withinLimit)task.failed.push(...task.frames.map(clone));
      if (!quote.affordable) throw new Error(`点数不足：预计 ${quote.total} 点，余额 ${quote.balance} 点`);
      if (!withinLimit) throw new Error('生图点数超出已确认上限，请重新确认');
      if(!task.autoGeneration)approved=quote.per_image;
    }
    if(task.registration)task.registration.registering=false;
    async function submit(frame){
      const requestId=newPromptCoreId();
      let generated=false,recoverable=false;
      task.started++;
      try{
        task.pending.add(requestId);watchGenerationStatus();renderGenerationJobs();
        // Only the outgoing request gets pixels; quotes, checkpoints and retry frames stay small.
        const output=task.manga?mangaRequestDraft(frame,task.manga):frame;
        const outgoing=task.editPixels?{...output,image_edit:{...output.image_edit,...task.editPixels}}:output;
        const parent=task.editPixels?task.imageId:task.imageId??task.job.workflow?.scene.image_id??null;
        const result=task.generateFrame?await task.generateFrame(frame,approved,requestId):await api.generate(outgoing, approved, task.filter, destination,requestId,parent,characterSortOptions);
        task.pending.delete(requestId);delete task.states[requestId];
        if(result.recovery==='claim_pending'||result.recovery==='result_downloaded'){
          recoverable=true;
          if(!task.continuous)rememberFailedFrames(task,[clone(frame)],result);
          throw Error(result.message);
        }
        if(result.status==='cancelled'){
          if(task.approvalRequired)task.failed.push(clone(frame));
          return;
        }
        if (result.status === 'insufficient') throw new Error(`点数不足：下一张预计 ${result.quote.per_image} 点，余额 ${result.quote.balance} 点`);
        if (result.status === 'approval_required') {
          task.approvalRequired=true;
          if(!task.cancelled){
            task.cancelled=true;
            if(task.pending.size)await api.cancel_generation([...task.pending]);
          }
          throw new Error('超额请求未提交');
        }
        if (result.status !== 'generated') throw new Error(result.message||'生成结果状态异常');
        generated=true;task.completed++;
        inheritWorkspaceSendFilter(task.sourceLocalFilter,result.ids);
        refreshConciseAuditTerms();
        (task.resultIds??=[]).push(...result.ids);
        queueGeneratedCharacterSort(result.character_sorts,frame.title||'生成图片');
        if(result.character_sort_error)toast('图片已生成；自动归档未提交：'+result.character_sort_error,true);
        void refreshReversePromptResults(task.imageId,result.ids).catch(error=>toast('图片已生成；对比更新失败：'+error.message,true));
        void queueGalleryRefresh().catch(error=>toast('图片已生成；图库刷新失败：'+error.message,true));
        if (projectId !== null) await refreshWorkflowOutputs(projectId).catch(error=>toast('图片已生成；分镜刷新失败：'+error.message,true));
        if(task.onImage)await task.onImage(result.ids[0]);
        if(task.review&&!task.cancelled){
          for(const id of result.ids)await reviewGeneratedFrame(task,frame,id,approved);
        }
      }catch(error){if(!generated&&!recoverable)task.failed.push(clone(frame));throw error;}
      finally{task.pending.delete(requestId);delete task.states[requestId];renderGenerationJobs();}
    }
    // One active frame and one queued bridge call; never materialize 50 pixel payloads.
    let next=0;
    const failures=[];
    async function dispatch(){
      while(!task.cancelled&&next<task.frames.length){
        try{await submit(task.frames[next++]);}
        catch(error){failures.push(error);}
      }
    }
    await Promise.all([dispatch(),dispatch()]);
    if(task.approvalRequired)task.failed.push(...task.frames.slice(next).map(clone));
    if (failures.length) throw new Error(`${task.approvalRequired?'生图点数超出已确认上限，请重新确认。':''}${failures.length} 个生成请求出错：${failures[0].message}`);
    let account;
    try { account=await api.account(); }
    catch(error) {
      if(!task.completed)throw error;
      task.balanceError=error.message||String(error);
    }
    if(!task.balanceError)setAccount(account);
    message = task.completed
      ? `任务 ${task.id} · ${generationSavedText(task)}${task.cancelled ? ' · 已取消等待任务' : ''}`
      : `任务 ${task.id} · 已取消`;
    if(task.balanceError)toast(message,true);
  } catch (error) {
    task.generationError=error.message;
    message = `任务 ${task.id} · 已保存 ${task.completed} 张 · ${error.message}`;
    throw new Error(message, {cause:error});
  } finally {
    generationJobs.delete(task.id);
    if(task.failed.length&&!task.continuous)rememberFailedFrames(task,task.failed);
    if(![...generationJobs.values()].some(task=>task.pending.size)){clearTimeout(generationStatusTimer);generationStatusTimer=null;generationStatusError='';}
    renderGenerationJobs(message);
    scheduleCost();
  }
}
async function connect(switchOfficial=false) {
  const request=++balanceRequest;
  clearTimeout(costTimer);++costSerial;scheduledCost=null;
  displayedCost = null;
  const token = switchOfficial ? $('token').value.trim() : '';
  $('connectBtn').disabled = true;
  $('accountStatus').textContent = '连接中…';
  try {
    if (token) { await api.save_token(token); $('token').value = ''; }
    else if(switchOfficial)await api.relay('official',{});
    if(switchOfficial){connectionMode='official';++routeEpoch;}
    const account = await api.account();
    if(request!==balanceRequest)return;
    setAccount(account);
    scheduleCost();
    $('accountStatus').textContent = '已连接';
    if(switchOfficial){$('accountDialog').close();toast('已连接');}
  } catch (error) {
    if(request!==balanceRequest)return;
    accountInfo = null;
    $('accountBtn').classList.remove('connected');
    $('accountBtn').title=$('accountLabel').textContent=channelLabel(connectionMode)+' · 连接失败';
    $('accountStatus').textContent = error.message;
    renderCost({known:false});
    throw error;
  } finally { $('connectBtn').disabled = false; }
}

function thirdBaseURL(text){
  if(!/^https:\/\/[^/]/i.test(text)||/[\s\\?#@\x00-\x1f\x7f]/.test(text))throw Error('请使用不含凭据、查询和片段的 HTTPS 地址');
  const url=new URL(text);
  const path=url.pathname.replace(/\/+$/,'').replace(/\/(?:ai\/(?:generate-image|augment-image|upscale)|user\/(?:subscription|data))$/,'');
  return url.origin+path;
}

// Parsing never touches the bridge. Reject ambiguous pairs instead of guessing a destination for a key.
function parseThirdPartyPaste(source){
  const urls=new Set(),tokens=new Set(),text=source.trim();
  function addURL(value){urls.add(thirdBaseURL(value.trim()));}
  function addToken(value){
    const token=value.trim().replace(/^(?:Bearer\s+)+/i,'');
    if(!token||/^Bearer$/i.test(token)||/[\s:,;，；\x00-\x1f\x7f]/.test(token))throw Error('请检查密钥格式');
    tokens.add(token);
  }
  function field(name,value){
    const key=name.toLowerCase().replace(/[\s_-]/g,'').replace(/^(novelai|nai|openai)/,'');
    if(/^(?:url|baseurl|apibase|apibaseurl|apiurl|endpoint|apiendpoint|地址|网址|接口地址|中转(?:站)?地址|自定义服务地址|服务地址|兼容地址|api地址|服务器地址)$/.test(key))addURL(value);
    else if(/^(?:key|apikey|token|apitoken|authorization|密钥|api密钥|令牌)$/.test(key))addToken(value);
  }
  if(text.startsWith('{')||text.startsWith('[')){
    // A JSON reviver cannot detect duplicate names: check all string pairs after syntax validation.
    JSON.parse(text);
    for(const [,name,value] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")/g)){
      field(JSON.parse(name),JSON.parse(value));
    }
  }else{
    const lines=text.replace(/(^|[ \t])#.*$/gm,'');
    const rest=lines.replace(/(?:^|[\s,;，；])(?:export\s+)?(?!https?:)([\w\u4e00-\u9fff-]+(?: +(?:url|key|token|地址))?)\s*[:：=]\s*["']?((?:Bearer[ \t]+)*[^\s"',;，；]+)["']?/gi,
      (match,key,value)=>{field(key,value);return ' ';});
    for(const word of rest.replace(/\bBearer[ \t]+/ig,'').split(/[\s,;，；]+/)){
      if(/^https?:\/\//i.test(word))addURL(word);
      else if(word!=='/'&&/^[a-z0-9._~+/=-]+$/i.test(word))addToken(word);
    }
  }
  if(urls.size>1||tokens.size>1)throw Error('发现多个地址或密钥，请只选择一组配置再粘贴');
  if(!urls.size&&!tokens.size)throw Error('未识别到网址或密钥，请检查配置');
  return {base_url:[...urls][0],token:[...tokens][0]};
}

function economyRates(pricing){
  if(!Array.isArray(pricing?.rates))return [];
  const rates=new Map();
  for(const row of pricing.rates){
    const name=row?.model_label??row?.label??row?.model_name??row?.model_group??row?.model??row?.name;
    const match=/\bv(4[.-]5|5)[\s_-]+(?:full|curated)\b/i.exec(name);
    if(!match||/medium/i.test(name)||row.pool_mode==='paid'||row.pool==='paid')continue;
    const rate=Number(row.economy_credits??row.economy_base_credits??row.economy_base??row.economy?.base_credits??
      row.base_credits??row.credits_per_image??row.credits??row.rate??row.economy);
    if(Number.isFinite(rate)&&rate>0)rates.set(match[1]==='5'?'V5':'V4.5',rate);
  }
  return [...rates].sort();
}

function bindRelayAccount(){
  const dialog=$('accountDialog'),controls=$('relayControls'),status=$('accountStatus');
  const buttons=selector=>controls.querySelectorAll(selector);
  const actionButton=action=>controls.querySelector('[data-relay="'+action+'"]');
  const rpc=(action,data={})=>api.relay(action,data);
  const value=id=>$(id).value.trim();
  const paidNotice='✅ 支付已到账，积分已充入账户！';
  function notice(message,error=false){
    status.textContent=message;
    status.style.fontWeight=message===paidNotice?'bold':'';
    status.classList.toggle('error',error);
  }
  // Recommendations are a read-only source, never a destination for local edits.
  $('artistDialog').addEventListener('beforetoggle',event=>{
    if(event.newState==='open'&&$('artistCategory').value==='cloud')$('artistCategory').value='pending';
  });
  // The shared sequence preview subtracts the price from a numeric balance.
  // Unsupported subscription endpoints cannot provide a remainder.
  document.addEventListener('beforetoggle',event=>{
    if(event.target.id!=='sequenceQuoteDialog'||event.newState!=='open')return;
    const detail=$('sequenceQuoteCost').querySelector('p');
    if(detail.textContent.includes('余额 未知 点')){
      detail.textContent=detail.textContent.replace(/^(?:当前)?余额 未知 点.*$/m,'服务商未提供余额，按实际用量结算。');
    }
  },true);
  if(document.body.classList.contains('remote-web-client')||!api.relay)return;

  $('relayChannels').hidden=$('relayCloud').hidden=false;
  const productSelect=$('relayProducts'),visibleSelect=$('relayProductSelect'),checkButton=actionButton('check_order');
  const cancelButton=actionButton('cancel_order');
  const server=$('relayBaseURL'),waiting=$('relayWaiting'),success=$('relaySuccess'),enableAI=$('relayEnableDeepSeek');
  const checkLabel='🔄 我已付款 · 立即核验到账';
  checkButton.textContent=checkLabel;
  const paymentNames={manual:'人工',epay:'易支付',wxpay:'微信支付',alipay:'支付宝',afdian:'爱发电',mock:'模拟'};
  const pendingStages=['PENDING_PAYMENT','CREATED'];
  let state,order,payURL,channels,products=[],orders=[],keys,walletTimer;
  const baseURL=()=>server.value.trim()||state.default_base_url;
  const endpoint=()=>state.base_url+'/nai';
  let watch,checking=false,retryAt=0,session=0;
  let pendingTopup=null,catalogRequest=0,orderRequest=0,keyRequest=0,dialogEpoch=0;
  const profileSelect=$('relayThirdProfiles'),thirdURL=$('relayThirdURL'),thirdKey=$('relayThirdKey');
  let tested='',addressChanged=false,testSerial=0;
  function clearTest(){
    ++testSerial;
    tested='';
    $('relayThirdResult').textContent='';
    actionButton('third_test').disabled=false;
    actionButton('third_save').textContent='保存并启用';
  }
  function selectProfile(){
    const profile=state.third_party_profiles.find(item=>item.id===profileSelect.value);
    $('relayThirdName').value=profile?.name||'';
    thirdURL.value=profile?.base_url||'';
    thirdKey.value=$('relayThirdPaste').value='';
    addressChanged=false;
    thirdKey.placeholder=profile?'地址不变可留空':'粘贴服务密钥';
    actionButton('third_activate').disabled=!profile||state.mode==='third_party'&&profile.id===thirdProfileId;
    actionButton('third_delete').disabled=!profile;
    clearTest();
    if(profile?.last_tested_at)$('relayThirdResult').textContent='上次检测：'+new Date(profile.last_tested_at*1000).toLocaleString();
  }
  function showProfiles(){
    thirdProfileId=state.third_party_active_id;
    thirdProfileName=state.third_party_profiles.find(p=>p.id===thirdProfileId)?.name||'';
    profileSelect.replaceChildren(new Option('＋ 新建档案',''),...state.third_party_profiles.map(p=>{
      const active=p.id===thirdProfileId&&state.mode==='third_party';
      const option=new Option(p.name+(active?' · 使用中':''),p.id);
      if(!active)option.translate=false;
      return option;
    }));
    profileSelect.value=thirdProfileId;
    selectProfile();
  }
  profileSelect.onchange=selectProfile;
  thirdURL.oninput=()=>{
    addressChanged=true;
    thirdKey.value='';
    thirdKey.placeholder='地址已更改，请重新输入密钥';
    clearTest();
  };
  thirdKey.oninput=clearTest;
  function thirdFields(){
    const data={id:profileSelect.value,name:value('relayThirdName'),base_url:thirdBaseURL(value('relayThirdURL')),
      token:value('relayThirdKey')};
    if(!data.token&&(addressChanged||!data.id))throw Error('请填写此站点的 API Key');
    return data;
  }
  async function testThird(){
    clearTest();
    const current=testSerial;
    const result=$('relayThirdResult');
    actionButton('third_test').disabled=true;
    result.textContent='正在验证查询接口…';
    try{
      const probe=await rpc('third_test',thirdFields());
      if(current!==testSerial)return;
      tested=probe.status;
      const account=probe.account;
      result.textContent=probe.message+(account&&!account.balance_unknown?
        ' · '+account.anlas+(account.balance_unit==='credits'?' 尚积分':' Anlas'):'');
      if(tested==='unsupported')actionButton('third_save').textContent='仍然保存';
      return tested;
    }catch(error){
      if(current===testSerial)result.textContent=error.message;
    }finally{
      if(current===testSerial)actionButton('third_test').disabled=false;
    }
  }
  $('relayUnpack').onclick=()=>{
    const paste=$('relayThirdPaste');
    try{
      const {base_url,token}=parseThirdPartyPaste(paste.value);
      if(base_url&&base_url!==thirdURL.value){
        thirdURL.value=base_url;
        thirdURL.oninput();
      }
      if(token)thirdKey.value=token;
      clearTest();
      notice('已在本机解析，请核对地址与密钥后测通。');
    }catch(error){
      notice(error instanceof SyntaxError?'JSON 格式有误，请检查后重试':error.message,true);
    }finally{paste.value='';}
  };
  function clearKey(){
    ++keyRequest;
    $('relayNewKey').value='';
    $('relayNewKey').type='password';
    $('relayShowKey').textContent='显示密钥';
    $('relayCreated').hidden=true;
  }
  $('relayHideConfig').onclick=clearKey;
  $('relayShowKey').onclick=()=>{
    const field=$('relayNewKey'),show=field.type==='password';
    field.type=show?'text':'password';
    $('relayShowKey').textContent=show?'隐藏密钥':'显示密钥';
  };
  $('relayCopyConfig').onclick=()=>{
    copyText('BASE_URL='+endpoint()+'\nAPI_KEY='+$('relayNewKey').value);
    notice('已复制配置，请妥善保管密钥。');
  };
  function expandServer(open){
    $('relayServer').hidden=!open;
    $('relayEditServer').ariaExpanded=String(open);
    $('relayEditServer').textContent=open?'收起地址':'修改地址';
  }
  $('relayEditServer').onclick=()=>{
    expandServer($('relayServer').hidden);
    if(!$('relayServer').hidden)server.focus();
  };
  function clearPending(){
    pendingTopup=null;
    $('relayPending').hidden=true;
    $('relayPendingText').textContent='';
  }
  $('relayCancelTopup').onclick=clearPending;
  let claimSelector,openRecharge=false;
  $('relayStartDrawing').onclick=()=>{
    dialog.close();
    $('generateBtn').focus();
  };
  enableAI.onclick=()=>run('enable_ai');
  $('relayResetDefault').onclick=()=>{
    server.value='';
    server.oninput();
    return run('set_base_url');
  };
  server.oninput=()=>{
    if(baseURL()===state.base_url)return;
    ++orderRequest;
    clearKey();
    clearPending();
    clearCatalog();
    closeOrder();
    $('relayMember').hidden=true;
    $('relayAuth').hidden=false;
    $('relayPassword').value=$('relayOtp').value='';
  };
  server.onblur=event=>{
    if(event.relatedTarget!==$('relayResetDefault')&&dialog.open&&
      (server.value!==(state.base_url===state.default_base_url?'':state.base_url)||
       $('relayMember').hidden===state.logged_in))void run('set_base_url');
  };
  server.onkeydown=event=>{
    if(event.key==='Enter'&&!event.isComposing)server.blur();
  };
  $('relayAiRecharge').onclick=()=>{
    openRecharge=true;
    dialog.showModal();
  };
  function showClaims({pending_jobs:jobs}){
    const button=$('relayResume');
    button.hidden=!jobs.length;
    if(claimSelector)claimSelector.hidden=jobs.length<2;
    if(!jobs.length)return;
    function select(job){
      button.dataset.key=job.key;
      button.textContent=recoveryLabel(job.recovery);
    }
    select(jobs[0]);
    if(jobs.length<2)return;
    if(!claimSelector){
      claimSelector=document.createElement('select');
      claimSelector.setAttribute('aria-label','待领取的云端任务');
      button.before(claimSelector);
    }
    claimSelector.replaceChildren(...jobs.map(job=>new Option(
      recoveryLabel(job.recovery)+' · '+(job.job_id||job.key),job.key)));
    claimSelector.onchange=()=>select(jobs[claimSelector.selectedIndex]);
  }
  function selectChannel(mode){
    if(PURE_LOCAL_WORKBENCH&&mode==='shang_relay')mode='official';
    for(const button of buttons('[data-shang]'))button.hidden=PURE_LOCAL_WORKBENCH||mode!=='shang_relay';
    for(const tab of buttons('[data-channel]')){
      if(PURE_LOCAL_WORKBENCH&&tab.dataset.channel==='shang_relay'){tab.hidden=true;tab.setAttribute('aria-pressed','false');$(tab.getAttribute('aria-controls')).hidden=true;continue;}
      const selected=tab.dataset.channel===mode;
      tab.setAttribute('aria-pressed',String(selected));
      $(tab.getAttribute('aria-controls')).hidden=!selected;
    }
  }
  function registerMode(register){
    $('relaySignup').hidden=!register;
    $('relaySwitchAuth').textContent=register?'已有账号 · 登录':'QQ · Gmail 邮箱注册';
    $('relayAuthTitle').textContent=register?'邮箱注册':'账号登录';
    const userLabel=register?'用户名':'用户名或注册邮箱';
    controls.querySelector('[data-auth="user-label"]').textContent=userLabel;
    $('relayUser').placeholder=userLabel;
    controls.querySelector('[data-auth="login-hint"]').hidden=register;
    $('relayPassword').placeholder=register?'至少 12 个字符':'';
    $('relayAuthenticate').dataset.relay=register?'register':'login';
    $('relayAuthenticate').textContent=register?'注册并连接':'登录并连接';
  }
  function clearCatalog(){
    ++catalogRequest;
    productSelect.replaceChildren();
    visibleSelect.replaceChildren();
    $('relayProductGrid').innerHTML='';
    $('relayCatalogStatus').textContent='充值套餐';
    channels=null;products=[];
    updatePaymentButtons();
  }
  function resetPrivateFields(){
    ++session;
    retryAt=0;
    clearPending();
    clearKey();
    clearTest();
    for(const id of ['token','relayThirdKey','relayThirdPaste','relayPassword','relayOtp','relayEmail','relayInitialPassword','relayCDK','relayProofRef','relayProofNote'])$(id).value='';
    $('relaySecret').hidden=true;
    closeOrder();
    success.hidden=enableAI.hidden=true;
    $('relaySuccessTitle').textContent='';
    $('relayDaily').textContent=$('relayBalance').textContent=$('relayAiPrincipal').textContent='—';
    $('relayWallet').querySelector('[data-membership]').hidden=true;
    $('relayAccess').open=false;
    $('relayQR').removeAttribute('src');
    clearCatalog();
    $('relayOrders').replaceChildren();
    $('relayKeys').replaceChildren();
    orders=[];keys=[];
  }
  function showState(next){
    state=PURE_LOCAL_WORKBENCH?{...next,mode:next.mode==='shang_relay'?'official':next.mode,logged_in:false,pending_job:false,pending_jobs:[]}:next;
    connectionMode=state.mode;
    showProfiles();
    $('relayCurrent').textContent='当前 · '+channelLabel(state.mode);
    const custom=state.base_url!==state.default_base_url;
    server.value=custom?state.base_url:'';
    $('relayHost').textContent=custom?'Shang 云端 · '+new URL(state.base_url).host:'🔒 Shang 云端（默认）';
    expandServer(custom);
    $('relayEndpoint').value=custom?endpoint():'';
    $('relayUser').value=$('relayWho').textContent=state.username;
    $('relayAuth').hidden=PURE_LOCAL_WORKBENCH||state.logged_in;
    $('relayMember').hidden=PURE_LOCAL_WORKBENCH||!state.logged_in;
    $('relayWallet').hidden=PURE_LOCAL_WORKBENCH||!state.logged_in;
    for(const id of ['relayAccess','relayRedeemRow','relayOrderHeading','relayOrders'])$(id).hidden=PURE_LOCAL_WORKBENCH||!state.logged_in;
    if(PURE_LOCAL_WORKBENCH){
      const shangTab=dialog.querySelector('[data-channel="shang_relay"]');if(shangTab)shangTab.hidden=true;
      const syncBtn=dialog.querySelector('[data-relay="sync"]');if(syncBtn)syncBtn.hidden=true;
      $('relayShang').hidden=true;
    }
    showClaims(!PURE_LOCAL_WORKBENCH&&state.mode==='shang_relay'?state:{pending_jobs:[]});
    selectChannel(state.mode);
    actionButton('shang_relay').hidden=PURE_LOCAL_WORKBENCH||state.mode==='shang_relay';
    registerMode(false);
  }

  function amount(fen){
    return '¥'+(fen/100).toFixed(2);
  }
  const points=n=>Number(n).toLocaleString('zh-CN');
  const hasAfdianPrice=seat=>!channels?.epay_enabled&&channels?.afdian_enabled!==false&&seat.afdian_ready&&seat.afdian_price_fen;
  function seatCard(seat){
    const name=(seat.name||seat.sku).replace(/^Shang 图像工作台\s*·\s*/,'');
    const daily=seat.seat_daily_v5_full??seat.seat_daily_v5_medium;
    const benefits=[];
    if(seat.seat_monthly_anlas!=null)benefits.push(points(seat.seat_monthly_anlas)+' Anlas/月');
    if(seat.seat_v5_cap!=null&&seat.seat_v5_refill!=null){
      benefits.push('满池 '+points(seat.seat_v5_cap)+' Full','24h 恢复 '+points(seat.seat_v5_refill)+' Full');
    }else if(seat.seat_daily_v5_unlimited||seat.seat_daily_v5_half_units===0||daily===0)benefits.push('不设日限（官方 V5 恢复池）');
    else if(daily!=null)benefits.push('每日 '+points(daily)+' 次 V5');
    benefits.push(seat.standard_24h!=null?'V4.5 标准图 24h '+points(seat.standard_24h)+' 张':'V4.5 无限');
    const stock=seat.sold_out||seat.remaining_seats===0?'已售罄':
      seat.remaining_seats!=null?'剩 '+points(seat.remaining_seats)+' 席':'';
    const anchor=channels?.epay_enabled===true?'quota-center':'cloud-seats';
    return `<button type="button" class="relay-card relay-stack" data-relay="open_pricing" data-anchor="${anchor}"
        style="height:auto;gap:6px;text-align:start;white-space:normal;border-color:var(--gold-line)">
      <strong>${escapeHTML(name)}</strong>
      <span style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between">
        <b style="font-size:18px">${amount(seat.price_fen).replace(/\.00$/,'')}/月</b>
        ${stock?'<small style="border-radius:12px;padding:2px 7px;background:var(--gold-soft);color:var(--gold)">'+stock+'</small>':''}
      </span>
      ${hasAfdianPrice(seat)?'<small>微信 / 爱发电 '+amount(seat.afdian_price_fen).replace(/\.00$/,'')+'/月</small>':''}
      <small>${benefits.join(' · ')}</small>
      <span style="color:var(--gold)">前往官网购买 ↗</span>
    </button>`;
  }
  function productCards(seats,pricing){
    const rates=economyRates(pricing),packs=[],members=[];
    products.forEach((product,index)=>{
      const member=product.kind==='membership'||product.product_type==='membership'||product.type==='membership'||
        product.membership_days>0||product.membership_plan_id||/^member(ship)?_/i.test(product.sku);
      const principal=Number(product.credits??0),bonus=Number(product.bonus_credits??0),limit=Number(product.max_per_user);
      const estimate=member?'':rates.map(([label,rate])=>label+' 约 '+points(Math.floor((principal+bonus)/rate))+' 张').join(' · ');
      (member?members:packs).push(`<button type="button" class="relay-product is-featured" data-product-index="${index}" aria-pressed="false">
        <span class="relay-product-title">${escapeHTML(product.name||product.sku)}</span>
        ${limit>0?'<span class="relay-product-limit">限购 '+limit+' 次</span>':''}
        <strong class="relay-product-price">${amount(product.price_fen).replace(/\.00$/,'')}</strong>
        <span class="relay-product-credits">${points(principal)} ${bonus>0?'<b>+ '+points(bonus)+' 赠点</b>':'点'}</span>
        ${estimate?'<small class="relay-product-estimate">'+estimate+'</small>':''}
      </button>`);
    });
    if(members.length)packs.push('<strong style="grid-column:1/-1">会员套餐</strong>',...members);
    if(seats.length){
      let subtitle='';
      if(channels?.epay_enabled===true){
        subtitle='支持微信 / 支付宝 · 前往官网额度中心自助开通（到账即时生效）';
      }else if(channels?.seat_wechat_enabled??channels?.manual_pay_enabled){
        const qq=channels.seat_support_qq||'513978792';
        subtitle=(seats.some(hasAfdianPrice)?'支持微信 / 爱发电':'仅限微信支付')+' · 加 Q 群 '+escapeHTML(qq)+' 核销';
      }
      packs.push(`<section class="relay-stack" style="grid-column:1/-1;margin-top:6px;gap:6px">
        <strong>月度云端席位 · 官网购买 ↗</strong>
        ${subtitle?'<small>'+subtitle+'</small>':''}
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:10px">
          ${seats.map(seatCard).join('')}
        </div>
      </section>`);
    }
    $('relayProductGrid').innerHTML=packs.join('');
  }
  function canPay(product,channel,type){
    if(!product||product.allowed_channels&&!product.allowed_channels.includes(channel))return false;
    if(channel==='afdian')return channels?.afdian_enabled===true&&product.afdian_ready===true;
    if(channel==='epay'){
      if(product.epay_ready===false)return false;
      if(channels?.epay_types==null)return !type&&channels?.epay_enabled!==false;
      return channels.epay_enabled===true&&['wxpay','alipay'].includes(type)&&channels.epay_types.includes(type);
    }
    return channel==='manual'&&channels?.manual_pay_enabled!==false;
  }
  function canResume(product,channel,type){
    // Legacy sites may omit the channel flags. Never infer consent to auto-order from missing flags.
    const flag={afdian:'afdian_enabled',manual:'manual_pay_enabled',epay:'epay_enabled'}[channel];
    return channels?.[flag]===true&&canPay(product,channel,type)&&Number.isSafeInteger(product.price_fen)&&product.price_fen>0;
  }
  function updatePaymentButtons(){
    const product=products[productSelect.selectedIndex];
    visibleSelect.selectedIndex=productSelect.selectedIndex;
    for(const card of buttons('[data-product-index]')){
      card.setAttribute('aria-pressed',String(Number(card.dataset.productIndex)===productSelect.selectedIndex));
    }
    const labels={manual:'人工收款码',epay:'易支付 ↗',afdian:state?.logged_in?'去爱发电付款 ↗':'爱发电支付 ↗'};
    for(const button of buttons('[data-channel-type]')){
      const {channelType:channel,payType:type}=button.dataset;
      button.disabled=!canPay(product,channel,type);
      button.hidden=type?channels?.epay_enabled!==true||!channels.epay_types?.includes(type):
        channel==='epay'&&channels?.epay_types!=null;
      button.textContent=type?paymentNames[type]+' ↗':button.disabled?paymentNames[channel]+' · 未开放':labels[channel];
    }
  }
  function chooseTopup(channel,type){
    clearPending();
    updatePaymentButtons();
    if(state.logged_in)return;
    const product=products[productSelect.selectedIndex];
    if(!channel&&channels?.epay_enabled===true&&channels.epay_types!=null){
      notice('请选择支付方式');
      return;
    }
    channel??=['afdian','epay','manual'].find(item=>canResume(product,item));
    if(!channel||!canResume(product,channel,type)){
      notice('无法确认套餐或支付渠道，请登录后手动选择。');
      $($('relaySignup').hidden?'relayUser':'relayEmail').focus();
      return;
    }
    pendingTopup={sku:product.sku,channel,type,baseURL:state.base_url,priceFen:product.price_fen,
      credits:product.credits,bonusCredits:product.bonus_credits??0,sessionEpoch:session};
    $('relayPendingText').textContent='已选 '+(product.name||product.sku)+' · '+amount(product.price_fen)+' · '+
      paymentNames[type||channel]+'。登录或注册成功后将自动创建订单。';
    $('relayPending').hidden=false;
    $($('relaySignup').hidden?'relayUser':'relayEmail').focus();
  }
  function stillAvailable(intent){
    const product=products.find(item=>item.sku===intent.sku);
    return intent.baseURL===state.base_url&&intent.baseURL===baseURL()&&
      canResume(product,intent.channel,intent.type)&&intent.priceFen===product.price_fen&&intent.credits===product.credits&&
      intent.bonusCredits===(product.bonus_credits??0);
  }
  productSelect.onchange=()=>chooseTopup();
  visibleSelect.onchange=()=>{
    productSelect.selectedIndex=visibleSelect.selectedIndex;
    chooseTopup();
  };
  async function loadProducts(){
    const current=++catalogRequest,sku=pendingTopup?.sku||productSelect.value;
    const label=$('relayCatalogStatus');
    label.textContent='正在加载套餐…';
    // A slow or missing price table must not block the catalog or checkout.
    const pricing=rpc('pricing').then(value=>({value}),error=>({error}));
    let catalog;
    try{catalog=await rpc('products');}
    catch(error){
      if(current===catalogRequest){
        clearPending();
        clearCatalog();
        label.textContent='套餐加载失败：'+error.message;
      }
      return false;
    }
    if(current!==catalogRequest)return false;
    channels=catalog.channels;
    // A web-only SKU must stay out of both selectors, including after sign-in.
    const legacy=catalog.items.filter(item=>item.seat_units>0||item.web_only);
    const bySku=new Map([...legacy,...(catalog.seats||[])].map(item=>[item.sku,item]));
    const seats=[...bySku.values()];
    products=catalog.items.filter(item=>!bySku.has(item.sku));
    actionButton('redeem').disabled=$('relayCDK').disabled=channels?.cdk_enabled===false;
    $('relayCDK').placeholder=$('relayCDK').disabled?'CDK 兑换未开放':'输入 CDK 兑换码';
    for(const select of [productSelect,visibleSelect]){
      select.replaceChildren(...products.map(product=>{
        const service=product.name&&(select===visibleSelect||!/礼包|特惠/.test(product.name))?product.name:'生图服务';
        const title=[service,'实付 '+amount(product.price_fen),'纯点数 '+(product.credits??0),
          '赠点 '+(product.bonus_credits??0)].join(' · ');
        return new Option(title,product.sku);
      }));
      if(!products.length)select.add(new Option('暂无在售套餐',''));
    }
    if(products.some(product=>product.sku===sku))productSelect.value=sku;
    productCards(seats);
    updatePaymentButtons();
    label.textContent=products.length?'充值套餐':'暂无在售套餐';
    if(pendingTopup&&!stillAvailable(pendingTopup)){
      clearPending();
      label.textContent='套餐或渠道已变化，请重新选择';
    }
    pricing.then(({value,error})=>{
      if(current!==catalogRequest)return;
      if(error){label.textContent='暂时无法读取费率，仍可购买';return;}
      productCards(seats,value);
      updatePaymentButtons();
    });
    return true;
  }
  function openCatalog(){
    $('relayRecharge').open=true;
    void loadProducts();
    if(state.logged_in){
      const current=session;
      void loadOrders(null,true).catch(error=>{if(current===session)notice(error.message,true);});
    }
  }
  const onlinePayment=item=>item.channel==='epay'||item.channel==='afdian';
  const isCredited=item=>item.paid===true||item.payment_status==='PAID'&&item.fulfillment_status==='FULFILLED';
  function orderStage(item){
    const stage=item.review_status||item.status||(item.payment_status==='PENDING'?'PENDING_PAYMENT':item.payment_status);
    if(item.channel==='epay'&&item.payment_status==='FAILED')return 'CANCELLED';
    if(onlinePayment(item)&&pendingStages.includes(stage)&&(item.paid===true||item.payment_status==='PAID'))return 'PAID';
    return stage;
  }
  function orderLabel(item){
    const stage={CREATED:'待付款',PENDING_PAYMENT:'待付款',PAID:'已支付',PENDING_REVIEW:'待审核',CONFIRMED:'已到账',REJECTED:'已驳回',CANCELLED:'已取消'};
    return [item.order_id,amount(item.amount_fen),paymentNames[item.channel],
      stage[orderStage(item)]||item.payment_status,item.reviewer_note].filter(Boolean).join(' · ');
  }
  function closeOrder(){
    if(watch){
      clearTimeout(watch.timer);
      clearTimeout(watch.focusTimer);
    }
    watch=null;
    order=null;
    payURL='';
    waiting.hidden=$('relayOrder').hidden=$('relayPay').hidden=checkButton.hidden=cancelButton.hidden=true;
  }
  function updateCheckout(item){
    checkButton.hidden=false;
    cancelButton.hidden=item.channel!=='epay';
    // A partial snapshot may omit the URL; an explicit null revokes an expired link.
    if('pay_url' in item)payURL=item.pay_url;
    $('relayPay').hidden=!payURL;
    $('relayPay').textContent=item.channel==='epay'?'打开收银台 ↗':'重新打开付款页 ↗';
  }
  async function checkPending(current){
    if(current!==watch||!dialog.open||controls.disabled||checking||Date.now()<current.nextCheck)return;
    try{
      const message=await refreshOrders(current.id,true);
      if(message===paidNotice)notice(message);
    }catch(error){
      if(current===watch)notice(error.message,true);
    }
  }
  function checkOnReturn(){
    if(!watch||!dialog.open||document.hidden)return;
    const current=watch;
    clearTimeout(current.focusTimer);
    current.focusTimer=setTimeout(()=>{
      if(!document.hidden)void checkPending(current);
    },200);
  }
  document.addEventListener('visibilitychange',checkOnReturn);
  window.addEventListener('focus',checkOnReturn);
  function scheduleCheck(current){
    if(current!==watch||!dialog.open)return;
    const now=Date.now(),remaining=current.started+120000-now;
    if(remaining<=0){
      waiting.textContent='等待到账 · 自动核验已结束，仍可手动核验';
      return;
    }
    const delay=Math.max(now-current.started<30000?6000:15000,retryAt-now);
    current.timer=setTimeout(async()=>{
      if(Date.now()<current.started+120000)await checkPending(current);
      scheduleCheck(current);
    },Math.min(remaining,delay));
  }
  async function loadOrders(paidId,restore=false){
    const current=session,request=++orderRequest,{items}=await rpc('orders');
    if(current!==session||request!==orderRequest)return;
    orders=items;
    const receipt=watch&&orders.find(item=>item.order_id===watch.id&&isCredited(item));
    if(receipt)return confirmPayment(receipt.order_id,receipt);
    // The order list can lag behind the payment check.
    if(paidId){
      const checked=orders.find(item=>item.order_id===paidId);
      if(checked)checked.paid=true;
    }
    if(restore&&!order&&dialog.open){
      const pending=orders.find(item=>item.channel==='epay'&&pendingStages.includes(orderStage(item)));
      if(pending)await showOrder(pending,null,true);
    }
    renderOrders();
  }
  function renderOrders(){
    const list=$('relayOrders');
    list.textContent=orders.length?'':'暂无订单';
    orders.forEach((item,index)=>{
      const button=document.createElement('button');
      button.textContent=orderLabel(item);
      button.dataset.relay='view_order';
      button.dataset.index=index;
      button.disabled=!['manual','epay','afdian'].includes(item.channel)||!pendingStages.includes(orderStage(item));
      if(item.order_id===order){
        if(button.disabled)closeOrder();
        else if(onlinePayment(item))updateCheckout(item);
      }
      if(!button.disabled&&onlinePayment(item)&&item.order_id!==order){
        const row=document.createElement('div'),check=checkButton.cloneNode(true);
        check.textContent=checkLabel;
        row.className='relay-row';
        check.hidden=false;
        check.dataset.id=item.order_id;
        row.append(button,check);
        list.append(row);
      }else list.append(button);
    });
  }
  async function refreshWallet(){
    if(state?.logged_in&&connectionMode!=='shang_relay'){
      const current=session,account=await rpc('wallet');
      if(current===session)showRelayWallet(account);
      return account;
    }
    await refreshBalance();
    return accountInfo;
  }
  async function canOfferAI(account){
    return !shangAI.selected&&account.ai_hosted_enabled===true&&account.ai_paid_credits>0
      &&(await api.ai_state()).profiles.length===0;
  }
  function creditTotal(item){
    return item.credited_credits??item.granted_credits??item.total_credits??
      (item.credits!=null?Number(item.credits)+Number(item.bonus_credits??0):null);
  }
  async function confirmPayment(id,receipt){
    const current=session,matched=watch?.id===id;
    const item=orders.find(row=>row.order_id===id);
    const total=creditTotal(receipt)??(receipt.order&&creditTotal(receipt.order))??
      (item&&creditTotal(item))??(matched?watch.total:null);
    const activate=state?.logged_in&&(!watch||(watch.activate&&watch.mode===connectionMode));
    if(matched)closeOrder();
    notice(paidNotice);
    toast(paidNotice);
    success.hidden=enableAI.hidden=true;
    if(activate&&state.mode!=='shang_relay'){
      const next=await rpc('shang_relay',{base_url:state.base_url,pool_mode:'auto'});
      if(current!==session)return '';
      showState(next);
    }
    const [wallet]=await Promise.all([refreshWallet(),loadOrders(id)]);
    if(current!==session)return '';
    $('relaySuccessTitle').textContent='✓ 充值成功 · 已到账'+(total!=null?' +'+points(total)+' 点':'')+
      (connectionMode==='shang_relay'?'，可立即开始生图':' · 已保留当前生图通道');
    success.hidden=false;
    if(dialog.open)success.scrollIntoView({block:'nearest'});
    if(await canOfferAI(wallet)&&current===session&&!success.hidden)enableAI.hidden=false;
    return paidNotice;
  }
  async function refreshOrders(id,automatic=false){
    if(!id){
      await Promise.all([refreshWallet(),loadOrders()]);
      return '订单与余额已刷新';
    }
    if(checking)return '正在核验到账…';
    const paused='等待到账 · 核验过于频繁，已暂停，请稍后再试';
    if(Date.now()<retryAt)return paused;
    const current=session,pending=watch;
    if(pending?.id===id){
      if(pending.channel==='epay'&&Date.now()<pending.nextCheck){
        await loadOrders();
        return pending!==watch&&!success.hidden?paidNotice:'请间隔 4 秒再核验订单。';
      }
      pending.nextCheck=Date.now()+4000;
    }
    checking=true;
    try{
      const receipt=await rpc('check_order',{id}).catch(error=>{
        // The desktop bridge serializes RelayError's HTTP status into its message.
        if(error.status!==429&&!/\b429\b|RATE_LIMITED|CHECK_RATE_LIMIT/.test(error.message))throw error;
        if(current===session&&pending===watch){
          retryAt=Date.now()+(pending?.channel==='epay'?4000:30000);
          waiting.textContent=paused;
        }
        return null;
      });
      if(current!==session||pending!==watch)return '';
      if(!receipt)return paused;
      if(receipt.paid===true)return await confirmPayment(id,receipt);
      if(receipt.order?.payment_status==='FAILED'&&receipt.order.channel==='epay')return finishCancellation(id);
      if(watch)waiting.textContent='等待到账 · 暂未检测到付款，可稍后再核验';
      if(!automatic){
        await Promise.all([refreshWallet(),loadOrders()]);
        if(pending&&pending!==watch&&!success.hidden)return paidNotice;
      }
      return '暂未检测到支付到账，请稍后再试。';
    }finally{checking=false;}
  }
  function finishCancellation(id){
    ++orderRequest;
    if(order===id)closeOrder();
    const item=orders.find(row=>row.order_id===id);
    if(item)Object.assign(item,{payment_status:'FAILED',pay_url:null});
    renderOrders();
    return '未付订单已取消，可重新选择套餐。请勿在原收银台继续付款。';
  }
  async function cancelOrder(){
    if(checking)return '正在核验到账…';
    const pending=watch,id=pending.id;
    const receipt=await rpc('cancel_order',{id});
    if(pending!==watch)return '';
    if(receipt.paid===true)return confirmPayment(id,receipt);
    if(receipt.cancelled!==true)throw Error('未确认取消，请核验订单状态。');
    return finishCancellation(id);
  }
  async function showOrder(item,product,restore=false){
    if(watch&&watch.id===item.order_id){
      updateCheckout(item);
      if(payURL)await rpc('open_payment',{url:payURL});
      return;
    }
    closeOrder();
    success.hidden=enableAI.hidden=true;
    order=item.order_id;
    if(!order)throw Error('订单缺少单号，请刷新订单。');
    $('relayQR').hidden=true;
    $('relayQR').removeAttribute('src');
    $('relayOrderInfo').textContent=orderLabel(item);
    $('relayOrder').hidden=false;
    $('relayPay').hidden=true;
    if(onlinePayment(item)&&pendingStages.includes(orderStage(item))){
      updateCheckout(item);
      waiting.hidden=false;
      waiting.textContent='等待到账 · 将在 2 分钟内自动核验';
      watch={id:order,channel:item.channel,started:Date.now(),nextCheck:0,mode:connectionMode,activate:!restore,
        total:creditTotal(item)??(product&&creditTotal(product))};
      scheduleCheck(watch);
    }
    $('relayProof').hidden=item.channel!=='manual';
    if(restore)return;
    $('relayOrder').scrollIntoView({block:'nearest'});
    if(onlinePayment(item)){
      if(!payURL)throw Error('订单未返回'+paymentNames[item.channel]+'链接，请刷新订单。');
      await rpc('open_payment',{url:payURL});
      return;
    }
    $('relayProofRef').value=$('relayProofNote').value='';
    const payment={...channels,...item};
    $('relayPayNote').textContent=[payment.manual_pay_title,payment.manual_pay_note].filter(Boolean).join(' · ');
    const qr=payment.manual_pay_qr_url;
    if(!qr)return;
    if(new URL(qr,state.base_url).origin!==new URL(state.base_url).origin){
      payURL=qr;
      $('relayPay').textContent='浏览器查看收款码 ↗';
      $('relayPay').hidden=false;
    }else{
      $('relayQR').src=await rpc('payment_qr',{url:qr});
      $('relayQR').hidden=false;
    }
  }
  async function loadKeys(){
    const current=session,{items}=await rpc('keys');
    if(current!==session)return;
    keys=items;
    const list=$('relayKeys');
    list.textContent=keys.length?'':'暂无密钥';
    keys.forEach((key,index)=>{
      const row=document.createElement('div'),label=document.createElement('span'),button=document.createElement('button');
      row.className='relay-row';
      const identity=document.createElement('span'),limits=document.createElement('span');
      identity.translate=false;
      identity.textContent=[key.name,key.prefix].filter(Boolean).join(' · ');
      limits.textContent='每日上限 '+(key.daily_credit_limit||'不限')+' · 累计 '+(key.credit_used??'—')+' / '+(key.credit_limit||'不限');
      label.append(identity,' · ',limits);
      button.disabled=key.status==='REVOKED';
      button.textContent=button.disabled?'已吊销':'吊销';
      button.dataset.relay='revoke_key';
      button.dataset.index=index;
      row.append(label,button);list.append(row);
    });
  }
  function invalidateRoute(){
    ++routeEpoch;++balanceRequest;
    clearTimeout(costTimer);++costSerial;++advancedCostSerial;
    scheduledCost=displayedCost=accountInfo=null;
    $('refreshBalance').disabled=false;
    if(connectionMode==='third_party')$('accountBtn').classList.add('connected');
    else $('accountBtn').classList.remove('connected');
    $('accountLabel').textContent=channelLabel(connectionMode)+(connectionMode==='third_party'?' · 余额待刷新':' · 未连接');
    $('accountBtn').title=$('accountLabel').textContent;
    renderCost({known:false});
  }
  async function changeMode(action,data){
    const current=session,previous=state.mode,auth=action==='login'||action==='register';
    const disconnected=action==='logout'||action==='set_base_url';
    if(disconnected){
      clearPending();
      clearKey();
      closeOrder();
    }
    const next=await rpc(action,data);
    if(current!==session)return '';
    if(action==='set_base_url'&&state.base_url===next.base_url){
      showState(next);
      selectChannel('shang_relay');
      if(!products.length)openCatalog();
      return '已使用此服务器地址';
    }
    if(action==='third_activate'||action==='third_save'){
      if(watch)watch.activate=false;
      clearKey();
      showState(next);
      invalidateRoute();
      if(action==='third_save'){
        setAccount(next.account);
        scheduleCost();
        return '已保存并启用 '+channelLabel(next.mode);
      }
      return '已启用 '+channelLabel(next.mode)+'，可手动刷新余额。';
    }
    const intent=auth&&pendingTopup?.sessionEpoch===current?pendingTopup:null;
    if(action!=='register'||next.logged_in)resetPrivateFields();
    if(next.initial_password){
      $('relayInitialPassword').value=next.initial_password;
      $('relaySecret').hidden=false;
    }
    if(action==='register'&&!next.logged_in){
      selectChannel('shang_relay');
      registerMode(false);
      $('relayUser').value=data.username;
      $('relayPassword').value=$('relayOtp').value='';
      return '已注册，请登录。';
    }
    showState(next);
    if(auth||disconnected)shangAILogin(next.logged_in);
    if(disconnected){
      selectChannel('shang_relay');
      openCatalog();
      if(previous!==next.mode)invalidateRoute();
      return action==='logout'?'已退出 Shang 云端':'已切换服务器，请登录此站点';
    }
    invalidateRoute();
    if(intent&&next.logged_in){
      // The old intent is already consumed. Never retry a billable action on a late reply or a failed POST.
      const authenticated=session;
      $('relayRecharge').open=true;
      const loaded=await loadProducts();
      if(authenticated!==session||!dialog.open)return '';
      if(!loaded||!stillAvailable(intent)){
        void refreshBalance().catch(error=>notice(error.message,true));
        return '站点、套餐或支付渠道已变化，未创建订单，请重新确认。';
      }
      productSelect.value=intent.sku;
      updatePaymentButtons();
      void refreshBalance().catch(error=>notice(error.message,true));
      return createOrder(intent.channel,intent.type);
    }
    openCatalog();
    await refreshBalance();
    return '已连接 · '+channelLabel(next.mode);
  }
  async function createOrder(channel,type){
    const current=session,product=products[productSelect.selectedIndex];
    if(!canPay(product,channel,type)||baseURL()!==state.base_url)throw Error('请重新确认套餐和支付渠道');
    const request={sku:product.sku,channel};
    if(type)request.type=type;
    const item=await rpc('order',request);
    if(current!==session)return '';
    if(channel==='epay'&&item.payment_status==='PAID'&&!isCredited(item)){
      closeOrder();
      return refreshOrders(item.order_id);
    }
    if(isCredited(item)){
      closeOrder();
      return confirmPayment(item.order_id,{...product,...item});
    }
    await showOrder(item,product);
    if(current!==session)return '';
    await loadOrders();
    if(!success.hidden)return paidNotice;
    if(channel==='afdian')return '已打开爱发电 · 等待到账，可随时手动核验。';
    return channel==='manual'?'已创建订单，请扫码付款并提交凭证。':'已打开收银台 · 等待到账，可随时手动核验。';
  }
  async function perform(action,button){
    switch(action){
      case 'state':{
        const current=session,next=await rpc('state');
        if(current!==session)return '';
        showState(next);
        const guide=state.mode==='official'&&!state.has_official_token;
        if(guide)selectChannel('shang_relay');
        openCatalog();
        if(state.logged_in&&(state.mode==='shang_relay'||openRecharge||guide)){
          void refreshWallet().catch(error=>{if(current===session)notice(error.message,true);});
        }
        return '';
      }
      case 'set_base_url':
        return changeMode(action,{base_url:baseURL()});
      case 'official':
        await connect(true);
        return '已连接';
      case 'third_save':{
        if(tested!=='verified'&&tested!=='unsupported')return '请先测通此配置';
        return changeMode(action,{...thirdFields(),allow_unverified:tested==='unsupported'});
      }
      case 'third_activate':
        return changeMode(action,{id:profileSelect.value});
      case 'third_delete':{
        const id=profileSelect.value,current=session;
        if(state.mode==='third_party'&&thirdProfileId===id)throw Error('请先切换到其他档案或生图通道');
        if(!window.confirm(DeskI18n.translate('确认删除此档案及保存的密钥？')))return '';
        const next=await rpc(action,{id});
        if(current!==session)return '';
        state=next;
        showProfiles();
        return '已删除自定义服务档案';
      }
      case 'otp':
        if(!$('relayEmail').checkValidity()||!value('relayEmail'))throw Error('请输入 QQ 或 Gmail 邮箱地址');
        await rpc(action,{base_url:baseURL(),email:value('relayEmail')});
        return '验证码已发送，请查看邮箱。';
      case 'login':
      case 'register':{
        const data={base_url:baseURL(),pool_mode:'auto',username:value('relayUser'),password:$('relayPassword').value};
        if(!data.username||!data.password)throw Error(action==='login'?'请输入用户名或注册邮箱和密码':'请输入用户名和密码');
        if(action==='register'){
          if(data.password.length<12)throw Error('注册密码至少 12 个字符');
          data.email=value('relayEmail');data.otp_code=value('relayOtp');
          if(!data.email||!/^\d{6}$/.test(data.otp_code))throw Error('请填写邮箱和 6 位验证码');
        }
        return changeMode(action,data);
      }
      case 'shang_relay':
        return changeMode(action,{base_url:baseURL(),pool_mode:'auto'});
      case 'logout':
        return changeMode(action,{});
      case 'balance':
        await refreshWallet();
        return '余额已刷新';
      case 'enable_ai':{
        const current=session;
        if(!await canOfferAI(await refreshWallet())||current!==session){
          enableAI.hidden=true;
          return '写词设置或可用本金已变化，保留现有设置。';
        }
        const selected=await api.set_shang_hosted_ai(true);
        if(current!==session)return '';
        shangAI.selected=selected;
        enableAI.hidden=true;
        await refreshShangAI();
        return '已启用内置 DeepSeek 写词';
      }
      case 'open_pricing':
        markRelayPortalVisit();
        if(['quota-center','cloud-seats'].includes(button.dataset.anchor))await rpc(action,{anchor:button.dataset.anchor});
        else await rpc(action);
        return '已在浏览器中打开官网（已登录账号将自动免密登录）';
      case 'open_gallery':
        await rpc(action);
        return '已在浏览器中打开尚画风图鉴';
      case 'check_order':
        return refreshOrders(button.dataset.id||order);
      case 'cancel_order':
        return cancelOrder();
      case 'orders':
        return refreshOrders(watch?.id);
      case 'recharge':
        await Promise.all([loadProducts(),state.logged_in&&loadOrders()]);
        return '';
      case 'order':
        return createOrder(button.dataset.channelType,button.dataset.payType);
      case 'view_order':{
        await showOrder(orders[button.dataset.index]);
        renderOrders();
        return '';
      }
      case 'open_payment':
        markRelayPortalVisit();
        await rpc(action,{url:payURL});
        return '已在浏览器中打开';
      case 'proof':{
        const proof_ref=value('relayProofRef'),proof_note=value('relayProofNote');
        if(!proof_ref&&!proof_note)throw Error('请填写交易单号或付款凭证');
        await rpc(action,{id:order,proof_ref,proof_note});
        closeOrder();
        await loadOrders();
        return '已提交付款凭证，审核通过后到账。';
      }
      case 'redeem':
        if(!value('relayCDK'))throw Error('请填写 CDK');
        await rpc(action,{code:value('relayCDK')});
        $('relayCDK').value='';
        await refreshWallet();
        return '兑换成功，积分已到账。';
      case 'keys':
        await loadKeys();
        return '';
      case 'create_key':{
        const name=value('relayKeyName'),credit_limit=$('relayKeyLimit').valueAsNumber,
          daily_credit_limit=$('relayKeyDailyLimit').valueAsNumber;
        if(!name||![credit_limit,daily_credit_limit].every(n=>Number.isSafeInteger(n)&&n>=0))
          throw Error('请填写名称与非负整数积分上限');
        if(!credit_limit&&!daily_credit_limit&&!window.confirm(DeskI18n.translate('此密钥将不限制积分用量。确认创建？')))return '';
        clearKey();
        const current=keyRequest;
        const {key:secret}=await rpc(action,{name,credit_limit,daily_credit_limit});
        if(current!==keyRequest||!dialog.open||!$('relayAccess').open)return '';
        if(typeof secret!=='string'||!secret.startsWith(['sk','shang',''].join('-')))throw Error('未收到有效的 API Key，请刷新密钥列表。');
        $('relayNewKey').value=secret;
        $('relayCreated').hidden=false;
        await loadKeys();
        return '已创建密钥，请手动复制并妥善保存。';
      }
      case 'revoke_key':{
        const key=keys[button.dataset.index];
        if(!window.confirm(DeskI18n.translate('吊销「'+key.name+'」后，使用此密钥的应用将无法继续调用。确认吊销？')))return '';
        clearKey();
        await rpc(action,{id:key.id});
        await loadKeys();
        return '已吊销密钥';
      }
      case 'sync':{
        const result=await rpc(action);
        const preview=$('artistPreviewPanel');
        if(!preview.hidden&&preview.dataset.id?.startsWith('cloud:'))closeArtistPreview();
        await loadArtistStyles(false);
        return result.message;
      }
      case 'resume':{
        try{return await resumeRelayResult(button.dataset.key);}
        finally{showClaims(await rpc('state'));}
      }
      case 'check_update':
      case 'apply_update':
      case 'rollback_to_builtin':{
        if(action==='rollback_to_builtin'&&!window.confirm(DeskI18n.translate('确认回退到此版本自带的界面？')))return '';
        const result=await rpc(action);
        actionButton('apply_update').hidden=!result.available;
        if(result.applied||action==='rollback_to_builtin'){
          void restartAfterOTAUpdate();
          return result.message+' · 正在自动重启…';
        }
        return result.message;
      }
    }
  }
  async function run(action,button){
    if(controls.disabled)return;
    const current=dialogEpoch;
    controls.disabled=true;
    const close=dialog.querySelector('.close');
    close.disabled=action==='order';
    notice('处理中…');
    try{
      const message=await perform(action,button);
      if(current===dialogEpoch)notice(message);
    }catch(error){
      if(current===dialogEpoch){
        if(action==='set_base_url')expandServer(true);
        notice(error.message,true);
      }
    }finally{
      if(current===dialogEpoch){
        controls.disabled=false;
        close.disabled=false;
        if(action==='state'&&state?.mode==='official'&&state.has_official_token)$('token').focus();
      }
    }
  }
  controls.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button||controls.disabled)return;
    if(button.dataset.channel){
      if(button.dataset.channel!=='shang_relay'){
        if(watch)watch.activate=false;
        clearPending();
        clearKey();
      }
      if(button.dataset.channel!=='third_party'){
        thirdKey.value=$('relayThirdPaste').value='';
        clearTest();
      }
      selectChannel(button.dataset.channel);
      if(button.dataset.channel==='shang_relay'&&state.logged_in&&state.mode!=='shang_relay'){
        const current=session;
        void refreshWallet().catch(error=>{if(current===session)notice(error.message,true);});
      }
    }else if(button.dataset.productIndex!==undefined){
      productSelect.selectedIndex=Number(button.dataset.productIndex);
      chooseTopup();
    }else if(button.dataset.relay==='order'&&!state.logged_in){
      chooseTopup(button.dataset.channelType,button.dataset.payType);
    }else if(button.dataset.relay==='third_test'){
      void testThird();
    }else if(button.dataset.relay==='third_save'&&!['verified','unsupported'].includes(tested)){
      void testThird().then(status=>{if(status==='verified')void run('third_save',button);});
    }else if(button.dataset.relay==='products'){
      void loadProducts();
    }else if(button.id==='relaySwitchAuth')registerMode($('relaySignup').hidden);
    else if(button.dataset.copy){
      copyText(button.dataset.copy==='relayEndpoint'?endpoint():$(button.dataset.copy).value);
      notice('已复制');
    }else if(button.dataset.relay)void run(button.dataset.relay,button);
  });
  $('connectBtn').onclick=()=>run('official');
  $('relayPassword').onkeydown=event=>{
    if(event.key==='Enter'&&!event.isComposing)$('relayAuthenticate').click();
  };
  $('relayRecharge').ontoggle=()=>{
    if(dialog.open&&state&&$('relayRecharge').open&&!products.length&&!controls.disabled)openCatalog();
  };
  $('relayAccess').ontoggle=()=>{
    if(!$('relayAccess').open)clearKey();
    else if(state.logged_in)void run('keys');
  };
  dialog.addEventListener('cancel',event=>{
    if(dialog.querySelector('.close').disabled)event.preventDefault();
  });
  dialog.addEventListener('close',()=>{
    ++dialogEpoch;
    clearInterval(walletTimer);
    resetPrivateFields();
    controls.disabled=false;
    dialog.querySelector('.close').disabled=false;
  });
  dialog.addEventListener('toggle',event=>{
    if(event.newState!=='open')return;
    void run('state').then(()=>{
      if(PURE_LOCAL_WORKBENCH||!openRecharge)return;
      openRecharge=false;
      if(!dialog.open||!state?.logged_in)return;
      selectChannel('shang_relay');
      $('relayRecharge').open=true;
      $('relayRecharge').scrollIntoView({block:'nearest'});
    });
    clearInterval(walletTimer);
    if(PURE_LOCAL_WORKBENCH)return;
    walletTimer=setInterval(async()=>{
      if(controls.disabled||checking||Date.now()<retryAt||$('relayShang').hidden||$('relayWallet').hidden||document.hidden)return;
      const current=state;
      try{
        const active=state.mode==='shang_relay';
        const account=await (active?api.account():rpc('wallet'));
        if(dialog.open&&state===current&&!controls.disabled){
          if(active){setAccount(account);scheduleCost();}
          else showRelayWallet(account);
        }
      }catch(error){
        if(dialog.open&&state===current&&!controls.disabled)notice(error.message,true);
      }
    },30000);
  });
}

function bindV2EditorFocus() {
  const body=document.body,toggleAI=$('toggleAI');
  body.classList.remove('focus-editor');
  const sync=()=>{
    const visible=!body.classList.contains('ai-hidden');
    toggleAI.setAttribute('aria-pressed',String(visible));
    toggleAI.title=visible?'隐藏 AI 助手':'显示 AI 助手';
    if(visible)refreshVisibleSequencePanels();
  };
  toggleAI.onclick=()=>{body.classList.toggle('ai-hidden');sync();};
  sync();
}

let workspaceLayout={left:.24,right:.40,core_open:false,order:['ai','editor','viewer']};
let conciseWorkspaceLayout={left:.19,right:.54};
const WORKSPACE_PANE_MIN={ai:230,editor:360,viewer:270};
const CONCISE_WORKSPACE_PANE_MIN={ai:200,editor:265,viewer:300};
const WORKSPACE_PANE_LABEL={ai:'AI 助手',editor:'提示词编辑',viewer:'图片与图库'};
function activeWorkspaceLayout(){return conciseModeEnabled?conciseWorkspaceLayout:workspaceLayout;}
function visibleWorkspacePanes(){
  return workspaceLayout.order.filter(key=>document.body.classList.contains('focus-editor')?key==='editor':key!=='ai'||!document.body.classList.contains('ai-hidden'));
}
function workspacePaneMetrics(){
  const workspace=document.querySelector('.workspace'),style=getComputedStyle(workspace),keys=visibleWorkspacePanes();
  const available=workspace.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-(keys.length-1)*8;
  const layout=activeWorkspaceLayout(),paneMin=conciseModeEnabled?CONCISE_WORKSPACE_PANE_MIN:WORKSPACE_PANE_MIN;
  const allWeights=[layout.left,1-layout.left-layout.right,layout.right];
  const weights=keys.map(key=>allWeights[workspaceLayout.order.indexOf(key)]);
  const scale=Math.min(1,available/keys.reduce((sum,key)=>sum+paneMin[key],0));
  const minima=keys.map(key=>paneMin[key]*scale),widths=[];
  let pending=keys.map((_,i)=>i),remaining=available;
  while(pending.length){
    const total=pending.reduce((sum,i)=>sum+weights[i],0);
    const limited=pending.filter(i=>remaining*weights[i]/total<minima[i]);
    if(!limited.length){for(const i of pending)widths[i]=remaining*weights[i]/total;break;}
    for(const i of limited){widths[i]=minima[i];remaining-=widths[i];}
    pending=pending.filter(i=>!limited.includes(i));
  }
  return {keys,available,allWeights,weights,minima,widths,layout};
}
function syncChatDockLimits(){
  const height=$('leftSidebar').clientHeight,handle=$('chatComposerResize'),input=$('chatInput');
  if(!height||document.body.classList.contains('remote-web-client'))return;
  const min=Math.max(150,Math.min(180,Math.round(height*.24)));
  const max=Math.max(min,Math.min(460,Math.floor(height*.6)));
  if(+handle.ariaValueMin===min&&+handle.ariaValueMax===max)return;
  handle.ariaValueMin=min;handle.ariaValueMax=max;
  input.style.setProperty('--chat-height-limit',max+'px');
  // The shared dock captures its bounds at bind time. Keep the saved preference
  // intact when a shorter window temporarily limits the visible height.
  bindChatDock();
  if(Number(localStorage.getItem('nai_chat_input_height'))>max){
    input.style.setProperty('--chat-height',max+'px');
    handle.ariaValueNow=max;
  }
}
function renderWorkspaceLayout(){
  const workspace=document.querySelector('.workspace'),metrics=workspacePaneMetrics();
  const {keys,widths,minima}=metrics;
  workspace.style.setProperty('--workspace-first-width',widths[0]+'px');
  workspace.style.setProperty('--workspace-last-width',widths.at(-1)+'px');
  workspace.style.gridTemplateColumns=keys.length===3
    ?'var(--workspace-first-width) 8px minmax(0,1fr) 8px var(--workspace-last-width)'
    :keys.length===2?'var(--workspace-first-width) 8px minmax(0,1fr)':'minmax(0,1fr)';
  for(const pane of workspace.querySelectorAll(':scope>[data-workspace-pane]')){
    const index=keys.indexOf(pane.dataset.workspacePane);pane.hidden=index===-1;
    pane.style.gridColumn=index===-1?'auto':String(index*2+1);pane.style.gridRow='1';
  }
  for(const [i,id] of ['leftDivider','rightDivider'].entries()){
    const bar=$(id);bar.hidden=i>=keys.length-1;bar.style.gridColumn=String(i*2+2);bar.style.gridRow='1';
    if(bar.hidden)continue;
    bar.setAttribute('aria-label','调整'+WORKSPACE_PANE_LABEL[keys[i]]+'与'+WORKSPACE_PANE_LABEL[keys[i+1]]+'之间的栏宽');
    bar.setAttribute('aria-valuemin',String(Math.round(minima[i])));
    bar.setAttribute('aria-valuemax',String(Math.round(widths[i]+widths[i+1]-minima[i+1])));
    bar.setAttribute('aria-valuenow',String(Math.round(widths[i])));
  }
  return metrics;
}
async function bindWorkspaceLayout() {
  const workspace=document.querySelector('.workspace');
  workspaceLayout={order:['ai','editor','viewer'],...await api.workspace_ui()};
  let saving=Promise.resolve(),draggedPane=null,hoverPane=null,hoverFrame=0;
  const panes=workspace.querySelectorAll(':scope>[data-workspace-pane]');
  const paintHover=()=>{
    hoverFrame=0;
    for(const pane of panes)pane.classList.toggle('pane-drop-target',pane===hoverPane);
  };
  const save=()=>{
    const snapshot=clone(workspaceLayout),write=()=>api.save_workspace_ui(snapshot);
    saving=saving.then(write,write);
    saving.catch(error=>toast('工作区布局保存失败：'+error.message,true));
    return saving;
  };
  const saveWidths=layout=>{
    if(layout===workspaceLayout)return save();
    const snapshot=clone(layout),write=()=>api.save_concise_workspace_ui(snapshot);
    saving=saving.then(write,write);
    saving.catch(error=>toast('简洁布局保存失败：'+error.message,true));
    return saving;
  };
  const clearDrag=()=>{
    cancelAnimationFrame(hoverFrame);hoverFrame=0;draggedPane=hoverPane=null;
    for(const pane of panes)pane.classList.remove('pane-drop-target','pane-drag-source');
  };
  const exchange=(source,target)=>{
    const order=workspaceLayout.order,a=order.indexOf(source),b=order.indexOf(target);
    [order[a],order[b]]=[order[b],order[a]];clearDrag();renderWorkspaceLayout();return save();
  };
  for(const pane of panes){
    const key=pane.dataset.workspacePane,handle=pane.querySelector('.workspace-pane-handle');
    handle.ondragstart=event=>{
      draggedPane=key;event.dataTransfer.setData('application/x-novelai-workspace-pane',key);event.dataTransfer.effectAllowed='move';
      pane.classList.add('pane-drag-source');event.stopPropagation();
    };
    handle.ondragend=clearDrag;
    handle.onkeydown=event=>{
      if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
      const keys=visibleWorkspacePanes(),target=keys[keys.indexOf(key)+(event.key==='ArrowLeft'?-1:1)];
      event.preventDefault();if(target)return exchange(key,target);
    };
    // Capture only our dedicated handle drags; image/file drags retain their own handlers.
    pane.addEventListener('dragover',event=>{
      if(!draggedPane)return;
      event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';
      const target=draggedPane===key?null:pane;
      if(target===hoverPane)return;
      const first=!hoverPane&&!hoverFrame;
      hoverPane=target;
      if(first)paintHover();
      else if(!hoverFrame)hoverFrame=requestAnimationFrame(paintHover);
    },true);
    pane.addEventListener('drop',event=>{
      if(!draggedPane)return;
      event.preventDefault();event.stopPropagation();
      if(draggedPane!==key)return exchange(draggedPane,key);
      clearDrag();
    },true);
  }
  for(const [index,id] of ['leftDivider','rightDivider'].entries()){
    const bar=$(id);let drag=null;
    const adjust=(delta,metrics)=>{
      const {keys,widths,minima,available,allWeights,weights,layout}=metrics,pair=widths[index]+widths[index+1];
      const first=Math.max(minima[index],Math.min(pair-minima[index+1],widths[index]+delta));
      const resized=widths.slice();resized[index]=first;resized[index+1]=pair-first;
      const totalWeight=weights.reduce((sum,value)=>sum+value,0),next=allWeights.slice();
      keys.forEach((key,i)=>{next[workspaceLayout.order.indexOf(key)]=resized[i]/available*totalWeight;});
      layout.left=next[0];layout.right=next[2];renderWorkspaceLayout();
    };
    bar.onpointerdown=event=>{
      if(event.button!==0)return;
      const layout=activeWorkspaceLayout();
      drag={x:event.clientX,metrics:workspacePaneMetrics(),left:layout.left,right:layout.right};
      bar.setPointerCapture(event.pointerId);document.body.classList.add('workspace-resizing');event.preventDefault();
    };
    let frame=0;
    const paint=()=>{frame=0;adjust(drag.delta,drag.metrics);};
    bar.onpointermove=event=>{
      if(!drag)return;
      drag.delta=event.clientX-drag.x;
      if(!frame)frame=requestAnimationFrame(paint);
    };
    bar.onpointerup=event=>{
      if(!drag)return;
      if(frame){cancelAnimationFrame(frame);paint();}
      const layout=drag.metrics.layout;drag=null;bar.releasePointerCapture(event.pointerId);
      document.body.classList.remove('workspace-resizing');return saveWidths(layout);
    };
    const cancel=()=>{
      if(!drag)return;
      cancelAnimationFrame(frame);frame=0;
      drag.metrics.layout.left=drag.left;drag.metrics.layout.right=drag.right;drag=null;
      document.body.classList.remove('workspace-resizing');renderWorkspaceLayout();
    };
    bar.onpointercancel=cancel;bar.onlostpointercapture=cancel;
    bar.onkeydown=event=>{
      if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
      event.preventDefault();const metrics=workspacePaneMetrics();adjust((event.key==='ArrowRight'?1:-1)*(event.shiftKey?32:16),metrics);return saveWidths(metrics.layout);
    };
    bar.ondblclick=()=>{const layout=activeWorkspaceLayout();layout.left=conciseModeEnabled ? .19 : .24;layout.right=conciseModeEnabled ? .54 : .40;renderWorkspaceLayout();return saveWidths(layout);};
  }
  let resizeFrame=0,visible=visibleWorkspacePanes().join();
  new ResizeObserver(()=>{if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;renderWorkspaceLayout();});}).observe(workspace);
  new MutationObserver(()=>{
    const next=visibleWorkspacePanes().join();if(next===visible)return;visible=next;renderWorkspaceLayout();
  }).observe(document.body,{attributes:true,attributeFilter:['class']});
  renderWorkspaceLayout();
}

function isTextEntry(target){
  return target instanceof Element && (target.isContentEditable||target.matches('input,textarea,select'));
}
function bindActionMenus(){
  let openMenu,composing=false;
  const close=()=>openMenu?.hidePopover();
  const modes=new MutationObserver(close);
  for(const trigger of document.querySelectorAll('.more-trigger')){
    const menu=trigger.popoverTargetElement;
    menu.addEventListener('beforetoggle',event=>{
      const opening=event.newState==='open';
      trigger.setAttribute('aria-expanded',String(opening));
      modes.disconnect();
      openMenu=opening?menu:null;
      if(!opening)return;
      const rect=trigger.getBoundingClientRect(),below=innerHeight-rect.bottom>=rect.top;
      menu.style.right=`clamp(6px, ${innerWidth-rect.right}px, 100vw - var(--menu-width, 0px) - 6px)`;
      menu.style.top=below?rect.bottom+4+'px':'auto';
      menu.style.bottom=below?'auto':innerHeight-rect.top+4+'px';
      menu.style.maxHeight=Math.max(rect.top,innerHeight-rect.bottom)-12+'px';
      modes.observe(document.body,{attributeFilter:['class']});
      modes.observe($('chatPanel'),{attributeFilter:['data-chat-mode']});
      for(const panel of document.querySelectorAll('.continuous-panel'))modes.observe(panel,{attributeFilter:['hidden']});
    });
  }
  // Close before an action opens its own dialog. Leave button IDs and handlers intact.
  document.addEventListener('click',event=>{
    if(openMenu&&event.target.closest('.more-trigger')?.popoverTargetElement!==openMenu&&
       (!openMenu.contains(event.target)||event.target.closest('button')&&!event.target.closest('#promptTagModeBar')))close();
  },true);
  window.addEventListener('resize',close);
  window.addEventListener('compositionstart',()=>{composing=true;},true);
  window.addEventListener('compositionend',()=>{composing=false;},true);
  window.addEventListener('keydown',event=>{
    const key=event.key,artist=event.altKey&&key.toLowerCase()==='a',reference=event.altKey&&['r','e'].includes(key.toLowerCase());
    const editShortcut=(event.ctrlKey||event.metaKey)&&['Enter','f','F','s','S'].includes(key);
    const folderKey=event.altKey&&['[',']'].includes(key);
    if(!artist&&!reference&&!editShortcut&&!folderKey&&!['Escape','Delete','F2','Enter'].includes(key))return;
    // Let the IME consume its native key without dispatching an application shortcut.
    if(event.isComposing||event.keyCode===229||composing){event.stopImmediatePropagation();return;}
    if(openMenu&&(key==='Escape'||key==='Delete'||artist||editShortcut||folderKey)){
      event.preventDefault();event.stopImmediatePropagation();
      if(key==='Escape'){
        const trigger=document.querySelector('.more-trigger[aria-expanded=true]');
        close();trigger.focus({preventScroll:true});
      }
      return;
    }
    if(artist&&document.querySelector('dialog[open],:popover-open')){
      event.preventDefault();event.stopImmediatePropagation();
    }
  },true);
}
function bind() {
  bindActionMenus();
  // Workflow and lineage can also be entered programmatically, without a toolbar click.
  let inStory=workflowActive,inLineage=lineageBrowserOpen;
  new MutationObserver(()=>{
    if(inStory!==workflowActive||(!inLineage&&lineageBrowserOpen))closeEditorOverlays();
    inStory=workflowActive;inLineage=lineageBrowserOpen;
  }).observe(document.body,{attributeFilter:['class']});
  stageManga.bindCommand();
  bindUISeamless();
  bindConciseAuditPeek();
  $('chatUseCurrentImage').onchange=syncConciseUseCurrentImage;
  $('conciseUseCurrentImageToggle').onclick=()=>$('chatUseCurrentImage').click();
  syncConciseUseCurrentImage();
  bindPreciseReferences();
  bindSendFilterControls();
  bindReferenceFilterControls();
  $('sendFilterPreview').addEventListener('toggle',scheduleSendFilterPreview);
  $('sendFilterPreviewTarget').addEventListener('change',scheduleSendFilterPreview);
  for (const id of ['positive','negative']) $(id).addEventListener('input',()=>{
    if(!workflowActive&&acceptPromptInput(promptEntries().find(e=>e.field===id),$(id)))persist();
  });
  $('seed').addEventListener('input',()=>{draft.seed=$('seed').value;persist(false);});
  for (const id of ['steps','scale','count']) $(id).addEventListener('input',()=>{
    draft[id]=Number($(id).value);persist(false);
    if(id==='steps')syncEditSavePoints();
    if(id!=='scale')scheduleCost();
    if(id==='count')syncV2AIComposer();
  });
  for (const id of ['sampler','noise_schedule']) $(id).addEventListener('change',()=>{draft[id]=$(id).value;persist(false);});
  $('draftTitle').addEventListener('input',()=>{draft.title=$('draftTitle').value;persist(false);});
  $('newDraftBtn').onclick=()=>newDraft('blank');
  $('newCopyDraftBtn').onclick=()=>newDraft('copy');
  $('model').addEventListener('change',()=>{draft.model=$('model').value;renderStageSpec();persist();scheduleCost();renderPreciseReferences();});
  $('size').addEventListener('change',()=>{
    if ($('size').value === 'custom') openAdvanced();
    else { [draft.width,draft.height]=$('size').value.split(',').map(Number);renderSize();persist();scheduleCost(); }
  });
  $('randomSeed').onclick=()=>{draft.seed='';$('seed').value='';persist(false);};
  for (const [id,key] of [['characterName','name'],['characterPositive','positive'],['characterNegative','negative']]) {
    $(id).addEventListener('input',()=>{
      if(workflowActive)return;
      const empty = !draft.characters.length;
      const owner=character();
      if(key==='name')owner.name=$(id).value;
      else if(!acceptPromptInput(promptEntries().find(e=>e.field===id),$(id)))return;
      if (empty) {
        const caret = $(id).selectionStart;
        renderCharacters(); $(id).focus(); $(id).setSelectionRange(caret,caret);
      }else if(key==='name')renderCharacterName();
      persist(empty||key!=='name');
    });
  }
  bindCharacterTabEditing();
  bindCharacterCoords();
  $('addCharacter').onclick=async()=>{
    await checkpoint('添加角色前');
    draft.characters.push(newPromptCharacter(`角色 ${draft.characters.length+1}`));
    activeCharacter=draft.characters.length-1;sourceIds.character=null;renderCharacters();renderPresets();persist();$('characterName').focus();
  };
  $('removeCharacter').onclick=removeActiveCharacter;
  $('presetTabs').onclick=e=>{const b=e.target.closest('[data-kind]');if(b){kind=b.dataset.kind;renderPresets();}};
  $('presetSearch').oninput=renderPresets;
  $('presetList').onclick=e=>{const b=e.target.closest('[data-preset]');if(b)togglePreset(presetById(b.dataset.preset));};
  $('saveCharacter').onclick=()=>openSave('character');$('saveBase').onclick=()=>openSave('base');$('saveFull').onclick=()=>openSave('full');
  $('confirmSavePreset').onclick=()=>savePreset(false);$('overwritePreset').onclick=()=>savePreset(true);
  $('saveDialog').querySelector('form').onsubmit=e=>{if(e.submitter && e.submitter.value==='cancel')return;e.preventDefault();savePreset(false);};
  document.querySelectorAll('[data-copy]').forEach(b=>b.onclick=e=>{e.preventDefault();copyVariablePromptField(b.dataset.copy);});
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).close());
  document.querySelectorAll('dialog:not(#quickCommandDialog,#aiQuickSwitcherPopover)').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){if((d.id==='deleteDialog'&&deletingImage)||(d.id==='chatDeleteDialog'&&chatBusy)||(d.id==='moveDialog'&&movingImages))return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}}));
  $('advancedBtn').onclick=openAdvanced;
  $('swapSize').onclick=swapSize;
  $('advancedDialog').addEventListener('close',renderSize);
  for (const id of ['width','height']) $(id).addEventListener('input',previewAdvancedCost);
  $('refreshBalance').onclick=async()=>{await refreshBalance();toast('余额已刷新');};
  $('freePreset').onclick=useFreePreset;
  $('stepCostBtn').onclick=showStepCosts;
  $('stepCosts').onclick=e=>{const b=e.target.closest('[data-steps]');if(b){draft.steps=Number(b.dataset.steps);$('stepCostDialog').close();renderDraft();persist();}};
  $('applyAdvanced').onclick=applyAdvanced;
  $('importBtn').onclick=importImages;$('emptyImport').onclick=importImages;
  bindGalleryDrag();
  $('gallery').addEventListener('scroll',({currentTarget:gallery})=>{
    galleryScrolled=gallery.scrollTop>0;
    if(galleryHasMore&&!galleryLoadingMore&&!galleryLoadMoreError&&galleryScrolled&&
       gallery.scrollTop+gallery.clientHeight>=gallery.scrollHeight-480)void loadMoreGallery();
  },{passive:true});
  $('gallery').onclick=e=>{
    if(performance.now()<galleryIgnoreClickUntil)return;
    const jump=e.target.closest('[data-jump-folder-image]');
    if(jump){
      if(jump.hidden||batchSelecting||galleryDrag||deletingImage||switchingImage)return;
      return jumpToImageFolder(jump.dataset.jumpFolderImage).catch(toastError);
    }
    const remove=e.target.closest('[data-delete-image]');
    if(remove){deleteImage(remove.dataset.deleteImage,remove);return;}
    const b=e.target.closest('[data-image]');
    if(b){
      if(batchSelecting||e.ctrlKey||e.metaKey||e.shiftKey)toggleBatchImage(b.dataset.image,e.shiftKey);
      else{galleryRangeAnchor=b.dataset.image;return activateGalleryImage(b.dataset.image).catch(error=>toast('切图失败：'+error.message,true));}
    }
  };
  $('batchSelectBtn').onclick=()=>{if(batchSelecting)cancelGallerySelection();else{batchSelecting=true;batchSelection.clear();galleryRangeAnchor=null;syncGalleryChecks();}};
  $('cancelImageSelection').onclick=cancelGallerySelection;
  $('selectAllImages').onclick=()=>{batchSelection=new Set(images.map(im=>im.id));syncGalleryChecks();};
  $('clearImageSelection').onclick=()=>{batchSelection.clear();galleryRangeAnchor=null;syncGalleryChecks();};
  $('deleteBatchBtn').onclick=deleteSelectedImages;
  $('batchCompareBtn').onclick=()=>openImageCompare(selectedGalleryRows(galleryDisplayImages(),batchSelection));
  $('batchMangaBtn').onclick=()=>openMangaStudio(galleryMangaItems());
  $('gallery').addEventListener('keydown',e=>{
    if(e.key==='Escape'&&batchSelecting){e.preventDefault();cancelGallerySelection();$('batchSelectBtn').focus();}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault();batchSelecting=true;batchSelection=new Set(images.map(im=>im.id));syncGalleryChecks();$('selectAllImages').focus();}
  });
  bindImagePreview();
  $('deleteImageBtn').onclick=()=>deleteImage(selected.id);
  $('locateImageBtn').onclick=()=>api.locate_image(selected.id);
  $('copyImageFileBtn').onclick=()=>copyImageFile(selected.id);
  $('trashBtn').onclick=showTrash;
  $('trashList').onclick=e=>{const b=e.target.closest('[data-purge-image]');if(b)requestPermanentDelete('trash',b.dataset.purgeImage,b);};
  $('emptyTrashBtn').onclick=()=>requestPermanentDelete('all',null,$('emptyTrashBtn'));
  $('deleteConfirm').onclick=confirmPermanentDelete;
  $('deleteCancel').onclick=()=>$('deleteDialog').close();
  $('deleteDialog').addEventListener('cancel',e=>{if(deletingImage)e.preventDefault();});
  $('deleteDialog').addEventListener('close',()=>{pendingDelete=null;});
  bindGalleryQuickActions();
  $('imageSearch').oninput=()=>{clearTimeout(searchTimer);renderGalleryNavigation();searchTimer=setTimeout(()=>refreshImages('view').catch(error=>toast('搜索失败：'+error.message,true)),250);};
  $('favoriteFilter').onclick=()=>{favoriteOnly=!favoriteOnly;$('favoriteFilter').textContent=favoriteOnly?'★':'☆';renderGalleryNavigation();refreshImages('view');};
  $('favoriteBtn').onclick=toggleFavorite;
  const reuseSelectedImage=()=>workflowActive?useWorkflowImage():selected&&activateGalleryImage(selected.id,false,false).catch(toastError);
  $('reuseBtn').onclick=reuseSelectedImage;$('inspectReuse').onclick=reuseSelectedImage;
  $('inspectBtn').onclick=showRecord;
  $('copyAll').title=advancedPromptsActive()?'复制全部未锁定提示词与参数':'复制普通提示词与参数';
  $('copyAll').onclick=()=>copyText(formatForAI(variableDraftForCopy()));
  $('copyRecord').onclick=()=>copyText(formatForAI(composePromptCores(archivedPromptDraft(selected.snapshot))));
  $('exportBtn').onclick=async()=>{
    const id=selected.id;
    await flushPendingImageDraft();
    if(await api.export_image(id))toast('已导出 PNG');
  };
  $('folderBtn').onclick=()=>api.open_folder();
  $('openGalleryFolder').onclick=()=>api.open_folder(galleryFolder);
  bindFolderRemoval();
  $('archiveFolder').onchange=async()=>{
    const name=JSON.parse($('archiveFolder').value);
    archiveFolder=name;renderDraftContext();const write=()=>api.set_archive_folder(name);archiveFolderSave=archiveFolderSave.then(write,write);await archiveFolderSave;
  };
  $('accountBtn').onclick=()=>$('accountDialog').showModal();
  $('connectBtn').onclick=async()=>{await connect();$('accountDialog').close();};
  $('tokenPage').onclick=()=>api.token_page();
  bindRelayAccount();
  $('generateBtn').onclick=()=>generate();$('quickRegenBtn').onclick=()=>generate(1);
  $('stopBtn').onclick=()=>stopGenerationJobs(false);$('stopBtn').textContent='取消等待';
  $('stopBtn').title='取消普通生图等待；连续出图和小说生图请在各自面板中停止';
  $('failedGenerationJobs').onclick=e=>{
    const claim=e.target.closest('[data-claim-generation]');
    if(claim){
      const task=failedGenerationJobs.get(Number(claim.dataset.claimGeneration));
      if(!task.inFlight)void resumeRelayResult(task.relayKey).then(message=>toast(message),error=>toast(error.message,true));
      return;
    }
    const retry=e.target.closest('[data-retry-generation]'),dismiss=e.target.closest('[data-dismiss-generation]');
    if(retry)openGenerationRetry(Number(retry.dataset.retryGeneration));
    if(dismiss){failedGenerationJobs.delete(Number(dismiss.dataset.dismissGeneration));renderFailedGenerationJobs();}
  };
  $('generationRetryConfirm').onclick=confirmGenerationRetry;
  $('generationRetryDialog').addEventListener('close',()=>{generationRetryTarget=null;});
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.defaultPrevented)return;
    if(e.key==='F2' && selected && !selected.missing && !e.target.closest('input,textarea,select,[contenteditable]') && !document.querySelector('dialog[open]')) {e.preventDefault();focusImageTitle();return;}
    if(isGalleryDeleteKey(e)&&!galleryDrag&&
       !document.querySelector('dialog[open],:popover-open,:is(#galleryBrowseDialog,#conciseAuditPopover,#appGuidePopover,#liveMangaBoard):not([hidden])')) {
      const focused=document.activeElement.closest('#gallery .thumb-item')?.querySelector('[data-delete-image]');
      if(batchSelecting){
        if(batchSelection.size){e.preventDefault();deleteSelectedImages();}
      }else if(focused||selected){
        e.preventDefault();
        if(focused&&focused.dataset.deleteImage!==selected?.id)deleteImage(focused.dataset.deleteImage,focused);
        else deleteImage(selected.id);
      }
      return;
    }
    if(e.ctrlKey&&e.key==='Enter'){
      if(e.defaultPrevented||e.repeat||document.querySelector('dialog[open]'))return;
      const target=e.target;
      if(target instanceof Element&&target.closest('dialog,#chatPanel,[contenteditable],input,textarea,select,button')&&
         !Object.hasOwn(PROMPT_FIELDS,target.id)&&target.id!=='generateBtn')return;
      e.preventDefault();generate();
    }
    if(e.ctrlKey&&e.key.toLowerCase()==='s'){
      e.preventDefault();
      if(!document.querySelector('#saveDialog[open],#aiQuickSaveDialog[open]'))openSave('full');
    }
  });
  document.addEventListener('dragover',e=>{e.preventDefault();if(galleryDrag||e.dataTransfer.types.includes(GALLERY_DRAG_MIME)||(typeof artistGalleryDrag!=='undefined'&&artistGalleryDrag)||!e.dataTransfer.types.includes('Files'))return;$('imageStage').classList.add('dragover');});
  document.addEventListener('paste',e=>{
    if(typeof openPromptPaste!=='function'||e.target.closest('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]'))return;
    const text=e.clipboardData.getData('text/plain');
    if(text.trim()){e.preventDefault();openPromptPaste(text);}
  });
  document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('imageStage').classList.remove('dragover');});
  document.addEventListener('drop',async e=>{
    e.preventDefault();$('imageStage').classList.remove('dragover');
    if(e.dataTransfer.types.includes(FOLDER_ORDER_DRAG_MIME))return;
    if(galleryDrag||e.dataTransfer.types.includes(GALLERY_DRAG_MIME)){clearGalleryDrag();return;}
    if(typeof artistGalleryDrag!=='undefined'&&artistGalleryDrag){clearArtistGalleryDrag();return;}
    let files;
    try{files=droppedGalleryImages([...e.dataTransfer.files]);}
    catch(error){toastError(error);return;}
    let last=null,count=0;
    for(const {file,sidecar} of files){
      if(files.length>1)showImageImportProgress(count+1,files.length);
      try{
        const encoded=await readDroppedFile(file);
        last=sidecar?await api.import_bytes(file.name,encoded,await readDroppedFile(sidecar)):await api.import_bytes(file.name,encoded);
        count++;
      }catch(error){
        if(files.length===1)throw error;
        return showImageImportFailure(`已导入 ${count} 张，文件「${file.name}」导入失败：${error.message}，未处理 ${files.length-count-1} 张`);
      }
    }
    if(last){await revealImage(last);await reuseImage();toast(`已导入 ${count} 张`);}
  });
  window.addEventListener('blur',()=>flushPendingImageDraft().catch(reportSaveFailure));
  bindFeatureHelp();
  bindPromptEditor();
  bindPromptCores();
  bindPromptChunks();
  bindMobileControls();
}

const PROMPT_FIELDS = {
  styleCorePositive:'画风核心正面',styleCoreNegative:'画风核心负面',characterCorePositive:'角色核心正面',characterCoreNegative:'角色核心负面',
  positive:'画面正面', negative:'画面负面', characterPositive:'人物正面', characterNegative:'人物负面',
  scenePositive:'本镜场景正面', sceneNegative:'本镜场景负面', actionPositive:'人物动作正面', actionNegative:'人物动作负面',
  basisPositive:'固定画风正面', basisNegative:'固定画风负面', basisCharacterPositive:'人物基础正面', basisCharacterNegative:'人物基础负面',
};
let promptToolsReady = false, promptTokenTimer, promptTokenSerial = 0, promptTokenData = null;
let promptEditorId = '', promptReturnFocus, promptMatches = [], promptMatchIndex = -1;

function promptEntries() {
  const entries = [];
  function pair(prefix, title, owner, positiveField, negativeField, readOnly = false) {
    for (const side of ['positive','negative']) entries.push({id:prefix+':'+side,
      title:title+(side==='positive'?'正面':'负面'),owner,key:side,side,readOnly,
      field:side==='positive'?positiveField:negativeField});
  }
  if (!workflowActive) {
    pair('base','画面',draft,'positive','negative');
    draft.characters.forEach((c,i)=>pair('char'+i,c.name+' · ',c,i===activeCharacter?'characterPositive':null,i===activeCharacter?'characterNegative':null));
  } else {
    const s = workflowScene();
    pair('basis','固定画风 · ',s.basis,'basisPositive','basisNegative',s.locked);
    pair('scene','本镜场景 · ',s,'scenePositive','sceneNegative');
    s.basis.characters.forEach((c,i)=>{
      pair('basisChar'+i,c.name+' · 基础',c,i===workflowCharacter?'basisCharacterPositive':null,i===workflowCharacter?'basisCharacterNegative':null,s.locked);
      pair('action'+i,c.name+' · 动作',s.actions[i],i===workflowCharacter?'actionPositive':null,i===workflowCharacter?'actionNegative':null);
    });
  }
  const workspace=ensurePromptCores(coreWorkspace());
  function corePair(prefix,title,owner,pos,neg){
    for(const side of ['positive','negative'])entries.push({id:prefix+':'+side,title:title+(side==='positive'?'正面':'负面'),owner:owner.core,key:side,side,readOnly:owner.core[side+'_locked'],isCore:true,coreOwner:owner,field:side==='positive'?pos:neg});
  }
  if(advancedPromptsActive()){
    corePair('styleCore','画风核心',workspace,'styleCorePositive','styleCoreNegative');
    workspace.characters.forEach((c,i)=>corePair('charCore'+i,c.name+' · 核心',c,i===coreCharacterIndex()?'characterCorePositive':null,i===coreCharacterIndex()?'characterCoreNegative':null));
  }
  appendChunkPromptEntries(entries,workspace);
  return entries;
}
function promptEntryText(entry) {
  if(entry.isCore||entry.isChunk||/^basis(?:Char\d+)?:/.test(entry.id))return entry.owner[entry.key];
  return ordinaryPromptText(entry.owner,chunkOwner(entry),entry.side);
}
function setPromptEntryText(entry,value) {
  if(entry.isChunk){entry.owner[entry.key]=resolveChunkText(value);return;}
  if(entry.isCore||/^basis(?:Char\d+)?:/.test(entry.id)){entry.owner[entry.key]=value;return;}
  setOrdinaryPromptText(entry.owner,chunkOwner(entry),entry.side,value);
}
function acceptPromptInput(entry,area) {
  try{setPromptEntryText(entry,area.value);return true;}
  catch(error){area.value=promptEntryText(entry);toast(error.message);return false;}
}
function promptEntry() { return promptEntries().find(e=>e.id===promptEditorId); }
function renderPromptNav() {
  $('promptEditorNav').innerHTML = promptEntries().map(e=>`<button type="button" data-prompt-entry="${e.id}" class="${e.id===promptEditorId?'active':''}" aria-current="${e.id===promptEditorId?'true':'false'}"><span>${escapeHTML(e.title)}</span><small data-prompt-count="${e.id}">${e.readOnly?'锁定 · ':''}…</small></button>`).join('');
  renderPromptTokenLabels();
}
function showPromptEntry(id, focus = true) {
  promptEditorId = id;
  const characterMatch=id.match(/^(char|basisChar|action|charCore|charChunk)(\d+):/);
  if(characterMatch){
    if(workflowActive){workflowCharacter=Number(characterMatch[2]);renderWorkflowCharacters();if($('basisDialog').open)renderBasisDialog();}
    else{activeCharacter=Number(characterMatch[2]);renderCharacters();}
  }
  const entry = promptEntry();
  $('promptEditorTitle').textContent = entry.title;
  $('promptEditorText').value = promptEntryText(entry);
  $('promptEditorText').readOnly = entry.readOnly;
  $('promptEditorUnlock').hidden = !entry.readOnly && !entry.isCore && !entry.isChunk;
  $('promptEditorUnlock').textContent=entry.isChunk?(entry.readOnly?'解锁词块':'锁定词块'):entry.isCore?(entry.readOnly?'解锁核心':'锁定核心'):'解锁本镜基础';
  $('promptEditorUnlock').disabled = false;
  $('promptEditorMode').textContent = entry.readOnly?(entry.isChunk?'提示词块已锁定':entry.isCore?'核心已锁定':'本镜基础已锁定'):'修改自动保存';
  renderPromptNav(); renderPromptHighlights(); renderPromptTokenLabels();
  renderChunkInstances();
  $('promptEditorText').scrollTop=0;
  if(focus)$('promptEditorText').focus();
}
function openPromptEditor(field = null) {
  if(!$('promptEditorDialog').open){
    promptReturnFocus=document.activeElement;
    if(!workflowActive && (field==='characterPositive'||field==='characterNegative'||field==='characterCorePositive'||field==='characterCoreNegative') && !draft.characters.length){character();renderCharacters();}
    const entries=promptEntries();
    const entry=entries.find(e=>e.field===field)||entries.find(e=>e.id===promptEditorId)||entries[0];
    $('promptEditorDialog').showModal();showPromptEntry(entry.id);
    updatePromptMatches(false);
  }
}
function editExpandedPrompt() {
  const entry=promptEntry();
  if(entry.readOnly)return;
  if(acceptPromptInput(entry,$('promptEditorText'))){
    if(entry.field){
      $(entry.field).value=promptEntryText(entry);
      refreshPromptTags(entry.field);
    }else if(entry.isChunk){
      for(const chip of document.querySelectorAll('[data-chunk-instance="'+CSS.escape(entry.owner.id)+'"] .chunk-label'))chip.title=entry.owner.text;
    }
    coreChanged();
    if(workflowActive&&(entry.isCore||entry.id.startsWith('basis')))renderWorkflowBasisSummary();
  }
  if($('promptFind').value)updatePromptMatches(false);
}
function findPromptMatches(text, query) {
  if(!query)return [];
  const pattern=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');
  return [...text.matchAll(pattern)].map(m=>({start:m.index,end:m.index+m[0].length}));
}
function updatePromptMatches(jump = true) {
  const query=$('promptFind').value, all=$('promptFindScope').value==='all';
  promptMatches=query?(all?promptEntries():[promptEntry()]).flatMap(e=>findPromptMatches(promptEntryText(e),query).map(m=>({...m,id:e.id}))):[];
  promptMatchIndex=-1;
  $('promptFindStatus').textContent=query?(promptMatches.length?`${promptMatches.length} 处匹配`:'没有匹配'):'输入关键词';
  $('promptFindPrev').disabled=$('promptFindNext').disabled=!promptMatches.length;
  renderPromptHighlights();
  if(jump&&promptMatches.length)jumpPromptMatch(1,false);
}
function jumpPromptMatch(direction, focus = false) {
  if(!promptMatches.length)return;
  promptMatchIndex=promptMatchIndex<0?(direction>0?0:promptMatches.length-1):(promptMatchIndex+direction+promptMatches.length)%promptMatches.length;
  const match=promptMatches[promptMatchIndex];
  if(match.id!==promptEditorId)showPromptEntry(match.id,false);
  $('promptFindStatus').textContent=`${promptMatchIndex+1} / ${promptMatches.length}`;
  renderPromptHighlights();
  const area=$('promptEditorText'),mark=$('promptEditorHighlights').querySelector('.current-match');
  area.setSelectionRange(match.start,match.end);
  if(mark)area.scrollTop=Math.max(0,mark.offsetTop-area.clientHeight/3);
  syncPromptScroll();
  if(focus)area.focus();
}
function renderPromptHighlights() {
  if(!$('promptFind').value){
    if($('promptEditorHighlights').hasChildNodes())$('promptEditorHighlights').replaceChildren();
    return;
  }
  const area=$('promptEditorText'), text=area.value, matches=findPromptMatches(text,$('promptFind').value);
  const active=promptMatches[promptMatchIndex];
  let cursor=0,html='';
  for(const m of matches){
    html+=escapeHTML(text.slice(cursor,m.start));
    const selected=active&&active.id===promptEditorId&&active.start===m.start;
    html+=`<mark class="${selected?'current-match':''}">${escapeHTML(text.slice(m.start,m.end))}</mark>`;cursor=m.end;
  }
  $('promptEditorHighlights').innerHTML=html+escapeHTML(text.slice(cursor))+'\n';
  syncPromptScroll();
}
function syncPromptScroll() {
  if(!$('promptFind').value)return;
  $('promptEditorHighlights').scrollTop=$('promptEditorText').scrollTop;
  $('promptEditorHighlights').scrollLeft=$('promptEditorText').scrollLeft;
}
function openPromptFind() {
  const active=document.activeElement;
  const selection=active.tagName==='TEXTAREA'?active.value.slice(active.selectionStart,active.selectionEnd):'';
  openPromptEditor(Object.hasOwn(PROMPT_FIELDS,active.id)?active.id:null);
  if(selection)$('promptFind').value=selection;
  $('promptFind').focus();$('promptFind').select();updatePromptMatches();
}
const promptTokenCache=new Map(),promptTokenReads=new Map();
async function cachedPromptCounts(model,texts){
  const byText=new Map(),missing={},counts={},waits=new Set();
  for(const [id,text] of Object.entries(texts)){
    if(byText.has(text)){byText.get(text).ids.push(id);continue;}
    const key=model+'\0'+text,entry=promptTokenCache.get(key)||promptTokenReads.get(key)||{};
    byText.set(text,{key,ids:[id],entry});
    if(entry.pending)waits.add(entry.pending);
    else if(entry.count===undefined)missing[id]=text;
  }
  const ids=Object.keys(missing);
  if(ids.length){
    const batch=api.prompt_tokens(model,missing).then(result=>{
      for(const id of ids)byText.get(missing[id]).entry.count=result.counts[id];
    }).finally(()=>{
      for(const id of ids){
        const {key,entry}=byText.get(missing[id]);
        promptTokenReads.delete(key);delete entry.pending;
      }
    });
    for(const id of ids){
      const {key,entry}=byText.get(missing[id]);
      entry.pending=batch;promptTokenReads.set(key,entry);
    }
    waits.add(batch);
  }
  if(waits.size)await Promise.all(waits);
  for(const {key,ids,entry} of byText.values()){
    for(const id of ids)counts[id]=entry.count;
    promptTokenCache.delete(key);promptTokenCache.set(key,entry);
    if(promptTokenCache.size>256)promptTokenCache.delete(promptTokenCache.keys().next().value);
  }
  return {counts};
}
function schedulePromptTokens() {
  if(!promptToolsReady)return;
  for(const button of promptClearButtons)button.disabled=!$(button.dataset.promptClear).value;
  clearTimeout(promptTokenTimer);
  const serial=++promptTokenSerial;
  promptTokenTimer=setTimeout(()=>updatePromptTokens(serial),120);
}
async function updatePromptTokens(serial) {
  try{
    const entries=promptEntries(), job=composePromptCores(workflowActive?composeWorkflowDraft():draft), model=draft.model;
    const texts=Object.fromEntries(entries.map(e=>[e.id,(e.isCore||e.isChunk)?e.owner[e.key]:composeChunkSide({...chunkOwner(e),core:emptyPromptCore(),[e.side]:promptEntryText(e)},e.side)]));
    for(const side of ['positive','negative']){
      texts['totalBase:'+side]=job[side];
      job.characters.forEach((c,i)=>texts[`totalChar${i}:${side}`]=c[side]);
    }
    const result=await cachedPromptCounts(model,texts);
    if(serial!==promptTokenSerial)return;
    const total={positive:0,negative:0};
    for(const [key,count] of Object.entries(result.counts))if(key.startsWith('total'))total[key.split(':')[1]]+=count;
    promptTokenData={...result,total,model};renderPromptTokenLabels();
  }catch(error){
    if(serial!==promptTokenSerial)return;
    promptTokenData=null;
    document.querySelectorAll('.prompt-meter').forEach(el=>{el.textContent='Token 计数失败';el.title=error.message||String(error);});
    document.querySelectorAll('.prompt-mini-token').forEach(el=>{el.textContent='!';el.title=error.message||String(error);});
    document.querySelectorAll('[data-prompt-count]').forEach(el=>el.textContent='计数失败');
    $('promptEditorTokens').textContent='Token 计数失败：'+(error.message||String(error));
  }
}
function renderPromptTokenLabels() {
  if(!promptToolsReady||!promptTokenData)return;
  const {counts,total}=promptTokenData;
  const entries=promptEntries();
  document.querySelectorAll('.prompt-meter').forEach(meter=>{
    if(!entries.some(e=>e.field===meter.dataset.tokenField)){
      meter.textContent='未添加角色';meter.title='添加角色后显示该角色的 Token 用量';
      meter.classList.remove('over-limit');meter.style.setProperty('--token-fill','0%');
      const mini=document.querySelector(`[data-mini-field="${meter.dataset.tokenField}"]`);
      mini.textContent='';mini.classList.remove('over-limit');
    }
  });
  function summary(entry){
    const used=counts[entry.id],sum=total[entry.side];
    return {used,sum,title:`本框 ${used} Tokens；${entry.side==='positive'?'正面':'负面'}合计 ${sum} Tokens（无预算上限）`};
  }
  for(const entry of entries){
    if(!Object.hasOwn(counts,entry.id))continue;
    const data=summary(entry);
    if(entry.field){
      const meter=document.querySelector(`[data-token-field="${entry.field}"]`);
      meter.innerHTML=`<span>本框 ${data.used}</span> · <span>合计 ${data.sum} Tokens</span>`;meter.title=data.title;
      const mini=document.querySelector(`[data-mini-field="${entry.field}"]`);
      mini.textContent=data.used;mini.title=data.title;mini.classList.remove('over-limit');
      meter.classList.remove('over-limit');
      meter.style.setProperty('--token-fill','0%');
    }
    const nav=document.querySelector(`[data-prompt-count="${entry.id}"]`);
    if(nav)nav.textContent=(entry.readOnly?'锁定 · ':'')+data.used+' Tokens';
  }
  if($('promptEditorDialog').open){
    const entry=promptEntry();
    if(!Object.hasOwn(counts,entry.id))return;
    const data=summary(entry);
    $('promptEditorTokens').textContent=`本框 ${data.used} · 合计 ${data.sum} Tokens`;
    $('promptEditorTokens').title=data.title;$('promptEditorTokens').classList.remove('over-limit');
    $('promptEditorTokenBar').max=Math.max(data.sum,data.used,1);$('promptEditorTokenBar').value=data.used;
  }
}
// Scan a same-length copy so the original bytes inside weighted/quoted groups
// survive intact, including their commas, line breaks and deliberate spacing.
function tidyPromptText(source){
  const parsed=scanPromptTags(source.replace(/[，\n]/g,','));
  if(!parsed.safe){toast(parsed.reason+'；原文未改动',true);return source;}
  const seen=new Set();
  let result='',end=0;
  for(const tag of parsed.tags){
    let text=source.slice(tag.start,tag.end);
    if(!/::|[{}\[\]()"\\]/.test(text)){
      text=text.replace(/\s+/g,' ');
      if(seen.has(text))continue;
      if(text.length<=64)seen.add(text);
    }
    if(result)result+=source.slice(end,tag.start).includes('\n')?',\n':', ';
    result+=text;end=tag.end;
  }
  return result;
}
const promptClearButtons=[];
function bindPromptActions(area,tools){
  const field=area.id;
  const tidy=document.createElement('button'),clear=document.createElement('button');
  tidy.type=clear.type='button';
  tidy.dataset.promptTidy=clear.dataset.promptClear=field;
  tidy.textContent='整理';clear.textContent='清空';
  tidy.title='整理逗号、空格和重复短词，保留权重组 · Ctrl+Z 撤回';
  clear.title='连点两下清空本框 · Ctrl+Z 撤回';
  tools.append(tidy,clear);promptClearButtons.push(clear);
  let blockUndo;
  area.addEventListener('input',()=>{
    clearArmedDelete('prompt');clear.disabled=!area.value;blockUndo=null;
  });
  tidy.onclick=clear.onclick=async event=>{
    event.preventDefault();
    const view=promptTagViews.get(field);
    if(!area.value||!promptTagWritable(view))return;
    const binding=promptTagBinding(view),empty=event.currentTarget===clear;
    if(empty&&!armDeleteButton(clear,'prompt',JSON.stringify([binding.workspace,binding.entryId,binding.source]),'再点清空','再点清空本框')){
      const pending=armedDelete;
      setTimeout(()=>{if(pending===armedDelete)clearArmedDelete('prompt');},3000);
      return;
    }
    const next=empty?'':tidyPromptText(binding.source);
    if(next===binding.source)return;
    const current=draftEditBinding();
    await checkpoint((empty?'清空':'整理')+PROMPT_FIELDS[field]+'前');
    if(!current()||!samePromptTagBinding(view,binding)||!promptTagWritable(view))
      return toast('提示词或工作区已变化，未改动',true);
    if(area.getClientRects().length){
      // Keep the browser's text undo/redo chain, not just the draft checkpoint.
      area.focus();
      if(document.activeElement!==area)return toast('请先关闭正在操作的弹窗',true);
      area.select();
      if(!document.execCommand(empty?'delete':'insertText',false,next))toast('无法修改提示词',true);
      closePromptTagSuggestions();
    }else if(commitPromptTagChange(view,binding,next)){
      // In block view the source textarea is hidden, so native undo cannot target it.
      blockUndo={binding:promptTagBinding(view),source:binding.source};
      tidy.focus();
    }
  };
  tools.addEventListener('keydown',event=>{
    if(!blockUndo||event.isComposing||event.altKey||event.shiftKey||!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='z')return;
    event.preventDefault();
    commitPromptTagChange(promptTagViews.get(field),blockUndo.binding,blockUndo.source);
    blockUndo=null;
  });
}
function bindPromptEditor() {
  const icon='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/></svg>';
  for(const [id,title] of Object.entries(PROMPT_FIELDS)){
    const area=$(id),label=area.closest('.prompt'),heading=label.querySelector(':scope > span');
    const tools=document.createElement('span');tools.className='prompt-tools';
    const mini=document.createElement('span');mini.className='prompt-mini-token';mini.dataset.miniField=id;tools.append(mini);
    const copy=heading.querySelector('.copy');if(copy)tools.append(copy);
    if(['positive','negative','characterPositive','characterNegative'].includes(id))bindPromptActions(area,tools);
    const lock=heading.querySelector('.core-lock');if(lock)tools.append(lock);
    const expand=document.createElement('button');expand.type='button';expand.className='prompt-expand';expand.dataset.expandPrompt=id;
    expand.title='展开'+title;expand.setAttribute('aria-label','展开'+title);expand.innerHTML=icon;
    expand.onclick=e=>{e.preventDefault();openPromptEditor(id);};tools.append(expand);heading.append(tools);
    const meter=document.createElement('div');meter.className='prompt-meter';meter.dataset.tokenField=id;meter.textContent='Tokens …';label.append(meter);
  }
  $('promptEditorBtn').onclick=()=>openPromptEditor();
  $('promptEditorCopyAll').onclick=copyAllEditorPrompts;
  $('promptEditorNav').onclick=e=>{const b=e.target.closest('[data-prompt-entry]');if(b){showPromptEntry(b.dataset.promptEntry);updatePromptMatches(false);}};
  $('promptEditorText').addEventListener('input',editExpandedPrompt);
  $('promptEditorText').addEventListener('scroll',syncPromptScroll,{passive:true});
  $('promptFind').oninput=()=>updatePromptMatches();$('promptFindScope').onchange=()=>updatePromptMatches();
  $('promptFindPrev').onclick=()=>jumpPromptMatch(-1);$('promptFindNext').onclick=()=>jumpPromptMatch(1);
  $('promptFindClear').onclick=()=>{$('promptFind').value='';updatePromptMatches(false);$('promptFind').focus();};
  $('promptEditorUnlock').onclick=()=>{const e=promptEntry();if(e.isChunk)return toggleChunkLock(e.id,e.owner.id).then(()=>showPromptEntry(promptEditorId));if(e.isCore)return togglePromptCore(e.coreOwner,e.side);workflowScene().locked=false;workflowEdited();renderWorkflowBasisSummary();if($('basisDialog').open)renderBasisDialog();showPromptEntry(promptEditorId);};
  $('promptEditorDialog').addEventListener('close',()=>{flushPendingImageDraft().catch(reportSaveFailure);promptReturnFocus?.focus();});
  document.addEventListener('keydown',e=>{
    if(e.isComposing)return;
    const editor=$('promptEditorDialog').open;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){
      if(!editor&&document.querySelector('dialog[open]')&&!$('basisDialog').open)return;
      e.preventDefault();e.stopImmediatePropagation();openPromptFind();return;
    }
    if(!editor)return;
    if(e.key==='F3'||(e.key==='Enter'&&e.target.closest('.prompt-findbar'))){e.preventDefault();e.stopImmediatePropagation();jumpPromptMatch(e.shiftKey?-1:1);return;}
    if(e.key==='Escape'&&$('promptFind').value){e.preventDefault();e.stopImmediatePropagation();$('promptFind').value='';updatePromptMatches(false);$('promptEditorText').focus();return;}
    if((e.ctrlKey||e.metaKey)&&(e.key==='Enter'||e.key.toLowerCase()==='s')){e.preventDefault();e.stopImmediatePropagation();flush().catch(reportSaveFailure);}
  },true);
  promptToolsReady=true;schedulePromptTokens();
}

const FEATURE_HELP = {
  positive:['画面正面','填写希望出现的画风、场景和构图。','作用于整张图片。'],
  negative:['画面负面','填写不想出现的内容和缺陷。','降低这些内容出现的倾向。'],
  characterPositive:['角色正面','填写该角色外貌、服装和动作。','只作为这个角色的提示词。'],
  characterNegative:['角色负面','填写该角色不想出现的特征。','只作为这个角色的负面提示词。'],
};
function bindFeatureHelp() {
  const popup = document.createElement('div');
  popup.id='featureHelpPopup';popup.setAttribute('popover','manual');popup.setAttribute('role','tooltip');
  popup.innerHTML='<strong></strong><p></p><p></p>';
  document.body.append(popup);
  let pinned=false;
  function hide(){if(popup.matches(':popover-open'))popup.hidePopover();pinned=false;}
  function show(mark){
    const info=FEATURE_HELP[mark.dataset.helpId], lines=popup.querySelectorAll('p');
    popup.querySelector('strong').textContent=info[0];lines[0].textContent='用途：'+info[1];lines[1].textContent='影响：'+info[2];
    if(!popup.matches(':popover-open'))popup.showPopover();
    const r=mark.getBoundingClientRect();
    popup.style.left=Math.max(8,Math.min(innerWidth-popup.offsetWidth-8,r.right-popup.offsetWidth))+'px';
    popup.style.top=(r.bottom+popup.offsetHeight+10<=innerHeight?r.bottom+7:Math.max(8,r.top-popup.offsetHeight-7))+'px';
  }
  for(const [id,info] of Object.entries(FEATURE_HELP)){
    const target=$(id);
    target.dataset.featureHelp=id;
    target.setAttribute('aria-description',info[1]+' '+info[2]+' 按 F1 查看说明。');
  }
  document.addEventListener('pointerover',e=>{const mark=e.target.closest('.feature-help-mark');if(mark&&!pinned)show(mark);});
  document.addEventListener('pointerout',e=>{if(!pinned&&e.target.closest('.feature-help-mark'))hide();});
  document.addEventListener('click',e=>{
    const mark=e.target.closest('.feature-help-mark');
    if(mark){e.preventDefault();e.stopImmediatePropagation();show(mark);pinned=true;}
    else if(!popup.contains(e.target))hide();
  },true);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&popup.matches(':popover-open')){e.preventDefault();e.stopImmediatePropagation();hide();}
    if(e.key==='F1'){
      const target=e.target.closest('[data-feature-help]');
      if(target){e.preventDefault();e.stopImmediatePropagation();show(document.querySelector('[data-help-id="'+target.dataset.featureHelp+'"]'));pinned=true;}
    }
  },true);
}

function refreshAdvancedPromptUI() {
  renderDraft();
  if(workflowActive&&$('basisDialog').open)renderBasisDialog();
  $('copyAll').title=advancedPromptsActive()?'复制全部未锁定提示词与参数':'复制普通提示词与参数';
  renderSendFilter();
  $('sendFilterPreview').open=false;
  if($('coreExportDialog').open)$('coreExportDialog').close();
  if($('promptEditorDialog').open){
    const entries=promptEntries(),entry=entries.find(item=>item.id===promptEditorId)||entries[0];
    showPromptEntry(entry.id,false);updatePromptMatches(false);
  }
}

DeskI18n.add({
  '发现新版界面 {0} · 点击立即热更新':['UI update {0} available · Update now','新しい UI {0} が利用可能です · 今すぐ更新'],
  '正在热更新…':['Updating…','更新中…'],
  '已更新，请重启工作台生效':['Updated. Restart the workspace to apply.','更新しました。再起動すると反映されます。'],
  '热更新失败 · 点击重试':['Update failed · Retry','更新に失敗しました · 再試行'],
  '微信 / 爱发电 {0}/月':['WeChat Pay / Afdian {0}/month','WeChat Pay / 愛発電 {0}/月'],
  '月度云端席位 · 官网购买 ↗':['Monthly cloud seats · Buy online ↗','月間クラウドシート · 公式サイトで購入 ↗'],
  '支持微信 / 爱发电 · 加 Q 群 {0} 核销':['WeChat Pay / Afdian · Confirm in QQ group {0}','WeChat Pay / 愛発電 · QQ グループ {0} で確認'],
  '＋ 新画布':['+ New Canvas','＋ 新規キャンバス'],
  '⧉ 带词新开':['⧉ Clone Canvas','⧉ プロンプト複製'],
  '← 退出直涂':['← Exit Inpaint','← インペイント終了'],
  '← 完成站位':['← Done Positions','← 配置完了'],
  '← 返回看图':['← Back to Image','← 画像に戻る'],
  '← 返回工作台':['← Back to Studio','← ワークスペースへ'],
  '免密进官网额度中心 ↗':['Open Quota Center (Auto Sign-in) ↗','公式サイトへ自動ログイン ↗'],
  '免密进官网充值 / 开月卡 ↗':['Top Up / Monthly Pass (Auto Sign-in) ↗','チャージ・月額プラン（自動ログイン）↗'],
  '已更新，正在自动重启…':['Updated, restarting automatically…','更新完了、自動再起動中…'],
  '已在浏览器中打开官网（已登录账号将自动免密登录）':['Opened website in browser (signed-in account logs in automatically)','ブラウザで公式サイトを開きました（ログイン中アカウントは自動認証されます）']
});

async function restartAfterOTAUpdate(setStatus){
  setStatus?.('已更新，正在自动重启…');
  try{if(typeof flush==='function')await flush();}catch{}
  try{
    const res=await api.relay('restart_app',{});
    if(res?.restarting)return true;
  }catch{}
  // Fallback for older EXE shells (<2.0.176): reload from loopback root to activate new OTA slot immediately.
  if(typeof location!=='undefined'&&typeof location.replace==='function'){
    setTimeout(()=>location.replace('/'),250);
  }
  return true;
}

async function checkStartupUpdate(){
  let result;
  try{result=await api.relay('check_update',{});}
  catch{return;} // 启动检查不打扰离线用户，手动检查仍显示错误。
  if(result.available!==true)return;
  const bar=document.createElement('div'),action=document.createElement('button'),close=document.createElement('button');
  bar.className='ota-update-bar';
  bar.style.cssText='position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:10000;display:flex;align-items:center;gap:4px;max-width:95vw;padding:4px 6px 4px 6px;border-radius:999px;background:var(--overlay,#fffdf9);color:var(--text,#1e1a17);border:1px solid var(--gold-line,#c29152);box-shadow:0 10px 28px rgba(42,30,18,.18);-webkit-app-region:no-drag';
  action.type='button';
  action.style.cssText='background:var(--gold,#905f2b);color:var(--panel,#fff);border:0;border-radius:999px;padding:7px 14px;height:auto;cursor:pointer;font-weight:650;font-size:12.5px';
  close.type='button';
  close.style.cssText='background:transparent;color:var(--muted,#6d6258);border:0;border-radius:50%;padding:6px 10px;height:auto;cursor:pointer;font-weight:600;font-size:15px;line-height:1';
  const brief=result.notes?('（'+String(result.notes).slice(0,48)+'）'):'';
  action.textContent='发现新版 '+result.version+brief+' · 点击热更新并自动重启';
  action.onclick=async()=>{
    if(action.disabled)return;
    action.disabled=close.disabled=true;
    action.textContent='正在热更新…';
    try{
      const update=await api.relay('apply_update',{});
      if(update.applied){
        await restartAfterOTAUpdate(text=>{action.textContent=text;});
      }else{
        action.textContent=update.message||'当前已是最新';
      }
    }catch(error){
      action.textContent='热更新失败 · 点击重试';
      action.disabled=false;
      toastFailure(error);
    }finally{close.disabled=false;}
  };
  close.textContent='×';
  close.title='关闭';
  close.onclick=()=>bar.remove();
  bar.append(action,close);
  document.body.append(bar);
}

window.addEventListener('pywebviewready',async()=>{
  api=galleryCacheAPI(window.pywebview.api);
  const ota=new URLSearchParams(location.search).get('ota');
  const otaBoot=ota!==null&&!document.body.classList.contains('remote-web-client');
  if(otaBoot)await api.ota_started(Number(ota));
  bindV2InputComposition();
  bindChatDraftInput();
  const remote=document.body.classList.contains('remote-web-client');
  const initial=await api.bootstrap(remote?localStorage.getItem('nai_gallery_hide_manga')!=='false':'saved');
  hideManga=initial.hide_manga!==false;
  if(!remote)setMangaLanguage(initial.manga_language);
  const themeBtn=$('themeToggleBtn');
  function applyTheme(mode){
    const dark=mode==='dark';
    document.documentElement.dataset.theme=dark?'dark':'light';
    themeBtn.textContent=dark?'暖暗':'暖亮';
    themeBtn.setAttribute('aria-pressed',String(dark));
  }
  applyTheme(remote?localStorage.getItem('shang_desktop_theme'):initial.theme);
  themeBtn.onclick=async()=>{
    const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
    themeBtn.disabled=true;
    try{
      if(remote)localStorage.setItem('shang_desktop_theme',next);
      else await api.save_theme(next);
      applyTheme(next);
    }catch(error){toast('主题未保存：'+error.message,true);}
    finally{themeBtn.disabled=false;}
  };
  directorBudgetMode=initial.director_budget_mode;
  dragExportBase=initial.drag_export_base;
  DeskI18n.init(initial.ui_language,api);
  artistAiImageEnabled=initial.artist_ai_image;
  setPromptAutocomplete(initial.prompt_autocomplete!==false);
  loadAIRecentSelections(initial.ai_switcher_recent_models,initial.ai_pinned_models);
  conciseWorkspaceLayout=initial.concise_workspace_ui;

  applyAutoCleanupSetting(initial.auto_cleanup_empty_folders);
  if (typeof applyGeneratedAutoOrganize === 'function') applyGeneratedAutoOrganize(initial.generated_auto_organize);
  syncQuickDelete(!!initial.seamless_delete);
  bindAdvancedPrompts(initial.advanced_prompts_enabled);
  bindConciseMode(initial.concise_mode);
  bindConciseAutoAudit(initial.concise_auto_audit !== false);
  const refreshOnPortalReturn=()=>{
    if(document.hidden||connectionMode!=='shang_relay')return;
    const now=Date.now(),watching=now<relayPortalWatchUntil;
    if(now-relayLastFocusRefresh<(watching?6000:45000))return;
    relayLastFocusRefresh=now;
    void api.account().then(acc=>{if(acc&&acc.mode==='shang_relay')setAccount(acc);}).catch(()=>{});
  };
  window.addEventListener('focus',refreshOnPortalReturn);
  document.addEventListener('visibilitychange',refreshOnPortalReturn);
  if (typeof bindConciseFailAutoAI === 'function') bindConciseFailAutoAI(initial.concise_fail_auto_ai !== false);
  bindImagePromptVersions();
  bindAIAutoGeneration(initial.ai_auto_generate);
  bindV2ReplaceClean(initial.ai_replace_clean !== false);
  bindChatNewReplaceOld(initial.ai_new_chat_replace_old === true);
  imageModelAliases=initial.model_aliases;
  draftImageId=initial.draft_image_id;draft=initial.draft;presets=initial.presets;images=initial.images;promptChunkLibrary=initial.prompt_chunks;sendFilter=initial.send_filter;
  bindWorkspaceSendFilters(initial.workspace_send_filters);
  imageLineages=initial.image_lineages;galleryHasMore=initial.hasMore;
  galleryTotal=initial.gallery_total??images.length;
  galleryFolderOrder=Array.isArray(initial.gallery_folder_order)?initial.gallery_folder_order.slice():[];
  folders=initial.folders;galleryFolder=initial.gallery_folder;archiveFolder=initial.archive_folder;$('archiveSubfolderMode').checked=initial.archive_subfolder_mode;galleryCharacters=initial.gallery_characters;

  galleryLoadedView=JSON.stringify(galleryView());
  $('model').innerHTML=Object.entries(initial.models).map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
  connectionMode=initial.connection_mode||'official';
  thirdProfileId=initial.third_party_active_id;
  thirdProfileName=initial.third_party_name;
  if(initial.connected)$('accountLabel').textContent=channelLabel(connectionMode)+' · 连接中…';
  renderDraft();renderSendFilter();renderPresets();renderFolders();renderGallery();bind();
  const safeInit=async(label,fn)=>{
    try{return await fn();}
    catch(error){console.error(label,error);toast(label+'初始化异常：'+(error.message||String(error)),true);}
  };
  bindPresetUndo();
  bindImageLineage();
  bindWorkflowCore();
  bindV2ParameterDiff();
  bindPromptImport();
  bindWorkbench();
  bindV2EditorFocus();
  bindAIStatus(initial.task_notify);
  // Desktop loopback ports change on restart; rehydrate this origin's dock.
  if(initial.chat_dock&&!document.body.classList.contains('remote-web-client')){
    localStorage.setItem('nai_chat_input_height',initial.chat_dock.height);
  }
  bindV2AIComposer();
  syncChatDockLimits();
  new ResizeObserver(syncChatDockLimits).observe($('leftSidebar'));
  $('saveStatus').textContent='● 已保存到本地';
  const currentImage=draftImageId??images[0]?.id;
  if(currentImage)await safeInit('选中图片',()=>selectImage(currentImage));

  // Independent panels never hold the editor or the current image hostage.
  const bgInits=[safeInit('图库偏好',async()=>{
    const previous=galleryFolderPreferences,order=galleryFolderOrder;
    const [settings,saved]=await Promise.all([api.folder_preferences(),
      !Array.isArray(initial.gallery_folder_order)&&api.folder_order?.()]);
    if(order===galleryFolderOrder&&Array.isArray(saved))galleryFolderOrder=saved.slice();
    if(previous===galleryFolderPreferences)galleryFolderPreferences=settings;
    renderFolders();
  })];
  bgInits.push(safeInit('图库分类与缩放栏',bindGalleryLayout));
  bgInits.push(safeInit('工作区布局',bindWorkspaceLayout));
  bgInits.push(safeInit('审查设置',loadAIReviewSettings));
  // Restore the desktop preference even when the loopback port changes.
  if(!document.body.classList.contains('remote-web-client') && initial.walkthrough_v1!=null){
    if(initial.walkthrough_v1)localStorage.setItem('desk.walkthrough.v1',initial.walkthrough_v1);
    else localStorage.removeItem('desk.walkthrough.v1');
  }
  bgInits.push(safeInit('功能速览',bindAppGuide));
  bgInits.push(safeInit('画师收藏',bindArtistStyles));
  bindPromptInspector();
  bindPromptCompare();
  bindReversePrompt();
  // The loopback server has a different origin on each real launch.
  if(initial.prompt_preferences){
    localStorage.setItem('nai_prompt_layout_v1',JSON.stringify(initial.prompt_preferences.layout));
    localStorage.setItem('nai_prompt_view_mode_v1',initial.prompt_preferences.view);
  }
  bindPromptTags();
  restorePromptTagMode();
  arrangeConciseTools();
  bgInits.push(safeInit('工作区标签',bindV2Workspace));
  bgInits.push(safeInit('连续出图',bindContinuousGeneration));
  if(initial.connected)bgInits.push(safeInit('账号连接',connect));
  bgInits.push(safeInit('漫画流',()=>bindWorkflow(initial)));
  bgInits.push(safeInit('AI 快捷工具',bindAIQuickTools));
  bgInits.push(safeInit('界面整理',bindUITidy));
  bgInits.push(safeInit('AI 出图审核',bindPostGenReview));
  async function startAssistant(){
    try{
      if(!await initializeAIWorkspace(editorAIWorkspace()))return;
    }catch(error){
      offerAIWorkspaceRetry(error,()=>safeInit('AI 工作区',startAssistant));
      return;
    }
    await bindChatGPT();
    bindShangAI(initial);
    if(document.body.classList.contains('remote-web-client')){
      const files=$('mobileAttachmentPicker');
      $('aiAttach').onclick=$('conciseAttach').onclick=()=>files.click();
      files.onchange=()=>{
        const picked=[...files.files];
        files.value='';
        return addAIFiles(picked).catch(error=>chatStatus(error.message,true));
      };
    }
    bgInits.push(safeInit('AI 命名与整理',bindImageNaming));
    const id=currentAIWorkspace(),revision=aiWorkspaceRevision;
    try{await restoreAIWorkspace();}
    catch(error){
      if(isAIWorkspaceCurrent(id,revision))offerAIWorkspaceRetry(error,()=>switchAIWorkspace(id));
    }
  }
  await safeInit('AI 工作区',startAssistant);
  await Promise.all(bgInits);
  window.__deskInitDone=true;
  if(otaBoot)await api.ota_ready(Number(ota));
  if(!document.body.classList.contains('remote-web-client'))setTimeout(checkStartupUpdate,2000);
});
