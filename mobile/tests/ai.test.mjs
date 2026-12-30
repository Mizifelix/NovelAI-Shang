import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS, PROTOCOLS, askAI, quickInstruction, buildAIRequest, listModels, modelCapabilities, modelOptions,
  rememberModelCapabilities, forgetModelCapabilities,
  DEFAULT_SYSTEM_PROMPT, STRICT_SYSTEM_PROMPT, PURE_CHAT_SYSTEM_PROMPT,
  parseSystemPromptImport, exportSystemPromptPayload,
  parseAIResponse, parseAIPromptResult, parsePromptPatch, presetModels, smartParseAPIInput, detectProviderFromInput,
} from '../web/ai-client.js';

const preset = id => PRESETS.find(row => row.id === id);
const image = 'data:image/jpeg;base64,AA==';
const input = { system: 'NovelAI tags', text: '雨中的花园', jpeg: image };
const chat = text => ({ choices: [{ message: { content: text } }] });

test('AI setup: six distinctive key prefixes recover the official endpoint, protocol and model', () => {
  for (const [key, id] of [
    ['AIza' + '0a-_'.repeat(5), 'gemini'], ['sk-ant-demo', 'claude'], ['sk-or-v1-demo', 'openrouter'],
    ['xai-demo', 'grok'], ['gsk_demo', 'groq'], ['sk-proj-demo', 'openai'],
  ]) {
    const parsed = smartParseAPIInput(' “Bearer ' + key + '” ；');
    assert.deepEqual(parsed, { baseUrl:'', key, model:'', novelaiToken:'' });
    assert.deepEqual(detectProviderFromInput(parsed), preset(id));
    assert.deepEqual(detectProviderFromInput(key), preset(id));
    assert.equal(smartParseAPIInput('Bearer ' + key + '.').key, key);
  }
  for (const key of ['AIza0123456789_abc-XYZ9', 'sk-shared', 'deep-demo', 'opaque==']) {
    assert.equal(smartParseAPIInput(key).key, key);
    assert.equal(detectProviderFromInput(key), null);
  }
  for (const value of ['pst-local.test', 'Bearer pst-local.test', 'API Key：“pst-local.test”',
    'NovelAI Token: pst-local.test', 'Token：pst-local.test。']) {
    assert.deepEqual(smartParseAPIInput(value), { baseUrl:'', key:'', model:'', novelaiToken:'pst-local.test' });
    assert.equal(detectProviderFromInput(value), null);
  }
  assert.deepEqual(smartParseAPIInput('NOVELAI_TOKEN=pst-local OPENAI_API_KEY=sk-proj-demo'),
    { baseUrl:'', key:'sk-proj-demo', model:'', novelaiToken:'pst-local' });
});

test('AI setup: .env, Chinese labels, shell commands, JSON, URL + opaque key and explicit model', () => {
  const baseUrl = 'https://relay.example.com/v1';
  const expected = { baseUrl, key:'sk-proj-offline', model:'openai/gpt-4o-mini', novelaiToken:'' };
  for (const text of [
    'OPENAI_BASE_URL=https://relay.example.com/v1/ OPENAI_API_KEY=sk-proj-offline OPENAI_MODEL=openai/gpt-4o-mini',
    'API地址：“relay.example.com/v1///”，密钥：Bearer sk-proj-offline；模型：openai/gpt-4o-mini。',
    'export OPENAI_API_KEY="sk-proj-offline"\nOPENAI_BASE_URL = "https://relay.example.com/v1"\nMODEL=openai/gpt-4o-mini',
    "curl https://relay.example.com/v1 -H 'Authorization: Bearer sk-proj-offline' -d '{\"model\":\"openai/gpt-4o-mini\"}'",
    JSON.stringify({ base_url:baseUrl, api_key:'sk-proj-offline', model:'openai/gpt-4o-mini' }),
  ]) {
    assert.deepEqual(smartParseAPIInput(text), expected, text);
    assert.deepEqual(detectProviderFromInput(text), { ...preset('auto'), baseUrl, model:expected.model });
  }
  assert.equal(smartParseAPIInput('OPENAI_BASE_URL=' + baseUrl).key, '');
  assert.equal(smartParseAPIInput('sk-proj-demo。').key, 'sk-proj-demo');
  assert.deepEqual(smartParseAPIInput('API地址：https://relay.com/v1，密钥：sk-123'),
    { baseUrl:'https://relay.com/v1', key:'sk-123', model:'', novelaiToken:'' });
  assert.equal(smartParseAPIInput(baseUrl + '\nopaque-token==').key, 'opaque-token==');
  assert.equal(smartParseAPIInput("curl " + baseUrl + ' -H "x-api-key: opaque"').key, 'opaque');
  assert.equal(smartParseAPIInput('model: demo.v1.alpha\nAPI Key: opaque').baseUrl, '');
});

test('AI setup: official API, bare domains, subdomains and full URLs normalize without substring matches', () => {
  for (const provider of PRESETS.filter(p => p.baseUrl)) {
    const url = provider.baseUrl + (provider.id === 'responses' ? '/responses' : '');
    assert.deepEqual(detectProviderFromInput(url), provider);
  }
  for (const [host, id] of [
    ['deepseek.com', 'deepseek'], ['api.deepseek.com', 'deepseek'],
    ['“https：／／API.DeepSeek.com/v1/chat/completions///”', 'deepseek'],
    ['generativelanguage.googleapis.com', 'gemini'], ['aistudio.google.com', 'gemini'],
    ['api.anthropic.com/v1/messages', 'claude'], ['console.groq.com', 'groq'],
    ['openrouter.ai', 'openrouter'], ['x.ai', 'grok'], ['console.siliconflow.cn', 'siliconflow'],
    ['bailian.console.aliyun.com', 'dashscope'], ['volcengine.com', 'ark'], ['bigmodel.cn', 'glm'],
    ['kimi.com', 'kimi'], ['minimax.io', 'minimax'], ['together.ai', 'together'],
    ['fireworks.ai', 'fireworks'], ['mistral.ai', 'mistral'], ['cohere.com', 'cohere'],
  ]) assert.deepEqual(detectProviderFromInput(host), preset(id), host);
  for (const [host, id] of [
    ['api.moonshot.ai', 'kimi'], ['api.siliconflow.com', 'siliconflow'],
    ['dashscope-intl.aliyuncs.com', 'dashscope'], ['api.z.ai', 'glm'],
  ]) {
    const region = detectProviderFromInput(host + '/v1/chat/completions');
    assert.equal(region.id, id);
    assert.equal(region.baseUrl, 'https://' + host + new URL(preset(id).baseUrl).pathname);
  }
  for (const host of ['notdeepseek.com', 'api.deepseek.com.example.org', 'relay.example.com']) {
    assert.deepEqual(detectProviderFromInput(host), { ...preset('auto'), baseUrl:'https://' + host });
  }
  for (const value of ['https://user:pw@localhost', 'ftp://example.org', 'https://']) {
    assert.equal(detectProviderFromInput(value + ' sk-proj-demo'), null);
  }
});

