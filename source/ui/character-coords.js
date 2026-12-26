'use strict';

const coordColumns='ABCDE', coordAxis=[.1,.3,.5,.7,.9];
function gridCenter(cell) {
  return {x:coordAxis[coordColumns.indexOf(cell[0])],y:coordAxis[Number(cell[1])-1]};
}
function gridCell({x,y}) {
  // Only snap for display. Coordinates on a boundary use the right/lower cell.
  return coordColumns[Math.min(4,Math.floor(x*5))]+(1+Math.min(4,Math.floor(y*5)));
}
function displayCenters(owner) {
  return owner.centers?.length ? owner.centers : [gridCenter('C3')];
}
// The workflow draft is a composition. Edit its source, not the disposable copy.
const coordRoles=()=>workflowActive?workflowScene().basis.characters:draft.characters;
const coordIndex=()=>workflowActive?workflowCharacter:activeCharacter;
const coordName=role=>/^角色 \d+$/.test(role.name)?DeskI18n.translate(role.name):role.name;
function ensureCoordRole(){
  if(coordRoles().length)return false;
  if(workflowActive){
    workflowScene().basis.characters.push(newPromptCharacter('角色 1'));
    workflowScene().actions.push({positive:'',negative:''});
    workflowCharacter=0;
  }else character();
  draft.use_coords=true;
  return true;
}
function commitCoords(rolesChanged){
  if(workflowActive)syncWorkflowDraft();
  if(!rolesChanged)renderCharacterCoords();
  else if(workflowActive){
    renderWorkflowCharacters();
    renderWorkflowBasisSummary();
  }else renderCharacters();
  persist(false);
}
function syncCoordSafeSpace(enabled=$('mangaAssistEnabled').checked){
  const space=$('mangaSafeSpace').value;
  for(const box of document.querySelectorAll('.coords-safe-space')){
    box.dataset.space=space;
    box.hidden=!enabled||space==='auto';
  }
}
let coordsPhoto;
function closeStageCoords(){
  const layer=$('stageCoordsLayer');
  if(layer.hidden)return;
  coordsPhoto=null;
  layer.hidden=$('stageCoordsPreset').hidden=true;
  $('stageCoordsToggleBtn').ariaPressed=$('stageCoordsShortcutBtn').ariaPressed='false';
  $('stageCoordsShortcutBtn').textContent='📍 站位';
  syncCoordSafeSpace();
  if($('stageMangaLayer').hidden&&$('stageInpaintLayer').hidden)syncStageInpaint(imageEdit);
}
function toggleStageCoords(){
  const layer=$('stageCoordsLayer'),photo=$('mainImage');
  if(!layer.hidden)return closeStageCoords();
  if(!selected||selected.missing||!photo.naturalWidth)return toast('请先选择已载入的图库图片');
  if($('imageStage').classList.contains('reverse-comparing'))return toast('请先退出示例对比');
  openCharacterCoords();
  // As in the bubble editor, suspend only the surface, not the user's paint state.
  const showSpace=$('mangaAssistEnabled').checked;
  stageManga.close();
  syncCoordSafeSpace(showSpace);
  if(stageInpaint)syncStageInpaint(null);
  coordsPhoto=selected;
  photo.draggable=false;
  layer.style.setProperty('--photo-ratio',photo.naturalWidth/photo.naturalHeight);
  layer.hidden=$('stageCoordsPreset').hidden=false;
  $('stageCoordsToggleBtn').ariaPressed=$('stageCoordsShortcutBtn').ariaPressed='true';
  $('stageCoordsShortcutBtn').textContent='完成';
  renderCharacterCoords();
  if(matchMedia('(max-width:768px)').matches)document.querySelector('#mobileBottomNav [data-mobile-tab=viewer]').click();
}
function syncCharacterCoordsStage() {
  if(coordsPhoto&&coordsPhoto!==selected)closeStageCoords();
  const preview=$('characterCoordsPreview'),hidden=$('characterCoordsPanel').hidden;
  preview.hidden=hidden||!$('characterCoordsShowPreview').checked||!selected?.image||selected.missing;
  if(preview.hidden)preview.removeAttribute('src');
  else if(preview.getAttribute('src')!==selected.image)preview.src=selected.image;
  if(hidden)return;
  const stage=$('characterCoordsStage');
  stage.style.aspectRatio=draft.width+' / '+draft.height;
  stage.style.setProperty('--frame-ratio',draft.width/draft.height);
}
function renderCoordPins(stage) {
  const stack=new Map(),pins=stage.querySelectorAll('[data-coord-pin]'),roles=coordRoles();
  // Keep the button that holds pointer capture mounted throughout a drag.
  for(let i=roles.length;i<pins.length;i++)pins[i].remove();
  roles.forEach((owner,index)=>{
    let pin=pins[index];
    if(!pin){
      pin=document.createElement('button');
      pin.type='button';pin.dataset.coordPin=index;
      pin.style.setProperty('--pin-color','hsl('+[25,342,273,12,318,42][index%6]+' 66% 41%)');
      pin.append(document.createElement('span'));stage.append(pin);
    }
    const {x,y}=displayCenters(owner)[0],key=x+','+y,layer=stack.get(key)||0;
    stack.set(key,layer+1);
    pin.style.left=x*100+'%';pin.style.top=y*100+'%';
    pin.style.setProperty('--label-shift',(y>.5?-1:1)*(layer%2?-1:1)*(21+20*Math.floor(layer/2))+'px');
    pin.classList.toggle('near-left',x<.2);
    pin.classList.toggle('near-right',x>.8);
    pin.setAttribute('aria-pressed',String(index===coordIndex()));
    const number=stage.id==='stageCoordsLayer'?String.fromCodePoint(index<20?0x2460+index:0x3251+index-20):index+1+' ·';
    const label=number+' '+coordName(owner);
    if(pin.title!==label)pin.title=pin.firstChild.textContent=label;
  });
}
function renderCharacterCoords() {
  const toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel');
  const anchor=workflowActive?$('workflowCharacterTabs'):toggle.parentElement;
  if(panel.previousElementSibling!==anchor)anchor.after(panel);
  const manual=!!draft.use_coords,roles=coordRoles(),current=coordIndex(),active=roles[current];
  const positions=roles.map(c=>displayCenters(c).map(gridCell).join('/'));
  const count=positions.length,summary=count+'人 ('+positions.join(', ')+')';
  // Keep the active cell legible for a crowd or a group with overlapping/multi-point roles.
  const compact=manual&&(count>4||count===4&&(new Set(positions).size<count||positions.some(p=>p.includes('/'))));
  const label=active?gridCell(displayCenters(active)[0]):'手动 5×5';
  toggle.textContent='站位：'+(!manual?'AI 自动':count>1&&!compact?summary:label);
  if(compact)toggle.dataset.crowd=count+'人';
  else delete toggle.dataset.crowd;
  toggle.title=manual&&count>1?'站位：'+summary:toggle.textContent;
  toggle.setAttribute('aria-label',toggle.title);
  toggle.classList.toggle('manual',manual);
  if(panel.hidden)return;
  renderCoordPins($('characterCoordsStage'));
  if(!$('stageCoordsLayer').hidden)renderCoordPins($('stageCoordsLayer'));
  for(const button of panel.querySelectorAll('[data-coords-mode]'))
    button.setAttribute('aria-pressed',String((button.dataset.coordsMode==='manual')===manual));
  const cells=$('characterCoordsGrid').querySelectorAll('[data-cell]');
  const occupants=new Map(Array.from(cells,cell=>[cell.dataset.cell,[]]));
  let detail='点击格子为角色 1 指定站位';
  roles.forEach((owner,index)=>{
    const points=displayCenters(owner);
    for(const key of new Set(points.map(gridCell)))occupants.get(key).push(index);
    if(index===current){
      const coordinate=value=>Number(value.toFixed(2))===value?value.toFixed(2):value;
      const locations=points.map(point=>{
        const key=gridCell(point),center=gridCenter(key);
        return point.x===center.x&&point.y===center.y?key:'≈ '+key+' ('+coordinate(point.x)+', '+coordinate(point.y)+')';
      });
      detail=(index+1)+' · '+coordName(owner)+'　'+locations.join(' / ');
    }
  });
  for(const cell of cells){
    const indices=occupants.get(cell.dataset.cell);
    cell.setAttribute('aria-pressed',String(indices.includes(current)));
    cell.title=cell.dataset.cell+indices.map(i=>' · '+(i+1)+' '+coordName(roles[i])).join('');
    cell.setAttribute('aria-label',cell.title);
    cell.replaceChildren(...indices.map(i=>{
      const badge=document.createElement('span');
      badge.textContent=String(i+1);
      badge.classList.toggle('current',i===current);
      return badge;
    }));
  }
  $('characterCoordsReadout').textContent=detail+(active&&!manual?' · 自动模式下不指定站位':'');
}

