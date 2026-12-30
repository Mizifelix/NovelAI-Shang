import test from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultFilter, draftFilter, FILTER_FIELDS, FILTER_PRESETS, ruleCount, prepareSend, filterText,
  parseFilterImport, exportFilterPayload
} from '../web/send-filter.js'

const rules = changes => ({...defaultFilter(), enabled:true, ...changes})
const draft = (prompt, negative = '', characters = []) => ({prompt,negative,characters})
const send = (value, global, local, options) =>
  prepareSend({action:'write', instruction:'', draft:value, ...options},global,local)
const block = (text, label = 'Current draft: ') =>
  JSON.parse(text.split('\n').find(line => line.startsWith(label)).slice(label.length))

test('Free Release: omitted and null fields, empty cast and partial rows are lossless', () => {
  const first = {id:'alpha',name:'A',prompt:'hat,  1.25::scarf::',negative:'tie',x:.3,y:.6}
  const second = {name:'B',prompt:'blue eyes, {coat}',negative:'gloves',x:.7,y:.4}
  const original = draft('  from above,  1.3::ink:: ', '  fog  ', [first,second])
  const reference = {...draft('chalk'),text:'chalk'}
  for (const settings of [defaultFilter(),rules({common:'ink, scarf, coat'})]) {
    const sendPlan = send(structuredClone(original),settings,undefined,{freeRelease:true,reference})
    assert.deepEqual(block(sendPlan.text).characters.map(c => c.id),['alpha','2'])
    assert.ok(sendPlan.text.includes('Style reference: chalk'))
    assert.ok(!sendPlan.text.includes('preserve weights'))
    if (settings.enabled) assert.doesNotMatch(sendPlan.text,/ink|scarf|coat/)
    for (const patch of [{negative:null},{prompt:null,characters:null},{characters:[]},
      {characters:[{id:'alpha',prompt:null,negative:null}]}]) {
      assert.deepEqual(sendPlan.restore(patch),original)
    }
    const update = sendPlan.restore({prompt:null,characters:[{id:2,prompt:'green eyes',x:0,y:1}]})
    assert.deepEqual(update,draft(original.prompt,original.negative,[first,
      {...second,prompt:settings.enabled ? 'green eyes, {coat}' : 'green eyes'}]))
    const byPosition = sendPlan.restore({negative:'',characters:[{negative:'cap'}]})
    assert.deepEqual(byPosition,draft(original.prompt,'',[{...first,negative:'cap'},second]))
    const added = sendPlan.restore({characters:[{id:'C',prompt:'hat'},{id:'alpha',negative:'boots'}]})
    assert.deepEqual(added.characters,[{...first,negative:'boots'},second,{id:'C',prompt:'hat',negative:''}])
    assert.throws(() => sendPlan.restore({characters:[{id:'2',prompt:'X'},{prompt:'Y'}]}),SyntaxError)
  }
})

const desktop = {
  enabled:false, scene_positive:'item_a, item_b\nitem_c', scene_negative:'item_d',
  character_positive:'item_e', character_negative:'item_f', minor_protection:true,
  filter_artist_references:false, strip_style_reference_characters:false
}

test('Desktop object, wrapped JSON and legacy side switches map to the four regions', () => {
  const mobile = parseFilterImport(desktop)
  assert.deepEqual(mobile,{...defaultFilter(),scenePositive:desktop.scene_positive,sceneNegative:'item_d',
    characterPositive:'item_e',characterNegative:'item_f',filterArtistReferences:false,stripStyleReferenceCharacters:false})
  assert.deepEqual(parseFilterImport('\uFEFF' + JSON.stringify({send_filter_v2:desktop})),mobile)
  assert.deepEqual(exportFilterPayload(mobile).send_filter_v2,desktop)
  const current = rules({common:'fixture_shared',presets:['school']})
  for (const positive of [true,false]) for (const negative of [true,false]) {
    const legacy = parseFilterImport({enabled:true,positive,negative,keywords:'item_g'},current)
    for (const field of FILTER_FIELDS.slice(1)) {
      assert.equal(legacy[field],(field.endsWith('Positive') ? positive : negative) ? 'item_g' : '')
    }
    assert.equal(legacy.common,current.common)
    assert.deepEqual(legacy.presets,current.presets)
    assert.notEqual(legacy.presets,current.presets)
  }
})