test('AI setup: relay routing respects explicit paths first, infers protocols and protects URL credentials', () => {
  for (const [address, normalized] of [
    ['  http：//relay.example.com/// ', 'https://relay.example.com'],
    [' “ https ： ／／ relay.example.com/// ” ', 'https://relay.example.com'],
    ['localhost:11434', 'http://localhost:11434'],
    ['http://127.0.0.1:11434/v1/', 'http://127.0.0.1:11434/v1'],
    ['[::1]:11434/v1/', 'http://[::1]:11434/v1'],
    ['http://localhost.example.com', 'https://localhost.example.com'],
  ]) assert.equal(smartParseAPIInput(address).baseUrl, normalized);
  const host = 'https://oneapi.mydomain.cn';
  for (const [path, model, protocol] of [
    ['/v1/chat/completions', 'claude-model', 'openai'], ['/v1/messages', 'gpt-5', 'claude'],
    ['/v1/responses', 'custom', 'responses'], ['/v1beta/models/demo:generateContent', 'demo', 'gemini'],
    ['/openai/deployments/demo/chat/completions', 'demo', 'azure'],
    ['', 'custom', 'openai'], ['', 'gpt-5', 'responses'], ['', 'gemini-2.5-flash', 'gemini'],
    ['', 'claude-sonnet-4-5', 'claude'],
  ]) {
    const config = detectProviderFromInput(host + path + ' MODEL=' + model);
    assert.equal(config.id, 'auto');
    assert.equal(config.protocol, 'auto');
    const result = buildAIRequest(config, input);
    assert.equal(result.protocol, protocol);
    if (path) assert.equal(new URL(result.url).pathname, path);
  }
  const azureURL = 'https://demo.openai.azure.com/openai/deployments/my-app/chat/completions?api-version=custom';
  const azure = detectProviderFromInput(azureURL);
  assert.equal(azure.id, 'azure');
  assert.equal(azure.model, 'my-app');
  assert.equal(buildAIRequest(azure, input).url, azureURL);
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent';
  const parsed = smartParseAPIInput(url + '?key=demo-secret');
  const gemini = buildAIRequest({ ...detectProviderFromInput(parsed), key:parsed.key }, input);
  assert.equal(gemini.url, url);
  assert.equal(gemini.headers['x-goog-api-key'], 'demo-secret');
});

test('AI setup: read-only model discovery with an empty selection ranks chat and removes non-chat IDs', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.headers.authorization, 'Bearer demo');
    assert.equal(url, 'https://relay.example.com/v1/models');
    return Response.json({ data:[
      'local-llm', 'whisper-1', 'text-embedding-3-large', 'gpt-4o-mini-tts', 'tts-1', 'gpt-image-1',
      'qwen3-32b', 'dall-e-3', 'gpt-4o-mini', 'gpt-4o-mini', 'rerank-v3', 'omni-moderation-latest',
    ].map(id => ({ id })) });
  });
  const config = { ...detectProviderFromInput('relay.example.com/v1/chat/completions'), key:'demo' };
  assert.equal(config.model, '');
  assert.throws(() => buildAIRequest(config, input), /model/);
  assert.deepEqual(await listModels(config), ['gpt-4o-mini', 'qwen3-32b', 'local-llm']);
  assert.equal(mock.mock.callCount(), 1);
});

