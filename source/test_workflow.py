import copy
import io
import json
from pathlib import Path
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import patch
import zipfile

from app import Api, DEFAULT, build_request, compose_workflow, draft_from_metadata, read_metadata
from test_app import OfflinePromptTests, check_ui, fixture
from test_cost import ACCOUNT


class WorkflowTests(OfflinePromptTests):
    def setUp(self):
        self.temp = TemporaryLibrary()
        self.api = Api(self.temp.name)
        token = patch.object(self.api, '_token', return_value='offline-fixture')
        token.start(); self.addCleanup(token.stop)
        account = patch.object(self.api, 'account', return_value=copy.deepcopy(ACCOUNT))
        account.start(); self.addCleanup(account.stop)
        self.draft = dict(copy.deepcopy(DEFAULT), model='nai-diffusion-5-full', positive='watercolor', negative='photorealistic',
                          characters=[{'name': '角色甲', 'positive': 'silver hair', 'negative': 'black hair', 'centers': [{'x': .3, 'y': .5}]}])
        self.iid = self.api._store.archive(fixture()[0], '第一镜', self.draft)
        self.project = self.api.create_workflow('故事甲', self.draft, self.iid)

    def tearDown(self):
        self.temp.cleanup()

    def next(self):
        self.project = self.api.next_workflow_scene(self.project['id'], self.project['active'])
        return self.project['scenes'][-1]

    def save(self):
        self.project = self.api.save_workflow(self.project)

    def lock_cast(self):
        self.project.update(cast_bible=[dict(name='角色甲', identity_tags='silver hair, amber eyes',
            negative_tags='black hair', outfit_tags='red coat', ref_image_id=self.iid)],
            unified_style=dict(positive='artist:lake, watercolor', negative='lowres'))
        self.save()

    def test_cast_migration_inheritance_and_page_repair(self):
        self.assertTrue(self.project['consistency_lock'])
        self.assertEqual(self.project['cast_bible'], [])
        for key in ('cast_bible', 'unified_style', 'consistency_lock'):
            del self.project[key]
        self.api._workflows.write(self.project)
        self.project = self.api.workflow(self.project['id'])
        self.assertTrue(self.project['consistency_lock'])
        self.lock_cast()
        self.assertEqual(Api(self.temp.name).workflow(self.project['id']), self.project)
        second = self.next()
        basis = second['basis']
        self.assertEqual(basis['positive'], 'artist:lake, watercolor')
        self.assertEqual(basis['negative'], 'lowres, photorealistic')
        self.assertEqual(basis['characters'][0]['positive'], 'silver hair, amber eyes, red coat')
        self.assertEqual(second['parameters']['precise_references'], [])
        second['actions'][0].update(positive='black hair, blue eyes, walking', negative='amber eyes')
        second['positive'] = 'garden'
        self.save()
        self.assertEqual(self.api.save_workflow(self.project, align_cast=second['id']), self.project)
        repaired = self.api.save_workflow(self.project, align_cast='page')
        self.assertEqual(repaired['scenes'][0]['image_id'], self.iid)
        for scene in repaired['scenes']:
            self.assertEqual(scene['basis'], basis)
            self.assertTrue(scene['locked'])
        self.assertEqual(repaired['scenes'][1]['actions'], [dict(positive='walking', negative='')])
        self.assertEqual(repaired['scenes'][1]['positive'], 'garden')
        self.assertEqual(repaired, self.api.save_workflow(repaired, align_cast='page'))

    def test_cast_blank_panel_only_and_no_paid_inheritance(self):
        self.lock_cast()
        self.project['consistency_lock'] = False
        self.save()
        second = self.next()
        self.assertEqual(second['basis']['positive'], 'watercolor')
        self.project['consistency_lock'] = True
        self.save()
        self.project = self.api.save_workflow(self.project, align_cast=second['id'])
        first, current = self.project['scenes']
        self.assertEqual(first['basis']['positive'], 'watercolor')
        self.assertIn('amber eyes', current['basis']['characters'][0]['positive'])
        ref = dict(self.api.precise_reference_from_image(self.iid), type='character', enabled=True)
        manual = dict(ref, id='a'*64, type='style')
        current['parameters']['precise_references'] = [manual, ref]
        current['cast_reference_ids'] = [ref['id']]
        self.save()
        copy_project = self.api.create_workflow('副本', compose_workflow(self.project, current['id']))
        for scene in (self.next(), copy_project['scenes'][0]):
            self.assertNotIn('cast_reference_ids', scene)
            self.assertEqual(scene['parameters']['precise_references'], [manual])

    def test_cast_alignment_keeps_locked_cores_and_rejects_malformed_archives(self):
        self.lock_cast()
        role = self.project['scenes'][0]['basis']['characters'][0]
        role['core'] = dict(positive='brown hair, long hair', negative='amber eyes',
                            positive_locked=False, negative_locked=True)
        aligned = self.api.save_workflow(self.project, align_cast='page')
        core = aligned['scenes'][0]['basis']['characters'][0]['core']
        self.assertEqual(core['positive'], 'long hair')
        self.assertEqual(core['negative'], 'amber eyes')
        for changes in (dict(consistency_lock=1), dict(cast_bible=[{}]), dict(unified_style='manga')):
            with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, '档案'):
                self.api.save_workflow(dict(aligned, **changes))
        self.assertEqual(self.api.workflow(aligned['id']), aligned)

    def test_cast_manga_continuity_on_filtered_prompt_wire_only(self):
        from continuous_generation import frame_context
        from send_filter_settings import DEFAULT_SEND_FILTER
        self.lock_cast()
        self.project['cast_bible'][0]['identity_tags'] += ', private'
        first = self.project['scenes'][0]
        first.update(state='left profile, secret', positive='wide shot')
        first['actions'][0]['positive'] = 'red coat, private'
        self.save()
        self.next()
        frame = compose_workflow(self.project, self.project['active'])
        settings = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='secret', character_negative='private')
        context = dict(frame_context(self.draft, True), story=None)
        self.api._ai.config['profiles'] = [dict(id='relay', provider='compatible', base_url='https://offline.invalid')]
        with patch.object(self.api._ai, '_request', return_value='{"reply":"ok","base_positive":"sky"}') as wire:
            for mode in ('prompt', 'strict', 'pure_chat'):
                self.api.ai_ask('relay', '第二格', 'offline', context, {}, [], mode, budget_draft=frame,
                                chat_mode=mode, send_filter=settings)
                sent = wire.call_args.args[2]['messages'][-1]['content'][0]['text']
                if mode != 'prompt':
                    self.assertNotRegex(sent, 'manga_continuity|left profile|amber eyes|red coat')
                    continue
                self.assertNotRegex(sent, 'private|secret|角色甲|ref_image_id|' + self.iid)
                data = json.JSONDecoder().raw_decode(sent.split('\n', 1)[1])[0]['active_manga_context']
                continuity = data['manga_continuity']
                self.assertEqual(continuity['panel'], 2)
                self.assertIn('amber eyes', continuity['cast_bible'][0]['identity_tags'])
                self.assertIn('artist:lake', continuity['unified_style']['positive'])
                self.assertIn('wide shot', continuity['previous_panel']['composition'])
                self.assertIn('red coat', continuity['previous_panel']['outfits'][0]['appearance'])
                preview = self.api.preview_send_filter(context, frame, settings)
                self.assertEqual(data, preview['context']['active_manga_context'])
        self.project['consistency_lock'] = False
        self.save()
        self.assertIsNone(self.api._manga_turn(None, frame, settings))

    def test_active_manga_context_is_filtered_and_prompt_only(self):
        from assistant_settings import ACTIVE_MANGA_TURN
        from continuous_generation import frame_context
        from send_filter_settings import DEFAULT_SEND_FILTER
        api = self.api
        api._ai.config['profiles'] = [dict(id='relay', provider='compatible', base_url='https://offline.invalid')]
        settings = dict(DEFAULT_SEND_FILTER, enabled=True, scene_positive='secret',
                        character_rules={'1': {'positive': '', 'negative': 'private'}})
        frame = dict(safe_space='upper_right', strategy='clean', style='mono', aspect='portrait',
                     ratio=.625, panel_count=4, diagonal=True, style_hint='secret, private, 角色甲, 14yo, 墨色')
        context = dict(frame_context(self.draft, True), story=None, active_manga_context=frame)
        original = copy.deepcopy(context)

        def ask(rid, mode, **changes):
            ctx = dict(context, active_manga_context=dict(frame, **changes))
            api.ai_ask('relay', '改构图', 'offline', ctx, {}, [], rid, budget_draft=self.draft,
                       chat_mode=mode, send_filter=settings)
            self.assertIsNone(ACTIVE_MANGA_TURN.get())
            return wire.call_args.args[2]['messages'][-1]['content'][0]['text']

        with patch.object(api._ai, '_request', return_value='{"reply":"ok","base_positive":"sky"}') as wire:
            for bad in [dict(ratio=0), dict(ratio=True), dict(panel_count=0), dict(aspect='other'),
                        dict(diagonal=1), dict(style_hint='a' * 201), dict(image_data='payload')]:
                with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, '漫画构图'):
                    ask('invalid', 'prompt', **bad)
            wire.assert_not_called()
            clean = ask('clean', 'prompt')
            self.assertIn('off-center composition, negative space in upper right, subject on left', clean)
            self.assertIn('silent comic, no text', clean)
            self.assertIn('speech bubble, dialogue, text, english text, japanese text, gibberish, comic border, watermark', clean)
            self.assertIn('竖长条（宽高比 0.625）', clean)
            self.assertIn('黑白网点', clean)
            self.assertIn('不要遮挡角色脸', clean)
            self.assertNotRegex(clean, 'secret|private|角色甲|14yo')
            sent = json.JSONDecoder().raw_decode(clean.split('\n', 1)[1])[0]
            self.assertIn('墨色', sent['active_manga_context']['style_hint'])
            preview = api.preview_send_filter(context, self.draft, settings)
            self.assertEqual(sent['active_manga_context'], preview['context']['active_manga_context'])
            blank = ask('blank', 'prompt', strategy='blank', safe_space='upper_left', aspect='original')
            self.assertIn('blank speech bubble, empty speech bubble, no text', blank)
            self.assertIn('negative space in upper left, subject on right', blank)
            self.assertIn('当前图原比例', blank)
            self.assertNotIn('silent comic', blank)
            panels = ask('panels', 'prompt', strategy='panels', aspect='diagonal')
            self.assertIn('斜切特写', panels)
            self.assertIn('4 panels, dynamic diagonal panels', panels)
            for mode in ('strict', 'pure_chat'):
                plain = ask(mode, mode)
                self.assertNotRegex(plain, 'active_manga_context|漫画构图|墨色|negative space|silent comic')
        self.assertEqual(context, original)

    def test_create_locks_style_and_characters(self):
        s = self.project['scenes'][0]
        self.assertTrue(s['locked'])
        self.assertEqual(s['basis']['positive'], 'watercolor')
        self.assertEqual(s['basis']['characters'], self.draft['characters'])
        self.assertEqual(s['image_id'], self.iid)
        self.assertTrue(self.api._store.folder_path(self.project['folder']).is_dir())

    def test_create_without_image(self):
        p = self.api.create_workflow('空故事', self.draft)
        self.assertEqual(p['scenes'][0]['status'], 'draft')
        self.assertIsNone(p['scenes'][0]['image_id'])

    def test_locked_basis_rejects_changes(self):
        self.project['scenes'][0]['basis']['positive'] = 'oil paint'
        with self.assertRaisesRegex(ValueError, '已锁定'):
            self.save()
        self.assertEqual(self.api.workflow(self.project['id'])['scenes'][0]['basis']['positive'], 'watercolor')

    def test_unlock_change_relock_current_only(self):
        self.next()
        before = copy.deepcopy(self.project['scenes'][0])
        self.project['scenes'][1]['locked'] = False
        self.save()
        self.project['scenes'][1]['basis']['positive'] = 'oil paint'
        self.project['scenes'][1]['locked'] = True
        self.save()
        self.assertEqual(self.project['scenes'][0], before)
        self.assertEqual(self.project['scenes'][1]['basis']['positive'], 'oil paint')

    def test_next_inherits_and_clears_variable_fields(self):
        first = self.project['scenes'][0]
        first.update(positive='garden', negative='night', state='门口拿伞')
        first['actions'][0]['positive'] = 'standing'
        first['parameters'].update(seed=42, sampler='k_dpmpp_2m', steps=30)
        self.save()
        s = self.next()
        self.assertEqual(s['basis'], first['basis'])
        self.assertEqual(s['parameters']['sampler'], 'k_dpmpp_2m')
        self.assertEqual(s['parameters']['steps'], 30)
        self.assertEqual(s['parameters']['seed'], '')
        self.assertTrue(s['locked'])
        self.assertEqual([s[k] for k in ('positive', 'negative', 'state')], ['', '', ''])
        self.assertEqual(s['actions'], [{'positive': '', 'negative': ''}])
        d = compose_workflow(self.project, s['id'])
        self.assertEqual(d['workflow']['previous_state'], '门口拿伞')
        self.assertEqual(d['workflow']['previous_image_id'], self.iid)

    def test_composition_and_request_layers(self):
        s = self.next()
        s.update(positive='rainy street', negative='sun')
        s['actions'][0] = {'positive': 'walking', 'negative': 'sitting'}
        self.save()
        d = compose_workflow(self.project, s['id'])
        request = build_request(d)
        self.assertEqual(d['positive'], 'watercolor, rainy street')
        self.assertEqual(d['negative'], 'photorealistic, sun')
        self.assertEqual(d['characters'][0]['positive'], 'silver hair, walking')
        self.assertEqual(d['characters'][0]['negative'], 'black hair, sitting')
        self.assertEqual(request['parameters']['v4_prompt']['caption']['char_captions'][0]['char_caption'], 'silver hair, walking')
        self.assertNotIn('workflow', request)

    def test_persistence_and_normal_draft_independence(self):
        self.api.save_draft(self.draft)
        self.next()
        self.project['scenes'][1]['state'] = '左手持伞'
        self.save()
        self.api.set_workflow_mode(True, self.project['id'])
        restarted = Api(self.temp.name)
        self.assertEqual(restarted.workflow(self.project['id']), self.project)
        self.assertEqual(restarted.bootstrap()['draft'], self.draft)
        self.assertTrue(restarted.bootstrap()['workflow_mode'])
        self.assertEqual(restarted.bootstrap()['workflow_id'], self.project['id'])

    def test_stale_save_retains_attached_output_and_done_status(self):
        s = self.next()
        self.api.use_workflow_image(self.project['id'], s['id'], self.iid)
        self.api.finish_workflow_scene(self.project['id'], s['id'])
        self.save()
        self.assertEqual(self.project['scenes'][1]['image_id'], self.iid)
        self.assertEqual(self.project['scenes'][1]['status'], 'done')

    def test_finish_rejects_an_image_replaced_during_save(self):
        pid, sid = self.project['id'], self.project['active']
        replacement = self.api._store.archive(fixture(color='#773399')[0], '替换', self.draft)
        self.api.use_workflow_image(pid, sid, replacement)
        with self.assertRaisesRegex(ValueError, '本镜图片已更换'):
            self.api.finish_workflow_scene(pid, sid, self.iid)
        scene = self.api.workflow(pid)['scenes'][0]
        self.assertEqual((scene['image_id'], scene['status']), (replacement, 'ready'))
        self.assertEqual(self.api.finish_workflow_scene(pid, sid, replacement)['scenes'][0]['status'], 'done')

    def test_scene_commands_keep_click_target_and_merge_only_their_result(self):
        self.next()
        check_ui(self, '  const initial=' + json.dumps(self.project) + ';' + """
  const [first,second]=initial.scenes;
  workflowActive=true;
  renderWorkflowEditor=()=>{draft=composeWorkflowDraft();};
  renderWorkflowTimeline=restoreWorkflowAI=()=>{};
  const previews=[];
  refreshWorkflowPreviews=(local=false,select=false)=>previews.push([local,select]);
  globalThis.syncWorkflowCoreUI=()=>{};
  globalThis.requestWorkflowCore=()=>assert.fail('wrong scene recognition');
  clearImage=()=>{selected=null;++gallerySelectionRevision;};
  for(const action of ['finish','use','next']){
    previews.length=0;workflow=clone(initial);workflow.active=first.id;renderWorkflowEditor();
    const project=workflow,gate=Promise.withResolvers(),called=Promise.withResolvers(),reply=Promise.withResolvers();
    const writes=[],rpc=(...args)=>{called.resolve(args);return reply.promise;};
    api={save_workflow:async p=>{writes.push(p);if(writes.length===1)await gate.promise;return p;},
      use_workflow_image:rpc,finish_workflow_scene:rpc,next_workflow_scene:rpc};
    selected={id:'chosen'};
    const pending=action==='finish'?commitWorkflowOutput(true):action==='use'?useWorkflowImage():nextWorkflowScene();
    const switching=switchWorkflowScene(second.id);
    assert.equal(selected,null);gate.resolve();
    const args=await called.promise;
    assert.deepEqual(args,[initial.id,first.id,...(action==='next'?[]:[action==='use'?'chosen':first.image_id])]);
    assert.equal(writes.length,1);
    project.scenes[0].state='new ending';project.scenes[1].title='new title';
    const remote=clone(initial);remote.active=first.id;
    if(action==='use')Object.assign(remote.scenes[0],{image_id:'chosen',images:['chosen']});
    if(action==='finish')remote.scenes[0].status='done';
    if(action==='next'){remote.active='created';remote.scenes.splice(1,0,{...clone(second),id:'created'});}
    reply.resolve(remote);await Promise.all([pending,switching]);
    assert.equal(workflow,project);assert.equal(workflow.active,second.id);
    assert.equal(workflowScene().title,'new title');assert.equal(project.scenes[0].state,'new ending');
    assert.equal(project.folder,initial.folder);assert.ok(project.scenes[0].locked);
    assert.equal(project.scenes[0].image_id,remote.scenes[0].image_id);
    assert.equal(project.scenes[0].status,remote.scenes[0].status);
    assert.deepEqual(project.scenes.map(s=>s.id),remote.scenes.map(s=>s.id));
    assert.equal(writes.at(-1).active,second.id);
    assert.deepEqual(previews,action==='finish'?[[true,true]]:[[true,true],[true,false]]);
    if(action==='next')assert.ok(writes.slice(1).every(p=>p.scenes[1].id==='created'));
  }
  await useWorkflowImage();assert.match(messages.at(-1),/选择.*图片/);
  const delayed=Promise.withResolvers();
  selected={id:'fixed'};api.save_workflow=()=>delayed.promise;
  api.use_workflow_image=async(pid,sid,iid)=>{assert.equal(iid,'fixed');return initial;};
  const pending=useWorkflowImage();workflow={id:'other',active:'different',scenes:[]};
  delayed.resolve(initial);await pending;assert.equal(workflow.id,'other');
""", 'prompt-chunks.js', 'prompt-core.js', 'workflow.js')

    def test_workflow_late_refresh_and_normal_next_scene(self):
        self.next()
        check_ui(self, '  const initial=' + json.dumps(self.project) + ';' + """
  const [first,second]=initial.scenes,old=Promise.withResolvers(),previews=[];
  workflowActive=true;workflow=clone(initial);workflow.active=first.id;
  renderWorkflowEditor=()=>{draft=composeWorkflowDraft();};
  renderWorkflowTimeline=restoreWorkflowAI=()=>{};
  refreshWorkflowPreviews=(local=false,select=false)=>previews.push([local,select]);
  $('scenePositive').focus=()=>{};
  renderWorkflowEditor();
  api={save_workflow:async p=>p,workflow:()=>old.promise,
    finish_workflow_scene:async(pid,sid,iid)=>{
      assert.deepEqual([pid,sid,iid],[initial.id,first.id,first.image_id]);
      const p=clone(initial);p.scenes[0].status='done';return p;
    }};
  const pending=refreshWorkflowOutputs(initial.id);
  await commitWorkflowOutput(true);
  const generated=clone(initial);
  Object.assign(generated.scenes[1],{images:['other'],image_id:'other',status:'ready'});
  old.resolve(generated);await pending;
  assert.equal(workflowScene().status,'done');assert.equal(workflow.scenes[1].image_id,'other');
  const source=workflowScene(),next={...clone(second),id:'added'};
  api.next_workflow_scene=async()=>({...initial,active:next.id,scenes:[first,next,second]});
  await nextWorkflowScene();
  assert.equal(workflow.scenes[0],source);assert.equal(source.status,'done');
  assert.equal(workflowScene().id,'added');assert.equal(workflow.scenes[2].image_id,'other');
  assert.deepEqual(previews,[[false,false],[true,true]]);assert.equal($('nextScene').disabled,false);
""", 'prompt-chunks.js', 'prompt-core.js', 'workflow.js')

    def test_cannot_finish_unillustrated_scene(self):
        s = self.next()
        with self.assertRaisesRegex(ValueError, '缺失'):
            self.api.finish_workflow_scene(self.project['id'], s['id'])

    def test_delete_keeps_no_image_backup(self):
        record = self.api.image(self.iid)
        self.api.delete_image(self.iid)
        preview = self.api.workflow_previews(self.project['id'])[self.project['active']]
        self.assertTrue(preview['missing'])
        self.assertFalse(preview['present'])
        self.assertIsNone(preview['thumb'])
        self.assertFalse(Path(record['path']).exists())
        self.assertEqual(self.api.deleted_images(), [])

    def test_reject_missing_image_attachment(self):
        self.api.delete_image(self.iid)
        with self.assertRaises(ValueError):
            self.api.use_workflow_image(self.project['id'], self.project['active'], self.iid)

    def test_sanitized_distinct_story_folders(self):
        a = self.api.create_workflow('甲/乙:故事', self.draft)
        b = self.api.create_workflow('甲/乙:故事', self.draft)
        self.assertNotEqual(a['folder'], b['folder'])
        self.assertNotIn('/', a['folder'])
        self.assertNotIn(':', a['folder'])

    def test_invalid_project_inputs(self):
        for name in ['', 'x'*65]:
            with self.assertRaises(ValueError): self.api.create_workflow(name, self.draft)
        self.project['scenes'][0]['actions'] = []
        with self.assertRaises(ValueError): self.save()

    def test_list_scene_structure_cannot_be_replaced_by_stale_save(self):
        self.api.next_workflow_scene(self.project['id'], self.project['active'])
        with self.assertRaisesRegex(ValueError, '列表已变化'): self.save()

    def test_attach_preserves_locked_basis(self):
        first = copy.deepcopy(self.project['scenes'][0])
        self.project = self.api.use_workflow_image(self.project['id'], first['id'], self.iid)
        self.assertEqual(self.project['scenes'][0]['basis'], first['basis'])
        self.assertTrue(self.project['scenes'][0]['locked'])

    def test_next_inserted_after_current_scene(self):
        second = self.next()
        first = self.project['scenes'][0]
        p = self.api.next_workflow_scene(self.project['id'], first['id'])
        self.assertEqual(p['scenes'][0]['id'], first['id'])
        self.assertEqual(p['scenes'][2]['id'], second['id'])
        self.assertEqual(p['scenes'][1]['id'], p['active'])

    def test_mock_generation_auto_attach_folder_and_png_roundtrip(self):
        s = self.next()
        s['positive'] = 'rainy street'
        self.save()
        draft = compose_workflow(self.project, s['id'])
        out = io.BytesIO()
        with zipfile.ZipFile(out, 'w') as archive:
            archive.writestr('frame.png', fixture(color='#447733')[0])
        self.api.set_archive_folder(None)
        with patch.object(self.api, '_token', return_value='offline-fixture'), patch.object(self.api, 'account', return_value=ACCOUNT), patch.object(self.api, '_request', return_value=out.getvalue()):
            result = self.api.generate(draft)
        self.assertEqual(result['status'], 'generated')
        im = self.api.image(result['ids'][0])
        self.assertEqual(im['folder'], self.project['folder'])
        self.assertEqual(self.api.workflow(self.project['id'])['scenes'][1]['image_id'], im['id'])
        metadata, size, _ = read_metadata(Path(im['path']).read_bytes())
        restored = draft_from_metadata(metadata, size)
        self.assertEqual(restored['workflow']['scene']['basis'], s['basis'])
        self.assertEqual(restored['workflow']['scene']['positive'], 'rainy street')
        self.assertEqual(restored['workflow']['scene']['parameters']['seed'], im['snapshot']['seed'])
        recovered = self.api.create_workflow('从图恢复', restored, im['id'])
        self.assertEqual(recovered['scenes'][0]['positive'], s['positive'])
        self.assertEqual(recovered['scenes'][0]['basis'], s['basis'])
        self.assertIsNone(self.api.bootstrap()['archive_folder'])

    def test_paid_gate_keeps_workflow_unchanged(self):
        s = self.next()
        s['parameters']['steps'] = 40
        self.save()
        before = self.api.workflow(self.project['id'])
        with patch.object(self.api, '_token', return_value='offline-fixture'), patch.object(self.api, 'account', return_value=ACCOUNT), patch.object(self.api, '_request') as request:
            result = self.api.generate(compose_workflow(self.project, s['id']), 0)
        self.assertEqual(result['status'], 'approval_required')
        request.assert_not_called()
        self.assertEqual(self.api.workflow(self.project['id']), before)

    def test_generation_failure_retains_previous_scene(self):
        s = self.next()
        with patch.object(self.api, '_token', return_value='offline-fixture'), patch.object(self.api, 'account', return_value=ACCOUNT), patch.object(self.api, '_request', side_effect=RuntimeError('fixture network error')):
            with self.assertRaisesRegex(RuntimeError, 'fixture network error'):
                self.api.generate(compose_workflow(self.project, s['id']))
        self.assertEqual(self.api.workflow(self.project['id']), self.project)
        self.assertFalse(self.api.image(self.iid)['missing'])

    def test_generation_rejects_modified_locked_prompt(self):
        d = compose_workflow(self.project, self.project['active'])
        d['positive'] = 'different'
        with patch.object(self.api, '_request') as request:
            with self.assertRaisesRegex(ValueError, '内容已变化'): self.api.generate(d)
        request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
