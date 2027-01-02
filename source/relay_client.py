"""NovelAI-Shang's custom endpoint and Shang Cloud transports. Official credentials stay in app.py."""
from __future__ import annotations

import base64
from contextlib import contextmanager
from dataclasses import dataclass, field
import hashlib
import http.client
import io
import json
import logging
from pathlib import Path
import re
import secrets
import threading
import time
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import Request
import zipfile

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from PIL import Image

from generation_queue import generation_lock_error
from network_transport import DEFAULT_RELAY, UnsentConnectionError, open_response, open_third_response, validate_third_url


AI_CREDIT_HINT = '内置 AI 充值余额不足，赠点不可用。请充值或切换自有 API'
_HINTS = {
    'ECONOMY_POOL_EXHAUSTED': '优惠额度已用完，请稍后重试或重新确认报价',
    'INSUFFICIENT_CREDITS': '积分不足，请先充值或兑换 CDK',
    'AI_PAID_CREDITS_REQUIRED': AI_CREDIT_HINT,
    'INSUFFICIENT_PAID_CREDITS': AI_CREDIT_HINT,
    'AI_INSUFFICIENT_PAID_CREDITS': AI_CREDIT_HINT,
    'AI_HOSTED_DISABLED': '内置 AI 暂未开放，请切换自有 API',
    'RATE_LIMITED': '请求过于频繁，请稍后重试',
    'DAILY_QUOTA_EXCEEDED': '今日额度已用完，请明日再试',
    'MAIL_NOT_CONFIGURED': '服务器暂未配置邮件服务，暂时无法发送验证码，请联系站长或稍后再试',
    'MAIL_FAILED': '验证码邮件发送失败，请检查邮箱地址，稍后重试',
    'RESEND_NOT_CONFIGURED': '服务器尚未配置验证码邮件服务，请联系站长',
    'LOGIN_FAILED': '用户名、注册邮箱或密码不正确',
    'OTP_INVALID': '邮箱验证码不正确',
    'OTP_EXPIRED': '验证码已过期，请重新获取',
    'OTP_COOLDOWN': '验证码发送过于频繁，请稍后再试',
    'EMAIL_ALREADY_REGISTERED': '邮箱已注册，请直接登录',
    'USERNAME_TAKEN': '用户名已被使用',
    'WEAK_PASSWORD': '密码至少需要 12 个字符',
    'DEVICE_LIMIT': '已达到设备数量上限',
    'TRIAL_RESTRICTED': '体验额度仅限 V4.5 标准无参考生图',
    'APPROVAL_REQUIRED': '积分报价已变化，请重新确认',
    'EXPLICIT_PAID_REQUIRED': '当前参数需要重新确认报价',
    'PAYMENT_NOT_CONFIGURED': '服务器暂未开放此支付方式',
    'CDK_DISABLED': '服务器暂未开放 CDK 兑换',
    'API_KEY_LIMIT': '已达到 10 个有效密钥的上限，请先吊销不用的密钥',
    'PROOF_NOT_ALLOWED': '此订单暂不接受凭证，请刷新订单状态',
    'NO_PAID_CONNECTION': '当前线路暂不可用，请稍后重试',
    'DISPATCH_UNAVAILABLE': '服务器未能派发此任务，请稍后重试',
    'UPSTREAM_429': '上游请求过于频繁，请稍后重试',
    'PAYLOAD_TOO_LARGE': '展开后的生图请求超过 16 MiB，请缩小图片或减少参考图',
    'DOWNLOAD_BUDGET_EXCEEDED': '此任务已达到下载流量上限，未重新生成',
}


class RelayError(RuntimeError):
    def __init__(self, status, code):
        self.status = status
        self.code = code
        hint = _HINTS.get(code) or {
            401: '授权已失效，请重新登录或检查 API Key', 402: _HINTS['INSUFFICIENT_CREDITS'],
            403: '当前账号没有此权限', 404: '未找到接口，请检查服务地址',
            410: '结果已过期，不会重新生成', 429: _HINTS['RATE_LIMITED'],
        }.get(status, '服务请求失败')
        super().__init__(f'{hint}（{status} {code}）')


class RelayCancelled(RuntimeError):
    """Interrupted before a send or at a resumable checkpoint."""


def _cancel_check(cancelled, shutdown):
    def check():
        if (shutdown is not None and shutdown.is_set()) or (cancelled is not None and cancelled()):
            raise RelayCancelled('已停止等待云端任务')
    return check


def _recovery(job):
    return 'result_downloaded' if job.get('stage') == 'downloaded' else 'claim_pending'


def normalize_url(value, *, third_party=False):
    if not third_party and not value.strip():
        return DEFAULT_RELAY
    value = value.strip(' ') if third_party else value.strip().rstrip('/')
    if '://' not in value:
        value = 'https://' + value
    if third_party:
        url = validate_third_url(value)
        path = re.sub(r'/(?:user/(?:subscription|data)|ai/(?:generate-image|augment-image|upscale))$',
                      '', url.path.rstrip('/'))
        return f'https://{url.netloc.lower()}{path.rstrip("/")}'
    url = urlsplit(value)
    if (not url.hostname or url.username is not None or url.port == 0 or '\\' in value
            or any(c.isspace() for c in value) or url.scheme not in ('http', 'https')):
        raise ValueError('请输入有效的 HTTPS 服务地址，不要包含用户名或密码')
    if url.scheme == 'http' and url.hostname not in ('localhost', '127.0.0.1', '::1'):
        raise ValueError('服务地址必须使用 HTTPS')
    path = url.path.rstrip('/').removesuffix('/v1')
    if not path and url.hostname.rstrip('.') == urlsplit(DEFAULT_RELAY).hostname and url.port in (None, 443):
        return DEFAULT_RELAY
    return f'{url.scheme}://{url.netloc.lower()}{path}'


