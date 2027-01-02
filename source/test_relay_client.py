"""Offline protocol, desktop integration and signed-UI checks. No production credentials."""
import base64
import gzip
import hashlib
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import secrets
import socket
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener, urlopen
import zipfile

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from PIL import Image

import app
import network_transport
import ota_updater
from relay_client import normalize_url, RelayCancelled, RelayClient, RelayError
from test_app import check_ui
from test_storage_support import TemporaryLibrary


def sha(data):
    return hashlib.sha256(data).hexdigest()


def png(size=128):
    buf = io.BytesIO()
    Image.frombytes('RGB', (size, size), secrets.token_bytes(size * size * 3)).save(buf, 'PNG')
    return buf.getvalue()


def result_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as archive:
        archive.writestr('image.png', png())
    return buf.getvalue()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, body, status=200, *, headers=None, truncate=False):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Length', str(len(body)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body[:1024] if truncate else body)

    def dispatch(self):
        server = self.server
        raw = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        body = json.loads(raw) if raw and self.command == 'POST' else raw
        url = self.path
        server.calls.append((self.command, url, body, self.headers))
        if url in server.fail:
            status, code = server.fail[url]
            return self.respond({'error': code}, status)
        if url.startswith('/v1/ai/'):
            if self.headers.get('Authorization') != 'Bearer renewed':
                return self.respond({'code': 'TOKEN_EXPIRED'}, 401)
            if url == '/v1/ai/chat' and isinstance(server.files[url], dict):
                billing = server.files[url]['billing']
                summary = server.files['/v1/account/summary']
                summary['balance'] -= billing['charged_credits']
                summary['ai_paid_credits'] = billing['paid_balance_after']
        if url in server.files:
            return self.respond(server.files[url])
        if url == '/official/user/subscription':
            return self.respond(dict(active=True, tier=3, trainingStepsLeft=dict(
                fixedTrainingStepsLeft=30, purchasedTrainingSteps=70)))
        if url.startswith(('/official/ai/', '/nai/ai/')):
            return self.respond(server.result)
        if url == '/v1/auth/email/otp':
            return self.respond({'canonical_email': body['email'], 'cooldown_seconds': 60})
        if url in ('/v1/auth/email/register', '/v1/auth/login', '/v1/auth/refresh'):
            token = 'renewed' if url.endswith('refresh') else 'original'
            return self.respond(dict(user_id=11, access_token=token, refresh_token='refresh-only', expires_in=600))
        if url.startswith('/v1/artists/sync?'):
            return self.respond(server.delta)
        if url == '/v1/account/summary':
            if self.headers.get('Authorization') == 'Bearer original':
                return self.respond({'code': 'TOKEN_EXPIRED'}, 401)
            if self.headers.get('Authorization') != 'Bearer renewed':
                return self.respond({}, 403)
            return self.respond(dict(balance=server.balance+20, reserved=20, daily_remaining=600, daily_credit_limit=900))
        if url == '/v1/products':
            return self.respond(dict(channels=dict(afdian_enabled=True), items=[
                dict(sku='pack_std_10', price_fen=1000, credits=10000, bonus_credits=500, afdian_ready=True)]))
        if url == '/v1/payments/orders':
            if self.command == 'GET':
                return self.respond({'items': server.orders})
            order = dict(body, order_id='ord_abc', amount_fen=1000, review_status='PENDING_PAYMENT')
            if body['channel'] == 'epay':
                order['pay_url'] = 'https://pay.invalid/order'
            elif body['channel'] == 'afdian':
                order['pay_url'] = 'https://ifdian.net/order/ord_abc'
            else:
                order['manual_pay_qr_url'] = '/pay.png'
            server.orders.append(order)
            return self.respond(order)
        if url == '/v1/payments/orders/ord_abc/proof':
            return self.respond(dict(body, status='PENDING_REVIEW'))
        if url == '/v1/cdk/redeem' and body == {'code': 'test-code'}:
            server.balance += 50
            return self.respond({'balance': server.balance})
        if url == '/v1/api-keys':
            if self.command == 'GET':
                return self.respond({'items': server.keys})
            server.keys.append(dict(body, id=f'key_{len(server.keys) + 1}', status='ACTIVE'))
            return self.respond(dict(server.keys[-1], key='downstream-fixture'))
        if url == '/v1/api-keys/key_1/revoke':
            server.keys[0]['status'] = 'REVOKED'
            return self.respond(server.keys[0])
        if url == '/v1/assets/resolve':
            return self.respond({'assets': [
                dict(sha256=item['sha256'], asset_id='asset_' + item['sha256'],
                     status='ready' if item['sha256'] in server.assets else 'upload_required')
                for item in body['assets']]})
        if url.startswith('/v1/assets/') and self.command == 'PUT':
            if url != '/v1/assets/asset_' + sha(raw):
                return self.respond({'code': 'WRONG_SHA'}, 400)
            server.assets.add(sha(raw))
            return self.respond(b'', 204)
        if url == '/v1/jobs/quote':
            params = body['parameters']
            standard = (body['operation'] == 'generate' and params['steps'] <= 28
                        and params['width'] * params['height'] <= 1048576)
            cost = (15 if standard else 310) + 70 * params.get('ref_count', 0)
            return self.respond(dict(quoted_credits=cost, pool_mode='economy' if standard else 'paid'))
        if url == '/v1/jobs':
            return self.respond(dict(job_id='job_abc', status='QUEUED'))
        if url == '/v1/jobs/job_abc':
            if server.polls:
                server.polls -= 1
                return self.respond(dict(job_id='job_abc', status='QUEUED'))
            return self.respond(dict(job_id='job_abc', status='SETTLED', claim_token='claim-only',
                                     bytes=len(server.result), sha256='0'*64 if server.bad_hash else sha(server.result)))
        if url == '/v1/jobs/job_abc/result':
            if self.headers.get('X-Claim-Token') != 'claim-only' or 'Authorization' in self.headers:
                return self.respond({}, 403)
            offset = int(self.headers.get('Range', 'bytes=0-')[6:-1])
            size = len(server.result)
            headers = {'Content-Range': f'bytes {offset}-{size-1}/{size}'} if offset else {}
            cut = server.cuts > 0
            server.cuts -= int(cut)
            return self.respond(server.result[offset:], 206 if offset else 200, headers=headers, truncate=cut)
        return self.respond({}, 404)

    do_GET = do_POST = do_PUT = dispatch


class Offline(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryLibrary()))
        self.enterContext(patch.object(app, 'PURE_LOCAL_WORKBENCH', False))
        server = self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.base = f'http://127.0.0.1:{server.server_port}'
        # Always use loopback, never the desktop's configured system proxy.
        opener = build_opener(ProxyHandler({}))
        self.enterContext(patch('network_transport._opener', return_value=opener))
        self.open = opener.open
        server.calls, server.keys, server.orders = [], [], []
        server.files, server.fail, server.assets = {}, {}, set()
        server.result, server.balance = result_zip(), 1000
        server.polls = server.cuts = 0
        server.bad_hash = False
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, args=(0.03,), daemon=True).start()

    def login(self):
        self.api.relay('login', dict(base_url=self.base, username='test', password='local-password'))

    def calls(self, path):
        return [row for row in self.server.calls if row[1] == path]


class ThirdPartyTransportTests(unittest.TestCase):
    def test_url_policy_preserves_only_deployment_prefix(self):
        base = 'https://relay.example/proxy/nai'
        for path in ('/user/subscription', '/user/data', '/ai/generate-image', '/ai/upscale', '/ai/augment-image'):
            self.assertEqual(normalize_url(base + path + '/', third_party=True), base)
        for path in ('/ai', '/v1', '/user/data/more'):
            self.assertEqual(normalize_url(base + path, third_party=True), base + path)
        for url in ('http://127.0.0.1', 'http://relay.example', 'https://a:b@localhost',
                    'https://@relay.example', base + '?', base + '?a=1', base + '#x',
                    base + '/\tpath', base + '\r\n', base + '\x00', base + '\\path'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                normalize_url(url, third_party=True)

    def test_non_public_literals_block_without_dns(self):
        with patch('socket.getaddrinfo') as resolve:
            for host in ('localhost', '127.0.0.1', '10.2.3.4', '100.64.0.1', '169.254.1.1',
                         '192.88.99.1', '239.1.1.1', '[::1]', '[::ffff:127.0.0.1]', '[fc00::2]',
                         '[fe80::1]', '[2001:db8::7]', '[ff02::1]'):
                with self.subTest(host=host), self.assertRaises(ValueError):
                    normalize_url('https://' + host + '/nai', third_party=True)
            resolve.assert_not_called()

    def test_mixed_dns_answers_block_before_first_connect(self):
        request = Request('https://relay.example/nai/user/subscription')
        public = (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))
        self.enterContext(patch('ssl.create_default_context'))
        for addr in ('127.0.0.1', '10.0.0.3', '169.254.123.4', '192.0.2.1', '240.0.0.1', '224.0.0.1',
                     '::', '::1', 'fe80::1', 'fc00::1', '2001:db8::1', '::ffff:127.0.0.1', 'ff02::1'):
            family = socket.AF_INET6 if ':' in addr else socket.AF_INET
            answers = [public, (family, socket.SOCK_STREAM, 6, '', (addr, 443))]
            with (self.subTest(addr=addr), patch('socket.getaddrinfo', return_value=answers),
                  patch('socket.socket') as tcp):
                with self.assertRaises(ValueError), network_transport.open_third_response(request, timeout=10):
                    self.fail('mixed DNS response must be rejected')
                tcp.assert_not_called()

    def test_pinned_public_address_keeps_tls_host_and_never_follows_redirect(self):
        request = Request('https://relay.example/nai/user/data', headers={'Authorization': 'Bearer fake'})
        address = ('8.8.8.8', 443)
        answers = [(socket.AF_INET, socket.SOCK_STREAM, 6, '', address)]
        with (patch('socket.getaddrinfo', return_value=answers) as resolve,
              patch('socket.socket') as tcp, patch('ssl.create_default_context') as tls):
            wrap = tls.return_value.wrap_socket
            wrap.return_value.makefile.return_value = io.BytesIO(
                b'HTTP/1.1 302 Found\r\nLocation: /same-origin\r\nContent-Length: 0\r\n\r\n')
            with self.assertRaises(HTTPError) as redirect, network_transport.open_third_response(request, timeout=10):
                self.fail('redirect must be rejected')
            self.assertEqual(redirect.exception.code, 302)
            redirect.exception.close()
            resolve.assert_called_once()
            tcp.return_value.connect.assert_called_once_with(address)
            self.assertEqual(wrap.call_args.kwargs['server_hostname'], 'relay.example')


