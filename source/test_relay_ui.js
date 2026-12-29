'use strict';
// Execute the desktop UI, with a local bridge and no browser, clipboard or network access.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'ui',name),'utf8');
const html=read('index.html');
const source=new vm.Script(read('locale.js')+'\n'+read('app.js'),{filename:'ui/app.js'});
const keyPrefix=['sk','shang',''].join('-');
const site='https://nai.shangworlds.com';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const noop=()=>{};

async function desktop(overrides={},mocks={}){
  const calls=[],clipboard=[],elements=new Map(),actions=new Map();
  let focus;
  function element(id){
    const tag=html.match(new RegExp('<[^>]* id="'+id+'"[^>]*>'))?.[0]||'';
    const value=tag.match(/ value="([^"]*)"/)?.[1]||'';
    const el={id,value,defaultValue:value,hidden:tag.includes(' hidden'),open:tag.includes(' open'),
      dataset:{},style:{},parentElement:{},classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},
      focus(){focus=id;},checkValidity:()=>true,addEventListener(name,fn){this[name]=fn;},
      scrollIntoView:noop,removeAttribute:noop,append:noop,replaceChildren:noop,setAttribute:noop,
      querySelector:()=>({}),get valueAsNumber(){return this.value===''?NaN:Number(this.value);}};
    if(tag.startsWith('<select')){
      el.options=[];
      el.add=item=>el.options.push(item);
      el.replaceChildren=(...items)=>{el.options=items;el.selectedIndex=items.length?0:-1;};
      Object.defineProperty(el,'value',{get:()=>el.options[el.selectedIndex]?.value||'',
        set:v=>{el.selectedIndex=el.options.findIndex(item=>item.value===v);}});
    }
    return el;
  }
  const $=id=>{
    if(!elements.has(id))elements.set(id,element(id));
    return elements.get(id);
  };
  const tabs=['official','third_party','shang_relay'].map((channel,i)=>({dataset:{channel},setAttribute:noop,
    getAttribute:()=>['relayOfficial','relayThird','relayShang'][i]}));
  const buttons=['afdian','manual','epay'].map(channelType=>({dataset:{relay:'order',channelType}}));
  const dialog=$('accountDialog'),controls=$('relayControls');
  controls.querySelectorAll=s=>s==='[data-channel]'?tabs:s==='[data-channel-type]'?buttons:[];
  controls.querySelector=s=>{
    const name=s.match(/"([^"]+)"/)[1];
    if(!actions.has(name))actions.set(name,{dataset:{relay:name}});
    return actions.get(name);
  };
  const document={getElementById:$,body:element('body'),addEventListener:noop,createElement:()=>element('row')};
  const ctx=vm.createContext({document,URL,window:{addEventListener:noop,confirm:()=>true},setTimeout:noop,
    clearTimeout:noop,setInterval:noop,clearInterval:noop,clipboard,MutationObserver:class {},ResizeObserver:class {},IntersectionObserver:class {},
    Option:class {constructor(text,value){Object.assign(this,{text,value});}}});
  source.runInContext(ctx);
  const state={mode:'official',has_official_token:false,base_url:site,default_base_url:site,pool_mode:'auto',username:'',
    logged_in:false,pending_jobs:[],third_party_active_id:'',third_party_profiles:[],...overrides};
  const catalog={items:Array.from({length:5},(_,i)=>({sku:'sku'+i,price_fen:(i+1)*100,credits:1000*(i+1),
    name:'套餐'+i,bonus_credits:500,afdian_ready:true,max_per_user:i===0?1:0})),
    channels:{afdian_enabled:true,manual_pay_enabled:true,epay_enabled:true}};
  const rates=[{model:'V5 Medium',economy_credits:1},{model:'V5 Full / Curated',economy_credits:50},
    {model:'V4.5 Full / Curated',economy_credits:15}];
  const wallet={mode:'shang_relay',tier:0,active:true,anlas:900,ai_paid_credits:0};
  const defaults={
    state:()=>state,products:()=>catalog,pricing:()=>({rates}),orders:()=>({items:[]}),
    wallet:()=>wallet,account:()=>wallet,login:data=>Object.assign(state,{mode:'shang_relay',logged_in:true,username:data.username}),
    register:data=>defaults.login(data),logout:()=>Object.assign(state,{mode:'official',logged_in:false}),
    set_base_url:data=>Object.assign(state,data,{logged_in:false}),open_payment:()=>true,
    order:data=>({...data,status:'CREATED',order_id:'order-1',amount_fen:100,pay_url:'https://payment.invalid'}),
    third_activate:data=>Object.assign(state,{mode:'third_party',third_party_active_id:data.id}),
    keys:()=>({items:[{id:'k',name:'test',daily_credit_limit:25,credit_limit:90}]}),
    create_key:()=>({key:keyPrefix+'once'}),revoke_key:()=>true
  };
  async function rpc(action,data){
    calls.push([action,structuredClone(data)]);
    const handler=mocks[action]||defaults[action];
    assert.ok(handler,'意外 RPC：'+action);
    return structuredClone(await handler(data));
  }
  ctx.bridge={relay:rpc,account:()=>rpc('account',{})};
  vm.runInContext('api=bridge; copyText=s=>clipboard.push(s); scheduleCost=()=>{}; shangAILogin=()=>{}; bindRelayAccount();',ctx);
  async function open(){dialog.open=true;dialog.toggle({newState:'open'});await flush();}
  function close(){dialog.open=false;dialog.close();}
  function click(key){
    const button=typeof key==='string'?controls.querySelector('[data-relay="'+key+'"]'):{dataset:key};
    controls.click({target:{closest:()=>button}});
    return flush();
  }
  function login(register=false){
    $('relayUser').value='test';
    $('relayPassword').value='local-password';
    if(register){
      $('relayEmail').value='signup-fixture';
      $('relayOtp').value='123456';
    }
    return click(register?'register':'login');
  }
  function unpack(text){$('relayThirdPaste').value=text;$('relayUnpack').onclick();}
  await open();
  return {$,ctx,click,open,close,login,unpack,actions,buttons,state,mocks,catalog,clipboard,calls,
    count:action=>calls.filter(([name])=>name===action).length,focus:()=>focus};
}