def _encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def _id(value):
    value = str(value)
    if not value or value in ('.', '..'):
        raise ValueError('服务接口标识无效')
    return quote(value, safe='')


@contextmanager
def _open(url, body=None, *, token=None, headers=None, mime=None, timeout=None, third_party=False):
    request = Request(url, headers=headers or {})
    if token:
        request.add_header('Authorization', 'Bearer ' + token)
    if body is not None:
        request.data = body if mime else _encode(body)
        request.method = 'PUT' if mime else 'POST'
        request.add_header('Content-Type', mime or 'application/json')
    try:
        if timeout is None:
            timeout = 180 if headers or mime else 30
        transport = open_third_response if third_party else open_response
        with transport(request, timeout=timeout) as response:
            yield response
    except HTTPError as error:
        with error:
            raw = error.read(16384).decode('utf-8', errors='replace')
        if error.code == 429 and headers and headers.get('Accept') == 'application/zip':
            locked = generation_lock_error(error.code, raw, error.headers)
            if locked:
                raise locked from None
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            data = {}
        code = data.get('error', data.get('code')) if isinstance(data, dict) else None
        if isinstance(code, dict):
            code = code.get('code')
        # Never return raw error pages, echoed API keys, or request bodies to the UI.
        if (not isinstance(code, str) or not re.fullmatch('[A-Z0-9_]{1,80}', code)
                or third_party and token in code):
            code = 'HTTP_ERROR'
        if error.code == 402 and url.endswith(('/v1/ai/quote', '/v1/ai/chat')):
            code = 'AI_PAID_CREDITS_REQUIRED'
        raise RelayError(error.code, code) from None


def _json(url, body=None, **kwargs):
    with _open(url, body, **kwargs) as response:
        if response.status == 204:
            return {}
        return json.load(response)


def _image_result(raw):
    if raw.startswith(b'\x89PNG\r\n\x1a\n'):
        name = 'image.png'
    elif raw.startswith(b'RIFF') and raw[8:12] == b'WEBP':
        name = 'image.webp'
    else:
        return raw
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w') as archive:
        archive.writestr(name, raw)
    return stream.getvalue()


def _third_account(info, base_url=''):
    # /user/data can wrap the subscription. Keep only billing metadata, never the raw response.
    sub = info['subscription'] if isinstance(info.get('subscription'), dict) else info
    shang = 'shang_relay' in info or 'shang_relay' in sub
    extension = info.get('shang_relay', sub.get('shang_relay'))
    balance = None
    ai_base_url = None
    ai_model = None
    if isinstance(extension, dict):
        balance = next((extension[field] for field in ('available', 'available_credits', 'balance', 'credits')
                        if type(extension.get(field)) is int), None)
        cand_url = extension.get('ai_base_url')
        cand_model = extension.get('ai_model')
        if (shang and isinstance(cand_url, str) and isinstance(cand_model, str)
                and cand_url.startswith('https://') and re.fullmatch(r'[A-Za-z0-9._:/-]{2,80}', cand_model)):
            parsed = urlsplit(cand_url)
            if parsed.hostname and (not base_url or parsed.hostname == urlsplit(base_url).hostname):
                ai_base_url = f'{parsed.scheme}://{parsed.netloc}{parsed.path.rstrip("/")}'
                ai_model = cand_model
    steps = sub.get('trainingStepsLeft')
    if (balance is None and isinstance(steps, dict) and type(steps.get('fixedTrainingStepsLeft')) is int
            and type(steps.get('purchasedTrainingSteps')) is int):
        balance = steps['fixedTrainingStepsLeft'] + steps['purchasedTrainingSteps']
    # Older tool previews infer Opus eligibility from active + tier alone.
    res = dict(mode='third_party', active=False, tier=sub['tier'] if type(sub.get('tier')) is int else 0,
               usage=None, anlas=0 if balance is None else balance, balance_unknown=balance is None,
               balance_unit='credits' if shang else 'anlas', billing_kind='shang_compatible' if shang else 'third_party',
               opus=False, official_free_entitlement=False)
    if ai_base_url and ai_model:
        res.update(ai_base_url=ai_base_url, ai_model=ai_model)
    return res


def _reject_json_constant(value):
    raise ValueError('无效的 JSON 数值')