test('AI setup: unavailable model catalogs cannot expose raw gateway responses or hide HTTP failures', async t => {
  const replies = [
    new Response('<html>private login</html>'), Response.json({ error:'private error' }),
    Response.json({ data:[{ id:null }] }), Response.json({ message:'private error Bearer sk-demo' }, { status:401 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const config = detectProviderFromInput('relay.example.com');
  for (let i = 0; i < 3; i++) {
    await assert.rejects(listModels(config), { code:'INVALID_MODEL_LIST', message:'Invalid model list' });
  }
  await assert.rejects(listModels({ ...config, key:'sk-demo' }), error => {
    assert.equal(error.status, 401);
    assert.equal(error.message, 'API Key 无效或已过期 (401)');
    assert.doesNotMatch(error.stack + JSON.stringify(error), /sk-demo|private error|Bearer/);
    return true;
  });
});

test('AI: 21 distinct presets build one POST each, without embedding credentials in URL or body', () => {
  assert.equal(PRESETS.length, 21);
  assert.equal(new Set(PRESETS.map(p => p.id)).size, 21);
  assert.deepEqual(PROTOCOLS, ['openai', 'responses', 'claude', 'gemini', 'azure', 'auto']);
  for (const p of PRESETS) {
    const request = buildAIRequest({
      ...p, model: p.model || 'demo', baseUrl: p.baseUrl || 'https://example.invalid',
      key: 'offline-only', headers: '{"X-Test":"offline"}',
    }, input);
    assert.equal(request.method, 'POST', p.id);
    assert.equal(request.headers['x-test'], 'offline');
    assert.equal(request.headers['content-type'], 'application/json');
    assert.match(request.url, /^https:\/\//);
    assert.doesNotMatch(request.url + request.body, /offline-only/);
    assert.ok(request.body.includes(input.text));
    assert.ok(request.body.includes(input.system));
  }
});

test('AI: OpenAI Chat Completions and Responses retain their own multimodal formats', () => {
  const openai = buildAIRequest({ ...preset('openai'), key: 'offline' }, input);
  assert.equal(openai.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(openai.headers.authorization, 'Bearer offline');
  assert.deepEqual(JSON.parse(openai.body).messages[1].content[1], { type: 'image_url', image_url: { url: image } });
  assert.equal(parseAIResponse('openai', chat('garden')), 'garden');
  const responses = buildAIRequest(preset('responses'), input);
  assert.equal(responses.url, 'https://api.openai.com/v1/responses');
  const body = JSON.parse(responses.body);
  assert.equal(body.instructions, input.system);
  assert.equal(body.store, false);
  assert.deepEqual(body.input[0].content[1], { type: 'input_image', image_url: image });
  assert.equal(parseAIResponse('responses', { output: [
    { type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: 'garden' }] },
  ] }), 'garden');
  assert.equal(parseAIResponse('responses', { output_text: 'sky' }), 'sky');
});

test('AI: native Claude Messages and Gemini generateContent', () => {
  const claude = buildAIRequest({ ...preset('claude'), key: 'offline' }, input);
  assert.equal(claude.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(claude.headers['x-api-key'], 'offline');
  assert.equal(claude.headers['anthropic-version'], '2023-06-01');
  assert.deepEqual(JSON.parse(claude.body).messages[0].content[1].source,
    { type: 'base64', media_type: 'image/jpeg', data: 'AA==' });
  assert.equal(parseAIResponse('claude', { content: [
    { type: 'thinking', text: 'skip' }, { type: 'text', text: 'rose' },
  ] }), 'rose');
  const gemini = buildAIRequest({ ...preset('gemini'), key: 'offline' }, input);
  assert.equal(gemini.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(gemini.headers['x-goog-api-key'], 'offline');
  assert.deepEqual(JSON.parse(gemini.body).contents[0].parts[1].inlineData,
    { mimeType: 'image/jpeg', data: 'AA==' });
  assert.equal(parseAIResponse('gemini', { candidates: [{ content: { parts: [
    { thought: true, text: 'skip' }, { text: '雨' }, { text: '夜' },
  ] } }] }), '雨夜');
});

test('AI: Azure deployment, API version and endpoint-based Auto dispatch without probing', () => {
  const baseUrl = 'https://example.invalid';
  const azure = buildAIRequest({ ...preset('azure'), key: 'offline', baseUrl, model: 'deployment' }, input);
  assert.equal(azure.url, baseUrl + '/openai/deployments/deployment/chat/completions?api-version=2024-10-21');
  assert.equal(azure.headers['api-key'], 'offline');
  assert.equal(parseAIResponse(azure.protocol, chat('moon')), 'moon');
  for (const [path, model, protocol] of [
    ['/v1/chat/completions/', 'claude-model', 'openai'],
    ['/v1/messages', 'demo', 'claude'],
    ['/v1/responses', 'demo', 'responses'],
    ['/v1beta/models/demo:generateContent', 'demo', 'gemini'],
    ['/openai/deployments/demo/chat/completions?api-version=custom', 'demo', 'azure'],
  ]) {
    const resolved = buildAIRequest({ ...preset('auto'), baseUrl: baseUrl + path, model }, input);
    assert.equal(resolved.protocol, protocol);
    assert.equal(resolved.url, baseUrl + path.replace(/\/$/, ''));
  }
  const auto = buildAIRequest({ ...preset('auto'), baseUrl, model: 'gpt-5' }, input);
  assert.equal(auto.protocol, 'responses');
  assert.equal(parseAIResponse(auto.protocol, { output_text: 'rain' }), 'rain');
});

test('AI: keep gallery organization without exposing single-image naming', async () => {
  const client = await import('../web/ai-client.js');
  assert.equal(typeof client.organizeImage, 'function');
  assert.ok(!('namingInput' in client));
  assert.ok(!('nameImage' in client));
});

test('AI: combined shortcuts keep text, remove old camera conflicts and isolate style references', () => {
  const text = quickInstruction(['optimize','angle','style'],'night snow');
  assert.match(text,/Refine the prompt.*\nChoose.*conflicting viewpoints.*\nChange.*never copy reference characters.*\nnight snow$/);
  assert.equal(quickInstruction([], 'intact'), 'intact');
  assert.match(quickInstruction(['angle'], ''), /^Choose a different camera angle/);
  assert.equal(quickInstruction(['optimize','angle','style'],'night snow','pure_chat'),
    'Refine the prompt.\nChange the camera angle.\nChange the art style.\nnight snow');
});

test('AI: offline write, optimize, angle, style and structured character extraction', async t => {
  const draft = { prompt: 'garden', negative: 'snow', characters: [{ prompt: 'gardener', negative: 'hat' }] };
  const instructions = new Set();
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://example.invalid/v1/chat/completions');
    const { messages } = JSON.parse(options.body);
    assert.equal(messages[1].content, input.text);
    instructions.add(messages[0].content);
    const output = '```json\n' + JSON.stringify(draft) + '\n```';
    return Response.json(chat(output));
  });
  const config = { ...preset('openai'), baseUrl: 'https://example.invalid/v1' };
  for (const action of ['write', 'optimize', 'angle', 'style']) {
    assert.deepEqual(await askAI(config, { action, text: input.text }), draft);
  }
  assert.equal(instructions.size, 4);
  await assert.rejects(askAI(config, { action: 'reverse' }), /Select an image/);
  assert.equal(mock.mock.callCount(), 4);
});

test('AI modes: Free Release isolates its short rule and incremental format from strict and full drafts', async t => {
  const config = { ...preset('openai'), baseUrl: 'https://example.invalid/v1' };
  const draft = { prompt: '1.3::lake::', negative: 'rain', characters: [{ name: 'A', prompt: 'hat', negative: 'boots', x: 0.4, y: 0.6 }] };
  const text = 'Remove fog\nCurrent draft: ' + JSON.stringify(draft);
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(chat(JSON.stringify(draft))));
  async function sent(options) {
    const args = { action: 'write', text, ...options };
    assert.deepEqual(await askAI(config, args), draft);
    const { messages } = JSON.parse(mock.mock.calls.at(-1).arguments[1].body);
    assert.deepEqual(messages[1], { role: 'user', content: args.text });
    assert.equal(messages[0].role, 'system');
    const system = messages[0].content;
    assert.match(system, /Return ONLY JSON: .*"prompt".*"negative".*"characters"/);
    return system;
  }
  const original = await sent({});
  assert.ok(original.startsWith(DEFAULT_SYSTEM_PROMPT + '\n'));
  assert.match(DEFAULT_SYSTEM_PROMPT, /换视角[\s\S]*换画风/);
  const format = original.slice(original.indexOf('\nReturn ONLY JSON:'));
  assert.doesNotMatch(format, /vivid|Refine|NovelAI|camera|style|冲突|画风|换视角/i);
  assert.match(STRICT_SYSTEM_PROMPT, /禁止自由发挥、脑补、主动润色或扩写/);
  assert.match(STRICT_SYSTEM_PROMPT, /逐字原样保留/);
  assert.doesNotMatch(PURE_CHAT_SYSTEM_PROMPT, /NovelAI|英文标签|冲突|画风|视角|权重|润色/);
  const free = await sent({ chatMode:'pure_chat', text:'' });
  assert.ok(free.startsWith(PURE_CHAT_SYSTEM_PROMPT + '\nReturn ONLY JSON:'));
  assert.match(free, /"prompt":null.*"negative":null.*"id"/);
  assert.doesNotMatch(free, /Use \[\]|Danbooru|conflict|vivid|Refine|camera|style|权重|润色/i);
  const custom = { systemPrompt: '  Test A  ', strictPrompt: '\nTest B\n', freePrompt:'  Test C  ' };
  for (const [action, task] of Object.entries({ write: 'Translate', optimize: 'Refine', angle: 'Choose', style: 'Change' })) {
    const prompt = await sent({ action, chatMode: 'prompt', ...custom });
    assert.ok(prompt.startsWith('Test A\n' + task));
    assert.ok(!prompt.includes(DEFAULT_SYSTEM_PROMPT) && !prompt.includes('Test B'));
    assert.equal(await sent({ action, chatMode: 'strict', ...custom }), 'Test B' + format);
    assert.equal(await sent({ action, chatMode: 'pure_chat', ...custom }), free.replace(PURE_CHAT_SYSTEM_PROMPT,'Test C'));
  }
  assert.equal(await sent({ systemPrompt: ' \n ' }), original);
  assert.equal(await sent({ chatMode: 'strict', strictPrompt: '  ', systemPrompt: 'ignored' }), STRICT_SYSTEM_PROMPT + format);
  assert.equal(await sent({ chatMode: 'strict', text: '' }), STRICT_SYSTEM_PROMPT + format);
  assert.equal(await sent({ chatMode:'pure_chat', freePrompt:'   ', strictPrompt:'ignored' }), free);
  await assert.rejects(askAI(config, { action: 'write', chatMode: 'invalid', text }), /mode/);
});

test('AI modes: desktop JSON round trips all three instructions; missing and reset are distinct', () => {
  for (const chatMode of ['prompt', 'strict', 'pure_chat']) {
    const values = { chatMode, systemPrompt: 'Example A\n一', strictPrompt: '例 B 📝', freePrompt:'自由 C' };
    const payload = exportSystemPromptPayload({ ...values, unrelated: 'excluded' });
    assert.deepEqual(payload, {
      ai_chat_mode: chatMode, ai_fixed_instructions_v1: values.systemPrompt, ai_strict_instructions_v1: values.strictPrompt,
      ai_free_instructions_v1: values.freePrompt,
    });
    assert.deepEqual(parseSystemPromptImport('\uFEFF' + JSON.stringify(payload)), values);
  }
  assert.deepEqual(parseSystemPromptImport({ ai_chat_mode: 'strict', ai_fixed_instructions_v1: 'A' }),
    { chatMode: 'strict', systemPrompt: 'A', strictPrompt: undefined, freePrompt:undefined });
  assert.deepEqual(parseSystemPromptImport({ ai_strict_instructions_v1: '' }),
    { chatMode: undefined, systemPrompt: undefined, strictPrompt: '', freePrompt:undefined });
  assert.equal(parseSystemPromptImport({ai_free_instructions_v1:''}).freePrompt, '');
  assert.deepEqual(parseSystemPromptImport(exportSystemPromptPayload({ chatMode: 'prompt' })),
    { chatMode: 'prompt', systemPrompt: '', strictPrompt: '', freePrompt:'' });
  for (const bad of [
    '{', 'null', '[]', '{}', '"strict"', '{"ai_chat_mode":"other"}', '{"ai_chat_mode":null}',
    '{"ai_fixed_instructions_v1":42}', '{"ai_strict_instructions_v1":{}}', '{"ai_fixed_instructions_v1":["A"]}',
    '{"ai_chat_mode":"prompt","extra":"unsupported"}', '{"__proto__":{}}', '{"ai_free_instructions_v1":false}',
  ]) assert.throws(() => parseSystemPromptImport(bad));
});

test('Free Release: native PromptPatch schemas preserve reasoning and reserve 8192 output tokens', () => {
  const free = { ...input, chatMode:'pure_chat' };
  const body = (id, options = {}) => JSON.parse(buildAIRequest({ ...preset(id), ...options },free).body);
  const gpt = body('responses', { model:'openai/gpt-5', effort:'high' });
  const gemini = body('gemini').generationConfig;
  const claude = body('claude', { effort:'max', thinking:'adaptive' });
  assert.equal(gpt.max_output_tokens,8192);
  assert.deepEqual(gpt.reasoning,{effort:'high'});
  assert.equal(gpt.text.format.type,'json_schema');
  assert.equal(gpt.text.format.name,'PromptPatch');
  assert.equal(gpt.text.format.strict,true);
  assert.equal(gemini.responseMimeType,'application/json');
  assert.equal(gemini.maxOutputTokens,8192);
  assert.equal(claude.max_tokens,8192);
  assert.equal(claude.output_config.effort,'max');
  assert.equal(claude.thinking.type,'adaptive');
  assert.equal(claude.output_config.format.type,'json_schema');
  assert.equal(body('openai').max_tokens,8192);
  assert.equal(body('openrouter',{model:'openai/gpt-5'}).max_completion_tokens,8192);
  assert.equal(body('openai',{max_output_tokens:4096}).max_tokens,4096);
  assert.equal(body('claude',{thinking:'on',max_tokens:10000}).max_tokens,10000);
  assert.equal(body('gemini',{effort:'high',outputTokenLimit:9000}).generationConfig.maxOutputTokens,9000);
  for (const schema of [gpt.text.format.schema, gemini.responseJsonSchema, claude.output_config.format.schema]) {
    assert.deepEqual(schema.properties.characters.type,['array','null']);
    for (const row of [schema,schema.properties.characters.items]) {
      assert.equal(row.additionalProperties,false);
      assert.deepEqual(row.required,Object.keys(row.properties));
      for (const key of ['prompt','negative']) assert.deepEqual(row.properties[key].type,['string','null']);
    }
    assert.deepEqual(schema.properties.characters.items.properties.id.type,['string','null']);
  }
});

test('Free Release: catalog output limits are local to each connection and model', async t => {
  const config = {...preset('gemini'),baseUrl:'https://catalog.invalid/v1beta'};
  t.mock.method(globalThis,'fetch',async () => Response.json({models:[{
    name:'models/' + config.model, supportedGenerationMethods:['generateContent'], outputTokenLimit:3072,
  }]}));
  await listModels(config);
  const budget = extra => JSON.parse(buildAIRequest({...config,...extra},{...input,chatMode:'pure_chat'}).body).generationConfig.maxOutputTokens;
  assert.equal(budget({}),3072);
  assert.equal(budget({model:'gemini-2.5-pro'}),8192);
  assert.equal(budget({baseUrl:'https://another.invalid/v1beta'}),8192);
});

test('Free Release: accept exactly one complete patch, preserve missing/null, reject ambiguous and broken input', () => {
  const partial = {negative:null,characters:[{id:2,prompt:'{sunset}, [wind], </prompt_json>'},{id:null,negative:''}]};
  const json = JSON.stringify(partial);
  for (const text of [json,'Here: <prompt_json>\n' + json + '\n</prompt_json> Done.',
    '結果：\n```json\n' + json + '\n```\n完了','<think>{"prompt":"ignored"}</think>' + json]) {
    assert.deepEqual(parsePromptPatch(text),partial);
  }
  for (const patch of [{prompt:null}, {negative:''}, {characters:[]}, {characters:null}]) {
    assert.deepEqual(parsePromptPatch(JSON.stringify(patch)),patch);
  }
  const one = '{"prompt":"beach"}', tagged = '<prompt_json>' + one + '</prompt_json>';
  const fence = '```json\n' + one + '\n```';
  for (const bad of ['{}','[]','plain prose',one.slice(0,-1),'{"prompt":"broken",}',one + one,
    '[' + one + ']', '<prompt_json>' + one, one + '</prompt_json>', fence.slice(0,-3),
    tagged + tagged, tagged + one, one + fence, fence + fence, tagged + fence, tagged + '{"prompt":',
    '{"characters":[' + one, '{"prompt":<think>fix</think>"x"}', '{"prompt":42}', '{"negative":[]}',
    '{"characters":[null]}','{"characters":"bad"}','{"characters":[{}]}','{"model":"other","prompt":"x"}',
    '{"characters":[{"id":1,"prompt":"x"},{"id":"1","negative":"y"}]}']) {
    assert.throws(() => parsePromptPatch(bad),/返回数据格式错误/,bad);
  }
  assert.throws(() => parsePromptPatch('I cannot help. ' + tagged),/拒绝/);
});

test('Free Release: schema rejection retries only the format, never a truncated, unauthorized or ambiguous answer', async t => {
  const config = {...preset('responses'),baseUrl:'https://relay.invalid/v1',effort:'high'};
  const args = {chatMode:'pure_chat',action:'write',text:'lake',freePrompt:'Only update the sky.'};
  const patch = {prompt:'sunset',characters:null};
  const answer = '<prompt_json>' + JSON.stringify(patch) + '</prompt_json>';
  const queue = [new Response('',{status:422}),Response.json({output_text:answer}),
    new Response('',{status:401}),Response.json({output_text:answer,status:'incomplete'}),
    Response.json({output_text:answer + answer})];
  const mock = t.mock.method(globalThis,'fetch',async () => queue.shift());
  assert.deepEqual(await askAI(config,args),patch);
  const [native,fallback] = mock.mock.calls.map(call => JSON.parse(call.arguments[1].body));
  assert.equal(native.instructions,args.freePrompt);
  assert.equal(native.text.format.name,'PromptPatch');
  assert.match(fallback.instructions,/Only update the sky\.\nReturn ONLY JSON/);
  assert.equal(fallback.text,undefined);
  assert.deepEqual(fallback.reasoning,{effort:'high'});
  assert.equal(fallback.max_output_tokens,8192);
  assert.deepEqual(fallback.input,native.input);
  await assert.rejects(askAI(config,args),{status:401});
  await assert.rejects(askAI(config,args),/返回数据格式错误/);
  await assert.rejects(askAI(config,args),/返回数据格式错误/);
  assert.equal(mock.mock.callCount(),5);
  assert.throws(() => parseAIResponse('openai',{choices:[{message:{reasoning_content:answer}}]},'pure_chat'),/未返回/);
});

test('AI: malformed credentials, headers and empty provider output fail before use', () => {
  const config = preset('openai');
  for (const baseUrl of ['file:///public', 'https://user@[::1]', 'http://example.invalid']) {
    assert.throws(() => buildAIRequest({ ...config, baseUrl }, input), /HTTPS/);
  }
  assert.throws(() => buildAIRequest({ ...config, headers: '[]' }, input), /JSON headers/);
  assert.throws(() => buildAIRequest({ ...config, headers: { bad: 'x\r\ny' } }, input));
  assert.throws(() => parseAIResponse('gemini', { candidates: [] }), /未返回有效提示词/);
});

test('AI: reasoning is private; fragmented JSON, explanations, braces and trailing commas are safe', () => {
  const draft = {
    prompt: '1.2::{fog}, light::, "garden", comma,}',
    negative: 'night',
    characters: [
      { name:'A', prompt:'hat', negative:'red', x:0.4, y:0.6 },
      { prompt:'boots', negative:'', x:0, y:1 },
      { prompt:'sun', negative:'', y:0.3 },
    ],
  };
  const parts = [
    { type:'reasoning', text:'{"prompt":"skip"}' },
    { type:'text', text:'<think>private {"prompt":"skip"}</think>\n<thinking>none</thinking>以下是结果：\n```json\n' },
    { type:'text', text:'{"base_caption":' + JSON.stringify(draft.prompt) + ',"undesired":"night","cast":[' },
    { type:'text', text:'{"positive":"hat","uc":"red","name":"A","x":0.4,"y":"0.6",},' },
    { type:'text', text:'{"caption":"boots","x":-1,"y":88},{"prompt":"sun","x":null,"y":0.3},],}\n```\n请查收。' },
  ];
  const message = { content:parts, reasoning_content:'{"prompt":"skip"}' };
  assert.deepEqual(parseAIPromptResult(message),draft);
  assert.deepEqual(parseAIPromptResult(parseAIResponse('openai',{ choices:[{ message }] })),draft);
  assert.deepEqual(parseAIPromptResult(parts),draft);
  const fallback = { content:null, reasoning_content:'分析后：{"prompt":"lake"}' };
  assert.equal(parseAIPromptResult(parseAIResponse('openai',{ choices:[{message:fallback}] })).prompt,'lake');
  assert.throws(() => parseAIPromptResult({ content:'', reasoning_content:'private, notes' }), /未返回/);
});

test('AI: alias mapping, omitted negative and omitted cast', () => {
  const keys = ['prompt','positive','base_prompt','base_caption','scene_positive'];
  const negative = ['negative','negative_prompt','undesired','uc','base_negative'];
  for (const [i,key] of keys.entries()) {
    const data = { [key]:'sunlight', [negative[i]]:'night' };
    assert.deepEqual(parseAIPromptResult('Here is {an example}. {"example":2}\n' + JSON.stringify(data) + '\n好了'),
      { prompt:'sunlight', negative:'night', characters:[] });
    assert.deepEqual(parseAIPromptResult(JSON.stringify({[key]:'sky'})),{prompt:'sky',negative:'',characters:[]});
  }
  assert.deepEqual(parseAIPromptResult({positive:['a','b'],chars:[{caption:'c'},'d']}),
    { prompt:'a, b', negative:'', characters:[{prompt:'c',negative:''},{prompt:'d',negative:''}] });
});

test('AI: labelled fields in Chinese, English, Markdown and plain weighted tags', () => {
  const expected = {
    prompt:'sky, sea', negative:'clouds',
    characters:[{prompt:'boots',negative:'hat'},{prompt:'apron',negative:''}],
  };
  for (const result of [
    'Prompt: sky, sea\nNegative: clouds\nCharacter 1: boots\nCharacter 1 Negative: hat\nCharacter 2: apron',
    '示例\n主画面正面：sky, sea\n负面提示词：clouds\n角色 1：boots\n角色 1 负面：hat\n角色 2：apron',
    '**Positive Prompt:** sky, sea\n**Negative Prompt:** clouds\nCharacter 1:\nPositive: boots\nUC: hat\nCharacter 2: apron',
    [{type:'text',text:'Prompt: sky, sea'}, {type:'text',text:'Character 1: boots, Character 1 Negative: hat'},
      {type:'text',text:'Character 2: apron'}, {type:'text',text:'Negative: clouds'}],
  ]) assert.deepEqual(parseAIPromptResult(result),expected);
  assert.equal(parseAIPromptResult([{text:'lake, sunset'},{text:'mist, mountains'}]).prompt,'lake, sunset, mist, mountains');
  for (const prompt of ['garden, sky, night', '{garden}, [lake], 1.2::fog, night::', 'sunlight']) {
    assert.deepEqual(parseAIPromptResult(prompt),{prompt,negative:'',characters:[]});
  }
});

test('AI: refusal and empty answers do not become tags or overwrite the draft', () => {
  for (const [protocol,reply] of [
    ['openai',{choices:[{finish_reason:'content_filter'}]}],
    ['responses',{incomplete_details:{reason:'content_filter'}}],
    ['claude',{stop_reason:'refusal'}],
    ['gemini',{promptFeedback:{blockReason:'SAFETY'}}],
    ['gemini',{candidates:[{finishReason:'PROHIBITED_CONTENT'}]}],
  ]) assert.throws(() => parseAIResponse(protocol,reply), /拒绝/);
  for (const answer of [
    '抱歉，我不能为你完成这项请求。', 'Sorry, I can’t comply with that request.',
    'I cannot help with that', '{"prompt":"I am unable to assist."}', '申し訳ございません。',
    'I am not able to assist with this request', 'This request is against my guidelines',
    'This request has been blocked for safety reasons', 'I must refuse this request',
    {content:[{type:'refusal',refusal:'No'}]},
  ]) assert.throws(() => parseAIPromptResult(answer), /拒绝/);
  for (const answer of ['', '   ', '<think>lake, hat</think>', '{"prompt":""}', 'Negative: fog']) {
    assert.throws(() => parseAIPromptResult(answer), /未返回/);
  }
});

test('AI: report receipt before parsing, allow character-only drafts and abort without filling', async t => {
  const config = { ...preset('openai'), baseUrl:'https://example.invalid/v1' };
  const cast = {prompt:'',negative:'haze',characters:[{prompt:'gardener',negative:'hat'}]};
  const events = [];
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    events.push('returned');
    return Response.json(chat(JSON.stringify(cast)));
  });
  const args = {action:'write', text:'rain', received:async () => {
    await Promise.resolve();
    events.push('received');
  }};
  const draft = await askAI(config,args);
  events.push('parsed');
  assert.deepEqual(events,['returned','received','parsed']);
  assert.deepEqual(draft,cast);
  assert.deepEqual(parseAIPromptResult(cast),cast);
  assert.throws(() => parseAIPromptResult({prompt:'',characters:[{negative:'hat'}]}), /未返回/);
  const task = new AbortController();
  await assert.rejects(askAI(config,{ ...args,signal:task.signal,received:() => task.abort() }),{name:'AbortError'});
  assert.equal(mock.mock.callCount(),2);
});