class DesktopTests(Offline):
    def setUp(self):
        super().setUp()
        self.third = 'https://fixture.invalid/nai'
        self.enterContext(patch('relay_client.open_third_response', self.third_loopback))
        self.api = app.Api(self.root)
        self.addCleanup(self.api.close)
        self.draft = dict(app.DEFAULT, positive='watercolor sky', seed=0)

    def third_loopback(self, request, timeout):
        url = urlsplit(request.full_url)
        self.assertEqual((url.scheme, url.netloc), ('https', 'fixture.invalid'))
        if url.path.endswith('/user/subscription'):
            self.assertEqual(timeout, 10)
        elif request.get_method() == 'GET':
            self.assertTrue(0 < timeout <= 10)
        return self.open(Request(self.base + url.path, request.data, dict(request.headers)), timeout=timeout)

    def test_official_default_and_compatible_without_subscription(self):
        api = self.api
        self.assertEqual(api.relay('state', {})['mode'], 'official')
        api.save_token('offline-official')
        official = (self.root / 'account.bin').read_bytes()
        self.assertFalse((self.root / 'relay_config.bin').exists())

        def loopback(request, timeout):
            url = urlsplit(request.full_url)
            self.assertEqual(url.hostname, 'image.novelai.net')
            return self.open(Request(self.base + '/official' + url.path, request.data, dict(request.headers)), timeout=5)

        with patch('app.open_response', loopback):
            self.assertEqual(api.account()['anlas'], 100)
            self.assertEqual(api.generate(self.draft)['status'], 'generated')
            self.assertEqual(self.calls('/official/ai/generate-image')[0][3]['Authorization'], 'Bearer offline-official')
        self.assertEqual(normalize_url('  Example.org/nai/ai/generate-image/ ', third_party=True),
                         'https://example.org/nai')
        for url in ('http://example.org', 'https://user@localhost', 'ftp://example.org'):
            with self.assertRaises(ValueError):
                normalize_url(url)
        api.relay('third_party', dict(url=self.third + '/ai/generate-image', api_key='compatible-secret'))
        self.assertTrue(api.account()['balance_unknown'])  # HTTP 404
        self.server.files['/nai/user/subscription'] = b'not a standard response'
        quote = api.quote_cost(self.draft, True)
        self.assertTrue(quote['affordable'])
        self.assertEqual(quote['balance'], '未知')
        self.assertEqual(api.generate(self.draft, quote['per_image'])['status'], 'generated')
        self.assertEqual(self.calls('/nai/ai/generate-image')[0][3]['Authorization'], 'Bearer compatible-secret')
        self.server.files['/nai/ai/generate-image'] = b'<html>login</html>'
        with self.assertRaisesRegex(ValueError, '网页'):
            api._relay.route().request('generate-image', app.build_request(self.draft), quote['per_image'])
        encrypted = (self.root / 'relay_config.bin').read_bytes()
        self.assertNotIn(b'compatible-secret', encrypted)
        self.assertEqual(json.loads(app.crypt(encrypted, True))['mode'], 'third_party')
        self.assertEqual((self.root / 'account.bin').read_bytes(), official)
        api.relay('official', {})
        self.assertEqual(api._token(), 'offline-official')

    def test_change_and_reset_server_isolate_session_and_keep_credentials(self):
        rpc = self.api.relay
        self.assertFalse(rpc('state', {})['has_official_token'])
        self.api.save_token('offline-keep')
        official = (self.root / 'account.bin').read_bytes()
        self.assertTrue(rpc('state', {})['has_official_token'])
        rpc('third_party', dict(url=self.third, api_key='third-party-keep'))
        self.login()
        self.assertTrue(rpc('set_base_url', {'base_url': self.base + '/v1/'})['logged_in'])
        self.assertEqual(rpc('wallet', {})['anlas'], 1000)
        rpc('order', dict(sku='pack_std_10', channel='afdian'))
        self.assertEqual(len(rpc('orders', {})['items']), 1)
        self.api._store.put('shang_hosted_ai', True)
        with self.assertRaisesRegex(ValueError, 'HTTPS'):
            rpc('set_base_url', {'base_url': 'http://invalid.example'})
        self.assertTrue(rpc('state', {})['logged_in'])
        other = rpc('set_base_url', {'base_url': 'https://Other.example/custom/v1/'})
        self.assertEqual(other['base_url'], 'https://other.example/custom')
        self.assertFalse(other['logged_in'])
        self.assertEqual(other['username'], '')
        self.assertIsNone(self.api._account)
        self.assertIs(self.api._store.get('shang_hosted_ai', None), False)
        for action in ('wallet', 'orders', 'check_order', 'shang_relay'):
            with self.assertRaisesRegex(ValueError, '登录'):
                rpc(action, {})
        rpc('third_party', dict(url=self.third, api_key=''))
        reset = rpc('set_base_url', {'base_url': ''})
        self.assertEqual(reset['base_url'], 'https://nai.shangworlds.com')
        self.assertEqual(reset['mode'], 'third_party')
        self.assertEqual(self.api._relay.route().key, 'third-party-keep')
        self.assertEqual((self.root / 'account.bin').read_bytes(), official)

    def test_default_site_errors_do_not_disclose_host(self):
        default = 'https://nai.shangworlds.com'
        self.assertEqual(normalize_url(default.upper() + ':443/v1/'), default)
        req = Request(default + '/v1/products')
        for cause in (TimeoutError(), socket.gaierror(), ConnectionResetError(), ConnectionRefusedError()):
            error = str(network_transport._network_error(cause, req, False))
            self.assertNotIn(urlsplit(default).hostname, error)
            self.assertIn('Shang 云端', error)
        with self.assertRaisesRegex(RuntimeError, 'Shang 云端') as failure:
            network_transport.SameOriginRedirect().redirect_request(req, None, 302, '', {}, 'https://other.example')
        self.assertNotIn(urlsplit(default).hostname, str(failure.exception))

    def test_legacy_profile_migrates_in_memory_until_first_save(self):
        path = self.root / 'relay_config.bin'
        config = dict(mode='third_party', base_url='https://shang.example', pool_mode='economy',
                      username='', session=None, pending={}, third_party_url=self.third, third_party_key='legacy-token')
        original = app.crypt(json.dumps(config).encode())
        path.write_bytes(original)
        client = RelayClient(self.root, app.crypt)
        state = client.state()
        self.assertEqual(state['pool_mode'], 'auto')
        self.assertEqual(path.read_bytes(), original)
        profile, = state['third_party_profiles']
        self.assertEqual(set(profile), {'id', 'name', 'base_url', 'last_tested_at'})
        self.assertEqual(profile['id'], state['third_party_active_id'])
        self.assertNotIn('legacy-token', json.dumps(state))
        self.assertNotIn('third_party_key', state)
        self.assertEqual(client.route().key, 'legacy-token')
        client.action('official', {})
        encrypted = path.read_bytes()
        self.assertNotIn(b'legacy-token', encrypted)
        saved = json.loads(app.crypt(encrypted, True))
        stored, = saved['third_party_profiles']
        self.assertEqual(stored['token'], 'legacy-token')
        self.assertEqual((saved['third_party_key'], saved['third_party_url']), ('legacy-token', self.third))
        self.assertEqual(RelayClient(self.root, app.crypt).state()['third_party_profiles'], [profile])
        self.assertFalse(self.server.calls)

    def test_third_probe_classifies_failures_without_generation_or_retries(self):
        rpc = self.api.relay
        fields = dict(name='测试站', base_url=self.third, token='test-secret')
        path = '/nai/user/subscription'
        for code, status in ((401, 'invalid_key'), (403, 'forbidden'), (429, 'rate_limited'), (502, 'server_error')):
            with self.subTest(code=code):
                self.server.fail[path] = code, 'test-secret'
                result = rpc('third_test', fields)
                self.assertEqual((result['status'], result['http_status']), (status, code))
                self.assertNotIn('test-secret', json.dumps(result))
        self.server.fail.clear()
        for body in (b'<html>OK</html>', b'{bad json', b'{"data":"' + b'x' * (256 * 1024) + b'"}'):
            self.server.files[path] = body
            self.assertEqual(rpc('third_test', fields)['status'], 'incompatible')
        with patch('relay_client.open_third_response', side_effect=RuntimeError('offline')):
            self.assertEqual(rpc('third_test', fields)['status'], 'network_error')
        self.assertEqual([(m, p, body, h['Authorization']) for m, p, body, h in self.server.calls],
                         [('GET', path, b'', 'Bearer test-secret')] * 7)
        self.assertFalse((self.root / 'relay_config.bin').exists())

    def test_third_probe_fallback_only_on_404_and_explicit_save(self):
        rpc = self.api.relay
        fields = dict(name='自建', base_url='https://fixture.invalid/proxy/nai/user/data', token='test-secret')
        self.assertEqual(rpc('third_test', fields)['status'], 'unsupported')
        self.assertEqual([(m, p) for m, p, *_ in self.server.calls],
                         [('GET', '/proxy/nai/user/subscription'), ('GET', '/proxy/nai/user/data')])
        with self.assertRaises(ValueError):
            rpc('third_save', fields)
        state = rpc('third_save', dict(fields, allow_unverified=True))
        self.assertEqual(state['third_party_url'], 'https://fixture.invalid/proxy/nai')
        self.assertTrue(self.api.account()['balance_unknown'])
        self.server.files['/proxy/nai/user/data'] = {'active': True, 'tier': 3}
        self.assertEqual(rpc('third_test', fields)['status'], 'verified')
        self.server.fail['/proxy/nai/user/data'] = 401, 'INVALID'
        wrong = dict(fields, token='invalid')
        self.assertEqual(rpc('third_test', wrong)['status'], 'invalid_key')
        with self.assertRaises((RelayError, ValueError)):
            rpc('third_save', dict(wrong, allow_unverified=True))
        self.assertEqual(self.api._relay.route().key, fields['token'])
        self.assertTrue(all(m == 'GET' and '/user/' in p for m, p, *_ in self.server.calls))

    def test_third_probe_rejects_truncated_json_or_invalid_web_response(self):
        fields = dict(base_url=self.third, token='test-secret')
        for body, size, status in ((b'{}', '20', 'network_error'), (b'{}', '300000', 'incompatible'),
                                   (b'{"a":NaN}', '9', 'incompatible')):
            response = io.BytesIO(body)
            response.status = 200
            response.headers = {'Content-Length': size}
            with patch('relay_client.open_third_response', return_value=response):
                self.assertEqual(self.api.relay('third_test', fields)['status'], status)
        self.api.relay('third_party', dict(url=self.third, api_key='test-secret'))
        self.server.files['/nai/user/subscription'] = b' <html>login</html>'
        with self.assertRaisesRegex(RuntimeError, '网页'):
            self.api.account()

    def test_third_profiles_switch_locally_without_carrying_key_or_stale_balance(self):
        rpc = self.api.relay
        first = dict(name='甲', base_url=self.third, token='secret-A')
        second = dict(name='乙', base_url=self.third + '/alt', token='secret-B')
        self.server.files['/nai/user/subscription'] = {'active': True}
        self.server.files['/nai/alt/user/subscription'] = {'active': False}
        self.assertEqual(rpc('third_test', first)['status'], 'verified')
        a = rpc('third_save', first)['third_party_active_id']
        self.assertEqual(self.api._account['profile_id'], a)
        self.assertNotIn('account', rpc('state', {}))
        self.assertEqual(len(self.server.calls), 1)
        original = self.api._relay.route()
        with self.assertRaises(ValueError):
            rpc('third_save', dict(second, id=a, token=''))
        self.assertEqual(rpc('third_test', second)['status'], 'verified')
        b = rpc('third_save', second)['third_party_active_id']
        self.assertNotEqual(a, b)
        self.assertEqual((original.base_url, original.key), (self.third, 'secret-A'))
        self.assertEqual(self.api._relay.route().key, 'secret-B')
        self.assertEqual(self.api.account()['profile_name'], '乙')
        self.assertIsNotNone(self.api._account)
        count = len(self.server.calls)
        with patch('relay_client.open_third_response', side_effect=AssertionError('network during activation')):
            start = time.monotonic()
            state = rpc('third_activate', {'id': a})
            self.assertLess(time.monotonic() - start, 1)
        self.assertEqual(len(self.server.calls), count)
        self.assertIsNone(self.api._account)
        self.assertEqual(self.api._relay.route(), original)
        self.assertEqual(state['third_party_active_id'], a)
        profiles = rpc('third_profiles', {})['third_party_profiles']
        self.assertEqual({p['name'] for p in profiles}, {'甲', '乙'})
        self.assertTrue(all(p['last_tested_at'] and 'token' not in p for p in profiles))
        self.assertNotIn('secret-', json.dumps(state))
        encrypted = (self.root / 'relay_config.bin').read_bytes()
        self.assertNotIn(b'secret-', encrypted)
        stored = json.loads(app.crypt(encrypted, True))
        self.assertEqual((stored['third_party_key'], stored['third_party_url']), ('secret-A', self.third))
        with self.assertRaises(ValueError):
            rpc('third_delete', {'id': a})
        rpc('third_activate', {'id': b})
        self.api.account(original)
        self.assertIsNone(self.api._account)
        state = rpc('third_delete', {'id': a})
        self.assertEqual([p['id'] for p in state['third_party_profiles']], [b])
        rpc('official', {})
        self.assertEqual(rpc('third_delete', {'id': b})['mode'], 'official')
        self.assertFalse(rpc('state', {})['third_party_profiles'])

    def test_third_tier_never_grants_official_entitlements(self):
        subscription = dict(active=True, tier=3, usage=dict(isNegative=False),
                            trainingStepsLeft=dict(fixedTrainingStepsLeft=25, purchasedTrainingSteps=75))
        self.server.files['/nai/user/subscription'] = subscription
        self.api.relay('third_party', dict(url=self.third, api_key='third-secret'))
        for compatible in (False, True):
            if compatible:
                subscription['shang_relay'] = {'available': 120}
            account = self.api.account()
            self.assertIs(account['opus'], False)
            self.assertIs(account['official_free_entitlement'], False)
            if compatible:
                self.assertEqual((account['balance_unit'], account['billing_kind']), ('credits', 'shang_compatible'))
                self.assertEqual(account['anlas'], 120)
            for model in ('nai-diffusion-4-5-full', 'nai-diffusion-5-full'):
                quote = self.api.quote_cost(dict(self.draft, model=model))
                self.assertNotIn(quote['mode'], ('free', 'allowance'))
                self.assertGreater(quote['per_image'], 0)

    def test_automatic_activation_preserves_official_third_party_and_llm(self):
        rpc = self.api.relay
        self.api.save_token('offline-keep')
        official = (self.root / 'account.bin').read_bytes()
        profile = dict(id='', provider='compatible', name='自有 API', base_url='https://offline.invalid/v1',
                       key='own-llm', model='own-model', workspace='')
        providers = self.api.ai_save_profile(profile)
        self.assertEqual(set(providers['presets']), {
            'openai', 'gemini', 'claude', 'grok', 'openrouter', 'groq', 'mistral', 'together', 'fireworks',
            'deepseek', 'siliconflow', 'dashscope', 'volcengine', 'zhipu', 'moonshot', 'minimax', 'ollama',
            'lmstudio', 'azure', 'responses', 'compatible'})
        llm = self.api._ai.path.read_bytes()
        self.login()
        rpc('third_party', dict(url=self.third, api_key='third-party-keep'))
        order = rpc('order', dict(sku='pack_std_10', channel='afdian'))
        path = '/v1/payments/orders/ord_abc/check'
        self.server.fail[path] = (429, 'RATE_LIMITED')
        with self.assertRaisesRegex(RelayError, '429 RATE_LIMITED'):
            rpc('check_order', dict(id=order['order_id']))
        self.assertEqual(len(self.calls(path)), 1)
        del self.server.fail[path]
        self.server.files[path] = {'paid': True, 'credited_credits': 10500}
        self.assertIs(rpc('check_order', dict(id=order['order_id']))['paid'], True)
        activated = rpc('shang_relay', dict(base_url=self.base, pool_mode='economy'))
        self.assertEqual((activated['mode'], activated['pool_mode']), ('shang_relay', 'auto'))
        self.assertEqual(self.api.ai_state(), providers)
        self.assertEqual(self.api._ai.path.read_bytes(), llm)
        self.assertEqual((self.root / 'account.bin').read_bytes(), official)
        rpc('third_party', dict(url=self.third, api_key=''))
        self.assertEqual(self.api._relay.route().key, 'third-party-keep')
        rpc('official', {})
        self.assertEqual(self.api._token(), 'offline-keep')

    def test_registration_refresh_payments_and_personal_keys(self):
        rpc = self.api.relay
        fields = dict(base_url=self.base, email='signup-fixture', username='test', password='local-password')
        self.assertEqual(rpc('otp', fields)['cooldown_seconds'], 60)
        self.assertTrue(rpc('register', dict(fields, otp_code='123456'))['logged_in'])
        signup = self.calls('/v1/auth/email/register')[0][2]
        self.assertEqual((signup['otp_code'], signup['platform']), ('123456', 'windows'))
        self.assertTrue(signup['device_public_key'])
        state = rpc('state', {})
        self.assertNotIn('access_token', state)
        account = self.api.account()
        self.assertEqual((account['anlas'], account['daily_remaining'], account['daily_credit_limit']), (1000, 600, 900))
        self.api.account()
        refresh, = self.calls('/v1/auth/refresh')
        self.assertEqual(refresh[2]['refresh_token'], 'refresh-only')
        sku = rpc('products', {})['items'][0]['sku']
        order = rpc('order', dict(sku=sku, channel='manual'))
        self.assertEqual(order['manual_pay_qr_url'], '/pay.png')
        proof = dict(id=order['order_id'], proof_note='test', proof_ref='ref-01')
        self.assertEqual(rpc('proof', proof)['status'], 'PENDING_REVIEW')
        self.assertEqual(self.calls('/v1/payments/orders/ord_abc/proof')[0][2],
                         {'proof_note': 'test', 'proof_ref': 'ref-01'})
        pay = rpc('order', dict(sku=sku, channel='epay'))
        with patch('app.webbrowser.open', return_value=True) as launch:
            rpc('open_payment', dict(url=pay['pay_url']))
            launch.assert_called_once_with('https://pay.invalid/order')
            with self.assertRaises(ValueError):
                rpc('open_payment', dict(url='javascript:alert(1)'))
        self.assertEqual(len(rpc('orders', {})['items']), 2)
        rpc('redeem', {'code': 'test-code'})
        self.assertEqual(self.api.account()['anlas'], 1050)
        key = rpc('create_key', dict(name='ComfyUI', credit_limit=50))
        self.assertEqual(key['key'], 'downstream-fixture')
        self.assertEqual(rpc('keys', {})['items'][0]['credit_limit'], 50)
        self.assertEqual(rpc('revoke_key', {'id': key['id']})['status'], 'REVOKED')
        self.assertNotIn(key['key'].encode(), app.crypt((self.root / 'relay_config.bin').read_bytes(), True))
        rpc('logout', {})
        self.assertFalse(rpc('state', {})['logged_in'])

    def test_afdian_order_and_payment_links(self):
        self.login()
        rpc = self.api.relay
        product, = rpc('products', {})['items']
        request = dict(sku=product['sku'], channel='afdian')
        order = rpc('order', request)
        post, = self.calls('/v1/payments/orders')
        self.assertEqual(post[:3], ('POST', '/v1/payments/orders', request))
        self.assertEqual(order['channel'], 'afdian')
        self.assertEqual(order['pay_url'], 'https://ifdian.net/order/ord_abc')
        self.assertEqual(rpc('orders', {})['items'], [order])
        with patch('app.webbrowser.open', return_value=True) as launch:
            for url in (order['pay_url'], 'https://afdian.com/order/ord_abc'):
                rpc('open_payment', dict(url=url))
                launch.assert_called_once_with(url)
                launch.reset_mock()
            with self.assertRaises(ValueError):
                rpc('open_payment', dict(url='http://ifdian.net/order/ord_abc'))
            launch.assert_not_called()
        with self.assertRaises(ValueError):
            rpc('order', dict(request, channel='other'))

    def test_epay_order_types_and_legacy_body(self):
        self.login()
        for extra in ({'type': 'wxpay'}, {'type': 'alipay'}, {}):
            request = dict(sku='pack_std_10', channel='epay', **extra)
            self.api.relay('order', request)
            method, url, body, headers = self.server.calls[-1]
            self.assertEqual((method, url, body), ('POST', '/v1/payments/orders', request))
            self.assertEqual(headers['Authorization'], 'Bearer original')

    def test_epay_invalid_type_never_posts(self):
        self.login()
        for pay_type in ('card', 'WXPAY', '', None, ['wxpay']):
            with self.subTest(pay_type=pay_type), self.assertRaises(ValueError):
                self.api.relay('order', dict(sku='pack_std_10', channel='epay', type=pay_type))
        self.assertFalse(self.calls('/v1/payments/orders'))

    def test_cancel_order_authenticated_post_preserves_result(self):
        self.login()
        path = '/v1/payments/orders/ord_abc/cancel'
        for paid in (False, True):
            reply = dict(order_id='ord_abc', paid=paid, cancelled=not paid)
            self.server.files[path] = reply
            self.assertEqual(self.api.relay('cancel_order', dict(id='ord_abc')), reply)
            method, url, body, headers = self.server.calls[-1]
            self.assertEqual((method, url, body), ('POST', path, {}))
            self.assertEqual(headers['Authorization'], 'Bearer original')
        with self.assertRaises(ValueError):
            self.api.relay('cancel_order', dict(id='..'))
        self.api.relay('logout', {})
        with self.assertRaisesRegex(ValueError, '请先登录'):
            self.api.relay('cancel_order', dict(id='ord_abc'))
        self.assertEqual(len(self.calls(path)), 2)

    def test_check_order_uses_authenticated_post(self):
        self.login()
        rpc = self.api.relay
        order = rpc('order', dict(sku='pack_std_10', channel='afdian'))
        path = '/v1/payments/orders/ord_abc/check'
        for paid in (False, True):
            self.server.files[path] = dict(paid=paid)
            result = rpc('check_order', dict(id=order['order_id']))
            self.assertIs(result['paid'], paid)
            method, url, body, headers = self.server.calls[-1]
            self.assertEqual((method, url, body), ('POST', path, {}))
            self.assertEqual(headers['Authorization'], 'Bearer original')
        self.assertEqual(len(self.calls(path)), 2)
        self.assertEqual(len(self.calls('/v1/payments/orders')), 1)
        with self.assertRaises(ValueError):
            rpc('check_order', dict(id='..'))
        rpc('logout', {})
        with self.assertRaisesRegex(ValueError, '请先登录'):
            rpc('check_order', dict(id=order['order_id']))

    def test_gallery_uses_only_configured_relay(self):
        rpc = self.api.relay
        with patch('app.webbrowser.open', return_value=True) as launch:
            rpc('open_gallery', dict(url='https://other.invalid', base_url='https://other.invalid'))
            launch.assert_called_once_with(rpc('state', {})['base_url'] + '/gallery/')
            self.login()
            rpc('logout', {})
            rpc('open_gallery', {})
            launch.assert_called_with(self.base + '/gallery/')
            launch.reset_mock()
            with patch.object(self.api._relay, 'state', return_value=dict(base_url='http://other.invalid')):
                with self.assertRaises(ValueError):
                    rpc('open_gallery', {})
            launch.assert_not_called()

    def test_optional_membership_preserves_available_credits(self):
        self.login()
        self.assertIsNone(self.api.account()['membership'])
        member = dict(active=True, plan_name='星光会员')
        self.server.files['/v1/account/summary'] = dict(balance=120, reserved=20, available=90, membership=member)
        account = self.api.account()
        self.assertEqual(account['membership'], member)
        self.assertEqual((account['anlas'], account['tier']), (90, 0))

    def test_public_pricing_without_login_or_token(self):
        self.login()
        rpc = self.api.relay
        rpc('logout', {})
        self.server.files['/v1/pricing'] = {'unit': 'credits'}
        self.assertEqual(rpc('pricing', {}), {'unit': 'credits'})
        (method, _, body, headers), = self.calls('/v1/pricing')
        self.assertEqual((method, body), ('GET', b''))
        self.assertNotIn('Authorization', headers)
        with patch('app.webbrowser.open', return_value=True) as launch:
            rpc('open_pricing', {})
            launch.assert_called_once_with(self.base + '/pricing')

    def test_open_pricing_anchor_is_a_fragment_only(self):
        base = self.api.relay('state', {})['base_url']
        with patch('app.webbrowser.open', return_value=True) as launch:
            for anchor in ('quota-center', 'cloud-seats', 'A_0-' * 16):
                self.api.relay('open_pricing', {'anchor': anchor})
                launch.assert_called_once_with(base + '/pricing#' + anchor)
                launch.reset_mock()
            for anchor in ('', None, 4, 'a' * 65, 'x\n', '站', '#x', '/x', '?x', '%23', 'https://other.invalid'):
                with self.subTest(anchor=anchor), self.assertRaises(ValueError):
                    self.api.relay('open_pricing', {'anchor': anchor})
            launch.assert_not_called()

    def test_public_products_never_use_credentials(self):
        rpc = self.api.relay
        rpc('set_base_url', {'base_url': self.base})
        self.assertFalse(rpc('state', {})['logged_in'])
        products = rpc('products', {})
        self.assertEqual(products['items'][0]['sku'], 'pack_std_10')
        self.login()
        self.assertEqual(rpc('products', {}), products)
        self.assertEqual([(m, body, h.get('Authorization')) for m, _, body, h in self.calls('/v1/products')],
                         [('GET', b'', None), ('GET', b'', None)])

    def test_open_api_daily_limits_are_per_key_and_independent_of_generation_mode(self):
        rpc = self.api.relay
        self.login()
        rpc('official', {})
        budgets = [dict(name='工具 A', daily_credit_limit=25, credit_limit=300),
                   dict(name='工具 B', daily_credit_limit=0, credit_limit=0)]
        rpc('create_key', budgets[0])
        rpc('third_party', dict(url=self.third, api_key='third-only'))
        rpc('create_key', budgets[1])
        for invalid in (-1, 2.5, True):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                rpc('create_key', dict(budgets[0], daily_credit_limit=invalid))
        requests = self.calls('/v1/api-keys')
        self.assertEqual([(m, body, h['Authorization']) for m, _, body, h in requests],
                         [('POST', request, 'Bearer original') for request in budgets])
        self.assertEqual({key['id']: key['daily_credit_limit'] for key in rpc('keys', {})['items']},
                         {'key_1': 25, 'key_2': 0})
        self.assertEqual(self.api._relay.route().key, 'third-only')

    def test_errors(self):
        self.login()
        for status, code, expected in [(409, 'ECONOMY_POOL_EXHAUSTED', '优惠额度'),
                                       (409, 'EXPLICIT_PAID_REQUIRED', '重新确认报价'),
                                       (503, 'NO_PAID_CONNECTION', '线路暂不可用'),
                                       (402, 'INSUFFICIENT_CREDITS', '积分不足'),
                                       (429, 'RATE_LIMITED', '频繁'),
                                       (503, 'MAIL_NOT_CONFIGURED', '邮件'),
                                       (503, 'MAIL_FAILED', '邮件|验证码'),
                                       (503, 'RESEND_NOT_CONFIGURED', '邮件|验证码')]:
            with self.subTest(code=code), self.assertRaisesRegex(RelayError, expected):
                if 'MAIL' in code or 'RESEND' in code:
                    self.server.fail['/v1/auth/email/otp'] = status, code
                    self.api.relay('otp', {'email': 'otp-fixture'})
                else:
                    self.server.fail['/v1/jobs/quote'] = status, code
                    self.api.quote_cost(self.draft, True)

    def test_desktop_quote_generation_edit_director_and_upscale(self):
        self.login()
        api = self.api
        self.assertEqual(api.quote_cost(dict(self.draft, count=3), True)['total'], 45)
        self.assertEqual(api.generate(self.draft, 14)['status'], 'approval_required')
        self.assertFalse(self.calls('/v1/jobs'))
        self.server.polls = 1
        source, = api.generate(self.draft, 15)['ids']
        self.assertEqual(api.relay('shang_relay', {'pool_mode': 'paid'})['pool_mode'], 'auto')
        self.assertEqual(api.quote_cost(dict(self.draft, steps=29), True)['total'], 310)
        self.assertEqual(api.quote_cost(dict(self.draft, width=1536, height=1536), True)['total'], 310)
        edit = dict(self.draft, image_edit=dict(mode='img2img', strength=.6, source_image_id=source))
        self.assertEqual(api.quote_manga_cost(edit)['total'], 310)
        self.assertEqual(api.generate(edit, 310)['status'], 'generated')
        self.assertEqual(api.quote_director_tool(source, 'sketch', True)['total'], 310)
        self.assertEqual(api.run_director_tool(source, 'sketch', max_cost=310)['status'], 'generated')
        self.assertEqual(api.quote_upscale(source, refresh=True)['total'], 310)
        self.assertEqual(api.upscale_image(source, max_cost=310)['status'], 'generated')
        jobs = [call[2] for call in self.calls('/v1/jobs')]
        self.assertEqual([job['operation'] for job in jobs], ['generate', 'img2img', 'director', 'upscale'])
        self.assertEqual([job['max_approved_credits'] for job in jobs], [15, 310, 310, 310])
        self.assertEqual(jobs[0]['upstream_payload']['input'], self.draft['positive'])
        self.assertEqual({job['pool_mode'] for job in jobs}, {'auto'})
        self.assertEqual({call[2]['pool_mode'] for call in self.calls('/v1/jobs/quote')}, {'auto'})
        self.assertEqual(len(set(job['idempotency_key'] for job in jobs)), 4)
        self.assertEqual(jobs[1]['upstream_payload']['parameters']['image'], {'$asset': jobs[1]['asset_ids'][0]})
        self.assertEqual(jobs[-1]['upstream_payload']['image'], {'$asset': jobs[-1]['asset_ids'][0]})
        self.assertFalse(api.relay('state', {})['pending_job'])
        self.assertFalse(list(self.root.glob('relay_*.part')))

    def test_asset_dedup_claim_range_and_digest(self):
        self.login()
        route = self.api._token()
        raw = png(512)
        encoded = base64.b64encode(raw).decode()
        payload = app.build_request(self.draft)
        payload['parameters']['director_reference_images'] = [encoded, encoded]
        self.server.cuts = 1
        for _ in range(2):
            self.assertEqual(route.request('generate-image', payload, 155, archive=bytes), self.server.result)
        uploads = [row for row in self.server.calls if row[0] == 'PUT']
        self.assertEqual(len(uploads), 1)
        self.assertEqual(uploads[0][2], raw)
        job = self.calls('/v1/jobs')[0][2]
        self.assertEqual(job['upstream_payload']['parameters']['director_reference_images'],
                         [{'$asset': 'asset_'+sha(raw)}]*2)
        self.assertEqual(self.calls('/v1/jobs/job_abc/result')[1][3]['Range'], 'bytes=1024-')
        self.server.bad_hash = True
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            route.request('generate-image', payload, 155)
        self.assertTrue(self.api.relay('state', {})['pending_job'])
        self.server.bad_hash = False
        self.assertEqual(route.resume(archive=bytes), self.server.result)
        self.assertEqual(len(self.calls('/v1/jobs')), 3)
        self.assertFalse(self.api.relay('state', {})['pending_job'])

    def test_verified_download_requires_archive_and_rechecks_local_hash(self):
        self.login()
        route = self.api._token()
        self.assertEqual(route.request('generate-image', app.build_request(self.draft), 15), self.server.result)
        pending, = self.api.relay('state', {})['pending_jobs']
        self.assertEqual(pending['recovery'], 'result_downloaded')
        calls = len(self.server.calls)
        path, = self.root.glob('relay_*.part')
        path.write_bytes(b'x' * len(self.server.result))
        with self.assertRaisesRegex(ValueError, 'SHA-256') as failure:
            route.resume(pending['key'], archive=self.fail)
        self.assertEqual(failure.exception.recovery, 'claim_pending')
        self.assertEqual(len(self.server.calls), calls)
        self.assertEqual(route.resume(pending['job_id'], archive=bytes), self.server.result)
        self.assertFalse(self.api.relay('state', {})['pending_job'])
        self.assertEqual(len(self.calls('/v1/jobs')), 1)

    def test_cancel_during_upload_and_after_server_acceptance(self):
        self.login()
        route = self.api._token()
        payload = app.build_request(self.draft)
        payload['parameters']['director_reference_images'] = [base64.b64encode(png()).decode() for _ in range(2)]
        with self.assertRaises(RelayCancelled):
            route.request('generate-image', payload, 155, cancelled=lambda: bool(self.server.assets))
        self.assertEqual(len(self.server.assets), 1)
        self.assertFalse(self.calls('/v1/jobs'))
        self.assertFalse(self.api.relay('state', {})['pending_job'])
        with self.assertRaises(RelayCancelled) as failure:
            route.request('generate-image', payload, 155, cancelled=lambda: bool(self.calls('/v1/jobs')))
        self.assertEqual(failure.exception.recovery, 'claim_pending')
        self.assertFalse(self.calls('/v1/jobs/job_abc'))
        self.assertEqual(route.resume(failure.exception.relay_key, archive=bytes), self.server.result)
        self.assertEqual(len(self.calls('/v1/jobs')), 1)

    def test_pre_post_auth_failure_or_final_cancellation_leaves_no_replay(self):
        self.login()
        route = self.api._token()
        payload = app.build_request(self.draft)
        with patch.object(self.api._relay, '_access', side_effect=['original', RelayError(401, 'TOKEN_EXPIRED')]):
            with self.assertRaises(RelayError):
                route.request('generate-image', payload, 15)
        self.assertFalse(self.api.relay('state', {})['pending_job'])
        with self.assertRaises(RelayCancelled) as stopped:
            route.request('generate-image', payload, 15,
                          cancelled=lambda: self.api.relay('state', {})['pending_job'])
        self.assertFalse(hasattr(stopped.exception, 'recovery'))
        self.assertFalse(self.api.relay('state', {})['pending_job'])
        self.assertFalse(self.calls('/v1/jobs'))

    def test_archive_cache_cleanup_error_does_not_repeat_paid_job(self):
        self.login()
        route = self.api._token()
        self.assertEqual(route.request('generate-image', app.build_request(self.draft), 15), self.server.result)
        with patch.object(Path, 'unlink', side_effect=PermissionError('cache locked')), self.assertLogs(level='WARNING'):
            self.assertEqual(route.resume(archive=bytes), self.server.result)
        self.assertFalse(self.api.relay('state', {})['pending_job'])
        self.assertEqual(len(self.calls('/v1/jobs')), 1)
        self.assertEqual(len(self.calls('/v1/jobs/job_abc/result')), 1)

    def test_nonterminal_claim_yields_to_later_jobs(self):
        self.login()
        route = self.api._token()
        for key, job_id in [('a', 'job_slow'), ('b', 'job_abc')]:
            self.api._relay._record(key, dict(owner=route.owner, job_id=job_id))
        self.server.files['/v1/jobs/job_slow'] = dict(status='RUNNING')
        with self.assertRaisesRegex(RuntimeError, '队尾') as failure:
            route.resume(archive=bytes)
        self.assertEqual(failure.exception.relay_key, 'a')
        self.assertEqual([p['key'] for p in self.api.relay('state', {})['pending_jobs']], ['b', 'a'])
        self.assertEqual(route.resume(archive=bytes), self.server.result)
        self.assertEqual([p['key'] for p in self.api.relay('state', {})['pending_jobs']], ['a'])
        self.assertFalse(self.calls('/v1/jobs'))

    def test_resume_after_restart_no_resubmission(self):
        self.login()
        self.server.cuts = 3
        failure = self.api.generate(self.draft, 15)
        self.assertEqual((failure['status'], failure['recovery']), ('failed', 'claim_pending'))
        self.assertIn('续领', failure['message'])
        self.assertEqual(failure['relay_key'], self.calls('/v1/jobs')[0][2]['idempotency_key'])
        self.api.close()
        reopened = app.Api(self.root)
        self.addCleanup(reopened.close)
        self.assertTrue(reopened.relay('state', {})['pending_job'])
        self.assertEqual(len(reopened.relay('resume', {})['ids']), 1)
        self.assertFalse(reopened.relay('state', {})['pending_job'])
        self.assertEqual(self.calls('/v1/jobs/job_abc/result')[-1][3]['Range'], 'bytes=3072-')
        self.assertEqual(len(self.calls('/v1/jobs')), 1)

    def test_uncertain_job_reply_reuses_key_and_requires_same_owner(self):
        self.login()
        self.server.fail['/v1/jobs'] = 502, 'BAD_GATEWAY'
        failure = self.api.generate(self.draft, 15)
        self.assertEqual((failure['status'], failure['recovery']), ('failed', 'claim_pending'))
        self.assertIn('BAD_GATEWAY', failure['message'])
        first = self.calls('/v1/jobs')[0][2]
        self.assertEqual(failure['relay_key'], first['idempotency_key'])
        self.assertNotIn(self.draft['positive'].encode(), (self.root/'relay_config.bin').read_bytes())
        self.server.fail['/v1/jobs'] = 429, 'RATE_LIMITED'
        retry = self.api.relay('resume', {})
        self.assertEqual((retry['recovery'], retry['relay_key']), ('claim_pending', failure['relay_key']))
        self.api.relay('logout', {})
        with self.assertRaisesRegex(ValueError, 'Shang 云端'):
            self.api.relay('resume', {})
        del self.server.fail['/v1/jobs']
        self.login()
        self.api.relay('resume', {})
        self.assertEqual([call[2] for call in self.calls('/v1/jobs')], [first, first, first])
        self.assertFalse(self.api.relay('state', {})['pending_job'])

    def test_manga_reference_preview_uses_channel_price_without_upload(self):
        self.login()
        ref = dict(id='a'*64, type='style', name='', enabled=True, strength=.8, fidelity=1,
                   prefer_same_outfit=False)
        quote = self.api.quote_manga_cost(dict(self.draft, precise_references=[ref]))
        self.assertEqual(quote['per_image'], 85)
        payload = self.calls('/v1/jobs/quote')[-1][2]
        self.assertEqual(payload['parameters']['ref_count'], 1)
        self.assertNotIn(ref['id'], json.dumps(payload))
        self.assertFalse(self.calls('/v1/assets/resolve'))
        self.assertFalse(self.calls('/v1/jobs'))

    def test_continuous_uses_authoritative_reference_quote(self):
        self.login()
        run = dict(status='planned', config={'precise_ref_mode': 'previous'}, completed=[],
                   draft=self.draft, steps=['one', 'two', 'three'])
        self.api._continuous.runs['mock'] = run
        quote = self.api.continuous_quote('mock')
        self.assertEqual((quote['base_per_image'], quote['max_cost'], quote['total']), (15, 85, 185))
        self.assertEqual(run['approval']['max_cost'], 85)
        self.server.balance = 100
        self.assertFalse(self.api.continuous_quote('mock')['affordable'])
        self.assertIsNone(run['approval'])

    def test_director_budget_preserved_across_channel_change(self):
        self.assertEqual(app.APP_VERSION, '2.0.178')
        self.assertEqual(app.VERSION, app.APP_VERSION)
        self.assertEqual(self.api.bootstrap()['director_budget_mode'], 'saver')
        self.api.save_director_budget_mode('original')
        self.login()
        self.assertEqual(self.api.bootstrap()['director_budget_mode'], 'original')
        self.api.close()
        reopened = app.Api(self.root)
        self.addCleanup(reopened.close)
        self.assertEqual(reopened.bootstrap()['director_budget_mode'], 'original')
        self.assertEqual(reopened.relay('state', {})['mode'], 'shang_relay')

    def test_incremental_artists_isolate_local_ids_and_tombstones(self):
        self.login()
        api = self.api
        saved = api.artist_style_save(dict(name='自有', text='artist:local', category='my_favorites'))
        before = api.artist_styles()
        remote = dict(id=saved['id'], seq=1, name='推荐', tags='artist:remote', negative_tags='flat', deleted=0)
        self.server.delta = dict(sequence=1, items=[remote])
        self.assertEqual(api.relay('sync', {})['count'], 1)
        self.assertIn({'id': 'cloud', 'label': '云端推荐'}, api.artist_categories())
        self.assertEqual(api.artist_styles()[-1]['prompt_data']['negative'], 'flat')
        self.server.delta = dict(sequence=2, items=[dict(remote, seq=2, tags='artist:updated')])
        api.relay('sync', {})
        self.assertEqual(api.artist_styles()[-1]['text'], 'artist:updated')
        self.assertEqual(api._artist_styles().list(), before)
        self.server.delta = dict(sequence=3, items=[dict(id=saved['id'], seq=3, deleted=1)])
        self.assertEqual(api.relay('sync', {})['deleted'], 1)
        self.assertEqual(api.artist_styles(), before)
        self.server.delta = dict(sequence=2, items=[])
        with self.assertRaisesRegex(ValueError, '序号'):
            api.relay('sync', {})
        self.assertEqual([path.split('=')[-1] for _, path, *_ in self.server.calls
                          if path.startswith('/v1/artists/')], ['0', '1', '2', '3'])


