import {
  PRESETS, listModels, modelCapabilities, modelOptions, presetModels,
  rememberModelCapabilities, forgetModelCapabilities
} from './ai-client.js'
import { $, el, icon, pressed } from './icons.js'
import { t } from './i18n.js'

const presets = new Map(PRESETS.map(p => [p.id,p]))
// Synced desktop connections use relay:host. Keep their IDs, options and MRU entries intact.
export const isRelaySlot = id => id.startsWith('auto:') || id.startsWith('relay:')
export function providerName(id) {
  if (isRelaySlot(id)) return id.slice(id.indexOf(':') + 1)
  if (id === 'auto') return t('relay')
  if (['siliconflow','dashscope','ark','glm','compatible'].includes(id)) return t(id)
  return {gemini:'Gemini',claude:'Claude',grok:'Grok'}[id] || presets.get(id).label
}
const same = (a,b) => a.id === b?.id && a.model === b.model
const modelKey = ({id,model}) => JSON.stringify([id,model])
function glyph(name) {
  const node = el('i')
  icon(node,name)
  return node
}

const optionLabels = {
  default:'modelDefault', on:'optionOn', off:'optionOff', adaptive:'optionAdaptive',
  between_tools:'optionBetween', standard:'optionStandard', pro:'optionPro',
  none:'effortNone', minimal:'effortMinimal', low:'effortLow', medium:'effortMedium',
  high:'effortHigh', xhigh:'effortXhigh', max:'effortMax', ultra:'effortUltra',
  priority:'speedPriority', fast:'speedFast', ultrafast:'speedUltrafast', flex:'speedFlex'
}
function badges(config) {
  const {thinking,effort,speed} = modelOptions(config)
  const labels = []
  if (thinking === 'on') labels.push(t('thinkingEnabled'))
  else if (thinking === 'off') labels.push(t('thinkingDisabled'))
  else if (thinking !== 'default') labels.push(t(optionLabels[thinking]))
  if (effort !== 'default') labels.push(t('effortTag').replace('{level}',t(optionLabels[effort])))
  if (speed !== 'default') labels.push(t(optionLabels[speed]))
  return labels.join(' · ')
}