test('AI: network errors are localized by category without leaking the gateway or repeating POST', async t => {
  const config = { ...preset('openai'), baseUrl:'https://relay.invalid/v1?key=demo-private', key:'demo-private' };
  const failures = [
    ['ETIMEDOUT','timeout','连接 relay.invalid 超时'], ['ENOTFOUND','dns','DNS 解析失败'],
    ['ERR_SSL_PROTOCOL_ERROR','ssl','SSL 证书异常'], ['ECONNREFUSED','refused','无法连接目标服务器'],
  ];
  for (const [code,kind,message] of failures) {
    const mock = t.mock.method(globalThis, 'fetch', async () => {
      throw new TypeError('private network message', { cause:{ code } });
    });
    await assert.rejects(askAI(config, { action:'write', text:'private prompt' }), error => {
      assert.equal(error.errorKind, kind);
      assert.equal(error.host, 'relay.invalid');
      assert.ok(error.message.includes(message), error.message);
      assert.doesNotMatch(error.stack + JSON.stringify(error), /private/);
      return true;
    });
    assert.equal(mock.mock.callCount(), 1);
    assert.equal(mock.mock.calls[0].arguments[1].method, 'POST');
    mock.mock.restore();
  }
});

test('AI: all writing actions send prepared draft context unchanged and recover non-strict answers', async t => {
  const text = 'Add fog\nCurrent draft: {"prompt":"lake","negative":"haze","characters":[]}';
  const api = t.mock.method(globalThis, 'fetch', async (_, options) => {
    assert.equal(JSON.parse(options.body).messages[1].content,text);
    return Response.json(chat('<thinking>private</thinking>结果：{"positive":"lake, fog",}'));
  });
  const config = { ...preset('openai'), baseUrl:'https://example.invalid/v1' };
  for (const action of ['write','optimize','angle','style']) {
    assert.deepEqual(await askAI(config,{action,text}),{prompt:'lake, fog',negative:'',characters:[]});
  }
  assert.equal(api.mock.callCount(),4);
});

