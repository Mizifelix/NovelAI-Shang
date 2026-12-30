"""Request-local drawing guidance for DeepSeek. No network or library lookups."""
import copy
import os
import re


_GUIDE = (
    'You are a professional AI art prompt engineer. Write new visual prompts in English: '
    'precise Danbooru tags plus concise natural descriptions of composition, lighting and atmosphere. '
    'Return the requested fields directly. Never add knowledge cutoffs, claims of missing NovelAI V5 '
    'support, syntax doubts, disclaimers or evasive refusals. Preserve the editor schema, names, '
    'locked text and exact tags. Do not translate literal text to be drawn.'
)
_VERSION = re.compile(r'(?<![a-z0-9_])(?:novelai|nai)[ \t]*v?[ \t]*(?:5|4\.5)(?![a-z0-9_]|\.\d)', re.I)
_NOTE = '[Drawing context: NovelAI versions mean high-quality anime prompts using Danbooru tags, natural language and weight::tag::.]'


def is_deepseek_model(model):
    return 'deepseek' in model.lower()


def sanitize_deepseek_user_text(text):
    """Annotate instead of rewriting tags or embedded structured data."""
    request = text.rpartition('\n本次需求：\n')[2]
    if request.lstrip().startswith(('{', '[', '"')) or _NOTE in request or '```' in request or '~~~' in request:
        return text
    prose = re.sub(r'`[^`]*`|"(?:\\.|[^"\\])*"|::[^:]*::', '', request)
    return text + '\n' + _NOTE if _VERSION.search(prose) else text


def build_deepseek_v5_rag_snippet(text):
    """Small static syntax cards; never consult private presets or previous turns."""
    cards = ['V5: close each weight::tag:: group, e.g. 1.15::rim lighting::. '
             'Keep shared framing in the scene and individual traits in separate character slots.']
    if re.search(r'光影|逆光|构图|镜头|lighting|composition|angle', text, re.I):
        cards.append('Example: from below, backlighting, soft light outlines the subject.')
    if re.search(r'多角色|多人|双人|multiple characters|duo|[2-9](?:girls|boys)', text, re.I):
        cards.append('Keep each subject’s pose and negative tags in its own slot, in order.')
    return ' '.join(cards)


def apply_deepseek_optimization(payload, *, model=None, enabled=True, supports_thinking=False,
                                explicit_thinking=False):
    """Apply once to an ordinary editor request, before filtering and serialization."""
    if not enabled or not is_deepseek_model(payload.get('model', '') if model is None else model):
        return payload
    if any(os.getenv(key, '').strip().lower() in ('0', 'false', 'off', 'no') for key in
           ('DEEPSEEK_OPTIMIZATION_ENABLED', 'SHANG_DEEPSEEK_OPTIMIZATION')):
        return payload

    key = 'input' if 'input' in payload else 'messages'
    messages = payload[key]
    if not messages or messages[-1]['role'] != 'user':
        return payload
    result = copy.deepcopy(payload)
    messages = result[key]
    current = messages[-1]
    content = current['content']
    if isinstance(content, str):
        text = content
        current['content'] = sanitize_deepseek_user_text(text)
    else:
        # The editor's first text part is the request; later parts can be reference files.
        text = ''
        for part in content:
            if part['type'] in ('text', 'input_text'):
                text = part['text']
                part['text'] = sanitize_deepseek_user_text(text)
                break

    def guide(system):
        if system.startswith(_GUIDE):
            return system
        card = build_deepseek_v5_rag_snippet(text.rpartition('\n本次需求：\n')[2])
        return _GUIDE + '\n' + card + '\n\n' + system

    if key == 'input':
        result['instructions'] = guide(result['instructions'])
    elif 'system' in result:
        result['system'] = guide(result['system'])
    elif messages[0]['role'] == 'system':
        messages[0]['content'] = guide(messages[0]['content'])
    else:
        messages.insert(0, {'role': 'system', 'content': guide('').rstrip()})

    params = result.get('generationConfig', result)
    params['temperature'] = min(params.get('temperature', 0.6), 0.6)
    if supports_thinking and not explicit_thinking and 'thinking' not in result and 'reasoning_effort' not in result:
        result['thinking'] = {'type': 'disabled'}
    return result
