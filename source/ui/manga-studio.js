'use strict';

// taskNotify owns the clock, unread counts, sound and dismissal. Attach a
// separate stop control to the row synchronously prepended by start().
function startMangaJobNotice(job,jump){
  const list=$('taskNotifyList'),previous=list.firstElementChild;
  const label=(icon,title)=>icon+' 「'+job.bookName+'」第 '+(job.pageIndex+1)+' 页 · '+
    title.replace(/^[📖✅❌⏹✨📦🔍🛡]\uFE0F?\s*/u,'');
  const notice=window.taskNotify.start(label('📖',job.kind),'后台运行中 · 点击查看原页',jump);
  const row=list.firstElementChild;
  let stop;
  if(row!==previous){
    row.dataset.mangaJob=String(job.jobId);
    stop=document.createElement('button');
    stop.type='button';
    stop.className='manga-job-stop';
    stop.textContent='⏹ 停止';
    stop.title='停止此任务，保留已完成的画格';
    stop.onclick=()=>{
      if(!job.running)return;
      stop.disabled=true;
      stop.textContent='停止中';
      return job.cancel();
    };
    row.append(stop);
  }
  return {
    update:(title,detail)=>notice.update(label('📖',title),detail),
    done(title,detail){
      stop?.remove();
      notice.done(label('✅',title),'点击直达查看'+(detail?' · '+detail:''));
    },
    fail(title,detail){
      stop?.remove();
      notice.fail(label(/停止|终止/.test(title)?'⏹':'❌',title),detail);
    },
    dismiss:notice.dismiss
  };
}

// Store controls, not pixels. The same page-space paths are replayed on the
// preview, page thumbnails and full-resolution PNG without a random re-roll.
function drawMangaFx(ctx,{x,y,w,h},layers){
  if(!layers?.length)return;
  ctx.save();
  ctx.translate(x,y);
  const clip=new Path2D();
  clip.rect(0,0,w,h);
  ctx.clip(clip);
  const short=Math.min(w,h),diagonal=Math.hypot(w,h),tau=Math.PI*2;
  for(const fx of layers){
    ctx.save();
    ctx.globalAlpha=fx.alpha/100;
    ctx.fillStyle=ctx.strokeStyle=fx.color;
    const cx=w*fx.x,cy=h*fx.y,len=fx.length/100;
    let seed=7919;
    const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
    const shape=new Path2D();
    const width=short*fx.width/1000;
    const count=fx.density;
    // A tapered brush starts at its thin end. Vary length, not the focal point.
    function wedge(px,py,dx,dy,size){
      const scale=size/Math.hypot(dx,dy),a=dy*scale,b=dx*scale;
      shape.moveTo(px,py);
      shape.lineTo(px+dx+a,py+dy-b);
      shape.lineTo(px+dx-a,py+dy+b);
      shape.closePath();
    }
    if(fx.kind==='focus'||fx.kind==='flash'){
      const flash=fx.kind==='flash';
      const radius=fx.radius*short/100;
      const reach=Math.hypot(Math.max(cx,w-cx),Math.max(cy,h-cy));
      for(let i=0;i<count;i++){
        const angle=(i+rand()*.85)*tau/count,ux=Math.cos(angle),uy=Math.sin(angle);
        const r=radius+short*rand()*(flash ? .16 : .26);
        const size=flash?reach*tau/count*(.5+rand()*.85):width*(.3+rand());
        wedge(cx+ux*r,cy+uy*r,ux*reach,uy*reach,size);
      }
      ctx.fill(shape);
      if(flash){
        ctx.strokeStyle='#fff';ctx.lineJoin='miter';
        for(let i=0;i<9;i++){
          const lightning=new Path2D(),a=(i+rand())*tau/9;
          lightning.moveTo(cx+Math.cos(a)*radius,cy+Math.sin(a)*radius);
          for(let j=1;j<=6;j++){
            const d=radius+reach*j/6,b=a+(rand()-.5)*.18;
            lightning.lineTo(cx+Math.cos(b)*d,cy+Math.sin(b)*d);
          }
          ctx.lineWidth=width*(.8+rand()*1.8);ctx.stroke(lightning);
        }
      }
    }else if(fx.kind==='speed'){
      ctx.translate(w/2,h/2);ctx.rotate(fx.angle*Math.PI/180);
      for(let i=0;i<count;i++){
        const run=diagonal*len*(.3+.7*rand());
        wedge((rand()-.5)*diagonal-run*.7,(rand()-.5)*diagonal,run,0,width*(.15+.85*rand()));
      }
      ctx.fill(shape);
    }else if(fx.kind==='tone'){
      // Bound the dot count even on long strips. Alternating rows avoid a
      // horizontal band where a slanted border crosses the pattern.
      const pitch=Math.max(short/(10+count*.32),Math.sqrt(w*h/36000));
      for(let j=0;j*pitch<=h+pitch;j++){
        for(let u=-(j%2)*pitch/2;u<w+pitch;u+=pitch){
          const v=j*pitch,a=u/w,b=v/h;
          const t=fx.tone==='bottom'?b:fx.tone==='slant'?(a+b)/2:Math.hypot(a-.5,b-.5)*1.42;
          const r=pitch*.49*Math.max(0,Math.min(1,(t-.22)/.78));
          if(r>0){shape.moveTo(u+r,v);shape.arc(u,v,r,0,tau);}
        }
      }
      ctx.fill(shape);
    }else if(fx.kind==='sparkle'){
      for(let i=0;i<Math.ceil(count/3);i++){
        const u=rand()*w,v=rand()*h,r=short*(.014+.07*rand());
        const light=ctx.createRadialGradient(u,v,0,u,v,r);
        light.addColorStop(0,'#fffde9ed');light.addColorStop(.6,'#fff7d838');light.addColorStop(1,'#fff8df00');
        ctx.fillStyle=light;ctx.fillRect(u-r,v-r,r*2,r*2);
        if(i%3===0)continue;
        shape.moveTo(u,v-r);
        for(const side of [1,-1]){
          shape.quadraticCurveTo(u,v,u+side*r*.63,v);
          shape.quadraticCurveTo(u,v,u,v+side*r);
        }
        shape.closePath();
      }
      ctx.fillStyle=fx.color;ctx.fill(shape);
    }else if(fx.kind==='vignette'){
      ctx.translate(cx,cy);ctx.scale(w,h);
      const shade=ctx.createRadialGradient(0,0,fx.radius/100,0,0,.74);
      shade.addColorStop(0,fx.color+'00');shade.addColorStop(.55,fx.color+'55');shade.addColorStop(1,fx.color);
      ctx.fillStyle=shade;ctx.fillRect(-fx.x,-fx.y,1,1);
    }
    ctx.restore();
  }
  ctx.restore();
}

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

