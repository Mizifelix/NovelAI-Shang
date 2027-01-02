"""NovelAI-Shang L1: signed UI files only; the bundled UI is always the recovery image."""

import base64
import hashlib
import json
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import re
import shutil
import tempfile
import threading
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import Request

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from network_transport import open_response


PUBLIC_KEY_B64 = 'fG6bE3fzxfJVINjG3xyWEPSF7FepF2CatYKfQfdTcFs='
_BUILTIN = Path(__file__).resolve().parent / 'ui'


def _public_layout():
    return json.loads((_BUILTIN / 'ui-manifest.json').read_bytes())


def _check_layout(directory, files):
    # A signed bundle can target a different edition. Never drop public scripts or styles.
    layout = _public_layout()
    if 'ui-manifest.json' in files and json.loads((directory / 'ui-manifest.json').read_bytes()) != layout:
        raise ValueError('热更新清单与公开版界面不兼容')
    if 'index.html' in files:
        html = (directory / 'index.html').read_text(encoding='utf-8')
        if html.count('/* APP_CSS */') != 1 or any(html.count('// ' + marker) != 1 for marker, _ in layout['scripts']):
            raise ValueError('热更新缺少公开版界面入口')


def _version(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', value):
        raise ValueError('热更新版本号无效')
    return tuple(map(int, value.split('.')))


def _directory(url):
    parts = urlsplit(url)
    local = parts.scheme == 'http' and parts.hostname in ('127.0.0.1', '::1')
    if ((parts.scheme != 'https' and not local) or not parts.hostname or parts.username is not None
            or parts.query or parts.fragment or not url.endswith('/') or '\\' in url):
        raise ValueError('热更新下载源必须是 HTTPS 目录地址')
    return url


def _hashed_name(name, digest):
    path = PurePosixPath(name)
    if (not name or name != path.as_posix() or path.is_absolute()
            or re.search(r'[\x00-\x1f\\:*?"<>|%#]', name)
            or any(part.startswith('.') or part.endswith((' ', '.')) or PureWindowsPath(part).is_reserved()
                   for part in name.split('/'))):
        raise ValueError('热更新清单含不安全的文件路径')
    return path.with_name(f'{path.stem}.{digest[:8]}{path.suffix}').as_posix()


def _verify(data, signature, shell_version):
    public = Ed25519PublicKey.from_public_bytes(base64.b64decode(PUBLIC_KEY_B64, validate=True))
    try:
        raw = base64.b64decode(signature, validate=True)
        if base64.b64encode(raw) != signature:
            raise ValueError
        public.verify(raw, data)
    except (InvalidSignature, ValueError) as exc:
        raise ValueError('热更新 Ed25519 签名验证失败') from exc
    # The signature covers the exact response bytes, not re-serialized JSON.
    manifest = json.loads(data)
    try:
        if (manifest['algorithm'] != 'ed25519' or manifest['channel'] != 'stable'
                or type(manifest['sequence']) is not int or manifest['sequence'] <= 0
                or not isinstance(manifest['sources'], list)
                or not isinstance(manifest['files'], dict) or not manifest['files']):
            raise ValueError('热更新清单无效')
        _version(manifest['bundle_version'])
        if _version(manifest['min_shell_version']) > shell_version:
            raise ValueError('请先升级桌面端至 ' + manifest['min_shell_version'] + ' 或更高版本')
        for source in manifest['sources']:
            if urlsplit(_directory(source)).path.rstrip('/').endswith('/ota-private'):
                raise ValueError('热更新下载源与客户端通道不符')
        layout = _public_layout()
        allowed = {'index.html', 'ui-manifest.json', *layout['styles']}
        allowed.update(name for _, name in layout['scripts'])
        names = set()
        for name, meta in manifest['files'].items():
            digest = meta['sha256']
            if (not re.fullmatch('[0-9a-f]{64}', digest) or meta['path'] != _hashed_name(name, digest)
                    or type(meta['size']) is not int or meta['size'] < 0 or name.casefold() in names):
                raise ValueError('热更新文件清单有误或存在重名')
            if name not in allowed:
                raise ValueError('热更新文件不在公开版界面清单中')
            names.add(name.casefold())
    except (KeyError, TypeError, AttributeError) as exc:
        raise ValueError('热更新清单格式错误') from exc
    return manifest


def _fetch(url, limit):
    with open_response(Request(url, headers={'Cache-Control': 'no-cache'}), timeout=30) as response:
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError('热更新文件超过预期大小')
        return data


def _matches(path, meta):
    if path.resolve() != path or not path.is_file() or path.stat().st_size != meta['size']:
        return False
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() == meta['sha256']


class OTAUpdater:
    def __init__(self, data_dir, shell_version, base_url='https://nai.shangworlds.com'):
        self._root = Path(data_dir).resolve() / 'ota'
        self._state = self._root / 'state.json'
        self._version = _version(shell_version)
        self._base = _directory(base_url.rstrip('/') + '/')
        self._lock = threading.RLock()
        self._install = threading.Lock()
        self._timer = None
        self._sequence = 0
        self._slot = 'builtin'
        self._files = {}
        self._boot = 'ready'
        if self._state.exists() and self._root.resolve() == self._root:
            self._restore()

    @property
    def active(self):
        return self._slot != 'builtin'

    @property
    def generation(self):
        return self._sequence if self.active else 0

    def verified_ui(self):
        """Hold this lock across assembling one page from multiple resolve_ui_file calls."""
        return self._lock

    def _slot_manifest(self, directory):
        if directory.resolve() != directory:
            raise ValueError('热更新槽位异常')
        return _verify((directory / '.manifest').read_bytes(),
                       (directory / '.manifest.sig').read_bytes(), self._version)

    def _restore(self):
        try:
            state = json.loads(self._state.read_bytes())
            if type(state['sequence']) is not int or state['sequence'] < 0:
                raise ValueError('热更新序号损坏')
            self._sequence = state['sequence']
            slot = state['active']
            if slot == 'builtin':
                return
            if slot not in ('A', 'B') or state['boot'] not in ('pending', 'ready'):
                raise ValueError('上次更新未正常启动')
            directory = self._root / slot
            manifest = self._slot_manifest(directory)
            files = manifest['files']
            if (manifest['sequence'] != self._sequence
                    or not all(_matches(directory / name, meta) for name, meta in files.items())):
                raise ValueError('热更新文件已损坏')
            _check_layout(directory, files)
            self._slot, self._files, self._boot = slot, files, state['boot']
        except (OSError, KeyError, TypeError, ValueError, RuntimeError):
            # Includes a crash between the first navigation and the UI's READY signal.
            # A broken state file must not lower the high-water mark to zero.
            for name in ('A', 'B'):
                try:
                    signed = self._slot_manifest(self._root / name)
                except (OSError, ValueError, RuntimeError):
                    continue
                self._sequence = max(self._sequence, signed['sequence'])
            self.rollback_to_builtin()

    def _commit(self, slot, sequence, files, boot):
        if self._root.resolve() != self._root:
            raise ValueError('热更新目录指向了其他位置')
        self._root.mkdir(parents=True, exist_ok=True)
        state = {'active': slot, 'sequence': sequence, 'boot': boot}
        with tempfile.NamedTemporaryFile(dir=self._root, delete_on_close=False) as stream:
            stream.write(json.dumps(state).encode())
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            os.replace(stream.name, self._state)
        if self._timer is not None:
            self._timer.cancel()
            self._timer = None
        self._slot, self._sequence, self._files, self._boot = slot, sequence, files, boot

    def _candidate(self):
        url = self._base + 'v1/ota/manifest'
        try:
            data = _fetch(url, 2 * 1024 * 1024)
        except HTTPError as exc:
            if exc.code != 404:
                raise
            exc.close()
            return None
        signature = _fetch(url + '.sig', 128)
        manifest = _verify(data, signature, self._version)
        if manifest['sequence'] < self._sequence:
            raise ValueError('拒绝回退热更新序号')
        return manifest, data, signature

    def check_update(self):
        candidate = self._candidate()
        if candidate is None:
            return {'available': False, 'message': '当前已是最新内置版'}
        manifest = candidate[0]
        version = manifest['bundle_version']
        available = manifest['sequence'] > self._sequence
        return {'available': available, 'sequence': manifest['sequence'], 'version': version,
                'notes': str(manifest.get('notes') or '').strip()[:160],
                'message': f'可更新至 {version}' if available else '暂无更新版本'}

    def _stage(self, directory, previous, manifest):
        sources = manifest['sources'] or [self._base + 'ota/']
        for name, meta in manifest['files'].items():
            destination = directory / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            prior = previous / name
            if _matches(prior, meta):
                shutil.copyfile(prior, destination)
            else:
                for index, source in enumerate(sources):
                    try:
                        data = _fetch(source + quote(meta['path']), meta['size'])
                        break
                    except (HTTPError, RuntimeError):
                        if index + 1 == len(sources):
                            raise
                destination.write_bytes(data)
            if not _matches(destination, meta):
                raise ValueError(f'热更新 SHA-256 校验失败：{name}')

    def apply_update(self):
        # Download outside the reader lock: the old page remains usable until the atomic commit.
        with self._install:
            current = self._slot
            candidate = self._candidate()
            if candidate is None:
                return {'applied': False, 'message': '当前已是最新内置版'}
            manifest, data, signature = candidate
            sequence = manifest['sequence']
            if sequence <= self._sequence:
                raise ValueError('热更新序号必须严格递增')
            if self._root.resolve() != self._root:
                raise ValueError('热更新目录指向了其他位置')
            self._root.mkdir(parents=True, exist_ok=True)
            previous = _BUILTIN if current == 'builtin' else self._root / current
            target = 'B' if current == 'A' else 'A'
            slot = self._root / target
            with tempfile.TemporaryDirectory(dir=self._root) as temporary:
                stage = Path(temporary) / target
                self._stage(stage, previous, manifest)
                _check_layout(stage, manifest['files'])
                (stage / '.manifest').write_bytes(data)
                (stage / '.manifest.sig').write_bytes(signature)
                with self._lock:
                    if self._slot != current:
                        raise ValueError('下载期间已回退内置版，本次更新未激活')
                    if slot.resolve() != slot:
                        raise ValueError('热更新槽位指向了其他位置')
                    if slot.exists():
                        shutil.rmtree(slot)
                    stage.replace(slot)
                    self._commit(target, sequence, manifest['files'], 'pending')
            return {'applied': True, 'active': target, 'sequence': sequence,
                    'message': f"已应用 {manifest['bundle_version']}，重新载入后生效"}

    def rollback_to_builtin(self):
        with self._lock:
            self._commit('builtin', self._sequence, {}, 'ready')
            return {'active': 'builtin', 'message': '已回退至内置版'}

    def resolve_ui_file(self, name):
        with self._lock:
            if name not in self._files:
                return None
            path = self._root / self._slot / name
            try:
                valid = _matches(path, self._files[name])
            except (OSError, RuntimeError):
                valid = False
            if valid:
                return path
            self.rollback_to_builtin()
            return None

    def watch_ready(self, reload_builtin):
        with self._lock:
            if self._boot == 'pending':
                self._reload_builtin = reload_builtin
                self._watch_boot_phase('starting', 30)

    def _watch_boot_phase(self, phase, seconds):
        generation = self.generation
        reload_builtin = self._reload_builtin

        def timeout():
            with self._lock:
                if self.generation != generation or self._boot != phase:
                    return
                self.rollback_to_builtin()
            reload_builtin()

        self._commit(self._slot, generation, self._files, phase)
        self._timer = threading.Timer(seconds, timeout)
        self._timer.daemon = True
        self._timer.start()

    def mark_started(self, generation):
        with self._lock:
            # One bridge heartbeat buys time for the gallery, never an unlimited lease.
            if generation == self.generation and self._boot == 'starting':
                self._watch_boot_phase('initializing', 180)

    def mark_ready(self, generation):
        with self._lock:
            # Older signed pages send READY without the new bridge heartbeat.
            if generation == self.generation and self._boot in ('starting', 'initializing'):
                self._commit(self._slot, generation, self._files, 'ready')