def _third_probe(url, key, client_id=''):
    deadline = time.monotonic() + 10
    headers = {'Authorization': 'Bearer ' + key, 'Accept': 'application/json'}
    if client_id:
        headers['X-Client-Id'] = client_id
    for path in ('/user/subscription', '/user/data'):
        timeout = 10 if path == '/user/subscription' else deadline - time.monotonic()
        try:
            if timeout <= 0:
                raise TimeoutError
            with open_third_response(Request(url + path, headers=headers), timeout=timeout) as response:
                status = response.status
                if status == 200:
                    limit = 256 * 1024
                    size = response.headers.get('Content-Length')
                    if size is not None and (not re.fullmatch(r'[0-9]{1,10}', size) or int(size) > limit):
                        return dict(status='incompatible', http_status=200, message='查询响应长度无效或超过 256 KiB')
                    raw = response.read(limit + 1)
                    if len(raw) > limit:
                        return dict(status='incompatible', http_status=200, message='查询响应超过 256 KiB')
                    if size is not None and len(raw) != int(size):
                        return dict(status='network_error', http_status=200, message='查询响应未完整接收')
                    if 'html' in response.headers.get('Content-Type', '').lower() or raw.lstrip().startswith(b'<'):
                        return dict(status='incompatible', http_status=200, message='查询接口返回了网页，需要 JSON 对象',
                                    html=True)
                    try:
                        info = json.loads(raw, parse_constant=_reject_json_constant)
                    except (ValueError, RecursionError):
                        info = None
                    if not isinstance(info, dict):
                        return dict(status='incompatible', http_status=200, message='查询格式不兼容，需要 JSON 对象')
                    return dict(status='verified', http_status=200, message='查询接口验证通过，未发起生图',
                                account=_third_account(info, url))
        except HTTPError as error:
            status = error.code
            error.close()
        except (RuntimeError, OSError, http.client.HTTPException):
            return dict(status='network_error', http_status=None, message='网络连接失败或超时，请检查服务地址和网络')
        if status != 404:
            break
    errors = {
        401: ('invalid_key', 'API Key 无效，请检查密钥'),
        403: ('forbidden', '密钥无权访问查询接口'),
        404: ('unsupported', '自定义服务未提供查询接口，无法验证密钥'),
        429: ('rate_limited', '请求过于频繁，请稍后再试'),
    }
    if 500 <= status < 600:
        kind, message = 'server_error', '自定义服务异常，请稍后再试'
    else:
        kind, message = errors.get(status, ('http_error', '查询接口未返回预期响应'))
    return dict(status=kind, http_status=status, message=f'{message}（HTTP {status}）')


def _subscription(url, key, client_id=''):
    result = _third_probe(url, key, client_id=client_id)
    if result['status'] == 'verified':
        return result['account']
    if result['status'] in ('unsupported', 'incompatible') and not result.get('html'):
        return _third_account({})
    raise RuntimeError(result['message'])


def _profile(config, profile_id):
    for profile in config['third_party_profiles']:
        if profile['id'] == profile_id:
            return profile
    raise ValueError('自定义服务档案不存在，请重新选择')


