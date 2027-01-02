"""Offline contract tests for the desktop library, native bridge and loopback API."""
import http.client
from contextlib import closing
import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import app
from artist_styles import ArtistStyles, KEY, decode_style, encode_style, merge_styles
from test_storage_support import TemporaryLibrary


def snapshot(rev, *items):
    return dict(rev=rev, items=sorted(items, key=lambda row: row['i']),
                item_count=len(items), etag=f'"rev-{rev}"')


class ArtistSyncTests(unittest.TestCase):
    def setUp(self):
        self.library = self.enterContext(TemporaryLibrary())
        self.api = app.Api(self.library)
        self.artists = self.api._artist_styles()
        self.enterContext(patch.dict(os.environ, NOVELAI_ARTIST_SYNC_URL='http://127.0.0.1:9797'))
        self.responses = []
        self.calls = []
        self.enterContext(patch('app.open_response', self.respond))

    def respond(self, request, timeout):
        self.assertTrue(request.full_url.startswith('http://127.0.0.1:9797/v1/sync/'))
        self.calls.append(request)
        code, data = self.responses.pop(0)
        if callable(data):
            data = data(request)
        if code == 0:
            raise TimeoutError
        body = io.BytesIO(json.dumps(data).encode())
        if code != 200:
            raise HTTPError(request.full_url, code, 'offline', {}, body)
        body.status = code
        return body

    def login(self, uid=1, count=0, action='login'):
        self.responses.append((200, dict(uid=uid, username='demo'+str(uid),
                                         token='ephemeral-'+str(uid), item_count=count)))
        return self.api.artist_sync(action, dict(username='demo'+str(uid), password='offline-password'))

    def sync(self, *responses):
        self.responses.extend(responses)
        return self.api.artist_sync('now', {'confirmed': True})

    def test_lazy_migration_and_offline_edit_keep_id(self):
        store = self.api._store
        store.put(KEY, [dict(id='a'*24, name='A', text='artist:first')])
        first, = self.artists.list()
        self.assertRegex(first['sync_id'], '^[a-f0-9]{24}$')
        self.assertNotEqual(first['id'], first['sync_id'])
        self.login()
        with self.assertRaisesRegex(ValueError, '无法连接'):
            self.sync((0, None))
        self.artists.save(dict(id=first['id'], name='B', text='artist:second'))
        saved, = ArtistStyles(store).list()
        self.assertEqual(saved['sync_id'], first['sync_id'])
        self.assertEqual(saved['text'], 'artist:second')
        self.assertNotIn('offline-password', str(store.run('SELECT * FROM state')))
        self.assertNotIn('ephemeral-', str(store.run('SELECT * FROM state')))

    def test_mobile_codec_preserves_order_categories_and_coordinates(self):
        for desk, wire in [('v5_style', 'style'), ('v5_scene', 'scene'), ('v5_clothing', 'outfit')]:
            row = dict(i='J8i7A-B_C', n='风景', t='2::artist:z, artist:a::, artist:z',
                       p='', u='noisy, text', c=wire, f=True,
                       r=[dict(n='甲', p='1.1::red::', x=0, y=.25), {}, dict(u='blue')])
            restored = decode_style(row)
            self.assertEqual(restored['category'], desk)
            self.assertEqual(encode_style(restored), row)
        self.assertEqual(encode_style(decode_style(dict(i='abcdef12', n='', t='abc'))),
                         dict(i='abcdef12', n='', t='abc'))

    def test_reject_unsafe_fields_before_upload(self):
        card = dict(sync_id='a'*24, name='Example', text='artist:b')
        for value in ('file:///x', 'data:image/jpeg;base64,xxx', 'sk-test', 'PST-test', 'Bearer abc',
                      'C:\\work\\draft', '/Users/me/abc', 'photo.png', 'content://private'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                encode_style(dict(card, text=value))
        for extra in [dict(r=[dict(cover='hidden')]), dict(source='x'), dict(r=[dict(x=1.01)]),
                      dict(r=[{}]*23), dict(f=1)]:
            with self.assertRaises(ValueError):
                decode_style(dict(i='abcde123', n='x', t='abc', **extra))

    def test_first_merge_requires_consent_excludes_cover_and_recommendations(self):
        from PIL import Image
        image = io.BytesIO()
        Image.new('RGB', (2, 2)).save(image, 'PNG')
        self.api._store.put(self.api._cloud_key(), {'items': {'sample': dict(name='hidden', tags='artist:sample')}})
        local = self.artists.save(dict(name='A', text='artist:b', source='C:\\secret\\source.png',
                                      category='v5_character', image='replace', favorite=True,
                                      prompt_data=dict(positive='artist:b, blue', negative='gray',
                                                       characters=[dict(name='Y', positive='red', negative='', x=.5, y=1)])),
                                  image.getvalue())
        remote = dict(i='mobile_01', n='B', t='artist:c', c='outfit')
        local_row = dict(i=local['sync_id'], n='A', t='artist:b', p='artist:b, blue',
                         u='gray', r=[dict(n='Y', p='red', x=.5, y=1)], f=True)
        self.assertTrue(self.login(count=1, action='register')['needs_merge'])
        with self.assertRaisesRegex(ValueError, '确认合并'):
            self.api.artist_sync('now', {})
        self.assertEqual(len(self.calls), 1)
        result = self.sync((200, snapshot(4, remote)), (200, snapshot(5, local_row, remote)))
        self.assertEqual((result['item_count'], result['needs_merge']), (2, False))
        request = self.calls[-1]
        self.assertEqual(request.get_method(), 'PUT')
        self.assertEqual(request.get_header('If-match'), '"rev-4"')
        self.assertEqual(request.get_header('Authorization'), 'Bearer ephemeral-1')
        self.assertEqual(json.loads(request.data), dict(base_rev=4, items=snapshot(5, local_row, remote)['items']))
        a, b = self.artists.list()
        self.assertTrue(a['has_example'])
        self.assertEqual(a['category'], 'v5_character')
        self.assertEqual(b['category'], 'v5_clothing')
        self.assertEqual(b['sync_id'], remote['i'])
        self.assertNotEqual(b['id'], remote['i'])
        self.assertEqual(len(self.api.artist_styles()), 3)
        self.sync((304, None))
        self.assertEqual(self.calls[-1].get_header('If-none-match'), '"rev-5"')
        self.assertEqual(self.calls[-1].get_method(), 'GET')

    def test_412_retries_and_keeps_both_concurrent_edits(self):
        first = dict(i='mobileid1', n='title', t='old')
        self.login()
        self.sync((200, snapshot(1, first)))
        local, = self.artists.list()
        self.artists.save(dict(id=local['id'], name='title', text='local'))

        def accept(request):
            sent = json.loads(request.data)
            self.assertEqual(sent['base_rev'], 2)
            self.assertEqual(request.get_header('If-match'), '"rev-2"')
            return snapshot(3, *sent['items'])

        self.sync((304, None), (412, snapshot(2, dict(first, t='remote'))), (200, accept))
        cards = self.artists.list()
        self.assertEqual({row['text'] for row in cards}, {'local', 'remote'})
        self.assertEqual(cards[0]['sync_id'], first['i'])
        self.assertEqual(cards[0]['id'], local['id'])
        self.assertNotEqual(cards[0]['sync_id'], cards[1]['sync_id'])
        self.assertEqual(merge_styles([first], [], [dict(first, t='edited')], [first['i']]),
                         [dict(first, t='edited')])

    def test_account_isolation_and_tombstone_until_acknowledgement(self):
        a = dict(i='usera001', n='A', t='a')
        b = dict(i='userb001', n='B', t='b')
        self.login()
        self.sync((200, snapshot(1, a)))
        owner = self.artists.sync_owner
        self.api.artist_sync('logout', {})
        self.login(2)
        self.sync((200, snapshot(9, b)))
        self.assertEqual(self.calls[-1].get_method(), 'GET')
        self.assertIsNone(self.calls[-1].get_header('If-none-match'))
        self.assertEqual(self.artists.sync_state(self.artists.sync_owner)['sync_base_snapshot'], [b])
        self.api.artist_sync('logout', {})
        self.artists.delete(self.artists.list()[0]['id'])
        self.login(count=1)
        with self.assertRaisesRegex(ValueError, '无法连接'):
            self.sync((304, None), (0, None))
        self.assertEqual(self.artists.sync_state(owner)['sync_tombstones'], [a['i']])
        self.assertEqual(json.loads(self.calls[-1].data), dict(base_rev=1, items=[]))
        self.sync((304, None), (200, snapshot(2)))
        self.assertEqual(self.artists.sync_state(owner)['sync_tombstones'], [])
        self.assertEqual([encode_style(item) for item in self.artists.list()], [b])

    def test_local_change_during_put_is_not_overwritten(self):
        local = self.artists.save(dict(name='A', text='first'))
        self.login()

        def edit_while_saving(request):
            self.artists.save(dict(id=local['id'], name='A', text='second'))
            return snapshot(1, *json.loads(request.data)['items'])

        result = self.sync((200, snapshot(0)), (200, edit_while_saving))
        self.assertTrue(result['pending'])
        self.assertEqual(self.artists.list()[0]['text'], 'second')
        self.assertEqual(self.artists.sync_state(self.artists.sync_owner)['sync_base_snapshot'][0]['t'], 'first')

    def test_malformed_snapshot_and_expired_session_do_not_replace_local_data(self):
        local = self.artists.save(dict(text='local'))
        self.login()
        with self.assertRaises(ValueError):
            self.sync((200, snapshot(1, dict(i='badentry', n='', t='x', source='invalid'))))
        with self.assertRaisesRegex(ValueError, '过期'):
            self.sync((401, {}))
        self.assertEqual(self.api.artist_sync('status', {}), dict(logged_in=False))
        self.assertEqual(self.artists.list(), [local])

    def test_loopback_status_register_logout_login_now_and_origin_guard(self):
        server, root = app._start_ui_server(b'local', self.api)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def call(action, payload=None, origin=None):
            with closing(http.client.HTTPConnection(urlsplit(root).netloc, timeout=5)) as client:
                headers = {'Origin': origin or root[:-1], 'Content-Type': 'application/json'}
                client.request('GET' if payload is None else 'POST', '/api/artist-styles/sync/' + action,
                               json.dumps(payload) if payload is not None else None, headers)
                response = client.getresponse()
                body = response.read()
                return response.status, json.loads(body) if body else None

        self.assertEqual(call('status'), (200, dict(logged_in=False)))
        self.assertEqual(call('now', {}, origin='https://example.invalid')[0], 403)
        for action in ('register', 'login'):
            self.responses.append((200, dict(uid=1, username='user', token='secret', item_count=0)))
            code, result = call(action, dict(username='user', password='test-pass-123'))
            self.assertEqual(code, 200)
            self.assertNotIn('token', result)
            self.assertTrue(call('status')[1]['logged_in'])
            self.responses.append((200, snapshot(0)))
            self.assertEqual(call('now', {})[0], 200)
            self.assertFalse(call('logout', {})[1]['logged_in'])
