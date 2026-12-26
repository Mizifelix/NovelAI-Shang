'use strict';

const mangaSoundWords=[
  ['ドーン!','咚！','震撼登场/冲击'],
  ['ゴゴゴ','轰隆隆','威压/气场'],
  ['バン!','砰！','拍桌/爆发'],
  ['ドキッ','扑通','心跳/心动'],
  ['シーン…','鸦雀无声','冷场/寂静'],
  ['ガーン!','晴天霹雳','震惊打击'],
  ['キラキラ','闪闪发光','少女星光'],
  ['バチッ','噼啪','电流/碰撞'],
  ['シュッ','唰！','高速闪身/挥动'],
  ['ザワザワ','窃窃私语','不安/骚动'],
  ['ニヤリ','坏笑','得意/挑衅'],
  ['ギュッ','紧紧抱住','用力握紧']
];
const mangaLanguages={dual:'日文 + 中文小注',zh:'纯中文',ja:'纯日文'};
let mangaBubbleLanguage=localStorage.getItem('nai_manga_sfx_lang')||'dual';
function setMangaLanguage(mode){
  mangaBubbleLanguage=mode;
  for(const b of document.querySelectorAll('.manga-bubble-tools [data-lang]'))
    b.setAttribute('aria-pressed',String(b.dataset.lang===mode));
}