test('A01 匿名打开即加载，登录框不被慢请求锁住，默认收起站点',async()=>{
  const pending=Promise.withResolvers();
  const {$,count}=await desktop({},{products:()=>pending.promise});
  assert.equal($('relayShang').hidden,false);
  assert.equal($('relayServer').hidden,true);
  assert.equal($('relayHost').textContent,'🔒 Shang 云端（默认）');
  assert.equal($('relayBaseURL').value,'');
  assert.equal($('relayRecharge').open,true);
  assert.equal($('relayControls').disabled,false);
  assert.equal($('relayAuth').hidden,false);
  assert.deepEqual(['products','pricing','orders','wallet'].map(count),[1,1,0,0]);
  pending.resolve({items:[]});await flush();
  assert.match($('relayCatalogStatus').textContent,/暂无/);
  const custom=await desktop({base_url:'https://shop.example/path'});
  assert.equal(custom.$('relayServer').hidden,false);
  assert.match(custom.$('relayHost').textContent,/shop\.example/);
});

test('清空自建地址后使用默认线路，登录自动路由，仅主动复制才给出完整地址',async()=>{
  const {$,login,click,calls,state,clipboard}=await desktop({base_url:'https://host.example/prefix'});
  for(const mode of ['paid','economy'])assert.ok(html.includes('data-pool="'+mode+'" hidden disabled'));
  for(const text of [html,read('i18n.js'),read('app.js')])assert.doesNotMatch(text,/中转站|官方直连|经济池|付费池|nai\.shangworlds\.com/);
  const server=$('relayBaseURL');
  server.value='';server.oninput();server.onblur({relatedTarget:null});await flush();
  assert.equal(state.base_url,site);
  assert.equal($('relayHost').textContent,'🔒 Shang 云端（默认）');
  $('relayEditServer').onclick();
  assert.equal(server.value,'');
  await login();
  const [,data]=calls.find(([name])=>name==='login');
  assert.equal(data.base_url,site);
  assert.equal(data.pool_mode,'auto');
  assert.equal($('relayEndpoint').value,'');
  await click({copy:'relayEndpoint'});
  assert.deepEqual(clipboard,[site+'/nai']);
});

