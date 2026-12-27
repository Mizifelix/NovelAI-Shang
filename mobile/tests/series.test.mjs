import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultFilter, draftFilter } from '../web/send-filter.js'
import { generationPayload, generationQuote } from '../web/novelai-client.js'
import {
  newSeries, newCard, splitScenes, extractStyle, mergeTags, seriesSend, parseSeriesPlan,
  frameDraft, checkPrompts, referenceId, seriesQuote
} from '../web/series-store.js'

const opus = {active:true,tier:3,anlas:100,usage:{isNegative:false}}
const draft = {
  model:'nai-diffusion-5-full', width:832, height:1216, steps:28, sampler:'k_euler', noise_schedule:'native',
  scale:5, seed:'4294967295', prompt:'artist:mika, red coat', negative:'blur', characters:[],
  sendFilter:draftFilter(), reference:[{image:'draft only'}], referenceCount:1, image:'never send', mask:'never send'
}
const shots = () => ({...newSeries(),story:'抵达车站，换乘',count:2})
const parse = (raw,series=shots()) => parseSeriesPlan(raw,series,seriesSend(series,draft,defaultFilter()).restore)

test('Series: prose, fenced JSON, brackets in captions, arrays and auto-count rationale', () => {
  const block = '说明\n~~~json\n[{"title":"到站","scene":"侧面","prompt":"train, [sky]","negative":"fog","characters":[{"prompt":"hat"}]}, "bridge",]\n~~~'
  for (const raw of [block,block.replaceAll('~',String.fromCharCode(96))]) {
    const {cards} = parse(raw)
    assert.deepEqual(cards.map(c => c.prompt),['train, [sky]','bridge'])
    assert.equal(cards[0].title,'到站')
    assert.equal(cards[0].characters[0].prompt,'hat')
    assert.equal(cards[0].negative,'fog')
    assert.equal(cards[1].status,'pending')
  }
  const config = {...shots(),mode:'novel',novel:'换乘',guide:'远景',autoCount:true}
  assert.match(seriesSend(config,draft,defaultFilter()).text,/换乘[\s\S]*远景/)
  const result = parse('说明 {"steps":["gate","train","river"],"count_reason":"三场转折"} 完毕',config)
  assert.equal(result.reason,'三场转折')
  assert.equal(result.cards.length,3)
  assert.equal(parse('["a","b"] plus details').cards[1].prompt,'b')
})

test('Series: refusals, malformed replies, empty/duplicate frames and mismatched counts leave cards intact', () => {
  const config = {...shots(),cards:[newCard('keep this')]}
  for (const bad of ['','[]','invalid','Sorry, I cannot help. ["a","b"]','["","b"]','["a","A"]',
    '[{"scene":"blank"},"a"]','["gate","track","field"]','["a", "抱歉，我无法提供"]']) {
    assert.throws(() => parse(bad,config))
    assert.equal(config.cards[0].prompt,'keep this')
  }
  for (const count of [1,51,2.5]) assert.throws(() => seriesSend({...config,count},draft,defaultFilter()))
  assert.throws(() => checkPrompts(splitScenes('River, sky\nriver,sky')))
  assert.throws(() => splitScenes('line\n'.repeat(51)))
  assert.equal(splitScenes('train\r\n\r\n   \nbridge').length,2)
})

test('Series: weighted style, base, cast, per-shot negatives and seed wrap; draft references never inherited', () => {
  const style = extractStyle('1.2::artist:ki, by ri, cloud::, @art, watercolor, wide shot')
  assert.equal(style,'1.2::artist:ki, by ri::, @art, watercolor')
  assert.equal(mergeTags(style,style,'watercolor, forest'),style + ', forest')
  assert.equal(mergeTags('illustration, illustration','illustration, forest'),'illustration, forest')
  const series = {...shots(),style:'artist:mika, illustration',cards:splitScenes('forest, illustration\nriver, artist:mika')}
  const base = {...draft,characters:[{name:'A',prompt:'hat',negative:'scarf',x:.7,y:.6}]}
  Object.assign(series.cards[1],{negative:'glow',characters:[{prompt:'smiling',negative:'sunglasses'}]})
  const frame = frameDraft(series,base,1)
  assert.equal(frame.prompt,'artist:mika, illustration, red coat, river')
  assert.equal(frame.negative,'blur, glow')
  assert.deepEqual(frame.characters,[{x:.7,y:.6,name:'A',prompt:'hat, smiling',negative:'scarf, sunglasses'}])
  assert.equal(frame.seed,0)
  assert.equal(frameDraft(series,base,0).seed,4294967295)
  assert.equal(generationPayload(frame).parameters.director_reference_images,undefined)
  assert.ok(!('image' in frame || 'mask' in frame || 'reference' in frame || 'referenceCount' in frame))
  const bare = frameDraft({...series,inherit:false,styleLock:false},base,0)
  assert.equal(bare.prompt,'forest, illustration')
  assert.equal(bare.negative,'')
  assert.deepEqual(bare.characters,[])
})