function createMangaBubbles(page,change,prefix='manga'){
  const get=id=>$(prefix+id),stage=prefix==='stageManga';
  const tools=get('BubbleTools'),layer=document.createElement('div');
  tools.classList.add('manga-bubble-tools');
  layer.className='manga-balloon-layer';
  page.append(layer);
  const types={
    'oval-jp':['Ellipse','椭圆对白','你好！',164,256,'日漫竖排对白'],
    round:['Round','圆角对白','真的吗？',252,156,'日常交谈'],
    shout:['Burst','尖刺呐喊','等等！',256,212,'热血大喊'],
    thought:['Thought','云朵独白','也许……',232,182,'内心想法'],
    whisper:['Whisper','虚线耳语','小声点',224,146,'小声说话'],
    narration:['Rect','方形旁白','这一天……',266,116,'交代时间地点'],
    electric:['Electric','电波通话','听得到吗？',240,202,'电话或广播'],
    flash:['Flash','冲击集中线','就是现在！',280,238,'震惊高光'],
    handnote:['Handnote','手写吐槽','喂喂…',208,104,'轻松调侃'],
    sfx:['Sfx','拟声词','',264,124,'表现动作声响']
  };
  const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
  const turn=2*Math.PI,rad=angle=>angle*Math.PI/180;
  const rotate=(x,y,a)=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)];
  const measure=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  let W=0,H=0,box,items=[],selected,drag;
  const free=kind=>kind==='sfx'||kind==='handnote';
  const localTip=b=>rotate((b.tx-b.x)*W,(b.ty-b.y)*H,-rad(b.angle));
  const nodeOf=b=>layer.children[items.indexOf(b)];

  // One continuous outline, including the two Bézier sides of the tail.
  // Parameterising the outline from the tip direction also works for rotated balloons.
  function outline(b){
    const {kind,w,h}=b,rx=w/2,ry=h/2;
    const [tx,ty]=localTip(b),theta=Math.atan2(ty/ry,tx/rx);
    const distance=Math.hypot(tx/rx,ty/ry);
    const point=(a,r=1)=>[rx*r*Math.cos(a),ry*r*Math.sin(a)];
    const circle=(x,y,r)=>`M${x-r},${y}a${r},${r} 0 1,0 ${2*r},0a${r},${r} 0 1,0 ${-2*r},0Z`;
    let body='',detail='';
    if(kind==='thought'){
      const n=14;
      body='M'+point(0,.84);
      for(let i=0;i<n;i++)body+=`Q${point(turn*(i+.5)/n,1.17)} ${point(turn*(i+1)/n,.84)}`;
      body+='Z';
      if(b.tail!=='none'&&distance>1){
        const [x,y]=point(theta);
        const r=Math.min(ry/8,rx/8,Math.hypot(tx-x,ty-y)/9);
        for(const [t,k] of [[.32,1],[.73,.66],[1,.4]])body+=circle(x+(tx-x)*t,y+(ty-y)*t,r*k);
      }
    }else{
      const rectangular=kind==='round'||kind==='narration';
      const burst=kind==='shout'||kind==='electric';
      const radius=a=>{
        if(rectangular){
          const n=kind==='round'?4:48;
          return (Math.abs(Math.cos(a))**n+Math.abs(Math.sin(a))**n)**(-1/n);
        }
        return kind==='flash' ? .72:1;
      };
      const withTail=b.tail!=='none'&&distance>radius(theta);
      // Keep the zigzags stationary when a tail is hidden.
      const origin=withTail?theta:0;
      const delta=withTail ? .16:0;
      const n=burst?40:120;
      const edge=i=>{
        const a=origin+delta+(turn-2*delta)*i/n;
        if(burst)return point(a+(kind==='electric'&&i%2 ? .1:0),i%2 ? .73:1);
        return point(a,radius(a));
      };
      if(!free(kind)){
        body='M'+edge(0);
        for(let i=1;i<=n;i++)body+='L'+edge(i);
      }
      if(withTail){
        const base=side=>free(kind)?point(theta+side*.33,.4):edge(side===1?0:n);
        const bend=([x,y])=>[x*.66+tx*.34-ty*.035,y*.66+ty*.34+tx*.035];
        if(free(kind))body='M'+base(-1);
        body+=`Q${bend(base(-1))} ${tx},${ty} Q${bend(base(1))} ${base(1)}`;
      }
      if(body)body+='Z';
      if(kind==='narration')detail=`M${8-rx},${8-ry}H${rx-8}V${ry-8}H${8-rx}Z`;
      if(kind==='flash')for(let i=0;i<72;i++){
        const a=turn*i/72;
        detail+=`M${point(a,.72)}L${point(a,1-i%3*.055)}`;
      }
    }
    return {body,detail};
  }

  // Typeset once in page coordinates. Vertical columns start on the right;
  // explicit newlines always start a fresh column / row.
  function typeset(b){
    const {kind,w,h,text,subtext,size,vertical}=b;
    const fill=free(kind) ? .94:kind==='narration'||kind==='round' ? .8:['flash','electric','shout'].includes(kind) ? .51:.65;
    const width=w*fill,height=h*fill;
    if(!subtext)return [linesFor(b,text,size,width,height,0,0)];
    // Reserve the left column or bottom row for a smaller translation.
    const dx=vertical?width:0,dy=vertical?0:height;
    return [
      linesFor(b,text,size,width-.32*dx,height-.32*dy,.16*dx,-.16*dy),
      linesFor(b,subtext,size*.48,width-.72*dx,height-.72*dy,-.36*dx,.36*dy)
    ];
  }
  function linesFor({kind,vertical,bold},text,size,width,height,x,y){
    const face=kind==='handnote'?'"KaiTi","Yu Mincho",cursive':'"Microsoft YaHei","Yu Gothic",sans-serif';
    const weight=bold?(kind==='sfx'?900:700):400;
    const font=`${kind==='handnote'?'italic ':''}${weight} ${size}px ${face}`;
    measure.font=font;
    const step=size*1.16,spacing=size*1.28;
    const lines=[];
    let longest=0;
    for(const paragraph of text.split('\n')){
      let line='',length=0;
      for(const ch of paragraph){
        const advance=vertical?step:measure.measureText(ch).width;
        if(line&&length+advance>(vertical?height:width)){
          lines.push(line);length=0;line='';
        }
        length+=advance;line+=ch;longest=Math.max(longest,length);
      }
      lines.push(line);
    }
    const scale=Math.min(1,(vertical?height:width)/Math.max(1,longest),(vertical?width:height)/(lines.length*spacing));
    const runs=[];
    lines.forEach((line,i)=>{
      const offset=spacing*(i-(lines.length-1)/2);
      if(!vertical)runs.push([line,0,offset,0]);
      else Array.from(line).forEach((ch,j,chars)=>{
        const sideways='ー…—–「」『』()（）【】'.includes(ch);
        const dot='、。．，'.includes(ch);
        runs.push([ch,-offset+(dot?size*.48:0),step*(j-(chars.length-1)/2)-(dot?size*.48:0),sideways?90:0]);
      });
    });
    return {runs,scale,font,x,y,stroke:kind==='sfx'?size*.2:size*.11};
  }

  const svg=(tag,attrs)=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
    return el;
  };
  function render(b){
    const node=nodeOf(b),art=node.querySelector('svg'),glass=node.querySelector('.bubble-glass');
    const {w,h,kind}=b,{body,detail}=outline(b);
    node.dataset.kind=kind;
    node.setAttribute('aria-label',b.text||'空白气泡');
    node.setAttribute('aria-description',b.subtext);
    Object.assign(node.style,{left:(b.x-w/2/W)*100+'%',top:(b.y-h/2/H)*100+'%',
      width:w/W*100+'%',height:h/H*100+'%',transform:`rotate(${b.angle}deg)`});
    art.setAttribute('viewBox',`${-w/2} ${-h/2} ${w} ${h}`);
    art.replaceChildren();
    const dash=kind==='whisper'?'7 7':'none';
    if(body)art.append(svg('path',{d:body,fill:b.fill,'fill-opacity':b.opacity/100,stroke:b.ink,
      'stroke-width':b.border,'stroke-dasharray':dash,'stroke-linejoin':'round'}));
    if(detail)art.append(svg('path',{d:detail,fill:'none',stroke:b.ink,'stroke-width':b.border/2}));
    glass.hidden=b.paper!=='glass'||!body;
    if(!glass.hidden){
      const id=prefix+'Glass'+items.indexOf(b);
      const clip=svg('clipPath',{id,clipPathUnits:'objectBoundingBox'});
      clip.append(svg('path',{d:body,transform:`scale(${1/w} ${1/h}) translate(${w/2} ${h/2})`}));
      art.append(clip);glass.style.clipPath=`url(#${id})`;
    }
    for(const {runs,scale,font,stroke,x,y} of typeset(b)){
      const group=svg('g',{transform:`translate(${x} ${y}) scale(${scale})`,fill:b.color,stroke:b.outline,
        'stroke-width':stroke,'stroke-linejoin':'round','paint-order':'stroke fill',
        'dominant-baseline':'central','text-anchor':'middle'});
      group.style.font=font;
      for(const [str,u,v,angle] of runs){
        const text=svg('text',{transform:`translate(${u} ${v}) rotate(${angle})`});
        text.textContent=str;group.append(text);
      }
      art.append(group);
    }
    const tip=node.querySelector('[data-handle=tail]'),[tx,ty]=localTip(b);
    tip.hidden=b.tail==='none';
    tip.style.left=(.5+tx/w)*100+'%';tip.style.top=(.5+ty/h)*100+'%';
  }

  function draw(ctx){
    for(const b of items){
      const {body,detail}=outline(b);
      ctx.save();
      ctx.translate(b.x*W,b.y*H);ctx.rotate(rad(b.angle));ctx.lineJoin='round';
      if(body){
        const path=new Path2D(body);
        if(b.paper==='glass'){
          // Blur the already composited art behind just this silhouette.
          ctx.save();ctx.clip(path);
          const {a,c,e,f}=ctx.getTransform(),s=Math.hypot(a,c);
          const r=Math.ceil(s*(Math.hypot(b.w,b.h)/2+20));
          ctx.resetTransform();ctx.filter=`blur(${s*6}px)`;
          ctx.drawImage(ctx.canvas,e-r,f-r,2*r,2*r,e-r,f-r,2*r,2*r);ctx.restore();
        }
        ctx.globalAlpha=b.opacity/100;ctx.fillStyle=b.fill;ctx.fill(path);ctx.globalAlpha=1;
        if(b.border){
          if(b.kind==='whisper')ctx.setLineDash([7,7]);
          ctx.strokeStyle=b.ink;ctx.lineWidth=b.border;ctx.stroke(path);ctx.setLineDash([]);
          if(detail){ctx.lineWidth=b.border/2;ctx.stroke(new Path2D(detail));}
        }
      }
      ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillStyle=b.color;ctx.strokeStyle=b.outline;
      for(const {runs,scale,font,stroke,x,y} of typeset(b)){
        ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);ctx.font=font;ctx.lineWidth=stroke;
        for(const [str,u,v,angle] of runs){
          ctx.save();ctx.translate(u,v);ctx.rotate(rad(angle));
          if(b.outline!=='none')ctx.strokeText(str,0,0);
          ctx.fillText(str,0,0);ctx.restore();
        }
        ctx.restore();
      }
      ctx.restore();
    }
  }

  tools.innerHTML=`
    <h3>气泡工坊 <select id="${prefix}BubbleLayer" aria-label="选择气泡图层"></select></h3>
    <div class="bubble-palette">${Object.entries(types).map(([kind,[name,label,,,,hint]])=>
      `<button id="${prefix}Add${name}" type="button" class="quiet" data-bubble-kind="${kind}" title="${label}（${hint}）"><span>${label}</span></button>`).join('')}</div>
    <details id="${prefix}Sfx">
      <summary>拟声词 · 中日对照</summary>
      <div class="bubble-language">${Object.entries(mangaLanguages).map(([id,name])=>
        `<button class="quiet" type="button" data-lang="${id}">${name}</button>`).join('')}</div>
      <div class="bubble-sfx">${mangaSoundWords.map(([jp,zh,scene])=>
        `<button type="button" class="quiet" data-sfx="${jp}"><b lang="ja">${jp}</b>${zh}<small>${scene}</small></button>`).join('')}
        <button type="button" class="quiet" data-sfx="哗啦">哗啦<small>中文 · 水流声</small></button>
        <button type="button" class="quiet" data-sfx="轰!!">轰!!<small>中文 · 爆裂声</small></button>
      </div>
    </details>
    <fieldset disabled>
      <select id="${prefix}BubbleKind" aria-label="变换气泡形态">${Object.entries(types).map(([kind,[,label,,,,hint]])=>
        `<option value="${kind}">${label}（${hint}）</option>`).join('')}</select>
      <textarea id="${prefix}BubbleText" rows="2" maxlength="360" aria-label="气泡文字" placeholder="选中气泡后输入台词，回车换行"></textarea>
      <input id="${prefix}BubbleSubtext" maxlength="120" aria-label="中文旁注 / 副标题" placeholder="中文旁注 / 副标题（可选）">
      <div class="bubble-row">
        <select id="${prefix}Direction" aria-label="文字方向"><option value="vertical">日漫竖排（从右往左读）</option><option value="horizontal">横排</option></select>
        <label><input id="${prefix}Bold" type="checkbox">粗体</label>
        <input id="${prefix}TextColor" type="color" title="文字颜色" aria-label="文字颜色">
      </div>
      <label>字号<input id="${prefix}Font" type="range" min="12" max="64"><output for="${prefix}Font"></output></label>
      <div class="bubble-row">
        <label>描边<select id="${prefix}Outline"><option value="none">无</option><option value="#ffffff">白</option><option value="#000000">黑</option></select></label>
        <button id="${prefix}TailToggle" type="button" class="quiet"></button>
        <select id="${prefix}Tail" aria-label="尾巴方向"><option value="bl">左下</option><option value="br">右下</option><option value="tl">左上</option><option value="tr">右上</option><option value="free">自由</option><option value="none">无</option></select>
      </div>
      <div class="bubble-row">
        <label>底色<select id="${prefix}BubblePaper"><option value="white">纯白</option><option value="black">反转黑底白字</option><option value="glass">半透毛玻璃</option><option value="custom">自定义</option></select></label>
        <input id="${prefix}Fill" type="color" aria-label="自定义底色" title="自定义底色">
      </div>
      <label>不透明度<input id="${prefix}Opacity" type="range" min="0" max="100"><output for="${prefix}Opacity"></output></label>
      <label>框线<input id="${prefix}Stroke" type="range" min="0" max="10"><output for="${prefix}Stroke"></output></label>
      <label>旋转<input id="${prefix}Rotation" type="range" min="-180" max="180"><output for="${prefix}Rotation"></output></label>
      <div class="bubble-row">
        <button id="${prefix}Raise" class="quiet" type="button">上移</button>
        <button id="${prefix}Lower" class="quiet" type="button">下移</button>
        <button id="${prefix}Duplicate" class="quiet" type="button">复制</button>
        <button id="${prefix}RemoveBubble" class="quiet" type="button">删除</button>
      </div>
    </fieldset>
    <small>拖动气泡移动，四角缩放，顶部旋转。金点可拖向任意角色。</small>`;
  const controls=tools.querySelector('fieldset'),input=get('BubbleText'),picker=get('BubbleLayer');
  const fields={BubbleKind:'kind',BubbleText:'text',BubbleSubtext:'subtext',Direction:'direction',Bold:'bold',TextColor:'color',Font:'size',
    Outline:'outline',Tail:'tail',BubblePaper:'paper',Fill:'fill',Opacity:'opacity',Stroke:'border',Rotation:'angle'};
  function sync(){
    controls.disabled=!selected;
    picker.selectedIndex=selected?items.indexOf(selected)+1:0;
    if(!selected){input.value=get('BubbleSubtext').value='';return;}
    for(const [id,key] of Object.entries(fields)){
      const el=get(id);
      if(el.type==='checkbox')el.checked=selected[key];
      else if(key==='direction')el.value=selected.vertical?'vertical':'horizontal';
      else if(el.value!==String(selected[key]))el.value=selected[key];
      if(el.type==='range')el.nextElementSibling.value=el.value+({angle:'°',opacity:'%'}[key]||'px');
    }
    const tail=selected.tail!=='none';
    get('TailToggle').textContent=tail?'有尾':'无尾';
    get('TailToggle').setAttribute('aria-pressed',String(tail));
    get('Raise').disabled=selected===items.at(-1);
    get('Lower').disabled=selected===items[0];
  }
  function select(b){
    selected=b;
    items.forEach((item,i)=>layer.children[i].classList.toggle('manga-selected',item===b));
    sync();
  }
  function listLayers(){
    picker.disabled=!items.length;
    picker.replaceChildren(new Option('图层 · '+items.length,''),...items.map((b,i)=>
      new Option((i+1)+' · '+types[b.kind][1],i)));
  }
  picker.onchange=()=>{
    select(items[picker.selectedIndex-1]);
    if(selected&&!stage)nodeOf(selected).scrollIntoView({block:'nearest'});
  };
  function setTail(b,tail){
    b.tail=tail;
    if(tail==='none'||tail==='free')return;
    const [x,y]=rotate((tail[1]==='l'?-1:1)*b.w*.62,(tail[0]==='t'?-1:1)*b.h*.82,rad(b.angle));
    b.tx=clamp(b.x+x/W,.01,.99);b.ty=clamp(b.y+y/H,.01,.99);
  }
  controls.oninput=event=>{
    const el=event.target,key=fields[el.id.slice(prefix.length)],b=selected;
    if(key==='direction')b.vertical=el.value==='vertical';
    else if(key==='tail')setTail(b,el.value);
    else if(key==='kind'){
      b.kind=el.value;
      b.outline=free(b.kind)?'#ffffff':'none';
      b.tail=hasTail(b.kind)?'free':'none';
      listLayers();
    }else b[key]=el.type==='checkbox'?el.checked:el.type==='range'?+el.value:el.value;
    if(key==='fill')b.paper='custom';
    if(key==='paper'&&b.paper!=='custom'){
      b.fill=b.paper==='black'?'#111111':'#ffffff';
      b.color=b.paper==='black'?'#ffffff':'#111111';
      b.ink=b.paper==='black'?'#ffffff':'#111111';
      b.opacity=b.paper==='glass'?58:100;
    }
    render(b);sync();
    change(el.type==='range'||key==='text'||key==='subtext'?'bubble:'+items.indexOf(b)+':'+key:undefined);
  };
  get('TailToggle').onclick=()=>{
    selected.tail=selected.tail==='none'?'free':'none';
    render(selected);sync();change();
  };
  function mount(b){
    const node=document.createElement('div');
    node.className='manga-bubble';node.title='拖动定位 · 双击改词';
    node.innerHTML='<div class="bubble-glass" hidden></div><svg aria-hidden="true" translate="no"></svg>'+
      Object.entries({nw:'左上缩放',ne:'右上缩放',se:'右下缩放',sw:'左下缩放',rotate:'旋转',tail:'拖动尾巴尖'}).map(
        ([key,label])=>`<i class="manga-handle" data-handle="${key}" title="${label}"></i>`).join('');
    layer.append(node);
  }
  function append(batch){
    for(const b of batch){items.push(b);mount(b);render(b);}
    listLayers();select(items.at(-1));change();
    if(!stage){
      nodeOf(selected).scrollIntoView({block:'nearest'});input.select();
    }
  }

  // Score a small thumbnail, never the full-resolution pixels. Prefer transparent
  // and low-contrast areas, while keeping earlier balloons clear.
  function freeSpot(w,h){
    const source=stage?$('mainImage'):$('mangaCanvas');
    const iw=stage?source.naturalWidth:source.width,ih=stage?source.naturalHeight:source.height;
    const n=32;
    measure.canvas.width=measure.canvas.height=n;
    measure.drawImage(source,box.x/W*iw,box.y/H*ih,box.w/W*iw,box.h/H*ih,0,0,n,n);
    const pixels=measure.getImageData(0,0,n,n).data;
    const safe=$('mangaSafeSpace').value;
    const left=Math.min(box.w/2,w/2+Math.max(12,8*W/page.clientWidth));
    const bottom=Math.min(box.h/2,h/2+Math.max(12,8*H/page.clientHeight));
    const top=Math.min(box.h/2,Math.max(bottom,h/2+30*H/page.clientHeight-box.y));
    let best=Infinity,spot;
    for(const v of [0,1,.5,.25,.75])for(const u of [0,1,.5,.25,.75]){
      const x=left+u*(box.w-2*left),y=top+v*(box.h-top-bottom);
      const cx=box.x+x,cy=box.y+y;
      let score=({auto:0,upper_right:1-u+v,upper_left:u+v,top:v,bottom:1-v,sides:Math.min(u,1-u)})[safe];
      if(box.poly)box.poly.forEach(([a,b],i)=>{
        const [c,d]=box.poly[(i+1)%box.poly.length],dx=c-a,dy=d-b;
        if(dx*(cy-b)-dy*(cx-a)<(Math.abs(dx)*h+Math.abs(dy)*w)/2)score+=3;
      });
      for(const other of items){
        const dx=(other.w+w)/2+10-Math.abs(other.x*W-cx);
        const dy=(other.h+h)/2+10-Math.abs(other.y*H-cy);
        if(dx>0&&dy>0)score+=10*dx*dy/(w*h);
      }
      for(let r=0;r<6;r++)for(let c=0;c<6;c++){
        const px=Math.floor((x+(c-2.5)*w/6)/box.w*n);
        const py=Math.floor((y+(r-2.5)*h/6)/box.h*n);
        const i=4*(py*n+px),j=px===n-1?i-4:i+4;
        score+=(pixels[i+3]/4+Math.abs(pixels[i]-pixels[j])+Math.abs(pixels[i+1]-pixels[j+1]))/(36*255);
      }
      if(score<best){best=score;spot={x:cx/W,y:cy/H};}
    }
    return spot;
  }
  const hasTail=kind=>!free(kind)&&kind!=='narration'&&kind!=='flash';
  function balloon(kind){
    return {kind,text:DeskI18n.translate(types[kind][2]),subtext:'',vertical:kind==='oval-jp',
      size:kind==='sfx'?54:32,bold:kind!=='whisper',color:'#111111',
      paper:'white',fill:'#ffffff',opacity:100,border:kind==='whisper'?2:4,ink:'#111111',
      outline:free(kind)?'#ffffff':'none',angle:kind==='sfx'?-12:0};
  }
  function add(kind,words){
    const [,,,width,height]=types[kind],scale=Math.min(1,box.w*.7/width,box.h*.7/height);
    const w=width*scale,h=height*scale;
    const b={...balloon(kind),...words,w,h};
    const c=Math.cos(rad(b.angle)),s=Math.abs(Math.sin(rad(b.angle)));
    Object.assign(b,freeSpot(w*c+h*s,w*s+h*c));
    const down=b.y*H<box.y+box.h/2&&b.y*H+h*.82<H-60;
    const right=b.x*W<box.x+box.w/2&&b.x*W+w*.62<W-60;
    setTail(b,(down?'b':'t')+(right?'r':'l'));
    if(!hasTail(kind))b.tail='none';
    append([b]);
  }
  function suggest(array){
    append(array.map(({type,text,subtext,x,y,w,h,tail_x,tail_y,vertical})=>({
      ...balloon(type),text,subtext,vertical,w:w*box.w,h:h*box.h,
      x:(box.x+x*box.w)/W,y:(box.y+y*box.h)/H,
      tail:hasTail(type)?'free':'none',tx:(box.x+tail_x*box.w)/W,ty:(box.y+tail_y*box.h)/H
    })));
  }
  for(const b of tools.querySelectorAll('[data-lang]'))b.onclick=async()=>{
    setMangaLanguage(b.dataset.lang);
    localStorage.setItem('nai_manga_sfx_lang',b.dataset.lang);
    if(!document.body.classList.contains('remote-web-client')){
      try{await api.save_manga_language(b.dataset.lang);}
      catch(error){toast('漫画语言偏好未保存：'+error.message,true);}
    }
  };
  setMangaLanguage(mangaBubbleLanguage);
  function soundText([jp,zh]){
    return {text:mangaBubbleLanguage==='zh'?zh:jp,subtext:mangaBubbleLanguage==='dual'?zh:''};
  }
  for(const button of tools.querySelectorAll('[data-bubble-kind]')){
    const kind=button.dataset.bubbleKind;
    const icon=svg('svg',{viewBox:'-110 -80 220 160','aria-hidden':true});
    if(free(kind)){
      const tag=svg('text',{'text-anchor':'middle',y:46,'font-size':130,'font-weight':900,fill:'currentColor'});
      tag.textContent=kind==='sfx'?'!!':'✎';icon.append(tag);
    }else{
      const {body,detail}=outline({w:kind==='oval-jp'?104:196,h:140,kind,tail:'none',angle:0,tx:0,ty:0,x:0,y:0});
      icon.append(svg('path',{d:body+detail,stroke:'currentColor','stroke-width':kind==='flash'?5:10,
        'stroke-linejoin':'round','stroke-dasharray':kind==='whisper'?'22 20':'none',fill:'none'}));
    }
    button.prepend(icon);button.onclick=()=>add(kind,kind==='sfx'?soundText(mangaSoundWords[0]):null);
  }
  for(const button of tools.querySelectorAll('[data-sfx]'))button.onclick=()=>{
    const word=button.dataset.sfx,preset=mangaSoundWords.find(([jp])=>jp===word);
    const words=preset?soundText(preset):{text:word,subtext:''};
    if(selected?.kind!=='sfx')return add('sfx',words);
    Object.assign(selected,words);render(selected);sync();change();
  };
  get('Duplicate').onclick=()=>{
    const b={...selected};
    b.x=clamp(b.x+32/W,.02,.98);b.y=clamp(b.y+32/H,.02,.98);
    append([b]);
  };
  get('RemoveBubble').onclick=()=>{
    nodeOf(selected).remove();items.splice(items.indexOf(selected),1);
    items.forEach(render);listLayers();select(null);change();
  };
  function reorder(step){
    const i=items.indexOf(selected),j=i+step;
    const from=nodeOf(selected),to=layer.children[j];
    if(step>0)to.after(from);else to.before(from);
    [items[i],items[j]]=[items[j],items[i]];
    render(items[i]);render(items[j]);listLayers();sync();change();
  }
  get('Raise').onclick=()=>reorder(1);
  get('Lower').onclick=()=>reorder(-1);

  const bubbleAt=target=>items[Array.prototype.indexOf.call(layer.children,target.closest('.manga-bubble'))];
  function point(event){
    const rect=page.getBoundingClientRect();
    return [(event.clientX-rect.left)/rect.width*W,(event.clientY-rect.top)/rect.height*H];
  }
  layer.onpointerdown=event=>{
    if(event.button!==0||event.target.matches('textarea'))return;
    const b=bubbleAt(event.target);
    select(b);
    const [x,y]=point(event);
    drag={id:event.pointerId,handle:event.target.dataset.handle,start:{...b},x,y};
    if(event.isTrusted)nodeOf(b).setPointerCapture(event.pointerId);
  };
  layer.onpointermove=event=>{
    if(!drag||event.pointerId!==drag.id)return;
    const [x,y]=point(event),dx=x-drag.x,dy=y-drag.y;
    const {handle,start}=drag,b=selected;
    if(!handle){
      b.x=clamp(start.x+dx/W,0,1);b.y=clamp(start.y+dy/H,0,1);
    }else if(handle==='tail'){
      b.tail='free';b.tx=clamp(x/W,0,1);b.ty=clamp(y/H,0,1);
    }else if(handle==='rotate'){
      const direction=(u,v)=>Math.atan2(v-b.y*H,u-b.x*W);
      const delta=direction(x,y)-direction(drag.x,drag.y);
      b.angle=(Math.round(start.angle+delta*180/Math.PI)+540)%360-180;
    }else{
      // Rotate the pointer delta into local coordinates and pin the opposite corner.
      const a=rad(b.angle),[u,v]=rotate(dx,dy,-a);
      const sx=handle[1]==='e'?1:-1,sy=handle[0]==='s'?1:-1;
      b.w=clamp(start.w+sx*u,60,W);b.h=clamp(start.h+sy*v,52,H);
      const [mx,my]=rotate(sx*(b.w-start.w)/2,sy*(b.h-start.h)/2,a);
      b.x=clamp(start.x+mx/W,0,1);b.y=clamp(start.y+my/H,0,1);
    }
    drag.moved=true;render(b);sync();
  };
  layer.onpointerup=layer.onpointercancel=layer.onlostpointercapture=event=>{
    if(drag&&drag.id===event.pointerId){
      if(drag.moved)change();
      drag=null;
    }
  };
  layer.ondblclick=event=>{
    if(event.target.matches('textarea'))return;
    const b=bubbleAt(event.target);
    select(b);
    if(!stage){input.focus();input.select();return;}
    const editor=document.createElement('textarea');
    editor.id=prefix+'InlineText';editor.maxLength=input.maxLength;
    editor.setAttribute('aria-label','原地改字，回车换行，按 Esc 完成');
    editor.value=b.text;
    editor.oninput=()=>{
      b.text=editor.value;render(b);sync();change('bubble:'+items.indexOf(b)+':text');
    };
    editor.onkeydown=e=>{
      if(e.isComposing)return;
      if(e.key==='Escape'||(e.key==='Enter'&&e.ctrlKey)){
        e.preventDefault();e.stopPropagation();editor.blur();
      }
    };
    editor.onblur=()=>editor.remove();
    nodeOf(b).append(editor);editor.focus({preventScroll:true});editor.select();
  };
  return {
    data:()=>items,
    language:()=>mangaBubbleLanguage,
    suggest,
    load(array){
      drag=null;items=array.map(b=>({subtext:'',...b}));layer.replaceChildren();items.forEach(mount);
      W=H=0;listLayers();select(null);
    },
    layout(width,height,activeBox){
      box=activeBox;
      if(W!==width||H!==height){W=width;H=height;items.forEach(render);}
    },
    deselect:()=>select(null),
    draw
  };
}