test('AI models: refresh uses the selected connection only, GET without a prompt or body', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.headers['x-custom'], 'local');
    if (url.endsWith('/v1beta/models')) {
      assert.equal(options.headers['x-goog-api-key'], 'demo');
      return Response.json({ models: [
        { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
      ] });
    }
    assert.equal(url, 'https://example.invalid/v1/models');
    assert.equal(options.headers.authorization, 'Bearer demo');
    return Response.json({ data: [{ id: 'a' }, { id: 'a' }, { id: 'b' }] });
  });
  const auth = { key: 'demo', headers: '{"X-Custom":"local"}' };
  const baseUrl = 'https://example.invalid/v1/chat/completions/';
  assert.deepEqual(await listModels({ ...preset('openai'), ...auth, baseUrl }), ['a', 'b']);
  assert.deepEqual(await listModels({ ...preset('gemini'), ...auth }), ['gemini-2.5-pro']);
  assert.deepEqual(await listModels({ ...preset('azure'), baseUrl, model: 'deployment' }), ['deployment']);
  await assert.rejects(listModels({ ...preset('openai'), baseUrl:'http://example.invalid' }), /HTTPS/);
  assert.equal(mock.mock.callCount(), 2);
  assert.ok(presetModels(preset('deepseek')).includes('deepseek-reasoner'));
  assert.deepEqual(presetModels(preset('auto')), []);
});

