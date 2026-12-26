import { PRESETS, listModels, modelCapabilities, presetModels } from './ai-client.js'
import { icon } from './icons.js'
import { t } from './i18n.js'

const $ = id => document.getElementById(id)
const presets = new Map(PRESETS.map(p => [p.id,p]))
const same = (a,b) => a.id === b?.id && a.model === b.model
const modelKey = ({id,model}) => JSON.stringify([id,model])
function el(tag,text) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}
function glyph(name) {
  const node = el('i')
  icon(node,name)
  return node
}
function pressed(button,yes) {
  button.classList.toggle('active',yes)
  button.setAttribute('aria-pressed',yes)
}

export function initModelSwitcher({provider, openAPI, onChange, work, notify}) {
  const sheet = $('modelSwitcher'), search = $('modelSearch'), filters = $('modelFilters')
  const list = $('modelList'), options = $('modelOptions')
  // Keep session-only keys out of the saved connections, even when switching providers.
  const saved = JSON.parse(localStorage.providers || '{}')
  if (provider) saved[provider.id] = provider
  const accounts = {...saved}
  const catalog = new Map()
  const limits = new Map()
  const preferences = JSON.parse(localStorage.modelOptions || '{}')
  const stars = JSON.parse(localStorage.modelStars || '[]')
  let recent = JSON.parse(localStorage.modelRecent || '[]')
  let filter

  function rememberChoice({id,model,thinking='default',effort='default'}) {
    const choice = {id,model,thinking,effort}
    recent = [choice, ...recent.filter(item => !same(item,choice))].slice(0,5)
    localStorage.modelRecent = JSON.stringify(recent)
  }
  if (provider && !recent.length) rememberChoice(provider)

  function activate(config,remember) {
    const {id} = config
    const caps = modelCapabilities(config)
    const key = modelKey(config)
    const settings = config.thinking ? config : preferences[key] || config
    const thinking = caps.thinking && settings.thinking || 'default'
    const effort = caps.effort && settings.effort || 'default'
    provider = accounts[id] = {...config,thinking,effort}
    if (caps.thinking || caps.effort) {
      preferences[key] = {thinking,effort}
      localStorage.modelOptions = JSON.stringify(preferences)
    }
    if (remember) {
      saved[id] = provider
      localStorage.provider = JSON.stringify(provider)
    } else {
      delete saved[id]
      localStorage.removeItem('provider')
    }
    localStorage.providers = JSON.stringify(saved)
    rememberChoice(provider)
    onChange(provider)
  }

  function choose({id,model,thinking,effort}) {
    sheet.close()
    if (!accounts[id]) return openAPI({...presets.get(id),model})
    activate({...accounts[id],model,thinking,effort},!!saved[id])
  }

  function renderOptions() {
    options.hidden = !provider
    if (!provider) return
    $('currentModel').textContent = provider.model
    const caps = modelCapabilities(provider)
    $('thinkingRow').hidden = !caps.thinking
    $('effortRow').hidden = !caps.effort || provider.thinking === 'off'
    for (const button of options.querySelectorAll('button')) {
      const field = button.hasAttribute('data-thinking') ? 'thinking' : 'effort'
      pressed(button,button.dataset[field] === (provider[field] || 'default'))
    }
  }
  options.onclick = event => {
    const button = event.target.closest('button')
    if (!button) return
    const {thinking='default',effort='default'} = provider
    activate({...provider,thinking,effort,...button.dataset},!!saved[provider.id])
    renderOptions()
    renderList()
  }

  function refresh(preset) {
    const {id} = preset
    const account = accounts[id]
    if (!account || account.protocol === 'azure') return notify(t('modelPresets') + ' · ' + preset.label)
    work(async signal => {
      const models = await listModels(account,signal)
      if (!accounts[id]) return
      catalog.set(id,models)
      if (sheet.open) renderList()
      notify(preset.label + ' · ' + models.length)
    })
  }
  function names(preset) {
    const {id} = preset
    const models = catalog.get(id) || presetModels(preset)
    return [...new Set([accounts[id]?.model, ...models].filter(Boolean))]
  }
  function row(item,group) {
    const {id,model} = item
    const line = el('div')
    line.className = 'row model-row'
    const button = el('button')
    Object.assign(button.dataset,{id,model})
    button.title = model
    button.onclick = () => choose(item)
    pressed(button,same(item,provider))
    const text = el('span')
    text.append(el('b',model))
    const meta = []
    if (group !== id) meta.push(presets.get(id).label)
    if (!accounts[id]) meta.push(t('keyFirst'))
    if (group === 'recent') {
      if (item.thinking === 'on') meta.push(t('thinkingOn'))
      if (item.thinking === 'off') meta.push(t('thinkingOff'))
      if (item.thinking !== 'off' && item.effort !== 'default') {
        meta.push(t('reasoningEffort') + ' · ' + t({low:'effortLow',medium:'effortMedium',high:'effortHigh'}[item.effort]))
      }
    }
    if (meta.length) text.append(el('small',meta.join(' · ')))
    button.append(text)
    if (same(item,provider)) button.append(glyph('check'))
    const star = el('button')
    const pinned = stars.some(s => same(item,s))
    Object.assign(star.dataset,{id,star:model})
    star.className = pinned ? 'starred' : ''
    star.setAttribute('aria-pressed',pinned)
    star.title = t(pinned ? 'unpinModel' : 'pinModel') + ' · ' + model
    star.setAttribute('aria-label',star.title)
    star.append(glyph('star'))
    star.onclick = () => {
      if (pinned) stars.splice(stars.findIndex(s => same(item,s)),1)
      else stars.unshift({id,model})
      localStorage.modelStars = JSON.stringify(stars)
      renderList()
    }
    line.append(button,star)
    return line
  }

  function renderList() {
    const query = search.value.trim().toLowerCase()
    const matches = text => text.toLowerCase().includes(query)
    const result = document.createDocumentFragment()
    function group(key,title,items,symbol) {
      const rows = items.filter(({id,model}) => matches(id) || matches(model) || matches(presets.get(id).label))
      if (!rows.length) return
      const card = el('section')
      card.dataset.group = key
      const heading = el('div')
      heading.className = 'row model-heading'
      if (symbol) heading.append(glyph(symbol))
      heading.append(el('strong',title))
      if (!symbol) {
        const reload = el('button',t('modelRefresh'))
        reload.dataset.refresh = key
        reload.onclick = () => refresh(presets.get(key))
        heading.append(reload)
      }
      card.append(heading)
      // Search the whole catalog, but only build visible batches of large remote lists.
      const limit = limits.get(key) || 40
      for (const item of rows.slice(0,limit)) card.append(row(item,key))
      if (rows.length > limit) {
        const more = el('button',t('moreModels') + ' · ' + (rows.length - limit))
        more.className = 'more-models'
        more.onclick = () => {
          limits.set(key,limit + 40)
          renderList()
        }
        card.append(more)
      }
      result.append(card)
    }
    if (filter === 'all' || filter === 'starred') group('starred',t('modelPinned'),stars,'star')
    if (filter === 'all' || filter === 'recent') group('recent',t('modelHistory'),recent,'clock')
    const more = el('details')
    more.append(el('summary',t('modelMore')))
    for (const preset of platforms()) {
      const {id,label} = preset
      if (filter !== 'all' && filter !== id) continue
      const models = names(preset)
      if (models.length) group(id,label,models.map(model => ({id,model})))
      else if (matches(label) || matches(id)) {
        const button = el('button',label)
        button.onclick = () => { sheet.close(); openAPI(preset) }
        more.append(button)
      }
    }
    if (more.children.length > 1) {
      more.open = !!query
      result.append(more)
    }
    if (!result.childElementCount) result.append(el('p',t('modelEmpty')))
    list.replaceChildren(result)
  }
  function platforms() {
    const rank = p => provider?.id === p.id ? 0 : accounts[p.id] ? 1 : 2
    return [...PRESETS].sort((a,b) => rank(a) - rank(b))
  }
  function update() {
    limits.clear()
    for (const button of filters.children) pressed(button,button.dataset.filter === filter)
    renderList()
    list.scrollTop = 0
  }
  search.oninput = update
  filters.onclick = e => {
    const button = e.target.closest('button')
    if (!button) return
    filter = button.dataset.filter
    update()
  }
  // Only a downward pull at the top belongs to the sheet, not to its scrolling list.
  list.onpointerdown = event => {
    if (list.scrollTop > 0) event.stopPropagation()
  }
  $('chooseAI').onclick = () => {
    filter = 'all'
    search.value = ''
    filters.replaceChildren()
    const tabs = [['all',t('modelAll')],['starred',t('modelStars')],['recent',t('modelRecent')]]
    for (const p of platforms()) if (names(p).length) tabs.push([p.id,p.label])
    for (const [id,label] of tabs) {
      const button = el('button',label)
      if (id === 'starred') button.prepend(glyph('star'))
      button.dataset.filter = id
      filters.append(button)
    }
    update()
    renderOptions()
    sheet.showModal()
    filters.scrollLeft = 0
  }
  $('connectPlatform').onclick = () => { sheet.close(); openAPI() }
  sheet.onclose = () => {
    if (!sheet.open) list.replaceChildren()
  }
  return {
    get:id => accounts[id],
    remembered:id => !!saved[id],
    connect(config,remember) {
      catalog.delete(config.id)
      activate(config,remember)
    },
    forget(id) {
      delete saved[id]
      delete accounts[id]
      catalog.delete(id)
      localStorage.providers = JSON.stringify(saved)
      if (provider?.id === id) {
        provider = null
        localStorage.removeItem('provider')
        onChange(null)
      }
    }
  }
}