// Geometry lives in page units. The editor overlays and the PNG share the same transform.
// Logical units are independent of both the preview and the source pixel density.
function mangaOriginalSize(photo){
  const scale=1000/Math.max(photo.naturalWidth,photo.naturalHeight);
  return {x:0,y:0,w:photo.naturalWidth*scale,h:photo.naturalHeight*scale};
}
function paintMangaOriginal(ctx,photo,box,paper,ink,line){
  const {w,h}=box;
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle=paper;ctx.fillRect(0,0,w,h);
  ctx.drawImage(photo,0,0,w,h);
  if(ink==='none'||!line)return;
  ctx.strokeStyle=ink==='double'?'#000000':ink;
  ctx.lineWidth=line;
  ctx.strokeRect(line/2,line/2,w-line,h-line);
  if(ink==='double'){
    ctx.lineWidth=line/2;
    ctx.strokeRect(line*2,line*2,w-line*4,h-line*4);
  }
}
async function requestMangaBubbles(button,id,hint,engine,current,apply){
  if(!id)return toast('请先在当前格放入一张图片');
  const label=DeskI18n.original(button);
  button.disabled=true;button.textContent='正在看图…';
  try{
    const {bubbles}=await api.ai_suggest_manga_bubbles(id,hint,engine.language());
    if(!current())return toast('图片或分镜已切换，未贴入台词');
    apply(bubbles);
  }catch(error){
    toast('AI 配台词失败：'+error.message,true);
  }finally{
    button.disabled=false;button.textContent=label;
  }
}

