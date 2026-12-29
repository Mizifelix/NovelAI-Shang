"""2.0.157 regression tests. No production accounts, downloads or paid operations."""
import base64
from http.client import HTTPResponse
from pathlib import Path
import sqlite3
import threading
import unittest
from unittest.mock import MagicMock, Mock, patch

import app
from generation_queue import GenerationLocked, GenerationQueue
from test_app import check_ui, fixture
from test_relay_client import Offline, result_zip
from test_storage_support import TemporaryLibrary


class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryLibrary()))
        self.api = app.Api(self.root)
        self.addCleanup(self.api.close)
        self.store = self.api._store

    def test_p0_01_rollback_rename_failure_keeps_the_only_copy(self):
        iid = self.store.archive(fixture()[0], 'original')
        paths = self.store.image_paths(self.store.run('SELECT * FROM images')[0])
        original = paths['image.png'].read_bytes()
        unlink, rename = Path.unlink, Path.rename

        def fail_thumbnail(path, *args, **kwargs):
            if path == paths['thumbnail.jpg']:
                raise PermissionError('thumbnail locked')
            return unlink(path, *args, **kwargs)

        def fail_restore(path, destination):
            if destination == paths['image.png']:
                raise PermissionError('restore blocked')
            return rename(path, destination)

        with (patch.object(Path, 'unlink', fail_thumbnail),
              patch.object(Path, 'rename', fail_restore),
              self.assertRaisesRegex(RuntimeError, '未恢复.*restore blocked') as failure):
            self.store.delete_image(iid)
        staging, = self.root.glob('.delete-*')
        self.assertIn(str(staging), str(failure.exception))
        self.assertIn(str(paths['image.png']), str(failure.exception))
        self.assertIn(original, [p.read_bytes() for p in staging.iterdir()])
        self.assertEqual(self.store.run('SELECT id FROM images')[0]['id'], iid)

    def test_p0_01_committed_cleanup_failure_is_warning_only(self):
        iid = self.store.archive(fixture()[0], 'committed')
        with patch.object(Path, 'rmdir', side_effect=PermissionError('locked')), self.assertLogs(level='WARNING') as log:
            self.assertEqual(self.store.delete_images([iid]), 1)
        self.assertIn('.delete-', log.output[0])
        self.assertFalse(self.store.run('SELECT * FROM images'))

    def test_p1_04_lazy_pixels_pinned_seed_and_no_account_drift(self):
        iid = self.store.archive(fixture()[0], 'source')
        draft = dict(app.DEFAULT, positive='original', seed='', count=50,
                     image_edit=dict(mode='img2img', strength=.6, source_image_id=iid))
        self.api._token = Mock(return_value='test account')
        self.api.account = Mock(return_value=dict(tier=3, active=True, anlas=10000, usage=None))
        binding = self.api.quote_cost(draft, True)['account_binding']
        destination = dict(folder='', account_binding=binding)
        self.api._request = Mock(side_effect=[GenerationLocked('busy', 0), result_zip()])
        run = self.api._generation_queue.run

        def enter_queue(token, rid, operation):
            build.assert_not_called()
            pixels.assert_not_called()
            draft.update(positive='mutated', seed=123)
            destination['folder'] = 'other'
            return run(token, rid, operation)

        with (patch.object(self.api._generation_queue, 'run', enter_queue),
              patch('app.build_request', wraps=app.build_request) as build,
              patch.object(self.api, '_gallery_image_path', wraps=self.api._gallery_image_path) as pixels,
              patch('app.secrets.randbelow', return_value=789)):
            result = self.api.generate(draft, 1000, destination=destination)
        self.assertEqual(result['status'], 'generated')
        self.assertEqual(len(self.api._request.call_args_list), 2)
        for call in self.api._request.call_args_list:
            body = call.args[1]
            self.assertEqual((body['input'], body['parameters']['seed']), ('original', 789))
            self.assertTrue(body['parameters']['image'])
        self.assertEqual(self.api.image_folder(result['ids'][0]), '')
        self.api._token.return_value = 'another account'
        with self.assertRaisesRegex(ValueError, '账号'):
            self.api.generate(draft, 1000, destination=destination)
        self.assertEqual(self.api._request.call_count, 2)

    def test_p1_05_book_and_shelf_commit_together(self):
        page = dict(trees=[], slots=[], bubbles=[], title='before')
        self.api.save_manga_project('book', page)
        self.store.run("""CREATE TRIGGER deny_shelf BEFORE INSERT ON state
                       WHEN NEW.key='manga_page:shelf:v1' BEGIN SELECT RAISE(ABORT,'full'); END""")
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'full'):
            self.api.save_manga_project('book', dict(page, title='edited'), page)
        self.assertEqual(self.api.manga_project('book'), page)
        self.assertIsNone(self.api.manga_project('shelf:v1'))

    def test_p1_06_close_timeout_reopens_queue_and_allows_second_close(self):
        webview = MagicMock()
        window = webview.create_window.return_value
        closing = window.events.closing
        window.evaluate_js.return_value = True
        with (patch.dict('sys.modules', webview=webview),
              patch('sys.argv', ['app.py', '--data-dir', str(self.root)]),
              patch('app._start_ui_server', return_value=(MagicMock(), 'offline')),
              patch('app.threading.Thread') as thread):
            app.main()
            api = webview.create_window.call_args.kwargs['js_api']
            close = closing.__iadd__.call_args.args[0]
            with (patch.object(api._generation_queue, 'wait_idle', return_value=False) as wait,
                  self.assertLogs(level='WARNING')):
                close()
                thread.call_args.kwargs['target']()
                self.assertLessEqual(wait.call_args.args[0], app.CLOSE_TIMEOUT)
            window.destroy.assert_not_called()
            self.assertIn('toast(', window.evaluate_js.call_args.args[0])
            self.assertFalse(api._research_closing or api._generation_queue.shutdown.is_set())
            self.assertTrue(api._generation_queue.run('test', 'next', lambda: True))
            close()
            self.assertEqual(thread.call_count, 2)
            thread.call_args.kwargs['target']()
            window.destroy.assert_called_once()

    def test_p2_01_sort_receipts_expire_and_failed_image_can_reenter(self):
        options = dict(selection=dict(pid='test', model='m', reasoning=None), mode='prompt', profileId=None)
        with (patch.object(self.api, '_record_character_sort'),
              patch.object(self.api, 'ai_sort_image_by_character', side_effect=[ValueError('bad'), 'ok'])):
            first, = self.api._queue_generated_character_sort(['same'], options)
            self.assertTrue(self.api._wait_generated_character_sorts(3))
            second, = self.api._queue_generated_character_sort(['same'], options)
            self.assertNotEqual(first['request_id'], second['request_id'])
            with self.assertRaisesRegex(ValueError, 'bad'):
                self.api.generated_character_sort_result('same', first['request_id'])
            self.assertEqual(self.api.generated_character_sort_result('same', second['request_id']), 'ok')
        self.assertFalse(self.api._generated_character_sorts)
        with patch.object(self.api, 'ai_sort_image_by_character', return_value='ok'):
            self.api._queue_generated_character_sort([str(i) for i in range(135)], options)
            self.assertTrue(self.api._wait_generated_character_sorts(5))
        self.assertEqual(len(self.api._generated_character_sorts), 128)

    def test_p2_03_429_retry_after_budget_and_count_release_account(self):
        queue = GenerationQueue()
        for delay, attempts in [(999, 1), (0, 2)]:
            operation = Mock(side_effect=GenerationLocked('busy', delay))
            with self.subTest(delay=delay), patch('generation_queue.LOCK_RETRY_LIMIT', 1):
                result = queue.run('A', 'locked', operation)
                self.assertEqual(result['status'], 'retry_timeout')
                self.assertEqual(operation.call_count, attempts)
                self.assertTrue(queue.wait_idle(0))
                self.assertEqual(queue.run('A', 'next', lambda: 42), 42)

    def test_p2_04_ota_heartbeat_ready_and_real_timeout(self):
        ota = self.api._ota
        for generation, ready in [(1, True), (2, False)]:
            reload = Mock()
            ota._commit('A', generation, {}, 'pending')
            with patch('ota_updater.threading.Timer') as timer:
                ota.watch_ready(reload)
                first, stale = timer.call_args.args
                self.api.ota_started(generation)
                second, expired = timer.call_args.args
                self.api.ota_started(generation)
                self.assertEqual(timer.call_count, 2)
                self.assertGreater(first, 5)
                self.assertGreater(second, first)
                stale()
                self.assertTrue(ota.active)
                if ready:
                    self.api.ota_ready(generation)
                expired()
                self.assertEqual(ota.active, ready)
                self.assertEqual(reload.call_count, int(not ready))

    def test_p2_05_export_failure_and_exclusive_publish(self):
        folder = self.root / 'export'
        folder.mkdir()
        self.api._manga_exports['batch'] = folder, 1
        raw = fixture()[0]
        data = 'data:image/png;base64,' + base64.b64encode(raw).decode()
        with patch('app.os.fsync', side_effect=OSError('disk full')), self.assertRaisesRegex(OSError, 'disk full'):
            self.api.export_manga_page('batch', 1, data)
        self.assertFalse(list(folder.iterdir()))
        self.api.export_manga_page('batch', 1, data)
        with self.assertRaises(FileExistsError):
            self.api.export_manga_page('batch', 1, data)
        page, = folder.iterdir()
        self.assertEqual((page.name, page.read_bytes()), ('001.png', raw))


