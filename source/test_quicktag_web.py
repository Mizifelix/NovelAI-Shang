"""Offline desktop bridge tests. No real site, credentials, clipboard or library."""
import io
import json
from pathlib import Path
import socket
import threading
import unittest
from unittest.mock import MagicMock, Mock, patch

from PIL import Image, PngImagePlugin

from app import Api, QuickTagBridge
from artist_styles import KEY
import quicktag
from test_storage_support import TemporaryLibrary


SITES = {
    'quicktag': 'https://novelai.quicktagcloud.com/?c=artist_nai5_personal',
    'tags_gallery': 'https://tags.gallery/',
    'nai_bot': 'https://nai-bot.pages.dev/',
    'taste_universe': 'https://taste-universe.vercel.app/',
    'prompt_vault': 'https://prompt-vault-gallery.pages.dev/',
}
ENTRY = dict(site_id='taste_universe', page_url=SITES['taste_universe'], title='V5 · 薄雾',
             positive='1.2::artist:cloud::, blue sky', negative='fog')
PREVIEW = 'https://cdn.example.org/art.webp?token=abc%2Fdef&size=128'


def preview():
    out = io.BytesIO()
    info = PngImagePlugin.PngInfo()
    info.add_text('Description', 'not-for-storage')
    Image.new('RGBA', (120, 80), 'navy').save(out, 'PNG', pnginfo=info)
    return out.getvalue()


class WebGalleryTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryLibrary()))
        self.api = Api(self.root)
        self.bridge = QuickTagBridge(self.api)

    def test_navigation_reuses_window_and_checks_real_origin(self):
        self.assertEqual([(s['id'], s['url']) for s in self.bridge.sites()], list(SITES.items()))
        self.assertEqual(len(self.bridge.sites()), 5)
        with patch('webview.create_window', return_value=MagicMock()) as create:
            self.api.artist_open_quicktag()
            window = create.return_value
            self.assertEqual(create.call_args.kwargs['url'], SITES['quicktag'])
            bridge = create.call_args.kwargs['js_api']
            window.get_current_url.return_value = SITES['quicktag']
            self.api.artist_open_quicktag()
            window.load_url.assert_not_called()
            for key, url in SITES.items():
                bridge.navigate(key)
                window.load_url.assert_called_with(url)
                window.get_current_url.return_value = url
                self.assertEqual(quicktag.page_site(url), key)
            create.assert_called_once()
            self.assertEqual(window.show.call_count, len(SITES) + 1)
            self.assertEqual(window.restore.call_count, len(SITES) + 1)
            with self.assertRaises(ValueError):
                bridge.navigate('https://evil.invalid/')
            with self.assertRaises(ValueError):
                bridge.import_web_entry(ENTRY)  # a different valid site
            window.get_current_url.return_value = 'https://evil.invalid/'
            with self.assertRaises(ValueError):
                bridge.send_web_entry(ENTRY)
            self.assertFalse(self.api.artist_styles())

    def test_page_and_payload_allowlist(self):
        for bad in ['http://taste-universe.vercel.app/', 'https://taste-universe.vercel.app.evil.invalid/',
                    'https://evil.invalid@taste-universe.vercel.app/', 'https://taste-universe.vercel.app:444/',
                    'https://taste-universe.vercel.app@evil.invalid/', 'https://sub.taste-universe.vercel.app/',
                    'https://taste-universe.vercel.app\\@evil.invalid/', SITES['nai_bot'], 'file:///tmp']:
            for method in (self.bridge.import_web_entry, self.bridge.send_web_entry, self.bridge.send_web_ai):
                with self.subTest(bad=bad, method=method.__name__), self.assertRaises(ValueError):
                    method(dict(ENTRY, page_url=bad))
        for bad in [dict(site_id='other'), dict(positive='  '), dict(positive=PREVIEW),
                    dict(favorite='no'), dict(auto_captured=1), dict(only_artist='yes')]:
            with self.assertRaises(ValueError):
                self.bridge.import_web_entry({**ENTRY, **bad})
        self.assertFalse(self.api.artist_styles())

    def test_five_site_copy_identities_and_model_hints(self):
        for key, url in SITES.items():
            payload = dict(ENTRY, site_id=key, page_url=url, auto_captured=True)
            result = self.bridge.import_web_entry(payload)
            self.assertTrue(result['favorite'])
            self.assertTrue(result['source_key'].startswith('web:' + key + ':'))
        self.assertEqual(len(self.api.artist_styles()), 5)
        for path, category in [('v4-5', 'v45_artist'), ('v5', 'v5_artist')]:
            entry = quicktag.web_entry(dict(ENTRY, site_id='tags_gallery', page_url=SITES['tags_gallery']+path,
                                            title='NovelAI V4.5 / V5'))
            self.assertEqual(entry['category'], category)
        self.assertEqual(quicktag.web_entry(dict(ENTRY, title='V4.5', positive='artist:x'))['category'], 'v45_artist')
        self.assertEqual(quicktag.web_entry(dict(ENTRY, positive='4.5::artist:x::'))['category'], 'v5_artist')

    def test_exact_catalog_still_keeps_its_own_identity_and_roles(self):
        catalog = self.api._quicktag = quicktag.QuickTagCatalog(self.root)
        source = dict(tags='artist:cloud', characterPrompts=[dict(label='旅人', prompt='blue eyes')])
        with (patch.object(catalog, '_find', return_value=(source, dict(path='art.png'), 'artist_nai5_personal')),
              patch.object(catalog, 'fetch_image', return_value=preview()) as fetch):
            url = quicktag.ASSET_BASE + '/images/artist_nai5_personal/art.png'
            first = self.bridge.import_entry(url)
            self.assertEqual(self.bridge.import_entry(url)['id'], first['id'])
            fetch.assert_called_once()
        item, = self.api.artist_styles()
        self.assertTrue(item['favorite'] and item['has_example'])
        self.assertEqual(item['source_key'], 'codex:artist_nai5_personal/art.png')
        self.assertEqual(item['prompt_data']['characters'][0]['positive'], 'blue eyes')

    def test_dedup_sections_and_persistent_stars(self):
        self.assertFalse(self.bridge.auto_collect())
        self.assertTrue(self.bridge.auto_collect(True))
        first = self.bridge.import_web_entry(dict(ENTRY, auto_captured=True))
        self.assertRegex(first['source_key'], r'^web:taste_universe:[a-f0-9]{16}$')
        again = self.bridge.import_web_entry(dict(ENTRY, positive='  1.2::ARTIST:Cloud:: ，blue   sky  '))
        self.assertEqual((again['id'], again['status']), (first['id'], 'exists'))
        item, = self.api.artist_styles()
        self.assertEqual(item['prompt_data']['negative'], 'fog')
        self.assertTrue(item['favorite'] and item['auto_captured'])
        self.assertEqual((item['source_site'], item['category']), ('taste_universe', 'v5_artist'))
        older = self.bridge.import_web_entry(dict(ENTRY, site_id='tags_gallery', page_url=SITES['tags_gallery']+'v4-5',
                                                  title='绘师', only_artist=True, favorite=False))
        self.assertFalse(older['favorite'])
        self.assertEqual(older['category_id'], 'v45_artist')
        tag = self.api._artist_styles().find_source(older['source_key'])
        self.assertEqual(tag['text'], '1.2::artist:cloud::')
        self.assertEqual(tag['ai_reference']['negative'], 'fog')
        self.assertFalse(self.api.artist_toggle_favorite(first['id'])['favorite'])
        self.assertTrue(self.api.artist_toggle_favorite(tag['id'], True)['favorite'])
        self.api.close()
        reopened = Api(self.root)
        self.assertTrue(QuickTagBridge(reopened).auto_collect())
        self.assertEqual({i['id']: i['favorite'] for i in reopened.artist_styles()},
                         {first['id']: False, tag['id']: True})
        self.assertEqual(reopened._artist_styles().sync_site_prompts(Mock(), True)['checked'], 0)

    def test_legacy_favorite_default_no_implicit_migration(self):
        item = self.api.artist_style_save(dict(text='artist:sun'))
        self.assertFalse(item['favorite'])
        self.assertNotIn('favorite', self.api._store.get(KEY, [])[0])
        with self.assertRaises(ValueError):
            self.api.artist_toggle_favorite(item['id'], 'false')
        self.assertTrue(self.api.artist_toggle_favorite(item['id'])['favorite'])
        self.assertFalse(self.api.artist_toggle_favorite(item['id'], False)['favorite'])

    def test_block_local_schemes_literals_and_mixed_dns_before_connect(self):
        with patch('socket.getaddrinfo') as lookup, patch('socket.socket') as tcp, patch('ssl.create_default_context'):
            for bad in ('http://cdn.example.org/i', 'file:///local', 'data:image/png;base64,AAAA', 'https://localhost/x',
                        'https://127.0.0.1/', 'https://[::1]/x', 'https://169.254.169.254/', 'https://10.1.2.3/img',
                        'https://name@cdn.example.org/x', 'https://192.168.2.1/', 'https://[::ffff:127.0.0.1]/'):
                with self.subTest(bad=bad):
                    item = self.bridge.import_web_entry(dict(ENTRY, image_url=bad))
                    self.assertFalse(item['has_image'])
                    self.assertTrue(item['image_notice'])
            lookup.assert_not_called()
            lookup.return_value = [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, 443))
                                   for ip in ('8.8.8.8', '127.0.0.1')]
            self.assertTrue(self.bridge.import_web_entry(dict(ENTRY, image_url=PREVIEW))['image_notice'])
            lookup.assert_called_once()
            tcp.assert_not_called()
        item, = self.api.artist_styles()
        self.assertEqual(item['text'], ENTRY['positive'])
        self.assertTrue(item['favorite'])

    def test_dns_pinned_query_preserved_redirect_never_followed(self):
        address = ('8.8.8.8', 443)
        with (patch('socket.getaddrinfo', return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', address)]) as dns,
              patch('socket.socket') as tcp, patch('ssl.create_default_context') as tls):
            wrap = tls.return_value.wrap_socket
            wrap.return_value.makefile.return_value = io.BytesIO(
                b'HTTP/1.1 302 Found\r\nLocation: https://localhost/\r\nContent-Length: 0\r\n\r\n')
            self.assertTrue(quicktag.web_example(PREVIEW)[1])
            dns.assert_called_once()
            tcp.return_value.connect.assert_called_once_with(address)
            self.assertEqual(wrap.call_args.kwargs['server_hostname'], 'cdn.example.org')
            self.assertIn(b'/art.webp?token=abc%2Fdef&size=128 ', wrap.return_value.sendall.call_args.args[0])

    def test_failure_retry_sanitized_cover_and_explicit_removal(self):
        entry = dict(ENTRY, image_url=PREVIEW)
        with patch('quicktag.open_response', side_effect=TimeoutError):
            first = self.bridge.import_web_entry(entry)
            self.assertTrue(first['image_notice'])
        with patch('quicktag.open_response', return_value=io.BytesIO(b'not image')):
            self.assertTrue(self.bridge.import_web_entry(entry)['image_notice'])
        with patch('quicktag.MAX_IMAGE', 7), patch('quicktag.open_response', return_value=io.BytesIO(b'12345678')):
            self.assertTrue(self.bridge.import_web_entry(entry)['image_notice'])
        with patch('quicktag.open_response', return_value=io.BytesIO(preview())) as get:
            saved = self.bridge.import_web_entry(entry)
            self.assertEqual(first['id'], saved['id'])
            self.assertTrue(saved['has_image'])
            self.assertFalse(saved['image_notice'])
            self.assertTrue(get.call_args.kwargs['public_only'])
            artists = self.api._artist_styles()
            item, data = artists.export_record(first['id'])
            self.assertNotIn(b'not-for-storage', data)
            self.assertNotIn(PREVIEW, json.dumps(item))
            self.api.artist_style_save(dict(id=item['id'], name='我的编辑', text=item['text'], image='remove',
                                            prompt_data=item['prompt_data'], category='v5_scene'))
            saved = self.bridge.import_web_entry(entry)
            self.assertEqual((saved['name'], saved['category_id'], saved['has_image']), ('我的编辑', 'v5_scene', False))
            get.assert_called_once()

    def test_refresh_and_send_are_scoped_and_never_submit(self):
        window = self.api._window = Mock()
        done = threading.Event()
        window.evaluate_js.side_effect = lambda script: done.set()
        self.bridge.import_web_entry(ENTRY)
        self.assertTrue(done.wait(2))
        window.evaluate_js.assert_called_once_with("typeof loadArtistStyles==='function'&&loadArtistStyles()")
        self.bridge.send_web_entry(ENTRY)
        draft = window.evaluate_js.call_args.args[0]
        self.assertTrue(draft.startswith('receiveWebArtistEntry('))
        self.assertEqual(json.loads(draft.split('(', 1)[1][:-1])['negative'], 'fog')
        scope = json.dumps(['image:local', 'relay', 'chat'])
        window.evaluate_js.side_effect = [scope, False, scope, True]
        with patch('quicktag.web_example', return_value=(quicktag.ai_example_copy(preview()), '')):
            result = self.bridge.send_web_ai(dict(ENTRY, image_url=PREVIEW))
            self.assertEqual(result['status'], 'switched')
            self.assertFalse(self.api._attachments.pending)
            result = self.bridge.send_web_ai(dict(ENTRY, image_url=PREVIEW))
        self.assertEqual(result['status'], 'with_image')
        self.assertEqual(len(self.api._attachments.pending), 1)
        script = window.evaluate_js.call_args.args[0]
        self.assertTrue(script.startswith('receiveQuickTagForAI('))
        self.assertNotIn(PREVIEW, script)
        self.assertNotIn('sendChat', script)