test('Mobile round trip keeps common, presets, Unicode and slot rules separate', () => {
  const original = rules({common:'样例甲',presets:['appearance'],scenePositive:'fixture_a',
    characterRules:{22:{positive:'fixture_b',negative:'fixture_c'}}})
  const payload = exportFilterPayload(original)
  assert.deepEqual(parseFilterImport(original),original)
  assert.deepEqual(parseFilterImport(JSON.stringify(payload)),original)
  assert.deepEqual(payload.send_filter_v2.character_rules,original.characterRules)
  assert.equal(payload.send_filter_v2.scene_positive,['fixture_a','样例甲',...FILTER_PRESETS.appearance].join('\n'))
  payload.send_filter_v2.enabled = false
  assert.throws(() => parseFilterImport(payload),{code:'filterConflict'})
})

test('Imported slots apply by position in a draft, by side in references, and count independently', () => {
  const slot = {positive:'fixture_p',negative:'fixture_n'}
  const global = parseFilterImport({...desktop,enabled:true,filter_artist_references:true,character_rules:{2:slot}})
  assert.equal(ruleCount(global),8)
  const row = {prompt:slot.positive,negative:slot.negative}
  const original = draft('fixture_scene','',[row,row])
  const plan = send(original,global,undefined,{instruction:'fixture_p',reference:{...row,text:row.prompt,characters:[]}})
  const visible = block(plan.text)
  assert.equal(visible.characters[0].prompt,slot.positive)
  assert.equal(visible.characters[1].prompt,'')
  assert.equal(visible.characters[1].negative,'')
  assert.equal(plan.text.includes('Reference draft:'),false)
  assert.equal(plan.text.includes('Style reference'),false)
  assert.equal(plan.text.startsWith('Current draft:'),true)
  assert.deepEqual(plan.restore(visible),original)
})

test('Invalid filter input fails before modifying current settings or silently truncating', () => {
  const current = rules({common:'fixture'})
  const before = structuredClone(current)
  for (const bad of ['{','[]','null',false,{},[],{send_filter_v2:null},{...desktop,enabled:1},
    {...desktop,character_positive:[]},{...desktop,minor_protection:'false'},{...desktop,extra:true},
    {...current,presets:['unknown']},{...current,presets:['school','school']},{...current,common:null},
    {enabled:true,positive:'true',negative:false,keywords:'fixture'},
    ...[null,[],{'01':{}},{23:{positive:'',negative:''}},{1:{positive:0,negative:''}},{1:{positive:''}}]
      .map(character_rules => ({...desktop,character_rules}))]) {
    assert.throws(() => parseFilterImport(bad,current),error => error.code.startsWith('filterInvalid'))
  }
  assert.throws(() => parseFilterImport({...desktop,scene_negative:'x'.repeat(32769)}),
    {code:'filterTooLong',field:'scene_negative'})
  assert.deepEqual(current,before)
})

test('Filter defaults, preset counters and separate drafts', () => {
  assert.equal(defaultFilter().enabled,false)
  for (const key of ['minorProtection','filterArtistReferences','stripStyleReferenceCharacters']) {
    assert.equal(defaultFilter()[key],true)
  }
  const local = draftFilter()
  assert.equal(local.enabled,true)
  assert.equal(FILTER_FIELDS.length,5)
  assert.ok(FILTER_FIELDS.every(key => local[key] === ''))
  local.scenePositive = 'lake，{lake}\n1.2::blue_eyes, sun::'
  assert.equal(ruleCount(local),3)
  assert.equal(ruleCount(draftFilter()),0)
  const global = rules({presets:['school','people']})
  assert.equal(ruleCount(global), FILTER_PRESETS.people.length + FILTER_PRESETS.school.length)
  global.presets.push('appearance')
  assert.deepEqual(defaultFilter().presets,[])
  assert.equal(ruleCount({...global,enabled:false}),0)
})