test('A02 五档卡片按本金加赠点向下取整，排除 Medium，区分限购和会员',async()=>{
  const {$,catalog,click}=await desktop();
  const grid=$('relayProductGrid');
  assert.equal(grid.innerHTML.match(/data-product-index=/g).length,5);
  assert.equal(grid.innerHTML.match(/限购/g).length,1);
  assert.match(grid.innerHTML,/V4\.5 约 166 张 · V5 约 50 张/);
  assert.match(html,/按标准小图优惠价、无精准参考估算/);
  catalog.items.unshift({sku:'m',name:'星光',kind:'membership',credits:0,price_fen:1300});
  await click('products');
  assert.match(grid.innerHTML,/会员套餐.*星光/s);
  assert.doesNotMatch(grid.innerHTML.split('会员套餐')[1],/约 .*张/);
});

test('A03 费率缺失或不可用仍可选择套餐，迟到的费率不覆盖新站',async()=>{
  const late=Promise.withResolvers();
  const {$,buttons,mocks,click}=await desktop({},{pricing:()=>late.promise});
  assert.equal(buttons[0].disabled,false);
  mocks.pricing=()=>{throw Error('offline');};
  await click('products');
  late.resolve({rates:[{label:'V5 Full',rate:1}]});await flush();
  assert.doesNotMatch($('relayProductGrid').innerHTML,/约 .*张|NaN|Infinity/);
  assert.equal(buttons[0].disabled,false);
});

test('A04 未登录选档与支付渠道，登录后复核并只建一单',async()=>{
  const {$,focus,click,login,calls,count}=await desktop();
  await click({productIndex:'2'});
  assert.equal(focus(),'relayUser');
  assert.match($('relayPendingText').textContent,/套餐2.*¥3.*爱发电/);
  await click({relay:'order',channelType:'epay'});
  assert.equal(count('order'),0);
  await Promise.all([login(),login()]);
  assert.equal(count('products'),2);
  assert.deepEqual(calls.filter(([a])=>a==='order'),[['order',{sku:'sku2',channel:'epay'}]]);
  assert.equal(count('open_payment'),1);
  assert.equal($('relayPending').hidden,true);
});

test('A05 注册返回会话才建单，未发会话保留意向直到登录',async()=>{
  for(const session of [true,false]){
    const ui=await desktop({},session?{}:{register:()=>({...ui.state,logged_in:false})});
    await ui.click({productIndex:'0'});
    await ui.login(true);
    assert.equal(ui.count('order'),Number(session));
    if(!session)await ui.login();
    assert.equal(ui.count('order'),1);
  }
});

test('A06 价格、积分、赠点、商品或渠道改变均要求重新确认',async()=>{
  for(const change of [c=>c.items[0].price_fen++,c=>c.items[0].credits++,c=>c.items[0].bonus_credits++,
    c=>c.items.shift(),c=>c.channels.afdian_enabled=false,c=>c.items[0].afdian_ready=false]){
    const ui=await desktop();
    await ui.click({productIndex:'0'});
    change(ui.catalog);await ui.login();
    assert.equal(ui.count('order'),0);
    assert.equal(ui.$('relayPending').hidden,true);
    assert.match(ui.$('accountStatus').textContent,/重新确认/);
  }
});

test('A07 关闭弹窗或换站清除意向，迟到的登录结果不能下单',async()=>{
  const late=Promise.withResolvers();
  const ui=await desktop({},{login:()=>late.promise});
  await ui.click({productIndex:'0'});await ui.login();
  ui.close();await ui.open();
  late.resolve({...ui.state,logged_in:true,mode:'shang_relay'});await flush();
  assert.equal(ui.count('order'),0);
  await ui.click({productIndex:'1'});
  const server=ui.$('relayBaseURL');
  server.value='https://new.example/site';server.oninput();server.onblur({relatedTarget:null});await flush();
  assert.equal(ui.$('relayPending').hidden,true);
  delete ui.mocks.login;
  await ui.login();
  assert.equal(ui.count('order'),0);
});

test('A08 取消与登出不恢复已消费意向；旧目录晚到无效',async()=>{
  const ui=await desktop();
  await ui.click({productIndex:'0'});
  ui.$('relayCancelTopup').onclick();await ui.login();await ui.click('logout');
  assert.equal(ui.count('order'),0);
  const late=Promise.withResolvers();
  ui.mocks.products=()=>late.promise;
  ui.close();await ui.open();ui.close();
  delete ui.mocks.products;await ui.open();
  late.resolve({items:[]});await flush();
  assert.match(ui.$('relayProductGrid').innerHTML,/套餐3/);
  assert.equal(ui.$('relayAccess').hidden,true);
});