class RelayClient:
    def __init__(self, data_dir, crypt):
        self._path = Path(data_dir) / 'relay_config.bin'
        self._crypt = crypt
        self._lock = threading.RLock()
        self._refresh_lock = threading.Lock()
        self._last_probe = None
        self._busy = set()
        if self._path.exists():
            self._config = json.loads(crypt(self._path.read_bytes(), decrypt=True))
        else:
            self._config = dict(mode='official', base_url=DEFAULT_RELAY,
                                username='', third_party_url='', session=None, pending={})
        # Upgrade legacy credentials in memory; an ordinary save commits the encrypted migration.
        c = self._config
        c['pool_mode'] = 'auto'
        if 'third_party_profiles' not in c:
            profiles = []
            url = c['third_party_url']
            key = c.get('third_party_key', '')
            if url and key:
                profiles.append(dict(id='legacy', name=urlsplit(url).netloc, base_url=url, token=key,
                                     last_tested_at=None))
            c.update(third_party_active_id='legacy' if profiles else '', third_party_profiles=profiles,
                     third_party_key=key)

    def _save(self, **changes):
        with self._lock:
            config = {**self._config, **changes}
            if 'third_party_active_id' in changes:
                active_id = config['third_party_active_id']
                active = _profile(config, active_id) if active_id else None
                config.update(third_party_url=active['base_url'] if active else '',
                              third_party_key=active['token'] if active else '')
            tmp = self._path.with_suffix('.tmp')
            tmp.write_bytes(self._crypt(_encode(config)))
            tmp.replace(self._path)
            self._config = config

    def state(self):
        c = self._config
        session = c['session']
        pending = [dict(key=key, job_id=job.get('job_id'), recovery=_recovery(job)) for key, job in c['pending'].items()
                   if session and job['owner'] == session['owner']]
        return dict(mode=c['mode'], base_url=c['base_url'], default_base_url=DEFAULT_RELAY, pool_mode=c['pool_mode'],
                    username=c['username'], third_party_url=c['third_party_url'],
                    third_party_active_id=c['third_party_active_id'],
                    third_party_profiles=[{k: p[k] for k in ('id', 'name', 'base_url', 'last_tested_at')}
                                          for p in c['third_party_profiles']],
                    logged_in=bool(session), pending_job=bool(pending), pending_jobs=pending)

    def retire_shang_relay(self):
        with self._lock:
            c = self._config
            if c.get('mode') == 'shang_relay' or c.get('session'):
                self._save(mode='official' if c.get('mode') == 'shang_relay' else c['mode'], session=None)

    def _shang(self):
        c = self._config
        if not c['session']:
            raise ValueError('请先登录 Shang 云端')
        return Route(self, 'shang_relay', c['base_url'], c['session']['owner'], c['pool_mode'])

    def route(self):
        with self._lock:
            c = self._config
            if c['mode'] == 'official':
                return None
            if c['mode'] == 'third_party':
                profile = _profile(c, c['third_party_active_id'])
                key = profile['token']
                return Route(self, 'third_party', profile['base_url'], hashlib.sha256(key.encode()).hexdigest(),
                             key=key, profile_id=profile['id'], profile_name=profile['name'])
            return self._shang()

    def sync_artists(self, since):
        return _json(self._config['base_url'] + '/v1/artists/sync?since=' + str(int(since)))

    def ai_config(self, *, route=None):
        config = (route or self._shang())._call('ai/config')
        for item in config.get('models', []):
            item['model'] = item.get('model') or item['id']
            item['model_label'] = item.get('model_label') or item.get('label') or item.get('name') or item['model']
            item['thinking_allowed'] = (config.get('thinking_allowed') is True
                                        and item.get('thinking_allowed', True) is True)
        return config

    def ai_quote(self, action, text, draft, mode, max_output_tokens, *, model=None, thinking=False, route=None):
        body = dict(action=action, text=text, draft=draft, mode=mode, max_output_tokens=max_output_tokens)
        if model is not None:
            body.update(model=model, thinking=thinking)
        return (route or self._shang())._call('ai/quote', body)

    def ai_chat(self, action, text, draft, mode, language, max_output_tokens, max_approved_credits, *,
                model=None, thinking=False, route=None):
        route = route or self._shang()
        body = dict(action=action, text=text, draft=draft, mode=mode, language=language,
                    max_output_tokens=max_output_tokens, max_approved_credits=max_approved_credits)
        if model is not None:
            body.update(model=model, thinking=thinking)
        # Refresh before sending. Unlike a read/quote, never replay a billable POST, even on 401.
        token = self._access(route)
        return _json(route.base_url + '/v1/ai/chat', body, token=token,
                     headers={'Idempotency-Key': secrets.token_hex(16)}, timeout=180)

    def _device(self, base_url, username):
        with self._lock:
            if 'device_key' not in self._config:
                key = Ed25519PrivateKey.generate()
                self._save(device_key=base64.b64encode(key.private_bytes_raw()).decode())
            key = Ed25519PrivateKey.from_private_bytes(base64.b64decode(self._config['device_key']))
        public = base64.b64encode(key.public_key().public_bytes_raw()).decode()
        identity = hashlib.sha256(_encode([base_url, username, public])).hexdigest()
        return dict(device_id=identity, platform='windows', device_public_key=public)

    @staticmethod
    def _tokens(data, owner, refresh=None):
        expires = time.time() + data['expires_in'] if 'expires_in' in data else None
        return dict(access=data['access_token'], refresh=data.get('refresh_token', refresh),
                    expires=expires, owner=owner)

    def _access(self, route, rejected=None):
        # A refresh may rotate both tokens. Never refresh a different account for a queued task.
        # Serialize refreshes separately: switching a local profile must not wait for network I/O.
        with self._refresh_lock:
            session = self._config['session']
            if not session or session['owner'] != route.owner:
                raise ValueError('Shang 云端账号已切换，请用原账号继续')
            expired = session['expires'] is not None and time.time() >= session['expires'] - 15
            if (rejected is None and expired) or rejected == session['access']:
                if not session['refresh']:
                    raise ValueError('登录已过期，请重新登录 Shang 云端')
                result = _json(route.base_url + '/v1/auth/refresh', {'refresh_token': session['refresh']})
                with self._lock:
                    if self._config['session'] is not session:
                        raise ValueError('Shang 云端账号已切换，请用原账号继续')
                    session = self._tokens(result, route.owner, session['refresh'])
                    self._save(session=session)
            return session['access']

    def client_id(self, *, persist=False):
        with self._lock:
            cid = str(self._config.get('client_id') or '').strip()
            if not re.fullmatch(r'[A-Za-z0-9_-]{16,64}', cid):
                cid = 'desk_' + secrets.token_hex(16)
                self._config['client_id'] = cid
                if persist or self._path.exists():
                    self._save(client_id=cid)
            return cid

    def _third_connect(self, action, data):
        c = self._config
        legacy = action == 'third_party'
        url = normalize_url(data['url'] if legacy else data['base_url'], third_party=True)
        profile_id = data.get('id')
        if legacy:
            profile_id = c['third_party_active_id'] if url == c['third_party_url'] else ''
        existing = _profile(c, profile_id) if profile_id else None
        key = re.sub(r'^(?:Bearer +)+', '', (data['api_key'] if legacy else data.get('token', '')).strip(), flags=re.I)
        if not key and existing and url == existing['base_url']:
            key = existing['token']
        if not re.fullmatch(r'[!-~]+', key):
            raise ValueError('请填写完整的第三方 API Key，换站后需重新填写')

        # Reuse only a recent, matching explicit probe. Never trust a UI-supplied verification flag.
        binding = hashlib.sha256(_encode([url, key])).digest()
        probe = self._last_probe
        if action == 'third_save' and probe and probe[0] == binding and time.monotonic() < probe[1]:
            result, tested = probe[2:]
        else:
            result = _third_probe(url, key, client_id=self.client_id())
            tested = int(time.time())
            if action == 'third_test':
                self._last_probe = (binding, time.monotonic() + 60, result, tested)
                return result
        if result['status'] == 'unsupported':
            if not legacy and data.get('allow_unverified') is not True:
                raise ValueError('未提供查询接口，无法验证密钥。如需继续，请选择「仍然保存」')
        elif result['status'] != 'verified':
            raise ValueError(result['message'])
        name = data.get('name', '').strip() or (existing['name'] if existing else urlsplit(url).netloc)
        profile = dict(id=profile_id or secrets.token_hex(12), name=name, base_url=url, token=key, last_tested_at=tested)
        with self._lock:
            if any(c[field] != self._config[field] for field in ('mode', 'third_party_active_id', 'third_party_profiles')):
                raise ValueError('生图通道或档案已变化，请重新确认')
            profiles = c['third_party_profiles']
            updated = [profile if p is existing else p for p in profiles] if existing else [*profiles, profile]
            self._save(mode='third_party', third_party_profiles=updated, third_party_active_id=profile['id'],
                       client_id=self.client_id())
            self._last_probe = None
            state = self.state()
            if not legacy:
                # Hand the just-tested balance to the editor, without a second GET or a disk cache.
                account = result['account'] if result['status'] == 'verified' else _third_account({})
                state['account'] = dict(account, profile_id=profile['id'], profile_name=name)
            return state

    def _third_select(self, action, profile_id):
        with self._lock:
            c = self._config
            profile = _profile(c, profile_id)
            if action == 'third_activate':
                validate_third_url(profile['base_url'])
                self._save(mode='third_party', third_party_active_id=profile_id)
            else:
                active = c['third_party_active_id']
                if active == profile_id and c['mode'] == 'third_party':
                    raise ValueError('请先切换到其他档案或生图通道，再删除当前档案')
                self._save(third_party_profiles=[p for p in c['third_party_profiles'] if p is not profile],
                           third_party_active_id='' if active == profile_id else active)
            return self.state()

    def action(self, action, data):
        c = self._config
        if action in ('state', 'third_profiles'):
            return self.state()
        if action in ('pricing', 'products'):
            return _json(c['base_url'] + '/v1/' + action)
        if action == 'wallet':
            return self._shang().account()
        if action == 'official':
            self._save(mode='official')
        elif action in ('third_party', 'third_test', 'third_save'):
            return self._third_connect(action, data)
        elif action in ('third_activate', 'third_delete'):
            return self._third_select(action, data['id'])
        elif action in ('logout', 'set_base_url'):
            base = normalize_url(data['base_url']) if action == 'set_base_url' else c['base_url']
            if action == 'set_base_url' and base == c['base_url']:
                return self.state()
            mode = 'official' if c['mode'] == 'shang_relay' else c['mode']
            self._save(mode=mode, base_url=base, username='', session=None)
        elif action in ('login', 'otp', 'register', 'shang_relay'):
            base = normalize_url(data.get('base_url', c['base_url']))
            if action == 'otp':
                return _json(base + '/v1/auth/email/otp', {'email': data['email'].strip()})
            if action == 'shang_relay':
                if not c['session'] or c['base_url'] != base:
                    raise ValueError('请先登录此服务器')
                self._save(mode=action)
            else:
                username = data['username'].strip()
                fields = dict(username=username, **self._device(base, username))
                if 'password' in data:
                    fields['password'] = data['password']
                if action == 'register':
                    fields.update(email=data['email'].strip(), otp_code=data['otp_code'].strip())
                path = 'login' if action == 'login' else 'email/register'
                result = _json(base + '/v1/auth/' + path, fields)
                if action == 'register' and 'access_token' not in result:
                    return dict(self.state(), initial_password=result.get('initial_password'), logged_in=False)
                owner = hashlib.sha256(_encode([base, result.get('user_id', username)])).hexdigest()
                self._save(mode='shang_relay', base_url=base, username=username,
                           session=self._tokens(result, owner))
                return dict(self.state(), initial_password=result.get('initial_password'))
        else:
            return self._shang()._service(action, data)
        return self.state()

    def _record(self, key, job=None):
        with self._lock:
            pending = self._config['pending'].copy()
            if job is None:
                del pending[key]
                self._save(pending=pending)
            else:
                pending[key] = job
                self._save(pending=pending, last_job=dict(idempotency_key=key, job_id=job.get('job_id')))

    @contextmanager
    def _transaction(self, owner, body, requested):
        with self._lock:
            if body is None:
                saved = self._config['pending']
                key = next((k for k, item in saved.items() if item['owner'] == owner and k not in self._busy
                            and (requested is None or k == requested or item.get('job_id') == requested)), None)
                if key is None:
                    raise ValueError('没有可续领的任务，或任务仍在执行')
                job = saved[key]
            else:
                key = secrets.token_hex(16)
                job = dict(owner=owner, body=dict(body, idempotency_key=key))
            self._busy.add(key)
        try:
            yield key, job
        except Exception as error:
            with self._lock:
                pending = self._config['pending']
                if key in pending:
                    error.recovery = _recovery(pending[key])
                    error.relay_key = key
                    if body is None and key != next(reversed(pending)):
                        # Persist the rotation even for a transient failure or a restart.
                        rotated = pending.copy()
                        rotated[key] = rotated.pop(key)
                        try:
                            self._save(pending=rotated)
                        except OSError:
                            logging.warning('云端任务轮转失败，已保留原记录', exc_info=True)
            raise
        finally:
            with self._lock:
                self._busy.remove(key)