test('Series: global + local four-region filter applies to narrative, anchor, cast and every returned shot', () => {
  const config = {...shots(),story:'arrival, mist, veil',style:'{ink}, artist:mika'}
  const rules = {...defaultFilter(),enabled:true,scenePositive:'mist\nink',characterNegative:'veil'}
  const base = {...draft,prompt:'red, 1.5::mist::',negative:'[glow]',characters:[
    {name:'Lead',prompt:'{red hair}',negative:'-2::veil::',x:.2,y:.6}
  ],sendFilter:{...draftFilter(),sceneNegative:'glow',characterPositive:'red hair'}}
  const send = seriesSend(config,base,rules)
  assert.doesNotMatch(send.text,/Lead|mist|ink|glow|red hair|veil/)
  assert.match(send.text,/arrival/)
  assert.match(send.text,/artist:mika/)
  const {cards} = parseSeriesPlan('[{"prompt":"forest","characters":[{"prompt":"sitting"}]},"bridge"]',config,send.restore)
  for (const card of cards) {
    assert.match(card.prompt,/1\.5::mist::/)
    assert.match(card.prompt,/\{ink\}/)
    assert.equal(card.negative,'[glow]')
    assert.match(card.characters[0].prompt,/\{red hair\}/)
    assert.equal(card.characters[0].negative,'-2::veil::')
    assert.equal(card.characters[0].name,'Lead')
  }
})

test('Series: off, initial, previous and frozen canvas use identical reference decisions for dispatch and billing', () => {
  const series = newSeries()
  assert.equal(series.preciseRefMode,'off')
  assert.equal(series.attach,false)
  assert.ok(series.inherit && series.styleLock)
  series.cards = [11,22,33].map(imageId => ({...newCard(),imageId}))
  for (const [mode,ids] of Object.entries({off:[null,null,null],initial:[null,11,11],previous:[null,11,22],canvas:[44,44,44]})) {
    series.preciseRefMode = mode
    const indices = [0,1,2]
    assert.deepEqual(indices.map(i => referenceId(series,i,44)),ids)
    const q = seriesQuote(draft,opus,mode,indices)
    const count = ids.filter(Boolean).length
    assert.deepEqual([q.referenceCount,q.referenceCost,q.total,q.after],[count,count*5,count*5,100-count*5])
    assert.equal(seriesQuote(draft,opus,mode,[0]).total,mode === 'canvas' ? 5 : 0)
    assert.equal(seriesQuote(draft,opus,mode,[2]).total,mode === 'off' ? 0 : 5)
  }
  assert.throws(() => referenceId(series,0,null),/画布/)
  assert.throws(() => referenceId({...series,preciseRefMode:'initial',cards:[newCard()]},1,44),/参考图/)
})

test('Series: exact per-index Opus, V5 allowance, exhausted, unknown, steps and size quotes', () => {
  for (const [params,account,note] of [
    [{model:'nai-diffusion-4-5-full'},opus,'opusFree'],[{},opus,'quotaFree'],
    [{},{...opus,usage:{isNegative:true}},'quotaSpent'],[{},{...opus,usage:null},'quotaUnknown'],
    [{steps:35},opus,'overSteps'],[{width:1536},opus,'overSize']
  ]) {
    const base = {model:draft.model,width:832,height:1216,steps:28,...params}
    const unit = generationQuote(base,account)
    const q = seriesQuote({...draft,...params},account,'previous',[0,1,2])
    assert.equal(q.note,note)
    assert.equal(q.total,unit.total*3+10)
    assert.equal(q.after,100-q.total)
    assert.equal(seriesQuote(base,account,'previous',[1,2]).total,unit.total*2+10)
  }
  assert.deepEqual(seriesQuote(draft,null,'canvas',[0,1]),{known:false,count:2,referenceCost:10,referenceCount:2})
})