test('Weights: wrappers, escaped commas, nested numeric groups and exact tag identity', () => {
  const original = draft('rain, 1.5::Blue_Eyes::, -2::fog::, {ink}, [shade], (glow:1.25), watercolor (medium), ' +
    '1.2::sea, {[BLUE eyes]}, -1::bell, eagle::, sky::, foggy, red\\,blue, 1.1::plane2::')
  const plan = send(original,rules({common:'{blue eyes}, 1.3::fog, ink::, shade，glow\nbell, plane2'}))
  const visible = block(plan.text)
  assert.equal(visible.prompt, 'rain, watercolor (medium), 1.2::sea, -1::eagle::, sky::, foggy, red\\,blue')
  assert.deepEqual(plan.removed.map(row => row.text),
    ['1.5::Blue_Eyes::','-2::fog::','{ink}','[shade]','(glow:1.25)','1.2::{[BLUE eyes]}::','1.2::-1::bell::::','1.1::plane2::'])
  assert.ok(plan.removed.every(row => row.restore && row.slot === null && row.field === 'scenePositive'))
  assert.deepEqual(plan.restore(visible),original)
})

test('Preview: each draft region obeys only its own global, local and common selectors', () => {
  const global = rules({common:'day', scenePositive:'lake', characterNegative:'ink'})
  const local = {...draftFilter(), common:'rain', sceneNegative:'snow', characterPositive:'blue eyes'}
  const all = 'day, rain, lake, snow, ink, blue_eyes'
  const original = draft(all,all,[{prompt:all,negative:all,name:'M',x:.3,y:.7}])
  const copy = structuredClone(original)
  const plan = send(original,global,local,{instruction:'用day和rain，去掉ink，保留海岸'})
  const visible = block(plan.text)
  assert.equal(visible.prompt,'snow, ink, blue_eyes')
  assert.equal(visible.negative,'lake, ink, blue_eyes')
  assert.deepEqual(visible.characters,[{prompt:'lake, snow, ink',negative:'lake, snow, blue_eyes',name:'Role 1',x:.3,y:.7}])
  assert.equal(plan.text.split('\n')[0],'用和，去掉，保留海岸')
  assert.equal(plan.removed.filter(row => row.restore).length,12)
  assert.equal(plan.removed.filter(row => !row.restore).length,3)
  assert.deepEqual(original,copy)
  assert.deepEqual(plan.restore(visible),copy)
  assert.equal(block(send(original,global,{...local,enabled:false}).text).prompt,'rain, snow, ink, blue_eyes')
  assert.equal(block(send(original,global).text).negative,'rain, lake, snow, ink, blue_eyes')
})

test('Instructions: CJK adjacency, phrase boundaries and balanced weighted groups', () => {
  const global = rules({scenePositive:'blue eyes, 猫, a+b, watercolor (medium)'})
  const local = {...draftFilter(),characterNegative:'night rain'}
  const text = '把BLUE_eyes改成绿色，在猫旁用1.2::night_rain, lake::与{blue eyes}以及a+b和watercolor (medium)'
  assert.equal(filterText(text,global,local),'把改成绿色，在旁用1.2::lake::与以及和')
  const similar = 'pale_blue_eyes, blue eyeshadow, blue eyes-red, abcblue_eyes, artist:blue_eyes'
  assert.equal(filterText(similar,global),similar)
  assert.equal(filterText('blue eyes, green, blue_eyes',global),'green')
  assert.equal(filterText('sky, [night rain], landscape',global,local),'sky, landscape')
  assert.equal(filterText('画1.2::以blue_eyes为主题, 水彩::的插图',global),'画1.2::以为主题, 水彩::的插图')
  const preview = send(draft(''),global,local,{instruction:text})
  assert.equal(preview.text,filterText(text,global,local))
  assert.deepEqual(preview.removed.map(item => item.text),['BLUE_eyes','猫','1.2::night_rain::','{blue eyes}','a+b','watercolor (medium)'])
  assert.ok(preview.removed.every(item => !item.restore && item.source === 'instruction'))
  assert.deepEqual(preview.restore(draft('sky')),draft('sky'))
})