const stageManga=(()=>{
  const layer=$('stageMangaLayer'),page=$('stageMangaPage'),bar=$('stageMangaBar');
  const toggle=$('stageMangaToggleBtn'),photo=$('mainImage'),base=$('stageMangaBase');
  const frame=$('stageMangaFrame'),paper=$('stageMangaPaper'),more=$('stageMangaMore');
  const undo=$('stageMangaUndo'),redo=$('stageMangaRedo'),save=$('stageMangaSave');
  const balloons=createMangaBubbles(page,commit,'stageManga');
  const settings=bar.querySelector('.stage-manga-settings');
  settings.prepend($('stageMangaBubbleLayer'));
  $('stageMangaBubbleTools').querySelector('h3').replaceWith(settings);
  $('stageMangaSfx').querySelector('summary').textContent='拟声词';
  let imageId,session,box,history,cursor,mergeKey;
  const ink=()=>frame.value==='black'?'#000000':frame.value;
  function paint(canvas){
    const ctx=canvas.getContext('2d');
    ctx.setTransform(canvas.width/box.w,0,0,canvas.height/box.h,0,0);
    paintMangaOriginal(ctx,photo,box,paper.value,ink(),4);
    if(canvas!==base)balloons.draw(ctx);
  }
  function sync(){
    undo.disabled=cursor===0;redo.disabled=cursor===history.length-1;
  }
  function commit(key){
    const data=JSON.stringify({bubbles:balloons.data(),frame:frame.value,paper:paper.value});
    if(history[cursor]===data)return;
    history.splice(cursor+1);
    if(key&&key===mergeKey)history[cursor]=data;
    else{
      history.push(data);
      if(history.length>60)history.shift();
      cursor=history.length-1;
    }
    mergeKey=key;sync();
  }
  function restore(){
    const state=JSON.parse(history[cursor]);
    frame.value=state.frame;paper.value=state.paper;
    balloons.load(state.bubbles);balloons.layout(box.w,box.h,box);
    mergeKey=null;paint(base);sync();
  }
  undo.onclick=()=>{cursor--;restore();};
  redo.onclick=()=>{cursor++;restore();};
  frame.oninput=paper.oninput=()=>{paint(base);commit();};
  more.onclick=()=>{
    more.setAttribute('aria-expanded',String(more.ariaExpanded!=='true'));
    $('stageMangaSfx').open=false;
  };
  $('stageMangaSfx').addEventListener('click',e=>{
    if(e.target.closest('[data-sfx]'))$('stageMangaSfx').open=false;
  });
  layer.onpointerdown=e=>{
    if(!e.target.closest('.manga-bubble'))balloons.deselect();
    if(!isTextEntry(e.target))page.focus({preventScroll:true});
  };
  function close(){
    session=null;
    if(layer.hidden)return;
    layer.hidden=bar.hidden=true;toggle.setAttribute('aria-pressed','false');
    more.setAttribute('aria-expanded','false');$('stageMangaSfx').open=false;
    base.width=base.height=0;balloons.load([]);
    syncStageInpaint(imageEdit);
    renderMangaAssist();
  }
  // Suspend only the direct-paint surface. Its workspace retains the mask and source.
  new MutationObserver(()=>{
    if(!$('stageInpaintLayer').hidden&&!layer.hidden)close();
  }).observe($('stageInpaintLayer'),{attributeFilter:['hidden']});
  document.addEventListener('click',e=>{
    if(e.target.closest('#flowOpenMask,#flowSourceThumb,#imageEditOpenMask,#imageEditClearMask,#imageEditThumb,[data-image-tool="infill"],[data-edit-mode="infill"]')){
      closeStageCoords();
      if(!layer.hidden)close();
    }
  },true);
  toggle.onclick=async()=>{
    if(session)return close();
    if(!selected||selected.missing)return toast('请先选择可用的图库图片');
    const token=session=Symbol(),id=selected.id;
    try{await photo.decode();}
    catch(error){
      if(session===token){session=null;toast('主图读取失败：'+error.message,true);}
      return;
    }
    if(session!==token)return;
    if(id!==selected?.id)return close();
    if(stageInpaint)syncStageInpaint(null);
    photo.draggable=false;
    box=mangaOriginalSize(photo);
    base.width=Math.round(box.w);base.height=Math.round(box.h);
    page.style.setProperty('--manga-ratio',box.w/box.h);
    if(imageId!==id){
      imageId=id;history=[];cursor=-1;mergeKey=null;frame.value='none';
      const backdrop=$('imageStage').dataset.stageBackdrop;
      paper.value=backdrop==='black'?'#000000':backdrop==='white'?'#ffffff':'transparent';
      commit();
    }
    layer.hidden=bar.hidden=false;toggle.setAttribute('aria-pressed','true');
    restore();renderMangaAssist();
    save.title='💾 另存漫画成品入图库 · '+photo.naturalWidth+' × '+photo.naturalHeight+' px';
    page.focus({preventScroll:true});
  };
  document.addEventListener('keydown',e=>{
    if(layer.hidden||e.defaultPrevented||e.isComposing||e.altKey||document.querySelector('dialog[open]'))return;
    if(isTextEntry(e.target)&&!bar.contains(e.target))return;
    const key=e.key.toLowerCase();
    if((e.ctrlKey||e.metaKey)&&(key==='z'||key==='y')){
      e.preventDefault();(key==='y'||e.shiftKey?redo:undo).click();
    }else if(key==='delete'&&!isTextEntry(e.target)){
      e.preventDefault();$('stageMangaRemoveBubble').click();
    }else if(key==='escape'&&$('imageStage').contains(e.target)){
      e.preventDefault();close();toggle.focus();
    }
  });
  $('stageMangaAI').onclick=()=>{
    const token=session;
    return requestMangaBubbles($('stageMangaAI'),imageId,mangaBubbleHint(),balloons,
      ()=>token===session&&imageId===selected?.id,balloons.suggest);
  };
  $('stageMangaTransfer').onclick=()=>{
    const state={imageId,bubbles:clone(balloons.data()),paper:paper.value,ink:ink()};
    close();
    return openMangaStudio([selected],'',state);
  };
  save.onclick=async()=>{
    const token=session,source=selected,canvas=document.createElement('canvas');
    canvas.width=photo.naturalWidth;canvas.height=photo.naturalHeight;
    save.disabled=true;
    let saved;
    try{
      paint(canvas);
      saved=await api.save_composed_image(canvas.toDataURL('image/png'),DeskI18n.translate('漫画')+' · '+source.title.slice(0,150),source.folder,source.id);
    }catch(error){
      toast('漫画未能入库：'+error.message,true);return;
    }finally{save.disabled=false;}
    try{
      if(session===token&&selected?.id===source.id){
        close();await revealImage(saved.id);
      }else await refreshImages('view');
      toast('漫画已另存为图库子图 · '+canvas.width+' × '+canvas.height);
    }catch(error){toast('漫画已入库，刷新失败：'+error.message,true);}
  };
  function bindCommand(){
    const items=quickCommandItems;
    const reason=()=>!selected?'请先选图':selected.missing?'原图缺失':switchingImage||draftCreation?'画稿切换中':'';
    quickCommandItems=()=>[...items(),{group:'改图与放大',name:'本图加气泡',aliases:'漫画 直改 拟声词 台词 manga sfx',
      key:'',reason,enabled:()=>!reason(),execute:()=>toggle.click()}];
  }
  return {close,bindCommand};
})();

