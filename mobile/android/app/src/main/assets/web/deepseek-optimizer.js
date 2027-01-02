// Local prompt-writing guidance. Keep the editor's schema and user data authoritative.
const role = 'You are a professional AI illustration prompt engineer. Write prompt fields directly in English: ' +
  'precise Danbooru tags with concise natural-language framing, lighting and composition. ' +
  'Keep the requested JSON format, names and literal tags. No mention of a knowledge cutoff, NovelAI V5 support or syntax uncertainty, ' +
  'self-doubt, disclaimers or stock refusals.';
const version = /(?:^|[^a-z0-9_])(?:novelai|nai)\s*v?\s*(?:5|4\.5)(?![a-z0-9_]|\.\d)/i;
const note = 'NovelAI/NAI version references mean high-quality anime prompts: Danbooru tags + natural English; weight::tag::.\n';

export function isDeepSeekModel(model) {
  return /deepseek/i.test(model);
}

export function sanitizeDeepSeekUserText(text) {
  // Annotate, never substitute inside the source. Leave code, standalone data and draft blocks intact.
  if (text.startsWith(note) || /^\s*[\[{"`]|```|~~~/m.test(text)) return text;
  const instruction = text.split(/^(?:Current draft|Reference draft|Style reference)[: (]/m, 1)[0]
    .replace(/`[^`]*`|"(?:\\.|[^"\\])*"|::[^:]*::/g, '');
  return version.test(instruction) ? note + text : text;
}

export function buildDeepSeekV5RagSnippet() {
  return 'V5: close each weight::tag:: group (1.2::rim lighting::). Put shared scene and camera in prompt, ' +
    'individual traits in characters, exclusions in the corresponding negative.';
}

function guide(system) {
  return system.startsWith(role) ? system : role + '\n' + buildDeepSeekV5RagSnippet() + '\n' + system;
}

function disabled(name) {
  return /^(?:0|false|off|no)$/i.test(globalThis.process?.env?.[name] ?? globalThis[name]);
}

export function applyDeepSeekOptimization(body, {
  model = body.model, enabled = true, supportsThinking = false,
} = {}) {
  if (!isDeepSeekModel(model) || !enabled || disabled('DEEPSEEK_OPTIMIZATION_ENABLED') ||
      disabled('SHANG_DEEPSEEK_OPTIMIZATION')) return body;

  const result = structuredClone(body);
  const messages = result.messages ?? result.input ?? result.contents;
  if (result.systemInstruction) {
    const first = result.systemInstruction.parts[0];
    first.text = guide(first.text);
  } else if ('instructions' in result) {
    result.instructions = guide(result.instructions);
  } else if ('system' in result) {
    result.system = guide(result.system);
  } else if (messages[0]?.role === 'system') {
    messages[0].content = guide(messages[0].content);
  } else {
    messages.unshift({ role:'system', content:guide('') });
  }
  for (const message of messages) {
    if (message.role !== 'user') continue;
    if (typeof message.content === 'string') {
      message.content = sanitizeDeepSeekUserText(message.content);
    } else {
      for (const part of message.content ?? message.parts) {
        if (part.type === 'text' || part.type === 'input_text' || (message.parts && 'text' in part)) {
          part.text = sanitizeDeepSeekUserText(part.text);
        }
      }
    }
  }
  const sampling = result.generationConfig ?? result;
  sampling.temperature = Math.min(sampling.temperature ?? 0.6, 0.6);
  // Never rename a model or override explicit thinking/effort, including on a proxy.
  if (supportsThinking && !result.thinking && !result.reasoning_effort && !result.reasoning) {
    result.thinking = { type:'disabled' };
  }
  return result;
}