test('Compliance uses Unicode normalization and age ranges; presets also work separately', () => {
  const original = draft('park, {ＣＨＩＬＤ}, school_girl, 17 years old, eighteenth, 18 years old, 21歳, kindergarten, childhood',
    '公园, [十七岁], １８岁, 儿\u200b童')
  const plan = send(original,rules(),undefined,{instruction:'🌸公园里的小学生和未满１８岁的游客'})
  assert.equal(plan.text.split('\n')[0],'🌸公园里的和的游客')
  assert.deepEqual(block(plan.text),draft('park, eighteenth, 18 years old, 21歳, childhood','公园, １８岁'))
  assert.deepEqual(plan.restore(block(plan.text)),original)
  const presets = rules({minorProtection:false,presets:['school','appearance','people']})
  const all = 'kindergarten, young_boy, child, playground'
  const source = draft(all,all,[{prompt:all,negative:all}])
  assert.deepEqual(block(send(source,presets).text),draft('playground','playground',[{prompt:'playground',negative:'playground'}]))
  assert.deepEqual(block(send(source,rules({minorProtection:false})).text),source)
})

test('References: filters merge by side; style-only mode strips the reference cast, not the local one', () => {
  const reference = {...draft('artist:A, solo, blue hair, Mina, fog, ink','grain, shade',
    [{prompt:'red scarf, bell', negative:'grain, snow', name:'Mina'}]), text:'artist:A, fog', cover:'private'}
  const original = structuredClone(reference)
  const current = draft('trees','',[{prompt:'red scarf',negative:'wind'}])
  const global = rules({characterPositive:'fog',scenePositive:'bell', sceneNegative:'grain'})
  const full = send(current,global,undefined,{reference})
  assert.match(full.text,/Style reference \(preserve weights and repetitions\): artist:A\n/)
  assert.doesNotMatch(full.text,/private|fog|grain|bell/)
  assert.deepEqual(block(full.text,'Reference draft: '),draft('artist:A, solo, blue hair, Mina, ink','shade',
    [{name:'Role 1',prompt:'red scarf',negative:'snow'}]))
  const style = send(current,global,undefined,{reference,action:'style'})
  assert.deepEqual(block(style.text,'Reference draft: '),draft('artist:A, ink','shade'))
  assert.deepEqual(block(style.text),current)
  assert.ok(style.removed.every(item => item.source === 'reference' && !item.restore))
  assert.deepEqual(style.restore(draft('story')),draft('story'))
  assert.deepEqual(reference,original)
  const mixed = send(current,{...global,stripStyleReferenceCharacters:false},undefined,{reference,action:'style'})
  assert.equal(mixed.text,full.text)
  const unsynced = send(current,{...global,filterArtistReferences:false},undefined,{reference})
  assert.deepEqual(block(unsynced.text,'Reference draft: '),draft(original.prompt,original.negative,original.characters))
})

test('Restore: preserve slot, sign, coordinates, weight and anchor; collapse only AI echoes', () => {
  const original = draft('sea, 1.2::birds, trees::, sand, [birds]', '-2::fog::, boat', [
    {name:'A',prompt:'{red_hat}, smile',negative:'[grain]',x:.1,y:.2},
    {name:'B',prompt:'wind, 1.6::red hat::',negative:'1.2::grain::',x:.6,y:.5}
  ])
  const global = rules({common:'birds, trees, fog, red hat, grain'})
  const plan = send(original,global)
  const answer = draft('day, sea, birds, sand, {trees}, birds', 'boat, fog, ice', [
    {name:'Role 1', prompt:'red hat, smile, wave',negative:'grain, dark'},
    {name:'New', prompt:'wind, lake, red_hat',negative:'grain',x:.9,y:.8}
  ])
  const expected = draft('day, sea, 1.2::birds, trees::, sand, [birds]', '-2::fog::, boat, ice', [
    {name:'A',prompt:'{red_hat}, smile, wave',negative:'[grain], dark',x:.1,y:.2},
    {name:'New',prompt:'wind, 1.6::red hat::, lake',negative:'1.2::grain::',x:.9,y:.8}
  ])
  const copy = structuredClone(answer)
  assert.deepEqual(plan.removed.filter(row => row.field === 'characterNegative').map(row => row.slot),[0,1])
  assert.deepEqual(plan.restore(answer),expected)
  assert.deepEqual(plan.restore(expected),expected)
  assert.deepEqual(answer,copy)
  global.common = ''
  original.characters[0].name = 'Change while waiting'
  assert.deepEqual(plan.restore(answer),expected)
})