class RelayTests(Offline):
    def setUp(self):
        super().setUp()
        self.api = app.Api(self.root)
        self.addCleanup(self.api.close)
        self.draft = dict(app.DEFAULT, positive='offline', seed=19)
        self.login()

    def test_p1_01_four_archive_paths_retry_verified_cache_offline(self):
        source = self.api._store.archive(fixture()[0], 'source')
        # The automatic quote discounts standard generation, not director or upscale.
        self.assertEqual(self.api.run_director_tool(source, 'sketch', max_cost=15)['status'], 'approval_required')
        self.assertEqual(self.api.upscale_image(source, max_cost=15)['status'], 'approval_required')
        self.assertFalse(self.calls('/v1/jobs'))
        for send in (lambda: self.api.generate(self.draft, 15),
                     lambda: self.api.run_director_tool(source, 'sketch', max_cost=310),
                     lambda: self.api.upscale_image(source, max_cost=310)):
            self.server.result = result_zip()
            before = len(self.calls('/v1/jobs'))
            with patch.object(self.api._store, 'archive', side_effect=sqlite3.OperationalError('disk full')):
                failure = send()
                self.assertEqual(failure['recovery'], 'result_downloaded')
                key = failure['relay_key']
                calls = len(self.server.calls)
                self.assertEqual(self.api.relay('resume', {'key': key})['recovery'], 'result_downloaded')
            part, = self.root.glob('relay_*.part')
            self.assertEqual(part.read_bytes(), self.server.result)
            reopened = app.Api(self.root)
            self.addCleanup(reopened.close)
            saved = reopened.relay('resume', {'key': key})
            self.assertEqual((saved['status'], len(saved['ids'])), ('archived', 1))
            self.assertFalse(part.exists() or reopened.relay('state', {})['pending_job'])
            self.assertEqual(len(self.server.calls), calls)
            self.assertEqual(len(self.calls('/v1/jobs')), before + 1)
            self.api.close()
            self.api = reopened

    def test_p1_03_cancel_after_internal_quote_and_after_accept(self):
        queue = self.api._generation_queue
        with patch.object(queue, 'cancel_requested', side_effect=lambda rid: bool(self.calls('/v1/jobs/quote'))):
            stopped = self.api.generate(self.draft, 15)
        self.assertEqual(stopped['recovery'], 'not_submitted')
        self.assertFalse(self.calls('/v1/jobs'))
        self.server.calls.clear()
        with patch.object(queue, 'cancel_requested', side_effect=lambda rid: len(self.calls('/v1/jobs/quote')) == 2):
            stopped = self.api.generate(self.draft, 15)
        self.assertEqual(stopped['recovery'], 'not_submitted')
        self.assertFalse(self.calls('/v1/jobs'))
        with patch.object(queue, 'cancel_requested', side_effect=lambda rid: bool(self.calls('/v1/jobs'))):
            stopped = self.api.generate(self.draft, 15)
        self.assertEqual(stopped['recovery'], 'claim_pending')
        self.assertEqual(self.api.relay('resume', {'key': stopped['relay_key']})['status'], 'archived')
        self.assertEqual(len(self.calls('/v1/jobs')), 1)

    def test_p1_06_close_wakes_poll_and_leaves_paid_job_claimable(self):
        queue = self.api._generation_queue
        self.server.polls = 999
        outcome = []
        entered = threading.Event()
        wait = queue.shutdown.wait

        def observe(timeout):
            entered.set()
            return wait(timeout)

        with patch.object(queue.shutdown, 'wait', observe):
            worker = threading.Thread(target=lambda: outcome.append(self.api.generate(self.draft, 15)))
            worker.start()
            try:
                self.assertTrue(entered.wait(5))
            finally:
                queue.close()
                worker.join(3)
        self.assertTrue(queue.wait_idle(0))
        self.assertEqual(outcome[0]['recovery'], 'claim_pending')
        queue.reopen()
        self.server.polls = 0
        self.assertEqual(self.api.relay('resume', {})['status'], 'archived')
        self.assertEqual(len(self.calls('/v1/jobs')), 1)

    def test_p1_06_close_during_download_keeps_range_without_another_post(self):
        queue = self.api._generation_queue
        read = HTTPResponse.read1

        def stop_after_chunk(response, size):
            chunk = read(response, min(1024, size))
            queue.close()
            return chunk

        with patch.object(HTTPResponse, 'read1', stop_after_chunk):
            result = self.api.generate(self.draft, 15)
        self.assertEqual(result['recovery'], 'claim_pending')
        part, = self.root.glob('relay_*.part')
        offset = part.stat().st_size
        self.assertGreater(offset, 0)
        queue.reopen()
        self.assertEqual(self.api.relay('resume', {'key': result['relay_key']})['status'], 'archived')
        self.assertEqual(self.calls('/v1/jobs/job_abc/result')[-1][3]['Range'], f'bytes={offset}-')
        self.assertEqual(len(self.calls('/v1/jobs')), 1)

    def test_p2_02_faulty_claim_rotates_and_can_be_selected_again(self):
        route = self.api._token()
        for key, job in [('x', 'job_error'), ('y', 'job_abc')]:
            self.api._relay._record(key, dict(owner=route.owner, job_id=job))
        self.server.fail['/v1/jobs/job_error'] = 503, 'UNAVAILABLE'
        failure = self.api.relay('resume', {})
        self.assertEqual((failure['recovery'], failure['relay_key']), ('claim_pending', 'x'))
        self.assertEqual([p['key'] for p in self.api.relay('state', {})['pending_jobs']], ['y', 'x'])
        self.assertEqual(self.api.relay('resume', {'job_id': 'job_error'})['relay_key'], 'x')
        self.assertEqual(self.api.relay('resume', {})['status'], 'archived')
        self.assertEqual([p['key'] for p in self.api.relay('state', {})['pending_jobs']], ['x'])
        self.assertFalse(self.calls('/v1/jobs'))