def _job_input(operation, payload):
    if operation == 'generate-image':
        action = payload['action']
        model = payload['model'].removesuffix('-inpainting')
        source = payload['parameters']
        params = {name: source[name] for name in ('width', 'height', 'steps', 'strength') if name in source}
        refs = sum(len(source.get(k, [])) for k in ('reference_image_multiple', 'director_reference_images'))
        params['ref_count'] = source.get('ref_count', refs)
    elif operation == 'augment-image':
        action = model = 'director'
        params = {name: payload[name] for name in ('width', 'height', 'req_type')}
        params['saver'] = params['width'] * params['height'] <= 1048576
    elif operation == 'upscale':
        action = 'upscale'
        model = payload.get('model', 'nai-diffusion-5-curated')
        if 'image' in payload:
            with Image.open(io.BytesIO(_pixels(payload['image']))) as source:
                width, height = source.size
        else:
            width, height = payload['width'], payload['height']
        params = dict(width=width, height=height, mode='desktop_fit')
    else:
        raise ValueError('不支持的生图操作')
    return dict(operation=action, model=model, parameters=params, pool_mode='auto')


def _pixels(value):
    return base64.b64decode(value.split(',', 1)[-1], validate=True)


def _mime(raw):
    if raw.startswith(b'\xff\xd8'):
        return 'image/jpeg'
    if raw.startswith(b'RIFF') and raw[8:12] == b'WEBP':
        return 'image/webp'
    return 'image/png'