test('B01 JSON、环境变量、中英文标签、Bearer 与独立双行离线解析',async()=>{
  const {$,unpack,calls}=await desktop();
  const before=calls.length;
  for(const input of [
    '{"base_url":"https://r.example/proxy/nai","api_key":"test-fixture"}',
    'BASE_URL="https://r.example/proxy/nai"\nAPI_KEY=test-fixture',
    'BASE_URL=https://r.example/proxy/nai\nAPI_KEY=Bearer Bearer test-fixture',
    '# BASE_URL=https://other.example\nBASE_URL=https://r.example/proxy/nai\nAPI_KEY=test-fixture',
    '网址：https://r.example/proxy/nai\n密钥：test-fixture',
    'Base URL: https://r.example/proxy/nai\nAuthorization: Bearer test-fixture',
    'https://r.example/proxy/nai test-fixture'
  ]){
    $('relayThirdURL').value=$('relayThirdKey').value='';
    unpack(input);
    assert.equal($('relayThirdURL').value,'https://r.example/proxy/nai',input);
    assert.equal($('relayThirdKey').value,'test-fixture',input);
    assert.equal($('relayThirdPaste').value,'');
  }
  unpack('Bearer test-new');
  assert.equal($('relayThirdKey').value,'test-new');
  assert.equal(calls.length,before);
});

test('B02 只剥离明确尾路径；基础前缀与未知尾路径完整保留',async()=>{
  const {$,unpack}=await desktop();
  for(const suffix of ['/ai/generate-image','/ai/augment-image','/ai/upscale','/user/subscription','/user/data']){
    unpack('https://r.example/proxy/nai'+suffix+'/');
    assert.equal($('relayThirdURL').value,'https://r.example/proxy/nai');
  }
  unpack('https://r.example/nai/ai');
  assert.equal($('relayThirdURL').value,'https://r.example/nai/ai');
});

test('B03 多个地址或密钥不猜测配对；地址变化清空旧密钥',async()=>{
  const {$,unpack}=await desktop();
  unpack('https://r.example/nai test-old');
  for(const input of ['https://a.example https://b.example test-old','API_KEY=test-1\nAPI_KEY=test-2',
    '{"api_key":"test-1","api_key":"test-2"}',
    '[{"url":"https://a.example"},{"url":"https://b.example"}]']){
    unpack(input);
    assert.match($('accountStatus').textContent,/多个/);
    assert.equal($('relayThirdPaste').value,'');
    assert.equal($('relayThirdKey').value,'test-old');
  }
  unpack('https://new.example/nai');
  assert.equal($('relayThirdKey').value,'');
  unpack('test-again');
  $('relayThirdURL').oninput();
  assert.equal($('relayThirdKey').value,'');
});

test('B04 404 仅显式仍然保存；401 等其他失败不得存档',async()=>{
  const ui=await desktop({},{third_test:()=>({status:'unsupported',message:'未提供查询接口'}),
    third_save:()=>({...ui.state,mode:'third_party',account:{mode:'third_party',balance_unknown:true}})});
  ui.unpack('https://r.example/nai test-fixture');
  await ui.click('third_save');
  assert.equal(ui.count('third_save'),0);
  assert.equal(ui.actions.get('third_save').textContent,'仍然保存');
  await ui.click('third_save');
  assert.equal(ui.calls.at(-1)[1].allow_unverified,true);
  assert.match(ui.$('accountBtn').title,/余额未知/);
  ui.mocks.third_test=()=>({status:'invalid_key',message:'密钥无效'});
  ui.unpack('https://r.example/nai test-other');
  await ui.click('third_test');await ui.click('third_save');
  assert.match(ui.$('relayThirdResult').textContent,/无效/);
  assert.equal(ui.count('third_save'),1);
  assert.equal(ui.count('account'),0);
});