class FrontendTests(unittest.TestCase):
    def test_p1_02_04_recovery_is_separate_and_only_two_frames_in_flight(self):
        check_ui(self, """
  let running=0,peak=0,claims=[],seeds=[];
  renderGenerationJobs=watchGenerationStatus=setAccount=scheduleCost=()=>{};
  refreshImages=refreshBalance=async()=>{};
  globalThis.newPromptCoreId=()=>String(seeds.length);
  api={
    quote_cost:async()=>({affordable:true,per_image:1,account_binding:'fixed'}),
    generate:async(frame,approved,filter,destination)=>{
      seeds.push(frame.seed);peak=Math.max(peak,++running);
      await new Promise(setImmediate);--running;
      assert.equal(destination.account_binding,'fixed');
      if(frame.seed===0)return {status:'failed',recovery:'result_downloaded',relay_key:'a',message:'disk full'};
      if(frame.seed===1)return {status:'failed',recovery:'claim_pending',relay_key:'b',message:'pending'};
      if(frame.seed===2)throw Error('not submitted');
      return {status:'cancelled'};
    },
    relay:async(action,{key})=>{claims.push([action,key]);return {status:'archived',ids:[],message:'saved'};}
  };
  const task={id:++generationJobSerial,sourceLocalFilter:null,job:{},filter:{},maxCost:1,count:50,started:0,
    frames:Array.from({length:50},(_,seed)=>({seed})),completed:0,pending:new Set(),states:{},failed:[],characterSortOptions:null};
  await assert.rejects(runGenerationTask(task,false),/3 个生成请求出错/);
  assert.equal(peak,2);assert.deepEqual(seeds,task.frames.map(f=>f.seed));
  assert.deepEqual(failedGenerationJobs.get(task.id).frames,[{seed:2}]);
  assert.equal(failedGenerationJobs.size,3);renderFailedGenerationJobs();
  const html=$('failedGenerationJobs').innerHTML;
  for(const label of ['继续领取','重试保存','重新付费生成','重试失败'])assert.ok(html.includes(label));
  await resumeRelayResult('a');
  assert.deepEqual(claims,[['resume','a']]);assert.equal(seeds.length,50);
  assert.equal(failedGenerationJobs.size,2);
""")

    def test_p1_05_shelf_success_cannot_mask_body_failure_or_allow_close(self):
        source = (Path(__file__).parent / 'ui/manga-studio.js').read_text('utf-8')
        close = source[source.index('let mangaProjectWrite='):source.index('// The editor stores')]
        save = source[source.index('const dirtyBooks='):source.index('function indexBook(')]
        check_ui(self, """
  const dialog={open:true,close(){this.open=false;},onclose(){}},$=()=>dialog;
  const history=[JSON.stringify({story:'edit'})],cursor=0,shelf={},shelfKey='shelf:v1';
  const currentKey=()=>'book',localBooks=()=>false,commit=()=>{};
  let diskFull=true,written;
  api={async save_manga_project(key){if(key==='book'&&diskFull)throw Error('full');written=key;}};
""" + close + save + """
  enqueueWrite(()=>writeBook('book',history[0],shelf));
  enqueueWrite(()=>writeProject(shelfKey,shelf));
  await assert.rejects(mangaProjectWrite,/full/);assert.equal(written,shelfKey);
  assert.equal(await closeLiveMangaBoard(),false);assert.equal(dialog.open,true);
  diskFull=false;
  assert.equal(await closeLiveMangaBoard(),true);assert.equal(written,'book');
  assert.equal(savedSnapshot,history[0]);assert.equal(dirtyBooks.size,0);assert.equal(dialog.open,false);
""")

    def test_p1_07_double_click_does_not_duplicate_a_paid_batch(self):
        check_ui(self, """
  Object.assign(globalThis,{lineageBrowserOpen:false,imagePromptVersionBusy:false,advancedPromptsActive:()=>true,
    effectiveSendFilter:()=>({}),captureWorkspaceSendFilter:()=>({sourceWorkspace:'draft'})});
  $('accountBtn').classList={contains:()=>true};
  draft={count:50,positive:'first',seed:'100'};
  let now=1000,unlock,start,number=0;
  Date.now=()=>now;
  const quoteGate=new Promise(resolve=>unlock=resolve),sendGate=new Promise(resolve=>start=resolve),frames=[];
  globalThis.captureGeneratedCharacterSort=async()=>null;
  globalThis.newPromptCoreId=()=>String(++number);
  renderGenerationJobs=watchGenerationStatus=setAccount=scheduleCost=flush=()=>{};
  api={quote_cost:async()=>{await quoteGate;return {affordable:true,per_image:0};},
       account:async()=>({}),
       generate:async frame=>{frames.push(frame);await sendGate;return {status:'cancelled'};}};
  const first=generate();await generate();assert.equal(generationJobs.size,1);
  now+=1000;await generate();assert.equal(generationJobs.size,1); // still quoting
  unlock();await new Promise(setImmediate);
  assert.equal(frames.length,2);
  const second=generate();await new Promise(setImmediate);
  assert.equal(generationJobs.size,2); // intentional addition while sending
  await generate();assert.equal(generationJobs.size,2);
  draft.positive='another';const third=generate();assert.equal(generationJobs.size,3);
  start();await Promise.all([first,second,third]);
  assert.equal(frames.length,150);
  assert.equal(frames.filter(frame=>frame.positive==='first'&&frame.seed===149).length,2);
""")

    def test_p2_01_frontend_releases_success_and_failure_receipts(self):
        check_ui(self, """
  const calls=[];
  globalThis.runImageAIAction=async(image,{requestId})=>{
    calls.push(requestId);if(requestId==='bad')throw Error('bad');
  };
  const submit=request_id=>queueGeneratedCharacterSort([{image_id:'same',request_id,options:{}}],'title');
  submit('bad');submit('bad');submit('fresh');
  await generatedCharacterSortIds.get('same').done;
  assert.deepEqual(calls,['bad','fresh']);assert.equal(generatedCharacterSortIds.size,0);
""", 'character-sorting.js')


if __name__ == '__main__':
    unittest.main()