@dataclass(frozen=True)
class Route:
    """The queue binds a channel, origin, user and pool, not a rotating access token."""
    client: RelayClient
    mode: str
    base_url: str
    owner: str
    pool_mode: str = ''
    key: str = field(default='', repr=False)
    profile_id: str = ''
    profile_name: str = ''

    @property
    def queue_key(self):
        return f'{self.mode}:{self.base_url}:{self.owner}'

    def _call(self, path, body=None, *, mime=None, check=None, timeout=None):
        url = self.base_url + '/v1/' + path
        token = self.client._access(self)
        if check:
            check()
        try:
            return _json(url, body, token=token, mime=mime, timeout=timeout)
        except RelayError as error:
            if error.status != 401:
                raise
        token = self.client._access(self, token)
        if check:
            check()
        return _json(url, body, token=token, mime=mime, timeout=timeout)

    def _service(self, action, data):
        if action in ('orders', 'keys'):
            return self._call({'orders': 'payments/orders', 'keys': 'api-keys'}[action])
        if action == 'order':
            if data['channel'] not in ('manual', 'epay', 'afdian'):
                raise ValueError('请选择人工收款、易支付或爱发电')
            body = dict(sku=data['sku'], channel=data['channel'])
            if 'type' in data:
                pay_type = data['type']
                if data['channel'] != 'epay' or pay_type not in ('wxpay', 'alipay'):
                    raise ValueError('请选择微信支付或支付宝')
                body['type'] = pay_type
            return self._call('payments/orders', body)
        if action == 'check_order':
            return self._call('payments/orders/' + _id(data['id']) + '/check', {})
        if action == 'cancel_order':
            return self._call('payments/orders/' + _id(data['id']) + '/cancel', {})
        if action == 'proof':
            return self._call('payments/orders/' + _id(data['id']) + '/proof',
                              dict(proof_note=data['proof_note'], proof_ref=data['proof_ref']))
        if action == 'redeem':
            return self._call('cdk/redeem', dict(code=data['code'].strip()))
        if action == 'create_key':
            daily = data.get('daily_credit_limit', 0)
            total = data['credit_limit']
            if any(type(n) is not int or n < 0 for n in (daily, total)):
                raise ValueError('每日和累计积分上限必须是非负整数，0 表示不限')
            return self._call('api-keys', dict(name=data['name'], daily_credit_limit=daily, credit_limit=total))
        if action == 'revoke_key':
            return self._call('api-keys/' + _id(data['id']) + '/revoke', {})
        raise ValueError('不支持的云端操作')

    def desktop_portal_ticket(self):
        if self.mode != 'shang_relay':
            return ''
        data = self._call('account/desktop-portal-ticket', {})
        return data.get('ticket', '') if isinstance(data, dict) else ''

    def account(self):
        if self.mode == 'third_party':
            return dict(_subscription(self.base_url, self.key, client_id=self.client.client_id()),
                        profile_id=self.profile_id, profile_name=self.profile_name)
        data = self._call('account/summary')
        reserved = data.get('reserved', 0)
        available = data.get('available', data['balance'] - reserved)
        return dict(mode=self.mode, pool_mode=self.pool_mode, active=True, tier=0, usage=None,
                    anlas=available, balance=data['balance'], reserved=reserved, balance_unknown=False,
                    ai_hosted_enabled=data.get('ai_hosted_enabled', False),
                    ai_paid_credits=data.get('ai_paid_credits', 0),
                    membership=data.get('membership'),
                    daily_remaining=data.get('daily_remaining'),
                    daily_credit_limit=data.get('daily_credit_limit'))

    def _assets(self, payload, check):
        # Only known image fields are binary. In particular a long prompt is never a file.
        blobs, refs = {}, []

        def visit(value, name=''):
            if isinstance(value, dict):
                return {k: visit(v, k) for k, v in value.items()}
            if isinstance(value, list):
                return [visit(v, name) for v in value]
            if value and name in ('image', 'mask', 'director_reference_images', 'reference_image',
                                  'reference_image_multiple', 'reference_images'):
                raw = _pixels(value)
                if len(raw) > 8 * 1024 * 1024:
                    raise ValueError('单张云端素材不能超过 8 MiB')
                digest = hashlib.sha256(raw).hexdigest()
                blobs.setdefault(digest, raw)
                ref = {'$asset': digest}
                refs.append(ref)
                return ref
            return value

        upstream = visit(payload)
        if not blobs:
            return upstream, []
        assets = [dict(sha256=h, size=len(raw), mime=_mime(raw)) for h, raw in blobs.items()]
        resolved = self._call('assets/resolve', {'assets': assets}, check=check)['assets']
        ids = {}
        for item, source in zip(resolved, assets, strict=True):
            digest = item.get('sha256', source['sha256'])
            aid = item.get('asset_id') or item['upload_id']
            if item.get('status') == 'upload_required' or item.get('upload_required') or item.get('upload_id'):
                raw = blobs[digest]
                receipt = self._call('assets/' + _id(aid), raw, mime=_mime(raw), check=check)
                if receipt.get('sha256', digest) != digest or receipt.get('asset_id', aid) != aid:
                    raise ValueError('上传素材的标识或 SHA-256 校验失败')
            ids[digest] = aid
        for ref in refs:
            ref['$asset'] = ids[ref['$asset']]
        return upstream, [ids[h] for h in blobs]

    def _price(self, job):
        result = self._call('jobs/quote', job)
        # The quote can report a concrete route. Only the approved price limits the automatic request.
        credits = result['quoted_credits']
        if type(credits) is not int or credits < 0:
            raise ValueError('服务器积分报价无效')
        return credits

    def quote(self, operation, payload):
        return self._price(_job_input(operation, payload))

    def request(self, operation, payload, max_approved_credits, *, cancelled=None, shutdown=None, archive=None):
        check = _cancel_check(cancelled, shutdown)
        check()
        if self.mode == 'third_party':
            with _open(self.base_url + '/ai/' + operation, payload, token=self.key, third_party=True,
                       headers={'Accept': 'application/zip', 'X-Client-Id': self.client.client_id()}) as response:
                raw = _image_result(response.read())
                if 'html' in response.headers.get('Content-Type', '').lower() or raw.lstrip().startswith(b'<'):
                    raise ValueError('自定义服务返回了网页，未收到图片，请检查服务地址')
            return raw if archive is None else archive(raw)
        job = _job_input(operation, payload)
        amount = self._price(job)
        check()
        if amount > max_approved_credits:
            raise RelayError(409, 'APPROVAL_REQUIRED')
        upstream, ids = self._assets(payload, check)
        check()
        job.update(upstream_payload=upstream, asset_ids=ids, max_approved_credits=amount)
        return self._run(job, None, check, shutdown, archive)

    def resume(self, key=None, *, cancelled=None, shutdown=None, archive=None):
        if self.mode != 'shang_relay':
            raise ValueError('请先切换到 Shang 云端')
        return self._run(None, key, _cancel_check(cancelled, shutdown), shutdown, archive)

    def _submit(self, key, job, resuming, check):
        recorded = resuming

        def before_post():
            nonlocal recorded
            check()
            if not recorded:
                # A failed token refresh is not a submission. Persist the exact
                # approved request only after authentication, before sending it.
                self.client._record(key, job)
                recorded = True
                check()

        check()
        try:
            reply = self._call('jobs', job['body'], check=before_post)
        except (RelayCancelled, UnsentConnectionError, RelayError) as error:
            # A failed retry cannot disprove acceptance of the earlier POST.
            rejected = not isinstance(error, RelayError) or (400 <= error.status < 500 and error.status != 408)
            if recorded and not resuming and rejected:
                self.client._record(key)
            raise
        job = dict(owner=self.owner, job_id=reply['job_id'])
        self.client._record(key, job)
        return job

    def _run(self, body, requested, check, shutdown, archive):
        with self.client._transaction(self.owner, body, requested) as (key, job):
            partial = self.client._path.with_name('relay_' + key + '.part')
            if 'job_id' not in job:
                job = self._submit(key, job, body is None, check)
            check()
            if job.get('stage') == 'downloaded':
                try:
                    raw = _verified_bytes(partial, job['bytes'], job['sha256'])
                except (ValueError, FileNotFoundError):
                    self.client._record(key, dict(owner=self.owner, job_id=job['job_id']))
                    raise
            else:
                rotate = body is None and len(self.client.state()['pending_jobs']) > 1
                raw = self._claim(job, key, partial, check, shutdown, rotate)
            check()
            payload = _image_result(raw)
            if archive is None:
                return payload
            result = archive(payload)
            # The archive callback only returns after the local transaction commits.
            try:
                self.client._record(key)
                partial.unlink(missing_ok=True)
            except OSError:
                logging.warning('云端图片已归档，但清理任务或缓存失败：%s', partial, exc_info=True)
            return result

    def _claim(self, job, key, partial, check, shutdown, rotate):
        path = 'jobs/' + _id(job['job_id'])
        try:
            meta = self._poll(path, check, shutdown, rotate)
            failed = meta['status'].upper() in ('FAILED', 'RELEASED', 'CANCELLED')
            if not failed:
                raw = _download(self.base_url + '/v1/' + path + '/result', meta, partial, check)
        except UnsentConnectionError as error:
            # The failed GET is safe to repeat; the paid POST is not.
            raise RuntimeError('任务已提交，网络中断，请在账号面板续领，勿重复生图') from error
        except RelayError as error:
            if error.status == 410 or error.code == 'DOWNLOAD_BUDGET_EXCEEDED':
                self.client._record(key)
                partial.unlink(missing_ok=True)
            raise
        if failed:
            self.client._record(key)
            partial.unlink(missing_ok=True)
            raise RelayError(409, meta.get('error_code') or meta['status'])
        self.client._record(key, dict(job, stage='downloaded', sha256=meta['sha256'], bytes=len(raw)))
        return raw

    def _poll(self, path, check, shutdown, rotate):
        deadline = time.monotonic() + 900
        while time.monotonic() < deadline:
            check()
            meta = self._call(path, check=check, timeout=5)
            status = meta['status'].upper()
            if status in ('SETTLED', 'COMPLETED', 'SUCCEEDED', 'READY'):
                if not meta.get('claim_token'):
                    raise ValueError('服务器未返回领取凭证，请稍后续领')
                return meta
            if status in ('FAILED', 'RELEASED', 'CANCELLED'):
                return meta
            if status == 'EXPIRED':
                raise RelayError(410, 'RESULT_EXPIRED')
            if status == 'UNCERTAIN':
                raise RuntimeError('服务器正在核对任务，请稍后续领，不要重复提交')
            if status not in ('QUEUED', 'RUNNING', 'PENDING', 'PROCESSING'):
                raise ValueError('服务器返回了未知的任务状态，请稍后续领')
            if rotate:
                raise RuntimeError('任务仍在生成，已移至队尾，可先领取其他任务')
            if shutdown is None:
                time.sleep(1)
            else:
                shutdown.wait(1)
        raise TimeoutError('任务等待超时，请稍后在账号面板续领')