let mangaProjectWrite=Promise.resolve();
const openMangaStudio=(()=>{
  const dialog=$('mangaStudioDialog'),page=$('mangaPage'),canvas=$('mangaCanvas');
  const list=$('mangaSlotList'),status=$('mangaStatus'),guides=$('mangaGuides');
  const source=$('mangaSource'),folder=$('mangaFolder'),highlight=$('mangaHighlight');
  const home={zoom:1,panX:0,panY:0,fit:'contain',flip:false};
  let WIDTH=1000;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const split=(axis,cut=.5,a={},b={},sign=1)=>({axis,cut,a,b,sign});
  const row=(...cells)=>cells.length===1?cells[0]:split('x',1/cells.length,cells[0],row(...cells.slice(1)));
  const stack=(...cells)=>cells.length===1?cells[0]:split('y',1/cells.length,cells[0],stack(...cells.slice(1)));
  const column=()=>stack({},{},{},{});
  // Split trees retain a shared edge for both children. An inset is a second layer.
  const templates={
    original:['单图原比例直改',1000,()=>({})],
    strip4:['日系竖四格',2350,column],
    double4:['双列八格',1550,()=>row(column(),column())],
    grid2x2:['2×2 四格',1350,()=>stack(row({},{}),row({},{}))],
    grid2x3:['3×2 六格',1160,()=>stack(row({},{},{}),row({},{},{}))],
    impact:['斜切三格冲击',1420,()=>split('d',.39,{},split('d',.5,{},{},-1))],
    battle:['五格战斗页',1460,()=>split('y',.39,{},split('d',.48,{},row({},{},{})))],
    closeup:['破框大特写',1320,()=>split('x',.68,{},split('d',.52))],
    speed:['速度斜四格',1480,()=>split('d',.52,split('d',.49,{},{},-1),split('d',.48,{},{},-1))],
    bleed:['出血格 · 画面冲出边框',1440,()=>split('y',.76,{},row({},{}))],
    breath:['错落呼吸四格',1460,()=>split('x',.56,split('y',.32),split('y',.62))],
    inset:['画中画浮格',1380,()=>split('inset',.6)],
    cinema3:['3 格竖条漫',3000,()=>stack({},{},{})],
    webtoon:['4 格竖条漫',4000,column],
    cover:['单页跨幅封面',710,()=>({})]
  };
  const groups={strip4:'四格 / 日常',impact:'少年热血',bleed:'少女 / 抒情',cinema3:'条漫 / 封面'};
  const settings=['Order','Paper','Ink','Margin','Gap','Border','Angle','Scale'];
  const photos=new Map(),failures=new Map();
  let template,trees,slots,boxes,height,edges,active,drag,library,projectId,session,stageKey;
  let history,cursor,mergeKey,swap=false;
  const balloons=createMangaBubbles(page,commit);
  const originalPhoto=()=>template==='original'&&slots.length===1&&trees.length===1&&!trees[0].axis&&photos.get(slots[0].id);
  const blank=()=>({id:null,title:'空白格',...home});
  const fromItem=({id,title,sceneId})=>({...home,id,title,sceneId});
  const lineWidth=()=>$('mangaInk').value==='none'?0:+$('mangaBorder').value;
  const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  function bounds(poly){
    const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);
    const x=Math.min(...xs),y=Math.min(...ys);
    return {x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y};
  }
  // Clip a convex panel against one side of a cut, including previously angled edges.
  function clip(poly,project,limit,sign){
    const result=[];
    poly.forEach(([x,y],i)=>{
      const [u,v]=poly[(i+1)%poly.length];
      const a=(project(x,y)-limit)*sign,b=(project(u,v)-limit)*sign;
      if(a>=0)result.push([x,y]);
      if((a<0&&b>0)||(a>0&&b<0))result.push([x+(u-x)*a/(a-b),y+(v-y)*a/(a-b)]);
    });
    return result;
  }
  function partition(node,poly,rtl,gap,angle,cells,handles,replace){
    const {x,y,w,h}=bounds(poly);
    if(!node.axis){
      cells.push({node,poly,x,y,w,h,replace});
      return;
    }
    const vertical=node.axis==='x',inset=node.axis==='inset';
    const slope=node.axis==='d'?node.sign*Math.tan(angle*Math.PI/180):0;
    const project=vertical?(x,y)=>x:(x,y)=>y-x*slope;
    const values=poly.map(p=>project(...p)),min=Math.min(...values),range=Math.max(...values)-min;
    const limit=min+node.cut*range,half=Math.min(gap*Math.hypot(1,slope)/2,range*.07);
    const left=inset?poly:clip(poly,project,limit-half,-1);
    const right=inset?rect(x+w*.52,y+h*node.cut,w*.43,h*.32):clip(poly,project,limit+half,1);
    const edge=clip(poly,project,limit,-1).filter(p=>Math.abs(project(...p)-limit)<.001);
    const center=k=>edge.reduce((sum,p)=>sum+p[k],0)/edge.length;
    handles.push({node,project,range,vertical,inset,x:inset?x+w*.73:center(0),y:inset?y+h*node.cut:center(1)});
    const visit=(key,part)=>partition(node[key],part,rtl,gap,angle,cells,handles,
      child=>{if(child)node[key]=child;else replace(node[key==='a'?'b':'a']);});
    if(vertical&&rtl){visit('b',right);visit('a',left);}
    else{visit('a',left);visit('b',right);}
  }
  function layout(){
    const original=originalPhoto();
    WIDTH=original?mangaOriginalSize(original).w:1000;
    const margin=template==='original'?0:+$('mangaMargin').value,gap=+$('mangaGap').value;
    const [,defaultHeight,make]=templates[template];
    boxes=[];edges=[];
    let y=margin;
    for(let i=0;i<trees.length||boxes.length<slots.length;i++){
      if(!trees[i])trees.push(make());
      const photo=template==='original'&&photos.get(slots[boxes.length]?.id);
      const tall=photo?WIDTH*photo.naturalHeight/photo.naturalWidth:defaultHeight;
      const poly=rect(margin,y,WIDTH-2*margin,tall-2*margin);
      partition(trees[i],poly,$('mangaOrder').value==='rtl',gap,+$('mangaAngle').value,boxes,edges,
        child=>{if(child)trees[i]=child;else trees.splice(i,1);});
      y+=tall+gap;
    }
    height=y-gap-margin;
    active=clamp(active,0,boxes.length-1);
  }
  for(const [id,[name,h,make]] of Object.entries(templates)){
    const grid=$('mangaTemplateGrid');
    if(groups[id]){
      const heading=document.createElement('strong');
      heading.textContent=groups[id];grid.append(heading);
    }
    const btn=document.createElement('button'),cells=[];
    partition(make(),rect(0,0,WIDTH,h),false,34,12,cells,[]);
    btn.dataset.template=id;btn.title=name;
    btn.innerHTML='<svg viewBox="-12 -12 1024 '+(h+24)+'" aria-hidden="true">'+
      cells.map(b=>'<polygon points="'+b.poly.join(' ')+'"/>').join('')+'</svg>'+name;
    btn.onclick=()=>{
      const previous=originalPhoto();
      template=id;trees=[make()];active=0;
      if(id==='bleed'||id==='closeup')$('mangaMargin').value=0;
      if(id==='original'){
        $('mangaInk').value='none';$('mangaScale').value=1;
        slots.forEach(s=>Object.assign(s,home));
      }
      render(previous);commit();
    };
    grid.append(btn);
  }

  function drawCell(ctx,box,i){
    const {poly,x,y,w,h,node}=box;
    const slot=slots[i],photo=photos.get(slot?.id);
    const line=Math.min(lineWidth(),w/3,h/3);
    ctx.save();ctx.beginPath();
    for(const p of poly)ctx.lineTo(...p);
    ctx.closePath();ctx.clip();
    ctx.fillStyle=$('mangaPaper').value;ctx.fillRect(x,y,w,h);
    if(photo){
      const iw=photo.naturalWidth,ih=photo.naturalHeight;
      let cx=x+w/2,cy=y+h/2,scale=Math.max(w/iw,h/ih);
      if(slot.fit==='contain'){
        // Fit all four corners inside every half-plane, not just the bounding rectangle.
        cx=poly.reduce((n,p)=>n+p[0],0)/poly.length;
        cy=poly.reduce((n,p)=>n+p[1],0)/poly.length;
        scale=Infinity;
        poly.forEach(([x,y],j)=>{
          const [u,v]=poly[(j+1)%poly.length],dx=u-x,dy=v-y;
          const room=Math.abs(dx*(cy-y)-dy*(cx-x))-line*Math.hypot(dx,dy);
          scale=Math.min(scale,Math.max(0,2*room)/(Math.abs(dx)*ih+Math.abs(dy)*iw));
        });
      }
      ctx.save();
      ctx.translate(cx+slot.panX*w,cy+slot.panY*h);
      ctx.scale(slot.flip?-1:1,1);
      const a=iw*scale*slot.zoom,b=ih*scale*slot.zoom;
      box.image={x:cx+slot.panX*w-a/2,y:cy+slot.panY*h-b/2,w:a,h:b};
      ctx.drawImage(photo,-a/2,-b/2,a,b);ctx.restore();
    }
    // Open the outer edges of the hero panel onto the page bleed.
    if(template==='closeup'&&trees.some(t=>t.a===node)){
      ctx.beginPath();ctx.moveTo(x+w,y);ctx.lineTo(x+w,y+h);
    }
    if(line){
      const ink=$('mangaInk').value;
      ctx.strokeStyle=ink==='double'?'#000000':ink;ctx.lineWidth=2*line;ctx.lineJoin='round';ctx.stroke();
      if(ink==='double'){ctx.lineWidth=line;ctx.strokeStyle=$('mangaPaper').value;ctx.stroke();}
    }
    ctx.restore();
  }
  function dimensions(scale){
    const photo=originalPhoto();
    if(photo)return [photo.naturalWidth,photo.naturalHeight];
    const factor=Math.min(scale,32760/height,Math.sqrt(40000000/(WIDTH*height)));
    return [Math.floor(WIDTH*factor),Math.floor(height*factor)];
  }
  function paint(target,scale){
    const [w,h]=dimensions(scale);
    if(target.width!==w)target.width=w;
    if(target.height!==h)target.height=h;
    const ctx=target.getContext('2d');
    ctx.setTransform(w/WIDTH,0,0,h/height,0,0);
    const photo=originalPhoto(),paper=$('mangaPaper').value;
    if(photo)paintMangaOriginal(ctx,photo,boxes[0],paper,$('mangaInk').value,lineWidth());
    else{
      ctx.clearRect(0,0,WIDTH,height);
      ctx.fillStyle=paper;ctx.fillRect(0,0,WIDTH,height);
      boxes.forEach((b,i)=>drawCell(ctx,b,i));
    }
    if(target!==canvas)balloons.draw(ctx);
    return target;
  }
  function updateStatus(){
    const missing=slots.find(s=>failures.has(s.id));
    const pending=slots.some(s=>s.id&&!photos.has(s.id));
    const scale=+$('mangaScale').value,[w,h]=dimensions(scale);
    status.classList.toggle('error',!!missing);
    status.textContent=missing?'请替换或移除 '+missing.title+'：'+failures.get(missing.id):
      pending?'正在读取原图…':w+' × '+h+' px · PNG · '+(originalPhoto()?'原图 1:1':w<WIDTH*scale?'长页已按 4000 万像素或边长限制缩小':'本地排版 · 0 点');
    status.title=status.textContent;
    $('mangaSave').disabled=$('mangaExport').disabled=pending;
    $('mangaUndo').disabled=cursor<=0;$('mangaRedo').disabled=cursor>=history.length-1;
  }
  function position(node,x,y){
    node.style.left=x/WIDTH*100+'%';node.style.top=y/height*100+'%';
  }
  function select(index,reveal=false){
    active=index;
    const box=boxes[index],slot=slots[index]||home;
    for(const row of list.children)row.toggleAttribute('data-active',+row.dataset.slot===index);
    for(const num of guides.querySelectorAll('[data-cell]'))num.toggleAttribute('data-active',+num.dataset.cell===index);
    highlight.hidden=false;position(highlight,box.x,box.y);
    Object.assign(highlight.style,{width:box.w/WIDTH*100+'%',height:box.h/height*100+'%',
      clipPath:'polygon('+box.poly.map(([x,y])=>(x-box.x)/box.w*100+'% '+(y-box.y)/box.h*100+'%').join(',')+')'});
    $('mangaCurrent').textContent='第 '+(index+1)+' 格';
    $('mangaFit').value=slot.fit;
    $('mangaZoom').value=slot.zoom;
    $('mangaZoom').nextElementSibling.textContent=slot.zoom.toFixed(2)+'×';
    $('mangaFlip').setAttribute('aria-pressed',String(slot.flip));
    const {width,height:h}=mangaFrameSize(box.w/box.h,$('mangaSaver').checked);
    $('mangaSize').textContent=width+' × '+h;
    balloons.layout(WIDTH,height,box);
    if(reveal)highlight.scrollIntoView({block:'nearest'});
  }
  function renderGuides(){
    guides.replaceChildren();
    boxes.forEach((box,i)=>{
      const num=document.createElement('button');
      const [x,y]=box.poly.reduce((p,q)=>p[0]+p[1]<q[0]+q[1]?p:q);
      position(num,x,y);num.dataset.cell=i;num.textContent=i+1;
      num.onclick=()=>{balloons.deselect();select(i);};
      guides.append(num);
    });
    edges.forEach(({x,y,vertical},i)=>{
      const handle=document.createElement('span');
      handle.dataset.edge=i;handle.className=vertical?'vertical':'horizontal';
      handle.title='拖动调整分格比例';position(handle,x,y);guides.append(handle);
    });
  }
  function render(previousOriginal){
    layout();
    for(const id of ['Scale','Fit','Zoom','Flip','Reset'])$('manga'+id).disabled=!!originalPhoto();
    $('mangaMargin').disabled=template==='original';
    for(const b of $('mangaTemplateGrid').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.template===template));
    for(const el of dialog.querySelectorAll('.manga-paper input'))el.nextElementSibling.textContent=el.value+(el.id==='mangaAngle'?'°':'');
    $('mangaEmpty').hidden=slots.some(s=>s.id);
    paint(canvas,1);
    // When a single illustration becomes a panel, keep its lettering registered
    // to the image itself, including any letterboxing inside a diagonal frame.
    if(previousOriginal&&!originalPhoto()&&boxes[0].image){
      const image=boxes[0].image,factor=image.w/mangaOriginalSize(previousOriginal).w;
      balloons.load(balloons.data().map(b=>({...b,x:(image.x+b.x*image.w)/WIDTH,y:(image.y+b.y*image.h)/height,
        tx:(image.x+b.tx*image.w)/WIDTH,ty:(image.y+b.ty*image.h)/height,
        w:b.w*factor,h:b.h*factor,size:b.size*factor,border:b.border*factor})));
    }
    renderList();renderGuides();select(active);updateStatus();
  }

  function snapshot(){
    return JSON.stringify({template,trees,slots,active,bubbles:balloons.data(),saver:$('mangaSaver').checked,
      settings:Object.fromEntries(settings.map(key=>[key,$('manga'+key).value]))});
  }
  function restore(data){
    ({template,trees,slots,active}=data);
    for(const [key,value] of Object.entries(data.settings))$('manga'+key).value=value;
    $('mangaSaver').checked=data.saver;
    balloons.load(data.bubbles);
  }
  function readProject(key){
    return document.body.classList.contains('remote-web-client')||!api.manga_project?
      JSON.parse(localStorage.getItem('nai_manga:'+key)):api.manga_project(key);
  }
  function save(data){
    const key=projectId||stageKey;
    if(document.body.classList.contains('remote-web-client')||!api.save_manga_project){
      localStorage.setItem('nai_manga:'+key,data);
    }else{
      const write=()=>api.save_manga_project(key,JSON.parse(data));
      mangaProjectWrite=mangaProjectWrite.then(write,write);
      mangaProjectWrite.catch(error=>toast('漫画工程未保存：'+error.message,true));
    }
  }
  function commit(key){
    const data=snapshot();
    if(history[cursor]===data)return;
    history.splice(cursor+1);
    if(key&&mergeKey===key)history[cursor]=data;
    else{
      history.push(data);
      if(history.length>60)history.shift();
      cursor=history.length-1;
    }
    mergeKey=key;save(data);updateStatus();
  }
  function travel(step){
    if(!history[cursor+step])return;
    mergeKey=null;
    const data=history[cursor+=step];
    restore(JSON.parse(data));render();save(data);void readPhotos();
  }
  $('mangaUndo').onclick=()=>travel(-1);
  $('mangaRedo').onclick=()=>travel(1);
  for(const key of settings){
    const el=$('manga'+key);
    el.oninput=()=>{render();commit(key);};
    el.onchange=()=>{mergeKey=null;};
  }
  function ensure(index){
    while(slots.length<=index)slots.push(blank());
    return slots[index];
  }
  function cut(axis){
    const previous=originalPhoto();
    const box=boxes[active];
    if(Math.min(box.w,box.h)<36){toast('此格太小，请先拉大分隔线');return;}
    ensure(active);
    box.replace(split(axis));slots.splice(active+1,0,blank());
    render(previous);commit();
  }
  for(const button of dialog.querySelectorAll('[data-cut]'))button.onclick=()=>cut(button.dataset.cut);
  $('mangaAddCell').onclick=()=>{
    const previous=originalPhoto();
    if(slots.length<boxes.length){active=slots.length;ensure(active);}
    else{trees.push({});active=slots.length;slots.push(blank());}
    render(previous);select(active,true);commit();
  };
  function remove(i){
    boxes[i].replace(null);slots.splice(i,1);
    if(!trees.length)trees.push({});
    active=Math.max(0,Math.min(i,slots.length-1));
    render();commit();
  }
  $('mangaDeleteCell').onclick=()=>remove(active);
  function swapSlots(i,j){
    ensure(Math.max(i,j));
    [slots[i],slots[j]]=[slots[j],slots[i]];active=j;
    render();commit();
  }
  function toggleSwap(value){
    swap=value;
    $('mangaSwap').setAttribute('aria-pressed',String(swap));page.classList.toggle('swapping',swap);
  }
  $('mangaSwap').onclick=()=>toggleSwap(!swap);
  function adjust(values,key){
    Object.assign(ensure(active),values);
    paint(canvas,1);select(active);commit(key);
  }
  $('mangaZoom').oninput=e=>adjust({zoom:+e.target.value},'zoom'+active);
  $('mangaFit').oninput=e=>adjust({fit:e.target.value});
  $('mangaFlip').onclick=()=>adjust({flip:!slots[active]?.flip});
  $('mangaReset').onclick=()=>adjust(home);
  $('mangaSaver').onchange=()=>{select(active);commit();};

  function renderList(){
    $('mangaCount').textContent=slots.filter(s=>s.id).length+' 图 / '+boxes.length+' 格';
    list.replaceChildren(...slots.map((slot,i)=>{
      const row=document.createElement('div');
      row.dataset.slot=i;row.draggable=true;
      row.innerHTML='<button data-focus="'+i+'" title="拖动调整分镜顺序"><img alt="" draggable="false"><span></span></button>'+
        '<button data-up="'+i+'" title="上移">↑</button><button data-down="'+i+'" title="下移">↓</button>'+
        '<button data-remove="'+i+'" title="移除本格">×</button>';
      row.title=slot.title;
      const title=row.querySelector('span');
      if(slot.id&&!slot.sceneId)title.setAttribute('translate','no');
      title.textContent=(i+1)+' · '+slot.title;
      if(slot.sceneId&&workflowActive&&projectId===workflow.id&&hasMangaCast()){
        const scene=workflow.scenes.find(s=>s.id===slot.sceneId);
        if(scene){
          const badge=document.createElement('small');badge.className='cast-health';
          showCastHealth(badge,castDrift(scene));row.append(badge);
        }
      }
      row.children[1].disabled=i===0;row.children[2].disabled=i===slots.length-1;
      row.classList.toggle('error',failures.has(slot.id));
      if(photos.has(slot.id))row.querySelector('img').src=photos.get(slot.id).src;
      row.ondragstart=e=>{
        if(reorder)return e.preventDefault();
        e.dataTransfer.setData('application/x-manga-slot',i);
      };
      return row;
    }));
  }
  function moveSlot(from,to){
    slots.splice(to,0,slots.splice(from,1)[0]);
    active=to;
    render();select(active,true);commit();
  }
  let reorder;
  list.onpointerdown=event=>{
    const handle=event.target.closest('[data-focus]');
    if(!handle||event.button!==0||!event.isPrimary)return;
    reorder={id:event.pointerId,from:+handle.dataset.focus};
    if(event.isTrusted)handle.setPointerCapture(event.pointerId);
  };
  list.onpointermove=event=>{
    if(reorder?.id!==event.pointerId)return;
    const row=document.elementFromPoint(event.clientX,event.clientY)?.closest('#mangaSlotList [data-slot]');
    if(row===reorder.target)return;
    reorder.target?.classList.remove('manga-drop');
    reorder.target=row;
    if(row&&+row.dataset.slot!==reorder.from){
      row.classList.add('manga-drop');
      row.scrollIntoView({block:'nearest'});
    }
  };
  list.onpointerup=list.onpointercancel=list.onlostpointercapture=event=>{
    if(reorder?.id!==event.pointerId)return;
    const {from,target}=reorder;
    reorder=null;
    target?.classList.remove('manga-drop');
    if(event.type==='pointerup'&&target&&+target.dataset.slot!==from)moveSlot(from,+target.dataset.slot);
  };
  list.onclick=event=>{
    const row=event.target.closest('[data-slot]');
    if(!row)return;
    const i=+row.dataset.slot,action=event.target.dataset;
    if('remove' in action)return remove(i);
    if('up' in action||'down' in action)swapSlots(i,i+('up' in action?-1:1));
    else select(i);
    select(active,true);
  };
  list.ondragover=event=>event.preventDefault();
  list.ondrop=event=>{
    const row=event.target.closest('[data-slot]'),from=event.dataTransfer.getData('application/x-manga-slot');
    if(row&&from!=='')swapSlots(+from,+row.dataset.slot);
  };

  // Only IDs and transforms enter the project history. Decoded originals are session-local.
  async function readPhotos(){
    const token=session;
    const ids=[...new Set(slots.map(slot=>slot.id).filter(id=>id&&!photos.has(id)))];
    for(let i=0;i<ids.length;i+=3){
      await Promise.all(ids.slice(i,i+3).map(async id=>{
        try{
          const row=await api.image(id);
          if(row.missing)throw Error('原图缺失');
          const photo=new Image();
          photo.src=row.image;await photo.decode();
          if(token===session){photos.set(id,photo);failures.delete(id);}
        }catch(error){
          if(token===session)failures.set(id,error.message);
        }
      }));
      if(token!==session||!dialog.open)return;
      updateStatus();
    }
    render();
  }
  async function put(items,index){
    const previous=originalPhoto();
    items.forEach((item,i)=>{
      const slot=ensure(index+i);
      slots[index+i]={...fromItem(item),sceneId:item.sceneId||slot.sceneId};
    });
    active=index;render(index>0&&previous);select(active,true);commit();await readPhotos();
  }
  $('mangaAppend').onclick=()=>put([library[source.selectedIndex]],slots.length);
  function syncScenes(items,importAll){
    for(const item of items){
      const linked=slots.find(s=>s.sceneId===item.sceneId);
      if(linked){
        if(linked.sourceId!==item.id)Object.assign(linked,{id:item.id,title:item.title,sourceId:item.id});
      }else if(importAll){
        const index=slots.findIndex(s=>!s.id&&!s.sceneId);
        slots[index<0?slots.length:index]={...fromItem(item),sourceId:item.id};
      }
    }
  }
  $('mangaImport').onclick=async()=>{
    syncScenes(workflowMangaItems(),true);
    render();commit();await readPhotos();
  };
  function renderLibrary(scenes){
    const rows=($('galleryTheaterDialog').open?theater.visible:galleryDisplayImages()).filter(r=>!r.missing);
    const known=new Set(scenes.map(s=>s.id));
    library=[...scenes,...rows.filter(r=>!known.has(r.id))];
    source.replaceChildren(...library.map((item,i)=>new Option((i+1)+' · '+item.title,item.id)));
    const taken=new Set(slots.map(s=>s.id));
    const next=library.findIndex(item=>!taken.has(item.id));
    if(next>=0)source.selectedIndex=next;
    $('mangaAppend').disabled=source.disabled=!library.length;
    const tray=$('mangaLibrary');
    function thumbnails(){
      const offset=Math.max(0,source.selectedIndex-2);
      tray.replaceChildren(...library.slice(offset,offset+16).map(item=>{
        const btn=document.createElement('button'),img=new Image();
        btn.type='button';btn.draggable=true;btn.title=item.title;
        if(!item.sceneId)btn.setAttribute('translate','no');
        const src=item.thumb||photos.get(item.id)?.src||galleryCards.get(item.id)?.image.thumb||lineageThumbCache.get(item.id);
        if(src){img.src=src;img.draggable=false;img.alt='';btn.append(img);}
        const label=document.createElement('span');label.textContent=item.title;btn.append(label);
        btn.ondragstart=e=>e.dataTransfer.setData(GALLERY_DRAG_MIME,item.id);
        btn.onclick=()=>put([item],active);
        return btn;
      }));
    }
    source.onchange=thumbnails;thumbnails();
  }

  function point(event){
    const rect=canvas.getBoundingClientRect();
    return {x:(event.clientX-rect.left)/rect.width*WIDTH,y:(event.clientY-rect.top)/rect.height*height};
  }
  const hit=({x,y})=>boxes.findLastIndex(({poly})=>poly.every(([a,b],j)=>{
    const [u,v]=poly[(j+1)%poly.length];
    return (u-a)*(y-b)-(v-b)*(x-a)>=-.01;
  }));
  page.ondragover=e=>{e.preventDefault();e.stopPropagation();};
  page.ondrop=e=>{
    e.preventDefault();e.stopPropagation();
    const i=hit(point(e));
    if(i<0)return;
    const from=e.dataTransfer.getData('application/x-manga-slot');
    if(from!=='')return swapSlots(+from,i);
    const raw=e.dataTransfer.getData(GALLERY_DRAG_MIME);
    if(!raw)return;
    const ids=raw.startsWith('[')?JSON.parse(raw):[raw];
    const items=ids.map(id=>library.find(item=>item.id===id)).filter(Boolean);
    if(items.length)return put(items,i);
  };
  page.onpointerdown=e=>{
    if(e.button!==0||e.target.closest('.manga-bubble,.manga-handle,[data-cell]'))return;
    const start=point(e),edge=edges[e.target.dataset.edge];
    balloons.deselect();
    if(edge)drag={start,edge,cut:edge.node.cut};
    else{
      const i=hit(start);
      if(i<0)return;
      select(i);
      list.children[i]?.scrollIntoView({block:'nearest'});
      const slot=slots[i];
      if(originalPhoto()||!swap&&!slot?.id)return;
      drag={start,i,slot,box:boxes[i],panX:slot?.panX,panY:slot?.panY};
    }
    drag.id=e.pointerId;
    if(e.isTrusted)page.setPointerCapture(e.pointerId);
  };
  page.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const {x,y}=point(e),{start,edge,slot,box}=drag,dx=x-start.x,dy=y-start.y;
    if(edge){
      edge.node.cut=clamp(drag.cut+edge.project(dx,dy)/edge.range,.13,edge.inset ? .66 : .87);
      layout();paint(canvas,1);renderGuides();select(active);
    }else if(swap){
      const i=hit({x,y});if(i>=0)select(i);
    }else{
      slot.panX=clamp(drag.panX+dx/box.w,-1.5,1.5);slot.panY=clamp(drag.panY+dy/box.h,-1.5,1.5);
      paint(canvas,1);
    }
  };
  page.onpointerup=page.onpointercancel=page.onlostpointercapture=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const {i,edge}=drag;drag=null;
    if(!edge&&swap&&e.type==='pointerup'){
      const target=hit(point(e));
      if(target>=0&&target!==i)swapSlots(i,target);
    }else commit();
  };
  page.onwheel=e=>{
    const i=hit(point(e));
    if(originalPhoto()||i<0||!slots[i]?.id||e.target.closest('.manga-bubble'))return;
    e.preventDefault();select(i);
    adjust({zoom:clamp(slots[i].zoom*(e.deltaY<0?1.12:1/1.12),.5,3)},'zoom'+i);
  };
  page.ondblclick=e=>{
    if(e.target.closest('.manga-bubble,.manga-handle'))return;
    const i=hit(point(e));if(i>=0){select(i);adjust(home);}
  };

  function cellContext(box){
    const diagonal=box.poly.some(([x,y],i)=>{
      const [u,v]=box.poly[(i+1)%box.poly.length];
      return Math.abs(u-x)>.01&&Math.abs(v-y)>.01;
    });
    return {ratio:box.w/box.h,diagonal,panelCount:boxes.length,original:!!originalPhoto()};
  }
  $('mangaAI').onclick=()=>{
    const token=session,slot=slots[active],box=boxes[active],id=slot?.id;
    if(!photos.has(id))return toast('请先在当前格放入一张可用的图片');
    return requestMangaBubbles($('mangaAI'),id,mangaBubbleHint(cellContext(box)),balloons,
      ()=>token===session&&dialog.open&&box===boxes[active]&&slot===slots[active]&&id===slot.id,
      bubbles=>{
        balloons.layout(WIDTH,height,box.image||box);
        balloons.suggest(slot.flip?bubbles.map(b=>({...b,x:1-b.x,tail_x:1-b.tail_x})):bubbles);
        balloons.layout(WIDTH,height,box);
      });
  };
  async function returnToScene(resize){
    const box=boxes[active],slot=ensure(active);
    const index=active,key=projectId,record=JSON.parse(snapshot());
    await mangaProjectWrite;
    dialog.close();$('galleryTheaterDialog').close();
    if(key&&(!workflowActive||workflow.id!==key))await enterWorkflow({id:key},false);
    if(!resize){
      if(!workflowActive)return $('workflowToggle').onclick();
      if(slot.sceneId)await switchWorkflowScene(slot.sceneId,false);
      showMangaScenes();return;
    }
    const existing=workflowActive&&workflow.scenes[index];
    const vacant=existing&&!existing.image_id&&!record.slots.some(s=>s.sceneId===existing.id);
    const target=await editMangaFrame(slot.sceneId||(vacant?existing.id:null),index,box.w/box.h,record.saver,cellContext(box));
    record.slots[index].sceneId=target.sceneId;
    projectId=target.projectId;
    save(JSON.stringify(record));
  }
  $('mangaReturnScene').onclick=()=>returnToScene(false).catch(error=>toast(error.message,true));
  $('mangaCoordsBtn').onclick=()=>returnToScene(!slots[active]?.sceneId).then(openCharacterCoords).catch(error=>toast(error.message,true));
  $('mangaGenerate').onclick=()=>returnToScene(true).catch(error=>toast(error.message,true));
  const compose=()=>paint(document.createElement('canvas'),+$('mangaScale').value);
  $('mangaExport').onclick=()=>{
    compose().toBlob(blob=>{
      if(!blob){status.textContent='PNG 编码失败，请减少分镜数量后重试';return;}
      const link=document.createElement('a');
      link.download=DeskI18n.translate('漫画拼页')+'.png';link.href=URL.createObjectURL(blob);
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    },'image/png');
  };
  $('mangaSave').onclick=async()=>{
    if($('mangaSave').disabled)return;
    dialog.inert=true;
    status.textContent='正在存入图库…';
    let saved;
    try{
      const parent=originalPhoto()?[slots[0].id]:[];
      saved=await api.save_composed_image(compose().toDataURL('image/png'),DeskI18n.translate('漫画拼页'),folder.value,...parent);
    }catch(error){
      status.classList.add('error');
      status.textContent='未能入库：'+error.message;
      return;
    }finally{dialog.inert=false;}
    dialog.close();$('galleryTheaterDialog').close();
    if(batchSelecting)cancelGallerySelection();
    galleryCharacter=galleryLineage=null;favoriteOnly=false;
    $('imageSearch').value='';$('favoriteFilter').textContent='☆';
    try{
      await revealImage(saved.id);
      toast('漫画拼页已存入图库 · '+(saved.folder||'未分类'));
    }catch(error){toast('漫画已入库，刷新失败：'+error.message,true);}
  };
  $('mangaClose').onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(dialog.inert)event.preventDefault();};
  dialog.onkeydown=event=>{
    if(!(event.ctrlKey||event.metaKey))return;
    const key=event.key.toLowerCase();
    if(!['s','z','y'].includes(key))return;
    event.preventDefault();event.stopPropagation();
    if(key==='s')commit();else travel(event.shiftKey||key==='y'?1:-1);
  };
  dialog.onclose=()=>{
    if(dialog.open)return;
    session=null;canvas.width=canvas.height=0;
    photos.clear();failures.clear();balloons.load([]);
    $('mangaLibrary').replaceChildren();source.replaceChildren();folder.replaceChildren();list.replaceChildren();
  };
  return async function openMangaStudio(items,pid,stage){
    const token=session=Symbol();
    const direct=items===undefined;
    projectId=pid||(direct&&workflowActive?workflow.id:'');
    // A transferred illustration must not replace the general multi-page project.
    stageKey=stage?'stage:'+stage.imageId:'';
    const scenes=projectId?workflowMangaItems():[];
    await mangaProjectWrite;
    let saved;
    if(direct&&stageKey){
      saved=await readProject(stageKey);
      if(!saved)stageKey='';
    }
    if(projectId||direct&&!saved)saved=await readProject(projectId);
    if(token!==session)return;
    history=[];cursor=-1;mergeKey=null;drag=null;toggleSwap(false);
    photos.clear();failures.clear();
    if(saved)restore(saved);
    else{
      slots=projectId||direct?[]:items.map(fromItem);
      const count=projectId?scenes.length:slots.length;
      template=count===1?'original':count===3?'impact':count>4?'grid2x3':'grid2x2';
      trees=[templates[template][2]()];active=0;balloons.load([]);
      for(const key of settings){
        const el=$('manga'+key);
        if(el.tagName==='SELECT')el.selectedIndex=0;else el.value=el.defaultValue;
      }
      $('mangaSaver').checked=true;
      if(template==='original'){
        $('mangaInk').value=stage?.bubbles?stage.ink:'none';
        $('mangaPaper').value=stage?.bubbles?stage.paper:'transparent';
        if(stage?.bubbles)balloons.load(stage.bubbles);
      }
    }
    syncScenes(scenes,!saved||!direct);
    $('mangaImport').disabled=!scenes.length;
    renderLibrary(scenes);
    folder.replaceChildren(new Option('未分类',''),...folders.filter(f=>f.name).map(f=>new Option(f.name,f.name)));
    dialog.showModal();
    render();commit();
    $('mangaViewport').scrollTop=0;
    await readPhotos();
    if(token===session&&dialog.open)source.onchange();
  };
})();