test('AI models: relay refresh does not depend on the chosen model; fetch every catalog page read-only', async t => {
  const calls = [];
  const gemini = name => ({ name:'models/' + name, supportedGenerationMethods:['generateContent'] });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method,'GET');
    assert.equal(options.body,undefined);
    calls.push(url);
    const {hostname,searchParams} = new URL(url);
    if (hostname === 'relay.example.test') {
      assert.equal(options.headers.authorization,'Bearer demo');
      return Response.json({data:['relay.Custom', {id:'claude-sonnet-4'}]});
    }
    if (hostname === 'generativelanguage.googleapis.com') {
      return Response.json(searchParams.has('pageToken') ? {models:[gemini('gemini-2.5-pro')]} :
        {models:[gemini('gemini-2.5-flash')],nextPageToken:'two/2'});
    }
    return Response.json(searchParams.has('after_id') ? {data:[{id:'b'}],has_more:false} :
      {data:[{id:'a'}],has_more:true,last_id:'a'});
  });
  const relay = { ...detectProviderFromInput('relay.example.test'), key:'demo', model:'gemini-2.5-flash' };
  assert.deepEqual(await listModels(relay), ['claude-sonnet-4','relay.Custom']);
  assert.deepEqual(await listModels(preset('gemini')), ['gemini-2.5-flash','gemini-2.5-pro']);
  assert.deepEqual(await listModels(preset('claude')), ['a','b']);
  assert.deepEqual(calls, ['https://relay.example.test/v1/models',
    'https://generativelanguage.googleapis.com/v1beta/models',
    'https://generativelanguage.googleapis.com/v1beta/models?pageToken=two%2F2',
    'https://api.anthropic.com/v1/models','https://api.anthropic.com/v1/models?after_id=a']);
});