def _download(url, meta, partial, check):
    expected = meta.get('sha256')
    total = meta.get('bytes')
    if not isinstance(expected, str) or not re.fullmatch(r'[a-fA-F0-9]{64}', expected):
        raise ValueError('服务端结果 SHA-256 无效')
    if total is not None and (type(total) is not int or not 0 < total <= 64 * 1024 * 1024):
        raise ValueError('服务端结果大小无效')
    offset = partial.stat().st_size if partial.exists() else 0
    interruptions = 0
    while total is None or offset < total:
        check()
        headers = {'X-Claim-Token': meta['claim_token']}
        if offset:
            headers['Range'] = f'bytes={offset}-'
        with _open(url, headers=headers, timeout=5) as response:
            check()  # A full response can replace an earlier partial; don't truncate it on shutdown.
            if response.status == 206:
                match = re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)', response.headers.get('Content-Range', ''))
                if not match:
                    raise ValueError('续领响应缺少有效的 Content-Range')
                start, end, size = map(int, match.groups())
                if start != offset or not start <= end < size or total is not None and total != size:
                    raise ValueError('续领分片位置或长度不一致')
                total = size
                stop = end + 1
            elif response.status == 200:
                offset = 0  # A server ignoring Range sent a new full response.
                if total is None:
                    total = int(response.headers['Content-Length'])
                stop = total
            else:
                raise ValueError('云端结果响应状态无效')
            with partial.open('ab' if offset else 'wb') as stream:
                while offset < stop:
                    check()
                    try:
                        chunk = response.read1(min(65536, stop - offset))
                    except http.client.IncompleteRead as error:
                        offset += stream.write(error.partial)
                        break
                    except (ConnectionError, TimeoutError):
                        break
                    if not chunk:
                        break
                    offset += stream.write(chunk)
            if offset < stop:
                interruptions += 1
                if interruptions >= 3:
                    raise RuntimeError('下载中断，已保留进度，请稍后续领')
    return _verified_bytes(partial, total, expected)


def _verified_bytes(partial, total, expected):
    raw = partial.read_bytes()
    if len(raw) != total or hashlib.sha256(raw).hexdigest() != expected.lower():
        partial.unlink()
        raise ValueError('云端结果 SHA-256 校验失败，已丢弃坏包，请重新续领')
    return raw
