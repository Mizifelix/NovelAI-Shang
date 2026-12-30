"""Offline, rendered desktop interaction test. Never opens a user's library."""
import html
import io
import json
import os
from pathlib import Path
import re
import subprocess
import unittest

from PIL import Image
import app
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent


def desktop_page():
    with TemporaryDirectory(prefix='walkthrough_', dir=ROOT) as temp:
        api = app.Api(Path(temp))
        try:
            for state in ('completed', 'skipped', 'off', ''):
                api.save_walkthrough(state)
                assert api.bootstrap()['walkthrough_v1'] == state
            data = {}
            for i in range(4):
                pic = io.BytesIO()
                Image.new('RGB', (640, 896), (70 + i * 35, 100, 120)).save(pic, 'PNG')
                key = api._store.archive(pic.getvalue(), str(i), app.DEFAULT, 'AB'[i // 2])
                data[key] = api.image(key)
            reads = {name: getattr(api, name)() for name in (
                'folder_preferences', 'gallery_view', 'workspace_ui', 'workspace_tabs',
                'ai_review_settings', 'post_gen_review_settings', 'artist_styles', 'artist_categories', 'artist_sites',
                'workflow_index', 'ai_quick_tools', 'ai_skills', 'chatgpt_status', 'ai_chat_mode',
                'image_organizing_settings', 'character_sort_settings', 'ai_state')}
            reads.update(bootstrap=api.bootstrap('saved'), ai_workspace_state=api.ai_workspace_state('draft'),
                         background_image='', quote_cost={'known': False}, continuous_last=None,
                         ai_request_status=None, ai_ready_local_models={'models': []},
                         ai_pending_attachment_ids=[], prompt_tag_index=[])
            views = {str(folder): api.gallery_snapshot('', False, folder) for folder in ('A', 'B', None)}
        finally:
            api.close()
    fixture = json.dumps([reads, data, views], ensure_ascii=False).replace('<', r'\u003c')
    script = (ROOT / 'test_walkthrough.js').read_text(encoding='utf8')
    return app.render_ui_html(ROOT / 'ui').replace('</body></html>',
        '<script>const walkthroughFixture=' + fixture + ';\n' + script + '</script></body></html>')


class WalkthroughTest(unittest.TestCase):
    def test_desktop(self):
        with TemporaryDirectory(prefix='walkthrough_', dir=ROOT) as temp:
            page = Path(temp) / 'index.html'
            page.write_text(desktop_page(), encoding='utf8')
            chrome = Path(os.environ['PROGRAMFILES']) / 'Google/Chrome/Application/chrome.exe'
            cmd = [os.environ.get('CHROME_BIN', str(chrome)), '--headless=new', '--no-first-run',
                   '--disable-gpu', '--in-process-gpu', '--no-sandbox', '--disable-component-update',
                   '--disable-background-networking', '--disable-sync', '--disable-extensions',
                   '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:9',
                   '--force-prefers-reduced-motion', '--virtual-time-budget=10000', '--dump-dom']
            for size in ('1440,980', '1080,720', '1080,1150'):
                with self.subTest(size=size):
                    self.verify(cmd, page, 'verify', size, {'steps': 13, 'screens': 13, 'errors': [], 'done': True})
            self.verify(cmd, page, 'first', '1440,980', {'steps': 1, 'errors': []})

    def verify(self, cmd, page, case, size, expected):
        cmd = [*cmd, '--window-size=' + size, '--user-data-dir=' + str(page.parent / (case + size)),
               page.as_uri() + '#' + case]
        self.maxDiff = None
        proc = subprocess.run(cmd, capture_output=True, encoding='utf8', timeout=45, check=True)
        report = re.search(r'<pre id="walk-report"[^>]*>(.*?)</pre>', proc.stdout, re.S)
        self.assertIsNotNone(report)
        result = json.loads(html.unescape(report[1]))
        self.assertEqual(result, expected, result)


if __name__ == '__main__':
    unittest.main()