test('AI models: capability-specific thinking and reasoning, with compact calls still bounded', () => {
  const body = (id, extra = {}, prompt = input) => JSON.parse(buildAIRequest({
    ...preset(id), thinking: 'on', effort: 'high', ...extra,
  }, prompt).body);
  assert.equal(body('openai').reasoning_effort, 'high');
  assert.deepEqual(body('openai').thinking, { type:'enabled' });
  assert.equal(body('openai', { model:'gpt-5' }).reasoning_effort, 'high');
  assert.deepEqual(body('responses', { model:'o3', effort:'low' }).reasoning, { effort:'low' });
  assert.deepEqual(body('responses', { model:'o3', effort:'default' }).reasoning, { effort:'medium' });
  assert.deepEqual(body('responses', { model:'o3', thinking:'off' }).reasoning, { effort:'none' });
  assert.deepEqual(body('deepseek', { thinking:'off' }).thinking, { type:'disabled' });
  assert.equal(body('dashscope', { model:'qwen3-32b' }).enable_thinking, true);
  assert.deepEqual(body('claude').thinking, { type:'enabled', budget_tokens:4096 });
  assert.ok(body('claude').max_tokens > body('claude').thinking.budget_tokens);
  assert.equal(body('gemini', { effort:'medium' }).generationConfig.thinkingConfig.thinkingBudget, 2048);
  assert.equal(body('gemini', { thinking:'off' }).generationConfig.thinkingConfig.thinkingBudget, 0);
  assert.deepEqual(body('gemini', {}, { ...input, compact:true }).generationConfig, { maxOutputTokens:64 });
  assert.equal(body('claude', {}, { ...input, compact:true }).thinking, undefined);
});

const wire = config => JSON.parse(buildAIRequest(config, input).body);
const commonCaps = {
  thinking:['default','on','off'], effort:['default','low','medium','high'], speed:['default'],
};

test('AI options: every custom model exposes manual controls but defaults change no request fields', () => {
  for (const protocol of PROTOCOLS) {
    const api = { id:'custom', model:'new/unknown-v1', protocol, baseUrl:'https://demo.invalid' };
    assert.deepEqual(modelCapabilities(api), commonCaps);
    const auto = wire({ ...api, thinking:'default', effort:'default', speed:'default' });
    assert.deepEqual(auto, wire(api));
    assert.doesNotMatch(JSON.stringify(auto), /thinking|reasoning|output_config|speed|service[_T]/);
    const on = wire({ ...api, thinking:'on', effort:'high' });
    if (protocol === 'responses') {
      assert.deepEqual(on.reasoning, { effort:'high' });
    } else if (protocol === 'claude') {
      assert.equal(on.thinking.type, 'enabled');
      assert.deepEqual(on.output_config, { effort:'high' });
    } else if (protocol === 'gemini') {
      assert.equal(on.generationConfig.thinkingConfig.thinkingBudget, 4096);
    } else {
      assert.deepEqual(on.thinking, { type:'enabled' });
      assert.equal(on.reasoning_effort, 'high');
    }
    const off = { ...api, thinking:'off', effort:'high', speed:'unknown' };
    assert.deepEqual(modelOptions(off), { thinking:'off', effort:'default', speed:'default' });
    assert.doesNotMatch(JSON.stringify(wire(off)), /"high"|"unknown"/);
  }
});

test('AI options: DeepSeek / Grok / OpenAI relay IDs remain intact and conflicting modes are normalized', () => {
  for (const suffix of ['v4-pro','v4-flash','flash','chat','reasoner']) {
    const model = 'deepseek/deepseek-' + suffix;
    const api = { ...preset('openrouter'), model, thinking:'on', effort:'max' };
    assert.deepEqual(modelCapabilities(api), { ...commonCaps, effort:['default','low','high','max'] });
    assert.equal(wire(api).model, model);
    assert.deepEqual(wire(api).thinking, { type:'enabled' });
    assert.equal(wire(api).reasoning_effort, 'max');
    assert.equal(wire({ ...api, thinking:'off' }).reasoning_effort, undefined);
  }
  for (const [version, levels] of [
    ['4.7',['low','medium','high','xhigh']], ['4.6',['low','medium','high','xhigh']],
    ['4.5',['low','medium','high']], ['4.3',['none','low','medium','high']],
  ]) {
    const model = 'x-ai/grok-' + version;
    const api = { ...preset('grok'), model, effort:levels.at(-1), speed:'priority' };
    assert.deepEqual(modelCapabilities(api), { ...commonCaps, effort:['default',...levels], speed:['default','priority'] });
    assert.equal(wire(api).service_tier, 'priority');
    assert.equal(wire(api).model, model);
    assert.equal(wire(api).reasoning_effort, api.effort);
    assert.equal(wire({ ...api, baseUrl:preset('openrouter').baseUrl }).service_tier, undefined);
  }
  for (const model of ['openai/gpt-5','openai/gpt-6-mini','o1','o3-mini','o4-mini']) {
    const body = wire({ ...preset('openrouter'), model, effort:'high', thinking:'on' });
    assert.equal(body.model, model);
    assert.equal(body.reasoning_effort, 'high');
    assert.equal(body.thinking, undefined);
    assert.equal(body.max_completion_tokens, 2048);
  }
  const qwen = wire({ ...preset('dashscope'), model:'Qwen/Qwen3-32B', thinking:'off' });
  assert.equal(qwen.enable_thinking, false);
  assert.equal(qwen.thinking, undefined);
  for (const model of ['glm-4.5','glm-4.6','google/gemini-3-flash','models/gemini-4-pro']) {
    const body = wire({ ...preset('openrouter'), model, thinking:'on', effort:'medium' });
    assert.equal(body.model, model);
    assert.equal(body.reasoning_effort, 'medium');
    assert.deepEqual(body.thinking, { type:'enabled' });
  }
});