class HostedAITests(Offline):
    def setUp(self):
        super().setUp()
        self.api = app.Api(self.root)
        self.addCleanup(self.api.close)
        self.summary = dict(balance=120, reserved=20, ai_paid_credits=30, ai_hosted_enabled=True)
        self.config = dict(enabled=True, model='deepseek-chat', model_label='DeepSeek', period='off_peak',
                           period_label='闲时', min_credits=2, max_input_tokens=8192, max_output_tokens=1024,
                           daily_limit_credits=200, daily_used_credits=0, ai_paid_credits=30,
                           typical_range_credits=[2, 5])
        self.quote = dict(model='deepseek-chat', period='off_peak', period_label='闲时', max_credits=8,
                          typical_credits=3, ai_paid_credits=30, eligible=True, reason=None)
        self.billing = dict(charged_credits=3, held_credits=8, released_credits=5, estimated_yuan=0.003,
                            paid_balance_after=27, period='off_peak', period_label='闲时')
        self.reply = dict(request_id='server-id', model='deepseek-chat', usage=dict(total_tokens=130),
                          content=json.dumps({'positive': 'sunset', 'negative': 'rain'}), billing=self.billing)
        self.server.files.update({'/v1/account/summary': self.summary, '/v1/ai/config': self.config,
                                  '/v1/ai/quote': self.quote, '/v1/ai/chat': self.reply})

    def ask(self, rid='client-id', *, pid='chatgpt', positive='', model='', thinking=False, **options):
        from continuous_generation import frame_context
        draft = dict(app.DEFAULT, positive=positive)
        context = dict(frame_context(draft, True), story=None)
        return self.api.ai_ask(pid, '改成日落', model, context, dict(thinking=thinking), [], rid, budget_draft=draft,
                               workspace_id='draft', shang_hosted_ai=True, **options)

    def offer_models(self):
        self.config.update(model='deepseek-flash', model_label='DeepSeek Flash', thinking_allowed=True, models=[
            dict(model='deepseek-flash', model_label='DeepSeek Flash', typical_range_credits=[2, 5],
                 thinking_typical_range_credits=[3, 7], price_label='输入 ¥1 · 输出 ¥2 / 百万 Token'),
            dict(id='deepseek-v4-pro', label='DeepSeek V4 Pro', typical_range_credits=[4, 8],
                 thinking_typical_range_credits=[7, 12], max_output_tokens=2048,
                 input_yuan_per_million=3, output_yuan_per_million=6)])
        self.quote.update(model='deepseek-flash', thinking=False)
        self.reply['model'] = 'deepseek-flash'

    def test_selected_model_and_thinking_persist_and_share_exact_quote(self):
        self.login()
        self.offer_models()
        api = self.api
        initial = api.bootstrap()
        self.assertEqual(initial['shang_hosted_ai_model'], '')
        self.assertIs(initial['shang_hosted_ai_thinking'], False)
        api.set_shang_hosted_ai(True)
        flash = self.ask('flash')
        self.assertEqual((flash['model_label'], flash['thinking']), ('DeepSeek Flash', False))
        api.set_shang_hosted_ai_options('deepseek-v4-pro', True)
        api.close()
        self.api = api = app.Api(self.root)
        self.addCleanup(api.close)
        saved = api.bootstrap()
        self.assertEqual(saved['shang_hosted_ai_model'], 'deepseek-v4-pro')
        self.assertIs(saved['shang_hosted_ai_thinking'], True)
        self.quote.update(model='deepseek-v4-pro', thinking=True, max_credits=11)
        api.relay_ai_quote('write', 'preview', {}, 'prompt', 700)
        preview = self.calls('/v1/ai/quote')[-1][2]
        self.assertEqual((preview['model'], preview['thinking']), ('deepseek-v4-pro', True))
        self.quote.update(max_credits=14)
        self.reply.update(model='deepseek-v4-pro', usage=dict(total_tokens=350, reasoning_tokens=90))
        self.billing.update(held_credits=14, charged_credits=9, released_credits=5,
                            paid_balance_after=18, estimated_yuan=0.009)
        pro = self.ask('pro', model='deepseek-v4-pro', thinking=True)
        self.assertEqual((pro['model'], pro['model_label'], pro['thinking']),
                         ('deepseek-v4-pro', 'DeepSeek V4 Pro', True))
        self.assertEqual(pro['billing'], self.billing)
        self.assertEqual(api.ai_request_status('chatgpt', 'pro', 'draft')['model'], 'DeepSeek V4 Pro')
        self.assertEqual(api.account()['ai_paid_credits'], 18)
        calls = self.calls('/v1/ai/chat')
        self.assertEqual(len(calls), 2)
        for index, model, thinking, limit, cap in [(0, 'deepseek-flash', False, 1024, 8),
                                                    (-1, 'deepseek-v4-pro', True, 2048, 14)]:
            quoted = self.calls('/v1/ai/quote')[index][2]
            self.assertEqual((quoted['model'], quoted['max_output_tokens']), (model, limit))
            self.assertIs(quoted['thinking'], thinking)
            self.assertEqual(calls[index][2], dict(quoted, language='zh-CN', max_approved_credits=cap))

    def test_hosted_language_follows_the_interface(self):
        self.login()
        self.api.set_shang_hosted_ai(True)
        for language in ('en', 'ja', 'zh-CN'):
            self.api.save_ui_language(language)
            self.ask(language)
            self.assertEqual(self.calls('/v1/ai/chat')[-1][2]['language'], language)

    def test_thinking_disabled_model_removed_and_legacy_config(self):
        self.login()
        self.offer_models()
        api = self.api
        api.set_shang_hosted_ai(True)
        with self.assertRaisesRegex(ValueError, '布尔'):
            api.set_shang_hosted_ai_options('deepseek-flash', 'false')
        with self.assertRaisesRegex(ValueError, '模型不可用'):
            api.set_shang_hosted_ai_options('unknown', True)
        api.set_shang_hosted_ai_options('deepseek-v4-pro', True)
        self.config['thinking_allowed'] = False
        self.reply['model'] = self.quote['model'] = 'deepseek-v4-pro'
        self.assertIs(self.ask('off')['thinking'], False)
        for path in ('/v1/ai/quote', '/v1/ai/chat'):
            self.assertIs(self.calls(path)[-1][2]['thinking'], False)
        self.config['thinking_allowed'] = True
        self.config['models'][1]['thinking_allowed'] = False
        api.set_shang_hosted_ai_options('deepseek-v4-pro', True)
        self.assertIs(api.bootstrap()['shang_hosted_ai_thinking'], False)
        self.config['models'].pop()
        self.reply['model'] = self.quote['model'] = 'deepseek-flash'
        self.assertEqual(self.ask('removed')['model_label'], 'DeepSeek Flash')
        self.assertEqual(self.calls('/v1/ai/chat')[-1][2]['model'], 'deepseek-flash')
        del self.config['models'], self.config['thinking_allowed']
        legacy = self.ask('legacy')
        self.assertEqual((legacy['model_label'], legacy['thinking']), ('DeepSeek Flash', False))
        for path in ('/v1/ai/quote', '/v1/ai/chat'):
            self.assertFalse({'model', 'thinking'} & self.calls(path)[-1][2].keys())

    def test_mismatched_quote_or_invalid_cap_never_sends_chat(self):
        self.login()
        self.offer_models()
        self.api.set_shang_hosted_ai(True)
        for model, thinking, cap in [('deepseek-v4-pro', False, 8), ('deepseek-flash', True, 8),
                                     ('deepseek-flash', False, 0), ('deepseek-flash', False, 7.5)]:
            self.quote.update(model=model, thinking=thinking, max_credits=cap)
            with self.assertRaisesRegex(ValueError, '报价'):
                self.ask()
        self.assertFalse(self.calls('/v1/ai/chat'))

    def test_changed_server_default_or_thinking_needs_fresh_selection(self):
        self.login()
        self.offer_models()
        self.api.set_shang_hosted_ai(True)
        self.api.set_shang_hosted_ai_options('', True)
        self.assertEqual(self.api.bootstrap()['shang_hosted_ai_model'], '')
        self.config['model'] = 'deepseek-v4-pro'
        with self.assertRaisesRegex(ValueError, '模式已变化'):
            self.ask(model='deepseek-flash', thinking=True)
        self.config['thinking_allowed'] = False
        with self.assertRaisesRegex(ValueError, '模式已变化'):
            self.ask(model='deepseek-v4-pro', thinking=True)
        self.assertFalse(self.calls('/v1/ai/quote'))
        self.assertFalse(self.calls('/v1/ai/chat'))

    def test_opt_in_only_and_profile_bytes_unchanged(self):
        api = self.api
        self.assertFalse(api.bootstrap()['shang_hosted_ai'])
        with self.assertRaisesRegex(ValueError, '登录'):
            api.set_shang_hosted_ai(True)
        with self.assertRaisesRegex(ValueError, '布尔'):
            api.set_shang_hosted_ai('false')
        self.login()
        profile = dict(id='', provider='compatible', name='自有 API', base_url='https://offline.invalid/v1',
                       key='offline-profile-only', model='my-model', workspace='')
        state = api.ai_save_profile(profile)
        pid, before = state['active'], api._ai.path.read_bytes()
        from continuous_generation import frame_context
        context = dict(frame_context(app.DEFAULT, True), story=None)
        with patch.object(api._ai, 'ask', return_value={'prompts': 'own'}) as own:
            self.assertEqual(api.ai_ask(pid, 'hello', 'my-model', context, {}, [], 'own', budget_draft=app.DEFAULT),
                             {'prompts': 'own'})
            self.assertEqual(own.call_args.args[:3], (pid, 'hello', 'my-model'))
        with self.assertRaisesRegex(ValueError, '开启'):
            self.ask(pid=pid)
        self.assertFalse(any(path.startswith('/v1/ai/') for _, path, *_ in self.server.calls))
        self.offer_models()
        api.set_shang_hosted_ai(True)
        api.set_shang_hosted_ai_options('deepseek-v4-pro', True)
        api.set_shang_hosted_ai_options('deepseek-flash', False)
        self.assertTrue(api.bootstrap()['shang_hosted_ai'])
        api.relay('official', {})
        api._account = dict(mode='official', anlas=90)
        self.ask(pid=pid)
        self.assertEqual(api._account, dict(mode='official', anlas=90))
        self.assertEqual(api.relay('state', {})['mode'], 'official')
        self.assertNotIn('offline-profile-only', json.dumps(self.calls('/v1/ai/chat')[0][2]))
        self.assertFalse(api.set_shang_hosted_ai(False))
        self.assertEqual(api.ai_state(), state)
        self.assertEqual(api._ai.path.read_bytes(), before)
        with self.assertRaisesRegex(ValueError, '开启'):
            self.ask(pid=pid)
        self.assertEqual(len(self.calls('/v1/ai/chat')), 1)

    def test_config_quote_refresh_idempotency_and_settlement(self):
        self.login()
        api = self.api
        self.assertEqual(api.relay_ai_config(), self.config)
        self.assertEqual([headers['Authorization'] for *_, headers in self.calls('/v1/ai/config')],
                         ['Bearer original', 'Bearer renewed'])
        self.assertEqual(len(self.calls('/v1/auth/refresh')), 1)
        self.assertTrue(api.set_shang_hosted_ai(True))
        self.assertEqual(api.relay_ai_quote('write', 'test', {}, 'prompt', 500), self.quote)
        self.assertEqual(self.calls('/v1/ai/quote')[0][:3], ('POST', '/v1/ai/quote',
                         dict(action='write', text='test', draft={}, mode='prompt', max_output_tokens=500)))
        account = api.account()
        self.assertTrue(account['ai_hosted_enabled'])
        self.assertEqual((account['ai_paid_credits'], account['anlas']), (30, 100))
        with patch.object(api._ai, 'ask', side_effect=AssertionError('should not require a profile')):
            result = self.ask()
        self.assertEqual(result['prompts']['positive'], 'sunset')
        self.assertEqual(result['billing'], self.billing)
        self.assertEqual((result['request_id'], result['relay_request_id']), ('client-id', 'server-id'))
        self.assertEqual(api.ai_applied('chatgpt', 'client-id', True, '已填入', 'draft')['status'], 'applied')
        account = api.account()
        self.assertEqual((account['ai_paid_credits'], account['anlas']), (27, 97))
        self.ask('edit', positive='sky, private', chat_mode='strict',
                 send_filter=dict(app.DEFAULT_SEND_FILTER, enabled=True, scene_positive='private'))
        calls = self.calls('/v1/ai/chat')
        self.assertEqual(len(calls), 2)
        for (method, _, body, headers), (_, _, quoted, _) in zip(calls, self.calls('/v1/ai/quote')[1:], strict=True):
            self.assertEqual(method, 'POST')
            self.assertEqual(headers['Authorization'], 'Bearer renewed')
            self.assertTrue(headers['Idempotency-Key'])
            self.assertEqual(body, dict(quoted, language='zh-CN', max_approved_credits=8))
            self.assertEqual(set(quoted), {'action', 'text', 'draft', 'mode', 'max_output_tokens'})
            self.assertEqual(quoted['max_output_tokens'], 1024)
        self.assertNotEqual(calls[0][3]['Idempotency-Key'], calls[1][3]['Idempotency-Key'])
        self.assertEqual([call[2]['action'] for call in calls], ['write', 'optimize'])
        self.assertEqual(calls[1][2]['mode'], 'strict')
        self.assertNotIn('private', json.dumps(calls[1][2]))

    def test_free_release_keeps_hosted_deepseek_wire_mode_and_local_patch(self):
        self.login()
        self.api.set_shang_hosted_ai(True)
        self.api.save_ui_language('ja')
        self.reply.update(content='<prompt_json>{"base_positive":null,"base_negative":"rain"}</prompt_json>')
        result = self.ask('free', positive='night', chat_mode='pure_chat')
        for endpoint in ('/v1/ai/quote', '/v1/ai/chat'):
            self.assertEqual(self.calls(endpoint)[0][2]['mode'], 'prompt')
        self.assertEqual(self.calls('/v1/ai/chat')[0][2]['language'], 'ja')
        self.assertEqual(result['mode'], 'pure_chat')
        self.assertEqual((result['prompts']['positive'], result['prompts']['negative']), ('night', 'rain'))
        self.assertEqual(result['billing'], self.billing)

    def test_service_off_gifts_and_insufficient_credits(self):
        self.login()
        self.summary['ai_hosted_enabled'] = False
        with self.assertRaisesRegex(ValueError, '暂未开放'):
            self.api.set_shang_hosted_ai(True)
        self.assertFalse(self.calls('/v1/ai/config'))
        self.summary['ai_hosted_enabled'] = True
        self.api.set_shang_hosted_ai(True)
        self.config['enabled'] = False
        with self.assertRaisesRegex(ValueError, '暂未开放'):
            self.ask()
        self.config['enabled'] = True
        for paid in (0, 1):
            self.summary['ai_paid_credits'] = self.config['ai_paid_credits'] = paid
            with self.assertRaisesRegex(ValueError, '赠点不可用.*充值.*自有 API'):
                self.ask()
        self.assertFalse(self.calls('/v1/ai/quote'))
        self.summary['ai_paid_credits'] = self.config['ai_paid_credits'] = 6
        self.quote.update(eligible=False, reason='INSUFFICIENT_PAID_CREDITS', ai_paid_credits=6)
        with self.assertRaisesRegex(ValueError, '充值余额不足.*自有 API'):
            self.ask()
        self.assertFalse(self.calls('/v1/ai/chat'))
        self.api.relay('logout', {})
        self.assertFalse(self.api.bootstrap()['shang_hosted_ai'])

    def test_chat_never_replayed_on_rejection_or_lost_reply(self):
        self.login()
        self.api.set_shang_hosted_ai(True)
        path = '/v1/ai/chat'
        for index, (status, code) in enumerate([(401, 'TOKEN_EXPIRED'), (402, 'INSUFFICIENT_CREDITS'),
                                                (503, 'UPSTREAM_UNAVAILABLE')], 1):
            self.server.fail[path] = status, code
            with self.assertRaisesRegex(RelayError, '充值.*自有 API' if status == 402 else code):
                self.ask(str(status))
            self.assertEqual(len(self.calls(path)), index)
        del self.server.fail[path]
        self.server.files[path] = b'{"request_id":'
        with self.assertRaisesRegex(RuntimeError, '完整结果'):
            self.ask('truncated')
        self.assertEqual(len(self.calls(path)), 4)
        self.assertEqual(len(self.calls('/v1/auth/refresh')), 1)

    def test_settled_invalid_output_still_returns_receipt(self):
        self.login()
        self.api.set_shang_hosted_ai(True)
        self.reply['content'] = '{"positive":'
        result = self.ask()
        self.assertEqual(result['billing'], self.billing)
        self.assertNotIn('prompts', result)
        self.assertIn('未填入', result['error'])
        self.assertEqual(len(self.calls('/v1/ai/chat')), 1)