function bindCoordStage(stage) {
  const direct=stage.id==='stageCoordsLayer';
  let drag=null;
  function activate(pin) {
    const index=Number(pin.dataset.coordPin),changed=index!==coordIndex();
    if(workflowActive)workflowCharacter=index;
    else activeCharacter=index;
    if(!draft.use_coords){draft.use_coords=true;commitCoords(changed);}
    else if(changed){
      if(workflowActive)renderWorkflowCharacters();
      else renderCharacters();
    }
  }
  function place(event) {
    const rect=stage.getBoundingClientRect();
    const axis=t=>Math.max(.02,Math.min(.98,t));
    const x=axis((event.clientX-rect.left)/rect.width),y=axis((event.clientY-rect.top)/rect.height);
    const point=event.shiftKey!==direct?{x:Math.round(x*100)/100,y:Math.round(y*100)/100}:gridCenter(gridCell({x,y}));
    const empty=ensureCoordRole(),owner=coordRoles()[coordIndex()],current=displayCenters(owner)[0];
    if(!empty&&draft.use_coords&&point.x===current.x&&point.y===current.y)return;
    owner.centers=[point];
    draft.use_coords=true;
    commitCoords(empty);
  }
  stage.onpointerdown=event=>{
    const pin=event.target.closest('[data-coord-pin]');
    if(!pin||event.button!==0||drag)return;
    event.preventDefault();
    if(event.isTrusted)pin.setPointerCapture(event.pointerId);
    activate(pin);
    drag={id:event.pointerId,owner:coordRoles()[coordIndex()],x:event.clientX,y:event.clientY};
  };
  stage.onpointermove=event=>{
    if(drag?.id===event.pointerId&&drag.owner===coordRoles()[coordIndex()])place(event);
  };
  stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=event=>{
    if(drag?.id!==event.pointerId)return;
    if(event.type==='pointerup'&&drag.owner===coordRoles()[coordIndex()]&&
       (event.clientX!==drag.x||event.clientY!==drag.y))place(event);
    drag=null;
  };
  stage.onclick=event=>{
    const pin=event.target.closest('[data-coord-pin]');
    if(!pin)place(event);
    else if(!event.detail)activate(pin);
  };
}
function setCoordsOpen(open,expanded=false){
  const panel=$('characterCoordsPanel');
  panel.hidden=!open;
  panel.classList.toggle('coords-expanded',expanded);
  $('characterCoordsToggle').ariaExpanded=$('characterCoordsQuickBtn').ariaExpanded=String(open);
  if(!open)closeStageCoords();
  syncCharacterCoordsStage();
  syncCoordSafeSpace();
  if(open&&ensureCoordRole())commitCoords(true);
  else renderCharacterCoords();
}
function openCharacterCoords(){
  closeEditorOverlays();
  if(document.body.classList.contains('mobile-ai-open'))$('mobileAiToggle').click();
  if(matchMedia('(max-width:768px)').matches)document.querySelector('#mobileBottomNav [data-mobile-tab=editor]').click();
  setCoordsOpen(true,true);
  const panel=$('characterCoordsPanel');
  panel.scrollTop=0;
  panel.scrollIntoView({block:'center'});
}
function bindCharacterCoords() {
  const toggle=$('characterCoordsToggle'),panel=$('characterCoordsPanel');
  const grid=$('characterCoordsGrid'),preset=$('stageCoordsPreset');
  document.addEventListener('desk-language-change',()=>{
    if(!panel.hidden)renderCharacterCoords();
  });
  for(const id of ['characterCoordsQuickBtn','conciseCoordsBtn','workflowCoordsBtn','stageMangaCoordsBtn'])
    $(id).onclick=openCharacterCoords;
  $('characterCoordsShowPreview').onchange=syncCharacterCoordsStage;
  $('stageCoordsToggleBtn').onclick=$('stageCoordsShortcutBtn').onclick=toggleStageCoords;
  $('characterCoordsClose').onclick=()=>setCoordsOpen(false);
  toggle.onclick=()=>setCoordsOpen(panel.hidden);
  bindCoordStage($('characterCoordsStage'));
  bindCoordStage($('stageCoordsLayer'));
  for(const button of panel.querySelectorAll('.coords-presets [data-layout]'))
    preset.add(new Option(DeskI18n.original(button),button.dataset.layout));
  preset.onchange=()=>{
    if(preset.value)panel.querySelector('[data-layout="'+preset.value+'"]').click();
    preset.value='';
  };
  const competing=new MutationObserver(()=>{
    if(!$('stageMangaLayer').hidden||!$('stageInpaintLayer').hidden||$('imageStage').classList.contains('reverse-comparing'))
      closeStageCoords();
  });
  for(const id of ['stageMangaLayer','stageInpaintLayer'])competing.observe($(id),{attributeFilter:['hidden']});
  competing.observe($('imageStage'),{attributeFilter:['class']});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!$('stageCoordsLayer').hidden&&!document.querySelector('dialog[open]')&&!e.defaultPrevented){
      e.preventDefault();closeStageCoords();
    }
  });
  grid.innerHTML='<span></span>'+Array.from(coordColumns,col=>'<span>'+col+'</span>').join('')+
    coordAxis.map((_,row)=>'<span>'+(row+1)+'</span>'+Array.from(coordColumns,col=>
      '<button type="button" data-cell="'+col+(row+1)+'"></button>').join('')).join('');
  panel.onclick=event=>{
    const button=event.target.closest('[data-coords-mode],[data-cell],[data-layout]');
    if(!button)return;
    const {coordsMode,cell,layout,space}=button.dataset;
    const empty=!coordsMode&&ensureCoordRole(),roles=coordRoles();
    if(coordsMode){
      draft.use_coords=coordsMode==='manual';
    }else{
      const keys=(cell||layout).split(' ');
      if(keys.length===1)roles[coordIndex()].centers=[gridCenter(keys[0])];
      else roles.slice(0,keys.length).forEach((owner,i)=>{owner.centers=[gridCenter(keys[i])];});
      draft.use_coords=true;
    }
    commitCoords(empty);
    if(space){
      $('mangaSafeSpace').value=space;
      $('mangaAssistEnabled').checked=true;
      $('mangaAssistEnabled').dispatchEvent(new Event('change',{bubbles:true}));
      syncCoordSafeSpace();
    }
  };
}