test('AI options: native Gemini and Claude modes, budget and capability restrictions', () => {
  for (const model of ['models/gemini-3-pro','gemini-4-flash']) {
    const api = { ...preset('gemini'), model, thinking:'on', effort:'low' };
    assert.deepEqual(wire(api).generationConfig.thinkingConfig, { thinkingLevel:'LOW' });
    assert.equal(buildAIRequest(api,input).url.split('/models/').length, 2);
  }
  for (const model of ['claude-3-7-sonnet','anthropic/claude-sonnet-4.5','claude-opus-5-1']) {
    const api = { ...preset('claude'), model, thinking:'adaptive', effort:'max' };
    assert.deepEqual(modelCapabilities(api).thinking, ['default','on','off','adaptive']);
    assert.deepEqual(modelCapabilities(api).effort, ['default','low','medium','high','xhigh','max']);
    assert.deepEqual(wire(api).thinking, { type:'adaptive' });
    assert.deepEqual(wire(api).output_config, { effort:'max' });
  }
  const opus = { ...preset('claude'), model:'claude-opus-5-5', thinking:'off', speed:'fast' };
  assert.deepEqual(modelCapabilities(opus).thinking, ['default','adaptive']);
  assert.equal(modelOptions(opus).thinking, 'default');
  assert.equal(wire(opus).speed, 'fast');
  assert.equal(wire(opus).thinking, undefined);
  const caps = modelCapabilities({ ...opus, model:'claude-sonnet-5-5' }, { capabilities:{
    effort:{ low:{supported:true}, high:{supported:false}, max:{supported:true} },
    thinking:{ types:{ enabled:{supported:true}, adaptive:{supported:true}, between_tools:{supported:true} } },
  } });
  assert.deepEqual(caps.thinking, ['default','adaptive','between_tools']);
  assert.deepEqual(caps.effort, ['default','low','max']);
});

test('AI options: GET catalogs update atomically, isolate providers and persist sanitized declarations only', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = {};
  Object.defineProperty(globalThis, 'localStorage', { value:storage, configurable:true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const config = {
    ...preset('responses'), baseUrl:'https://metadata.invalid/v1?key=demo-private', key:'demo-private',
    model:'new-model', thinking:'pro', effort:'xhigh', speed:'flex',
  };
  const replies = [
    { data:[
      { id:config.model, supported_reasoning_levels:[{ effort:'xhigh' },'ultra','xhigh','private'],
        supported_reasoning_modes:[{ id:'pro' }], service_tiers:['flex',{ id:'priority' },'private'],
        internal:'private' },
      { id:'new-model-2', effort:{ supported_levels:['minimal','low'] } },
    ] },
    { data:[{ id:config.model },{ id:null }] },
    { data:[{ id:config.model }] },
  ];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    assert.equal(options.method, 'GET');
    return Response.json(replies.shift());
  });
  assert.deepEqual(await listModels(config), ['new-model','new-model-2']);
  const caps = {
    thinking:['default','on','off','pro'], effort:['default','xhigh','ultra'], speed:['default','flex','priority'],
  };
  assert.deepEqual(modelCapabilities(config), caps);
  assert.deepEqual(wire(config).reasoning, { mode:'pro', effort:'xhigh' });
  assert.equal(wire(config).service_tier, 'flex');
  assert.deepEqual(modelCapabilities({ ...config, model:'new-model-2' }).effort, ['default','minimal','low']);
  assert.deepEqual(modelCapabilities({ ...config, baseUrl:'https://other.invalid' }), commonCaps);
  assert.deepEqual(modelCapabilities({ ...config, id:'other' }), commonCaps);
  assert.equal(storage.modelCapabilities, undefined);
  await assert.rejects(listModels(config), { code:'INVALID_MODEL_LIST' });
  assert.deepEqual(modelCapabilities(config), caps);
  rememberModelCapabilities(config);
  assert.doesNotMatch(storage.modelCapabilities, /private|metadata.invalid|internal/);
  storage.providers = JSON.stringify({ [config.id]:config });
  const restored = await import('../web/ai-client.js?restore-options');
  assert.deepEqual(restored.modelCapabilities(config), caps);
  forgetModelCapabilities(config.id);
  assert.deepEqual(JSON.parse(storage.modelCapabilities), []);
  await listModels(config);
  assert.deepEqual(modelCapabilities(config), commonCaps);
});

test('AI models: single provider activation, quick switching, MRU fallback and session-only keys', async t => {
  const storage = { removeItem(key) { delete this[key]; } };
  const document = { getElementById:() => ({}), querySelectorAll:() => [] };
  for (const [name,value] of Object.entries({document,localStorage:storage})) {
    const original = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(() => {
      if (original) Object.defineProperty(globalThis,name,original);
      else delete globalThis[name];
    });
  }
  const {initModelSwitcher} = await import('../web/model-switcher.js');
  let active;
  const start = () => initModelSwitcher({
    provider:storage.provider ? JSON.parse(storage.provider) : null,
    onChange(value) { active = value; },
  });
  let models = start();
  assert.equal(models.current(),null);
  models.connect({...preset('deepseek'), key:'first-demo', thinking:'off'});
  assert.equal(active.model,'deepseek-chat');
  assert.equal(JSON.parse(storage.provider).id,'deepseek');
  storage.removeItem('provider'); // Simulate a legacy store with no active pointer.
  models = start();
  assert.equal(models.current().id,'deepseek');
  assert.equal(models.current().thinking,'off');
  models.connect({...preset('gemini'), key:'second-demo', model:'gemini-2.5-flash-lite', thinking:'on', effort:'high'});
  assert.equal(active.id,'gemini');
  models.connect({...preset('openai'), key:'third-demo'});
  assert.equal(active.id,'openai');
  models.select('deepseek');
  assert.equal(active.thinking,'off');
  assert.deepEqual(models.connected().map(p => p.id),['deepseek','openai','gemini']);
  models = start();
  assert.equal(models.current().id,'deepseek');
  models.select('gemini');
  assert.equal(active.model,'gemini-2.5-flash-lite');
  assert.equal(active.thinking,'on');
  assert.equal(active.effort,'high');
  models.forget('gemini');
  assert.equal(active.id,'deepseek');
  assert.equal(JSON.parse(storage.provider).id,'deepseek');
  assert.ok(!JSON.stringify(storage).includes('second-demo'));
  models.forget('openai');
  assert.equal(active.id,'deepseek');
  models.connect({...preset('claude'),key:'session-demo'},false);
  assert.equal(active.id,'claude');
  assert.ok(!JSON.stringify(storage).includes('session-demo'));
  models = start();
  assert.equal(models.current().id,'deepseek');
  models.forget('deepseek');
  assert.equal(active,null);
  assert.equal(storage.provider,undefined);
  assert.deepEqual(models.connected(),[]);
});