test('An omitted protected slot never migrates into a neighboring character', () => {
  const original = draft('scene','',[{prompt:'left',negative:''},{prompt:'right, [key]',negative:'-1::fog::',x:.7,y:.6}])
  const plan = send(original,rules({characterPositive:'key',characterNegative:'fog'}))
  const updated = {prompt:'revised',negative:''}
  assert.deepEqual(plan.restore(draft('new','',[updated])),draft('new','',[updated,original.characters[1]]))
  assert.deepEqual(plan.restore(draft('new')),draft('new','',original.characters))
})

test('Restore: rejoin partial weighted groups and avoid wrong-slot echoes', () => {
  const current = draft('1.3::mist, [rain, sky], lake::','',[{prompt:'{key}',negative:''},{prompt:'[bell]',negative:''}])
  const plan = send(current,rules({scenePositive:'rain',characterPositive:'key, bell'}))
  const reply = draft('day, 1.3::mist, [sky], lake::, white','',[{prompt:'bell',negative:'bell'},{prompt:'key',negative:''}])
  const result = plan.restore(reply)
  assert.equal(result.prompt,'day, 1.3::mist, [rain, sky], lake::, white')
  assert.deepEqual(result.characters,[{prompt:'{key}',negative:'bell'},{prompt:'[bell]',negative:''}])
  const different = plan.restore(draft('day, 1.1::mist, sky, lake::, white'))
  assert.ok(different.prompt.includes('1.3::[rain]::'))
})

test('All four actions use draft context; no API keys, local rules or picture data in preview', () => {
  const current = {...draft('lake, secret'), model:'private-model', apiKey:'private-key', local:{scenePositive:'private-rule'}}
  const reference = {...draft('oil paint'), text:'oil paint', cover:'private-picture'}
  for (const action of ['write','optimize','angle','style']) {
    const plan = send(current,rules({common:'secret'}),undefined,{action,reference})
    assert.equal(block(plan.text).prompt,'lake')
    assert.match(plan.text,/oil paint/)
    assert.doesNotMatch(plan.text,/private-|secret/)
  }
  const photo = send(current,rules({common:'secret'}),undefined,{action:'reverse',instruction:'describe secret',reference})
  assert.equal(photo.text,'describe')
  assert.deepEqual(photo.restore(draft('photo')),draft('photo'))
})

test('Master off: user text, names, weights and references stay intact, local filter ignored', () => {
  const source = draft(' 1.2::A, B::, {child},  mist','fog',[{name:'Moon',prompt:'mist',negative:'day'}])
  const input = {instruction:'请保留 1.2::A, B::，还有child',reference:{...source,text:source.prompt},action:'style'}
  const global = {...defaultFilter(),common:'A, mist, fog',presets:['people']}
  const local = {...draftFilter(),common:'day, B'}
  const plan = send(source,global,local,input)
  assert.deepEqual(block(plan.text),source)
  assert.deepEqual(block(plan.text,'Reference draft: '),source)
  assert.equal(plan.text.split('\n')[0],input.instruction)
  assert.deepEqual(plan.removed,[])
  assert.equal(filterText(input.instruction,global,local),input.instruction)
  const answer = draft('other')
  assert.equal(plan.restore(answer),answer)
})