class OTATests(Offline):
    def setUp(self):
        super().setUp()
        self.assertEqual(ota_updater.PUBLIC_KEY_B64, 'fG6bE3fzxfJVINjG3xyWEPSF7FepF2CatYKfQfdTcFs=')
        self.private = Ed25519PrivateKey.generate()
        public = base64.b64encode(self.private.public_key().public_bytes_raw()).decode()
        self.enterContext(patch.object(ota_updater, 'PUBLIC_KEY_B64', public))
        self.ota = self.reopen()

    def reopen(self):
        return ota_updater.OTAUpdater(self.root, app.VERSION, self.base)

    def publish(self, sequence=1, data=b'// offline OTA fixture', name='app.js', minimum='2.0.154'):
        digest = sha(data)
        stem, suffix = name.rsplit('.', 1)
        filename = f'{stem}.{digest[:8]}.{suffix}'
        manifest = dict(algorithm='ed25519', channel='stable', sources=[], bundle_version=app.VERSION,
                        min_shell_version=minimum, sequence=sequence,
                        files={name: dict(path=filename, sha256=digest, size=len(data))})
        raw = json.dumps(manifest).encode()
        self.server.files['/v1/ota/manifest'] = raw
        self.server.files['/v1/ota/manifest.sig'] = base64.b64encode(self.private.sign(raw))
        self.server.files['/ota/'+filename] = data
        return '/ota/'+filename

    def test_channel_paths_and_signed_sources(self):
        asset = self.publish()
        self.assertTrue(self.ota.check_update()['available'])
        self.assertTrue(self.ota.apply_update()['applied'])
        self.assertTrue(asset.startswith('/ota/'))
        self.assertEqual([row[1] for row in self.server.calls],
                         ['/v1/ota/manifest', '/v1/ota/manifest.sig'] * 2 + [asset])
        manifest = json.loads(self.server.files['/v1/ota/manifest'])
        manifest.update(sequence=2, sources=[self.base.rstrip('/') + '/ota-private/'])
        raw = json.dumps(manifest).encode()
        self.server.files['/v1/ota/manifest'] = raw
        self.server.files['/v1/ota/manifest.sig'] = base64.b64encode(self.private.sign(raw))
        with self.assertRaisesRegex(ValueError, '通道'):
            self.ota.check_update()

    def test_public_92_file_whitelist_for_legacy_shells(self):
        ui = app.live_ui_dir()
        self.publish()
        manifest = json.loads(self.server.files['/v1/ota/manifest'])
        files = {}
        for file in ui.iterdir():
            if file.suffix in ('.html', '.js', '.css', '.json'):
                data = file.read_bytes()
                digest = sha(data)
                files[file.name] = dict(path=ota_updater._hashed_name(file.name, digest),
                                        sha256=digest, size=len(data))
        self.assertEqual(len(files), 92)
        manifest.update(files=files, min_shell_version='2.0.160')
        raw = json.dumps(manifest).encode()
        self.server.files['/v1/ota/manifest'] = raw
        self.server.files['/v1/ota/manifest.sig'] = base64.b64encode(self.private.sign(raw))
        for version in ('2.0.160', '2.0.162', app.VERSION):
            ota = ota_updater.OTAUpdater(self.root, version, self.base)
            self.assertTrue(ota.check_update()['available'])
        self.assertTrue(self.ota.apply_update()['applied'])

    def test_missing_and_signature_before_parse(self):
        self.assertEqual(self.ota.check_update()['message'], '当前已是最新内置版')
        self.publish()
        self.server.files['/v1/ota/manifest'] = b'not even JSON'
        with self.assertRaisesRegex(ValueError, 'Ed25519'):
            self.ota.apply_update()
        self.assertFalse(self.ota.active)
        self.assertFalse(any(row[1].startswith('/ota/') for row in self.server.calls))

    def test_version_paths_and_download_digest(self):
        self.publish(minimum='2.1.0')
        with self.assertRaisesRegex(ValueError, '升级'):
            self.ota.check_update()
        for name in ('../app.js', '/absolute.js', 'Z:/app.js', 'a\\b.js', 'a.js:ads.js', 'NUL.js', 'a/../bad.js'):
            self.publish(name=name)
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.ota.apply_update()
        url = self.publish(data=b'abc')
        self.server.files[url] = b'abd'
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            self.ota.apply_update()
        self.assertFalse(self.ota.active)

    def test_public_overlay_rejects_foreign_layout_and_missing_locales(self):
        layout = (app.live_ui_dir() / 'ui-manifest.json').read_bytes()
        foreign = json.loads(layout)
        foreign['scripts'].remove(['LOCALE_SHANG_JS', 'i18n.js'])
        for name, body in [('unlisted.js', b'// fixture'), ('ui-manifest.json', json.dumps(foreign).encode()),
                           ('index.html', b'/* APP_CSS */ // APP_JS')]:
            self.publish(name=name, data=body)
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, '公开版'):
                self.ota.apply_update()
            self.assertFalse(self.ota.active)
        self.publish(name='ui-manifest.json', data=layout)
        self.assertTrue(self.ota.apply_update()['applied'])

    def test_slots_replay_rollback_and_local_tamper(self):
        self.publish()
        self.assertTrue(self.ota.check_update()['available'])
        self.assertEqual(self.ota.apply_update()['active'], 'A')
        self.assertFalse(self.ota.check_update()['available'])
        with self.assertRaisesRegex(ValueError, '递增'):
            self.ota.apply_update()
        self.publish(2, b'// second package')
        self.assertEqual(self.ota.apply_update()['active'], 'B')
        reopened = self.reopen()
        active = reopened.resolve_ui_file('app.js')
        self.assertEqual(active.read_bytes(), b'// second package')
        self.assertIsNone(reopened.resolve_ui_file('../app.py'))
        active.write_bytes(b'// tampered')
        self.assertIsNone(reopened.resolve_ui_file('app.js'))
        self.assertFalse(self.reopen().active)
        self.publish(1)
        with self.assertRaises(ValueError):
            reopened.apply_update()
        self.publish(3)
        reopened.apply_update()
        reopened.rollback_to_builtin()
        self.assertFalse(self.reopen().active)
        self.assertEqual(json.loads((self.root/'ota/state.json').read_text())['sequence'], 3)

    def test_cached_loopback_signed_overlay_and_manual_rollback(self):
        api = app.Api(self.root)
        self.addCleanup(api.close)
        api._ota = self.ota
        server, base = app._start_ui_server(b'builtin', api=api)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with urlopen(base, timeout=4) as reply:
            self.assertEqual(reply.read(), b'builtin')
        self.publish()
        api.relay('apply_update', {})
        with urlopen(Request(base, headers={'Accept-Encoding': 'gzip'}), timeout=5) as reply:
            self.assertIn('ota=1', reply.geturl())
            self.assertIn(b'// offline OTA fixture', gzip.decompress(reply.read()))
        api.ota_ready(1)
        self.assertTrue(self.reopen().active)
        api.relay('rollback_to_builtin', {})
        with urlopen(base, timeout=4) as reply:
            self.assertEqual(reply.read(), b'builtin')

    def test_interrupted_start_falls_back(self):
        self.publish()
        self.ota.apply_update()
        with patch('ota_updater.threading.Timer'):
            self.ota.watch_ready(lambda: self.fail('real timer not expected'))
            self.ota.mark_ready(999)
        self.assertFalse(self.reopen().active)


