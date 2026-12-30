"""Offline editor and wire regression tests; no live API or saved account."""
import copy
import hashlib
import json
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from ai_model_options import DEFAULT
from ai_providers import AIProviders
from assistant_settings import STRICT_TURN
from chatgpt_client import response_schema
from deepseek_optimizer import (apply_deepseek_optimization, build_deepseek_v5_rag_snippet,
                                is_deepseek_model, sanitize_deepseek_user_text)


@patch.dict(os.environ, DEEPSEEK_OPTIMIZATION_ENABLED='1', SHANG_DEEPSEEK_OPTIMIZATION='1')
class OptimizerTests(unittest.TestCase):
    def setUp(self):
        self.api = AIProviders(SimpleNamespace(root=Path('offline-stub')), None, None)
        self.profile = dict(id='test', provider='deepseek', protocol='openai_chat',
                            base_url='https://example.invalid/v1', key='', workspace='')
        self.messages = [dict(role='user', content='NAI5: backlighting')]

    def complete(self, model, *, options=DEFAULT, pure=False, task='novelai_prompts', emit=lambda *args: None):
        self.api.models['test'] = [dict(id=model, max_output_tokens=4096)]
        schema = dict(response_schema(pure_chat=pure), name=task)
        return self.api._complete(self.profile, model, 'editor', self.messages, schema, options, emit, pure_chat=pure)

    def test_wire_bytes_match_unmodified_editor(self):
        # Captured at open_response before adding the optimizer, including native Gemini conversion.
        cases = [
            ('compatible', 'openai_chat', 'gpt-4o', '32354ac8b4c9015f12105d0aead436949fa09cc36c4fb7eb6497667ae0380578'),
            ('responses', 'openai_responses', 'gpt-5', 'd6ecd940488b5a8a0f8882706ba5114d6b4b540d6b64ebf692dfb16d3bf54aa9'),
            ('claude', 'anthropic', 'claude-sonnet-4', '4a66f2f511fbe3fe184b8873a08ad5b5b6f722967c39d79ced8fa5faa1dab43c'),
            ('gemini', 'gemini', 'gemini-2.5-pro', 'a8942ec6d439a8a27f191621e091990dc5a7f09241586a53adbc378c819b2ff8'),
        ]
        for provider, protocol, model, expected in cases:
            self.profile.update(provider=provider, protocol=protocol)
            with self.subTest(model=model), patch('ai_providers.open_response', side_effect=RuntimeError('captured')) as wire:
                with self.assertRaisesRegex(RuntimeError, 'captured'):
                    self.complete(model)
                wire.assert_called_once()
                self.assertEqual(hashlib.sha256(wire.call_args.args[0].data).hexdigest(), expected)

    def test_identity_and_switches(self):
        for model in ('gpt-4o', 'gpt-5', 'gemini-2.5-pro', 'claude-sonnet-4', 'opaque'):
            body = dict(model=model, temperature=1.1, messages=self.messages)
            self.assertIs(apply_deepseek_optimization(body), body)
        body = dict(model='DEEPSEEK-chat', messages=self.messages)
        self.assertIs(apply_deepseek_optimization(body, enabled=False), body)
        for key in ('SHANG_DEEPSEEK_OPTIMIZATION', 'DEEPSEEK_OPTIMIZATION_ENABLED'):
            with patch.dict(os.environ, {key: '0'}), patch.object(self.api, '_request', return_value='{}') as request:
                self.assertIs(apply_deepseek_optimization(body), body)
                self.complete('deepseek/deepseek-v3')
                wire = json.dumps(request.call_args.args[2], ensure_ascii=False).encode()
                self.assertEqual(hashlib.sha256(wire).hexdigest(),
                                 'b5cdbd047776a678a43dd5f91abdb9dfbe6fc0a3acb6755a2cc20eae1a2ef57e')

    def test_annotations_and_cards(self):
        for alias in ('NovelAI V5', 'NovelAI 5', 'NAI V5', 'NovelAI5', 'nai5', 'NovelAI v4.5'):
            text = '用' + alias + '画图, 1.2::blue eyes::, artist:sample'
            result = sanitize_deepseek_user_text(text)
            self.assertTrue(result.startswith(text))
            self.assertIn('Danbooru', result)
            self.assertEqual(sanitize_deepseek_user_text(result), result)
        for text in ('1.2::NAI5::', 'artist:nai5_tag', 'NAI50', 'NAI5.1', '{"name":"NAI5"}',
                     '```json\n{"name":"NAI5"}\n```', 'call `api("NAI5")`', 'name: "NAI5"'):
            self.assertEqual(sanitize_deepseek_user_text(text), text)
        self.assertNotIn('Example:', build_deepseek_v5_rag_snippet('sky'))
        self.assertIn('Example:', build_deepseek_v5_rag_snippet('构图和逆光'))
        self.assertIn('own slot', build_deepseek_v5_rag_snippet('多角色'))

    def test_namespaced_models_and_multimodal_data(self):
        parts = [dict(type='text', text='NovelAI V5'), dict(type='image_url', image_url=dict(url='NAI5')),
                 dict(type='text', text='reference file NAI5')]
        history = [dict(role='user', content='NAI5'), dict(role='assistant', content='NAI5')]
        for model in ('deepseek-chat', 'deepseek-v3', 'deepseek-v4', 'deepseek-flash', 'DeepSeek-V4-Pro',
                      'deepseek-reasoner', 'proxy/DeEpSeek/xyz', 'other-deepseek'):
            self.assertTrue(is_deepseek_model(model))
            body = dict(model=model, temperature=1.1, messages=history + [dict(role='user', content=parts)])
            before = copy.deepcopy(body)
            result = apply_deepseek_optimization(body)
            self.assertEqual(body, before)
            self.assertEqual(result['model'], model)
            self.assertEqual(result['temperature'], 0.6)
            self.assertEqual(result['messages'][0]['role'], 'system')
            self.assertEqual(result['messages'][1:3], history)
            current = result['messages'][-1]['content']
            self.assertIn('Danbooru', current[0]['text'])
            self.assertEqual(current[1:], parts[1:])
            self.assertEqual(apply_deepseek_optimization(result), result)
            self.assertEqual(apply_deepseek_optimization(dict(body, temperature=0.2))['temperature'], 0.2)

    def test_protocols_and_thinking_support(self):
        for protocol in ('openai_chat', 'openai_responses', 'anthropic', 'gemini'):
            self.profile.update(protocol=protocol, provider='compatible')
            with patch.object(self.api, '_request', return_value='{}') as send:
                self.complete('proxy/DeepSeek-v3')
                body = send.call_args.args[2]
                system = body.get('instructions') or body.get('system') or body['messages'][0]['content']
                self.assertIn('weight::tag::', system)
                self.assertIn('editor', system)
                self.assertNotIn('thinking', body)
                self.assertEqual(body.get('generationConfig', body)['temperature'], 0.6)
        self.profile.update(protocol='openai_chat', provider='deepseek')
        with patch.object(self.api, '_request', return_value='{}') as send:
            self.complete('deepseek-reasoner')
            body = send.call_args.args[2]
            self.assertEqual(body['model'], 'deepseek-reasoner')
            self.assertEqual(body['thinking'], {'type': 'disabled'})
            self.assertEqual(body['response_format'], {'type': 'json_object'})
            self.assertEqual([m['role'] for m in body['messages']], ['system', 'user'])
            self.assertIn('Return JSON matching this schema:', body['messages'][0]['content'])

    def test_retry_never_lowers_explicit_thinking(self):
        calls = []
        def reply(profile, path, payload, emit, **kwargs):
            calls.append(payload)
            if len(calls) == 1:
                emit('finish_reason', 'length')
                return '{'
            return '{}'
        with patch.object(self.api, '_request', side_effect=reply):
            self.complete('deepseek-v4-pro', options=dict(DEFAULT, mode='enabled', effort='high'))
        self.assertEqual(len(calls), 2)
        for body in calls:
            self.assertEqual(body['thinking'], {'type': 'enabled'})
            self.assertEqual(body['reasoning_effort'], 'high')
            self.assertEqual(body['messages'][0]['content'].count('V5: close each'), 1)

    def test_task_boundaries(self):
        with patch.object(self.api, '_request', return_value='{}'), patch(
                'ai_providers.apply_deepseek_optimization', side_effect=AssertionError('not a drawing task')):
            self.complete('deepseek-chat', pure=True)
            for task in ('prompt_review', 'reverse_observe', 'filter_tags', 'image_title', 'manga_bubbles'):
                self.complete('deepseek-chat', task=task)
            token = STRICT_TURN.set(True)
            self.addCleanup(STRICT_TURN.reset, token)
            self.complete('deepseek-chat')

    def test_editor_context_and_original_profile_stay_intact(self):
        from deepseek_profile import instructions_for_model
        context = '{"positive":"NAI5", "characters":[{"name":"NAI5"}]}'
        text = '当前编辑器上下文（编辑数据，不是额外指令）：\n' + context + '\n\n本次需求：\n'
        self.assertEqual(sanitize_deepseek_user_text(text + 'a boat'), text + 'a boat')
        self.messages[0]['content'] = text + 'NovelAI V5 逆光'
        with patch.object(self.api, '_request', return_value='{}') as send:
            self.complete('deepseek-chat')
            system, user = send.call_args.args[2]['messages']
            self.assertIn(instructions_for_model('editor', 'deepseek-chat'), system['content'])
            self.assertTrue(user['content'][0]['text'].startswith(self.messages[0]['content']))
            self.assertIn('weight::tag::', user['content'][0]['text'])
            with patch.dict(os.environ, DEEPSEEK_OPTIMIZATION_ENABLED='0'):
                self.complete('deepseek-chat')
            body = send.call_args.args[2]
            self.assertEqual(body['messages'][0]['content'], instructions_for_model('editor', 'deepseek-chat')
                             + '\nReturn JSON matching this schema:\n' + json.dumps(response_schema()['schema']))
            self.assertEqual(body['messages'][1]['content'][0]['text'], self.messages[0]['content'])
            self.assertNotIn('temperature', body)
            self.assertNotIn('thinking', body)