export function initModelSwitcher({provider, openAPI, onChange, work, notify, personal}) {
  const sheet = $('modelSwitcher'), search = $('modelSearch'), filters = $('modelFilters')
  const list = $('modelList'), options = $('modelOptions'), inline = $('aiInlineOptions')
  // Keep session-only keys out of the saved connections, even when switching providers.
  const saved = JSON.parse(localStorage.providers || '{}')
  if (provider) saved[provider.id] = provider
  const accounts = {...saved}
  const catalog = new Map()
  const limits = new Map()
  const manual = new Map()
  const preferences = JSON.parse(localStorage.modelOptions || '{}')
  const stars = JSON.parse(localStorage.modelStars || '[]')
  let recent = JSON.parse(localStorage.modelRecent || '[]')
  // Provider order survives even after one platform fills all five recent model slots.
  let order = [...new Set([provider?.id, ...recent.map(item => item.id), ...Object.keys(saved)])]
    .filter(id => accounts[id])
  const connected = () => order.map(id => accounts[id])
  let filter, reusable = false

  function rememberChoice({id,model,thinking='default',effort='default',speed='default'}) {
    const choice = {id,model,thinking,effort,speed}
    recent = [choice, ...recent.filter(item => !same(item,choice))].slice(0,5)
    localStorage.modelRecent = JSON.stringify(recent)
  }
  provider = accounts[order[0]] || null
  if (provider) {
    localStorage.provider = JSON.stringify(provider)
    if (!same(provider,recent[0])) rememberChoice(provider)
  }

  function persist() {
    const entries = order.filter(id => saved[id]).map(id => [id,saved[id]])
    localStorage.providers = JSON.stringify(Object.fromEntries(entries))
    if (provider && saved[provider.id]) localStorage.provider = JSON.stringify(provider)
    else localStorage.removeItem('provider')
    onChange(provider)
  }

  function activate(config,remember) {
    const {id} = config
    const key = modelKey(config)
    const settings = modelOptions(config.thinking ? config : {...config,...preferences[key]})
    provider = accounts[id] = {...config,...settings}
    preferences[key] = settings
    localStorage.modelOptions = JSON.stringify(preferences)
    if (remember) saved[id] = provider
    else delete saved[id]
    order = [id,...order.filter(item => item !== id)]
    rememberChoice(provider)
    persist()
  }

  function choose({id,model,thinking,effort,speed}) {
    sheet.close()
    if (!accounts[id]) return openAPI({...presets.get(id),model})
    const config = model === accounts[id].model && !thinking
      ? accounts[id] : {...accounts[id],model,thinking,effort,speed}
    activate(config,!!saved[id])
  }

  function renderOptions() {
    reusable = false
    inline.hidden = options.hidden = !provider
    if (!provider) return
    $('currentModel').textContent = providerName(provider.id) + ' · ' + provider.model
    const caps = modelCapabilities(provider), values = modelOptions(provider)
    for (const host of [inline,options]) {
      for (const group of host.querySelectorAll('[data-option]')) {
        const field = group.dataset.option
        const modes = field === 'effort' && values.thinking === 'between_tools'
          ? caps.effort.filter(level => !['xhigh','max'].includes(level)) : caps[field]
        group.parentElement.hidden = modes.length === 1 || field === 'effort' && values.thinking === 'off'
        // Keep the existing buttons while moving the pill, including keyboard focus.
        if (group.children.length !== modes.length ||
            modes.some((mode,i) => group.children[i].dataset[field] !== mode)) {
          group.replaceChildren(...modes.map(mode => {
            const button = el('button',t(optionLabels[mode]))
            button.dataset[field] = mode
            button.dataset.i = optionLabels[mode]
            return button
          }))
        }
        for (const button of group.children) pressed(button,button.dataset[field] === values[field])
      }
    }
  }
  inline.onclick = options.onclick = event => {
    const button = event.target.closest('button')
    if (!button) return
    const field = button.parentElement.dataset.option
    const values = modelOptions(provider)
    values[field] = button.dataset[field]
    if (field === 'effort' && values.effort === 'none') values.thinking = 'default'
    activate({...provider,...values},!!saved[provider.id])
    if (sheet.open) renderList()
  }

  function refresh(id) {
    const account = accounts[id]
    if (account.protocol === 'azure') return notify(t('modelPresets') + ' · ' + providerName(id))
    work(async signal => {
      const models = await listModels(account,signal)
      if (!accounts[id]) return
      reusable = false
      catalog.set(id,models)
      if (saved[id]) rememberModelCapabilities(accounts[id])
      if (provider.id === id) onChange(provider)
      if (sheet.open) renderList()
      notify(providerName(id) + ' · ' + models.length)
    })
  }
  function names(preset) {
    const {id} = preset
    const models = catalog.get(id) || presetModels(preset)
    return [...new Set([accounts[id]?.model, ...models].filter(Boolean))]
  }
  function refreshButton(id) {
    const button = el('button',t('modelRefresh'))
    button.dataset.refresh = id
    button.setAttribute('aria-label',button.textContent + ' · ' + providerName(id))
    button.onclick = () => refresh(id)
    return button
  }
  function manualRow(id) {
    const line = el('div')
    line.className = 'row model-manual'
    const input = el('input'), use = el('button',t('modelUse'))
    input.dataset.manual = use.dataset.useModel = id
    input.placeholder = t('modelManual')
    input.setAttribute('aria-label',input.placeholder + ' · ' + providerName(id))
    input.autocomplete = 'off'
    input.autocapitalize = 'off'
    input.spellcheck = false
    input.value = manual.get(id) ?? search.value.trim()
    use.disabled = !input.value.trim()
    input.oninput = () => {
      manual.set(id,input.value)
      use.disabled = !input.value.trim()
    }
    use.onclick = () => choose({id,model:input.value.trim()})
    input.onkeydown = event => {
      if (!event.isComposing && event.key === 'Enter') use.click()
    }
    line.append(input,use)
    return line
  }
  function row(item,group) {
    const {id,model} = item
    const line = el('div')
    line.className = 'row model-row'
    const button = el('button')
    Object.assign(button.dataset,{id,model})
    button.title = model
    button.onclick = () => choose(item)
    const selected = personal() && same(item,provider)
    pressed(button,selected)
    const text = el('span')
    text.append(el('b',model))
    const meta = []
    if (group !== id) meta.push(providerName(id))
    if (!accounts[id]) meta.push(t('keyFirst'))
    if (group === 'recent') {
      const tags = badges({...accounts[id],...item})
      if (tags) meta.push(tags)
    }
    if (meta.length) text.append(el('small',meta.join(' · ')))
    button.append(text)
    if (selected) button.append(glyph('check'))
    if (group === 'connected') {
      line.append(button,refreshButton(id))
      return line
    }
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
    reusable = false
    const query = search.value.trim().toLowerCase()
    const matches = text => text.toLowerCase().includes(query)
    const result = document.createDocumentFragment()
    function section(key,title,symbol) {
      const card = el('section')
      card.dataset.group = key
      if (personal() && provider?.id === key) card.dataset.current = 'true'
      const heading = el('div')
      heading.className = 'row model-heading'
      if (symbol) heading.append(glyph(symbol))
      heading.append(el('strong',title))
      if (accounts[key]) heading.append(refreshButton(key))
      card.append(heading)
      if (accounts[key]) card.append(manualRow(key))
      return card
    }
    function group(key,title,items,symbol,parent = result) {
      const rows = !query ? items : items.filter(({id,model}) => matches(id) || matches(model) || matches(providerName(id)))
      if (!rows.length) return
      const card = section(key,title,symbol)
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
      parent.append(card)
    }
    const configured = item => accounts[item.id]
    if (filter === 'all') group('connected',t('modelConnected'),connected(),'check')
    if (filter === 'all' || filter === 'starred') group('starred',t('modelPinned'),stars.filter(configured),'star')
    if (filter === 'all' || filter === 'recent') group('recent',t('modelHistory'),recent.filter(configured),'clock')
    for (const id of order) {
      if (filter !== 'all' && filter !== id) continue
      const preset = presets.get(id) || accounts[id]
      group(id,providerName(id),names(preset).map(model => ({id,model})))
    }
    const more = el('details')
    more.append(el('summary',t('modelMore')))
    for (const preset of PRESETS) {
      const {id} = preset
      if (filter !== 'all' || accounts[id]) continue
      const label = providerName(id)
      const models = query ? names(preset) : []
      if (models.length) group(id,label,models.map(model => ({id,model})),null,more)
      else if (matches(label) || matches(id)) {
        const button = el('button',label)
        button.dataset.configure = id
        button.onclick = () => { sheet.close(); openAPI(preset) }
        more.append(button)
      }
    }
    if (more.children.length > 1) {
      more.open = !!query
      result.append(more)
    }
    if (!result.childElementCount) {
      if (query && provider) {
        const id = accounts[filter] ? filter : provider.id
        result.append(section(id,providerName(id)))
      }
      result.append(el('p',t('modelEmpty')))
    }
    list.replaceChildren(result)
    if (sheet.open && !personal()) list.scrollTop = 0
  }
  function update() {
    limits.clear()
    for (const button of filters.children) pressed(button,button.dataset.filter === filter)
    renderList()
    if (sheet.open && personal()) list.scrollTop = 0
  }
  search.oninput = () => {
    manual.clear()
    update()
  }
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
  function resetList() {
    filter = 'all'
    manual.clear()
    search.value = ''
    filters.replaceChildren()
    const tabs = [['all',t('modelAll')],['starred',t('modelStars')],['recent',t('modelRecent')]]
    for (const id of order) tabs.push([id,providerName(id)])
    for (const [id,label] of tabs) {
      const button = el('button',label)
      if (id === 'starred') button.prepend(glyph('star'))
      button.dataset.filter = id
      filters.append(button)
    }
    update()
    reusable = true
  }
  function open() {
    // Keep only the pristine first page; edits, locale, catalog and account changes invalidate it.
    if (!reusable || manual.size) resetList()
    else list.querySelector('details[open]')?.removeAttribute('open')
    sheet.showModal()
    filters.scrollLeft = 0
    const current = list.querySelector('[data-current=true]')
    list.scrollTop = current ? current.offsetTop - list.offsetTop : 0
  }
  $('chooseAI').onclick = open
  $('connectPlatform').onclick = () => { sheet.close(); openAPI() }
  sheet.onclose = () => {
    if (!sheet.open && (!reusable || manual.size)) list.replaceChildren()
  }
  return {
    connected,
    renderOptions,
    badges,
    current:() => provider,
    select:id => id === provider.id ? open() : activate(accounts[id],!!saved[id]),
    get:id => accounts[id],
    remembered:id => !!saved[id],
    connect(config,remember = true,models) {
      if (models?.length) catalog.set(config.id,models)
      else catalog.delete(config.id)
      if (remember) rememberModelCapabilities(config)
      else forgetModelCapabilities(config.id)
      activate(config,remember)
    },
    forget(id) {
      delete saved[id]
      delete accounts[id]
      catalog.delete(id)
      forgetModelCapabilities(id)
      order = order.filter(item => item !== id)
      if (provider?.id === id) {
        provider = accounts[order[0]] || null
        if (provider) rememberChoice(provider)
      }
      persist()
    }
  }
}