class UIInventory(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = []

    def handle_starttag(self, tag, attrs):
        self.ids.extend(v for k, v in attrs if k == 'id')


class UIInvariants(unittest.TestCase):
    def test_startup_update_silent_and_click_to_apply(self):
        script = (app.live_ui_dir() / 'app.js').read_text(encoding='utf-8')
        self.assertLess(script.index('await api.ota_ready('), script.index('setTimeout(checkStartupUpdate,2000)'))
        check_ui(self, r"""
  const bars=[],calls=[];
  document.body={append:bar=>bars.push(bar)};
  document.createElement=()=>({style:{},append(...children){this.children=children},remove(){bars.pop()}});
  api={relay:async()=>{throw new Error('offline')}};
  await checkStartupUpdate();
  assert.deepEqual([bars,messages],[[],[]]);
  api.relay=async()=>({available:false});
  await checkStartupUpdate();
  assert.equal(bars.length,0);
  api.relay=async action=>{
    calls.push(action);
    if(action==='check_update')return {available:true,version:'2.0.164'};
    if(action==='apply_update')return {applied:true};
    if(action==='restart_app')return {restarting:true};
    return {};
  };
  await checkStartupUpdate();
  assert.deepEqual(calls,['check_update']);
  const [update,close]=bars[0].children;
  assert.match(update.textContent,/2\.0\.164/);
  await Promise.all([update.onclick(),update.onclick()]);
  assert.deepEqual(calls,['check_update','apply_update','restart_app']);
  assert.equal(update.textContent,'已更新，正在自动重启…');
  close.onclick();
  assert.equal(bars.length,0);
""")

    def test_hosted_model_prices_thinking_and_settled_receipt(self):
        check_ui(self, r"""
  PURE_LOCAL_WORKBENCH=false;
  const model=$('relayAiModel'),thinking=$('relayAiThinking'),price=$('relayAiPrice'),unit=$('relayAiUnitPrice');
  const saved=[],errors=[];
  const flash={model:'deepseek-flash',model_label:'DeepSeek Flash',price_label:'输入 ¥1 · 输出 ¥2 / 百万 Token',
    typical_range_credits:[2,5],thinking_typical_range_credits:[3,7]};
  const pro={model:'deepseek-v4-pro',model_label:'DeepSeek V4 Pro',input_yuan_per_million:3,output_yuan_per_million:6,
    thinking_price_label:'含思考 · 每百万 Token 输入 ¥3 / 输出 ¥6',
    typical_range_credits:[4,8],thinking_typical_range_credits:{min:7,max:12}};
  const config={...flash,enabled:true,period_label:'闲时',ai_paid_credits:30,min_credits:2,
    thinking_allowed:true,models:[pro,flash]};
  document.body={classList:{contains:()=>false}};
  $('chatInput').addEventListener=()=>{};
  globalThis.chatStatus=msg=>errors.push(msg);
  api={relay_ai_config:async()=>clone(config),set_shang_hosted_ai_options:async(model,thinking)=>{
    saved.push([model,thinking]);
    return {model,thinking,config:clone(config)};
  }};
  bindShangAI({shang_logged_in:true,shang_hosted_ai:true,shang_hosted_ai_model:'',shang_hosted_ai_thinking:false});
  await new Promise(setImmediate);
  assert.ok(!$('relayAiOptions').hidden&&!model.disabled&&!thinking.disabled&&!thinking.checked);
  assert.equal(model.value,flash.model);
  assert.equal(unit.textContent,flash.price_label);
  assert.equal(price.textContent,'闲时 预计 2~5 点/次');
  thinking.checked=true;
  await thinking.onchange({target:thinking});
  assert.equal(price.textContent,'闲时 预计 3~7 点/次');
  thinking.checked=false;
  await thinking.onchange({target:thinking});
  model.value=pro.model;
  const switching=model.onchange({target:model});
  assert.equal(price.textContent,'闲时 预计 4~8 点/次');
  assert.equal(unit.textContent,'每百万 Token · 输入 ¥3 · 输出 ¥6');
  assert.ok($('relayAiSend').disabled);
  await switching;
  thinking.checked=true;
  const saving=thinking.onchange({target:thinking});
  assert.equal(price.textContent,'闲时 预计 7~12 点/次');
  assert.equal(unit.textContent,pro.thinking_price_label);
  await saving;
  assert.deepEqual(saved,[['',true],['',false],[pro.model,false],[pro.model,true]]);
  assert.ok(!$('relayAiSend').disabled);
  api.set_shang_hosted_ai_options=async()=>{throw Error('保存失败');};
  model.value=flash.model;
  await model.onchange({target:model});
  assert.deepEqual(errors,['保存失败']);
  assert.equal(model.value,pro.model);
  assert.ok(thinking.checked);
  config.thinking_allowed=false;
  const refreshing=$('relayAiRefresh').onclick();
  assert.ok(model.disabled&&thinking.disabled&&$('relayAiSend').disabled);
  await refreshing;
  assert.ok(thinking.disabled&&!thinking.checked);
  assert.equal(price.textContent,'闲时 预计 4~8 点/次');
  assert.equal(unit.textContent,'每百万 Token · 输入 ¥3 · 输出 ¥6');
  // A later UI change cannot rewrite what was actually billed.
  showShangBilling({model_label:pro.model_label,thinking:true,billing:{charged_credits:9,held_credits:14,
    estimated_yuan:0.009,paid_balance_after:21}},shangAI.session);
  assert.deepEqual(messages,['本次内置 AI（DeepSeek V4 Pro · 思考开）消耗 9 点（约 ¥0.009）· 充值余额 21 点']);
  assert.equal($('relayAiPaid').textContent,'充值 21 点');
""")

    def test_hosted_send_without_own_model_and_one_line_receipt(self):
        check_ui(self, r"""
  PURE_LOCAL_WORKBENCH=false;
  const noop=()=>{},input=$('chatInput'),toggle=$('relayAiEnabled'),send=$('relayAiSend');
  const calls=[],statuses=[],checkpointed=[],saved=[];
  document.body={classList:{contains:()=>false}};
  input.addEventListener=(name,listener,capture)=>{assert.ok(capture);input[name]=listener;};
  $('chatSend').disabled=true;
  $('accountBtn').classList={add:noop};
  $('relayWallet').querySelector=()=>({});
  $('relayDaily').parentElement={};
  draft={positive:'day',negative:'',characters:[],model:'nai-diffusion-4-5-full'};
  connectionMode='shang_relay';
  Object.assign(globalThis,{
    chatInputRevision:1,aiChatMode:'prompt',aiAttachments:[],aiAttachmentPending:new Map(),
    chatInputDrafts:new Map(),chatEditedDrafts:new Set(),chatReferenceDrafts:new Map(),chatPendingRestore:null,
    aiAttachmentScope:()=>({key:'draft'}),currentAI:()=>'chatgpt',chatActionsBusy:()=>false,isPureChat:()=>false,
    chatStatus:msg=>statuses.push(msg),chatContext:()=>clone(draft),currentCoreReviewDraft:()=>draft,
    effectiveSendFilter:s=>s,advancedPromptsActive:()=>false,aiAutoGenerateEnabled:false,
    failureAutoSeen:new Set(),failureAnalysisKey:s=>s.request_id,aiSelectedRequestId:'client-id',
    beginAIRequest:({pid},op,snapshot)=>({...snapshot,pid,id:'client-id',operation:op,workspaceId:'draft',
      cid:'cid',activity:{request_id:'client-id'}}),
    endAIRequest:noop,notifyActiveFlowApplied:noop,appendChatViewWarning:noop,rememberAIAppliedTarget:noop,
    recordAIApply:(r,applied,message)=>Object.assign(r,{applied,message}),
    planChatReplacement:(result,before)=>({draft:{...before,...result}})
  });
  scheduleCost=renderDraft=renderPresets=noop;
  api=galleryCacheAPI({
    relay_ai_config:async()=>({enabled:true,model:'deepseek-flash',model_label:'DeepSeek Flash',
      period_label:'闲时',typical_range_credits:[2,5],min_credits:2,ai_paid_credits:30}),
    set_shang_hosted_ai:async enabled=>enabled,
    ai_ask:async(...args)=>{
      calls.push(args);
      return {prompts:{positive:'sunset'},model_label:'DeepSeek Flash',thinking:false,
        billing:{charged_credits:3,estimated_yuan:'0.003',paid_balance_after:27}};
    },
    account:async()=>{
      calls.push('summary');
      return {mode:'shang_relay',ai_hosted_enabled:true,ai_paid_credits:27,anlas:97,active:true,tier:0};
    },
    checkpoint:async before=>checkpointed.push(before.positive),
    save_draft:async after=>{saved.push(after.positive);return {saved:true,image_id:null};}
  });
  bindShangAI({shang_logged_in:true,shang_hosted_ai:false,shang_hosted_ai_model:'',shang_hosted_ai_thinking:false});
  await new Promise(setImmediate);
  assert.equal(toggle.checked,false);
  assert.equal($('relayAiPrice').textContent,'闲时 预计 2~5 点/次');
  assert.ok($('relayAiOptions').hidden);
  assert.equal($('relayAiPaid').textContent,'充值 30 点');
  assert.ok(send.hidden);
  input.value='改成日落';
  await send.onclick();
  assert.deepEqual(calls,[]);
  toggle.checked=true;
  const switching=toggle.onchange({target:toggle});
  assert.ok($('chatSend').hidden&&send.disabled);
  await switching;
  assert.ok(!send.disabled&&!send.hidden);
  assert.ok($('relayAiModel').disabled&&$('relayAiThinking').disabled&&!$('relayAiThinking').checked);
  const sending=send.onclick();
  await send.onclick();
  await sending;
  assert.equal(calls.length,2);
  assert.equal(calls[0][1],'改成日落');
  assert.equal(calls[0][2],'deepseek-flash');
  assert.deepEqual(calls[0][4],{thinking:false});
  assert.equal(calls[0][20],true);
  assert.equal(calls[1],'summary');
  assert.deepEqual(checkpointed,['day']);
  assert.deepEqual(saved,['sunset']);
  assert.equal(draft.positive,'sunset');
  assert.deepEqual(messages,['本次内置 AI（DeepSeek Flash · 思考关）消耗 3 点（约 ¥0.003）· 充值余额 27 点']);
  assert.equal($('relayAiPaid').textContent,'充值 27 点');
  assert.equal($('relayBalance').textContent,97);
  assert.match($('accountBtn').title,/97 积分/);
  input.focus=noop;
  document.querySelectorAll=()=>[];
  globalThis.syncReferenceStyleChoice=noop;
  stageV2AIInstruction('polish');
  assert.equal(input.value,'');
  await send.onclick();
  assert.equal(calls[2][1],v2AIInstruction('polish'));
  assert.equal(calls[2][20],true);
  assert.equal(v2AIModes.size,0);
  toggle.checked=false;
  await toggle.onchange({target:toggle});
  assert.ok(send.hidden&&!$('chatSend').hidden&&$('chatSend').disabled);
  shangAILogin(false);
  assert.ok($('relayAiCard').hidden);
""", 'v2-ai-composer.js')

    def check_checkout(self, scenario):
        check_ui(self, r"""
  PURE_LOCAL_WORKBENCH=false;
  // Advance the actual checkout callbacks, never sleep or open a payment page.
  const noop=()=>{},flush=()=>new Promise(setImmediate),timers=new Set();
  let now=0;
  Date.now=()=>now;
  globalThis.setInterval=noop;
  globalThis.setTimeout=(fn,delay)=>{
    const timer={fn,at:now+delay};
    timers.add(timer);
    return timer;
  };
  globalThis.clearTimeout=timer=>timers.delete(timer);
  async function advance(ms){
    const end=now+ms;
    for(;;){
      const timer=[...timers].sort((a,b)=>a.at-b.at)[0];
      if(!timer||timer.at>end)break;
      timers.delete(timer);
      now=timer.at;timer.fn();await flush();
    }
    now=end;
  }
  const dialog=$('accountDialog'),events={},controls=$('relayControls'),badge={},status=$('accountStatus');
  const tabs=['official','third_party','shang_relay'].map((channel,i)=>({
    dataset:{channel},getAttribute:()=>['relayOfficial','relayThird','relayShang'][i],
    setAttribute(name,value){this[name]=value;}
  }));
  const pay={relay:'order',channelType:'afdian'},check={relay:'check_order'};
  const payButton={dataset:pay},checkButton={dataset:check,cloneNode:()=>({dataset:{...check}})};
  const cancelButton={dataset:{relay:'cancel_order'}},authLabel={},loginHint={};
  const [wx,ali]=['wxpay','alipay'].map(payType=>({dataset:{relay:'order',channelType:'epay',payType}}));
  const [epay,manual]=['epay','manual'].map(channelType=>({dataset:{relay:'order',channelType}}));
  const paymentButtons=[payButton,manual,epay,wx,ali];
  const select=$('relayProductSelect'),legacy=$('relayProducts'),grid=$('relayProductGrid');
  globalThis.Option=class {constructor(text,value){Object.assign(this,{text,value});}};
  for(const field of [select,legacy]){
    field.replaceChildren=function(...items){this.options=items;this.selectedIndex=items.length?0:-1;};
    Object.defineProperty(field,'value',{get(){return this.options?.[this.selectedIndex]?.value||'';},
      set(sku){this.selectedIndex=this.options.findIndex(item=>item.value===sku);}});
  }
  window.addEventListener=(name,fn)=>events[name]=fn;
  Object.assign(document,{body:{classList:{contains:()=>false}},addEventListener:(name,fn)=>events[name]=fn,
    createElement:()=>({dataset:{},append:noop})});
  Object.assign(dialog,{open:true,addEventListener:(name,fn)=>events[name]=fn,querySelector:()=>({}),
    close(){this.open=false;events.close();}});
  Object.assign(controls,{querySelectorAll:key=>key==='[data-channel-type]'?paymentButtons:key==='[data-channel]'?tabs:[],
    querySelector:key=>({'[data-relay="check_order"]':checkButton,'[data-relay="cancel_order"]':cancelButton,
      '[data-auth="user-label"]':authLabel,'[data-auth="login-hint"]':loginHint})[key]||{},
    addEventListener:(name,fn)=>controls[name]=fn});
  $('artistDialog').addEventListener=$('chatInput').addEventListener=$('relayQR').removeAttribute=noop;
  $('relayOrders').append=$('relayOrders').replaceChildren=$('relayKeys').replaceChildren=noop;
  $('relayOrder').scrollIntoView=$('relaySuccess').scrollIntoView=noop;
  $('relayWallet').querySelector=()=>badge;
  $('relayDaily').parentElement={};
  $('accountBtn').classList={add:noop,remove:noop};
  $('relayThirdProfiles').replaceChildren=noop;
  $('relayAuthenticate').dataset={};
  status.style={};status.classList={toggle:(_,error)=>status.error=error};
  scheduleCost=renderCost=noop;
  const state={mode:'third_party',logged_in:true,base_url:'https://other.example',pool_mode:'auto',
    default_base_url:'https://nai.shangworlds.com',
    third_party_profiles:[],third_party_active_id:'',
    username:'test',third_party_url:'https://third.example',pending_jobs:[]};
  const wallet={mode:'shang_relay',tier:0,active:true,anlas:1530,membership:{active:true,name:'月卡'},
    ai_hosted_enabled:true,ai_paid_credits:1000};
  const items=[{sku:'trial',name:'尝鲜 <试用>',price_fen:100,credits:1000,bonus_credits:500,max_per_user:1,afdian_ready:true},
    {sku:'other',name:'另选',price_fen:725,credits:2900,max_per_user:0,afdian_ready:false}];
  const rates=[{model:'V4.5 Full / Curated',economy_credits:15},{model:'V5 Full / Curated',economy_credits:50},
    {model:'V5 Medium',economy_credits:1}],calls=[],checks=[],enabled=[],profiles=[];
  const count=key=>calls.filter(([name])=>name===key).length;
  let current,verify=()=>({paid:false});
  const catalog={items,channels:{afdian_enabled:true}};
  const v2={epay_enabled:true,epay_types:['wxpay','alipay'],manual_pay_enabled:false,afdian_enabled:false};
  let cancellation={paid:false,cancelled:true};
  api={account:async()=>({...wallet}),ai_state:async()=>({active:'chatgpt',profiles}),
    set_shang_hosted_ai:async on=>{enabled.push(on);return on;},
    relay_ai_config:async()=>({enabled:true,model:'flash',model_label:'DeepSeek',ai_paid_credits:1000}),
    relay:async(action,data)=>{
      calls.push([action,data]);
      switch(action){
        case 'state':return {...state};
        case 'login':Object.assign(state,{logged_in:true,mode:'shang_relay',username:data.username});return {...state};
        case 'shang_relay':Object.assign(state,data,{mode:action});return {...state};
        case 'set_base_url':case 'logout':Object.assign(state,data,{logged_in:false,username:''});return {...state};
        case 'wallet':return {...wallet};
        case 'products':return catalog;
        case 'pricing':return {rates};
        case 'order':return current={...data,order_id:'ord_'+count('order'),amount_fen:100,
          status:'CREATED',pay_url:'https://ifdian.net/order',credits:1000,bonus_credits:500};
        case 'orders':return {items:current?[{...current}]:[]};
        case 'open_pricing':return true;
        case 'cancel_order':return cancellation;
        case 'open_payment':return true;
        case 'check_order':checks.push(now);return verify();
        default:throw Error(action);
      }
    }};
  async function click(dataset,expectError=false){
    controls.click({target:{closest:()=>({dataset})}});
    await flush();
    assert.equal(status.error,expectError,status.textContent);
  }
  bindShangAI({shang_logged_in:true,shang_hosted_ai:false,shang_hosted_ai_model:'',shang_hosted_ai_thinking:false});
  bindRelayAccount();
  events.toggle({newState:'open'});await flush();
  assert.equal(status.error,false,status.textContent);
  assert.equal($('relayBaseURL').value,state.base_url);
  await click({channel:'shang_relay'});
  $('relayRecharge').open=true;
  $('relayRecharge').ontoggle();await flush();
  assert.equal(payButton.disabled,false,status.textContent);
  assert.equal(payButton.textContent,'去爱发电付款 ↗');
""" + scenario)

    def test_default_guidance_does_not_override_saved_official(self):
        self.check_checkout(r"""
  Object.assign(state,{mode:'official',logged_in:false,has_official_token:false});
  $('token').focus=noop;
  dialog.close();dialog.open=true;events.toggle({newState:'open'});await flush();
  assert.equal($('relayShang').hidden,false);
  assert.equal(count('shang_relay'),0);
  await click({channel:'official'});
  assert.equal($('relayOfficial').hidden,false);
  state.has_official_token=true;
  dialog.close();dialog.open=true;events.toggle({newState:'open'});await flush();
  assert.equal($('relayOfficial').hidden,false);
  assert.equal($('relayShang').hidden,true);
""")

    def test_epay_controls_and_email_login(self):
        html = (app.live_ui_dir() / 'index.html').read_text(encoding='utf-8')
        self.assertIn('data-relay="cancel_order">取消此未付订单', html)
        self.assertIn('data-anchor="quota-center">前往官网额度中心 ↗', html)
        for method, label in (('wxpay', '微信支付'), ('alipay', '支付宝')):
            self.assertIn(f'data-channel-type="epay" data-pay-type="{method}" hidden>{label} ↗', html)
        self.assertIn('用户名或注册邮箱</span><input id="relayUser" placeholder="用户名或注册邮箱"', html)
        self.assertIn('可使用用户名或已验证的注册邮箱登录。', html)
        self.check_checkout(r"""
  assert.equal(authLabel.textContent,'用户名或注册邮箱');
  assert.equal(loginHint.hidden,false);
  function switchAuth(){
    controls.click({target:{closest:()=>({id:'relaySwitchAuth',dataset:{}})}});
  }
  switchAuth();
  assert.equal(loginHint.hidden,true);
  assert.equal($('relayUser').placeholder,'用户名');
  switchAuth();
  assert.equal($('relayUser').placeholder,'用户名或注册邮箱');
""")

    def test_epay_channel_selection_and_legacy_fallback(self):
        self.check_checkout(r"""
  catalog.channels=v2;
  await click({relay:'products'});
  assert.equal(payButton.disabled,true);
  assert.equal(manual.disabled,true);
  assert.equal(epay.hidden,true);
  for(const button of [wx,ali]){
    assert.equal(button.disabled,false);
    assert.equal(button.hidden,false);
    await click(button.dataset);
    assert.deepEqual(calls.filter(([action])=>action==='order').at(-1)[1],
      {sku:'trial',channel:'epay',type:button.dataset.payType});
  }
  v2.epay_types=['alipay'];
  await click({relay:'products'});
  assert.ok(wx.hidden&&wx.disabled&&!ali.disabled);
  items[0].epay_ready=false;
  await click({relay:'products'});
  assert.ok(ali.disabled);
  delete items[0].epay_ready;
  v2.epay_types=[];
  await click({relay:'products'});
  assert.ok([epay,wx,ali].every(button=>button.disabled));
  delete v2.epay_types;
  await click({relay:'products'});
  assert.ok(!epay.hidden&&!epay.disabled&&wx.hidden&&ali.hidden);
  await click(epay.dataset);
  assert.deepEqual(calls.filter(([action])=>action==='order').at(-1)[1],{sku:'trial',channel:'epay'});
""")

    def test_epay_login_revalidates_selected_method(self):
        self.check_checkout(r"""
  catalog.channels=v2;
  $('relayUser').focus=noop;
  for(const changed of [true,false]){
    await click({relay:'logout'});
    await click({productIndex:'0'});
    assert.equal($('relayPending').hidden,true);
    await click(ali.dataset);
    assert.match($('relayPendingText').textContent,/支付宝/);
    if(changed)v2.epay_types=['wxpay'];
    $('relayUser').value='user@example.org';
    $('relayPassword').value='test';
    await click({relay:'login'});
    assert.equal(count('order'),changed?0:1);
    assert.equal(state.username,'user@example.org');
    v2.epay_types=['wxpay','alipay'];
  }
  assert.equal(current.type,'alipay');
""")

    def test_epay_poll_focus_debounce_and_paid(self):
        self.check_checkout(r"""
  catalog.channels=v2;
  await click({relay:'products'});
  await click(wx.dataset);
  assert.equal(checkButton.hidden,false);
  assert.equal(cancelButton.hidden,false);
  assert.equal($('relayPay').textContent,'打开收银台 ↗');
  document.hidden=true;events.visibilitychange();await advance(500);
  assert.deepEqual(checks,[]);
  document.hidden=false;events.visibilitychange();events.focus();await advance(200);
  assert.deepEqual(checks,[700]);
  await advance(3000);events.focus();await advance(200);
  assert.deepEqual(checks,[700]);
  await advance(2100);
  assert.deepEqual(checks,[700,6000]);
  verify=()=>({paid:true,granted_credits:123});
  await advance(4000);events.focus();events.visibilitychange();await advance(200);
  assert.deepEqual(checks,[700,6000,10200]);
  assert.equal($('relaySuccess').hidden,false);
  assert.match($('relaySuccessTitle').textContent,/\+123 点/);
  assert.match($('accountBtn').title,/1530/);
  assert.ok(cancelButton.hidden&&checkButton.hidden);
  await advance(180000);
  assert.equal(checks.length,3);
""")

    def test_epay_paid_callback_before_create_response(self):
        self.check_checkout(r"""
  catalog.channels=v2;
  await click({relay:'products'});
  const relay=api.relay;
  api.relay=async(action,data)=>{
    const reply=await relay(action,data);
    if(action==='order')Object.assign(reply,{payment_status:'PAID',review_status:'CONFIRMED',pay_url:null});
    return reply;
  };
  verify=()=>({paid:true,granted_credits:1500});
  await click(ali.dataset);
  assert.equal(count('order'),1);
  assert.equal(count('open_payment'),0);
  assert.deepEqual(calls.find(([name])=>name==='check_order'),['check_order',{id:current.order_id}]);
  assert.ok(!$('relaySuccess').hidden&&$('relayOrder').hidden);
  assert.match(status.textContent,/支付已到账/);
""")

    def test_epay_reopen_retains_cashier_and_check(self):
        self.check_checkout(r"""
  catalog.channels=v2;
  await click({relay:'products'});
  await click(ali.dataset);
  await click({channel:'official'});await click({channel:'shang_relay'});
  const url=current.pay_url;
  delete current.pay_url;
  await click({relay:'recharge'});
  assert.ok(!$('relayPay').hidden&&!checkButton.hidden);
  await click({relay:'open_payment'});
  assert.deepEqual(calls.at(-1),['open_payment',{url}]);
  current.pay_url='https://pay.invalid/updated';
  dialog.close();dialog.open=true;events.toggle({newState:'open'});await flush();
  assert.equal(count('open_payment'),2);
  assert.ok(!$('relayPay').hidden&&!cancelButton.hidden&&!checkButton.hidden);
  await click({relay:'open_payment'});
  assert.deepEqual(calls.at(-1),['open_payment',{url:current.pay_url}]);
  current.pay_url=null;
  await click(check);
  assert.equal(checks.length,1);
  assert.ok($('relayPay').hidden&&!cancelButton.hidden&&!checkButton.hidden);
  assert.equal(count('order'),1);
""")

    def test_epay_cancel_requires_confirmation_and_releases_order(self):
        self.check_checkout(r"""
  catalog.channels=v2;
  await click({relay:'products'});
  await click(wx.dataset);
  cancellation={paid:false,cancelled:false};
  await click(cancelButton.dataset,true);
  assert.equal($('relayOrder').hidden,false);
  cancellation.cancelled=true;
  await click(cancelButton.dataset);
  assert.deepEqual(calls.at(-1),['cancel_order',{id:current.order_id}]);
  assert.ok($('relayOrder').hidden&&checkButton.hidden&&cancelButton.hidden&&$('relayPay').hidden);
  assert.match(status.textContent,/已取消.*重新选择/);
  await advance(130000);
  assert.equal(checks.length,0);
  await click({productIndex:'1'});await click(ali.dataset);
  assert.equal(current.sku,'other');
  verify=()=>({paid:false,order:{channel:'epay',payment_status:'FAILED'}});
  await click(check);
  assert.ok($('relayOrder').hidden&&cancelButton.hidden);
""")

    def test_epay_cancel_paid_refreshes_wallet(self):
        self.check_checkout(r"""
  catalog.channels=v2;
  await click({relay:'products'});
  await click(wx.dataset);
  cancellation={paid:true,cancelled:false};
  await click(cancelButton.dataset);
  assert.equal(count('cancel_order'),1);
  assert.ok(!$('relaySuccess').hidden&&$('relayOrder').hidden);
  assert.match($('accountBtn').title,/1530/);
  assert.match(status.textContent,/支付已到账/);
  await advance(130000);
  assert.deepEqual(checks,[]);
""")

    def test_epay_seat_quota_center_and_pool(self):
        self.check_checkout(r"""
  catalog.channels={...v2,seat_wechat_enabled:true,manual_pay_enabled:true};
  catalog.seats=[{sku:'seat',price_fen:4900,seat_v5_cap:75,seat_v5_refill:15,standard_24h:200,
    seat_daily_v5_full:9,afdian_ready:true,afdian_price_fen:5200}];
  await click({relay:'products'});
  assert.match(grid.innerHTML,/支持微信 \/ 支付宝 · 前往官网额度中心自助开通（到账即时生效）/);
  assert.match(grid.innerHTML,/满池 75 Full · 24h 恢复 15 Full · V4\.5 标准图 24h 200 张/);
  assert.doesNotMatch(grid.innerHTML,/仅限微信支付|加 Q 群|爱发电|每日 9 次|V4\.5 无限/);
  const anchor=grid.innerHTML.match(/data-anchor="([^"]+)"/)[1];
  await click({relay:'open_pricing',anchor});
  assert.deepEqual(calls.at(-1),['open_pricing',{anchor:'quota-center'}]);
  catalog.channels={epay_enabled:false,manual_pay_enabled:false};
  await click({relay:'products'});
  assert.doesNotMatch(grid.innerHTML,/仅限微信支付|加 Q 群/);
  assert.match(grid.innerHTML,/data-anchor="cloud-seats"/);
""")

    def test_web_seats_never_enter_checkout(self):
        self.check_checkout(r"""
  assert.doesNotMatch(grid.innerHTML,/cloud-seats/);
  const seat={sku:'cloud',name:'Shang 图像工作台 · Pro <1>',price_fen:4900,
    seat_monthly_anlas:1500,seat_daily_v5_full:15,remaining_seats:6};
  catalog.items=[items[0],{...seat,sku:'units',seat_units:1,remaining_seats:0},
    {...seat,sku:'web',web_only:true,sold_out:true},items[1],{...items[0],sku:seat.sku}];
  catalog.seats=[seat];
  catalog.channels={afdian_enabled:true,manual_pay_enabled:true,seat_support_qq:'513978792'};
  await click({relay:'products'});
  for(const field of [legacy,select])assert.deepEqual(field.options.map(x=>x.value),['trial','other']);
  assert.equal(grid.innerHTML.match(/data-product-index=/g).length,2);
  assert.ok(grid.innerHTML.lastIndexOf('data-product-index')<grid.innerHTML.indexOf('月度云端席位'));
  for(const text of ['仅限微信支付 · 加 Q 群 513978792 核销','Pro &lt;1&gt;','¥49/月',
      '1,500 Anlas/月 · 每日 15 次 V5 · V4.5 无限','剩 6 席','已售罄','前往官网购买 ↗'])
    assert.ok(grid.innerHTML.includes(text),text);
  assert.doesNotMatch(grid.innerHTML,/Shang 图像工作台|NaN/);
  async function visit(){
    const buttons=grid.innerHTML.match(/<button[^>]+data-anchor="cloud-seats"[^>]*>/g);
    assert.equal(buttons.length,3);
    for(const button of buttons){
      assert.doesNotMatch(button,/data-product-index/);
      const before=calls.length;
      await click({relay:button.match(/data-relay="([^"]+)"/)[1],anchor:'cloud-seats'});
      assert.deepEqual(calls.slice(before),[['open_pricing',{anchor:'cloud-seats'}]]);
      assert.equal(count('order'),0);
      assert.notEqual($('relayPending').hidden,false);
    }
  }
  await visit();
  await $('relayResetDefault').onclick();await flush();
  assert.equal($('relayMember').hidden,true);
  await visit();
  Object.assign(seat,{afdian_ready:true,afdian_price_fen:5200});
  await click({relay:'products'});
  assert.match(grid.innerHTML,/微信 \/ 爱发电 ¥52\/月/);
  assert.doesNotMatch(grid.innerHTML,/仅限微信支付/);
  $('relayUser').focus=noop;
  await click({productIndex:'0'});
  assert.equal($('relayPending').hidden,false);
  assert.match($('relayPendingText').textContent,/爱发电/);
  catalog.seats.push({...items[0],web_only:true});
  await click({relay:'products'});
  assert.equal($('relayPending').hidden,true);
  assert.equal(count('order'),0);
  catalog.seats=[];catalog.items=items;
  await click({relay:'products'});
  assert.doesNotMatch(grid.innerHTML,/cloud-seats/);
""")

    def test_cloud_seat_catalogue(self):
        path = Path(__file__).parent / 'ui/i18n.js'
        messages = json.loads(path.read_text('utf-8').strip().removeprefix('DeskI18n.add(').removesuffix(');'))
        for key in ('月度云端席位 · 官网微信购买 ↗', '仅限微信支付 · 加 Q 群 {0} 核销', '{0}/月',
                    '{0} Anlas/月', '每日 {0} 次 V5', 'V4.5 无限', '剩 {0} 席', '已售罄', '前往官网购买 ↗'):
            en, ja = messages[key]
            for text in (en, ja):
                self.assertTrue(text.strip())
                self.assertEqual(text.count('{0}'), key.count('{0}'))
                self.assertNotEqual(text, key)

    def test_checkout_cards_pricing_selection_and_default_server(self):
        self.check_checkout(r"""
  const text=()=>grid.innerHTML.replace(/<[^>]+>/g,'').replace(/\s+/g,' ');
  assert.match(grid.innerHTML,/尝鲜 &lt;试用&gt;/);
  assert.match(text(),/¥1/);
  assert.match(text(),/1,000\s*\+\s*500\s*赠点/);
  assert.deepEqual(text().match(/限购 \d+ 次/g),['限购 1 次']);
  assert.match(text(),/V4\.5 约 100 张 · V5 约 30 张/);
  rates[0].economy_credits=20;rates[1].economy_credits=70;
  await click({relay:'products'});
  assert.match(text(),/V4\.5 约 75 张 · V5 约 21 张/);
  rates[0].economy_credits=0;delete rates[1].economy_credits;
  await click({relay:'products'});
  assert.doesNotMatch(grid.innerHTML,/relay-product-estimate/);
  assert.doesNotMatch(text(),/NaN|Infinity|约 .*张/);
  assert.equal(payButton.disabled,false);
  await click({productIndex:'1'});
  assert.equal(select.value,'other');assert.equal(legacy.value,'other');
  assert.equal(payButton.disabled,true);
  legacy.selectedIndex=0;legacy.onchange();
  assert.equal(select.value,'trial');
  select.selectedIndex=1;select.onchange();
  assert.equal(legacy.value,'other');
  await click({productIndex:'0'});
  assert.equal(count('order'),0);
  await click(pay);
  assert.equal(current.sku,'trial');
  await $('relayResetDefault').onclick();await flush();
  assert.equal(state.base_url,'https://nai.shangworlds.com');
  assert.equal($('relayBaseURL').value,'');
  assert.equal($('relayHost').textContent,'🔒 Shang 云端（默认）');
  assert.equal($('relayMember').hidden,true);
  assert.equal($('relayOrder').hidden,true);
  assert.equal($('relayBalance').textContent,'—');
  assert.equal($('relayAiPrincipal').textContent,'—');
  assert.match(grid.innerHTML,/尝鲜/); // Public catalog refreshes anonymously on the new site.
  const server=$('relayBaseURL');
  server.value='https://new.example/site';server.oninput();server.onblur({relatedTarget:null});await flush();
  assert.equal(state.base_url,'https://new.example/site');
  assert.equal($('relayEndpoint').value,'https://new.example/site/nai');
  await advance(130000);
  assert.deepEqual(checks,[]);
""")

    def test_checkout_poll_deadline_and_manual_check_after_timeout(self):
        self.check_checkout(r"""
  await click(pay);
  assert.match($('relayWaiting').textContent,/等待到账/);
  assert.match(checkButton.textContent,/立即核验到账/);
  assert.match($('relayPay').textContent,/重新打开付款页/);
  await advance(119999);
  assert.deepEqual(checks,[6000,12000,18000,24000,30000,45000,60000,75000,90000,105000]);
  await advance(120000);
  assert.ok(checks.every(time=>time<=120000));
  const before=checks.length;
  await click(check);
  assert.equal(checks.length,before+1);
""")

    def test_checkout_backoff_lock_paid_activation_and_opt_in(self):
        self.check_checkout(r"""
  let resolve;
  verify=()=>{throw Error('请求过于频繁（429 RATE_LIMITED）');};
  await click(pay);
  await advance(6000);
  await click(check);
  await advance(29999);
  assert.deepEqual(checks,[6000]);
  verify=()=>new Promise(done=>resolve=done);
  await advance(15001);
  await click(check);
  assert.equal(checks.length,2);
  const before=count('orders');
  resolve({paid:true});await flush();
  assert.equal(state.mode,'shang_relay',status.textContent);
  assert.equal(state.pool_mode,'auto');
  assert.equal(count('shang_relay'),1);
  assert.ok(count('orders')>before);
  assert.match($('accountBtn').title,/1530 积分/);
  assert.equal(badge.textContent,'月卡');
  assert.equal(String($('relayAiPrincipal').textContent).replaceAll(',',''),'1000');
  assert.equal($('relaySuccess').hidden,false);
  assert.match($('relaySuccessTitle').textContent,/充值成功.*\+1,?500 点/);
  assert.equal($('relayEnableDeepSeek').hidden,false);
  assert.deepEqual(enabled,[]);
  await advance(180000);
  assert.equal(checks.length,2);
  await $('relayEnableDeepSeek').onclick();await flush();
  assert.deepEqual(enabled,[true]);
  assert.equal(shangAI.selected,true);
  let ready=false;
  $('generateBtn').focus=()=>ready=true;
  $('relayStartDrawing').onclick();
  assert.ok(ready&&!dialog.open);
""")

    def test_checkout_reopen_keeps_deadline_and_channel_choice(self):
        self.check_checkout(r"""
  await click(pay);
  await advance(45000);
  await click({channel:'third_party'});
  await click({channel:'shang_relay'});
  await click({relay:'view_order',index:'0'});
  assert.equal(count('order'),1);
  assert.equal(count('open_payment'),2);
  await advance(110000);
  assert.ok(checks.every(time=>time<=120000));
  verify=()=>({paid:true,credited_credits:1987});
  await click(check);
  assert.equal(count('shang_relay'),0);
  assert.match($('relaySuccessTitle').textContent,/\+1,987 点/);
  assert.equal($('relayEnableDeepSeek').hidden,false);
  profiles.push({id:'local',provider:'ollama',has_key:false,base_url:'http://localhost:11434'});
  await $('relayEnableDeepSeek').onclick();await flush();
  assert.equal($('relayEnableDeepSeek').hidden,true);
  assert.deepEqual(enabled,[]);
""")

    def test_checkout_does_not_override_own_ai_or_changed_channel(self):
        self.check_checkout(r"""
  verify=()=>({paid:true});
  profiles.push({id:'saved',provider:'openai',has_key:true});
  await click(pay);await click({channel:'official'});await advance(6000);
  assert.equal(checks.length,1);
  assert.equal(count('shang_relay'),0);
  assert.equal(state.mode,'third_party');
  await click({channel:'shang_relay'});
  for(const [hosted,principal] of [[true,1000],[true,0],[false,1000],['true',1000]]){
    wallet.ai_hosted_enabled=hosted;wallet.ai_paid_credits=principal;
    await click(pay);await click(check);
    assert.equal($('relaySuccess').hidden,false,status.textContent);
    assert.equal($('relayEnableDeepSeek').hidden,true);
    profiles.length=0;
  }
  assert.deepEqual(enabled,[]);
""")

    def test_checkout_close_ignores_late_paid_result(self):
        self.check_checkout(r"""
  let resolve;
  verify=()=>new Promise(done=>resolve=done);
  await click(pay);await advance(6000);
  dialog.close();
  resolve({paid:true});await flush();await advance(180000);
  assert.deepEqual(checks,[6000]);
  assert.equal(count('shang_relay'),0);
  assert.equal($('relaySuccess').hidden,true);
""")

    def test_checkout_logout_stops_checks(self):
        self.check_checkout(r"""
  await click(pay);await advance(6000);
  await click({relay:'logout'});await advance(180000);
  assert.equal(state.logged_in,false);
  assert.equal($('relayOrder').hidden,true);
  assert.deepEqual(checks,[6000]);
""")

    def test_membership_badge_and_credit_only_balance(self):
        check_ui(self, """
  const badge={},wallet={mode:'shang_relay',tier:0,active:true,anlas:90};
  $('accountBtn').classList={add(){}};
  $('relayWallet').querySelector=()=>badge;
  $('relayDaily').parentElement={};
  setAccount({...wallet,membership:{active:true,plan_name:'星光会员'},daily_remaining:0,daily_credit_limit:50});
  assert.equal(badge.hidden,false);
  assert.equal(badge.textContent,'星光会员');
  assert.match($('accountBtn').title,/星光会员/);
  assert.equal($('relayDaily').parentElement.hidden,false);
  assert.equal($('relayDaily').textContent,'0 / 50');
  for(const membership of [undefined,null,{active:false,name:'已过期'}]){
    setAccount({...wallet,membership});
    assert.equal(badge.hidden,true);
    assert.equal($('relayDaily').parentElement.hidden,true);
    assert.equal($('accountBtn').title,'Shang 云端 · 90 积分');
    assert.equal($('relayBalance').textContent,90);
  }
""")

    def test_afdian_availability_checkout_and_refresh(self):
        html = (app.live_ui_dir() / 'index.html').read_text(encoding='utf-8')
        self.assertIn('data-relay="order" data-channel-type="afdian" disabled>爱发电支付 ↗', html)
        self.assertIn('data-relay="check_order">🔄 我已付款 · 立即核验到账</button>', html)
        self.assertIn('data-relay="open_gallery">🎨 画风图鉴 · 投稿赚积分 ↗</button>', html)
        self.assertIn('data-relay="open_pricing">计费说明 ↗', html)
        self.assertIn('data-relay="orders">刷新订单</button>', html)
        check_ui(self, """
  PURE_LOCAL_WORKBENCH=false;
  const noop=()=>{},controls=$('relayControls'),select=$('relayProducts'),status=$('accountStatus');
  const buttons=['manual','epay','afdian'].map(channelType=>({dataset:{relay:'order',channelType}}));
  const afdian=buttons[2],calls=[],orders=[];
  const check={dataset:{relay:'check_order'},cloneNode(){return {dataset:{...this.dataset}};}};
  const gallery={dataset:{relay:'open_gallery'}};
  let paid=false,balance=100,openFails=false;
  const catalog={channels:{afdian_enabled:true},items:[
    {sku:'a',name:'图像生成',price_fen:1050,credits:10000,bonus_credits:500,afdian_ready:true},
    {sku:'b',name:'特惠礼包',price_fen:500,credits:5000,afdian_ready:false}
  ]};
  globalThis.Option=class {constructor(text,value){Object.assign(this,{text,value});}};
  Object.assign(select,{replaceChildren(...items){this.options=items;this.selectedIndex=0;},
    add(item){this.options.push(item);}});
  Object.assign($('relayProductSelect'),{replaceChildren:select.replaceChildren,add:select.add});
  Object.assign(document,{body:{classList:{contains:()=>false}},addEventListener:noop,
    createElement:()=>({dataset:{},append(...items){this.children=items;}})});
  Object.assign(controls,{querySelectorAll:selector=>selector==='[data-channel-type]'?buttons:selector==='[data-shang]'?[gallery]:[],
    querySelector:selector=>selector==='[data-relay="check_order"]'?check:{},
    addEventListener:(event,handler)=>controls[event]=handler});
  $('artistDialog').addEventListener=$('accountDialog').addEventListener=noop;
  $('accountDialog').querySelector=()=>({});
  $('relayThirdProfiles').replaceChildren=noop;
  $('relayAuthenticate').dataset={};
  status.classList={toggle:(key,error)=>status.error=error};
  status.style={};
  $('relayOrder').scrollIntoView=$('relayQR').removeAttribute=noop;
  $('relayOrders').append=button=>$('relayOrders').last=button;
  $('accountBtn').classList={add:noop};
  $('relayWallet').querySelector=()=>({});
  $('relayDaily').parentElement={};
  scheduleCost=noop;
  api={account:async()=>{
    calls.push(['account']);
    return {mode:'shang_relay',tier:0,active:true,anlas:balance};
  },relay:async(action,data)=>{
    calls.push([action,data]);
    if(action==='state')return {mode:'shang_relay',logged_in:true,pool_mode:'auto',username:'user',
      default_base_url:'https://nai.shangworlds.com',
      pending_jobs:[],third_party_profiles:[],third_party_active_id:'',base_url:'https://other.example'};
    if(action==='products')return catalog;
    if(action==='orders')return {items:structuredClone(orders)};
    if(action==='open_payment'&&openFails)throw Error('无法打开浏览器');
    if(action==='check_order'){
      if(paid===true){
        if(data.id!=='past')orders.find(item=>item.order_id===data.id).review_status='CONFIRMED';
        balance+=10500;
      }
      return {paid};
    }
    if(action==='order'){
      const item={...data,order_id:orders.length?'ord_'+orders.length:'ord_abc',amount_fen:1050,review_status:'PENDING_PAYMENT',
        pay_url:'https://ifdian.net/order/ord_abc'};
      orders.push(item);
      return item;
    }
  }};
  bindRelayAccount();
  async function click(button,expectError=false){
    controls.click({target:{closest:()=>typeof button==='string'?{dataset:{relay:button}}:button}});
    await new Promise(setImmediate);
    assert.equal(status.error,expectError,status.textContent);
  }
  await click('state');
  assert.equal(select.options[0].text,'图像生成 · 实付 ¥10.50 · 纯点数 10000 · 赠点 500');
  assert.equal(select.options[1].text,'生图服务 · 实付 ¥5.00 · 纯点数 5000 · 赠点 0');
  assert.equal(afdian.disabled,false);
  assert.equal(afdian.textContent,'去爱发电付款 ↗');
  select.selectedIndex=1;select.onchange();
  assert.equal(afdian.disabled,true);
  assert.equal(afdian.textContent,'爱发电 · 未开放');
  select.selectedIndex=0;select.onchange();
  assert.equal(afdian.disabled,false);
  select.value=select.options[0].value;
  await click(afdian);
  assert.deepEqual(calls.slice(-3),[['order',{sku:'a',channel:'afdian'}],
    ['open_payment',{url:'https://ifdian.net/order/ord_abc'}],['orders',{}]]);
  assert.match($('relayOrderInfo').textContent,/爱发电 · 待付款/);
  assert.equal($('relayProof').hidden,true);
  assert.equal($('relayPay').hidden,false);
  assert.equal($('relayOrder').hidden,false);
  assert.equal(check.hidden,false);
  assert.equal($('relayOrders').last.disabled,false);
  await click('open_payment');
  assert.deepEqual(calls.at(-1),['open_payment',{url:orders[0].pay_url}]);
  await click($('relayOrders').last);
  assert.deepEqual(calls.at(-1),['open_payment',{url:orders[0].pay_url}]);
  assert.equal(calls.filter(([action])=>action==='open_payment').length,3);
  assert.equal(calls.filter(([action])=>action==='order').length,1);
  await click(check);
  assert.deepEqual(calls.slice(-3),[['check_order',{id:'ord_abc'}],['account'],['orders',{}]]);
  assert.match(status.textContent,/暂未检测到/);
  assert.equal(check.hidden,false);
  assert.equal(messages.length,0);
  paid=true;
  await click('orders');
  assert.deepEqual(calls.slice(-3),[['check_order',{id:'ord_abc'}],['account'],['orders',{}]]);
  assert.equal(status.textContent,'✅ 支付已到账，积分已充入账户！');
  assert.equal(status.style.fontWeight,'bold');
  assert.deepEqual(messages,[status.textContent]);
  assert.match($('accountLabel').innerHTML,/10600 积分/);
  assert.equal(check.hidden,true);
  assert.equal($('relayOrder').hidden,true);
  assert.equal($('relayOrders').last.disabled,true);
  await click('orders');
  assert.equal(status.style.fontWeight,'');
  assert.equal(calls.filter(([action])=>action==='check_order').length,2);
  for(const button of buttons.slice(0,2)){
    await click(button);
    assert.equal(check.hidden,button.dataset.channelType==='manual');
    await click('orders');
  }
  assert.equal(calls.filter(([action])=>action==='check_order').length,3);
  orders.push({channel:'afdian',order_id:'past',status:'CREATED',amount_fen:1050});
  await click('orders');
  const past=$('relayOrders').last.children[1];
  await click(past);
  assert.deepEqual(calls.slice(-3),[['check_order',{id:'past'}],['account'],['orders',{}]]);
  assert.equal(status.textContent,'✅ 支付已到账，积分已充入账户！');
  assert.equal($('relayOrders').last.disabled,true);
  assert.match($('relayOrders').last.textContent,/已支付/);
  openFails=true;
  await click(afdian,true);
  assert.equal(status.textContent,'无法打开浏览器');
  paid='true';
  await click('orders');
  assert.deepEqual(calls.slice(-3),[['check_order',{id:orders.at(-1).order_id}],['account'],['orders',{}]]);
  assert.match(status.textContent,/暂未检测到/);
  assert.equal(check.hidden,false);
  orders.at(-1).payment_status='PAID';
  await click('recharge');
  assert.equal(check.hidden,true);
  assert.match($('relayOrders').last.textContent,/已支付/);
  assert.equal($('relayOrders').last.disabled,true);
  await click({dataset:{channel:'third_party'}});
  assert.equal(gallery.hidden,true);
  await click({dataset:{channel:'shang_relay'}});
  assert.equal(gallery.hidden,false);
  await click(gallery);
  assert.deepEqual(calls.at(-1),['open_gallery',{}]);
  await click('open_pricing');
  assert.deepEqual(calls.at(-1),['open_pricing',{}]);
  for(const channels of [{afdian_enabled:false},undefined]){
    catalog.channels=channels;
    await click('products');
    assert.deepEqual(buttons.map(button=>button.disabled),[false,false,true]);
    assert.equal(afdian.textContent,'爱发电 · 未开放');
  }
  catalog.channels={afdian_enabled:true};
  delete catalog.items[0].afdian_ready;
  await click('products');
  assert.equal(afdian.disabled,true);
  catalog.items=[];
  await click('products');
  assert.ok(buttons.every(button=>button.disabled));
""")

    def test_existing_ids_and_styles(self):
        ui = app.live_ui_dir()
        parser = UIInventory()
        html = (ui / 'index.html').read_text(encoding='utf-8')
        parser.feed(html)
        parser.close()
        self.assertEqual(len(parser.ids), len(set(parser.ids)))
        self.assertIn('<select id="relayProductSelect"', html)
        self.assertIn('<select id="relayProducts"', html)
        self.assertRegex(html, r'id="relayBaseURL"[^>]+placeholder="留空使用 Shang 云端，或输入 HTTPS 地址"')
        self.assertNotIn('nai.shangworlds.com', html)
        atlas = {'artistSitePicker', 'artistFavoriteFilter', 'artistFavoriteCount', 'noiseSchedule'}
        self.assertTrue(atlas.issubset(parser.ids))
        self.assertEqual(len(parser.ids), 1284)
        prior = set(parser.ids) - atlas
        self.assertEqual(len(prior), 1280)
        self.assertIn('>恢复默认</button>', html)
        checkout = {'relayResetDefault', 'relayAiPrincipal', 'relayProductSelect', 'relayProductGrid',
                    'relayWaiting', 'relaySuccess', 'relaySuccessTitle', 'relayStartDrawing', 'relayEnableDeepSeek'}
        self.assertTrue(checkout.issubset(parser.ids))
        new = {'relayThirdProfiles', 'relayThirdPaste', 'relayUnpack', 'relayThirdName', 'relayThirdResult',
               'relayHost', 'relayEditServer', 'relayServer', 'relayKeyDailyLimit', 'relayShowKey',
               'relayCopyConfig', 'relayHideConfig', 'relayRedeemRow', 'relayCatalogStatus', 'relayOrderHeading',
               'relayPending', 'relayPendingText', 'relayCancelTopup'}
        self.assertTrue(new.issubset(parser.ids))
        retained_ids = sorted(prior - new)
        self.assertEqual(len(retained_ids), 1262)
        self.assertEqual(sha('\n'.join(retained_ids).encode()),
                         '44a74aefd2aa95ec233d79c86ad2a56d85a4bed0a2a3cec5cab7b4b4165c3ce7')
        previous = sorted(prior - new - checkout)
        self.assertEqual(len(previous), 1253)
        self.assertEqual(sha('\n'.join(previous).encode()),
                         '802f181430755e4759176c76ac3b87846a83867edfe9efea0ae6aaa0f2b0bf85')
        options = {'relayAiOptions', 'relayAiModel', 'relayAiThinking', 'relayAiUnitPrice'}
        self.assertTrue(options.issubset(parser.ids))
        retained = sorted(set(previous) - options)
        self.assertEqual(len(retained), 1249)
        self.assertEqual(sha('\n'.join(retained).encode()),
                         '008bde8d4d6c401ccdda3277ed803904610225a3bc876bc990fc654324c1b36d')
        added = {'relayAiCard', 'relayAiEnabled', 'relayAiPrice', 'relayAiPaid', 'relayAiRefresh',
                 'relayAiRecharge', 'relayAiSend'}
        self.assertTrue(added.issubset(parser.ids))
        baseline = sorted(set(retained) - added)
        self.assertEqual(len(baseline), 1242)
        self.assertEqual(sha('\n'.join(baseline).encode()),
                         '1811371237de0ccda5e32c3b593ca15a575855a094765f96f65aca3a7566cf49')
        # Public 2.0.153 (all public IDs plus the eight resolution controls): hash of sorted, LF-separated IDs, not their positions.
        original = sorted(i for i in prior if not i.startswith('relay'))
        self.assertEqual(len(original), 1195)
        self.assertEqual(sha('\n'.join(original).encode()),
                         '62dc3ae4084e45f479e92109d1885b9c8eacefed18d1ec3345ccfd31f0b84433')
        css = sorted(f.name for f in ui.glob('*.css'))
        self.assertEqual(len(css), 36)
        layout = json.loads((ui / 'ui-manifest.json').read_bytes())
        self.assertEqual(sorted(layout['styles']), css)
        self.assertEqual(sorted(item[1] for item in layout['scripts']), sorted(f.name for f in ui.glob('*.js')))
        for marker, _ in layout['scripts']:
            self.assertEqual(html.count('// ' + marker), 1, marker)
        styles = (ui / 'layout-polish.css').read_bytes()
        self.assertIn(b'#relayAiCard', styles)
        self.assertIn(b'#relayProductGrid', styles)
        self.assertIn('locale.css', css)
        self.assertIn(['LOCALE_SHANG_JS', 'i18n.js'], layout['scripts'])
        print(f'DOM: {len(parser.ids)} unique ({len(retained_ids)} retained), {len(original)} non-relay; CSS: {len(css)}')


class PureLocalWorkbenchTests(unittest.TestCase):
    def test_retires_shang_relay_and_keeps_official_and_third_party(self):
        self.assertTrue(app.PURE_LOCAL_WORKBENCH)
        root = Path(self.enterContext(TemporaryLibrary()))
        legacy = RelayClient(root, app.crypt)
        legacy._save(mode='shang_relay', session={'owner': 'u1', 'access_token': 'a', 'refresh_token': 'r', 'exp': 9999999999})
        api = app.Api(root)
        self.addCleanup(api.close)
        st = api.relay('state', {})
        self.assertEqual(st['mode'], 'official')
        self.assertFalse(st['logged_in'])
        self.assertTrue(st['pure_local'])
        self.assertEqual(api.relay_ai_config(), {'enabled': False, 'retired': True, 'models': []})
        for retired in ('login', 'shang_relay', 'products', 'order', 'sync', 'resume'):
            with self.assertRaisesRegex(ValueError, '已下架'):
                api.relay(retired, {})
        opened = []
        with patch('webbrowser.open', side_effect=lambda u: opened.append(u) or True):
            self.assertTrue(api.relay('open_pricing', {'anchor': 'quota-center'}))
        self.assertEqual(opened, ['https://nai.shangworlds.com/'])

    def test_pure_local_ui_hides_shang_channel_and_hosted_ai(self):
        check_ui(self, r"""
  assert.equal(PURE_LOCAL_WORKBENCH, true);
  shangAILogin(true);
  assert.equal($('relayAiCard').hidden, true);
  assert.equal($('relayAiSend').hidden, true);
""")


if __name__ == '__main__':
    unittest.main(verbosity=2)