// Both gestures use absolute coordinates from pointerdown, never incremental deltas.
function queueMangaMove(drag,event,paint){
  drag.pending=event;
  drag.frame??=requestAnimationFrame(()=>{
    drag.frame=null;
    paint(drag.pending,drag);
  });
}
function flushMangaMove(drag,paint){
  if(drag.frame==null)return;
  cancelAnimationFrame(drag.frame);
  drag.frame=null;
  paint(drag.pending,drag);
}
function createMangaBubbles(page,change,onSelect,panelNumber){
  const get=id=>$('manga'+id);
  const tools=get('BubbleTools'),layer=document.createElement('div');
  tools.classList.add('manga-bubble-tools');
  layer.className='manga-balloon-layer';
  page.append(layer);
  const types={
    plain:['Plain','纯文字',256,108,'无框无底，可选文字描边'],
    'oval-jp':['Ellipse','椭圆对白',164,256,'日漫竖排对白'],
    round:['Round','圆角对白',252,156,'日常交谈'],
    shout:['Burst','尖刺呐喊',256,212,'热血大喊'],
    thought:['Thought','云朵独白',232,182,'内心想法'],
    whisper:['Whisper','虚线耳语',224,146,'小声说话'],
    narration:['Rect','方形旁白',266,116,'交代时间地点'],
    electric:['Electric','电波通话',240,202,'电话或广播'],
    flash:['Flash','冲击集中线',280,238,'震惊高光'],
    handnote:['Handnote','手写吐槽',208,104,'轻松调侃'],
    sfx:['Sfx','拟声词',264,124,'表现动作声响']
  };
  const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
  const turn=2*Math.PI,rad=angle=>angle*Math.PI/180;
  const rotate=(x,y,a)=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)];
  const measure=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  let W=0,H=0,box,items=[],selected,drag;
  const free=kind=>kind==='sfx'||kind==='handnote'||kind==='plain';
  const defaultOutline=kind=>kind==='sfx'||kind==='handnote'?'#ffffff':'none';
  const localTip=(b,width=W,height=H)=>rotate((b.tx-b.x)*width,(b.ty-b.y)*height,-rad(b.angle));
  const nodeOf=b=>layer.children[items.indexOf(b)];

  // One continuous outline, including the two Bézier sides of the tail.
  // Parameterising the outline from the tip direction also works for rotated balloons.
  function outline(b,width,height){
    const {kind,w,h}=b,rx=w/2,ry=h/2;
    if(kind==='plain')return {body:'',detail:''};
    const [tx,ty]=localTip(b,width,height),theta=Math.atan2(ty/ry,tx/rx);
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
      if(kind==='narration'){
        const d=b.size/4;
        detail=`M${d-rx},${d-ry}H${rx-d}V${ry-d}H${d-rx}Z`;
      }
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
  function render(b,moving){
    const node=nodeOf(b),art=node.querySelector('svg'),glass=node.querySelector('.bubble-glass');
    const {w,h,kind}=b,{body,detail}=outline(b);
    node.dataset.kind=kind;
    node.setAttribute('aria-label',b.text||'空白气泡');
    node.setAttribute('aria-description',b.subtext);
    node.style.setProperty('--bubble-top',(0.5-b.y*H/h)*100+'%');
    node.style.setProperty('--bubble-right',(0.5+(b.x-1)*W/w)*100+'%');
    Object.assign(node.style,{left:(b.x-w/2/W)*100+'%',top:(b.y-h/2/H)*100+'%',
      width:w/W*100+'%',height:h/H*100+'%',transform:`rotate(${b.angle}deg)`});
    art.setAttribute('viewBox',`${-w/2} ${-h/2} ${w} ${h}`);
    // Translation, rotation and tail edits change only the outline, not glyph layout.
    const keepText=moving===true;
    const shape=keepText?document.createDocumentFragment():art;
    if(keepText){
      while(art.firstElementChild&&art.firstElementChild.localName!=='g')art.firstElementChild.remove();
    }else art.replaceChildren();
    const dash=kind==='whisper'?b.size*7/32:'none';
    if(body)shape.append(svg('path',{d:body,fill:b.fill,'fill-opacity':b.opacity/100,stroke:b.ink,
      'stroke-width':b.border,'stroke-dasharray':dash,'stroke-linejoin':'round'}));
    if(detail)shape.append(svg('path',{d:detail,fill:'none',stroke:b.ink,'stroke-width':b.border/2}));
    glass.hidden=b.paper!=='glass'||!body;
    if(!glass.hidden){
      const id='mangaGlass'+items.indexOf(b);
      const clip=svg('clipPath',{id,clipPathUnits:'objectBoundingBox'});
      clip.append(svg('path',{d:body,transform:`scale(${1/w} ${1/h}) translate(${w/2} ${h/2})`}));
      shape.append(clip);glass.style.clipPath=`url(#${id})`;
    }
    if(keepText)art.prepend(shape);
    else for(const {runs,scale,font,stroke,x,y} of typeset(b)){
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
    tip.hidden=kind==='plain'||b.tail==='none';
    tip.style.left=(.5+tx/w)*100+'%';tip.style.top=(.5+ty/h)*100+'%';
  }

  function draw(ctx,layers=items,width=W,height=H){
    for(const b of layers){
      const {body,detail}=outline(b,width,height);
      ctx.save();
      ctx.translate(b.x*width,b.y*height);ctx.rotate(rad(b.angle));ctx.lineJoin='round';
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
          if(b.kind==='whisper')ctx.setLineDash([b.size*7/32]);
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
    <h3>气泡工坊 <select id="mangaBubbleLayer" aria-label="选择气泡图层"></select></h3>
    <div class="bubble-palette">${Object.entries(types).map(([kind,[name,label,,,hint]])=>
      `<button id="mangaAdd${name}" type="button" class="quiet" data-bubble-kind="${kind}" title="${label}（${hint}）">${label}</button>`).join('')}</div>
    <details id="mangaSfx">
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
      <select id="mangaBubbleKind" aria-label="变换气泡形态">${Object.entries(types).map(([kind,[,label,,,hint]])=>
        `<option value="${kind}">${label}（${hint}）</option>`).join('')}</select>
      <textarea id="mangaBubbleText" rows="2" maxlength="360" aria-label="气泡文字" placeholder="选中气泡后输入台词，回车换行"></textarea>
      <div class="bubble-note">
        <input id="mangaBubbleSubtext" maxlength="120" aria-label="中文旁注 / 副标题" placeholder="中文旁注 / 副标题">
        <button id="mangaClearSubtext" type="button" class="quiet">× 清空</button>
      </div>
      <div class="bubble-row">
        <select id="mangaDirection" aria-label="文字方向"><option value="vertical">日漫竖排（从右往左读）</option><option value="horizontal">横排</option></select>
        <label><input id="mangaBold" type="checkbox">粗体</label>
        <input id="mangaTextColor" type="color" title="文字颜色" aria-label="文字颜色">
      </div>
      <label>字号<input id="mangaFont" type="range" min="12" max="64"><output for="mangaFont"></output></label>
      <div class="bubble-row">
        <label>描边<select id="mangaOutline"><option value="none">无</option><option value="#ffffff">白</option><option value="#000000">黑</option></select></label>
        <button id="mangaTailToggle" type="button" class="quiet"></button>
        <select id="mangaTail" aria-label="尾巴方向"><option value="bl">左下</option><option value="br">右下</option><option value="tl">左上</option><option value="tr">右上</option><option value="free">自由</option><option value="none">无</option></select>
      </div>
      <div class="bubble-row">
        <label>底色<select id="mangaBubblePaper"><option value="white">纯白</option><option value="black">反转黑底白字</option><option value="glass">半透毛玻璃</option><option value="custom">自定义</option></select></label>
        <input id="mangaFill" type="color" aria-label="自定义底色" title="自定义底色">
      </div>
      <label>不透明度<input id="mangaOpacity" type="range" min="0" max="100"><output for="mangaOpacity"></output></label>
      <label>框线<input id="mangaStroke" type="range" min="0" max="10"><output for="mangaStroke"></output></label>
      <label>旋转<input id="mangaRotation" type="range" min="-180" max="180"><output for="mangaRotation"></output></label>
      <div class="bubble-row">
        <button id="mangaRaise" class="quiet" type="button">上移</button>
        <button id="mangaLower" class="quiet" type="button">下移</button>
        <button id="mangaDuplicate" class="quiet" type="button">复制</button>
        <button id="mangaRemoveBubble" class="quiet" type="button">删除</button>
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
    get('ClearSubtext').disabled=!selected.subtext;
    controls.classList.toggle('plain-text',selected.kind==='plain');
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
    onSelect(b);
  }
  function listLayers(){
    picker.disabled=!items.length;
    picker.replaceChildren(new Option('图层 · '+items.length,''),...items.map((b,i)=>
      new Option((i+1)+' · '+types[b.kind][1],i)));
    if(cleanup.matches(':popover-open'))renderCleanup();
  }
  picker.onchange=()=>{
    select(items[picker.selectedIndex-1]);
    if(selected)nodeOf(selected).scrollIntoView({block:'nearest'});
  };
  function setTail(b,tail){
    b.tail=tail;
    if(tail==='none'||tail==='free')return;
    const [x,y]=rotate((tail[1]==='l'?-1:1)*b.w*.62,(tail[0]==='t'?-1:1)*b.h*.82,rad(b.angle));
    b.tx=clamp(b.x+x/W,.01,.99);b.ty=clamp(b.y+y/H,.01,.99);
  }
  function editText(b,key,value,clear=false){
    b[key]=value;render(b);sync();
    change(clear?undefined:'bubble:'+items.indexOf(b)+':'+key);
  }
  get('ClearSubtext').onclick=()=>editText(selected,'subtext','',true);
  controls.oninput=event=>{
    const el=event.target,key=fields[el.id.slice(5)],b=selected;
    if(key==='text'||key==='subtext')return editText(b,key,el.value);
    if(key==='direction')b.vertical=el.value==='vertical';
    else if(key==='tail')setTail(b,el.value);
    else if(key==='kind'){
      b.kind=el.value;
      b.outline=defaultOutline(b.kind);
      if(b.kind==='plain')b.subtext='';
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
    change(el.type==='range'?'bubble:'+items.indexOf(b)+':'+key:undefined);
  };
  get('TailToggle').onclick=()=>{
    selected.tail=selected.tail==='none'?'free':'none';
    render(selected);sync();change();
  };
  function mount(b){
    const node=document.createElement('div');
    node.className='manga-bubble';node.title='拖动定位 · 双击改词';
    node.innerHTML='<div class="bubble-glass" hidden></div><svg aria-hidden="true" translate="no"></svg>'+
      '<button type="button" data-bubble-delete aria-label="删除此文字层" title="删除此文字层 · Ctrl+Z 撤销">×</button>'+
      Object.entries({nw:'左上缩放',ne:'右上缩放',se:'右下缩放',sw:'左下缩放',rotate:'旋转',tail:'拖动尾巴尖'}).map(
        ([key,label])=>`<i class="manga-handle" data-handle="${key}" title="${label}"></i>`).join('');
    layer.append(node);
  }
  function append(batch){
    for(const b of batch){b.panel=box.panel;items.push(b);mount(b);render(b);}
    listLayers();select(items.at(-1));change();
    nodeOf(selected).scrollIntoView({block:'nearest'});input.select();
  }

  // Score a small thumbnail, never the full-resolution pixels. Prefer transparent
  // and low-contrast areas, while keeping earlier balloons clear.
  function freeSpot(w,h){
    const source=$('mangaCanvas'),{width:iw,height:ih}=source;
    const n=32;
    measure.canvas.width=measure.canvas.height=n;
    measure.drawImage(source,box.x/W*iw,box.y/H*ih,box.w/W*iw,box.h/H*ih,0,0,n,n);
    const pixels=measure.getImageData(0,0,n,n).data;
    const safe=$('mangaSafeSpace').value;
    return bestSpot(w,h,{box,W,H,items,safe},pixels,n);
  }
  // Detached AI jobs use only their own page geometry and actor positions.
  function bestSpot(w,h,{box,W,H,items,safe,flow,centers=[]},pixels,n){
    const left=Math.min(box.w/2,w/2+(pixels?Math.max(12,8*W/page.clientWidth):12));
    const bottom=Math.min(box.h/2,h/2+(pixels?Math.max(12,8*H/page.clientHeight):12));
    const top=pixels?Math.min(box.h/2,Math.max(bottom,h/2+30*H/page.clientHeight-box.y)):bottom;
    let best=Infinity,spot;
    for(const v of [0,1,.5,.25,.75])for(const u of [0,1,.5,.25,.75]){
      const x=left+u*(box.w-2*left),y=top+v*(box.h-top-bottom);
      const cx=box.x+x,cy=box.y+y;
      let score=({auto:0,upper_right:1-u+v,upper_left:u+v,top:v,bottom:1-v,sides:Math.min(u,1-u)})[safe];
      if(flow){
        const {rtl,rank,count,zone}=flow;
        const right=rank%2===0?rtl:!rtl;
        const tier=count===1?0:rank/(count-1);
        score+=2*(right?1-u:u)+3*Math.abs(v-tier);
        if(zone&&zone!=='auto')score+=1.35*((zone.endsWith('right')?1-u:u)+(zone.startsWith('top')?v:1-v));
      }
      if(box.poly)box.poly.forEach(([a,b],i)=>{
        const [c,d]=box.poly[(i+1)%box.poly.length],dx=c-a,dy=d-b;
        if(dx*(cy-b)-dy*(cx-a)<(Math.abs(dx)*h+Math.abs(dy)*w)/2)score+=12;
      });
      for(const center of centers){
        if(Math.abs(center.x*box.w-x)<w/2+.12*box.w&&Math.abs(center.y*box.h-y)<h/2+.17*box.h)score+=9;
      }
      for(const other of items){
        const dx=(other.w+w)/2+10-Math.abs(other.x*W-cx);
        const dy=(other.h+h)/2+10-Math.abs(other.y*H-cy);
        if(dx>0&&dy>0)score+=2+20*dx*dy/(w*h);
      }
      if(pixels)for(let r=0;r<6;r++)for(let c=0;c<6;c++){
        const px=clamp(Math.floor((x+(c-2.5)*w/6)/box.w*n),0,n-1);
        const py=clamp(Math.floor((y+(r-2.5)*h/6)/box.h*n),0,n-1);
        const i=4*(py*n+px),j=px===n-1?i-4:i+4;
        score+=(pixels[i+3]/4+Math.abs(pixels[i]-pixels[j])+Math.abs(pixels[i+1]-pixels[j+1]))/(36*255);
      }
      if(score<best){best=score;spot={x:cx/W,y:cy/H};}
    }
    return spot;
  }
  const hasTail=kind=>!free(kind)&&kind!=='narration'&&kind!=='flash';
  function balloon(kind){
    return {kind,text:'',subtext:'',vertical:kind==='oval-jp',
      size:kind==='sfx'?54:32,bold:kind!=='whisper',color:'#111111',
      paper:'white',fill:'#ffffff',opacity:100,border:kind==='whisper'?2:4,ink:'#111111',
      outline:defaultOutline(kind),angle:kind==='sfx'?-12:0};
  }
  function add(kind,words){
    const [,,width,height]=types[kind],scale=Math.min(1,box.w*.7/width,box.h*.7/height);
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
  function suggest(array,box,W,H){
    return array.map(({type,text,subtext,x,y,w,h,tail_x,tail_y,vertical})=>({
      ...balloon(type),panel:box.panel,text,subtext,vertical,w:w*box.w,h:h*box.h,
      x:(box.x+x*box.w)/W,y:(box.y+y*box.h)/H,
      tail:hasTail(type)?'free':'none',tx:(box.x+tail_x*box.w)/W,ty:(box.y+tail_y*box.h)/H
    }));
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
      tag.textContent=kind==='plain'?'T':kind==='sfx'?'!!':'✎';icon.append(tag);
    }else{
      const {body,detail}=outline({w:kind==='oval-jp'?104:196,h:140,size:32,kind,tail:'none',angle:0,tx:0,ty:0,x:0,y:0});
      icon.append(svg('path',{d:body+detail,stroke:'currentColor','stroke-width':kind==='flash'?5:10,
        'stroke-linejoin':'round','stroke-dasharray':kind==='whisper'?'22 20':'none',fill:'none'}));
    }
    button.prepend(icon);
  }
  $('mangaStudioDialog').addEventListener('click',event=>{
    const button=event.target.closest('[data-bubble-kind],[data-sfx]');
    if(!button)return;
    const kind=button.dataset.bubbleKind;
    if(kind){
      add(kind,kind==='sfx'?soundText(mangaSoundWords[0]):null);
      get('Sfx').open=kind==='sfx';
      get('Tools').scrollTop=0;
      return;
    }
    const word=button.dataset.sfx,preset=mangaSoundWords.find(([jp])=>jp===word);
    const words=preset?soundText(preset):{text:word,subtext:''};
    if(selected?.kind!=='sfx')return add('sfx',words);
    Object.assign(selected,words);render(selected);sync();change();
  });
  get('Duplicate').onclick=()=>{
    const b={...selected};
    b.x=clamp(b.x+32/W,.02,.98);b.y=clamp(b.y+32/H,.02,.98);
    append([b]);
  };
  const cleanButton=get('Cleanup'),cleanup=document.createElement('div'),checked=new Set();
  cleanup.id='mangaCleanupMenu';
  cleanup.className='bubble-cleanup';
  cleanup.popover='auto';
  cleanup.setAttribute('aria-label','清理文字层');
  cleanup.innerHTML=`
    <div class="bubble-clean-head"><strong>清理文字层</strong>
      <label title="不开启时也可按住 Alt 单击删除"><input type="checkbox" data-quick-delete>快速删气泡</label></div>
    <div class="bubble-clean-actions">
      <button type="button" data-clear-kind="dialogue" title="含纯文字，保留拟声词">清空全部气泡</button>
      <button type="button" data-clear-kind="sfx">清空全部拟声词</button>
      <button type="button" data-clear-kind="panel">清空当前格</button>
      <button type="button" data-clear-kind="all">清空全部文字层</button>
    </div>
    <div class="bubble-clean-list"></div>
    <div class="bubble-clean-batch">
      <button type="button" data-check-kind="dialogue">全选气泡</button>
      <button type="button" data-check-kind="sfx">全选拟声词</button>
      <button type="button" data-delete-checked></button>
    </div>
    <small>Alt + 单击可快删 · Ctrl + Z 撤销上次操作</small>`;
  $('mangaStudioDialog').append(cleanup);
  cleanButton.popoverTargetElement=cleanup;
  cleanButton.setAttribute('aria-controls',cleanup.id);
  const quick=cleanup.querySelector('[data-quick-delete]'),rows=cleanup.querySelector('.bubble-clean-list');
  const deleteChecked=cleanup.querySelector('[data-delete-checked]');
  const groups={dialogue:b=>b.kind!=='sfx',sfx:b=>b.kind==='sfx',panel:b=>b.panel===box.panel,all:()=>true};
  function updateChecks(){
    deleteChecked.textContent='删除选中 ('+checked.size+')';
    deleteChecked.disabled=!checked.size;
  }
  function renderCleanup(){
    rows.replaceChildren(...items.map(b=>{
      const row=document.createElement('div');
      row.innerHTML='<label><input type="checkbox"><b></b><span></span><small></small></label><button type="button">×</button>';
      const name=b.kind==='sfx'?'拟声词':b.kind==='plain'?'纯文字':'气泡';
      row.dataset.kind=b.kind;
      row.querySelector('b').textContent='['+name+']';
      row.title=[b.text,b.subtext].filter(Boolean).join(' · ')||'空白'+name;
      const caption=row.querySelector('span');
      if(b.text||b.subtext)caption.setAttribute('translate','no');
      caption.textContent=row.title;
      row.querySelector('small').textContent='第 '+panelNumber(b.panel)+' 格';
      const check=row.querySelector('input'),remove=row.querySelector('button');
      check.checked=checked.has(b);
      check.onchange=()=>{
        if(check.checked)checked.add(b);else checked.delete(b);
        updateChecks();
      };
      remove.setAttribute('aria-label','删除'+name+'：'+row.title);
      remove.onclick=()=>removeLayers([b]);
      return row;
    }));
    if(!items.length)rows.textContent='本页暂无文字层';
    for(const btn of cleanup.querySelectorAll('[data-clear-kind],[data-check-kind]'))
      btn.disabled=!items.some(groups[btn.dataset.clearKind||btn.dataset.checkKind]);
    updateChecks();
  }
  function quickMode(enabled){
    quick.checked=enabled;
    layer.classList.toggle('bubble-quick-delete',enabled);
    cleanButton.textContent=enabled?'🧹 快删中 ▾':'🧹 清理 ▾';
    cleanButton.classList.toggle('bubble-quick-delete',enabled);
  }
  quick.onchange=()=>{quickMode(quick.checked);cleanup.hidePopover();};
  cleanup.onbeforetoggle=event=>{
    const open=event.newState==='open';
    cleanButton.setAttribute('aria-expanded',String(open));
    checked.clear();
    if(open)renderCleanup();
    else rows.replaceChildren();
  };
  for(const btn of cleanup.querySelectorAll('[data-clear-kind]'))
    btn.onclick=()=>removeLayers(items.filter(groups[btn.dataset.clearKind]));
  for(const btn of cleanup.querySelectorAll('[data-check-kind]')){
    btn.onclick=()=>{
      const group=items.filter(groups[btn.dataset.checkKind]);
      const uncheck=group.every(b=>checked.has(b));
      for(const b of group)if(uncheck)checked.delete(b);else checked.add(b);
      renderCleanup();
    };
  }
  deleteChecked.onclick=()=>removeLayers([...checked]);
  // One history entry per gesture, even when several layers are removed.
  function removeLayers(batch){
    if(!batch.length)return false;
    const removed=new Set(batch);
    drag=null;
    page.querySelector('.bubble-inline')?.remove();
    for(let i=items.length-1;i>=0;i--){
      if(!removed.has(items[i]))continue;
      layer.children[i].remove();checked.delete(items[i]);
    }
    items=items.filter(b=>!removed.has(b));
    items.forEach(render);listLayers();
    if(removed.has(selected))select(null);else sync();
    change();
    return true;
  }
  function removeSelected(){return !!selected&&removeLayers([selected]);}
  get('RemoveBubble').onclick=removeSelected;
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
    if(event.button!==0)return;
    if(event.target.hasAttribute('data-bubble-delete')||quick.checked||event.altKey){
      event.stopPropagation();return;
    }
    const b=bubbleAt(event.target);
    select(b);
    const [x,y]=point(event);
    drag={id:event.pointerId,handle:event.target.dataset.handle,start:{...b},x,y};
    if(event.isTrusted)nodeOf(b).setPointerCapture(event.pointerId);
  };
  layer.onpointermove=event=>{
    if(drag&&event.pointerId===drag.id)queueMangaMove(drag,event,moveBubble);
  };
  function moveBubble(event,owner){
    if(drag!==owner)return;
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
    drag.moved=true;
    render(b,!handle||handle==='tail'||handle==='rotate');
    if(handle==='tail'||handle==='rotate')sync();
  }
  layer.onpointerup=layer.onpointercancel=layer.onlostpointercapture=event=>{
    if(drag&&drag.id===event.pointerId){
      flushMangaMove(drag,moveBubble);
      if(drag.moved)change();
      drag=null;
    }
  };
  layer.onclick=event=>{
    if(!event.target.hasAttribute('data-bubble-delete')&&!quick.checked&&!event.altKey)return;
    event.stopPropagation();
    removeLayers([bubbleAt(event.target)]);
  };
  layer.ondblclick=event=>{
    if(quick.checked||event.altKey||event.target.hasAttribute('data-bubble-delete'))return;
    const b=bubbleAt(event.target);
    select(b);
    // Keep both fields upright and inside the page, even for tiny or rotated text.
    const editor=document.createElement('div'),text=document.createElement('textarea');
    editor.className='bubble-inline';
    text.id='mangaInlineText';text.maxLength=input.maxLength;
    text.setAttribute('aria-label','原地改字，回车换行，按 Esc 完成');
    text.value=b.text;text.oninput=()=>editText(b,'text',text.value);
    editor.append(text);
    if(b.subtext){
      const row=document.createElement('div'),note=document.createElement('input'),clear=document.createElement('button');
      row.className='bubble-note';
      note.id='mangaInlineSubtext';note.maxLength=get('BubbleSubtext').maxLength;
      note.setAttribute('aria-label','原地编辑小注');note.value=b.subtext;
      note.oninput=()=>editText(b,'subtext',note.value);
      clear.type='button';clear.textContent='× 清小注';
      clear.onclick=()=>{
        editText(b,'subtext','',true);
        text.focus({preventScroll:true});row.remove();
      };
      row.append(note,clear);editor.append(row);
    }
    editor.onpointerdown=editor.ondblclick=editor.onwheel=e=>e.stopPropagation();
    editor.onkeydown=e=>{
      if(e.isComposing)return e.stopPropagation();
      if(e.key==='Escape'||(e.key==='Enter'&&e.ctrlKey)){
        e.preventDefault();e.stopPropagation();editor.remove();
      }
    };
    editor.onfocusout=e=>{if(!editor.contains(e.relatedTarget))editor.remove();};
    page.append(editor);
    const w=page.clientWidth,h=page.clientHeight;
    editor.style.left=clamp(b.x*w-editor.offsetWidth/2,0,w-editor.offsetWidth)+'px';
    editor.style.top=clamp(b.y*h-editor.offsetHeight/2,0,h-editor.offsetHeight)+'px';
    text.focus({preventScroll:true});text.select();
  };
  return {
    data:()=>items,
    language:()=>mangaBubbleLanguage,
    suggest,balloon,select,editText,removeSelected,
    placeDialogue(b,{box,W,H,rtl,items,centers,rank,count}){
      const c=Math.abs(Math.cos(rad(b.angle))),s=Math.abs(Math.sin(rad(b.angle)));
      const flow={rtl,rank,count,zone:b.zone};
      Object.assign(b,bestSpot(b.w*c+b.h*s,b.w*s+b.h*c,{box,W,H,items,centers,flow,safe:'auto'}));
      if(!hasTail(b.kind)||b.tail==='none'){b.tail='none';return;}
      const reading=[...centers].sort((a,b)=>rtl?b.x-a.x:a.x-b.x);
      const head=centers[b.speaker-1]||reading[rank%reading.length]||{x:.5,y:.55};
      b.tail='free';
      b.tx=(box.x+head.x*box.w)/W;
      b.ty=(box.y+head.y*box.h)/H;
    },
    selected:()=>selected,
    refresh(){items.forEach(render);sync();},
    load(array){
      if(cleanup.matches(':popover-open'))cleanup.hidePopover();
      if(quick.checked)quickMode(false);
      page.querySelector('.bubble-inline')?.remove();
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
function paintMangaOriginal(ctx,photo,box,paper,ink,line,fx){
  const {w,h}=box;
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle=paper;ctx.fillRect(0,0,w,h);
  ctx.drawImage(photo,0,0,w,h);
  drawMangaFx(ctx,box,fx);
  if(ink==='none'||!line)return;
  ctx.strokeStyle=ink==='double'?'#000000':ink;
  ctx.lineWidth=line;
  ctx.strokeRect(line/2,line/2,w-line,h-line);
  if(ink==='double'){
    ctx.lineWidth=line/2;
    ctx.strokeRect(line*2,line*2,w-line*4,h-line*4);
  }
}
// The old preview commands now drive the same canvas, history and per-image draft.
const stageManga=(()=>{
  const toggle=$('stageMangaToggleBtn');
  toggle.onclick=()=>{
    if(!selected||selected.missing)return toast('请先选择可用的图库图片',true);
    return switchMangaView(toggle,()=>openMangaStudio([selected]));
  };
  for(const [from,to] of Object.entries({Undo:'Undo',Redo:'Redo',More:'ToolsToggle',Cleanup:'Cleanup',AI:'AI',Transfer:'PanelMode',Save:'Save'}))
    $('stageManga'+from).onclick=()=>$('manga'+to).click();
  for(const [from,to] of [['Frame','Ink'],['Paper','Paper']]){
    $('stageManga'+from).oninput=({target})=>{
      const field=$('manga'+to);
      field.value=target.value==='black'?'#000000':target.value;
      field.dispatchEvent(new Event('input'));
    };
  }
  function bindCommand(){
    const items=quickCommandItems;
    const reason=()=>!selected?'请先选图':selected.missing?'原图缺失':switchingImage||draftCreation?'画稿切换中':'';
    quickCommandItems=()=>[...items(),{group:'改图与放大',name:'本图加气泡',aliases:'漫画 直改 拟声词 台词 manga sfx',
      key:'',reason,enabled:()=>!reason(),execute:()=>toggle.click()}];
  }
  const close=()=>toggle.setAttribute('aria-pressed','false');
  function changeImage(){
    close();
    $('stageMangaFrame').selectedIndex=$('stageMangaPaper').selectedIndex=0;
    if($('liveMangaBoard').dataset.sourceImage)hideLiveMangaBoard();
  }
  return {close,changeImage,bindCommand};
})();

function mangaAlignSide(value){
  return Math.max(64,Math.min(2048,Math.round(value/64)*64));
}
function mangaResolutionFor(ratio,{mode,preset,width,height}){
  if(mode==='custom')return {width:mangaAlignSide(width),height:mangaAlignSide(height)};
  if(mode==='preset'){
    const [width,height]=preset.split('x').map(Number);
    return {width,height};
  }
  // Search the legal 64px grid, not a rounded continuous solution. For each
  // short side the best long side lies either side of the ideal or at the cap.
  const budget=mode==='hd'?400:256,aspect=Math.max(ratio,1/ratio);
  let best,loss=Infinity;
  for(let a=1;a*a<=budget;a++){
    const max=Math.min(32,Math.floor(budget/a)),ideal=Math.min(max,a*aspect);
    for(const b of [Math.floor(ideal),Math.ceil(ideal)]){
      // Avoid giving up most pixels for a tiny improvement in aspect ratio.
      const score=Math.abs(Math.log(b/a/aspect))+.3*Math.log(budget/(a*b));
      if(score<loss){
        best=ratio>1?{width:64*b,height:64*a}:{width:64*a,height:64*b};
        loss=score;
      }
    }
  }
  return best;
}

// One shared director for all books. Only the server owns the default and the
// saved text; a comparison never replaces the user's unsaved edit.
const loadMangaDirector=(()=>{
  const open=$('mangaPromptOpen'),modal=$('mangaPromptDialog'),editor=$('mangaPromptText');
  const compare=$('mangaPromptCompare'),save=$('mangaPromptSave'),reset=$('mangaPromptReset');
  const state=$('mangaPromptState'),close=$('mangaPromptClose');
  let director,edit;
  function sync(data){
    director=data;
    open.toggleAttribute('data-customized',data.customized);
    open.title=data.customized?'漫画一致性系统指令 · 已自定义':'漫画一致性系统指令 · 默认';
  }
  function update(){
    const reviewing=editor.readOnly;
    state.textContent=reviewing?'默认指令 · 只读':editor.value!==director.text?'尚未保存':
      director.customized?'正在使用自定义指令':'正在使用默认指令';
    $('mangaPromptLength').textContent=Array.from(editor.value).length+' / 8000';
    compare.textContent=reviewing?'回到编辑':'查看默认';
    compare.hidden=!reviewing&&editor.value===director.default;
    save.disabled=reviewing;
  }
  function display(){
    editor.readOnly=false;editor.value=director.text;
    editor.setSelectionRange(0,0);editor.scrollTop=0;
    update();
  }
  open.onclick=async()=>{
    if(!director)await loadMangaDirector();
    if(!director)return;
    display();modal.showModal();editor.focus();
  };
  editor.oninput=update;
  compare.onclick=()=>{
    if(!editor.readOnly)edit=editor.value;
    editor.readOnly=!editor.readOnly;
    editor.value=editor.readOnly?director.default:edit;
    editor.setSelectionRange(0,0);editor.scrollTop=0;update();
  };
  async function persist(restore){
    modal.inert=true;
    try{
      sync(await api.save_manga_director_instructions(restore?'':editor.value));
      if(restore)display();else modal.close();
    }catch(error){
      state.textContent='保存失败：'+error.message;
    }finally{modal.inert=false;}
  }
  save.onclick=()=>persist(false);
  reset.onclick=()=>persist(true);
  close.onclick=()=>modal.close();
  modal.oncancel=event=>{if(modal.inert)event.preventDefault();};
  modal.onkeydown=event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&!event.isComposing){
      event.preventDefault();event.stopPropagation();save.click();
    }
  };
  return async()=>{
    if(document.body.classList.contains('remote-web-client')){
      open.hidden=true;
      return;
    }
    if(director||open.disabled)return;
    open.disabled=true;
    try{sync(await api.manga_director_instructions());}
    catch(error){toast('读取漫画指令失败：'+error.message,true);}
    finally{open.disabled=false;}
  };
})();

let mangaProjectWrite=Promise.resolve(),flushMangaProjects;
async function closeLiveMangaBoard(){
  const dialog=$('mangaStudioDialog');
  // A detached job can still have an unsaved result when reopening a book.
  try{await flushMangaProjects();}
  catch(error){toast('漫画正文尚未保存，未关闭：'+error.message,true);return false;}
  if(!dialog.open)return true;
  dialog.close();
  // The native close event is queued. Detach the board before switching views.
  dialog.onclose();
  return true;
}
function hideLiveMangaBoard(){return closeLiveMangaBoard();}

// The editor stores the current page at the root and a null in bookPages.
// Numbers change when pages move. Never fall back to an index after deletion.
function mangaJobIndex(book,job){
  return book.bookPages.findIndex(p=>(p||book).pageId===job.pageId);
}
function mergeMangaJobResult(key,book,job,patch){
  if(key!==job.bookKey||!book||book.deleted)throw Error('目标漫画本已删除或切换');
  const index=mangaJobIndex(book,job);
  if(index<0)throw Error('目标页已删除，未写入其他页面');
  const page=book.bookPages[index]||book;
  const mode=p=>p.full?'page':p.template==='original'&&p.slots.length===1?'single':'panels';
  const target=mode(page)===job.mode?page:page.modes[job.mode];
  if(!target)throw Error('原画布已重置，未覆盖新内容');
  // Resolve every destination before changing anything. Preserve later edits,
  // including handwritten dialogue, when the AI reply is slow.
  const pending=patch.cells.map(cell=>{
    const slot=cell.art?target.art:target.slots.find(s=>s.key===cell.key);
    if(!job.targetSlotKeys.includes(cell.key)||slot?.key!==cell.key||slot.id!==cell.id)
      throw Error('原画格已移除或换图，未覆盖新内容');
    return {cell,slot};
  });
  if(target!==page)target.hasJobResult=true;
  for(const {cell,slot} of pending){
    const fields={...cell.fields};
    for(const name of ['description','positive','negative','positions']){
      if(name in fields&&JSON.stringify(slot[name])!==JSON.stringify(cell.before[name])){
        delete fields[name];
        if(name==='description')delete fields.aiDescription;
        if(name==='positive'){delete fields.userPositive;delete fields.scriptChanged;}
      }
    }
    Object.assign(slot,fields);
    if(cell.line){
      const lines=target.bubbles.filter(b=>b.panel===cell.key&&b.kind!=='sfx');
      if(!lines.some(b=>b.text.trim())){
        if(lines.length)Object.assign(lines[0],{text:cell.line.text,subtext:''});
        else target.bubbles.push(cell.line);
      }
    }
    if(cell.suggestions)target.bubbles.push(...cell.suggestions);
  }
  if(patch.words)for(const name of ['pagePositive','pageNegative']){
    if(page[name]===patch.words.before[name])page[name]=patch.words[name];
  }
  if(patch.cast&&!book.pinnedAnchor&&!book.cast.roles.length&&!book.cast.style.positive&&!book.cast.style.negative)
    Object.assign(book.cast,patch.cast);
  return {index,page,target};
}
const mangaBgJobs=new Map();


const mangaClothes={
  '日常':['白衬衫:white shirt','T 恤:t-shirt','条纹衫:striped shirt','针织衫:sweater','高领毛衣:turtleneck sweater','开衫:cardigan','连帽卫衣:hoodie','牛仔裤:jeans','背带裤:overalls','短裤:shorts','长裤:pants','半身裙:skirt'],
  '制服 · 水手服':['学校制服:school uniform','水手服:serafuku','水手领:sailor collar','夏季校服:summer uniform','冬季校服:winter uniform','西装校服:blazer','百褶裙:pleated skirt','格纹裙:plaid skirt','领结:bowtie','领带:necktie','乐福鞋:loafers'],
  '连衣裙':['连衣裙:dress','白色连衣裙:white dress','碎花裙:floral dress','夏日吊带裙:sundress','长裙:long dress','衬衫裙:shirt dress','无袖连衣裙:sleeveless dress','围裙:apron'],
  '和服 · 浴衣':['和服:kimono','浴衣:yukata','花纹和服:floral kimono','振袖:furisode','腰带:obi','袴:hakama','巫女服:miko','木屐:geta','足袋:tabi'],
  '哥特 · 复古':['哥特裙:gothic dress','复古裙:vintage dress','维多利亚长裙:victorian dress','荷叶边裙:frilled dress','蕾丝边:lace trim','丝绒长裙:velvet dress','蕾丝头饰:lace headwear','丝带:ribbon'],
  '礼服':['晚礼服:evening gown','婚纱:wedding dress','旗袍:china dress','燕尾服:tailcoat','晚宴西服:tuxedo','西装:suit','马甲:vest','长手套:elbow gloves'],
  '运动 · 户外':['运动服:tracksuit','体操服:gym uniform','运动夹克:track jacket','运动短裤:gym shorts','运动鞋:sneakers','运动裤:track pants','棒球帽:baseball cap','背包:backpack','帽子:hat'],
  '家居 · 睡衣':['睡衣:pajamas','条纹睡衣:striped pajamas','睡裙:nightgown','浴袍:bathrobe','宽松上衣:oversized shirt','拖鞋:slippers'],
  '风衣 · 外套':['风衣:trench coat','大衣:coat','黑色大衣:black coat','长外套:long coat','羽绒服:down jacket','皮夹克:leather jacket','牛仔外套:denim jacket','雨衣:raincoat','披风:cape','斗篷:cloak'],
  '鞋袜 · 配饰':['黑色短袜:black socks','白色短袜:white socks','条纹袜:striped socks','及膝袜:kneehighs','短袜:ankle socks','长靴:knee boots','高跟鞋:high heels','围巾:scarf','手套:gloves','皮带:belt','贝雷帽:beret','发带:hair ribbon','项链:necklace','耳环:earrings','挎包:shoulder bag']
};
const mangaWardrobe=Object.entries(mangaClothes).flatMap(([section,entries])=>entries.map(entry=>{
  const [name,positive]=entry.split(':');
  return {name,positive,section};
}));
// Use the same anchored tag rules as the Python prompt compiler, including
// weighted tag groups. Unknown tags stay in the panel, never in a page lock.
let mangaTagRules;
function setMangaTagRules(rules){
  mangaTagRules=Object.fromEntries(Object.entries(rules).map(([key,pattern])=>[key,new RegExp(pattern)]));
}
const mangaOutfitKey=key=>mangaTagRules.outfit.test(key);
function mangaTags(text,kind){
  const seen=new Set();
  return renderSendTags(sendTagLeaves(text).filter(leaf=>{
    if(!mangaTagRules[kind].test(leaf.key))return false;
    const tag=renderSendTags([leaf]);
    if(seen.has(tag))return false;
    seen.add(tag);return true;
  }));
}
function mangaActor(role,index){
  const name=role.name||'角色 '+(index+1);
  if('identity_tags' in role)return {name,identity_tags:role.identity_tags,outfit_tags:role.outfit_tags,
    negative_tags:role.negative_tags,lock_outfit:role.lock_outfit!==false,centers:role.centers};
  const {positive,negative,centers}=composeCoreOwner(role);
  return {name,centers,negative_tags:negative,lock_outfit:true,
    identity_tags:mangaTags(positive,'identity'),outfit_tags:mangaTags(positive,'outfit')};
}
function mangaCast(roles,style,locks={}){
  const enabled=locks.lock??locks.consistency_lock??true;
  return {style,roles:roles.map(mangaActor),lock_style:locks.lock_style??enabled,
    lock_identity:locks.lock_identity??enabled,lock_outfit:locks.lock_outfit??enabled,
    autoStyle:locks.autoStyle,autoRoles:locks.autoRoles};
}
function mangaSourceCast(source){
  const {positive,negative,characters}=composePromptCores(source);
  const style={positive:mangaTags([positive,...characters.map(c=>c.positive)].join(', '),'style'),negative};
  // Legacy PNG prompts can have a single flat caption instead of V4 role slots.
  const roles=characters.length?characters:[newPromptCharacter('角色 1')];
  if(roles.length===1){
    roles[0].positive=joinPrompts(positive,roles[0].positive);
  }
  const result=mangaCast(roles,style);
  if(!characters.length&&!result.roles[0].identity_tags&&!result.roles[0].outfit_tags)result.roles=[];
  return result;
}
// The workflow archive and the live board must classify the same source identically.
extractCastBible=(source,imageId)=>{
  const cast=mangaSourceCast(source);
  return {unified_style:cast.style,consistency_lock:true,
    cast_bible:cast.roles.map(({name,identity_tags,outfit_tags,negative_tags})=>
      ({name,identity_tags,outfit_tags,negative_tags,ref_image_id:imageId}))};
};
function mangaMergeTags(fixed,variable,drop=()=>false){
  const tags=sendTagLeaves(fixed),keys=new Set(tags.map(t=>t.key));
  return renderSendTags([...tags,...sendTagLeaves(variable).filter(t=>!keys.has(t.key)&&!drop(t.key))]);
}

// Keep the queue's estimate and live request identical. Only generation needs the PNG.
const standardMangaParams=mangaBoardParams,standardMangaFrame=mangaBoardFrame;
mangaBoardParams=(spec,source)=>({...standardMangaParams(spec,source),...spec.sourceParams,
  ...(spec.image_edit?{image_edit:{...spec.image_edit}}:{})});
mangaBoardFrame=(spec,index,owner)=>{
  // The board compiles its actual geometry. Skip workflow.js's legacy named-layout
  // suffix, which can contradict a custom cut or discard repeated panel captions.
  const job=standardMangaFrame(spec.fullPage?{...spec,continuation:true}:spec,index,owner);
  job.mangaArchiveKind=spec.fullPage?'page':'panel';
  if(spec.fullPage){
    job.use_coords=job.characters.length>0;
    for(const side of ['positive','negative'])job[side]=joinPrompts(job[side],spec.fullPage[side]);
    if(spec.blueprint)job.image_edit.image=spec.blueprint;
  }
  if(spec.panelSeed!==undefined){
    job.seed=spec.panelSeed;
    if(job.workflow){
      const {scene}=job.workflow;
      Object.assign(scene.parameters,spec.sourceParams,{seed:job.seed,precise_references:job.precise_references});
      delete scene.cast_reference_ids;
    }
  }
  return job;
};

let mangaWalkthroughPage;
const openMangaStudio=(()=>{
  const board=$('liveMangaBoard');
  document.querySelector('.workspace').append(board);
  const dialog=$('mangaStudioDialog'),page=$('mangaPage'),canvas=$('mangaCanvas');
  const list=$('mangaSlotList'),status=$('mangaStatus'),guides=$('mangaGuides');
  const source=$('mangaSource'),folder=$('mangaFolder'),highlight=$('mangaHighlight');
  const home={zoom:1,panX:0,panY:0,fit:'cover',flip:false};
  let WIDTH=1000;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const split=(axis,cut=.5,a={},b={},sign=1)=>({axis,cut,a,b,sign});
  const row=(...cells)=>cells.length===1?cells[0]:split('x',1/cells.length,cells[0],row(...cells.slice(1)));
  const stack=(...cells)=>cells.length===1?cells[0]:split('y',1/cells.length,cells[0],stack(...cells.slice(1)));
  const column=()=>stack({},{},{},{});
  // Split trees retain a shared edge for both children. An inset is a second layer.
  const templates={
    original:['单图直改',1000,()=>({})],
    duoRows:['上下双格',1360,()=>split('y')],
    duoColumns:['左右双格',1280,()=>split('x')],
    cinematic:['三格电影感',1370,()=>stack({},{},{})],
    grid2x2:['田字四格 2×2',1350,()=>stack(row({},{}),row({},{}))],
    strip4:['竖排四格',2350,column],
    wide3:['上大下三',1370,()=>split('y',.59,{},row({},{},{}))],
    left3:['左大右三',1440,()=>split('x',.62,{},stack({},{},{}))],

    impact:['斜切三格冲击',1420,()=>split('d',.39,{},split('d',.5,{},{},-1))],
    battle:['五格动感斜切',1460,()=>split('y',.39,{},split('d',.48,{},row({},{},{})))],
    burst5:['五格破框爆发',1520,()=>split('d',.25,split('x',.42),split('d',.69,{open:true},split('x',.64),-1))],
    duel6:['六格密集对战',1490,()=>stack(split('x'),split('x'),split('x'))],
    shift6:['六格错落分镜',1610,()=>split('y',.23,{},split('y',.65,stack(split('x',.68),split('x',.34)),{}))],
    jump7:['七格连击高潮',1590,()=>split('y',.32,split('x',.42),split('d',.39,row({},{},{}),split('x',.68),-1))],
    end6:['右下收尾六格',1460,()=>split('y',.35,row({},{},{}),split('x',.37,split('y',.45),{}))],

    bleed:['大出血情感页',1440,()=>split('y',.76,{},row({},{}))],
    stair4:['阶梯渐近特写',1550,()=>split('y',.14,{},split('y',.23,{},split('y',.4)))],
    closeup:['L 型特写留白',1320,()=>split('x',.68,{},split('d',.52))],
    soft3:['柔框三格慢镜',1520,()=>split('y',.37,split('x',.38),{})],
    memory:['双大格回忆杀',1500,()=>split('d',.61,{},{},-1)],

    cinema3:['三格长条漫',3000,()=>stack({},{},{})],
    webtoon5:['五格长条漫',5000,()=>stack({},{},{},{},{})],
    mobileHero:['竖屏大特写+两小格',2830,()=>split('y',.58,{},split('y'))],
    webtoon:['四格竖屏故事流',4000,column],

    combo5:['鸟山明·五格连击流',1420,()=>split('y',.24,{},split('y',.43,split('x',.68),split('x',.3)))],
    chase4:['鸟山明·四格高速追逐',1290,()=>split('y',.24,{},split('d',.53,split('x',.38),{},-1))],
    blast3:['村田·超大斜切爆发',1480,()=>split('d',.72,{open:true},split('x',.64))],
    strike4:['村田·透视破格冲击',1450,()=>split('d',.26,split('x',.28),split('d',.72,{open:true},{},-1))],
    pause2:['井上·大留白呼吸双格',1510,()=>split('y',.69)],
    tension3:['井上·蓄力三格特写',1400,()=>split('y',.2,{},split('y',.32))],
    still4:['藤本·电影定格四连拍',1850,column],
    reversal4:['藤本·三平格+满幅反转',1590,()=>split('y',.46,stack({},{},{}),{open:true})],
    heroSpread:['跨页主角登场页',620,()=>split('x',.23,stack({},{}),{open:true})],

    double4:['双列八格',1550,()=>row(column(),column())],
    grid2x3:['3×2 六格',1160,()=>stack(row({},{},{}),row({},{},{}))],
    speed:['速度斜四格',1480,()=>split('d',.52,split('d',.49,{},{},-1),split('d',.48,{},{},-1))],
    breath:['错落呼吸四格',1460,()=>split('x',.56,split('y',.32),split('y',.62))],
    inset:['画中画浮格',1380,()=>split('inset',.6)],
    trio:['3格纵横',1320,()=>split('y',.44,{},row({},{}))],
    slash:['4格少年斜切',1380,()=>split('d',.46,row({},{}),split('x',.62))],
    romance:['6格少女出血',1420,()=>split('y',.38,split('x',.58),split('d',.5,row({},{}),row({},{}),-1))],
    cover:['单页跨幅封面',710,()=>({})]
  };
  const pageNames={grid2x2:'四格整页',slash:'少年动感页',romance:'少女情感页',cover:'扉页封面'};
  const layoutName=()=>trees.length===1&&JSON.stringify(trees[0])===JSON.stringify(templates[template][2]())?
    full&&pageNames[template]||templates[template][0]:'自定义 '+boxes.length+' 格';
  const groups={
    常用:['original','duoRows','duoColumns','cinematic','grid2x2','strip4','wide3','left3'],
    '🏆 大师电影分镜':['combo5','chase4','blast3','strike4','pause2','tension3','still4','reversal4','heroSpread'],
    动作:['impact','battle','burst5','duel6','shift6','jump7','end6'],
    抒情:['bleed','stair4','closeup','soft3','memory'],
    条漫:['cinema3','webtoon5','mobileHero','webtoon'],
    更多:['double4','grid2x3','speed','breath','inset','trio','slash','romance','cover']
  };
  const settings=['Order','Paper','Ink','Margin','Gap','Border','Angle','Scale'];
  const aspects={portrait:182/257,square:1,wide:16/9,strip:1/4,reset:null};
  let paperAspect=null,pageFx=[];
  const orderSelect=$('mangaOrder'),orderToggle=$('mangaOrderToggle');
  let readingMap=null;
  const photos=new Map(),photoPrompts=new Map(),failures=new Map();
  let template,trees,slots,boxes,height,edges,active,drag,library,projectId,session,stageKey;
  let history,cursor,mergeKey,swap=false;
  let full,art,modes,cast,boundImage,pinnedAnchor,pageId,quoteSerial=0;
  // The active page lives in the canvas/editor. Its ordered slot is null so
  // autosave and undo never keep a second, stale copy of the page being edited.
  let bookPages=[null],bookIndex=0,sourcePage=true;
  const isSourcePage=()=>sourcePage;
  const previousPage=()=>bookPages[bookIndex-1];
  const pagePanelOffset=()=>bookPages.slice(0,bookIndex).reduce((n,p)=>n+(p.full?1:p.slots.length),0);
  const lastImage=p=>p.full&&p.art.id||p.slots.findLast(s=>s.id)?.id;
  const previousPageImageId=()=>bookIndex?lastImage(previousPage()):null;
  const at=i=>full?art:slots[i];
  const photoSlots=()=>full?[art]:slots;
  const tools=$('mangaTools'),toolsToggle=$('mangaToolsToggle');
  let toolsPinned=false;
  function showTools(open){
    if(open){closeCastSearch();closePicker();}
    tools.hidden=!open;
    toolsToggle.setAttribute('aria-expanded',String(open));
  }
  const balloons=createMangaBubbles(page,commit,b=>{
    showTools(toolsPinned||!!b);
    if(b&&b.panel!==slots[active].key)select(slots.findIndex(s=>s.key===b.panel));
    else if(slots[active])syncLine();
  },key=>slots.findIndex(s=>s.key===key)+1);
  function actorHeads(slot){
    const roles=slot.characters||[];
    return Array.from({length:Math.max(roles.length,slot.positions.length)},(_,i)=>{
      const raw=roles[i]?.centers?.[0],cell=slot.positions[i];
      const point=cell&&(!raw||gridCell(raw)!==cell)?gridCenter(cell):raw;
      if(!point)return;
      return {x:slot.flip?1-point.x:point.x,y:clamp(point.y-.1,.08,.92)};
    }).filter(Boolean);
  }
  function autoLayoutPageBubbles(){
    const items=balloons.data(),fixed=b=>['plain','sfx','handnote'].includes(b.kind);
    const placed=items.filter(fixed),rtl=orderSelect.value==='rtl';
    boxes.forEach((box,i)=>{
      const lines=items.filter(b=>b.panel===box.panel&&!fixed(b));
      const centers=actorHeads(slots[i]);
      lines.forEach((b,rank)=>{
        balloons.placeDialogue(b,{box,W:WIDTH,H:height,rtl,items:placed,centers,rank,count:lines.length});
        placed.push(b);
      });
    });
    balloons.refresh();commit();
  }
  $('mangaAutoLayoutBubbles').onclick=autoLayoutPageBubbles;
  toolsToggle.onclick=()=>{
    toolsPinned=tools.hidden;
    if(toolsPinned)showTools(true);
    else balloons.deselect();
  };
  const layoutMenu=$('mangaLayoutMenu');
  layoutMenu.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const {template:id,group,gap,aspect}=button.dataset;
    if(group)return showTemplates(group);
    if(aspect)setPaperAspect(aspects[aspect]);
    if(gap){
      const input=$('mangaGap');
      input.value=gap;
      input.dispatchEvent(new Event('input'));input.dispatchEvent(new Event('change'));
      return;
    }
    if(id)choose(id);
    if(layoutMenu.matches(':popover-open'))layoutMenu.hidePopover();
  };
  const singleImage=()=>!full&&template==='original'&&slots.length===1&&trees.length===1&&!trees[0].axis;
  const followsImageDraft=()=>!stageKey.startsWith('book:')&&!pinnedAnchor&&singleImage()&&bookPages.length===1;
  const originalPhoto=()=>singleImage()&&photos.get(slots[0].id);
  const blank=()=>({id:null,title:'空白格',...home,key:newPromptCoreId(),description:'',positive:'',negative:'',positions:[]});
  const fromItem=({id,title,sceneId})=>({...home,id,title,sceneId,pop:undefined});
  const pageArtwork=()=>full&&!!art.id;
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
  function partition(node,poly,rtl,gap,angle,cells,handles,replace,top,span){
    const {x,y,w,h}=bounds(poly);
    // Use the untilted row boundary, not a polygon's highest corner or centroid.
    // Neighbours on one diagonal cut share a tier, even if one spans several rows.
    top??=y;span??=h;
    if(!node.axis){
      cells.push({node,poly,x,y,w,h,replace,top,span,leaf:cells.length});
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
    const handle={node,project,range,vertical,inset,min,limit,slope,
      x:inset?x+w*.73:center(0),y:inset?y+h*node.cut:center(1)};
    handles.push(handle);
    const visit=(key,part)=>{
      const lower=!vertical&&key==='b';
      partition(node[key],part,rtl,gap,angle,cells,handles,
        child=>{if(child)node[key]=child;else replace(node[key==='a'?'b':'a']);},
        top+(lower?node.cut*span:0),span*(vertical?1:inset?(lower?0.32:1):lower?1-node.cut:node.cut));
    };
    if(vertical&&rtl){visit('b',right);visit('a',left);}
    else{visit('a',left);visit('b',right);}
    handle.subtreeEnd=handles.length;
  }
  function rowFlow(cells,rtl,map){
    const rows=[];
    for(const cell of [...cells].sort((a,b)=>a.top-b.top)){
      const first=rows.at(-1)?.[0];
      if(!first||cell.top-first.top>.15*Math.min(first.span,cell.span))rows.push([]);
      cell.row=rows.length-1;
      rows.at(-1).push(cell);
    }
    for(const row of rows)row.sort((a,b)=>(rtl?-1:1)*(a.x-b.x));
    return map?map.map(n=>cells[n]):rows.flat();
  }
  // Inset panels must stay above their backgrounds even when read first.
  const layers=cells=>Array.from(cells.entries()).sort((a,b)=>a[1].leaf-b[1].leaf);
  const panelCount=t=>t.axis?panelCount(t.a)+panelCount(t.b):1;
  // The aspect describes the whole page, including any overflow rows and gutters.
  // Keep a usable short side, even with many rows on a landscape sheet.
  function paperGeometry(id,photo,full,aspect,rows,gap){
    if(aspect){
      const width=Math.max(1000,Math.round(aspect*Math.max(1000,rows*240)));
      const total=Math.round(width/aspect);
      return {width,total,h:(total-gap*(rows-1))/rows};
    }
    const width=photo?mangaOriginalSize(photo).w:1000;
    const h=full&&pageNames[id]?width*(id==='cover'?832/1216:1216/832):
      photo?width*photo.naturalHeight/photo.naturalWidth:templates[id][1];
    return {width,h,total:rows*(h+gap)-gap};
  }
  function layout(){
    // Dragging a divider can move one half of a staggered row into another
    // tier. Keep each physical panel's image and lettering during that change.
    const before=drag?.edge?boxes:null;
    let count=trees.reduce((n,t)=>n+panelCount(t),0);
    while(count<slots.length){
      const extra=templates[template][2]();
      trees.push(extra);count+=panelCount(extra);
    }
    if(full&&trees.length>1)trees=[stack(...trees)];
    const margin=template==='original'?0:+$('mangaMargin').value,gap=+$('mangaGap').value;
    const sheet=paperGeometry(template,originalPhoto(),full,paperAspect,trees.length,gap);
    WIDTH=sheet.width;height=sheet.total;
    boxes=[];edges=[];
    for(let i=0;i<trees.length;i++){
      const poly=rect(margin,margin+i*(sheet.h+gap),WIDTH-2*margin,sheet.h-2*margin);
      partition(trees[i],poly,$('mangaOrder').value==='rtl',gap,+$('mangaAngle').value,boxes,edges,
        child=>{if(child)trees[i]=child;else trees.splice(i,1);});
    }
    if(readingMap&&readingMap.length!==boxes.length)readingMap=null;
    boxes=rowFlow(boxes,orderSelect.value==='rtl',readingMap);
    if(before&&boxes.some((b,i)=>b.node!==before[i].node)){
      const current=slots[active],owners=new Map(before.map((b,i)=>[b.node,slots[i]]));
      slots=boxes.map(b=>owners.get(b.node));
      active=slots.indexOf(current);
    }
    page.style.setProperty('--page-ratio',WIDTH/height);
    boxes.forEach((box,i)=>{box.panel=ensure(i).key;});
    const current=new Set(boxes.map(box=>box.panel));
    for(const b of balloons.data()){
      if(!b.panel)b.panel=boxes[hit({x:b.x*WIDTH,y:b.y*height})]?.panel||boxes[active]?.panel||boxes[0].panel;
    }
    const remaining=balloons.data().filter(b=>current.has(b.panel));
    if(remaining.length!==balloons.data().length)balloons.load(remaining);
    active=clamp(active,0,boxes.length-1);
    balloons.layout(WIDTH,height,boxes[active]);
  }
  const lastUsedSlot=()=>slots.findLastIndex(s=>s.id||s.sceneId||s.positive||s.negative||s.description||
    s.fx?.length||s.bleed||s.characters?.length||s.positions.length||balloons.data().some(b=>b.panel===s.key));
  const templateMargin=id=>['original','bleed','closeup','romance','battle','burst5','blast3','strike4','reversal4','heroSpread'].includes(id)?0:
    ['soft3','pause2','tension3'].includes(id)?48:28;
  function choose(id){
    if(id==='original')return switchMode('single');
    if(singleImage())return switchMode('panels',id);
    const liveBound=boundImage&&hasBookImage(boundImage.id)?boundImage:null;
    const anchor=isSourcePage()&&liveBound&&slots.findIndex(s=>s.id===liveBound.id);
    if(anchor>0)slots.unshift(...slots.splice(anchor,1));
    template=id;trees=[templates[id][2]()];active=0;readingMap=null;
    // Drop only empty trailing placeholders. Edited overflow continues on a new sheet.
    const capacity=panelCount(trees[0]);
    slots.length=Math.min(slots.length,Math.max(lastUsedSlot()+1,capacity));
    if(full&&slots.length>capacity)trees=[stack(...Array.from({length:Math.ceil(slots.length/capacity)},templates[id][2]))];
    $('mangaMargin').value=templateMargin(id);
    resetView();
    render();commit();return readPhotos();
  }
  // The picker and book overview use the exact same cuts and reading order as the canvas.
  let miniClipId=0;
  function svgPart(name,attrs){
    const node=document.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    return node;
  }
  function miniLayout({template:id,trees,slots,settings:s,full,readingMap,paperAspect},images){
    const cells=[],margin=id==='original'?0:+s.Margin,gap=+s.Gap;
    const photo=!full&&id==='original'&&slots.length===1&&images.get(slots[0].id);
    const {width,h,total}=paperGeometry(id,photo,full,paperAspect,trees.length,gap);
    trees.forEach((tree,i)=>partition(tree,rect(margin,i*(h+gap)+margin,width-2*margin,h-2*margin),
      s.Order==='rtl',gap,+s.Angle,cells,[]));
    return {width,total,photo,cells:rowFlow(cells,s.Order==='rtl',readingMap)};
  }
  function pageMini(data,thumbs){
    const {width,total,cells}=miniLayout(data,photos),{slots,full,art}=data;
    const svg=svgPart('svg',{viewBox:'0 0 '+width+' '+total,'aria-hidden':true});
    if(full&&thumbs[art?.id]){
      svg.append(svgPart('image',{href:thumbs[art.id],width,height:total}));
      return svg;
    }
    layers(cells).forEach(([i,{poly,x,y,w,h}])=>{
      const points=poly.join(' '),href=thumbs[slots[i]?.id];
      if(href){
        const id='mangaMiniClip'+ ++miniClipId,clip=svgPart('clipPath',{id});
        clip.append(svgPart('polygon',{points}));
        svg.append(clip,svgPart('image',{x,y,width:w,height:h,href,'clip-path':'url(#'+id+')',preserveAspectRatio:'xMidYMid slice'}));
      }else{
        svg.append(svgPart('polygon',{points,fill:'currentColor','fill-opacity':i ? .52 : .96}));
        const label=svgPart('text',{x:x+w/2,y:y+h/2,'text-anchor':'middle','dominant-baseline':'central',
          'font-size':Math.min(w,h)*.45,'font-weight':650,fill:'var(--panel)',stroke:'none'});
        label.textContent=i+1;svg.append(label);
      }
    });
    return svg;
  }
  // Render a real layout in isolation: no photo, document, history or save queue.
  mangaWalkthroughPage=()=>pageMini({
    template:'burst5',trees:[templates.burst5[2]()],slots:[],
    settings:{Order:'rtl',Gap:18,Angle:12,Margin:22}
  },{});
  function preset(id,name){
    const btn=document.createElement('button'),label=document.createElement('span');
    btn.type='button';btn.dataset.template=id;btn.title=label.textContent=name;
    btn.append(label);
    return btn;
  }
  const grid=$('mangaTemplateGrid'),tabs=$('mangaTemplateTabs');
  for(const [name,ids] of Object.entries(groups)){
    const btn=document.createElement('button');
    btn.type='button';btn.textContent=btn.dataset.group=name;
    tabs.append(btn);
    grid.append(...ids.map(id=>preset(id,templates[id][0])));
  }
  $('mangaPresets').replaceChildren(...Object.entries(pageNames).map(([id,name])=>preset(id,name)));
  function showTemplates(name){
    for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.group===name));
    for(const b of grid.children)b.hidden=!groups[name].includes(b.dataset.template);
  }
  showTemplates('常用');
  layoutMenu.onbeforetoggle=e=>{
    if(e.newState==='open')showTemplates(Object.keys(groups).find(name=>groups[name].includes(template)));
  };
  let previewKey;
  function syncGuidePreview(){
    const preview=$('mangaGuideMini');
    const settings=Object.fromEntries(['Order','Gap','Angle','Margin'].map(k=>[k,$('manga'+k).value]));
    const svg=pageMini({template,trees,slots,settings,full,readingMap,paperAspect},{});
    preview.replaceChildren(svg);
    preview.title=(full?'下次生成：':'当前版式：')+' · '+layoutName()+' · 点击更换版式';
    $('mangaLayoutName').textContent=layoutName();
    $('mangaLayoutFacts').textContent=boxes.length+' 格'+(readingMap?' · 自定':'');
    orderToggle.textContent=settings.Order==='rtl'?'日漫右→左':'阅读序：左→右';
    orderToggle.setAttribute('aria-pressed',String(settings.Order==='rtl'));
  }
  function syncLayoutMenu(){
    syncGuidePreview();
    const Order=$('mangaOrder').value,Gap=$('mangaGap').value,Angle=$('mangaAngle').value;
    const signature=[full,Order,Gap,Angle,slots[0]?.id,photos.get(slots[0]?.id)?.naturalWidth].join('/');
    $('mangaLayoutToggle').title=layoutName()+' · 更换版式';
    for(const b of $('mangaGapPresets').querySelectorAll('[data-gap]'))b.setAttribute('aria-pressed',String(b.dataset.gap===Gap));
    for(const b of $('mangaAspectPresets').querySelectorAll('[data-aspect]'))b.setAttribute('aria-pressed',String(aspects[b.dataset.aspect]===paperAspect));
    for(const b of layoutMenu.querySelectorAll('[data-template]')){
      const id=b.dataset.template;
      b.setAttribute('aria-pressed',String(id===template));
      if(signature===previewKey)continue;
      const mini=pageMini({template:id,trees:[templates[id][2]()],slots,full:full&&id!=='original',
        settings:{Order,Gap,Angle,Margin:templateMargin(id)}},{});
      b.replaceChildren(mini,b.lastElementChild);
    }
    previewKey=signature;
  }

  const minZoom=.5,maxZoom=3.5;
  function fitPan(slot,offset,span,drawn){
    // Recompute after every cut or resize; don't bake a temporary crop into the saved framing.
    const limit=slot.fit==='contain'||slot.pop?.enabled&&slot.pop.alpha?1.5:Math.max(0,(drawn/span-1)/2);
    return clamp(offset,-limit,limit);
  }
  // Expand only the edges that touch the outside paper margin. Shared cuts
  // and diagonal joins keep their original endpoints inside the page.
  function bleedPoly(box,{margin,width,total}){
    const extend=(v,end)=>Math.abs(v-margin)<.01?0:Math.abs(v-end+margin)<.01?end:v;
    return box.poly.map(([x,y])=>[extend(x,width),extend(y,total)]);
  }
  function drawCell(ctx,box,slot,photo,style){
    const {template,trees,paper,ink,border}=style;
    const {node}=box,poly=slot.bleed?bleedPoly(box,style):box.poly;
    const area=slot.bleed?bounds(poly):box;
    const {x,y,w,h}=area,line=slot.bleed?0:Math.min(border,w/3,h/3);
    let frame=panelPath(poly);
    ctx.save();ctx.clip(frame);
    ctx.fillStyle=paper;ctx.fillRect(x,y,w,h);
    box.image=null;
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
      const zoom=clamp(slot.zoom,minZoom,maxZoom),stretch=slot.fit==='stretch';
      const a=(stretch?w:iw*scale)*zoom,b=(stretch?h:ih*scale)*zoom;
      cx+=fitPan(slot,slot.panX,w,a)*w;
      cy+=fitPan(slot,slot.panY,h,b)*h;
      ctx.save();
      ctx.translate(cx,cy);
      ctx.scale(slot.flip?-1:1,1);
      box.image={x:cx-a/2,y:cy-b/2,w:a,h:b};
      ctx.drawImage(photo,-a/2,-b/2,a,b);ctx.restore();
    }
    drawMangaFx(ctx,area,slot.fx);
    if(line){
      // Open the outer edges of the hero panel onto the page bleed.
      if(node?.open||['closeup','battle','bleed'].includes(template)&&trees.some(t=>t.a===node)){
        frame=new Path2D();frame.moveTo(x+w,y);frame.lineTo(x+w,y+h);
      }
      ctx.strokeStyle=ink==='double'?'#000000':ink;ctx.lineWidth=2*line;ctx.lineJoin='round';ctx.stroke(frame);
      if(ink==='double'){ctx.lineWidth=line;ctx.strokeStyle=paper;ctx.stroke(frame);}
    }
    ctx.restore();
  }
  function panelPath(poly){
    const frame=new Path2D();
    for(const p of poly)frame.lineTo(...p);
    frame.closePath();
    return frame;
  }
  // Strokes live in source-image coordinates, never in preview pixels. The
  // same vector paths follow pan, flip, resizing, thumbnail and PNG export.
  function popStroke(ctx,stroke,frame,flip){
    const {x,y,w,h}=frame;
    const diameter=stroke.diameter*Math.min(w,h);
    ctx.beginPath();
    if(stroke.points.length===1){
      const [[u,v]]=stroke.points;
      ctx.arc(x+(flip?1-u:u)*w,y+v*h,diameter/2,0,2*Math.PI);
      ctx.fillStyle=ctx.strokeStyle;ctx.fill();
      return;
    }
    for(const [u,v] of stroke.points)ctx.lineTo(x+(flip?1-u:u)*w,y+v*h);
    ctx.lineWidth=diameter;
    ctx.lineJoin=ctx.lineCap='round';
    ctx.stroke();
  }
  function popPicture(ctx,photo,{x,y,w,h},flip){
    ctx.save();
    ctx.translate(x+(flip?w:0),y);
    if(flip)ctx.scale(-1,1);
    ctx.drawImage(photo,0,0,w,h);
    ctx.restore();
  }
  const popSheet=document.createElement('canvas');
  function drawMangaPop(ctx,box,slot,photo,style){
    const {image}=box,{pop,flip}=slot;
    if(!pop.alpha&&!pop.strokes.length)return;
    // Crop the scratch layer to the visible image, even for a 350% crop.
    const x=Math.max(0,image.x),y=Math.max(0,image.y);
    const w=Math.min(style.width,image.x+image.w)-x,h=Math.min(style.total,image.y+image.h)-y;
    if(w<=0||h<=0)return;
    const {a,d}=ctx.getTransform();
    popSheet.width=Math.ceil(w*a);popSheet.height=Math.ceil(h*d);
    const mask=popSheet.getContext('2d');
    mask.scale(popSheet.width/w,popSheet.height/h);mask.translate(-x,-y);
    if(pop.alpha){
      popPicture(mask,photo,image,flip);
      mask.globalCompositeOperation='source-in';
      mask.fillStyle='#fff';mask.fillRect(x,y,w,h);
    }else{
      mask.strokeStyle='#fff';
      // Feather the mask only, not the exported character or its line art.
      mask.filter='blur('+Math.max(.25,.65*a)+'px)';
      for(const stroke of pop.strokes){
        mask.globalCompositeOperation=stroke.erase?'destination-out':'source-over';
        popStroke(mask,stroke,image,flip);
      }
      mask.filter='none';
    }
    // Leave the interior and its effects untouched. Outside the frame a
    // white dilation separates the floating silhouette from neighbouring ink.
    const poly=slot.bleed?bleedPoly(box,style):box.poly;
    function cutout(inset){
      const path=new Path2D();
      path.rect(0,0,style.width,style.total);
      const t=Math.min(.9,2*inset/Math.min(box.w,box.h));
      const cx=box.x+box.w/2,cy=box.y+box.h/2;
      path.moveTo(poly[0][0]+(cx-poly[0][0])*t,poly[0][1]+(cy-poly[0][1])*t);
      for(const [px,py] of poly.slice(1))path.lineTo(px+(cx-px)*t,py+(cy-py)*t);
      path.closePath();
      ctx.clip(path,'evenodd');
    }
    ctx.save();cutout(0);
    for(let i=0;i<16;i++){
      const angle=i*Math.PI/8;
      ctx.drawImage(popSheet,x+6*Math.cos(angle),y+6*Math.sin(angle),w,h);
    }
    ctx.restore();
    ctx.save();cutout(slot.bleed?0:style.border+1);
    if(pop.alpha)popPicture(ctx,photo,image,flip);
    else{
      mask.globalCompositeOperation='source-in';popPicture(mask,photo,image,flip);
      ctx.drawImage(popSheet,x,y,w,h);
    }
    ctx.restore();
    if(popSheet.width*popSheet.height>4000000)popSheet.width=popSheet.height=1;
  }
  function outputDimensions(scale,width,height,photo,fullSize,aspect){
    let {width:w,height:h}=photo?{width:photo.naturalWidth,height:photo.naturalHeight}:fullSize||{width,height};
    if((aspect&&photo)||fullSize){
      // Keep the long-side resolution, not the source / 64px model grid's aspect.
      const density=Math.max(w,h)/Math.max(width,height);
      w=Math.max(1,Math.round(width*density));h=Math.max(1,Math.round(height*density));
    }
    const factor=Math.min(scale,32760/Math.max(w,h),Math.sqrt(40000000/(w*h)));
    return [Math.floor(w*factor),Math.floor(h*factor)];
  }
  const dimensions=scale=>outputDimensions(scale,WIDTH,height,originalPhoto(),full&&frameSize(0),paperAspect);
  // Preview, rail and export all use the same page geometry and crop rules.
  // Only the live canvas owns the hit boxes used to drag artwork and lettering.
  function drawPage(target,{width,total,cells,photo},data,images,rail=false){
    const {template,trees,slots,art,full,settings:s,paperAspect}=data;
    const ctx=target.getContext('2d');
    ctx.setTransform(target.width/width,0,0,target.height/total,0,0);
    const finished=full&&art.id,paper=s.Paper,ink=s.Ink;
    const style={template,trees,paper,ink,border:finished||ink==='none'?0:+s.Border,width,total,margin:+s.Margin};
    let image=null;
    if(photo&&!paperAspect&&!slots[0].flip&&slots[0].zoom===1&&!slots[0].panX&&!slots[0].panY){
      cells[0].image={x:0,y:0,w:width,h:total};
      paintMangaOriginal(ctx,photo,cells[0],paper,ink,slots[0].bleed?0:style.border,slots[0].fx);
    }else{
      ctx.clearRect(0,0,width,total);
      ctx.fillStyle=paper;ctx.fillRect(0,0,width,total);
      if(finished){
        // One uncluttered illustration; the generated borders are already in its pixels.
        const box={x:0,y:0,w:width,h:total,poly:rect(0,0,width,total)};
        drawCell(ctx,box,art,images.get(art.id),style);image=box.image;
        // Clip overlays to the original storyboard without re-inking its borders.
        for(const [i,cell] of layers(cells))if(slots[i].fx?.length){
          ctx.save();ctx.clip(panelPath(cell.poly));
          drawMangaFx(ctx,cell,slots[i].fx);ctx.restore();
        }
      }else for(const [i,box] of layers(cells)){
        const slot=slots[i],picture=images.get(slot.id);
        drawCell(ctx,box,slot,picture,rail&&!picture?{...style,paper:'#e7e1d7'}:style);
      }
    }
    if(!finished)for(const [i,box] of layers(cells)){
      const slot=slots[i];
      if(slot.pop?.enabled&&box.image)drawMangaPop(ctx,box,slot,images.get(slot.id),style);
    }
    drawMangaFx(ctx,{x:0,y:0,w:width,h:total},data.pageFx);
    if(target!==canvas)balloons.draw(ctx,data.bubbles,width,total);
    return image;
  }
  function paint(target,scale){
    const [w,h]=dimensions(scale);
    if(target.width!==w)target.width=w;
    if(target.height!==h)target.height=h;
    artImage=drawPage(target,{width:WIDTH,total:height,cells:boxes,photo:originalPhoto()},modeState(),photos);
    syncLettering();
    return target;
  }
  function updateStatus(){
    const missing=photoSlots().find(s=>failures.has(s.id));
    const pending=photoSlots().some(s=>s.id&&!photos.has(s.id));
    const scale=+$('mangaScale').value,[w,h]=dimensions(scale);
    status.classList.toggle('error',!!missing);
    status.textContent=missing?'请替换或移除 '+missing.title+'：'+failures.get(missing.id):
      pending?'正在读取原图…':w+' × '+h+' px · PNG · '+(w<dimensions(1)[0]*scale?'已按像素上限缩小':'本地排版 · 0 点');
    status.title=status.textContent;
    $('mangaSave').disabled=$('mangaExport').disabled=pending||!!pageJob();
    $('mangaUndo').disabled=cursor<=0;$('mangaRedo').disabled=cursor>=history.length-1;
  }
  function position(node,x,y){
    node.style.left=x/WIDTH*100+'%';node.style.top=y/height*100+'%';
  }
  // Layers belong to the page or to a slot, never to a cached photo.
  const fxMenu=$('mangaFxMenu'),fxEdit=$('mangaFxEdit'),fxPoint=$('mangaFxPoint');
  const fxKinds={
    focus:['集中线','density radius width color',110,90],
    speed:['速度线','density angle length width color',86,77],
    flash:['贝塔闪光','density radius width',105,100],
    tone:['日漫网点','density tone color',90,68],
    sparkle:['少女星芒','density',110,98],
    vignette:['冲击暗角','radius',0,82]
  };
  function newFx(kind){
    const [,,density,alpha]=fxKinds[kind];
    return {kind,density,alpha,color:kind==='sparkle'?'#ffffff':'#101014',width:2.5,
      x:.5,y:.5,radius:20,angle:345,length:65,tone:'corners'};
  }
  let fxPage=false,fxKind,fxMoving;
  const fxLayers=()=>fxPage?pageFx:slots[active].fx||[];
  const fxBox=()=>fxPage?{x:0,y:0,w:WIDTH,h:height}:boxes[active];
  const fxSelected=()=>fxLayers().find(layer=>layer.kind===fxKind);
  function setFxValue(input,layer){
    const key=input.dataset.fx;
    input.value=layer[key];
    if(input.type==='range'){
      const unit=key==='angle'?'°':['radius','alpha','length'].includes(key)?'%':'';
      input.nextElementSibling.value=input.value+unit;
    }
  }
  function syncFx(){
    const total=pageFx.length+slots.reduce((n,s)=>n+(s.fx?.length||0),0);
    $('mangaFxToggle').toggleAttribute('data-active',total>0);
    $('mangaFxToggle').title='本地动效 · 0 点 · 本页 '+total+' 层';
    if(fxMoving&&(!fxLayers().includes(fxMoving)||fxMenu.matches(':popover-open')))finishFxPoint();
    if(!fxMenu.matches(':popover-open'))return;
    const layers=fxLayers();
    if(!fxSelected())fxKind=layers.at(-1)?.kind;
    for(const b of fxMenu.querySelectorAll('[data-scope]')){
      const isPage=b.dataset.scope==='page';
      b.textContent=isPage?'整页':'第 '+(active+1)+' 格';
      b.setAttribute('aria-pressed',String(isPage===fxPage));
    }
    for(const b of $('mangaFxChoices').children){
      b.toggleAttribute('data-layer',layers.some(layer=>layer.kind===b.dataset.kind));
      b.setAttribute('aria-pressed',String(b.dataset.kind===fxKind));
    }
    $('mangaFxClear').disabled=!layers.length;
    const fx=fxSelected();
    fxEdit.hidden=!fx;
    if(!fx)return;
    const [label,keys]=fxKinds[fx.kind];
    $('mangaFxName').textContent=label+' · '+layers.length+' 层';
    $('mangaFxMove').parentElement.hidden=!keys.includes('radius');
    $('mangaFxActor').disabled=!fxActor();
    for(const input of fxEdit.querySelectorAll('[data-fx]')){
      input.parentElement.hidden=input.dataset.fx!=='alpha'&&!keys.includes(input.dataset.fx);
      setFxValue(input,fx);
    }
  }
  function paintFx(){
    paint(canvas,1);
    if(fxMoving){
      const b=fxBox();
      position(fxPoint,b.x+b.w*fxMoving.x,b.y+b.h*fxMoving.y);
    }
  }
  function saveFx(){
    paintFx();syncFx();commit();
  }
  for(const [kind,[name]] of Object.entries(fxKinds)){
    const button=document.createElement('button'),tile=document.createElement('canvas');
    button.type='button';button.className='quiet';button.dataset.kind=kind;
    tile.width=168;tile.height=68;tile.setAttribute('aria-hidden','true');
    const ctx=tile.getContext('2d');
    ctx.fillStyle=kind==='sparkle'?'#635580':'#fff6e7';ctx.fillRect(0,0,168,68);
    drawMangaFx(ctx,{x:0,y:0,w:168,h:68},[newFx(kind)]);
    button.append(tile,name);
    button.onclick=()=>{
      fxKind=kind;
      if(fxSelected())return syncFx();
      if(!fxPage)slots[active].fx??=[];
      fxLayers().push(newFx(kind));saveFx();
    };
    $('mangaFxChoices').append(button);
  }
  fxMenu.ontoggle=event=>{
    if(event.newState==='open')syncFx();
  };
  for(const b of fxMenu.querySelectorAll('[data-scope]'))b.onclick=()=>{
    fxPage=b.dataset.scope==='page';syncFx();
  };
  fxEdit.oninput=e=>{
    const field=e.target,layer=fxSelected();
    layer[field.dataset.fx]=field.type==='range'?field.valueAsNumber:field.value;
    setFxValue(field,layer);paintFx();
  };
  fxEdit.onchange=()=>commit();
  $('mangaFxRemove').onclick=()=>{
    const layers=fxLayers();
    layers.splice(layers.indexOf(fxSelected()),1);saveFx();
  };
  $('mangaFxClear').onclick=()=>{fxLayers().length=0;saveFx();};
  function fxActor(){
    const center=actorHeads(slots[active])[0];
    if(!center||!fxPage)return center;
    const b=boxes[active];
    return {x:(b.x+b.w*center.x)/WIDTH,y:(b.y+b.h*center.y)/height};
  }
  $('mangaFxActor').onclick=()=>{Object.assign(fxSelected(),fxActor());saveFx();};
  $('mangaFxCenter').onclick=()=>{Object.assign(fxSelected(),{x:.5,y:.5});saveFx();};
  function finishFxPoint(){
    fxMoving=null;fxPoint.hidden=true;
  }
  $('mangaFxMove').onclick=()=>{
    if(popTool)usePopBrush(null);
    fxMoving=fxSelected();
    fxMenu.hidePopover();
    fxPoint.hidden=false;paintFx();fxPoint.focus();
  };
  fxPoint.onpointerdown=e=>{
    e.stopPropagation();
    if(e.isTrusted)fxPoint.setPointerCapture(e.pointerId);
  };
  fxPoint.onpointermove=e=>{
    if(!fxMoving||!(e.buttons&1))return;
    const {x,y}=point(e),b=fxBox();
    fxMoving.x=clamp((x-b.x)/b.w,0,1);
    fxMoving.y=clamp((y-b.y)/b.h,0,1);
    paintFx();
  };
  fxPoint.onpointerup=fxPoint.onpointercancel=fxPoint.onlostpointercapture=()=>{
    if(fxMoving){finishFxPoint();commit();}
  };
  fxPoint.onkeydown=e=>{
    if(['Enter','Escape',' '].includes(e.key)){
      e.stopPropagation();e.preventDefault();finishFxPoint();commit();return;
    }
    if(!e.key.startsWith('Arrow'))return;
    e.preventDefault();
    const key=['ArrowUp','ArrowDown'].includes(e.key)?'y':'x';
    fxMoving[key]=clamp(fxMoving[key]+(['ArrowUp','ArrowLeft'].includes(e.key)?-.01:.01),0,1);
    paintFx();commit('fxPoint');
  };
  fxPoint.onblur=finishFxPoint;
  // The displayed SVGs and exported paths use the same page units. Track the
  // actual fitted image, not the outer panel, when panning, cutting or zooming.
  let artImage,frames=new Map();
  function syncLettering(){
    const next=new Map();
    boxes.forEach((box,i)=>{
      const slot=at(i),image=full?artImage:box.image;
      if(slot.id&&!image)return;
      const {x,y,w,h}=image||box;
      const cell=full&&artImage?{x:0,y:0,w:WIDTH,h:height}:box;
      if(w&&h)next.set(box.panel,{id:slot.id,flip:slot.flip,x,y,w,h,pageW:WIDTH,pageH:height,cell,paperAspect});
    });
    let changed=false;
    for(const b of balloons.data()){
      const a=frames.get(b.panel),z=next.get(b.panel);
      if(!a||!z||a.id!==z.id)continue;
      if(a.x===z.x&&a.y===z.y&&a.w===z.w&&a.h===z.h&&a.pageW===WIDTH&&a.pageH===height&&a.flip===z.flip)continue;
      // A cover crop may move outside the paper. On aspect changes anchor to
      // the panel instead, scaling type uniformly by its short side.
      const resize=a.paperAspect!==z.paperAspect,from=resize?a.cell:a,to=resize?z.cell:z;
      for(const [x,y] of [['x','y'],['tx','ty']]){
        const u=(b[x]*a.pageW-from.x)/from.w,v=(b[y]*a.pageH-from.y)/from.h;
        b[x]=(to.x+(a.flip===z.flip?u:1-u)*to.w)/WIDTH;
        b[y]=(to.y+v*to.h)/height;
      }
      const scale=resize?Math.min(to.w,to.h)/Math.min(from.w,from.h):Math.min(z.w/a.w,z.h/a.h);
      for(const prop of ['w','h','size','border'])b[prop]*=scale;
      changed=true;
    }
    frames=next;
    if(changed)balloons.refresh();
  }
  // The canvas, guide handles and lettering occupy the same page box. A view
  // change never touches a slot's crop, image resolution or undo snapshot.
  const viewport=$('mangaViewport'),zoomOut=$('mangaZoomOut'),zoomIn=$('mangaZoomIn');
  const zoomReset=$('mangaZoomReset'),focusButton=$('mangaFocusCell');
  let viewZoom=1,focusedPanel=null,focusMotion;
  function viewArea(){
    const rect=viewport.getBoundingClientRect(),css=getComputedStyle(viewport);
    const left=parseFloat(css.paddingLeft),top=parseFloat(css.paddingTop);
    const w=viewport.clientWidth-left-parseFloat(css.paddingRight);
    const h=viewport.clientHeight-top-parseFloat(css.paddingBottom);
    return {w,h,x:rect.left+left+w/2,y:rect.top+top+h/2};
  }
  function updateFocusButton(){
    const focused=focusedPanel===slots[active].key;
    if(focusButton.getAttribute('aria-pressed')!==String(focused)){
      focusButton.setAttribute('aria-pressed',String(focused));
      focusButton.textContent=focused?'还原整页':'🔍 放大此格';
    }
    for(const btn of guides.querySelectorAll('[data-enlarge]')){
      const restore=focused&&(full||+btn.parentElement.dataset.actions===active);
      if(btn.getAttribute('aria-pressed')===String(restore))continue;
      btn.textContent=restore?'还原':'🔍 放大';
      btn.title=restore?'还原整页':'放大此格';
      btn.setAttribute('aria-pressed',String(restore));
    }
  }
  let viewWheel;
  function cancelViewWheel(){
    if(viewWheel)cancelAnimationFrame(viewWheel.frame);
    viewWheel=null;
  }
  function setViewZoom(scale,panel=null){
    cancelViewWheel();
    focusMotion?.cancel();
    focusedPanel=panel;
    viewZoom=clamp(scale,.5,2.6);
    page.toggleAttribute('data-focused',panel!==null);
    page.style.setProperty('--view-zoom',viewZoom);
    zoomReset.textContent=Math.round(viewZoom*100)+'%';
    zoomOut.disabled=viewZoom===.5;
    zoomIn.disabled=viewZoom===2.6;
    updateFocusButton();
  }
  function resetView(){
    setViewZoom(1);
    viewport.scrollTo(0,0);
  }
  function zoomAt(scale,{x,y}){
    const before=canvas.getBoundingClientRect();
    const u=(x-before.left)/before.width,v=(y-before.top)/before.height;
    setViewZoom(scale);
    const after=canvas.getBoundingClientRect();
    viewport.scrollBy(after.left+u*after.width-x,after.top+v*after.height-y);
  }
  function toggleFocus(){
    const box=boxes[active];
    if(focusedPanel===box.panel)return resetView();
    const before=canvas.getBoundingClientRect();
    const area=viewArea(),fit=Math.min(area.w/WIDTH,area.h/height);
    const target=Math.min(area.w/box.w,area.h/box.h)/fit;
    setViewZoom(boxes.length===1?Math.max(1.5,target):target,box.panel);
    const rect=canvas.getBoundingClientRect(),center=viewArea();
    viewport.scrollBy(rect.left+(box.x+box.w/2)*rect.width/WIDTH-center.x,
      rect.top+(box.y+box.h/2)*rect.height/height-center.y);
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    // Commit the exact scroll position first. The short transition is cosmetic:
    // a second click, Escape or wheel movement can interrupt it immediately.
    const after=canvas.getBoundingClientRect();
    const dx=before.left-after.left+(before.width-after.width)/2;
    const dy=before.top-after.top+(before.height-after.height)/2;
    focusMotion=page.animate([{transform:'translate('+dx+'px,'+dy+'px) scale('+before.width/after.width+')'},
      {transform:'none'}],{duration:180,easing:'ease-out'});
  }
  zoomReset.onclick=resetView;
  zoomOut.onclick=()=>zoomAt(viewZoom-.1,viewArea());
  zoomIn.onclick=()=>zoomAt(viewZoom+.1,viewArea());
  focusButton.onclick=toggleFocus;
  function setPaperAspect(ratio){
    if(ratio===paperAspect)return;
    paperAspect=ratio;
    render();commit();
  }
  for(const grip of page.querySelectorAll('[data-page-resize]')){
    const axes=grip.dataset.pageResize;
    let resize;
    grip.onpointerdown=e=>{
      e.stopPropagation();
      if(resize||drag||e.button!==0||!e.isPrimary&&e.isTrusted)return;
      e.preventDefault();page.focus({preventScroll:true});
      const {width,height}=canvas.getBoundingClientRect();
      resize={id:e.pointerId,x:e.clientX,y:e.clientY,width,height,session,start:paperAspect,ratio:paperAspect};
      if(e.isTrusted)grip.setPointerCapture(e.pointerId);
    };
    grip.onpointermove=e=>{
      if(!resize||resize.id!==e.pointerId)return;
      e.stopPropagation();
      const dx=axes.includes('x')?e.clientX-resize.x:0,dy=axes.includes('y')?e.clientY-resize.y:0;
      // The fitted page grows on either side of its centre, so measure deltas
      // against the original screen rectangle rather than each new layout.
      resize.ratio=dx||dy?clamp(Math.max(1,resize.width+2*dx)/Math.max(1,resize.height+2*dy),.125,4):resize.start;
      if(resize.frame)return;
      resize.frame=requestAnimationFrame(()=>{
        resize.frame=null;
        if(resize.session!==session||paperAspect===resize.ratio)return;
        resize.previewed=true;
        paperAspect=resize.ratio;
        layout();
        // Rasterise only the visible resolution while dragging. The final
        // render and PNG export both use the full page dimensions.
        const pixels=Math.max(viewport.clientWidth,viewport.clientHeight)*devicePixelRatio*viewZoom;
        paint(canvas,Math.min(1,pixels/Math.max(...dimensions(1))));
        renderGuides();markCell(active);updateStatus();previewResolution();
      });
    };
    grip.onpointerup=grip.onpointercancel=grip.onlostpointercapture=e=>{
      if(!resize||resize.id!==e.pointerId)return;
      const {frame,ratio,start,session:token,previewed}=resize;
      resize=null;cancelAnimationFrame(frame);
      if(token!==session||!previewed&&ratio===start)return;
      paperAspect=e.type==='pointercancel'?start:ratio;
      render();commit();
    };
    grip.ondblclick=e=>{e.stopPropagation();setPaperAspect(null);};
    grip.onkeydown=e=>{
      const dir={ArrowRight:1,ArrowLeft:-1,ArrowDown:-1,ArrowUp:1}[e.key];
      if(!dir)return;
      e.preventDefault();
      setPaperAspect(clamp(WIDTH/height*Math.pow(1.025,dir),.125,4));
    };
  }
  viewport.addEventListener('wheel',event=>{
    if(event.shiftKey&&!event.ctrlKey&&at(active).id){
      event.preventDefault();event.stopPropagation();
      return zoomCell(event);
    }
    if(!event.ctrlKey)return;
    event.preventDefault();event.stopPropagation();
    const pixels=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?viewport.clientHeight:1);
    // Fold all deltas before measuring the canvas and restoring the cursor anchor.
    viewWheel??={scale:viewZoom,frame:requestAnimationFrame(()=>zoomAt(viewWheel.scale,viewWheel))};
    viewWheel.x=event.clientX;viewWheel.y=event.clientY;
    viewWheel.scale=clamp(viewWheel.scale*Math.exp(clamp(-pixels*.002,-.25,.25)),.5,2.6);
  },{passive:false,capture:true});
  // The overlay fills the canvas by percentage. Only screen-space blur needs
  // the CSS-pixel scale; resizing must never write into the undo history.
  const canvasResize=new ResizeObserver(entries=>{
    if(entries.some(entry=>entry.target===railList))revealPage();
    const imgRect=canvas.getBoundingClientRect();
    if(imgRect.width)page.style.setProperty('--bubble-filter','blur('+6*imgRect.width/WIDTH+'px)');
  });
  const story=$('mangaStory'),quote=$('mangaQuote'),line=$('mangaLine'),roster=$('mangaCastRoster');
  const fields={Description:'description',Positive:'positive',Negative:'negative'};
  const rolePicker=$('mangaActor'),locationPicker=$('mangaAt');
  const sceneFor=i=>workflowActive&&workflow.id===projectId&&slots[i]?.sceneId?workflow.scenes.find(s=>s.id===slots[i].sceneId):null;
  const slotLine=(items,key)=>{
    const lines=items.filter(b=>b.panel===key&&b.kind!=='sfx');
    return lines.find(b=>b.text.trim())||lines[0];
  };
  const mainLine=i=>slotLine(balloons.data(),slots[i].key);
  const focusedLine=()=>balloons.selected()?.panel===slots[active].key?balloons.selected():mainLine(active);
  const noteRow=$('mangaLineNote'),noteInput=$('mangaLineSubtext');
  let noted;
  function syncLine(){
    const b=focusedLine(),text=b?.text||'';
    if(line.value!==text)line.value=text;
    noted=b?.subtext?b:balloons.data().find(item=>item.panel===slots[active].key&&item.subtext);
    noteRow.hidden=!noted;
    const value=noted?.subtext||'';
    if(noteInput.value!==value)noteInput.value=value;
    if(noted)noteRow.title='小注所属气泡：'+noted.text;
  }
  noteInput.onfocus=()=>{if(noted!==focusedLine())balloons.select(noted);};
  noteInput.oninput=()=>{
    if(!noteInput.value)noteInput.blur();
    balloons.editText(noted,'subtext',noteInput.value);
  };
  $('mangaLineClear').onclick=()=>balloons.editText(noted,'subtext','',true);
  function newLine(i,text='',subtext=''){
    const box=boxes[i],rtl=$('mangaOrder').value==='rtl';
    const w=Math.min(238,box.w*.56),h=Math.min(142,box.h*.29);
    const x=box.x+box.w*(rtl ? .64 : .36),y=box.y+box.h*.31;
    return {...balloons.balloon('round'),panel:box.panel,text,subtext,w,h,size:32,border:3,
      x:x/WIDTH,y:y/height,tx:(x+(rtl?-1:1)*w*.64)/WIDTH,ty:(y+h*.86)/height,tail:'free'};
  }
  function frameRatio(box,slot,width,total){
    const area=slot.bleed?bounds(bleedPoly(box,{width,total,margin:+$('mangaMargin').value})):box;
    return area.w/area.h;
  }
  function frameSize(i){
    const ratio=full?WIDTH/height:frameRatio(boxes[i],slots[i],WIDTH,height);
    return mangaResolutionFor(ratio,resolutionState());
  }
  const blueprint=$('mangaBlueprint'),strengthsUI=[...document.getElementsByName('mangaBlueprintStrength')];
  function guideUI(){
    for(const el of strengthsUI)el.disabled=!blueprint.checked;
    $('mangaGuideInfo').textContent=(blueprint.checked?'已开启格线引导（图生图计点）':'纯文生图 · 自由构图')+
      '；需 100% 像素级高清分格请切「🧩 分镜漫画」逐格生成。';
  }
  for(const input of [blueprint,...strengthsUI])input.onchange=()=>{
    guideUI();commit();void estimatePage();
  };
  function buildMangaBlueprintDataUrl({width,height:h}){
    const sheet=document.createElement('canvas');
    sheet.width=width;sheet.height=h;
    const ctx=sheet.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,width,h);
    ctx.setTransform(width/WIDTH,0,0,h/height,0,0);
    ctx.strokeStyle='#000';ctx.lineJoin='round';
    // Stroke *inside* each clipped polygon: even a narrow gutter stays white.
    ctx.lineWidth=2*Math.max(3,+$('mangaBorder').value,2*WIDTH/width);
    for(const {poly} of boxes){
      ctx.save();ctx.beginPath();
      for(const point of poly)ctx.lineTo(...point);
      ctx.closePath();ctx.clip();ctx.fill();ctx.stroke();ctx.restore();
    }
    return sheet.toDataURL('image/png');
  }
  // The centroid of a clipped panel stays inside the cut even for triangular cells.
  function panelCenter({poly}){
    let area=0,cx=0,cy=0;
    poly.forEach(([x,y],i)=>{
      const [u,v]=poly[(i+1)%poly.length],cross=x*v-y*u;
      area+=cross;cx+=(x+u)*cross;cy+=(y+v)*cross;
    });
    return {x:cx/(3*area*WIDTH),y:cy/(3*area*height)};
  }
  function panelPosition(box){
    const {x,y}=panelCenter(box);
    if(box.w>WIDTH*.85&&boxes.length>=4&&boxes.every(b=>b.w>WIDTH*.85))
      return y<.21?'top':y<.44?'upper-middle':y<.56?'middle':y<.79?'lower-middle':'bottom';
    const row=y<.36?'top':y>.64?'bottom':'middle',col=x<.36?'left':x>.64?'right':'';
    return col?(box.h>height*.85?col:row+'-'+col):row;
  }
  function describeMangaLayoutPrompt(boxes,order){
    const n=boxes.length;
    const rows=new Set(boxes.map(b=>Math.round(b.y))).size;
    const cols=new Set(boxes.map(b=>Math.round(b.x))).size;
    let layout;
    if(n===1)layout='single splash panel';
    else if(boxes.some(b=>cellContext(b).diagonal))layout='dynamic manga page with diagonal angled panel borders, '+n+' panels';
    else if(cols===1)layout=n===3?'three stacked wide horizontal panels':
      (n===4?'4koma, ':'')+n+' stacked horizontal panels in a single vertical column';
    else if(rows===1)layout=n+' side-by-side vertical panels in one row';
    else if(rows*cols===n)layout=cols+'x'+rows+' grid layout, '+(n===4?'four':n)+' rectangular panels';
    else layout='asymmetric comic layout, '+n+' panels of varying sizes';
    const flow=readingMap?'custom reading order: '+boxes.map((b,i)=>(i+1)+' '+panelPosition(b)).join(' then '):
      (order==='rtl'?'right-to-left':'left-to-right')+' reading order';
    return n+'-panel manga page, '+layout+', clean black panel borders and white gutters, '+flow;
  }
  function panelInfo(i){
    const {description,positive,negative}=slots[i],b=mainLine(i);
    return {description,positive,negative,positions:slots[i].positions,text:b?.text||'',subtext:b?.subtext||''};
  }
  // A scripted costume change belongs to the named actor in this panel only.
  const changesOutfit=(i,name)=>slots[i].outfitChanges?.includes(name);
  function castBible(i,state=cast,panels=slots,whole=full){
    const changed=name=>whole?panels.some(s=>s.outfitChanges?.includes(name)):panels[i].outfitChanges?.includes(name);
    const {style,roles,lock_style,lock_identity,lock_outfit}=state;
    return {lock_style,lock_identity,lock_outfit,unified_style:style.positive,unified_negative:style.negative,
      actors:roles.map(({name,identity_tags,outfit_tags,negative_tags,lock_outfit})=>
        ({name,identity_tags,outfit_tags,negative_tags,lock_outfit:lock_outfit&&
          (i===undefined||!changed(name))}))};
  }
  const jobBible=(job,i)=>castBible(i,job.cast,job.work.slots,job.work.full);
  const hasBookImage=id=>!!id&&(art?.id===id||slots.some(s=>s.id===id)||
    bookPages.some(p=>p&&(p.art?.id===id||p.slots.some(s=>s.id===id))));
  const liveBoardImageId=()=>slots.find(s=>s.id)?.id||art?.id||previousPageImageId()||
    bookPages.reduce((id,p)=>id||(p&&lastImage(p)),null);
  // Keep only prompt/recipe fields in the book. Never serialize an image, a
  // paid reference payload or unrelated editor settings into the undo stack.
  function boardSource(id,data){
    const prompt=composePromptCores(archivedPromptDraft(data.snapshot));
    const {positive,negative,characters,seed}=prompt;
    return {id,title:data.title||'',prompt:{positive,negative,seed,...sourceParams(prompt),
      characters:characters.map(({name,positive,negative,centers})=>({name,positive,negative,centers}))}};
  }
  const sourceWords=({positive,negative,characters})=>({positive,negative,characters});
  function liveSourceImage(){
    if(boundImage&&hasBookImage(boundImage.id))return boundImage;
    const id=liveBoardImageId(),data=id&&photoPrompts.get(id);
    return data?boardSource(id,data):null;
  }
  function syncSourceLabel(){
    board.dataset.sourceImage=boundImage?.id||'';
    $('mangaLockDraft').textContent=pinnedAnchor?'重新提取外挂图词条':boundImage?'锁定当前原图':'锁定当前画稿';
  }
  function bindBoardSource(id,data,forceCast=false){
    boundImage=id&&data?boardSource(id,data):null;
    syncSourceLabel();
    if(pinnedAnchor)forceCast=false;
    if(!id||!data){
      bookDefaults={...sourceParams(draft),seed:randomSeed()};
      if(forceCast){
        if(cast.autoStyle)cast.style={positive:'',negative:''};
        if(cast.autoRoles)cast.roles=[];
        renderCast();
      }
      return;
    }
    const seedVal=boundImage.prompt.seed!=null&&String(boundImage.prompt.seed).trim()!==''?Number(boundImage.prompt.seed):randomSeed();
    bookDefaults={...sourceParams(boundImage.prompt),seed:seedVal};
    if(forceCast){
      const next=mangaSourceCast(boundImage.prompt);
      const roles=next.roles.filter(c=>c.identity_tags||c.outfit_tags);
      if(cast.autoStyle||!cast.style.positive&&!cast.style.negative){cast.style=next.style;cast.autoStyle=true;}
      if(cast.autoRoles||!cast.roles.length||cast.roles.every(c=>/^角色\s*\d+$/.test(c.name)&&!c.identity_tags&&!c.outfit_tags&&!c.negative_tags)){
        cast.roles=roles;cast.autoRoles=true;
      }
      renderCast();
    }else if(pinnedAnchor&&!cast.lock_identity&&cast.lock_outfit){
      // Clothing-only borrowing follows the actors of the new scene, not A's names.
      useBorrowedCast('lock_identity');
      renderCast();
    }
  }
  function detachRemovedSource(){
    if(!boundImage||hasBookImage(boundImage.id))return;
    const id=liveBoardImageId();
    bindBoardSource(id,photoPrompts.get(id),true);
  }
  function sourceContext(){
    const context={prompt_detail_mode:checkedValue(detailModes),director_style:checkedValue(directorStyles),
      reading_order:orderSelect.value},src=liveSourceImage();
    if(src){
      context.source_image_id=src.id;
      context.source_prompt=sourceWords(src.prompt);
    }
    if(pinnedAnchor)context.anchor_source={image_id:pinnedAnchor.id,...sourceWords(pinnedAnchor.prompt),
      borrow_style:cast.lock_style,borrow_identity:cast.lock_identity,borrow_outfit:cast.lock_outfit};
    if(bookIndex){
      const prev=previousPage();
      const lines=prev.bubbles.filter(b=>b.kind!=='sfx'&&b.text.trim());
      const last=prev.slots.findLast(s=>s.id||s.description||s.positive||lines.some(b=>b.panel===s.key))||prev.slots.at(-1);
      context.prev_page_context={
        page_number:bookIndex,story:prev.story,summary:prev.slots.map(s=>s.description).filter(Boolean).join(' → '),
        last_panel:{summary:last.description,dialogue:lines.filter(b=>b.panel===last.key).map(b=>b.text).join(' / '),
          positive:last.positive,negative:last.negative,image_id:lastImage(prev),
          characters:(last.characters||[]).map(c=>composeCoreOwner(c))}
      };
    }
    return context;
  }
  function panelActors(i,slot=slots[i],actorsState=cast,borrowing=!!pinnedAnchor){
    const cast=actorsState;
    const existing=slot?.characters;
    if(!cast.roles.length)return existing;
    if(!cast.lock_identity&&!cast.lock_outfit)return existing||[];
    const actors=cast.roles,available=new Set(actors);
    const matched=(existing||[]).map(role=>{
      const actor=actors.find(a=>available.has(a)&&a.name===role.name);
      available.delete(actor);
      return {actor,role};
    });
    for(const actor of available){
      const entry=matched.find(({actor,role})=>!actor&&(borrowing||!role.name||/^角色\s*\d+$/.test(role.name)));
      if(entry)entry.actor=actor;
      else matched.push({actor});
    }
    return matched.map(({role,actor})=>{
      if(!actor)return role;
      const outfit=cast.lock_outfit&&actor.lock_outfit&&!slot.outfitChanges?.includes(actor.name);
      const fixed=joinPrompts(cast.lock_identity?actor.identity_tags:'',outfit?actor.outfit_tags:'');
      const base=role||newPromptCharacter(actor.name);
      if(!role&&actor.centers)base.centers=actor.centers;
      const colors=new Set(coreAtoms(fixed).map(tag=>castColour.exec(tag)?.[1]).filter(Boolean));
      const oldOutfit=new Set(sendTagLeaves(actor.outfit_tags).map(t=>t.key));
      const positive=mangaMergeTags(fixed,base.positive,key=>
        (borrowing&&cast.lock_identity&&actor.identity_tags&&mangaTagRules.identity.test(key))||
        colors.has(castColour.exec(key)?.[1])||
        (outfit&&actor.outfit_tags?mangaOutfitKey(key):oldOutfit.has(key)));
      const avoid=outfit?actor.negative_tags:renderSendTags(sendTagLeaves(actor.negative_tags).filter(t=>!mangaOutfitKey(t.key)));
      const negative=cast.lock_identity?mangaMergeTags(avoid,base.negative):base.negative;
      return {...base,name:actor.name,positive,negative};
    });
  }
  const detailModes=[...document.getElementsByName('mangaPromptDetailMode')];
  const resolutionModes=[...document.getElementsByName('mangaResolutionMode')];
  const resPreset=$('mangaResPreset'),resWidth=$('mangaResWidth'),resHeight=$('mangaResHeight');
  const saver=$('mangaSaver'),matchResolution=$('mangaMatchResolution');
  const directorStyles=[...document.getElementsByName('mangaDirectorStyle')];
  const seedModes=[...document.getElementsByName('mangaSeedMode')];
  const refTypes=[...document.getElementsByName('mangaReferenceType')];
  const strengths=[...document.getElementsByName('mangaReferenceStrength')];
  const keepParams=$('mangaUseSourceParams'),fillReference=$('mangaAutoFillReference');
  const autoAudit=$('mangaAutoAudit'),auditRetries=$('mangaAuditRetries'),auditResults=$('mangaAuditResults');
  const redrawLimit=()=>autoAudit.checked?Number(auditRetries.value):0;
  const auditCost=price=>redrawLimit()?' · 重画最多 +'+price*redrawLimit()+' 点 · AI 另计':'';
  const refLabels={style:'画风参考',character:'角色参考','character&style':'双参考'};
  const castToggle=$('mangaCastToggle'),badge=$('mangaConsistencyBadge');
  const sourceParams=({model,sampler,scale,cfg_rescale,noise_schedule})=>({model,sampler,scale,cfg_rescale,noise_schedule});
  const randomSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
  const checkedValue=inputs=>inputs.find(input=>input.checked).value;
  let bookDefaults;
  function resolutionState(){
    return {mode:checkedValue(resolutionModes),preset:resPreset.value,
      width:mangaAlignSide(+resWidth.value),height:mangaAlignSide(+resHeight.value)};
  }
  function syncResolution(mode){
    for(const input of resolutionModes)input.checked=input.value===mode;
    saver.checked=mode==='auto';
    resPreset.hidden=mode!=='preset';
    $('mangaResCustom').hidden=mode!=='custom';
    matchResolution.hidden=resPreset.hidden&&$('mangaResCustom').hidden;
  }
  function consistencyState(){
    return {resolution:resolutionState(),
      promptDetailMode:checkedValue(detailModes),directorStyle:checkedValue(directorStyles),seedMode:checkedValue(seedModes),
      reference:checkedValue(refTypes),strength:Number(checkedValue(strengths)),
      uniform:keepParams.checked,base:bookDefaults,autoAudit:autoAudit.checked,retries:Number(auditRetries.value)};
  }
  function restoreConsistency(saved,legacySaver=true){
    referencePaused=false;
    const resolution=saved?.resolution;
    resWidth.value=resolution?.width??832;
    resHeight.value=resolution?.height??1216;
    resPreset.value=resolution?.preset??resPreset.options[0].value;
    syncResolution(resolution?.mode??(legacySaver?'auto':'hd'));
    // A blank/imported book with no seed yet still needs one stable starting point.
    bookDefaults=saved?.base||{...sourceParams(boundImage?.prompt||draft),seed:randomSeed()};
    for(const el of detailModes)el.checked=el.value===(saved?.promptDetailMode??'rich_nl');
    for(const el of directorStyles)el.checked=el.value===(saved?.directorStyle??'master');
    for(const el of seedModes)el.checked=el.value===(saved?.seedMode||'random');
    for(const el of refTypes)el.checked=el.value===(saved?.reference||'off');
    for(const el of strengths)el.checked=Number(el.value)===(saved?.strength??.8);
    keepParams.checked=saved?.uniform!==false;
    autoAudit.checked=saved?.autoAudit===true;
    auditRetries.value=saved?.retries===2?'2':'1';
  }
  function referenceAnchor(){
    return pinnedAnchor?.id||slots.find(s=>s.id)?.id||previousPageImageId()||(boundImage&&hasBookImage(boundImage.id)?boundImage.id:null)||art.id;
  }
  const auditAnchor=()=>pinnedAnchor?.id||liveSourceImage()?.id||referenceAnchor();
  // No borrowing switch opts into a paid reference. Once enabled, its type
  // follows the selected features; there is no clothes-only reference type.
  let referencePaused=false;
  function matchReference(){
    if(!pinnedAnchor){referencePaused=false;return;}
    if(!referencePaused&&checkedValue(refTypes)==='off')return;
    const type=cast.lock_style?(cast.lock_identity?'character&style':'style'):cast.lock_identity?'character':'off';
    referencePaused=type==='off';
    refTypes.find(el=>el.value===type).checked=true;
  }
  function syncConsistency(){
    matchReference();
    const {promptDetailMode,directorStyle,seedMode,reference,uniform}=consistencyState(),precise=reference!=='off';
    auditRetries.disabled=!autoAudit.checked;
    fillReference.checked=precise;
    for(const el of strengths)el.disabled=!precise;
    const tags=[['画风',cast.lock_style],['角色',cast.lock_identity],['衣服',cast.lock_outfit]]
      .map(([name,enabled])=>name+(enabled?'✓':'–'));
    tags.push(promptDetailMode==='compact'?'精简词':'V5自然语言');
    tags.push({random:'随机',same:'同种子',step:'种子 +1'}[seedMode]);
    if(precise)tags.push(refLabels[reference]);
    if(uniform)tags.push('同参');
    tags.push({master:'综合镜头',toriyama:'空间动作',murata:'透视冲击',inoue:'重量留白',fujimoto:'胶片跳切'}[directorStyle]);
    if(autoAudit.checked)tags.push('🛡 质检');
    const summary=tags.join(' · ');
    if(badge.title!==summary){
      badge.title=summary;
      badge.setAttribute('aria-label','调整画风与一致方案： · '+summary);
      badge.replaceChildren(...tags.map(text=>{
        const chip=document.createElement('span');
        chip.textContent=text;
        chip.toggleAttribute('data-off',text.endsWith('–'));
        return chip;
      }));
    }
    $('mangaReferenceCost').textContent=referencePaused?'已暂停 · 勾选画风或角色时恢复精确参考':
      !precise?'不加点，按需要再开':!referenceAnchor()?'请先放入一张图，或关闭精确参考':
      '参考'+(pinnedAnchor?'外挂图 · 随勾选项联动':slots[0]?.id?'本页首格':slots.find(s=>s.id)?.id?'本页已放图':previousPageImageId()?'上页末格':'原图');
    syncAnchorCard();
  }
  function changeConsistency(){
    void estimatePage();commit();
  }
  for(const el of [...detailModes,...directorStyles])el.onchange=()=>commit();
  for(const el of [...seedModes,...refTypes,...strengths,keepParams,autoAudit,auditRetries])el.onchange=changeConsistency;
  refTypes.find(el=>el.value==='off').onclick=()=>{
    if(referencePaused){referencePaused=false;changeConsistency();}
  };
  fillReference.onchange=()=>{
    const value=fillReference.checked?'character':'off';
    refTypes.find(el=>el.value===value).checked=true;changeConsistency();
  };
  async function generationRecipe(){
    const state=consistencyState(),anchor=referenceAnchor();
    if(state.reference!=='off'&&!anchor)throw Error('请先放入一张图，或关闭精确参考');
    const first=bookIndex?bookPages[0]:{slots,art};
    const firstId=first.slots[0]?.id||first.slots.find(s=>s.id)?.id||first.art?.id||anchor;
    const src=pinnedAnchor||liveSourceImage(),base=src?.prompt;
    const hasSeed=source=>source?.seed!=null&&String(source.seed).trim()!=='';
    let firstPrompt;
    if(firstId&&firstId!==src?.id&&(!base&&state.uniform||!hasSeed(base)&&state.seedMode!=='random')){
      firstPrompt=(photoPrompts.get(firstId)||await cachedGalleryImage(firstId)).snapshot;
    }
    const params=state.uniform?sourceParams(base||firstPrompt||state.base):{};
    if(full&&state.uniform&&!params.model.startsWith('nai-diffusion-5-'))params.model='nai-diffusion-5-full';
    const seed=Number(hasSeed(base)?base.seed:hasSeed(firstPrompt)?firstPrompt.seed:state.base.seed);
    return {...state,anchor,params,seed,offset:pagePanelOffset()};
  }
  function priceSpec(i,recipe,refs=[]){
    // An empty list deliberately suppresses paid references from the main editor.
    const item={...frameSize(i),economy:$('mangaSaver').checked,sourceParams:recipe.params,precise_references:refs};
    if(full&&blueprint.checked)item.image_edit={mode:'img2img',strength:Number(checkedValue(strengthsUI)),noise:.15};
    if(projectId)item.sceneId=slots[i].sceneId;
    const src=liveSourceImage()||pinnedAnchor;
    if(src)item.sourceImageId=src.id;
    return item;
  }
  // Map local multi-actor blocking into a horizontal cross-section, never the
  // bounding rectangle: on a diagonal that would put faces in the next panel.
  function locateRole(box,point){
    const y=box.y+clamp(point.y,.08,.92)*box.h,xs=[];
    box.poly.forEach(([x1,y1],i)=>{
      const [x2,y2]=box.poly[(i+1)%box.poly.length];
      if((y1>y)!==(y2>y))xs.push(x1+(x2-x1)*(y-y1)/(y2-y1));
    });
    const left=Math.min(...xs),right=Math.max(...xs);
    return {x:(left+clamp(point.x,.08,.92)*(right-left))/WIDTH,y:y/height};
  }
  function compilePage(item){
    const positive=[describeMangaLayoutPrompt(boxes,$('mangaOrder').value)],negative=new Set();
    const castSlots=castBible().actors,appearances=[];
    const options=mangaOptions();
    if($('mangaAssistEnabled').checked){
      const style=!(cast.lock_style&&cast.style.positive)&&mangaLooks[options.style];
      if(style){positive.push(style[1]);negative.add(style[2]);}
      positive.push(mangaSpaceTags[options.safe_space]);
    }
    positive.push($('mangaBlankBubbles').checked?'empty speech bubbles, no text':'no text');
    negative.add(mangaStrategyTerms({strategy:'blank'}).negative);
    // A previous manga PNG can carry the layout of an entirely different page.
    // Strip structural tags from the request copy, not the saved script or artwork.
    const oldLayout=key=>/^(?:\d+[ -]?koma|\d+x\d+ grid layout|(?:left-to-right|right-to-left) reading order|(?:empty |blank )?speech bubbles?|panel \d+\b|regular grid|splash page)/.test(key)||
      /^(?:\d+|two|three|four|multiple|dynamic|regular|multi)\b.*\bpanels?\b/.test(key);
    const sceneOnly=(words,hasRoles)=>renderSendTags(sendTagLeaves(words).filter(({key})=>
      !oldLayout(key)&&(!hasRoles||/^(?:\d+\+?|multiple) ?(?:girls?|boys?|others?|women|men)$/.test(key)||
      !mangaTagRules.identity.test(key)&&!mangaOutfitKey(key))));
    slots.forEach((slot,i)=>{
      const box=boxes[i],panel=panelInfo(i),roles=panelActors(i)||[];
      const points=roles.map((r,j)=>slot.positions[j]?gridCenter(slot.positions[j]):r.centers?.[0]);
      const overlap=new Set(points.map(p=>p&&p.x+':'+p.y)).size<roles.length;
      roles.forEach((role,j)=>{
        const {name,positive,negative}=composeCoreOwner(role);
        const local=overlap||!points[j]?{x:(j+.5)/roles.length,y:.5}:points[j];
        const center=roles.length===1?panelCenter(box):locateRole(box,local);
        const actor=castSlots.find(a=>a.name===name);
        const lock=actor&&{...actor,lock_outfit:actor.lock_outfit&&!changesOutfit(i,name)};
        appearances.push({role:{...newPromptCharacter(name),positive,negative,centers:[center]},lock});
      });
      if(pinnedAnchor&&cast.lock_style&&cast.style.positive)
        panel.positive=renderSendTags(sendTagLeaves(panel.positive).filter(t=>!mangaTagRules.style.test(t.key)));
      if(cast.lock_style)for(const side of ['positive','negative'])
        panel[side]=variableWithoutCore(panel[side],cast.style[side]);
      const words=sceneOnly(panel.positive,roles.length)||panel.description;
      const label='panel '+(i+1)+' ('+panelPosition(box)+')';
      positive.push(words?label+': '+words:label);
      if(panel.negative)negative.add(panel.negative);
    });
    // Each shot keeps its own action and outfit. Only identical captions may
    // share multiple centers when the page would exceed the V5 slot budget.
    if(appearances.length>22){
      const unique=new Map();
      for(const entry of appearances){
        const {name,positive,negative,centers}=entry.role;
        const key=JSON.stringify([name,positive,negative,entry.lock?.lock_outfit]);
        if(unique.has(key))unique.get(key).role.centers.push(...centers);
        else unique.set(key,entry);
      }
      if(unique.size>22)throw Error('整页超过 V5 的 22 个独立角色镜头，请拆页或切换为逐格生成');
      appearances.splice(0,appearances.length,...unique.values());
    }
    item.characters=appearances.map(a=>a.role);
    item.cast_bible.actors=appearances.map(a=>a.lock).filter(Boolean);
    item.positions=[];
    item.positive=sceneOnly($('mangaPagePositive').value||story.value.trim(),appearances.length);
    item.negative=$('mangaPageNegative').value;
    item.fullPage={positive:positive.filter(Boolean).join(', '),negative:[...negative].filter(Boolean).join(', ')};
    if(item.image_edit)item.blueprint=buildMangaBlueprintDataUrl(item);
  }
  function spec(i){
    const slot=slots[i],{recipe}=estimate;
    const panelSeed=recipe.seedMode==='random'?randomSeed():
      (recipe.seed+(recipe.seedMode==='step'?recipe.offset+i:0))>>>0;
    const item={...priceSpec(i,recipe),panelSeed,title:DeskI18n.translate(full?'漫画 · '+layoutName():'漫画 · 格 '+(i+1)),
      positions:slot.positions,positive:slot.positive||slot.description,negative:slot.negative,diagonal:cellContext(boxes[i]).diagonal};
    item.cast_bible=castBible(i);
    if(full)compilePage(item);
    else item.characters=panelActors(i);
    if(cast.lock_style)for(const side of ['positive','negative']){
      if(cast.style[side])item[side]=mangaMergeTags(cast.style[side],item[side],
        key=>side==='positive'&&mangaTagRules.style.test(key));
    }
    return item;
  }
  const indices=()=>full?[0]:boxes.map((_,i)=>i);
  let estimate,quoteTimer;
  function previewResolution(){
    ++quoteSerial;
    if(estimate)clearQuote();
    showPrice();
    clearTimeout(quoteTimer);
    quoteTimer=setTimeout(estimatePage,160);
  }
  function clearQuote(){
    estimate=null;updateFillControls();showAudits();
    $('mangaRun').disabled=$('mangaGenerate').disabled=$('mangaRedraw').disabled=true;
    quote.textContent='正在估算…';
  }
  async function estimatePage(){
    clearTimeout(quoteTimer);
    const id=++quoteSerial;
    clearQuote();showPrice();
    try{
      const recipe=await generationRecipe();
      if(id!==quoteSerial||!dialog.open)return;
      // Quote one selected reference at the active channel's rate, without importing
      // pixels into recent images. Only prepareGeneration resolves the gallery image.
      const refs=recipe.reference==='off'?[]:[{id:recipe.anchor,type:recipe.reference,name:'',
        strength:recipe.strength,fidelity:1,enabled:true,prefer_same_outfit:false}];
      const {prices,total}=await quoteMangaBoard(indices().map(i=>({...priceSpec(i,recipe,refs),fullPage:full})));
      if(id!==quoteSerial||!dialog.open)return;
      estimate={recipe,prices,total};updateFillControls();
      $('mangaRun').disabled=$('mangaGenerate').disabled=!!pageJob();
      $('mangaRedraw').disabled=!at(active).id||!!pageJob();
      showPrice();showAudits();
    }catch(error){
      if(id===quoteSerial)quote.textContent='估价失败：'+error.message;
    }
  }
  async function prepareGeneration(job,targets){
    const {recipe,prices}=estimate;
    // Compile sizes, geometry, seeds and budgets before yielding to navigation.
    const items=clone(targets.map(i=>spec(i)));
    if(recipe.reference!=='off'){
      const image=await job.wait(api.precise_reference_from_image(recipe.anchor));
      items.forEach((item,k)=>{
        const actors=jobBible(job,targets[k]).actors;
        item.precise_references=[{...image,type:recipe.reference,strength:recipe.strength,enabled:true,
          prefer_same_outfit:recipe.reference==='character&style'&&job.cast.lock_outfit&&actors.every(a=>a.lock_outfit)}];
      });
    }
    const cost=await job.wait(quoteMangaBoard(items,job));
    if(cost.total>cost.balance)throw Error('预计 '+cost.total+' 点，余额不足');
    if(cost.prices.some((price,k)=>price>prices[targets[k]]))throw Error('实际费用高于预估，请核对后重试');
    return {items,prices:cost.prices};
  }
  function showPrice(){
    const size=Object.values(frameSize(active)).join('×');
    const label=(full?'整页':'格 '+(active+1))+' · '+size;
    const price=estimate?.prices[full?0:active];
    const info=label+(price==null?'':' · '+price+' 点'+auditCost(price));
    $('mangaSize').textContent=$('mangaResolutionStatus').textContent=info;
    $('mangaGenerate').title=$('mangaRedraw').title=info;
    if(estimate)quote.textContent=info+(full?'':' ｜全页 '+estimate.total+' 点'+auditCost(estimate.total));
  }
  // A job owns its inputs, not a live dialog. Only publish() crosses back
  // into the editor; all other steps run on this page's detached snapshot.
  const onPage=job=>dialog.open&&currentKey()===job.bookKey&&pageId===job.pageId;
  const pageJob=()=>[...mangaBgJobs.values()].find(onPage);
  function jobControls(){
    const job=pageJob(),running=!!job;
    for(const id of ['mangaPlan','mangaWrite','mangaSaveAll','mangaExportAll','mangaRailSave','mangaRailExport'])
      $(id).disabled=running;
    $('mangaAI').disabled=running||!at(active).id;
    if(running)for(const id of ['mangaSave','mangaExport','mangaGenerate','mangaRedraw','mangaRun','mangaAudit'])
      $(id).disabled=true;
    $('mangaStop').hidden=!running;
    $('mangaStop').disabled=!!job?.cancelled;
    $('mangaStop').textContent=job?.cancelled?'停止中…':'⏹ 终止';
    fillStatus.hidden=!running;
    fillProgress.hidden=!job?.total;
    if(job){
      fillStatus.textContent=job.cancelled?'正在停止…':job.status;
      if(job.total){fillProgress.max=job.total;fillProgress.value=job.completed;}
    }
  }
  async function jumpToJob({bookKey,pageId:target,mode}){
    await flushMangaProjects();
    if(!shelf.entries[bookKey])return toast('该漫画本已删除',true);
    for(const modal of document.querySelectorAll('dialog:modal'))modal.close();
    if(!dialog.open||currentKey()!==bookKey){
      const project=workflowList.find(p=>p.id===bookKey);
      if(project&&(!workflowActive||workflow.id!==bookKey))await enterWorkflow(project,false);
      await openMangaStudio(undefined,bookKey);
    }else showBoard();
    if(currentKey()!==bookKey)return;
    if(pageId!==target){
      const index=bookPages.findIndex(p=>p?.pageId===target);
      if(index===-1)return toast('原漫画页已删除',true);
      await turnPage(index);
    }
    if(pageId===target&&board.dataset.mode!==mode&&modes[mode])await switchMode(mode);
  }
  async function runMangaJob(kind,targets,perform,type='ai'){
    if(pageJob())return;
    commit();
    const address={bookKey:currentKey(),pageId,mode:board.dataset.mode};
    const job={...address,jobId:newPromptCoreId(),bookName:bookName.value,pageIndex:bookIndex,
      kind,running:true,cancelled:false,status:kind,completed:0,total:targets.length,resolution:resolutionState(),
      targetSlotKeys:targets.map(i=>slots[i].key),work:clone(pageState())};
    if(full)job.targetSlotKeys.push(art.key);
    let interrupt;
    const stopped=new Promise(resolve=>{interrupt=resolve;});
    job.wait=promise=>Promise.race([promise,stopped]).then(result=>{
      if(job.cancelled)throw Error('任务已停止');
      return result;
    });
    job.cancel=()=>{
      if(!job.running||job.cancelled)return;
      job.cancelled=true;interrupt();
      if(onPage(job))jobControls();
      return stopMangaBoard(job).catch(error=>toast('停止请求失败：'+error.message,true));
    };
    mangaBgJobs.set(job.jobId,job);
    const notice=startMangaJobNotice(job,()=>jumpToJob(address));
    job.progress=(title,detail,completed=job.completed,total=job.total)=>{
      Object.assign(job,{status:detail||title,completed,total});
      notice.update(title,detail);
      if(onPage(job))jobControls();
    };
    try{
      if(type!=='export'){
        job.source=clone(sourceContext());
        captureMangaDispatch(job,job.source,type!=='draw');
        job.cast=clone(cast);
        job.anchor=auditAnchor();
        job.borrowing=!!pinnedAnchor;
        job.limit=redrawLimit();
        job.recipe=estimate?.recipe;
        job.pageSize={W:WIDTH,H:height};
        job.boxes=boxes.map(({x,y,w,h,poly},i)=>({x,y,w,h,poly,line:newLine(i)}));
      }
      updateFillControls();jobControls();
      const result=await perform(job);
      await mangaProjectWrite;
      if(!job.cancelled)notice.done(result.title,result.detail);
    }catch(error){
      if(!job.cancelled)notice.fail('任务失败',error.message);
    }finally{
      job.running=false;
      mangaBgJobs.delete(job.jobId);
      if(job.cancelled)notice.fail('已停止','已完成的画格已保留');
      if(onPage(job)){jobControls();updateStatus();void estimatePage();}
    }
  }
  $('mangaStop').onclick=()=>pageJob()?.cancel();

  function changeCell(job,i,fields,artwork=false){
    const before=artwork?job.work.art:job.work.slots[i];
    return {key:before.key,id:before.id,before,fields,art:artwork};
  }
  async function publish(job,cells,extra={}){
    if(job.discard)return;
    const patch={cells,...extra},key=job.bookKey;
    function merge(book){
      const result=mergeMangaJobResult(key,book,job,patch);
      job.pageIndex=result.index;
      // Keep the original reading path for subsequent continuation requests.
      const {target}=result;
      for(const cell of cells){
        if(cell.art)job.work.art=clone(target.art);
        else{
          const i=job.work.slots.findIndex(s=>s.key===cell.key);
          job.work.slots[i]=clone(target.slots.find(s=>s.key===cell.key));
        }
      }
      job.work.bubbles=clone(target.bubbles);
      return result;
    }
    if(dialog.open&&currentKey()===key){
      const book={...pageState(),bookPages,cast,pinnedAnchor};
      const result=merge(book);
      if(result.page===book){
        if(extra.words){
          $('mangaPagePositive').value=book.pagePositive;
          $('mangaPageNegative').value=book.pageNegative;
        }
        if(result.target===book){
          if(cells.some(c=>c.line||c.suggestions))balloons.load(book.bubbles);
          render();
          if(cells.some(c=>c.fields.id))void readPhotos();
        }
      }else{
        railPainted.delete(result.page);
        renderRail();
      }
      if(extra.cast)renderCast();
      commit();
    }else{
      // Serialize the entire read/merge/write with autosave, not just the write.
      enqueueWrite(async()=>{
        const book=dirtyBooks.has(key)?JSON.parse(dirtyBooks.get(key).data):await readProject(key);
        merge(book);
        shelf.entries[key].updated=Date.now();
        await writeBook(key,JSON.stringify(book),clone(shelf));
      });
    }
    await mangaProjectWrite;
  }
  const auditLabel=i=>full?'整页':'第 '+(i+1)+' 格';
  const accepted=result=>result.pass||result.score>=80;
  const checkFor=i=>at(i).audit?.image_id===at(i).id?at(i).audit:null;
  function showAudits(){
    const filled=indices().filter(i=>at(i).id);
    $('mangaAudit').disabled=!!pageJob()||!filled.length;
    for(const badge of guides.querySelectorAll('[data-audit]'))badge.remove();
    auditResults.replaceChildren();
    for(const i of filled){
      const result=checkFor(i);
      if(!result)continue;
      const row=document.createElement('div'),score=document.createElement('button');
      const ok=accepted(result),words=result.vision_mode==='text_only';
      row.toggleAttribute('data-pass',ok);
      score.dataset.score=i;
      score.textContent=(ok?'✓ ':'⚠ ')+auditLabel(i)+' · '+result.score+' 分'+(words?' · 仅查词':'')+
        ' · '+(ok?(words?'词条通过':'一致'):result.issues[0]||'需要调整');
      score.title=result.issues.join('\n');
      score.onclick=()=>select(i,true);
      row.append(score);
      // Keep the final artwork clear. In panel mode the selected cell also
      // gets a compact score / repair action beside its replace button.
      if(!full){
        const badge=document.createElement('button');
        badge.dataset.audit=i;
        badge.toggleAttribute('data-pass',ok);
        badge.textContent=(ok?'✓ ':'🔧 ')+result.score+' 分'+(words?' · 词':'')+(ok?'':' · 修词重画');
        badge.title=score.textContent+(!ok&&estimate?' · 重画 1 次 '+estimate.prices[i]+' 点，AI 另计':'');
        badge.disabled=!ok&&(!estimate||!!pageJob());
        guides.querySelector('[data-actions="'+i+'"]').append(badge);
      }
      if(!ok){
        const fix=document.createElement('button');
        fix.dataset.fix=i;
        fix.disabled=!estimate||!!pageJob();
        fix.textContent='🔧 AI 修词重画'+(full?'整页':'此格')+(estimate?' · '+estimate.prices[i]+' 点':'');
        fix.title='只重画一次并复查，AI 费用另计。原图保留在图库。';
        fix.onclick=()=>{select(i,true);return run(true,true,result);};
        row.append(fix);
      }
      auditResults.append(row);
    }
  }
  function auditPanel(job,i,id,item){
    const {work,source,dispatch}=job,slot=work.slots[i],frame=work.full?work.art:slot;
    const roles=item?.characters||frame.characters||[];
    const context={...source,anchor_image_id:job.anchor,candidate_image_id:id,story:work.story,target_index:i,
      cast_bible:jobBible(job,i),target_description:work.full?work.slots.map(s=>s.description).join(' / '):slot.description,
      target_dialogue:work.full?'':slotLine(work.bubbles,slot.key)?.text||'',
      positive:item?.positive??(work.full?work.pagePositive:slot.positive),
      negative:item?.negative??(work.full?work.pageNegative:slot.negative),
      characters:[...new Map(roles.map(c=>[c.name,composeCoreOwner(c)])).values()]};
    return job.wait(api.ai_audit_manga_panel(dispatch.model,context,dispatch.filter));
  }
  $('mangaAudit').onclick=()=>{
    const targets=indices().filter(i=>at(i).id);
    return runMangaJob('一致性体检',targets,async job=>{
      let failed=0,local=0;
      for(const [n,i] of targets.entries()){
        if(job.cancelled)break;
        job.progress('一致性体检','检查中 · '+(n+1)+' / '+targets.length,n);
        const id=(job.work.full?job.work.art:job.work.slots[i]).id;
        const result=await auditPanel(job,i,id);
        if(!accepted(result))failed++;
        if(result.vision_mode==='text_only')local++;
        await publish(job,[changeCell(job,i,{audit:{...result,image_id:id}},job.work.full)]);
      }
      return {title:'体检完成',detail:targets.length+' 张 · '+failed+' 张需调整'+(local?' · '+local+' 张仅查词':'')};
    });
  };
  // Repair a request copy, never the handwritten script, bubbles or panel coordinates.
  function repairedSpec(job,item,result){
    const {cast,recipe}=job;
    const fixes=new Map(result.fixed_characters.map(c=>[c.name,c]));
    const characters=(item.characters||[]).map(c=>{
      const fix=fixes.get(c.name);
      if(!fix)return c;
      fixes.delete(c.name);
      return {...c,positive:fix.positive||c.positive,negative:fix.negative||c.negative};
    });
    if(!job.work.full)for(const c of fixes.values())characters.push(panelRole(c));
    const next={...item,characters,redraw:true,positive:result.fixed_positive||item.positive,
      negative:result.fixed_negative||item.negative};
    if(recipe.seedMode==='random')next.panelSeed=randomSeed();
    if(cast.lock_style)for(const side of ['positive','negative']){
      if(cast.style[side])next[side]=mangaMergeTags(cast.style[side],next[side],key=>side==='positive'&&mangaTagRules.style.test(key));
    }
    return next;
  }
  async function insertImage(job,i,id,item,result,corrected){
    const {positive,negative,characters}=item;
    const fields={...home,id,title:item.title,sourceId:id,pop:undefined,audit:result&&{...result,image_id:id}};
    const extra={};
    if(corrected){
      if(job.work.full)extra.words={before:job.work,pagePositive:positive,pageNegative:negative};
      else Object.assign(fields,{positive,negative,characters});
    }
    await publish(job,[changeCell(job,i,fields,job.work.full)],extra);
  }
  // The paid response may have landed while Stop was in flight. Keep that
  // image, but do not submit another request after cancellation.
  async function drawPanel(job,i,initial,price,repair){
    const label=job.work.full?'整页':'第 '+(i+1)+' 格',limit=repair?0:job.limit;
    let item=repair?repairedSpec(job,initial,repair):initial,best,attempts=0;
    try{
      for(let n=0;n<=limit&&!job.cancelled;n++){
        if(n)job.progress('自动修词重画',label+' · '+n+'/'+limit+' · 本次最多 '+price+' 点');
        let id;
        const review=!!(job.limit||repair);
        const done=await generateMangaBoard([item],[price],imageId=>{
          id=imageId;
          best??={id,item};
        },job,review);
        if(!id){
          if(!job.cancelled)throw Error(label+'未返回图片');
          break;
        }
        attempts++;
        if(!done||!review||job.cancelled)break;
        job.progress('漫画质检',label+' · 正在检查画风、外貌、衣服和画面…');
        const result=await auditPanel(job,i,id,item);
        if(!best.result||result.score>best.result.score)best={id,item,result};
        if(accepted(result)||n===limit)break;
        item=repairedSpec(job,item,result);
      }
    }finally{
      if(best)await insertImage(job,i,best.id,best.item,best.result,best.item!==initial);
    }
    return attempts>1?label+'已自动修词重画 '+(attempts-1)+' 次并保留最佳图':repair?label+'已修词重画':'';
  }
  function run(single,redraw=false,repair=null){
    if(pageJob()||!estimate)return;
    const targets=single&&!full?[active]:indices();
    const empty=targets.findIndex(i=>full
      ?!$('mangaPagePositive').value.trim()&&!story.value.trim()&&!slots.some(s=>s.positive||s.description)
      :!slots[i].positive.trim()&&!slots[i].description.trim());
    if(empty!==-1&&!repair){
      select(targets[empty],true);$(full?'mangaStory':'mangaDescription').focus();
      return toast(full?'请先填写剧情梗概或画面词':'请填写格 '+(active+1)+' 的画面描述或正面词',true);
    }
    const label=full?'整页生成中':'漫画生成中';
    return runMangaJob(label,targets,async job=>{
      const {items,prices}=await prepareGeneration(job,targets);
      const corrections=[];
      for(const [k,i] of targets.entries()){
        if(job.cancelled)break;
        job.progress(label+' ('+(k+1)+'/'+targets.length+')','NovelAI · 预计 '+prices[k]+' 点',k);
        const note=await drawPanel(job,i,{...items[k],redraw},prices[k],repair);
        if(note)corrections.push(note);
      }
      return {title:'漫画生成完成',detail:corrections.join('；')||'已填入 '+targets.length+' 张'};
    },repair||autoAudit.checked?'audit':'draw');
  }
  $('mangaGenerate').onclick=()=>run(true);
  $('mangaRedraw').onclick=()=>run(true,true);
  $('mangaRun').onclick=()=>run(false);


  const fillAll=$('mangaAutoFillAll'),fillCell=$('mangaAutoFillCell'),fillStop=$('mangaAutoFillStop');
  const writeOnly=$('mangaAutoFillWriteOnly');
  const fillProgress=$('mangaAutoFillProgress'),fillStatus=$('mangaAutoFillStatus');
  const visionMode=$('mangaVisionMode');
  function showVision(mode){
    visionMode.textContent=mode==='vision'?'看图 + 原词':'原词 + 剧情';
  }
  const modelButton=$('mangaModelSwitch'),modelDialog=$('aiQuickSwitcherPopover');
  function syncVision(){
    showVision(aiOptions?.image_input===true?'vision':'text_only');
    const provider=$('aiQuickProvider').textContent.trim(),model=currentAIModel();
    const label=[provider,model||'选择模型'].filter(Boolean).join(' · ');
    modelButton.textContent='🤖 '+label+' ▾';
    modelButton.title=label+' · 点击切换 AI 模型（Alt+M）';
  }
  modelButton.onclick=()=>{
    if(modelDialog.open)return modelDialog.close();
    $('aiQuickSwitcherBtn').click();
    if(!modelDialog.open)toast('当前任务进行中，请稍后切换模型');
  };
  const modelChanges=new MutationObserver(syncVision);
  // The slot list already follows the numbered reading path, including manual swaps.
  // Never treat a previous AI interpretation as a new handwritten instruction.
  // Only explicit AI actions refresh these cells; direct generation stays AI-free.
  const prepared=slot=>!!slot.positive.trim()&&!slot.scriptChanged;
  function scriptEdited(slot){
    delete slot.outfitChanges;
    if(!slot.userPositive&&slot.positive.trim())slot.scriptChanged=true;
  }
  const remaining=()=>indices().filter(i=>!slots[i].id&&(!writeOnly.checked||!prepared(slots[i])));
  function updateFillControls(){
    syncConsistency();
    const targets=remaining(),count=targets.length;
    fillCell.disabled=!!pageJob()||!writeOnly.checked&&!estimate;
    fillAll.disabled=!count||fillCell.disabled;
    const cost=writeOnly.checked||!estimate?'':targets.reduce((n,i)=>n+estimate.prices[i],0);
    fillAll.title='仅填入空格 · AI 写词费用另计';
    fillAll.textContent=count?(writeOnly.checked?'✨ AI 只写空格提示词':'✨ AI 自动画满空格'):
      slots.some(s=>!s.id)?'分镜词已写满':'全页已填满';
    $('mangaFillCost').textContent=!count?'':count+' 格'+(cost!==''?' · 预计 '+cost+' 点'+auditCost(cost):'')+' · 写词另计';
    fillCell.textContent=writeOnly.checked?'✨ AI 仅写此格':'✨ AI 续写此格';
    fillCell.title=writeOnly.checked?'只写分镜词和台词，不生图':'续写并生成选中格，将替换已有图片';
  }
  writeOnly.onchange=updateFillControls;
  fillStop.onclick=$('mangaStop').onclick;
  function panelContext(job,i,anchor,replay){
    const {work,dispatch:{options}}=job,{slots,bubbles}=work;
    const {width,height:h}=job.sizes[i];
    const filled_panels=[];
    const prompt=role=>{
      const {name,positive,negative}=composeCoreOwner(role);
      return {name,positive,negative};
    };
    for(const [index,slot] of slots.entries()){
      if(index===i&&!replay)continue;
      const dialogue=bubbles.filter(b=>b.panel===slot.key&&b.kind!=='sfx'&&b.text).map(b=>b.text).join(' / ');
      if(!(slot.id||slot.positive.trim()||slot.description.trim()||dialogue))continue;
      const characters=(slot.characters||[]).map((role,j)=>({...prompt(role),
        centers:slot.positions[j]?[gridCenter(slot.positions[j]),...role.centers.slice(1)]:role.centers}));
      filled_panels.push({index,image_id:slot.id,summary:slot.description,positive:slot.positive,negative:slot.negative,
        characters,dialogue});
    }
    const {description,positive,aiDescription}=slots[i],dialogue=slotLine(bubbles,slots[i].key)?.text||'';
    // The unedited PNG prompt describes the scene. It is not an instruction
    // to keep B's actor or style over the user's explicit borrowing choices.
    const targetWords=!slots[i].userPositive&&(replay||slots[i].scriptChanged)?'':positive;
    const direction=aiDescription?'':description;
    return {...job.source,story:work.story,reading_order:work.settings.Order,total_panels:slots.length,target_index:i,
      target_size:{width,height:h,aspect:mangaAspect(width/h,false)},anchor_index:anchor,
      target_description:direction,target_dialogue:dialogue,target_positive:targetWords,
      target_hint:[direction,targetWords,dialogue].filter(Boolean).join(' / '),
      filled_panels,empty_indices:slots.map((_,j)=>j).filter(j=>!replay&&j===i||!slots[j].id&&!prepared(slots[j])),
      cast_bible:jobBible(job),manga_style:options.style,clean_bubbles:options.strategy!=='blank',
      safe_space:options.safe_space,language:job.language};
  }
  function panelRole({name,positive,negative,center}){
    const role={...newPromptCharacter(name),positive,negative};
    if(center)role.centers=[center];
    return role;
  }
  function panelChange(job,i,result,protectImage){
    const slot=job.work.slots[i],fields={},cell=changeCell(job,i,fields);
    const {positive,negative,characters,description,summary,text,dialogue,bubble_kind,outfit_changes}=result;
    if(!slot.description.trim()||slot.aiDescription&&slot.scriptChanged){
      fields.description=description??summary;
      fields.aiDescription=true;
    }
    if(!protectImage){
      Object.assign(fields,{positive,negative,scriptChanged:false,userPositive:false,
        outfitChanges:outfit_changes?.length?outfit_changes:undefined});
      if(characters){
        fields.characters=characters.map(panelRole);
        fields.positions=characters.map((c,j)=>slot.positions[j]||(c.center?gridCell(c.center):''));
      }
    }
    const words=text??dialogue;
    if(words.trim()&&!slotLine(job.work.bubbles,slot.key)?.text.trim()){
      const box=job.boxes[i],kind=({oval:'oval-jp',spiky:'shout'})[bubble_kind]||bubble_kind||'oval-jp';
      const b=cell.line={...box.line,...balloons.balloon(kind),text:words,zone:result.bubble_zone,speaker:result.speaker};
      if(b.vertical)[b.w,b.h]=[Math.min(b.h,box.w*.46),Math.min(b.w,box.h*.54)];
      const centers=actorHeads(protectImage&&characters?.length?{...slot,characters:characters.map(panelRole)}:{...slot,...fields});
      balloons.placeDialogue(b,{...job.pageSize,box,rtl:job.work.settings.Order==='rtl',items:job.work.bubbles,centers,rank:0,count:1});
    }
    return cell;
  }
  function continuationSpec(job,i,item,anchor,replay){
    const {cast,work,dispatch}=job,{slots}=work,slot=slots[i],options=dispatch.options;
    const previous=slots.slice(0,i).findLast(s=>s.id);
    const characters=panelActors(i,slot,cast,job.borrowing)||item.characters||[];
    const clean=mangaStrategyTerms({strategy:options.strategy==='blank'?'blank':'clean'});
    Object.assign(item,{positions:slot.positions,positive:slot.positive||slot.description,
      negative:slot.negative,cast_bible:jobBible(job,i)});
    for(const side of ['positive','negative']){
      if(cast.lock_style&&cast.style[side])item[side]=mangaMergeTags(cast.style[side],item[side],
        key=>side==='positive'&&mangaTagRules.style.test(key));
      const style=!(cast.lock_style&&cast.style.positive)&&mangaLooks[options.style]?.[side==='positive'?1:2];
      const terms=[style,clean[side],side==='positive'&&mangaSpaceTags[options.safe_space]];
      item[side]+=mangaSuffix(item,side,terms.filter(Boolean).join(', '));
    }
    for(const ref of item.precise_references)
      ref.prefer_same_outfit=ref.type==='character&style'&&cast.lock_outfit&&item.cast_bible.actors.every(a=>a.lock_outfit);
    return {...item,continuation:true,characters,
      sourceImageId:replay?slot.id:previous?.id||slots[anchor]?.id||job.previousId||slot.id||item.sourceImageId};
  }
  function autoFill(single,replay=false){
    if(pageJob()||full)return;
    const targets=single?[active]:remaining(),writing=writeOnly.checked;
    if(!targets.length||!writing&&!estimate)return;
    if(!writing&&!$('accountBtn').classList.contains('connected'))return $('accountDialog').showModal();
    const anchor=slots.findIndex((s,i)=>s.id&&(!single||i!==active));
    const label=writing?'AI 写分镜中':replay?'按外挂图重画中':'AI 续画中';
    return runMangaJob(label,targets,async job=>{
      job.sizes=slots.map((_,i)=>frameSize(i));
      job.previousId=previousPageImageId();
      job.language=balloons.language();
      const cost=writing?null:await prepareGeneration(job,targets);
      const corrections=[];
      let textOnly=false,notice;
      for(const [k,i] of targets.entries()){
        if(job.cancelled)break;
        const title=label+' ('+(k+1)+'/'+targets.length+')',step='第 '+(i+1)+' 格';
        if(single||!prepared(job.work.slots[i])){
          const context=panelContext(job,i,anchor,replay);
          if(textOnly)context.text_only=true;
          job.progress(title,step+' · AI 正在编排镜头与角色…',k);
          const result=await job.wait(fillMangaPanel(context,job));
          if(onPage(job))showVision(result.vision_mode);
          textOnly=result.vision_mode==='text_only';
          const bible=result.extracted_cast,extra={};
          if(!job.borrowing&&bible&&!job.cast.roles.length&&!job.cast.style.positive&&!job.cast.style.negative){
            job.cast=mangaCast(bible.actors,{positive:bible.unified_style,negative:bible.unified_negative},job.cast);
            extra.cast=clone(job.cast);
          }
          await publish(job,[panelChange(job,i,result,false)],extra);
          if(result.notice)notice=result.notice;
        }
        if(!writing&&!job.cancelled){
          job.progress(title,step+' · NovelAI 正在生图…',k);
          const item=continuationSpec(job,i,cost.items[k],anchor,replay);
          const note=await drawPanel(job,i,item,cost.prices[k]);
          if(note)corrections.push(note);
        }
      }
      return {title:writing?'分镜写词完成':'漫画全部完成',
        detail:corrections.join('；')||notice||(writing?'分镜与气泡已写入':'已填入 '+targets.length+' 格')};
    });
  }
  fillAll.onclick=()=>autoFill(false);
  fillCell.onclick=()=>autoFill(true);
  function plan(single){
    const targets=single?[active]:slots.map((_,i)=>i);
    const context={...sourceContext(),story:story.value,layout:layoutName()+' · '+describeMangaLayoutPrompt(boxes,$('mangaOrder').value),
      panels:targets.map(i=>{
        const info=panelInfo(i);
        if(slots[i].scriptChanged){
          info.positive='';
          if(slots[i].aiDescription)info.description='';
        }
        return {...info,number:i+1,...frameSize(i),user_description:slots[i].aiDescription?'':info.description,user_dialogue:info.text,
          has_image:!!slots[i].id,image_id:slots[i].id,
          ...(pinnedAnchor&&slots[i].id?{characters:(slots[i].characters||[]).map(c=>composeCoreOwner(c))}:{})};
      }),language:balloons.language(),
      cast_bible:castBible()};
    if(!context.story.trim()&&!boundImage&&!pinnedAnchor&&!bookIndex&&!context.panels.some(p=>p.description||p.positive||p.text||p.has_image)){
      story.focus();return toast('请先输入一句剧情或镜头描述');
    }
    return runMangaJob('AI 写分镜中',targets,async job=>{
      const result=await job.wait(planMangaBoard(clone(context),job));
      const cells=[];
      result.panels.forEach((panel,k)=>{
        const i=targets[k];
        if(!panel.missing)cells.push(panelChange(job,i,panel,!single&&!!job.work.slots[i].id));
      });
      const words=!single&&{before:job.work,pagePositive:result.positive,pageNegative:result.negative};
      await publish(job,cells,{words});
      return {title:'AI 写分镜完成',detail:result.notice||'已写入画布'};
    });
  }
  $('mangaPlan').onclick=()=>plan(false);
  $('mangaWrite').onclick=()=>plan(true);
  $('mangaPick').onclick=$('mangaTray').onclick=()=>openPicker();
  function clearIllustration(slot){
    delete slot.characters;delete slot.userPositive;delete slot.scriptChanged;delete slot.sourceId;delete slot.outfitChanges;delete slot.aiDescription;delete slot.audit;
    Object.assign(slot,home,{id:null,title:'空白格',positive:'',negative:'',positions:[],pop:undefined});
  }
  $('mangaClear').onclick=()=>{
    clearIllustration(at(active));
    detachRemovedSource();
    syncConsistency();render();commit();
  };
  function clearContent(){
    pageFx=[];
    for(const slot of slots){delete slot.fx;delete slot.pop;}
    for(const slot of slots){delete slot.characters;delete slot.userPositive;delete slot.scriptChanged;delete slot.outfitChanges;delete slot.aiDescription;Object.assign(slot,blank());}
    art=blank();story.value=$('mangaPagePositive').value=$('mangaPageNegative').value='';
    detachRemovedSource();
    balloons.load([]);render();commit();
  }
  $('mangaBlank').onclick=clearContent;
  for(const [key,name] of Object.entries(fields)){
    const el=$('manga'+key);
    el.oninput=()=>{
      slots[active][name]=el.value;
      if(name==='positive'){slots[active].userPositive=true;delete slots[active].scriptChanged;}
      if(name==='description'){scriptEdited(slots[active]);delete slots[active].aiDescription;}
      const card=guides.querySelector('[data-pick="'+active+'"]')?.previousElementSibling;
      if(card)card.querySelector('strong').textContent=slots[active].description||slots[active].positive;
      commit(key+active);
    };
  }
  story.oninput=()=>{slots.forEach(scriptEdited);commit('story');};
  for(const id of ['mangaPagePositive','mangaPageNegative','mangaBlankBubbles'])$(id).oninput=()=>commit(id);
  line.oninput=()=>{
    const b=focusedLine();
    if(b)return balloons.editText(b,'text',line.value);
    balloons.load([...balloons.data(),newLine(active,line.value)]);
    balloons.layout(WIDTH,height,boxes[active]);
    commit('line'+active);
  };
  for(const x of coordColumns)for(let y=1;y<=5;y++)locationPicker.add(new Option(x+y,x+y));
  function showPosition(){
    const i=rolePicker.selectedIndex,slot=slots[active];
    locationPicker.disabled=i<0;
    if(i>=0)locationPicker.value=slot.positions[i]||'';
  }
  function renderRoles(){
    const selectedIndex=rolePicker.selectedIndex;
    const roles=panelActors(active)??sceneFor(active)?.basis.characters??(boundImage?[]:draft.characters);
    rolePicker.replaceChildren(...roles.map((r,i)=>new Option(r.name||'角色 '+(i+1),i)));
    rolePicker.disabled=!roles.length;
    if(rolePicker.disabled){rolePicker.add(new Option('尚无角色',''));locationPicker.value='';}
    rolePicker.selectedIndex=Math.max(0,Math.min(selectedIndex,roles.length-1));
    locationPicker.disabled=rolePicker.disabled;
    if(!rolePicker.disabled)showPosition();
  }
  locationPicker.insertBefore(new Option('站位 · 自动',''),locationPicker.firstChild);
  rolePicker.onchange=showPosition;
  locationPicker.onchange=()=>{
    slots[active].positions[rolePicker.selectedIndex]=locationPicker.value;commit();
  };
  const lockControls={lock_style:$('mangaLockStyle'),lock_identity:$('mangaLock'),lock_outfit:$('mangaLockOutfit')};
  const borrowControls={lock_style:$('mangaBorrowStyle'),lock_identity:$('mangaBorrowIdentity'),lock_outfit:$('mangaBorrowOutfit')};
  const anchorCard=$('mangaAnchorCard'),anchorThumb=$('mangaAnchorThumb'),reenact=$('mangaReenact');
  let anchorRequest;
  function syncAnchorActions(){
    const id=at(active).id;
    $('mangaAnchorCurrent').disabled=!id||id===pinnedAnchor?.id;
    reenact.hidden=full||!pinnedAnchor||!id||id===pinnedAnchor.id;
    reenact.disabled=!!pageJob()||!writeOnly.checked&&!estimate;
    reenact.textContent=writeOnly.checked?'🎬 按外挂图只写词':'🎬 按外挂图重画此格';
    const price=estimate?.prices[active];
    reenact.title=writeOnly.checked?'按本格图片与描述重写分镜词，不生图':
      '按本格剧情和外挂勾选项重画，旧图保留在图库。AI 费用另计。'+
      (price===undefined?'':' · 预计 '+price+' 点'+auditCost(price));
  }
  function syncAnchorCard(){
    anchorCard.hidden=!pinnedAnchor;
    $('mangaAnchorPick').hidden=!!pinnedAnchor;
    $('mangaAnchorChange').hidden=!pinnedAnchor;
    syncSourceLabel();
    syncAnchorActions();
    for(const [key,el] of Object.entries(borrowControls))el.checked=cast[key];
    const id=pinnedAnchor?.id;
    if(anchorThumb.dataset.imageId===id)return;
    anchorThumb.removeAttribute('src');
    if(!id){delete anchorThumb.dataset.imageId;return;}
    anchorThumb.dataset.imageId=id;
    anchorThumb.title=pinnedAnchor.title;
    void loadThumbnails(anchorCard).catch(error=>toast('外挂图缩略图读取失败：'+error.message,true));
  }
  // The three visible switches and the detailed lock controls share one state.
  // Project A onto the cast, never onto B's original prompt, positions or lettering.
  function useBorrowedCast(changed){
    const {lock_style,lock_identity,lock_outfit}=cast;
    const a=mangaSourceCast(pinnedAnchor.prompt);
    const style=changed&&changed!=='lock_style'?cast.style:lock_style?a.style:{positive:'',negative:''};
    if(changed==='lock_style'){cast.style=style;return;}
    const scene=liveSourceImage();
    const actors=!lock_identity&&lock_outfit&&scene?mangaSourceCast(scene.prompt).roles:[];
    const roles=lock_identity||lock_outfit?a.roles.map((role,i)=>{
      const actor=lock_identity?role:actors[i];
      return {name:actor?.name||'角色 '+(i+1),identity_tags:actor?.identity_tags||'',
        negative_tags:lock_identity?role.negative_tags:'',outfit_tags:lock_outfit?role.outfit_tags:'',
        lock_outfit:changed?cast.roles[i]?.lock_outfit!==false:true};
    }):[];
    cast=mangaCast(roles,style,{lock_style,lock_identity,lock_outfit});
  }
  function anchorChanged(){
    for(const p of [...bookPages,{art,slots}]){
      if(!p)continue;
      for(const s of [p.art,...p.slots])if(s)delete s.audit;
    }
    renderCast();changeConsistency();
  }
  async function pinImage(id){
    const token=session,request=anchorRequest=Symbol();
    try{
      const data=photoPrompts.get(id)||await cachedGalleryImage(id);
      if(token!==session||request!==anchorRequest)return;
      if(data.missing)throw Error('该图已不在图库，请重新选择');
      const source=boardSource(id,data);
      if(!pinnedAnchor){
        source.previous={id:liveSourceImage()?.id,cast};
        cast={lock_style:true,lock_identity:false,lock_outfit:false};
      }else source.previous=pinnedAnchor.previous;
      pinnedAnchor=source;
      useBorrowedCast();
      castQuick.open=false;
      anchorChanged();
    }catch(error){toast('无法借图：'+error.message,true);}
  }
  async function unpinImage(){
    const token=session,request=anchorRequest=Symbol();
    const id=liveSourceImage()?.id||liveBoardImageId();
    try{
      if(id&&boundImage?.id!==id){
        const data=photoPrompts.get(id)||await cachedGalleryImage(id);
        if(token!==session||request!==anchorRequest)return;
        bindBoardSource(id,data);
      }else if(!id)bindBoardSource(null);
      const {previous}=pinnedAnchor;
      pinnedAnchor=null;
      cast=(previous.id??null)===id?previous.cast:
        {...(boundImage?mangaSourceCast(boundImage.prompt):mangaCast([], {positive:'',negative:''})),
          autoStyle:true,autoRoles:true};
      anchorChanged();
    }catch(error){toast('无法恢复画布基准：'+error.message,true);}
  }
  $('mangaAnchorPick').onclick=$('mangaAnchorChange').onclick=()=>openPicker(true);
  $('mangaAnchorCurrent').onclick=()=>pinImage(at(active).id);
  $('mangaAnchorCancel').onclick=unpinImage;
  reenact.onclick=()=>autoFill(true,true);
  const castQuick=$('mangaCastQuick'),castDrawer=$('mangaCastDrawer');
  const search=$('mangaSearchInput'),section=$('mangaSearchSection'),results=$('mangaSearchResults');
  let castGallery,searchMode,searchRole,choices;
  function closeCastSearch(){
    castDrawer.hidden=true;
    results.replaceChildren();
    $('mangaSearchPreview').hidden=true;
    searchMode=searchRole=null;
    for(const b of castQuick.querySelectorAll('[aria-controls="mangaCastDrawer"]'))b.setAttribute('aria-expanded','false');
  }
  function castChanged(){
    renderCast();commit();
  }
  function addRole(role){
    if(cast.roles.length>=22)return toast('角色数量已达上限');
    let name=role.name,n=2;
    while(cast.roles.some(r=>r.name===name))name=role.name+' '+n++;
    cast.autoRoles=false;
    cast.roles.push(mangaActor({...role,name},cast.roles.length));
    cast.lock_identity=true;
    castChanged();
    rolePicker.selectedIndex=cast.roles.length-1;showPosition();
    roster.lastElementChild.scrollIntoView({block:'nearest'});
  }
  function renderCast(){
    for(const [key,el] of Object.entries(lockControls))el.checked=cast[key];
    $('mangaCastQuickPositive').value=cast.style.positive;
    $('mangaCastQuickNegative').value=cast.style.negative;
    $('mangaCastFull').hidden=!projectId;
    if(searchRole&&!cast.roles.includes(searchRole))closeCastSearch();
    roster.replaceChildren();
    cast.roles.forEach((role,index)=>{
      const card=document.createElement('section');
      card.className='manga-actor';
      card.innerHTML='<div class="manga-actor-name"><input data-field="name" aria-label="角色名" placeholder="角色名">'+
        '<label><input type="checkbox"><span></span></label><button class="quiet" data-remove title="移除角色">×</button></div>'+
        '<label>外貌特征<textarea data-field="identity_tags" rows="1" spellcheck="false" placeholder="发色、瞳色、体貌…"></textarea></label><div class="manga-tags"></div>'+
        '<div class="manga-dress"><strong>衣服穿搭</strong><button class="quiet" data-find aria-controls="mangaCastDrawer">检索服装</button>'+
        '<button class="quiet" data-clear>一键清空服装</button></div>'+
        '<textarea data-field="outfit_tags" rows="1" aria-label="衣服穿搭" spellcheck="false" placeholder="点选或输入服装标签…"></textarea><div class="manga-tags"></div>'+
        '<details><summary>角色负面词</summary><textarea data-field="negative_tags" aria-label="角色负面词" rows="2" spellcheck="false"></textarea></details>';
      const lock=card.querySelector('input[type=checkbox]');
      lock.checked=cast.lock_outfit&&role.lock_outfit;
      lock.disabled=!cast.lock_outfit;
      lock.nextElementSibling.textContent=cast.lock_outfit&&role.lock_outfit?'🔒 锁衣服':'🔓 自由换装';
      lock.onchange=()=>{cast.autoRoles=false;role.lock_outfit=lock.checked;castChanged();};
      card.querySelector('[data-remove]').onclick=()=>{
        cast.autoRoles=false;
        cast.roles.splice(index,1);
        const slot=slots[active],i=slot.characters?.findIndex(c=>c.name===role.name);
        if(i>=0){slot.characters.splice(i,1);slot.positions.splice(i,1);}
        castChanged();
      };
      card.querySelector('[data-clear]').onclick=()=>{cast.autoRoles=false;role.outfit_tags='';syncPanelRole(role);castChanged();};
      const find=card.querySelector('[data-find]');
      find.setAttribute('aria-expanded',String(role===searchRole));
      find.onclick=()=>openCastSearch('Outfit',role);
      for(const input of card.querySelectorAll('[data-field]')){
        const key=input.dataset.field;
        const dest=key==='identity_tags'?'outfit_tags':'identity_tags';
        const tags=key==='identity_tags'?input.parentNode.nextElementSibling:key==='outfit_tags'?input.nextElementSibling:null;
        function chips(){
          if(!tags)return;
          const words=sendTagLeaves(role[key]);
          tags.replaceChildren(...words.map(word=>{
            const chip=document.createElement('span'),move=document.createElement('button'),remove=document.createElement('button');
            move.textContent=word.raw+(dest==='outfit_tags'?' ↓':' ↑');
            move.title=renderSendTags([word])+' · 移到'+(dest==='outfit_tags'?'衣服':'外貌');
            remove.textContent='×';remove.title='删除 '+word.raw;
            remove.onclick=()=>{
              cast.autoRoles=false;
              role[key]=renderSendTags(words.filter(w=>w!==word));
              syncPanelRole(role);castChanged();
            };
            move.onclick=()=>{role[dest]=mangaMergeTags(role[dest],renderSendTags([word]));remove.click();};
            chip.append(move,remove);return chip;
          }));
        }
        input.value=role[key];chips();
        input.oninput=()=>{
          cast.autoRoles=false;
          const current=slots[active].characters?.find(c=>c.name===role.name);
          role[key]=input.value;chips();
          if(current){
            current.name=role.name;
            syncPanelRole(role);
          }
          if(key==='name')renderRoles();
          commit('cast'+index+key);
        };
      }
      roster.append(card);
    });
    renderRoles();
  }
  for(const [key,el] of Object.entries(lockControls)){
    el.onchange=borrowControls[key].onchange=event=>{
      if(pinnedAnchor){
        cast[key]=event.target.checked;
        useBorrowedCast(key);
        return anchorChanged();
      }
      cast[key==='lock_style'?'autoStyle':'autoRoles']=false;
      cast[key]=el.checked;castChanged();
    };
  }
  for(const side of ['Positive','Negative']){
    $('mangaCastQuick'+side).oninput=e=>{
      cast.autoStyle=false;
      setStyleSide(side.toLowerCase(),e.target.value);
      commit('cast'+side);
    };
  }
  const currentCast=()=>boundImage?mangaSourceCast(boundImage.prompt):mangaSourceCast(draft);
  $('mangaLockDraft').onclick=()=>{
    if(pinnedAnchor){useBorrowedCast();return anchorChanged();}
    cast=currentCast();
    castChanged();
  };
  $('mangaAddRole').onclick=()=>addRole(newPromptCharacter('角色 '+(cast.roles.length+1)));

  function localRoles(gallery){
    const items=[];
    function add(role,section,name=role.name,imageId){
      const actor=mangaActor({...role,name},items.length);
      items.push({...actor,section,imageId,positive:joinPrompts(actor.identity_tags,actor.outfit_tags)});
    }
    currentCast().roles.forEach(c=>add(c,boundImage?'当前原图':'当前画稿',c.name,boundImage?.id||draftImageId));
    slots.forEach((slot,i)=>{
      for(const role of slot.characters||sceneFor(i)?.basis.characters||[])add(role,'第 '+(i+1)+' 格',role.name,slot.id);
    });
    for(const item of presets){
      if(item.kind==='character')add(item.payload,'角色预设',item.name);
      if(item.kind==='full')item.payload.characters.forEach(c=>add(c,'整套预设'));
    }
    for(const role of gallery.actors){
      const i=photoSlots().findIndex(slot=>slot.id===role.panel);
      const section=i>=0?'第 '+(i+1)+' 格':'图库 · '+(role.folder||'未分类');
      if(i>=0&&items.some(item=>item.section===section&&item.name===role.name))continue;
      add(role,section,role.name,role.image_id);
    }
    for(const item of items){
      if(!item.imageId)item.imageId=gallery.covers[item.name];
    }
    return items;
  }
  function outfitList(roles,gallery){
    const unique=new Map(mangaWardrobe.map(item=>[item.positive,item]));
    for(const text of [...roles.map(c=>c.outfit_tags),...gallery.outfits]){
      for(const tag of sendTagLeaves(text)){
        if(!mangaOutfitKey(tag.key)||unique.has(tag.key))continue;
        unique.set(tag.key,{name:tag.raw,positive:renderSendTags([tag]),section:'我的服装'});
      }
    }
    return [...unique.values()];
  }
  function setStyleSide(side,fixed){
    const old=new Set(sendTagLeaves(cast.style[side]).map(t=>t.key));
    const update=text=>mangaMergeTags(fixed,text,key=>old.has(key)||side==='positive'&&mangaTagRules.style.test(key));
    const field=side==='positive'?'Positive':'Negative';
    const pageField=$('mangaPage'+field),slot=slots[active];
    pageField.value=update(pageField.value);
    $('manga'+field).value=slot[side]=update(slot[side]);
    cast.style[side]=fixed;
  }
  function applyStyle(item,replace){
    for(const side of ['positive','negative'])
      setStyleSide(side,replace?item[side]:mangaMergeTags(cast.style[side],item[side]));
    cast.lock_style=true;
  }
  function syncPanelRole(actor){
    const roles=slots[active].characters??=[];
    let role=roles.find(c=>c.name===actor.name);
    if(!role){
      role=newPromptCharacter(actor.name);
      if(actor.centers)role.centers=actor.centers;
      roles.push(role);
    }
    const fixed=joinPrompts(actor.identity_tags,actor.outfit_tags);
    role.positive=mangaMergeTags(fixed,role.positive,key=>mangaTagRules.identity.test(key)||mangaOutfitKey(key)||mangaTagRules.style.test(key));
    role.negative=actor.negative_tags;
  }
  function useChoice(item,replace){
    if(searchMode==='Style'){
      if(!item.positive)return toast('这条画师串没有可识别的画风词',true);
      applyStyle(item,replace);
      cast.autoStyle=false;
      castChanged();
      $('mangaSearchPreview').textContent='已填入 · '+cast.style.positive;
      return;
    }
    const role=searchMode==='Role';
    let actor=role?cast.roles.find(c=>c.name===item.name):searchRole;
    if(!actor){
      if(cast.roles.length>=22)return toast('角色数量已达上限');
      actor=mangaActor(role?item:newPromptCharacter('角色 1'),cast.roles.length);
      cast.roles.push(actor);
    }
    if(role){
      Object.assign(actor,mangaActor(item,cast.roles.indexOf(actor)));
      cast.lock_identity=true;
    }else{
      searchRole=actor;
      actor.outfit_tags=replace?item.positive:mangaMergeTags(actor.outfit_tags,item.positive);
      cast.lock_outfit=actor.lock_outfit=true;
      $('mangaSearchTitle').textContent='服装 · '+actor.name+' · 点选追加';
    }
    cast.autoRoles=false;
    syncPanelRole(actor);
    castChanged();
    rolePicker.selectedIndex=cast.roles.indexOf(actor);
    showPosition();
    if(cast.roles[0]===actor)castQuick.scrollIntoView({block:'start'});
    else roster.children[cast.roles.indexOf(actor)].scrollIntoView({block:'nearest'});
  }
  async function loadThumbnails(root){
    const pending=[...root.querySelectorAll('img[data-image-id]:not([src])')];
    for(let i=0;i<pending.length;i+=24){
      const batch=pending.slice(i,i+24).filter(img=>img.isConnected);
      if(!batch.length)return;
      const values=await api.image_lineage_thumbnails([...new Set(batch.map(img=>img.dataset.imageId))]);
      for(const img of batch){
        if(!img.dataset.imageId)continue;
        const src=values[img.dataset.imageId];
        if(src)img.src=src;
        else img.alt='无缩略图';
      }
    }
  }
  function thumbnail(id,thumb){
    const img=new Image();
    img.alt='';img.loading='lazy';img.draggable=false;
    if(id)img.dataset.imageId=id;
    const src=thumb||galleryCards.get(id)?.image.thumb||lineageThumbCache.get(id);
    if(src)img.src=src;
    return img;
  }
  function showChoices(){
    const query=sendTagKey(search.value),terms=query.split(' ');
    const hits=choices.filter(item=>(!section.value||item.section===section.value)&&terms.every(t=>item.query.includes(t)));
    if(query){
      const rank=item=>item.title===query||item.tags===query?0:item.title.includes(query)||item.tags.includes(query)?1:2;
      hits.sort((a,b)=>rank(a)-rank(b));
    }
    const style=searchMode==='Style',role=searchMode==='Role',preview=$('mangaSearchPreview');
    const showPreview=item=>{preview.textContent='提取预览 · '+(item.positive||'未识别到画风词');};
    preview.hidden=!style||!hits.length;
    if(!preview.hidden)showPreview(hits[0]);
    $('mangaSearchCount').textContent=hits.length+' 项';
    results.replaceChildren();
    results.scrollTop=0;
    if(!hits.length){results.textContent='没有匹配项，试试其他关键词';return;}
    function more(start){
      for(const item of hits.slice(start,start+36)){
        const row=document.createElement('div'),primary=document.createElement('button');
        const action=style?'替换':role?'填入':'追加';
        const text=document.createElement('span');
        text.innerHTML='<strong>'+escapeHTML(item.name)+'</strong><small>'+escapeHTML(item.section)+'</small>';
        const info=document.createElement('span');
        info.textContent=role?[item.identity_tags&&'外貌 · '+item.identity_tags,item.outfit_tags&&'穿搭 · '+item.outfit_tags].filter(Boolean).join('\n'):item.positive;
        text.append(info);
        if(item.thumb||item.imageId)primary.append(thumbnail(item.imageId,item.thumb));
        primary.append(text);
        primary.title=action+' · '+item.section+'\n'+info.textContent;
        if(style)primary.onmouseenter=primary.onfocus=()=>showPreview(item);
        primary.onclick=()=>useChoice(item,style);
        row.append(primary);
        if(!role){
          const secondary=document.createElement('button');
          secondary.textContent=style?'叠加':'替换';
          secondary.onclick=()=>useChoice(item,!style);
          row.append(secondary);
        }
        results.append(row);
      }
      if(start+36<hits.length){
        const next=document.createElement('button');next.textContent='更多结果';
        next.onclick=()=>{next.remove();more(start+36);};
        results.append(next);
      }
      loadThumbnails(results).catch(error=>toast('角色缩略图读取失败：'+error.message,true));
    }
    more(0);
  }
  function listChoices(items){
    const selected=section.value;
    choices=items.map(item=>({...item,title:sendTagKey(item.name),tags:sendTagKey(item.positive),
      query:sendTagKey([item.name,item.positive,item.section,item.source,
        searchMode==='Outfit'&&DeskI18n.translate(item.name),DeskI18n.translate(item.section)].filter(Boolean).join(' '))}));
    section.replaceChildren(new Option('全部分区',''),...[...new Set(items.map(item=>item.section))].map(s=>new Option(s,s)));
    section.value=selected;
    showChoices();
  }
  async function openCastSearch(mode,actor){
    const token=session;
    closePicker();closeCastSearch();toolsPinned=false;balloons.deselect();showTools(false);
    searchMode=mode;searchRole=actor;
    $('mangaFind'+mode).setAttribute('aria-expanded','true');
    if(actor)roster.children[cast.roles.indexOf(actor)].querySelector('[data-find]').setAttribute('aria-expanded','true');
    castDrawer.hidden=false;
    const style=mode==='Style',role=mode==='Role';
    $('mangaSearchTitle').textContent=style?'检索画风 · 点选填入':role?'检索角色 · 点选填入':'服装 · '+(actor?.name||'新角色')+' · 点选追加';
    search.placeholder=style?'标题、画师词或分区…':role?'角色名、文件夹或特征…':'中文或英文，如 水手服、dress';
    search.value='';search.focus({preventScroll:true});
    section.replaceChildren();choices=[];results.textContent='正在读取本地库…';$('mangaSearchCount').textContent='';
    try{
      let items;
      if(style){
        if(!artistStyles.length&&artistSupported())await loadArtistStyles(false);
        items=artistStyles.map(item=>{
          const reference=artistReference(item);
          const positive=mangaTags(joinPrompts(item.text,reference?.positive||''),'style');
          return {name:artistLabel(item),positive,thumb:item.thumb,
            negative:reference?.negative||'',section:artistSectionLabel(item),source:item.source_path};
        });
      }else{
        const ids=photoSlots().map(s=>s.id).filter(Boolean);
        const key=JSON.stringify(ids);
        if(castGallery?.key!==key){
          // The wardrobe and presets are ready even while a large image library is being read.
          const local=localRoles({actors:[],covers:{}});
          if(!role||local.length)listChoices(role?local:outfitList(local,{outfits:[]}));
          const data=api.manga_cast_library?await api.manga_cast_library(ids):{actors:[],covers:{},outfits:[]};
          if(token!==session||mode!==searchMode)return;
          castGallery={key,data};
        }
        items=localRoles(castGallery.data);
        if(!role)items=outfitList(items,castGallery.data);
      }
      if(token!==session||searchMode!==mode)return;
      listChoices(items);
    }catch(error){
      if(token===session&&searchMode===mode){
        if(choices.length)toast('图库检索失败：'+error.message,true);
        else results.textContent='本地检索失败：'+error.message;
      }
    }
  }
  search.oninput=section.onchange=showChoices;
  $('mangaSearchClose').onclick=closeCastSearch;
  $('mangaFindStyle').onclick=()=>openCastSearch('Style');
  $('mangaFindRole').onclick=()=>openCastSearch('Role');
  $('mangaFindOutfit').onclick=()=>openCastSearch('Outfit',
    cast.roles[rolePicker.selectedIndex]||cast.roles[0]);
  badge.onclick=castToggle.onclick=()=>{castQuick.open=!castQuick.open;};
  document.addEventListener('pointerdown',({target})=>{
    if(castQuick.open&&!castQuick.parentElement.contains(target)&&!castDrawer.contains(target)&&!castToggle.contains(target)&&!badge.contains(target))
      castQuick.open=false;
  },true);
  castQuick.ontoggle=()=>{
    for(const button of [castToggle,badge])button.setAttribute('aria-expanded',String(castQuick.open));
    castToggle.textContent=castQuick.open?'🎨 收起画风与一致调整 ▴':'🎨 调整画风 · 角色 · 参考 ▾';
    if(castQuick.open){
      closePicker();toolsPinned=false;balloons.deselect();showTools(false);
      castQuick.parentElement.scrollTop=0;
    }else closeCastSearch();
  };

  const outline=highlight.querySelector('polygon');
  let markedBox;
  function markCell(index,drop=false){
    const box=boxes[index];
    if(markedBox===box&&highlight.hasAttribute('data-drop')===drop)return;
    markedBox=box;
    highlight.hidden=pageArtwork()&&!drop;
    if(drop)highlight.dataset.drop=DeskI18n.translate(full?'松手替换整页':'松手放入第 '+(index+1)+' 格');
    else delete highlight.dataset.drop;
    position(highlight,box.x,box.y);
    const points=box.poly.map(([x,y])=>[(x-box.x)/box.w*100,(y-box.y)/box.h*100]);
    outline.setAttribute('points',points.join(' '));
    Object.assign(highlight.style,{width:box.w/WIDTH*100+'%',height:box.h/height*100+'%',
      clipPath:'polygon('+points.map(([x,y])=>x+'% '+y+'%').join(',')+')'});
  }
  const cellNumbers=[],cellActions=[];
  let litCell;
  function lightCell(i,lit){
    list.children[i]?.toggleAttribute('data-active',lit);
    cellNumbers[i]?.toggleAttribute('data-active',lit);
    cellActions[i]?.toggleAttribute('data-active',full||lit);
  }
  function select(index,reveal=false){
    if(index!==active)closePicker();
    active=index;
    syncFx();
    const box=boxes[index],slot=at(index);
    syncPopTools(slot);
    if(litCell!==index){
      lightCell(litCell,false);
      litCell=index;
    }
    lightCell(index,true);
    if(balloons.selected()&&balloons.selected().panel!==box.panel)balloons.deselect();
    markCell(index);
    $('mangaCurrent').textContent='第 '+(index+1)+' 格';
    $('mangaQuickFit').value=$('mangaFit').value=slot.fit;
    syncZoom(slot);
    for(const id of ['mangaFlip','mangaQuickFlip'])$(id).setAttribute('aria-pressed',String(slot.flip));
    const other=sibling(box.node);
    $('mangaMergeCell').disabled=!other||!!other.axis;
    $('mangaAutoFit').disabled=!slots.some(s=>photos.has(s.id));
    showPrice();
    syncAnchorActions();
    for(const [key,name] of Object.entries(fields))$('manga'+key).value=slots[active][name];
    syncLine();
    renderRoles();
    for(const id of ['Fit','QuickFit','Zoom','QuickZoom','Flip','QuickFlip','Reset','QuickReset','Clear'])$('manga'+id).disabled=!slot.id;
    $('mangaAI').disabled=!slot.id||!!pageJob();
    $('mangaRedraw').disabled=!slot.id||!estimate||!!pageJob();
    balloons.layout(WIDTH,height,box);
    updateFocusButton();
    if(reveal)highlight.scrollIntoView({block:'nearest'});
  }
  function imageActions(i,x,y,group){
    if(!group.firstChild){
      group.className='manga-cell-actions';
      group.dataset.actions=i;
      group.innerHTML='<button type="button" data-enlarge></button><button type="button" data-replace title="换图">换图</button><button type="button" data-clear-image title="移除画格图片，不删图库原图 · Ctrl+Z 可撤销">× 删图</button>';
    }
    cellActions[i]=group;
    group.toggleAttribute('data-active',full||i===active);
    group.style.width='max(72px,'+(full?100:boxes[i].w/WIDTH*100)+'%)';
    position(group,x,y);
    // At overview scale a frame may be narrower than the three compact icons.
    group.style.left='max(0px,min('+group.style.left+',100% - 72px))';
    return group;
  }
  guides.onclick=({target})=>{
    const button=target.closest('button');
    if(!button)return;
    const {cell,pick}=button.dataset;
    balloons.deselect();
    select(Number(cell??pick??button.parentElement.dataset.actions));
    if(button.hasAttribute('data-enlarge'))return toggleFocus();
    if(button.hasAttribute('data-audit')){
      const result=checkFor(active);
      if(!accepted(result))return run(true,true,result);
      return auditResults.querySelector('[data-score="'+active+'"]').scrollIntoView({block:'nearest'});
    }
    if(button.hasAttribute('data-clear-image'))$('mangaClear').click();
    else if(cell===undefined)openPicker();
  };
  const orderDrag='application/x-manga-order';
  function numberCell(num,box,i){
    cellNumbers[i]=num;
    num.toggleAttribute('data-active',i===active);
    const next=boxes[i+1];
    const arrow=!next?'终':next.row>box.row?'↓':next.row<box.row?'↑':next.x>box.x?'→':'←';
    const label=(i+1)+' '+arrow;
    if(num.textContent!==label)num.textContent=label;
    if(num.dataset.cell!==undefined)return;
    num.dataset.cell=i;
    num.setAttribute('aria-label','第 '+(i+1)+' 格 · 拖动换序，双击放大');
    num.draggable=boxes.length>1;
    num.ondragstart=e=>{
      e.dataTransfer.effectAllowed='move';
      e.dataTransfer.setData(orderDrag,String(i));
    };
    num.ondragend=()=>markCell(active);
  }
  let guideShape;
  function renderGuides(){
    cellActions.length=cellNumbers.length=0;
    if(pageArtwork()){
      guideShape=null;
      return guides.replaceChildren(imageActions(active,0,0,document.createElement('div')));
    }
    // A divider can change reading order. Rebuild only when the sequence of
    // action groups, blank cards and handles changes during this gesture.
    const shape=boxes.map((_,i)=>at(i).id?'i':'b').join('')+edges.length;
    const fresh=drag?.edge&&shape===guideShape?null:document.createDocumentFragment();
    let index=0;
    const node=tag=>fresh?document.createElement(tag):guides.children[index++];
    boxes.forEach((box,i)=>{
      const slot=slots[i],{x,y,w,h,poly}=box;
      const left=poly.filter(p=>p[0]<x+w*.5).map(p=>p[1]);
      const right=poly.filter(p=>p[0]>=x+w*.5).map(p=>p[1]);
      const top=Math.min(y+h*.32,Math.max(Math.min(...left),Math.min(...right)));
      const bottom=Math.max(y+h*.68,Math.min(Math.max(...left),Math.max(...right)));
      const {width,height:hPx}=frameSize(i);
      if(!at(i).id){
        const card=node('div'),pick=node('button');
        if(fresh){
          card.className='manga-card';
          const copy=document.createElement('div'),title=document.createElement('strong'),words=document.createElement('span');
          title.setAttribute('translate','no');
          words.textContent=full?'写好分镜，点生成整页':'拖入图片，或点生成';
          copy.append(title,words);card.append(copy);
          pick.dataset.pick=i;pick.textContent='＋ 选图';pick.title='为第 '+(i+1)+' 格选图';
          fresh.append(card,pick);
        }
        position(card,x,y);
        Object.assign(card.style,{width:w/WIDTH*100+'%',height:h/height*100+'%',
          clipPath:'polygon('+poly.map(([u,v])=>(u-x)/w*100+'% '+(v-y)/h*100+'%').join(',')+')'});
        const copy=card.firstElementChild,title=copy.firstElementChild;
        const text=slot.description||slot.positive;
        if(title.textContent!==text)title.textContent=text;
        copy.style.transform='translateY(-'+(y+h-bottom)/h*100+'cqh)';
        const center=axis=>poly.reduce((sum,p)=>sum+p[axis],0)/poly.length;
        position(pick,center(0),center(1));
      }else{
        const group=imageActions(i,x,top,node('div'));
        fresh?.append(group);
      }
      const num=node('button');
      position(num,x,top);numberCell(num,box,i);
      num.title=['拖到另一格交换阅读顺序 · 双击放大',width+'×'+hPx,slot.description,slot.positive].join('\n');
      fresh?.append(num);
    });
    edges.forEach(({x,y,vertical},i)=>{
      const handle=node('span');
      if(fresh){
        handle.dataset.edge=i;handle.className='manga-edge '+(vertical?'vertical':'horizontal');
        handle.title='拖动放大/缩小漫画框 · 按住 Alt 暂停磁吸';fresh.append(handle);
      }
      const dragging=drag?.edge?.node===edges[i].node;
      handle.toggleAttribute('data-dragging',dragging);
      if(dragging&&drag.snap)handle.dataset.snap=drag.snap;
      else handle.removeAttribute('data-snap');
      position(handle,x,y);
    });
    if(fresh)guides.replaceChildren(fresh);
    guideShape=shape;
  }
  function render(){
    layout();
    $('mangaMargin').disabled=template==='original';
    syncLayoutMenu();
    for(const el of dialog.querySelectorAll('.manga-paper input'))el.nextElementSibling.textContent=el.value+(el.id==='mangaAngle'?'°':'');
    $('mangaEmpty').textContent=photoSlots().some(s=>s.id)?'拖图移位 · 滚轮缩放 · 双击复位':
      '点格选图 · 拖入图片 · 双击气泡改字';
    paint(canvas,1);
    renderList();renderGuides();select(active);updateStatus();
    jobControls();
    void estimatePage();
  }

  function modeState(){
    return {full,art,template,trees,slots,active,readingMap,paperAspect,pageFx,story:story.value,bubbles:balloons.data(),saver:$('mangaSaver').checked,
      settings:Object.fromEntries(settings.map(key=>[key,$('manga'+key).value]))};
  }
  function pageState(){
    return {...modeState(),pageId,sourcePage,modes,clean:$('mangaBlankBubbles').checked,
      blueprint:blueprint.checked,blueprintStrength:checkedValue(strengthsUI),
      pagePositive:$('mangaPagePositive').value,pageNegative:$('mangaPageNegative').value};
  }
  const pageTabs=$('mangaPageTabs'),railList=$('mangaRailList');
  const railPhotos=new Map(),railPainted=new WeakMap();
  let railTimer;
  const railSlots=p=>p.full&&p.art.id?[p.art]:p.slots;
  function labelRailCard(card,{full,art,slots,story}){
    const filled=full&&art.id?slots.length:slots.filter(slot=>slot.id).length;
    card.querySelector('small').textContent=filled+'/'+slots.length;
    const note=story.trim()||slots.find(slot=>slot.description)?.description;
    const caption=card.querySelector('.manga-rail-story');
    if(note)caption.setAttribute('translate','no');else caption.removeAttribute('translate');
    caption.textContent=note||'暂无剧情';
  }
  // Draw directly into a small surface. Reuse the exporter's clipping, framing,
  // typography and bubble tails without ever loading a hidden page into the editor.
  function paintRailCard(card,data,images){
    const layout=miniLayout(data,images),{width,total}=layout;
    const target=card.querySelector('canvas'),ratio=Math.min(320/width,440/total);
    target.width=Math.max(1,Math.round(width*ratio));
    target.height=Math.max(1,Math.round(total*ratio));
    drawPage(target,layout,data,images,true);
  }
  function updateRailPreview(){
    clearTimeout(railTimer);
    railTimer=setTimeout(()=>{
      if(!dialog.open)return;
      const data=modeState(),card=railList.children[bookIndex];
      const images=new Map(railSlots(data).map(({id})=>[id,photos.get(id)||railPhotos.get(id)]));
      labelRailCard(card,data);
      paintRailCard(card,data,images);
    },72);
  }
  async function loadRailThumbnails(cards){
    const token=session;
    const pending=cards.map((card,i)=>({card,data:bookPages[i]}))
      .filter(({card,data})=>railPainted.get(data)!==card);
    // Never ask the bridge to read an entire long book in one request.
    for(let start=0;start<pending.length;start+=6){
      const batch=pending.slice(start,start+6),ids=new Set();
      for(const {data} of batch){
        for(const {id} of railSlots(data||modeState()))if(id&&!railPhotos.has(id))ids.add(id);
      }
      const thumbs=ids.size?await api.image_lineage_thumbnails([...ids]):{};
      if(token!==session)return;
      await Promise.all(Object.entries(thumbs).map(async([id,src])=>{
        if(!src)return;
        const img=new Image();img.src=src;
        try{await img.decode();}
        catch(error){
          if(token===session)toast('漫画缩略图解码失败：'+error.message,true);
          return;
        }
        if(token===session)railPhotos.set(id,img);
      }));
      if(token!==session)return;
      for(const {card,data} of batch){
        if(!data){updateRailPreview();continue;}
        paintRailCard(card,data,railPhotos);
        railPainted.set(data,card);
      }
    }
  }
  function renderRail(){
    const n=bookPages.length;
    $('mangaPageTotal').textContent='('+n+')';
    $('mangaRailExport').textContent='📦 导出全部 '+n+' 页';
    $('mangaRailExport').hidden=n<2;
    const cards=bookPages.map((data,i)=>{
      const card=railPainted.get(data)||document.createElement('article');
      if(!card.firstChild){
        card.className='manga-rail-card';
        card.innerHTML='<button class="manga-rail-jump" type="button">'+
          '<span class="manga-rail-thumb"><canvas aria-hidden="true"></canvas></span>'+
          '<span class="manga-rail-label"><span></span><small></small></span><span class="manga-rail-story"></span></button>'+
          '<div class="manga-rail-actions"><button title="向前移">↑</button><button title="向后移">↓</button>'+
          '<button title="在后面插入空白页">＋</button></div>'+
          '<button class="manga-rail-delete" type="button">×</button>';
      }
      const label='第 '+(i+1)+' 页';
      card.setAttribute('aria-current',i===bookIndex?'page':'false');
      card.querySelector('.manga-rail-label span').textContent=label;
      labelRailCard(card,data||modeState());
      card.firstElementChild.onclick=()=>turnPage(i);
      const [up,down,add]=card.querySelector('.manga-rail-actions').children,remove=card.lastElementChild;
      remove.title=(n===1?'清空最后一页并重开':'删除此页')+' · Ctrl+Z 可撤销';
      for(const button of [up,down,add,remove])button.setAttribute('aria-label',label+'：'+button.title);
      up.disabled=i===0;down.disabled=i===n-1;
      up.onclick=()=>turnPage(i-1,'move',i);
      down.onclick=()=>turnPage(i+1,'move',i);
      add.onclick=()=>turnPage(i+1,'add',i);
      remove.onclick=()=>deletePage(i);
      return card;
    });
    railList.replaceChildren(...cards);
    refreshRail(cards);
  }
  function refreshRail(cards){
    const selectedCard=cards[bookIndex],token=session;
    revealPage();
    updateRailPreview();
    queueMicrotask(()=>{
      if(token===session&&selectedCard.isConnected)void loadRailThumbnails(cards).catch(error=>{
        if(token===session&&selectedCard.isConnected)toast('漫画页缩略图读取失败：'+error.message,true);
      });
    });
  }
  function revealPage(){
    railList.children[bookIndex].scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  }
  function renderPageStrip(previous){
    const n=bookPages.length;
    $('mangaMovePageLeft').disabled=bookIndex===0;
    $('mangaMovePageRight').disabled=bookIndex===n-1;
    // Navigation never reorders pages. Preserve canvases, handlers and focus.
    if(previous!==undefined){
      for(const i of [previous,bookIndex]){
        const card=railList.children[i],value=i===bookIndex?'page':'false';
        pageTabs.children[i].setAttribute('aria-current',value);
        card.setAttribute('aria-current',value);
        labelRailCard(card,bookPages[i]||modeState());
      }
      return refreshRail(Array.from(railList.children));
    }
    pageTabs.replaceChildren(...bookPages.map((_,i)=>{
      const tab=document.createElement('button');
      tab.textContent='第 '+(i+1)+' 页';
      tab.setAttribute('aria-current',i===bookIndex?'page':'false');
      tab.onclick=()=>turnPage(i);
      return tab;
    }));
    for(const id of ['mangaMovePageLeft','mangaMovePageRight','mangaOverviewToggle',
                     'mangaSaveAll','mangaExportAll'])$(id).hidden=n<2;
    $('mangaSaveAll').textContent='📦 全套存入图库 ('+n+' 页)';
    $('mangaExportAll').textContent='📦 导出全部 '+n+' 页';
    renderRail();
  }
  function activatePage(index,previous){
    bookIndex=index;
    const target=bookPages[index];
    bookPages[index]=null;
    loadPage(target,previous);
  }
  // Explicit deletion also rejects paid frames already in flight. Their
  // originals remain in the gallery; a normal Stop still keeps received art.
  function discardJobs(key,removedPage){
    for(const job of mangaBgJobs.values()){
      if(job.bookKey!==key||removedPage&&job.pageId!==removedPage)continue;
      job.discard=true;
      job.cancel();
    }
  }
  function turnPage(index,action,from=bookIndex){
    if(!action&&index===bookIndex)return;
    if(['clear','delete','reset'].includes(action)){
      const removed=from===bookIndex?pageId:bookPages[from].pageId;
      discardJobs(currentKey(),removed);
    }
    closePicker();closeCastSearch();
    session=Symbol();mergeKey=null;drag=null;
    const current=pageState();
    bookPages[bookIndex]=current;
    if(action==='add'||action==='reset'){
      // The split geometry is copied, never the frame contents, mode drafts or lettering.
      const layout=bookPages[from];
      bookPages.splice(index,action==='reset'?1:0,{...layout,pageId:newPromptCoreId(),sourcePage:false,trees:clone(layout.trees),art:blank(),slots:layout.slots.map(()=>blank()),
        active:0,modes:{},story:'',bubbles:[],pageFx:[],pagePositive:'',pageNegative:''});
    }else if(action==='clear'){
      // A mode switch must not bring back cleared artwork from the same page.
      for(const mode of [current,...Object.values(current.modes)]){
        if(mode.art?.id)clearIllustration(mode.art);
        for(const slot of mode.slots)if(slot.id)clearIllustration(slot);
        mode.bubbles=[];mode.pageFx=[];
        for(const slot of mode.slots)delete slot.fx;
      }
    }else if(action==='delete'||action==='move'){
      const [removed]=bookPages.splice(from,1);
      if(action==='move')bookPages.splice(index,0,removed);
      if(from!==bookIndex)index=bookPages.indexOf(current);
    }
    activatePage(index,action?undefined:bookIndex);
    if(action==='delete'||action==='reset'||action==='clear')detachRemovedSource();
    resetView();
    render();
    if(action)commit();
    else{
      // Navigation is saved but is not an editing step for Ctrl+Z.
      history[cursor]=snapshot();
      save(history[cursor]);
    }
    return readPhotos();
  }
  $('mangaRailAdd').onclick=$('mangaAddPage').onclick=()=>turnPage(bookPages.length,'add');
  $('mangaRailClear').onclick=()=>turnPage(bookIndex,'clear');
  $('mangaRailExport').onclick=()=>outputBook(false);
  $('mangaInsertPage').onclick=()=>turnPage(bookIndex+1,'add');
  $('mangaMovePageLeft').onclick=()=>turnPage(bookIndex-1,'move');
  $('mangaMovePageRight').onclick=()=>turnPage(bookIndex+1,'move');
  $('mangaDeletePage').onclick=()=>deletePage(bookIndex);
  function deletePage(index){
    if(bookPages.length>1)return turnPage(Math.min(index,bookPages.length-2),'delete',index);
    return turnPage(0,'reset');
  }
  const overview=$('mangaPageOverview'),books=$('mangaBookMenu');
  overview.ontoggle=async event=>{
    if(event.newState!=='open')return;
    const token=session,grid=$('mangaOverviewGrid'),all=bookPages.map(p=>p||pageState());
    const ids=new Set(all.flatMap(p=>(p.full?[p.art]:p.slots).map(s=>s.id).filter(Boolean)));
    grid.textContent='正在读取缩略图…';
    const thumbs=ids.size?await api.image_lineage_thumbnails([...ids]):{};
    if(token!==session||!overview.matches(':popover-open'))return;
    grid.replaceChildren(...all.map((data,i)=>{
      const btn=document.createElement('button'),caption=document.createElement('span');
      caption.textContent='第 '+(i+1)+' 页';
      btn.setAttribute('aria-current',i===bookIndex?'page':'false');
      btn.append(pageMini(data,thumbs),caption);
      btn.onclick=()=>{overview.hidePopover();return turnPage(i);};
      return btn;
    }));
  };
  // The native shelf lists only multi-page drafts. Keep a compact index in
  // the same project store so a one-page book is discoverable after restart.
  const shelfKey='shelf:v1',bookName=$('mangaBookName');
  const currentKey=()=>stageKey||projectId;
  const localBooks=()=>document.body.classList.contains('remote-web-client')||!api.manga_project;
  const emptyRecord=()=>({trees:[],slots:[],bubbles:[]});
  let shelf,changingBook=false;
  async function loadShelf(){
    shelf=await readProject(shelfKey)||{...emptyRecord(),entries:{},serial:0};
    if(localBooks())return;
    for(const {book_key:key,title,count} of await api.manga_books()){
      if(!shelf.entries[key])shelf.entries[key]={title:title||defaultBookName(key),count};
    }
  }
  function defaultBookName(key){
    return workflowList.find(p=>p.id===key)?.name||DeskI18n.translate('我的漫画本');
  }
  function nextBookName(){
    const titles=new Set(Object.values(shelf.entries).map(e=>e.title));
    let title;
    do title=DeskI18n.translate('新漫画 '+(++shelf.serial));while(titles.has(title));
    return title;
  }
  const dirtyBooks=new Map();
  let savedSnapshot;
  function writeProject(key,value,index=null){
    if(!localBooks())return api.save_manga_project(key,value,index);
    localStorage.setItem('nai_manga:'+key,JSON.stringify(value));
    if(index)localStorage.setItem('nai_manga:'+shelfKey,JSON.stringify(index));
  }
  async function writeBook(key,data,index){
    try{
      await writeProject(key,JSON.parse(data),index);
    }catch(error){
      dirtyBooks.set(key,{data,error});
      throw error;
    }
    dirtyBooks.delete(key);
    if(key===currentKey())savedSnapshot=data;
  }
  function enqueueWrite(write){
    // Continue serializing edits after a failure, but only a successful body
    // write for the same book can clear its error, never a shelf-only write.
    mangaProjectWrite=mangaProjectWrite.then(write,write).then(()=>{
      if(dirtyBooks.size)throw dirtyBooks.values().next().value.error;
    });
    mangaProjectWrite.catch(error=>toast('漫画工程未保存：'+error.message,true));
  }
  flushMangaProjects=async()=>{
    if(dialog.open)commit();
    for(const [key,failed] of dirtyBooks){
      enqueueWrite(()=>{
        // A newer queued edit may have succeeded or superseded the failed one.
        if(dirtyBooks.get(key)===failed)return writeBook(key,failed.data,clone(shelf));
      });
    }
    let revision;
    do{
      revision=mangaProjectWrite;
      await revision;
    }while(revision!==mangaProjectWrite);
    if(dialog.open&&history[cursor]!==savedSnapshot)throw Error('漫画正文尚未保存');
  };
  function indexBook(key,title,count){
    // Minute resolution matches the UI; typing does not rewrite the shelf on every key.
    const updated=Math.floor(Date.now()/60000)*60000,old=shelf.entries[key];
    if(old?.title===title&&old.count===count&&old.updated===updated)return;
    shelf.entries[key]={title,count,updated};
    return clone(shelf);
  }
  function renameBook(key,input){
    const old=shelf.entries[key],name=input.value.trim()||old.title;
    input.value=name;
    if(name!==old.title){
      const index=indexBook(key,name,old.count);
      enqueueWrite(()=>writeProject(shelfKey,index));
    }
    if(key===currentKey())bookName.value=name;
    return name;
  }
  function editName(input,finish){
    const original=input.value;
    input.onkeydown=e=>{
      if(e.isComposing||!['Enter','Escape'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      if(e.key==='Escape')input.value=original;
      input.blur();
    };
    input.onblur=finish;
    input.select();
  }
  bookName.onfocus=()=>{
    const key=currentKey();
    editName(bookName,()=>renameBook(key,bookName));
  };
  const currentPicture=()=>at(active).id||(!selected?.missing&&selected?.id);
  async function switchBook(key,imageId){
    if(changingBook)return;
    changingBook=true;
    try{
      if(books.matches(':popover-open'))books.hidePopover();
      await flushMangaProjects();
      if(key===undefined){
        await openMangaStudio(undefined,'book:'+newPromptCoreId(),undefined,{imageId});
      }else if(key!==currentKey()){
        const project=workflowList.find(p=>p.id===key);
        if(project&&(!workflowActive||workflow.id!==key))await enterWorkflow(project,false);
        // Reopen the document itself, even if its original gallery image is gone.
        await openMangaStudio(undefined,key);
      }
      await mangaProjectWrite;
      return true;
    }catch(error){
      toast('漫画本切换未完成：'+error.message,true);
      return false;
    }finally{changingBook=false;}
  }
  $('mangaNewBook').onclick=$('mangaBlankBook').onclick=()=>switchBook();
  $('mangaImageBook').onclick=()=>switchBook(undefined,currentPicture());
  function listedBooks(){
    return Object.entries(shelf.entries)
      .filter(([key])=>!key||key.startsWith('book:')||key.startsWith('stage:')||workflowList.some(p=>p.id===key))
      .sort((a,b)=>(b[1].updated||0)-(a[1].updated||0));
  }
  async function deleteBook(key){
    discardJobs(key);
    if(currentKey()===key){
      // Use shelf order even when the menu has never been opened. An undefined
      // target creates a clean book; wait for it before clearing the old one.
      const keys=listedBooks().map(([id])=>id),index=keys.indexOf(key);
      if(!await switchBook(keys[index+1]??keys[index-1]))return;
      if(currentKey()===key||!dialog.open)return;
    }
    changingBook=true;
    try{
      // Clear only the page document. No image, workflow or gallery deletion.
      enqueueWrite(async()=>{
        const index=clone(shelf);
        delete index.entries[key];
        if(localBooks()){
          localStorage.removeItem('nai_manga:'+key);
          await writeProject(shelfKey,index);
        }else await writeProject(key,{...emptyRecord(),deleted:true},index);
        delete shelf.entries[key];
        dirtyBooks.delete(key);
      });
      await mangaProjectWrite;
    }finally{changingBook=false;}
  }
  function bindBookDelete(button,getKey,row){
    const label=DeskI18n.original(button);
    let timer;
    function disarm(){
      clearTimeout(timer);
      button.textContent=label;
      delete button.dataset.armed;
    }
    button.onblur=disarm;
    button.onclick=async event=>{
      if(changingBook)return;
      const key=getKey(),direct=$('seamlessDirectDelete').checked;
      if(direct&&event.detail>1)return; // A double-click must not delete the next book.
      if(!direct&&button.dataset.armed!==key){
        button.dataset.armed=key;
        button.textContent='再点删本';
        timer=setTimeout(disarm,4000);
        return;
      }
      disarm();
      await deleteBook(key);
      if(!shelf.entries[key])row?.remove();
    };
    return disarm;
  }
  const resetBookDelete=bindBookDelete($('mangaDeleteBook'),currentKey);
  function bookRow(key,{title,count,updated},thumb){
    const row=document.createElement('div');
    row.dataset.book=key;
    row.setAttribute('aria-current',String(currentKey()===key));
    row.innerHTML='<button class="quiet"><span><b></b><small></small></span></button><button class="quiet">改名</button><button class="quiet manga-book-delete" aria-label="删除漫画本">×</button>';
    const [open,rename,remove]=row.children,name=open.querySelector('b');
    name.setAttribute('translate','no');
    name.textContent=open.title=title;
    const date=updated?new Date(updated).toLocaleString(document.documentElement.lang,{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'旧稿 · 时间未记录';
    open.querySelector('small').textContent=count+' 页 · '+date;
    if(thumb){
      const img=new Image();img.src=thumb;img.alt='';open.prepend(img);
    }
    open.onclick=()=>switchBook(key);
    rename.onclick=()=>{
      const input=document.createElement('input');
      input.value=name.textContent;input.maxLength=bookName.maxLength;
      input.setAttribute('aria-label','修改漫画本名称');
      open.replaceWith(input);
      input.focus();
      editName(input,()=>{
        name.textContent=open.title=renameBook(key,input);
        input.replaceWith(open);
      });
    };
    remove.title='只删这本漫画，不删图库原图';
    bindBookDelete(remove,()=>key,row);
    return row;
  }
  books.ontoggle=async event=>{
    if(event.newState!=='open')return;
    const list=$('mangaBookList'),token=session;
    $('mangaImageBook').disabled=!currentPicture();
    $('mangaImageBook').title=at(active).id?'用当前格图片新建':'用工作台预览图新建';
    list.textContent='正在读取漫画本…';
    try{await flushMangaProjects();}
    catch(error){list.textContent='漫画正文尚未保存：'+error.message;return;}
    const entries=listedBooks();
    const ids=entries.slice(0,12).filter(([key])=>key.startsWith('stage:')).map(([key])=>key.slice(6));
    const thumbs=ids.length?await api.image_lineage_thumbnails(ids):{};
    if(token!==session||!books.matches(':popover-open'))return;
    list.replaceChildren(...entries.map(([key,info])=>bookRow(key,info,key.startsWith('stage:')&&thumbs[key.slice(6)])));
  };
  function snapshot(){
    return JSON.stringify({...pageState(),stageKey,bookIndex,bookPages,cast,pinnedAnchor,
      canvasSource:liveSourceImage(),consistency:consistencyState(),
      assist:boundImage?imageMangaAssist:undefined});
  }
  board.addEventListener('change',event=>{
    if(boundImage&&$('mangaAssist').contains(event.target))commit();
  });
  const modeOf=data=>data.full?'page':data.template==='original'&&data.slots.length===1?'single':'panels';
  const modeButtons=dialog.querySelectorAll('header [data-mode]');
  function modeUI(){
    guideUI();
    const mode=board.dataset.mode=full?'page':singleImage()?'single':'panels';
    for(const b of modeButtons)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
    const run=$('mangaRun');
    run.textContent=full?'⚡ 生成整页':'按分镜生成全页';
    run.title=full?'NovelAI V5 单次生成整页漫画':'按现有分镜逐格生成整页，包括已填格';
    if(full)$('mangaGenerate').before(run);
    else $('mangaAdvanced').append(run);
    toggleSwap(false);renderCast();
  }
  function loadMode(data){
    boxes=undefined;
    pageFx=data.pageFx||[];
    ({template,trees,slots,active,readingMap=null,paperAspect=null,full=false,art=blank()}=data);
    frames.clear();story.value=data.story||'';
    // A 2.0.149 draft saved immediately after removing a photo can lack positions.
    slots=slots.map(s=>s.key?{positions:[],...s}:{...blank(),...s});
    for(const [key,value] of Object.entries(data.settings))$('manga'+key).value=value;
    // Earlier versions saved an empty placeholder bubble for every empty cell.
    const placeholder=b=>!b.text&&!b.subtext&&b.border===3&&b.size===32&&b.tail==='free'&&['round','thought'].includes(b.kind);
    balloons.load(Object.hasOwn(data,'example')?data.bubbles.filter(b=>!placeholder(b)):data.bubbles);
  }
  function boundSlot(){
    const {positive,negative,characters}=boundImage.prompt;
    return {...blank(),...fromItem(boundImage),positive,negative,characters:clone(characters)};
  }
  function resetPaper(){
    paperAspect=null;
    for(const key of settings){
      const el=$('manga'+key);
      if(el.tagName==='SELECT')el.selectedIndex=0;else el.value=el.defaultValue;
    }
    orderSelect.value=localStorage.getItem('nai_manga:reading-order')==='ltr'?'ltr':'rtl';
  }
  // Independent canvases share the cast but never overwrite each other's artwork.
  function startMode(id,initial,isPage=false){
    pageFx=[];
    full=isPage;art=blank();template=id;trees=[templates[id][2]()];readingMap=null;
    active=0;slots=initial;frames.clear();
    resetPaper();
    const single=id==='original';
    const legacy=single&&stageKey.startsWith('stage:')&&sourcePage&&boundImage&&JSON.parse(localStorage.getItem('nai_manga:lettering:'+boundImage.id));
    if(single){
      $('mangaInk').value=legacy?.frame==='black'?'#000000':legacy?.frame||'none';
      $('mangaPaper').value=legacy?.paper||'transparent';
    }
    balloons.load(legacy?.bubbles||[]);
  }
  function switchMode(next,id){
    const current=board.dataset.mode;
    if(next===current)return;
    if(next==='single'&&!modes[next]?.hasJobResult&&!stageKey.startsWith('book:')&&!pinnedAnchor&&!boundImage&&bookPages.length===1&&at(active).id)return openMangaStudio([at(active)]);
    closePicker();
    modes[current]=modeState();
    // Both generation paths use the same storyboard. Do not silently replace
    // custom splits, ordering, script or lettering with a named page preset.
    if(modes[next]?.hasJobResult)loadMode(modes[next]);
    else if(current!=='single'&&next!=='single'){
      const previous=modes[next],source=modes[current],paged=next==='page';
      const same=previous&&previous.template===template&&JSON.stringify(previous.trees)===JSON.stringify(trees);
      loadMode({...clone(source),full:paged,art:paged&&same?previous.art:blank()});
    }
    else if(modes[next])loadMode(modes[next]);
    else if(next==='single'){
      const liveBound=sourcePage&&boundImage&&hasBookImage(boundImage.id)?boundImage:null;
      const focus=liveBound?slots.find(s=>s.id===liveBound.id)||at(active):at(active);
      const lines=balloons.data().filter(b=>b.panel===focus.key);
      startMode('original',[clone(focus)]);
      if(lines.length)balloons.load(lines);
    }
    else{
      const paged=next==='page',copy=clone(slots),lines=balloons.data();
      startMode('grid2x2',copy,paged);
      balloons.load(lines);
    }
    delete modes[next];
    modeUI();
    resetView();
    if(id&&id!==template)return choose(id);
    render();commit();return readPhotos();
  }
  for(const b of modeButtons)b.onclick=()=>switchMode(b.dataset.mode);
  $('mangaSplitInstead').onclick=()=>switchMode('panels');
  function loadPage(data,previous){
    pageId=data.pageId;
    sourcePage=data.sourcePage!==false;
    loadMode(data);
    modes=data.modes||(data.other?{[modeOf(data.other)]:data.other}:{});
    $('mangaPagePositive').value=data.pagePositive||'';
    $('mangaPageNegative').value=data.pageNegative||'';
    $('mangaBlankBubbles').checked=data.clean!==false;
    blueprint.checked=data.blueprint!==false;
    for(const input of strengthsUI)input.checked=input.value===(data.blueprintStrength||'0.88');
    const visible=new Set(photoSlots().map(s=>s.id));
    for(const id of photos.keys())if(!visible.has(id)){photos.delete(id);photoPrompts.delete(id);}
    failures.clear();
    modeUI();
    renderPageStrip(previous);
  }
  function upgradeReadingOrder(data){
    // Older books stored slots in split-tree traversal order. Retain the
    // physical image, lettering and selection while switching to row numbering.
    if(Object.hasOwn(data,'readingMap'))return;
    const {cells}=miniLayout(data,photos);
    if(cells.length===data.slots.length){
      data.active=cells.findIndex(box=>box.leaf===data.active);
      data.slots=cells.map(box=>data.slots[box.leaf]);
    }
    data.readingMap=null;
  }
  function restore(data){
    bookPages=data.bookPages||[null];
    for(const p of [data,...bookPages])if(p){
      p.pageId??=newPromptCoreId();
      upgradeReadingOrder(p);
      for(const m of Object.values(p.modes||{}))upgradeReadingOrder(m);
      if(p.other)upgradeReadingOrder(p.other);
    }
    bookIndex=data.bookIndex||0;
    pinnedAnchor=data.pinnedAnchor;
    if(Object.hasOwn(data,'canvasSource'))boundImage=data.canvasSource;
    if(data.cast)cast=mangaCast(data.cast.roles,data.cast.style,data.cast);
    restoreConsistency(data.consistency,data.saver);
    if(boundImage&&data.assist){
      imageMangaAssist=data.assist;
      if(dialog.open)loadMangaAssist(imageMangaAssist);
    }
    loadPage(data);
  }
  function readProject(key){
    return localBooks()?
      JSON.parse(localStorage.getItem('nai_manga:'+key)):api.manga_project(key);
  }
  function save(data,key=currentKey()){
    const page=JSON.parse(data);
    const title=key===currentKey()?bookName.value:shelf.entries[key]?.title||defaultBookName(key);
    const index=indexBook(key,title,page.bookPages.length);
    enqueueWrite(()=>writeBook(key,data,index||(dirtyBooks.has(key)?clone(shelf):null)));
  }
  function commit(key){
    updateFillControls();
    syncLine();
    const data=snapshot();
    if(history[cursor]===data)return;
    history.splice(cursor+1);
    if(key&&mergeKey===key)history[cursor]=data;
    else{
      history.push(data);
      if(history.length>60)history.shift();
      cursor=history.length-1;
    }
    mergeKey=key;save(data);updateStatus();updateRailPreview();
  }
  function travel(step){
    if(!history[cursor+step])return;
    closePicker();
    session=Symbol();mergeKey=null;drag=null;
    const data=history[cursor+=step];
    restore(JSON.parse(data));render();updateFillControls();save(data);void readPhotos();
  }
  $('mangaUndo').onclick=()=>travel(-1);
  $('mangaRedo').onclick=()=>travel(1);
  for(const key of settings){
    const el=$('manga'+key);
    el.oninput=()=>{render();commit(key);};
    el.onchange=()=>{mergeKey=null;};
  }
  // Renumber the script, not the artwork. The page, AI and exports all
  // consume the same ordered slots; a slot's key keeps its bubbles attached.
  function renumber(path,custom){
    const current=slots[active];
    const byBox=new Map(boxes.map((b,i)=>[b,slots[i]]));
    slots=path.map(b=>byBox.get(b));
    active=slots.indexOf(current);
    readingMap=custom?path.map(b=>b.leaf):null;
    render();commit();
  }
  orderSelect.oninput=()=>{
    localStorage.setItem('nai_manga:reading-order',orderSelect.value);
    renumber(rowFlow(boxes,orderSelect.value==='rtl'),false);
  };
  orderToggle.onclick=()=>{
    orderSelect.value=orderSelect.value==='rtl'?'ltr':'rtl';
    orderSelect.dispatchEvent(new Event('input',{bubbles:true}));
  };
  function ensure(index){
    while(slots.length<=index)slots.push(blank());
    return slots[index];
  }
  // Preserve physical ownership even when a new split changes the reading tiers.
  function recut(current){
    const owners=new Map(boxes.map((box,i)=>[box.node,slots[i]]));
    readingMap=null;
    slots=miniLayout(modeState(),photos).cells.map(box=>owners.get(box.node)||blank());
    active=Math.max(0,slots.indexOf(current));
    render();
  }
  function sibling(node){
    const pair=edges.find(edge=>edge.node.a===node||edge.node.b===node)?.node;
    if(pair)return node===pair.a?pair.b:pair.a;
  }
  function cut(axis){
    if(singleImage())return switchMode('panels',{x:'duoColumns',y:'duoRows',d:'memory'}[axis]);
    const box=boxes[active];
    if(Math.min(box.w,box.h)<36){toast('此格太小，请先拉大分隔线');return;}
    const first=axis==='x'&&orderSelect.value==='rtl'?'b':'a';
    const branch=split(axis);
    branch[first]=box.node;
    box.replace(branch);
    recut(slots[active]);commit();
  }
  for(const button of $('mangaFrameBar').querySelectorAll('[data-cut]'))button.onclick=()=>cut(button.dataset.cut);
  $('mangaAddCell').onclick=()=>{
    if(full)return cut('y');
    if(singleImage())return switchMode('panels','duoRows');
    if(slots.length<boxes.length){active=slots.length;ensure(active);}
    else{trees.push({});active=slots.length;slots.push(blank());}
    render();select(active,true);commit();
  };
  function remove(i,keep){
    const current=keep||slots[i+1]||slots[i-1];
    boxes[i].replace(null);
    if(!trees.length)trees.push({});
    recut(current);detachRemovedSource();commit();void estimatePage();
  }
  $('mangaDeleteCell').onclick=()=>remove(active);
  $('mangaMergeCell').onclick=()=>{
    const other=sibling(boxes[active].node),j=boxes.findIndex(b=>b.node===other);
    if(!slots[active].id&&slots[j].id)return remove(active,slots[j]);
    remove(j,slots[active]);
  };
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
  const popPreview=$('mangaPopPreview'),popBar=$('mangaPopBar');
  const popBrush=$('mangaPopPaint'),popErase=$('mangaPopErase'),popDone=$('mangaPopDone');
  let popOwner,popTool,popDrag;
  function syncPopTools(slot){
    const enabled=!!slot.pop?.enabled;
    for(const id of ['mangaQuickPop','mangaPopToggle']){
      $(id).disabled=full||!photos.has(slot.id);
      $(id).setAttribute('aria-pressed',String(enabled));
    }
    $('mangaBleed').disabled=full;
    $('mangaBleed').setAttribute('aria-pressed',String(!!slot.bleed));
    if(popOwner&&(!enabled||popOwner!==slot))usePopBrush(null);
    popBar.hidden=!enabled;
    $('mangaPopHint').hidden=!slot.pop?.alpha;
    popErase.disabled=!slot.pop?.strokes.length;
  }
  function hasCutout(photo){
    const sample=document.createElement('canvas');
    sample.width=sample.height=96;
    const ctx=sample.getContext('2d');
    ctx.drawImage(photo,0,0,96,96);
    const pixels=ctx.getImageData(0,0,96,96).data;
    let transparent=0;
    for(let n=3;n<pixels.length;n+=4)if(pixels[n]<64)transparent++;
    return transparent>16;
  }
  $('mangaQuickPop').onclick=$('mangaPopToggle').onclick=()=>{
    const slot=at(active);
    const pop=slot.pop?{...slot.pop,enabled:!slot.pop.enabled}:
      {enabled:true,alpha:hasCutout(photos.get(slot.id)),strokes:[]};
    // Leave image outside the cut without losing the original framing when
    // toggled off. A manual zoom takes priority over this initial overscan.
    let zoom=slot.zoom;
    if(pop.enabled&&zoom<1.15){pop.previousZoom=zoom;zoom=1.15;}
    if(!pop.enabled&&zoom===1.15)zoom=pop.previousZoom??zoom;
    adjust({pop,zoom});
    if(pop.enabled&&!pop.alpha&&!pop.strokes.length)usePopBrush('paint');
  };
  $('mangaBleed').onclick=()=>{adjust({bleed:!at(active).bleed});renderGuides();void estimatePage();};
  $('mangaPopClear').onclick=()=>{
    const {zoom,pop}=at(active);
    adjust({pop:undefined,zoom:zoom===1.15?pop.previousZoom??zoom:zoom});
  };
  popBrush.onclick=()=>usePopBrush(popTool==='paint'?null:'paint');
  popErase.onclick=()=>usePopBrush(popTool==='erase'?null:'erase');
  popDone.onclick=()=>usePopBrush(null);
  function usePopBrush(tool){
    popDrag=null;
    popTool=tool;popOwner=tool?at(active):null;
    popBrush.setAttribute('aria-pressed',String(tool==='paint'));
    popErase.setAttribute('aria-pressed',String(tool==='erase'));
    popPreview.hidden=popDone.hidden=!tool;
    popPreview.width=popPreview.height=1;
    if(!tool)return;
    toolsPinned=false;balloons.deselect();showTools(false);
    page.focus({preventScroll:true});
    popPreview.width=canvas.width;popPreview.height=canvas.height;
    previewStroke();
  }
  function previewStroke(){
    const ctx=popPreview.getContext('2d'),box=boxes[active];
    ctx.setTransform(popPreview.width/WIDTH,0,0,popPreview.height/height,0,0);
    ctx.clearRect(0,0,WIDTH,height);
    // Ghost the otherwise clipped picture so a hand can be traced beyond
    // the border. This surface never enters thumbnails or exported PNGs.
    ctx.globalAlpha=.34;
    popPicture(ctx,photos.get(popOwner.id),box.image,popOwner.flip);
    if(popDrag){
      ctx.globalAlpha=.54;
      ctx.strokeStyle=popDrag.stroke.erase?'#cf4338':'#ffbd22';
      popStroke(ctx,popDrag.stroke,box.image,popOwner.flip);
    }
  }
  function appendPopPoint(event){
    const {x,y,w,h}=boxes[active].image,p=point(event),u=(p.x-x)/w;
    const points=popDrag.stroke.points;
    const a=Math.round((popOwner.flip?1-u:u)*1e5)/1e5,b=Math.round((p.y-y)/h*1e5)/1e5;
    const last=points.at(-1);
    if(!last||Math.hypot((a-last[0])*w,(b-last[1])*h)>=1)points.push([a,b]);
  }
  popPreview.onpointerdown=e=>{
    e.stopPropagation();
    if(e.button!==0||popDrag)return;
    const {w,h}=boxes[active].image;
    if(!w||!h)return;
    popDrag={id:e.pointerId,stroke:{erase:popTool==='erase',diameter:+$('mangaPopSize').value/Math.min(w,h),points:[]}};
    if(e.isTrusted)popPreview.setPointerCapture(e.pointerId);
    appendPopPoint(e);previewStroke();
  };
  popPreview.onpointermove=e=>{
    e.stopPropagation();
    if(popDrag?.id!==e.pointerId)return;
    appendPopPoint(e);previewStroke();
  };
  popPreview.onpointerup=popPreview.onpointercancel=popPreview.onlostpointercapture=e=>{
    e.stopPropagation();
    if(popDrag?.id!==e.pointerId)return;
    const stroke=popDrag.stroke;
    if(e.type==='pointerup'){
      appendPopPoint(e);
      popOwner.pop.strokes.push(stroke);
    }
    popDrag=null;
    popPreview.getContext('2d').clearRect(0,0,WIDTH,height);
    if(e.type==='pointerup'){
      paint(canvas,1);syncPopTools(popOwner);commit();
    }
  };
  popPreview.ondblclick=e=>e.stopPropagation();
  popPreview.onwheel=e=>e.stopPropagation();
  function adjust(values,key){
    Object.assign(at(active),values);
    paint(canvas,1);select(active);commit(key);
  }
  function syncZoom(slot){
    $('mangaZoom').value=$('mangaQuickZoom').value=slot.zoom;
    $('mangaZoom').nextElementSibling.textContent=slot.zoom.toFixed(2)+'×';
    $('mangaQuickZoom').nextElementSibling.textContent=Math.round(slot.zoom*100)+'%';
  }
  function setCellZoom(value){
    const slot=at(active);
    const zoom=clamp(value,minZoom,maxZoom);
    if(slot.zoom===zoom)return;
    slot.zoom=zoom;
    syncZoom(slot);paint(canvas,1);commit('zoom'+slot.key);
  }
  function zoomCell(event){
    const delta=(event.deltaY||event.deltaX)*(event.deltaMode===1?16:event.deltaMode===2?viewport.clientHeight:1);
    setCellZoom(at(active).zoom*Math.exp(clamp(-delta*.0016,-.2,.2)));
  }
  $('mangaQuickZoom').oninput=$('mangaZoom').oninput=e=>setCellZoom(+e.target.value);
  $('mangaQuickZoom').onchange=$('mangaZoom').onchange=()=>{mergeKey=null;};
  $('mangaQuickFit').innerHTML=$('mangaFit').innerHTML;
  $('mangaQuickFit').oninput=$('mangaFit').oninput=e=>adjust({fit:e.target.value,zoom:1,panX:0,panY:0});
  $('mangaQuickFlip').onclick=$('mangaFlip').onclick=()=>adjust({flip:!at(active).flip});
  $('mangaQuickReset').onclick=$('mangaReset').onclick=()=>adjust(home);
  function setResolution(mode){
    syncResolution(mode);
    resWidth.value=mangaAlignSide(+resWidth.value);
    resHeight.value=mangaAlignSide(+resHeight.value);
    render();commit();
  }
  saver.onchange=()=>setResolution(saver.checked?'auto':'hd');
  for(const el of resolutionModes)el.onchange=()=>setResolution(el.value);
  resPreset.onchange=()=>setResolution('preset');
  for(const el of [resWidth,resHeight]){
    el.oninput=previewResolution;
    el.onchange=()=>setResolution('custom');
  }
  $('mangaResSwap').onclick=()=>{
    [resWidth.value,resHeight.value]=[resHeight.value,resWidth.value];
    setResolution('custom');
  };

  // Fit in page space, including gutters, slanted cuts and bleed. Work from
  // the nearest divider out; only change the paper if the cuts hit a limit.
  matchResolution.onclick=()=>{
    const size=frameSize(active),ratio=size.width/size.height;
    if(full||singleImage())return setPaperAspect(ratio);
    const data=modeState(),current=slots[active],leaf=boxes[active].node;
    const owners=new Map(boxes.map((box,i)=>[box.node,slots[i]]));
    const measure=()=>{
      const {cells,width,total}=miniLayout(data,photos);
      return frameRatio(cells.find(cell=>cell.node===leaf),current,width,total);
    };
    let loss=Math.abs(Math.log(measure()/ratio));
    function tune(node,key,min,max,increasing){
      let best=node[key];
      for(let n=0;n<16&&loss>.0005;n++){
        const mid=(min+max)/2;
        node[key]=mid;
        const actual=measure(),error=Math.abs(Math.log(actual/ratio));
        if(error<loss){loss=error;best=mid;}
        if((actual<ratio)===increasing)min=mid;else max=mid;
      }
      node[key]=best;
    }
    let child=leaf;
    for(const {node,inset,vertical} of [...edges].reverse()){
      if(node.a!==child&&node.b!==child)continue;
      if(!inset)tune(node,'cut',.13,.87,vertical===(node.a===child));
      child=node;
    }
    if(loss>.002)tune(data,'paperAspect',.125,4,true);
    paperAspect=data.paperAspect;
    slots=miniLayout(data,photos).cells.map(box=>owners.get(box.node));
    active=slots.indexOf(current);
    Object.assign(current,{fit:loss>.002?'contain':'cover',zoom:1,panX:0,panY:0});
    render();commit();
  };

  function renderList(){
    $('mangaCount').textContent=slots.filter(s=>s.id).length+' 图 / '+boxes.length+' 格';
    list.replaceChildren(...slots.map((slot,i)=>{
      const row=document.createElement('div');
      row.dataset.slot=i;row.draggable=true;
      row.toggleAttribute('data-active',i===active);
      row.innerHTML='<button data-focus="'+i+'"><img alt="" draggable="false"><span></span></button>'+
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
      row.ondragstart=e=>e.dataTransfer.setData('application/x-manga-slot',i);
      return row;
    }));
  }
  list.onclick=event=>{
    const row=event.target.closest('[data-slot]');
    if(!row)return;
    const i=+row.dataset.slot,action=event.target.dataset;
    if('remove' in action)return remove(i);
    if('up' in action||'down' in action)swapSlots(i,i+('up' in action?-1:1));
    else select(i,true);
  };
  list.ondragover=event=>event.preventDefault();
  list.ondrop=event=>{
    const row=event.target.closest('[data-slot]'),from=event.dataTransfer.getData('application/x-manga-slot');
    if(row&&from!=='')swapSlots(+from,+row.dataset.slot);
  };

  // Decoded originals stay session-local; projects only reference gallery IDs.
  async function decodePhoto(id){
    const row=await cachedGalleryImage(id);
    if(row.missing)throw Error('原图缺失');
    const photo=new Image();
    photo.src=row.image;await photo.decode();
    return {row,photo};
  }
  async function readPhotos(){
    const token=session;
    const ids=[...new Set(photoSlots().map(slot=>slot.id).filter(id=>id&&!photos.has(id)))];
    if(!ids.length)return;
    for(let i=0;i<ids.length;i+=3){
      await Promise.all(ids.slice(i,i+3).map(async id=>{
        try{
          const {row,photo}=await decodePhoto(id);
          if(token===session){
            photos.set(id,photo);failures.delete(id);
            if(row.snapshot)photoPrompts.set(id,{snapshot:row.snapshot,folder:row.folder,title:row.title});
          }
        }catch(error){
          if(token===session)failures.set(id,error.message);
        }
      }));
      if(token!==session||!dialog.open)return;
      updateStatus();
    }
    if(token===session&&dialog.open){render();updateRailPreview();}
  }
  // Divide the available space by image aspect, accounting for every gutter.
  function weightedCut(axis,parts,gap){
    if(parts.length===1)return parts[0].tree;
    const [first,...rest]=parts;
    const span=parts.reduce((sum,p)=>sum+p.span,0)+gap*rest.length;
    return split(axis,(first.span+gap/2)/span,first.tree,weightedCut(axis,rest,gap));
  }
  const autoFitDrop=$('mangaAutoFitDrop');
  autoFitDrop.checked=localStorage.getItem('nai_manga:auto-fit')==='1';
  autoFitDrop.onchange=()=>localStorage.setItem('nai_manga:auto-fit',autoFitDrop.checked?'1':'0');
  function adaptFrames(key){
    const current=slots[active],filled=slots.filter(s=>s.id);
    if(full||singleImage()||!filled.length||filled.some(s=>!photos.has(s.id)))return;
    const gap=+$('mangaGap').value,margin=+$('mangaMargin').value;
    const width=WIDTH-2*margin,room=height-2*margin;
    // Only remove empty trailing placeholders, never a scripted or pending cell.
    const end=filled.length>1&&!pageJob()?lastUsedSlot()+1:slots.length;
    const pictures=slots.slice(0,end).map(slot=>{
      const photo=photos.get(slot.id);
      return {slot,ratio:photo?clamp(photo.naturalWidth/photo.naturalHeight,.22,4.5):1};
    });
    const wide=pictures.filter(f=>f.ratio>1.2),tall=pictures.filter(f=>f.ratio<.85);
    const hero=pictures.length===3&&wide.length===1&&tall.length===2;
    if(hero)pictures.splice(0,3,...wide,...tall);
    // Try contiguous reading-order rows, preferring the least total cover crop.
    let best;
    for(let count=Math.ceil(pictures.length/4);count<=pictures.length;count++){
      if(hero&&count!==2)continue;
      const available=room-gap*(count-1);
      if(available<=0)break;
      let start=0;
      const bands=[];
      for(let row=0;row<count;row++){
        const left=count-row,remaining=pictures.length-start;
        const min=Math.max(1,remaining-4*(left-1)),max=Math.min(4,remaining-left+1);
        let chosen,weight=Infinity;
        for(let n=min;n<=max;n++){
          if(hero&&row===0&&n!==1)continue;
          const group=pictures.slice(start,start+n);
          const sum=group.reduce((s,f)=>s+f.ratio,0);
          const natural=(width-gap*(n-1))/sum;
          const cost=Math.abs(Math.log(natural*count/available));
          if(cost<weight){chosen={group,natural};weight=cost;}
        }
        start+=chosen.group.length;
        bands.push(chosen);
      }
      const factor=available/bands.reduce((s,b)=>s+b.natural,0);
      const loss=Math.abs(Math.log(factor));
      if(!best||loss<best.loss)best={loss,bands,factor};
    }
    if(!best)return toast('画格太多，请先拉长画幅',true);
    const rtl=orderSelect.value==='rtl';
    const rows=best.bands.map(({group,natural})=>{
      const cells=group.map(f=>({tree:{},span:natural*f.ratio}));
      return {tree:weightedCut('x',rtl?cells.reverse():cells,gap),span:natural*best.factor};
    });
    trees=[weightedCut('y',rows,gap)];
    slots=pictures.map(f=>f.slot);
    for(const slot of filled)Object.assign(slot,{zoom:1,fit:'cover',panX:0,panY:0});
    active=Math.max(0,slots.indexOf(current));readingMap=null;
    resetView();render();commit(key);
  }
  $('mangaAutoFit').onclick=()=>adaptFrames();
  async function put(items,index,key=Symbol()){
    const token=session;
    if(full)Object.assign(art,fromItem(items[0]));
    else items.forEach((item,i)=>{
      const slot=ensure(index+i);
      if(slot.id!==item.id&&slot.characters){
        const keep=cast.autoRoles===false?cast.roles.map(c=>c.name):[];
        slot.positions=slot.positions.filter((_,j)=>keep.includes(slot.characters[j]?.name));
        slot.characters=slot.characters.filter(c=>keep.includes(c.name));
        if(!slot.characters.length)delete slot.characters;
      }
      Object.assign(slot,fromItem(item),{sceneId:item.sceneId||slot.sceneId});
    });
    active=index;render();select(active,true);commit(key);await readPhotos();
    if(token===session&&autoFitDrop.checked&&index===active&&at(index).id===items[0].id)adaptFrames(key);
  }
  $('mangaAppend').onclick=()=>put([library[source.selectedIndex]],full?active:slots.length);
  function syncScenes(items,importAll){
    for(const item of items){
      const linked=slots.find(s=>s.sceneId===item.sceneId);
      if(linked){
        if(linked.sourceId!==item.id)Object.assign(linked,{id:item.id,title:item.title,sourceId:item.id,pop:undefined});
      }else if(importAll){
        const index=slots.findIndex(s=>!s.id&&!s.sceneId);
        Object.assign(ensure(index<0?slots.length:index),fromItem(item),{sourceId:item.id});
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
  }

  const picker=$('mangaVisualPicker'),tray=$('mangaLibrary'),pickerSearch=$('mangaPickerSearch');
  const pickerFilters=$('mangaPickerFilters'),pickerCount=$('mangaPickerCount');
  let pickerFilter,pickerSerial=0,pickerTimer,pickingAnchor=false;
  function closePicker(){
    if(picker.hidden)return;
    endPickerDrag();
    picker.hidden=true;pickingAnchor=false;
    clearTimeout(pickerTimer);
    ++pickerSerial;
    tray.replaceChildren();
    for(const b of [$('mangaPick'),$('mangaTray'),$('mangaAnchorPick'),$('mangaAnchorChange')])b.setAttribute('aria-expanded','false');
  }
  function openPicker(forAnchor=false){
    closeCastSearch();showTools(false);
    pickingAnchor=forAnchor;
    picker.hidden=false;
    const triggers=forAnchor?[$(pinnedAnchor?'mangaAnchorChange':'mangaAnchorPick')]:[$('mangaPick'),$('mangaTray')];
    for(const b of triggers)b.setAttribute('aria-expanded','true');
    $('mangaPickerTitle').textContent=forAnchor?'📌 选择外部参考图':'🖼 看图选图';
    $('mangaPickerTarget').textContent=forAnchor?'全书共用 · 不放入画格':full?'替换整页':'填入第 '+(active+1)+' 格';
    tray.setAttribute('aria-label',forAnchor?'选择外部参考图':'选择图片填入当前格');
    $('mangaPickerExtract').parentElement.hidden=forAnchor||!!pinnedAnchor;
    pickerSearch.value='';
    pickerSearch.focus({preventScroll:true});
    const filters=[{name:'全部'},{name:'★ 收藏',favorite:true}];
    if(projectId)filters.push({name:'当前分镜',scenes:true});
    const names=new Set();
    for(const {name} of folders){
      names.add(name);
      filters.push({name:name||'未分类',folder:name});
    }
    for(const {name} of galleryCharacters){
      if(!names.has(name)&&!/^角色\s*\d*$/.test(name))filters.push({name,character:name});
    }
    pickerFilters.replaceChildren(...filters.map(filter=>{
      const btn=document.createElement('button');
      btn.textContent=filter.name;
      btn.onclick=()=>{
        pickerFilter=filter;
        for(const b of pickerFilters.children)b.setAttribute('aria-pressed',String(b===btn));
        refreshPicker();
      };
      return btn;
    }));
    pickerFilters.scrollLeft=0;
    pickerFilters.firstElementChild.click();
  }
  let draggedImage;
  function endPickerDrag(){
    draggedImage=null;
    picker.classList.remove('dragging-image');
    if(dialog.open)markCell(active);
  }
  function imageCard(item){
    const btn=document.createElement('button');
    const label=item.folder||item.character_names?.join(' · ')||(item.sceneId?'当前分镜':'未分类');
    btn.type='button';btn.draggable=!pickingAnchor;
    btn.title=[item.title,label,item.favorite&&'★ 收藏'].filter(Boolean).join(' · ');
    btn.setAttribute('aria-label',btn.title);
    const img=thumbnail(item.id,item.thumb);
    img.draggable=false;
    btn.append(img);
    btn.ondragstart=e=>{
      draggedImage=item;
      e.dataTransfer.effectAllowed='copy';
      e.dataTransfer.setData(GALLERY_DRAG_MIME,item.id);
      // Do not detach the source node until the browser finishes the drag.
      requestAnimationFrame(()=>{if(draggedImage===item)picker.classList.add('dragging-image');});
    };
    btn.ondragend=endPickerDrag;
    btn.onclick=()=>chooseImage(item);
    return btn;
  }
  function refreshPicker(delay=0){
    clearTimeout(pickerTimer);
    const serial=++pickerSerial,ids=[];
    const {favorite=false,folder=null,character=null,scenes}=pickerFilter;
    const query=pickerSearch.value.trim();
    tray.replaceChildren();tray.scrollTop=0;
    pickerCount.textContent='正在读取图库…';
    async function more(){
      try{
        let page;
        if(scenes){
          const images=workflowMangaItems().filter(row=>sendTagKey(row.title).includes(sendTagKey(query)));
          page={images,total:images.length};
        }else page=await api.gallery_more(query,favorite,folder,null,character,ids,40);
        if(serial!==pickerSerial)return;
        if(!page)return refreshPicker();
        pickerCount.textContent=page.total+' 张图片';
        if(!page.total){tray.textContent='暂无匹配图片，换个关键词或从本地导入。';return;}
        ids.push(...page.images.map(item=>item.id));
        tray.append(...page.images.map(imageCard));
        if(page.hasMore){
          const next=document.createElement('button');
          next.className='manga-more-images';next.textContent='加载更多';
          next.onclick=()=>{next.remove();more();};
          tray.append(next);
        }
        await loadThumbnails(tray);
      }catch(error){
        if(serial===pickerSerial)pickerCount.textContent='读取失败：'+error.message;
      }
    }
    pickerTimer=setTimeout(more,delay);
  }
  pickerSearch.oninput=()=>refreshPicker(120);
  $('mangaPickerClose').onclick=closePicker;
  picker.onclick=event=>{if(event.target===picker)closePicker();};
  $('mangaLocalImport').onclick=async event=>{
    const btn=event.currentTarget,token=session;
    btn.disabled=true;
    try{
      const ids=await api.import_images();
      if(!ids.length)return;
      castGallery=null;
      await refreshImages();
      if(session!==token||picker.hidden)return;
      renderLibrary(projectId?workflowMangaItems():[]);
      if(ids.length===1){
        const titles=await api.image_titles(ids);
        if(session===token&&!picker.hidden)await chooseImage({id:ids[0],title:titles[ids[0]]});
      }else{
        openPicker(pickingAnchor);
      }
    }catch(error){
      toast('导入失败：'+error.message,true);
    }finally{btn.disabled=false;}
  };
  async function chooseImage(item,rest=[]){
    const token=session,index=active,slot=at(index),extract=$('mangaPickerExtract').checked;
    const pin=pickingAnchor;
    closePicker();
    page.focus({preventScroll:true});
    if(pin)return pinImage(item.id);
    if(followsImageDraft()&&boundImage?.id!==item.id){
      await openMangaStudio([item]);
      if(rest.length&&boundImage?.id===item.id){
        const next=session;
        await switchMode('panels');
        if(session===next)await put(rest,lastUsedSlot()+1);
      }
      return;
    }
    const key=Symbol();
    const prevId=slot.id,hadBound=boundImage&&hasBookImage(boundImage.id);
    await put([item,...rest],index,key);
    if(token!==session||slot!==at(active)||slot.id!==item.id)return;
    const data=photoPrompts.get(item.id);
    if(!data)return;
    const prompt=archivedPromptDraft(data.snapshot);
    const replacedImage=prevId&&prevId!==item.id;
    const boundGone=!boundImage||!hasBookImage(boundImage.id);
    const soleImage=slots.filter(s=>s.id).length===1;
    if(!full&&(replacedImage||!slot.positive&&!slot.negative)){
      const {positive,negative,characters}=composePromptCores(prompt);
      Object.assign(slot,{positive,negative,characters});
      delete slot.userPositive;delete slot.scriptChanged;
      select(active);commit(key);
    }
    if(boundGone||soleImage||!hadBound){
      bindBoardSource(item.id,data,extract);
      void estimatePage();commit(key);
      return;
    }
    if(pinnedAnchor||!extract||boundImage&&item.id!==boundImage.id)return;
    const next=mangaSourceCast(prompt);
    const style=next.style.positive&&(cast.autoStyle||!cast.style.positive&&!cast.style.negative);
    const roles=next.roles.filter(c=>c.identity_tags||c.outfit_tags);
    const actors=roles.length&&(cast.autoRoles||cast.roles.every(c=>/^角色\s*\d+$/.test(c.name)&&!c.identity_tags&&!c.outfit_tags&&!c.negative_tags));
    if(!style&&!actors)return;
    if(style){applyStyle(next.style,true);cast.autoStyle=true;}
    if(actors){
      cast.roles=roles;cast.autoRoles=cast.lock_identity=cast.lock_outfit=true;
      for(const actor of roles)syncPanelRole(actor);
    }
    renderCast();commit(key);
  }
  function point(event){
    const rect=canvas.getBoundingClientRect();
    return {x:(event.clientX-rect.left)/rect.width*WIDTH,y:(event.clientY-rect.top)/rect.height*height};
  }
  function hit({x,y}){
    let index=-1;
    boxes.forEach(({poly,leaf},i)=>{
      if(index>=0&&boxes[index].leaf>leaf)return;
      if(poly.every(([a,b],j)=>{
        const [u,v]=poly[(j+1)%poly.length];
        return (u-a)*(y-b)-(v-b)*(x-a)>=-.01;
      }))index=i;
    });
    return index<0&&full&&art.id?active:index;
  }
  async function importDropped(files){
    const items=droppedGalleryImages(files);
    if(!items.length||items.some(({file})=>!(/\.(png|jpe?g|webp)$/i.test(file.name))))
      throw Error('请拖入 PNG、JPG 或 WebP 图片');
    const ids=[];
    for(const {file,sidecar} of items){
      const encoded=await readDroppedFile(file);
      ids.push(sidecar?await api.import_bytes(file.name,encoded,await readDroppedFile(sidecar)):
        await api.import_bytes(file.name,encoded));
    }
    castGallery=null;
    const [titles]=await Promise.all([api.image_titles(ids),refreshImages()]);
    return ids.map(id=>({id,title:titles[id]}));
  }
  page.ondragover=e=>{
    e.preventDefault();e.stopPropagation();
    const i=hit(point(e));
    if(i<0){markCell(active);return;}
    e.dataTransfer.dropEffect=e.dataTransfer.types.some(t=>t===orderDrag||t==='application/x-manga-slot')?'move':'copy';
    markCell(i,true);
    if(e.dataTransfer.types.includes(orderDrag))highlight.dataset.drop=DeskI18n.translate('与第 '+(i+1)+' 格交换阅读顺序');
  };
  page.ondragleave=e=>{if(!page.contains(e.relatedTarget))markCell(active);};
  page.ondrop=async e=>{
    e.preventDefault();e.stopPropagation();
    $('imageStage').classList.remove('dragover');
    markCell(active);
    const i=hit(point(e));
    if(i<0)return;
    const moving=e.dataTransfer.getData(orderDrag);
    if(moving!==''){
      const j=Number(moving);
      if(j===i||!Number.isInteger(j)||!boxes[j])return;
      const path=boxes.slice();
      [path[i],path[j]]=[path[j],path[i]];
      return renumber(path,true);
    }
    const from=e.dataTransfer.getData('application/x-manga-slot');
    if(from!=='')return swapSlots(+from,i);
    const raw=e.dataTransfer.getData(GALLERY_DRAG_MIME),files=[...e.dataTransfer.files];
    const card=draggedImage,token=session,target=at(i);
    balloons.deselect();select(i);closePicker();
    try{
      let items;
      if(raw){
        const ids=raw.startsWith('[')?JSON.parse(raw):[raw];
        items=ids.map(id=>card?.id===id?card:library.find(item=>item.id===id)||galleryCards.get(id)?.image).filter(Boolean);
        clearGalleryDrag();
      }else if(files.length){
        status.textContent='正在导入第 '+(i+1)+' 格…';
        items=await importDropped(files);
        if(token!==session)return;
        renderLibrary(projectId?workflowMangaItems():[]);
      }else return;
      if(token!==session||target!==at(i)||active!==i)return toast('画格已切换，未替换图片');
      if(items.length)await chooseImage(items[0],items.slice(1));
    }catch(error){
      if(token===session){updateStatus();toast('放入图片失败：'+error.message,true);}
    }
  };
  function dividerDrag(start,edge){
    // Diagonal rows can overlap in screen space. Exclude the moving subtree by traversal order.
    const targets=[.25,1/3,.5,2/3,.75].map(cut=>({cut,label:Math.round(cut*1000)/10+'%'}));
    const index=edges.indexOf(edge);
    for(const [i,other] of edges.entries()){
      if(i>=index&&i<edge.subtreeEnd)continue;
      if(other.vertical!==edge.vertical||other.slope!==edge.slope)continue;
      targets.push({cut:(other.limit-edge.min)/edge.range,label:'已对齐'});
    }
    const max=edge.inset ? .66 : .87;
    const radius=Math.min(.05,7*WIDTH*Math.hypot(1,edge.slope)/(canvas.getBoundingClientRect().width*edge.range));
    return {start,edge,cut:edge.node.cut,max,radius,targets:targets.filter(t=>t.cut>=.13&&t.cut<=max)};
  }
  page.onpointerdown=e=>{
    if(e.button!==0||e.target.closest('.manga-bubble,.manga-handle,[data-cell],[data-pick],.manga-cell-actions,.bubble-inline'))return;
    page.focus({preventScroll:true});
    const start=point(e),edge=edges[e.target.dataset.edge];
    balloons.deselect();
    if(edge)drag=dividerDrag(start,edge);
    else{
      const i=hit(start);
      if(i<0)return;
      select(i);
      if(list.parentElement.open)list.children[i]?.scrollIntoView({block:'nearest'});
      const slot=at(i);
      if(!swap&&!slot.id)return openPicker();
      drag={start,i,slot,box:full?{w:WIDTH,h:height}:boxes[i],panX:slot.panX,panY:slot.panY};
    }
    drag.id=e.pointerId;
    if(e.isTrusted)page.setPointerCapture(e.pointerId);
  };
  let hovered;
  function hoverCell(index){
    const group=cellActions[index];
    if(hovered===group)return;
    hovered?.removeAttribute('data-hover');
    hovered=group;
    hovered?.setAttribute('data-hover','');
  }
  page.onpointerleave=()=>hoverCell(-1);
  page.onpointermove=e=>{
    if(!drag)return hoverCell(hit(point(e)));
    if(drag.id===e.pointerId)queueMangaMove(drag,e,movePanel);
  };
  function movePanel(e,owner){
    if(drag!==owner)return;
    const {x,y}=point(e),{start,edge,slot,box}=drag,dx=x-start.x,dy=y-start.y;
    if(edge){
      const cut=drag.cut+edge.project(dx,dy)/edge.range;
      edge.node.cut=clamp(cut,.13,drag.max);
      drag.snap='';
      let nearest=drag.radius;
      if(!e.altKey)for(const target of drag.targets){
        const distance=Math.abs(cut-target.cut);
        if(distance>=nearest)continue;
        nearest=distance;edge.node.cut=target.cut;drag.snap=target.label;
      }
      layout();paint(canvas,1);renderGuides();previewResolution();select(active);
    }else{
      const target=full?-1:hit({x,y});
      const cross=(swap||!slot.pop?.enabled)&&target>=0&&target!==drag.i;
      markCell(cross?target:active,cross);
      if(swap)return;
      const image=full?artImage:box.image;
      if(!image)return;
      const pan=(origin,delta,span,drawn)=>{
        if(cross)return origin;
        const visible=fitPan(slot,origin,span,drawn);
        return fitPan(slot,visible+delta/span,span,drawn);
      };
      const panX=pan(drag.panX,dx,box.w,image.w),panY=pan(drag.panY,dy,box.h,image.h);
      if(slot.panX===panX&&slot.panY===panY)return;
      Object.assign(slot,{panX,panY});
      paint(canvas,1);
    }
  }
  page.onpointerup=page.onpointercancel=page.onlostpointercapture=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    flushMangaMove(drag,movePanel);
    const {i,edge,slot,panX,panY}=drag;drag=null;
    markCell(active);
    const target=!edge&&!full&&(swap||!slot.pop?.enabled)&&e.type==='pointerup'?hit(point(e)):-1;
    if(target>=0&&target!==i){
      Object.assign(slot,{panX,panY});
      paint(canvas,1);
      if(swap)return swapSlots(i,target);
      // Direct drag moves the illustration, its framing and lettering. Keep
      // each storyboard description and workflow scene in its original cell.
      for(const key of ['id','title','key','pop',...Object.keys(home)])
        [slots[i][key],slots[target][key]]=[slots[target][key],slots[i][key]];
      active=target;render();
    }
    if(edge){
      const handle=guides.querySelector('[data-dragging]');
      handle?.removeAttribute('data-dragging');
      handle?.removeAttribute('data-snap');
      renderList();syncGuidePreview();void estimatePage();
    }
    commit();
  };
  page.onwheel=e=>{
    const i=hit(point(e));
    if(i<0||!at(i).id||e.target.closest('.manga-bubble'))return;
    e.preventDefault();if(i!==active)select(i);
    zoomCell(e);
  };
  page.ondblclick=e=>{
    const number=e.target.closest('[data-cell]');
    if(number){select(+number.dataset.cell);return toggleFocus();}
    if(e.target.closest('.manga-bubble,.manga-handle,.manga-cell-actions,[data-pick],[data-cell]'))return;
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
    const i=active,slot=at(i),box=boxes[i],id=slot.id;
    if(!photos.has(id))return toast('请先在当前格放入一张可用的图片',true);
    const frame={...(full?artImage:box.image||box),panel:box.panel},w=WIDTH,h=height,flip=slot.flip;
    return runMangaJob('AI 配台词中',[i],async job=>{
      const {bubbles}=await job.wait(api.ai_suggest_manga_bubbles(id,mangaBubbleHint(cellContext(box)),balloons.language()));
      if(!bubbles.length)throw Error('未返回可用台词');
      const cell=changeCell(job,i,{},job.work.full);
      cell.suggestions=balloons.suggest(flip?bubbles.map(b=>({...b,x:1-b.x,tail_x:1-b.tail_x})):bubbles,frame,w,h);
      await publish(job,[cell]);
      return {title:'AI 配台词完成',detail:'已加入 '+bubbles.length+' 条文字'};
    });
  };
  async function returnToScene(resize){
    const box=boxes[active],slot=slots[active];
    const size=frameSize(active),context=cellContext(box);
    const index=active,key=projectId,record=JSON.parse(snapshot());
    if(!await closeLiveMangaBoard())throw Error('漫画正文尚未保存，未切换');
    $('galleryTheaterDialog').close();
    if(key&&(!workflowActive||workflow.id!==key))await enterWorkflow({id:key},false);
    if(!resize){
      if(!workflowActive)return enterWorkflow({id:workflowList[0].id});
      if(slot.sceneId)await switchWorkflowScene(slot.sceneId,false);
      showMangaScenes();return;
    }
    const existing=workflowActive&&workflow.scenes[index];
    const vacant=existing&&!existing.image_id&&!record.slots.some(s=>s.sceneId===existing.id);
    const target=await editMangaFrame(slot.sceneId||(vacant?existing.id:null),record.saver,context);
    // The legacy scene editor guesses a size from aspect alone. Carry the
    // book's actual quoted dimensions through the hand-off as well.
    if(!workflowActive||workflow.id!==target.projectId||workflow.active!==target.sceneId)
      throw Error('分镜已切换，未改动其他镜头');
    if(draft.width!==size.width||draft.height!==size.height){
      Object.assign(draft,size);
      Object.assign(workflowScene().mangaFrame,size);
      workflowEdited();renderDraft();
      if(await flush()===false)throw Error('本格分辨率未能保存');
    }
    record.slots[index].sceneId=target.sceneId;
    record.stageKey='';
    save(JSON.stringify(record),target.projectId);
    await mangaProjectWrite;
  }
  $('mangaReturnScene').onclick=()=>returnToScene(false).catch(error=>toast(error.message,true));
  $('mangaEditFrame').onclick=()=>returnToScene(true).catch(error=>toast(error.message,true));
  $('mangaCastFull').onclick=async()=>{
    await returnToScene(false);
    $('mangaCastBible').open=true;
    $('mangaCastBible').scrollIntoView({block:'nearest'});
  };
  $('mangaCoordsBtn').onclick=()=>returnToScene(!slots[active]?.sceneId).then(openCharacterCoords).catch(error=>toast(error.message,true));
  async function encodeBookPage(job,data,scale,loaded){
    const images=new Map();
    for(const {id} of railSlots(data)){
      if(!id||images.has(id))continue;
      images.set(id,loaded.get(id)||(await job.wait(decodePhoto(id))).photo);
    }
    const layout=miniLayout(data,images),{width,total,photo}=layout;
    const size=data.full&&mangaResolutionFor(width/total,job.resolution);
    const surface=document.createElement('canvas');
    [surface.width,surface.height]=outputDimensions(scale,width,total,photo,size,data.paperAspect);
    drawPage(surface,layout,data,images);
    // PNG compression is async. Do not replace the active document or touch
    // the preview image map while exporting a different book.
    const blob=await new Promise(resolve=>surface.toBlob(resolve,'image/png'));
    surface.width=surface.height=0;
    if(!blob)throw Error('PNG 编码失败，请降低导出倍率');
    return {blob,parent:data.full&&data.art.id||photo&&data.slots[0].id||null};
  }
  function outputBook(toGallery,all=true){
    const title=toGallery?(all?'全套存入图库':'存入图库'):(all?'导出全部':'导出当前页');
    return runMangaJob(title,[],async job=>{
      const pages=all?bookPages.map(p=>p?clone(p):job.work):[job.work];
      const total=pages.length,scale=+job.work.settings.Scale,destination=folder.value,loaded=new Map(photos);
      let target,done=0;
      try{
        if(all&&!toGallery){
          job.progress(title,'请选择导出位置',0,total);
          target=await api.begin_manga_export(total);
          if(!target)return job.cancel();
        }
        for(const [i,data] of pages.entries()){
          if(job.cancelled)return;
          const label='第 '+(all?i+1:job.pageIndex+1)+' 页';
          job.progress(title+' ('+(i+1)+'/'+total+')','正在绘制'+label,i,total);
          const {blob,parent}=await encodeBookPage(job,data,scale,loaded);
          if(job.cancelled)return;
          if(toGallery||all){
            const image='data:image/png;base64,'+await job.wait(readDroppedFile(blob));
            if(toGallery)await api.save_composed_image(image,DeskI18n.translate(all?'漫画本 · '+label:'漫画拼页'),destination,parent);
            else await api.export_manga_page(target.token,i+1,image);
          }else{
            const link=document.createElement('a');
            link.download=DeskI18n.translate('漫画拼页')+'.png';link.href=URL.createObjectURL(blob);
            link.click();
            setTimeout(()=>URL.revokeObjectURL(link.href),60000);
          }
          done++;
        }
        return {title:title+'完成 · '+done+' 页',detail:toGallery?'已存入 '+(destination||'未分类'):all?target.folder:'已发起 PNG 下载'};
      }catch(error){
        throw Error('已完成 '+done+' / '+total+' 页 · '+error.message,{cause:error});
      }finally{
        if(target)await api.end_manga_export(target.token);
        if(toGallery&&done)await refreshImages(true);
      }
    },'export');
  }
  $('mangaSaveAll').onclick=$('mangaRailSave').onclick=()=>outputBook(true);
  $('mangaExportAll').onclick=()=>outputBook(false);
  $('mangaSave').onclick=()=>outputBook(true,false);
  $('mangaExport').onclick=()=>outputBook(false,false);
  $('mangaClose').onclick=closeLiveMangaBoard;
  dialog.oncancel=event=>{event.preventDefault();void closeLiveMangaBoard();};
  dialog.onkeydown=event=>{
    if(event.key!=='Escape'||event.isComposing)return;
    event.stopPropagation();
    if(popTool){event.preventDefault();return usePopBrush(null);}
    if(!picker.hidden){closePicker();return;}
    if(!castDrawer.hidden){closeCastSearch();return;}
    if(castQuick.open){castQuick.open=false;return;}
    if(focusedPanel&&!board.querySelector(':popover-open')){event.preventDefault();return resetView();}
    if(!board.querySelector(':popover-open')){event.preventDefault();void closeLiveMangaBoard();}
  };
  window.addEventListener('keydown',event=>{
    if(!dialog.open||board.hidden||event.defaultPrevented||event.isComposing)return;
    const key=event.key.toLowerCase();
    if(event.altKey&&key==='m'&&!event.ctrlKey&&!event.metaKey){
      if(document.querySelector('dialog[open]:not(#mangaStudioDialog,#aiQuickSwitcherPopover)'))return;
      event.preventDefault();event.stopPropagation();
      if(!event.repeat)modelButton.click();
      return;
    }
    if(event.altKey||document.querySelector('dialog[open]:not(#mangaStudioDialog)'))return;
    if(isTextEntry(event.target)&&!event.target.matches('input[type=range],input[type=checkbox]'))return;
    if(key==='delete'||key==='backspace'){
      event.preventDefault();event.stopPropagation();
      if(!event.repeat)balloons.removeSelected();
      return;
    }
    if(!(event.ctrlKey||event.metaKey)||!['s','z','y'].includes(key))return;
    event.preventDefault();event.stopPropagation();
    if(key==='s')flushMangaProjects().catch(error=>toast(error.message,true));
    else travel(event.shiftKey||key==='y'?1:-1);
  },true);
  dialog.onclose=()=>{
    if(dialog.open||board.hidden&&!dialog.hidden)return;
    usePopBrush(null);
    resetBookDelete();
    dialog.hidden=false;
    if(workflowActive)syncCastReference();
    else $('mangaCastReference').checked=false;
    board.hidden=true;
    closePicker();closeCastSearch();castGallery=null;
    for(const menu of board.querySelectorAll(':popover-open'))menu.hidePopover();
    modelChanges.disconnect();canvasResize.disconnect();
    document.body.classList.remove('manga-board-on');
    syncMangaEntries();
    $('leftSidebar').querySelector('.manga-assist-nav').after($('mangaAssist'));
    drag=null;
    cancelViewWheel();
    session=null;++quoteSerial;clearTimeout(quoteTimer);canvas.width=canvas.height=0;
    clearTimeout(railTimer);railList.replaceChildren();railPhotos.clear();
    photos.clear();photoPrompts.clear();failures.clear();balloons.load([]);
    resetPaper();
    story.value=line.value=$('mangaPagePositive').value=$('mangaPageNegative').value='';
    for(const key of Object.keys(fields))$('manga'+key).value='';
    $('mangaCastQuickPositive').value=$('mangaCastQuickNegative').value='';
    roster.replaceChildren();rolePicker.replaceChildren();
    $('mangaLibrary').replaceChildren();source.replaceChildren();folder.replaceChildren();list.replaceChildren();
  };
  function showBoard(){
    $('galleryTheaterDialog').close();
    showLineageEditor();
    document.body.classList.add('manga-board-on');
    board.dataset.sourceImage=boundImage?.id||'';
    dialog.hidden=board.hidden=false;
    syncMangaEntries();
    if(!dialog.open){
      dialog.show();
      page.focus({preventScroll:true});
    }
    void loadMangaDirector();
  }
  return async function openMangaStudio(items,pid,resumeId,fresh){
    const direct=items===undefined;
    const sourceId=resumeId||fresh?.imageId;
    const image=sourceId?{id:sourceId}:pid!==undefined?null:direct?(selected&&!selected.missing?selected:null):items.length===1?items[0]:null;
    const loose=pid?.startsWith('book:')||pid?.startsWith('stage:');
    const key=loose?'':pid??(direct&&!image&&workflowActive?workflow.id:'');
    const stage=loose?pid:image?'stage:'+image.id:!key&&pid===undefined?direct?'book:workspace':'book:'+newPromptCoreId():'';
    if(dialog.open&&(direct||image&&singleImage())&&stage===stageKey&&key===projectId)return showBoard();
    if(!await closeLiveMangaBoard())return;
    const token=session=Symbol(),selection=selected?.id;
    // An off-screen merge may have arrived while the original was decoding.
    // Re-read only the document if its queued revision changed during open.
    let saved,revision;
    const rowTask=image&&!image.snapshot?cachedGalleryImage(image.id):image;
    const shelfTask=shelf||loadShelf();
    let row;
    do{
      revision=mangaProjectWrite;
      await revision;
      [saved,row]=await Promise.all([
        !fresh&&(key||direct||image)?readProject(key||stage):null,rowTask,shelfTask
      ]);
    }while(revision!==mangaProjectWrite&&token===session);
    if(token!==session||selection!==selected?.id)return;
    const sourceDraft=row?archivedPromptDraft(row.snapshot):draft;
    projectId=key;stageKey=stage;
    bookName.value=shelf.entries[currentKey()]?.title||(stage.startsWith('book:')?nextBookName():row?.title||defaultBookName(key));
    bookPages=[null];bookIndex=0;pageId=newPromptCoreId();sourcePage=true;
    pinnedAnchor=undefined;
    boundImage=row?boardSource(row.id,row):null;
    imageMangaAssist={...mangaAssistDefaults,enabled:false};
    $('mangaLockDraft').textContent=boundImage?'锁定当前原图':'锁定当前画稿';
    const scenes=key?workflowMangaItems():[];
    history=[];cursor=-1;savedSnapshot=undefined;mergeKey=null;drag=null;toolsPinned=false;
    closePicker();closeCastSearch();
    for(const detail of dialog.querySelectorAll('details[open]'))detail.open=false;
    dialog.querySelector('.manga-inspector').scrollTop=tools.scrollTop=0;
    photos.clear();photoPrompts.clear();failures.clear();
    modes={};boxes=undefined;frames.clear();estimate=null;
    writeOnly.checked=false;
    cast=key&&hasMangaCast()?mangaCast(workflow.cast_bible,clone(workflow.unified_style),workflow):
      {...(loose&&!row?mangaCast([],{positive:'',negative:''}):mangaSourceCast(sourceDraft)),autoStyle:true,autoRoles:true};
    story.value=$('mangaPagePositive').value=$('mangaPageNegative').value='';
    $('mangaSaver').checked=$('mangaBlankBubbles').checked=true;
    blueprint.checked=true;
    for(const input of strengthsUI)input.checked=input.defaultChecked;
    // A matching guest panel never proves ownership. Older image drafts had no stageKey.
    const resume=saved&&!saved.deleted&&(!saved.example||saved.slots.some(s=>s.id))&&(!image||
      (saved.stageKey?saved.stageKey===stage:saved.slots[0]?.id===image.id));
    if(resume){
      // stageKey owns the book. It is not permission to restore a deleted actor
      // or to overwrite the book's explicit casting with the editor's preview.
      const sameSource=image&&!saved.pinnedAnchor&&(Object.hasOwn(saved,'canvasSource')?
        saved.canvasSource?.id===image.id:saved.slots.some(s=>s.id===image.id));
      if(sameSource){
        saved.canvasSource=boundImage;
        if(saved.cast?.autoStyle&&(cast.style.positive||cast.style.negative))saved.cast.style=cast.style;
        if(saved.cast?.autoRoles&&cast.roles.length)saved.cast.roles=cast.roles;
      }
      restore(saved);
      // The preview's "add text" command targets its own image, not the last page read.
      if(!direct&&image&&!sourcePage){
        const sourceIndex=bookPages.findIndex(p=>p?.sourcePage);
        if(sourceIndex!==-1){
          bookPages[bookIndex]=pageState();
          activatePage(sourceIndex);
        }
      }
      if(sameSource&&!full&&sourcePage&&bookPages.length===1){
        const hero=slots.findIndex(s=>s.id===image.id);
        if(hero>=0)active=hero;
      }
    }
    else{
      restoreConsistency();
      const initial=key?workflow.scenes.map(scene=>({...blank(),sceneId:scene.id,description:scene.title,
        positive:scene.positive,negative:scene.negative})):image?[boundSlot()]:
        loose?[blank()]:direct?[{...blank(),positive:draft.positive,negative:draft.negative}]:items.map(item=>({...blank(),...fromItem(item)}));
      const count=initial.length;
      startMode(!direct&&image?'original':count===3?'impact':count>4?'grid2x3':'grid2x2',initial);
      modeUI();
    }
    if(!full&&key&&sourcePage)syncScenes(scenes,!resume||!direct);
    $('mangaImport').hidden=!scenes.length;
    $('mangaReturnScene').hidden=!workflowActive&&!workflowList.length;
    renderLibrary(scenes);
    const destinations=new Set(['漫画/成品页','漫画/分镜素材','漫画',...folders.map(f=>f.name),'']);
    folder.replaceChildren(...Array.from(destinations,name=>new Option(name||'未分类',name)));
    folder.value='漫画/成品页';
    showBoard();
    renderPageStrip();
    board.append($('mangaAssist'));
    syncVision();
    modelChanges.observe($('chatReasoningMode'),{childList:true});
    modelChanges.observe($('aiQuickSwitcherBtn'),{childList:true,subtree:true});
    canvasResize.observe(canvas);
    canvasResize.observe(railList);
    if(!direct&&image&&!singleImage())return switchMode('single');
    render();commit();
    resetView();
    await readPhotos();
  };
})();