const profiles=[{id:'a',name:'旧站',base_url:'https://a.example/nai'},{id:'b',name:'新站',base_url:'https://b.example/nai'}];
const third={mode:'third_party',third_party_profiles:profiles,third_party_active_id:'a'};
test('B05 本地切换不查余额，清空报价，丢弃旧探活和余额，禁止直接删除当前档案',async()=>{
  const late=Promise.withResolvers(),probe=Promise.withResolvers();
  const {$,ctx,click,count}=await desktop(third,{account:()=>late.promise,third_test:()=>probe.promise});
  vm.runInContext('displayedCost={unit:5};void refreshBalance()',ctx);
  await click('third_test');
  $('relayThirdProfiles').value='b';$('relayThirdProfiles').onchange();
  await click('third_activate');
  assert.equal(count('third_activate'),1);
  assert.equal(count('account'),1);
  assert.match($('accountLabel').textContent,/🌐 自定义服务 · 新站/);
  late.resolve({mode:'third_party',profile_id:'a',anlas:333});
  probe.resolve({status:'verified',message:'测通旧站'});await flush();
  assert.equal(vm.runInContext('accountInfo===null&&displayedCost===null',ctx),true);
  assert.doesNotMatch($('relayThirdResult').textContent,/旧站/);
  await click('third_delete');
  assert.equal(count('third_delete'),0);
  assert.match($('accountStatus').textContent,/先切换/);
});

test('切离第三方时清空输入并取消待完成的测通后保存',async()=>{
  const late=Promise.withResolvers();
  const ui=await desktop({},{third_test:()=>late.promise});
  await ui.click({channel:'third_party'});
  ui.unpack('https://r.example/nai test-fixture');
  await ui.click('third_save');
  await ui.click({channel:'official'});
  assert.equal(ui.$('relayThirdKey').value,'');
  late.resolve({status:'verified',message:'验证成功'});await flush();
  assert.equal(ui.count('third_save'),0);
});

test('B06 尚积分不混用 Anlas，第三方 tier=3 不展示官方免费入口',async()=>{
  const {$,ctx}=await desktop(third);
  vm.runInContext("setAccount({mode:'third_party',profile_id:'a',active:true,tier:3,balance_unit:'credits',anlas:431})",ctx);
  assert.match($('accountBtn').title,/🌐 自定义服务 · 旧站 · 431 尚积分/);
  assert.doesNotMatch($('accountLabel').innerHTML,/Anlas|Opus/);
  assert.equal($('freePreset').hidden,true);
});

test('C01 非尚生图通道管理独立预算；只手动复制，关闭、吊销、换站及迟到响应清密钥',async()=>{
  const endpoint='https://custom.example/prefix/nai';
  const ui=await desktop({...third,logged_in:true,base_url:'https://custom.example/prefix'});
  const {$,click,clipboard,calls}=ui;
  await click({channel:'shang_relay'});
  assert.equal($('relayAccess').hidden,false);
  assert.equal($('relayEndpoint').value,endpoint);
  $('relayAccess').open=true;$('relayAccess').ontoggle();await flush();
  $('relayKeyName').value='工作站';$('relayKeyDailyLimit').value='25';$('relayKeyLimit').value='90';
  await click('create_key');
  assert.deepEqual(calls.find(([a])=>a==='create_key')[1],{name:'工作站',daily_credit_limit:25,credit_limit:90});
  assert.equal($('relayNewKey').type,'password');
  assert.equal($('relayCreated').hidden,false);
  assert.deepEqual(clipboard,[]);
  $('relayShowKey').onclick();
  assert.equal($('relayNewKey').type,'text');
  await click({copy:'relayEndpoint'});await click({copy:'relayNewKey'});$('relayCopyConfig').onclick();
  assert.deepEqual(clipboard,[endpoint,keyPrefix+'once','BASE_URL='+endpoint+'\nAPI_KEY='+keyPrefix+'once']);
  await click({relay:'revoke_key',index:0});assert.equal($('relayNewKey').value,'');
  await click('create_key');$('relayHideConfig').onclick();assert.equal($('relayNewKey').value,'');
  await click('create_key');$('relayBaseURL').value='https://other.example';$('relayBaseURL').oninput();
  assert.equal($('relayNewKey').value,'');
  const late=Promise.withResolvers();ui.mocks.create_key=()=>late.promise;
  ui.close();await ui.open();$('relayAccess').open=true;
  await click('create_key');ui.close();late.resolve({key:keyPrefix+'too-late'});await flush();
  assert.equal($('relayNewKey').value,'');
  assert.equal(ui.count('shang_relay'),0);
});
