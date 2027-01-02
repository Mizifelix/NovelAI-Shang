import { registerVaultLibrary, libraryWriteBarrier, libraryChanged } from './gallery-store.js'
import { t } from './i18n.js'
import { $, icon, syncCards } from './icons.js'
import { haptic } from './gestures.js'

function openLibrary() {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('NovelAI-Shang-Prompts',1)
    request.onupgradeneeded = () => request.result.createObjectStore('prompts',{keyPath:'id',autoIncrement:true})
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function transact(db,mode,action) {
  if (mode === 'readwrite') await libraryWriteBarrier()
  return new Promise((resolve,reject) => {
    const tx = db.transaction('prompts',mode)
    const request = action(tx.objectStore('prompts'))
    tx.oncomplete = () => {
      if (mode === 'readwrite') libraryChanged('prompts',db)
      resolve(request.result)
    }
    tx.onabort = () => reject(tx.error)
  })
}

function hasText({prompt,negative,characters}) {
  return prompt.trim() || negative.trim() || characters.some(c => c.prompt.trim() || c.negative.trim())
}

// Rebuild only the editable fields. Imported IDs must never replace local records.
function parseLibrary(text) {
  const rows = JSON.parse(text)
  if (!Array.isArray(rows) || !rows.length) throw new Error()
  return rows.map(({title,prompt,negative = '',characters = [],favorite = false}) => {
    if (typeof title !== 'string' || !title.trim() || typeof prompt !== 'string' || typeof negative !== 'string' ||
        typeof favorite !== 'boolean' || !Array.isArray(characters) || characters.length > 22) throw new Error()
    const cast = characters.map(({name,prompt,negative = '',x,y}) => {
      if (typeof prompt !== 'string' || typeof negative !== 'string' || (name !== undefined && typeof name !== 'string')) throw new Error()
      const role = {prompt,negative}
      if (name) role.name = name
      if (x !== undefined || y !== undefined) {
        if (![x,y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) throw new Error()
        Object.assign(role,{x,y})
      }
      return role
    })
    const draft = {title,prompt,negative,characters:cast,favorite}
    if (!hasText(draft)) throw new Error()
    return draft
  })
}

function createPanel() {
  $('prompts').innerHTML = `
    <div class="row spread">
      <h2><span data-i="myPrompts"></span><small id="promptTotal"></small></h2>
      <button id="promptNew" class="primary"><i data-icon="plus"></i><span data-i="libraryCreate"></span></button>
    </div>
    <div class="row" id="promptTools">
      <input id="promptSearch" type="search" data-p="search" data-tip="search">
      <button id="promptFavorites" class="icon" data-tip="favorites" aria-pressed="false"><i data-icon="star"></i></button>
    </div>
    <article id="promptWelcome">
      <i data-icon="library"></i>
      <strong data-i="libraryEmpty"></strong>
      <p data-i="libraryHint"></p>
    </article>
    <p id="promptNoMatch" data-i="libraryNoMatch" hidden></p>
    <div class="cols">
      <button id="promptImport"><i data-icon="folder"></i><span data-i="libraryJSON"></span></button>
      <input id="promptFile" type="file" accept=".json,application/json" hidden>
      <button id="promptExport"><i data-icon="download"></i><span data-i="promptExport"></span></button>
    </div>
    <div id="promptGrid"></div>`
  const editor = document.createElement('dialog')
  editor.id = 'promptEditor'
  editor.setAttribute('aria-labelledby','promptHeading')
  editor.innerHTML = `
    <div class="row spread">
      <h2 id="promptHeading"></h2>
      <button class="icon" data-tip="close" data-close><i data-icon="close"></i></button>
    </div>
    <form class="stack">
      <label><span data-i="title"></span><input id="promptTitle" required pattern=".*\\S.*"></label>
      <div id="promptFields" class="stack">
        <label><span data-i="scenePositive"></span><textarea id="promptPositive" rows="3"></textarea></label>
        <label><span data-i="sceneNegative"></span><textarea id="promptNegative" rows="2"></textarea></label>
        <div class="row spread">
          <strong data-i="characters"></strong>
          <button id="promptRoleAdd" type="button"><i data-icon="plus"></i><span data-i="add"></span></button>
        </div>
        <div id="promptRoles"></div>
      </div>
      <label class="row spread"><span data-i="favorite"></span><input id="promptStar" type="checkbox"></label>
      <div class="row">
        <button id="promptSave" class="primary"></button>
        <button id="promptSaveAs" data-i="librarySaveAs"></button>
      </div>
    </form>`
  document.body.append(editor)
  editor.querySelector('[data-close]').onclick = () => editor.close()
  for (const root of [$('prompts'),editor]) {
    for (const el of root.querySelectorAll('[data-icon]')) icon(el,el.dataset.icon)
  }
  return editor
}

export function initPrompts({readDraft,loadDraft,fillAI,notify,exportJSON}) {
  const editor = createPanel()
  const search = $('promptSearch'), favorites = $('promptFavorites'), grid = $('promptGrid')
  const roles = $('promptRoles'), addRole = $('promptRoleAdd')
  let db, items = [], loadedId
  const ready = openLibrary().then(async database => {
    db = database
    registerVaultLibrary('prompts',db,restored => {
      items = restored
      loadedId = undefined
      resetSearch()
      render()
    })
    items = await transact(db,'readonly',store => store.getAll())
    items.reverse()
    render()
  })

  const keywords = new WeakMap()
  function searchText(row) {
    if (!keywords.has(row)) keywords.set(row,[row.title,row.prompt,row.negative,
      ...row.characters.flatMap(c => [c.name,c.prompt,c.negative])].join(' ').toLowerCase())
    return keywords.get(row)
  }
  function render() {
    const q = search.value.trim().toLowerCase()
    const starred = favorites.ariaPressed === 'true'
    const matches = items.filter(row => (!starred || row.favorite) && (!q || searchText(row).includes(q)))
    $('promptTotal').textContent = items.length
    $('promptWelcome').hidden = !!items.length
    $('promptExport').disabled = !items.length
    $('promptNoMatch').hidden = !items.length || !!matches.length
    syncCards(grid,matches,card)
  }

  function card(item) {
    const node = document.createElement('article')
    node.className = 'prompt-card'
    node.dataset.id = item.id
    const action = (key,label,glyph,click) => {
      const button = document.createElement('button')
      button.dataset.promptAction = key
      button.title = t(label)
      button.setAttribute('aria-label',button.title)
      if (glyph) icon(button,glyph)
      else button.textContent = button.title
      button.onclick = click
      return button
    }
    const load = action('load','libraryLoad',null,() => {
      const {prompt,negative,characters} = item
      loadDraft({prompt,negative,characters:structuredClone(characters)})
      loadedId = item.id
    })
    load.setAttribute('aria-label',t('libraryLoad') + ' · ' + item.title)
    const title = document.createElement('strong'), preview = document.createElement('small')
    title.textContent = item.title
    preview.textContent = item.prompt || item.negative || item.characters.map(c => c.prompt || c.negative).join(', ')
    load.replaceChildren(title,preview)
    const star = action('favorite','favorite','star',() => save({...item,favorite:!item.favorite}))
    star.ariaPressed = String(item.favorite)
    const tools = document.createElement('div')
    tools.append(
      action('ai','libraryAI',null,() => fillAI({name:item.title,text:item.prompt,prompt:item.prompt,
        negative:item.negative,characters:structuredClone(item.characters)})),
      action('edit','libraryEdit','pen',() => edit(item)),
      action('copy','libraryCopy',null,() => {
        const {id,...copy} = item
        return save({...copy,title:item.title + ' · ' + t('libraryCopyName')})
      }),
      action('delete','remove','trash',async () => {
        if (!confirm(t('libraryConfirm').replace('{title}',item.title))) return
        await transact(db,'readwrite',store => store.delete(item.id))
        items = items.filter(row => row.id !== item.id)
        if (loadedId === item.id) loadedId = undefined
        render()
      })
    )
    node.append(load,star,tools)
    return node
  }

  function resetSearch() {
    search.value = ''
    favorites.ariaPressed = 'false'
  }
  favorites.onclick = () => {
    favorites.ariaPressed = String(favorites.ariaPressed !== 'true')
    render()
  }
  search.oninput = render

  async function save(item) {
    const id = await transact(db,'readwrite',store => store.put(item))
    if (!item.id) resetSearch()
    items = [{...item,id}, ...items.filter(row => row.id !== id)]
    render()
    haptic('success')
    return id
  }

  function roleFields({name = '',prompt,negative,x,y}) {
    const row = document.createElement('div')
    row.className = 'stack'
    row.innerHTML = `
      <div class="row">
        <input data-role-field="name" placeholder="${t('libraryRole')}" aria-label="${t('libraryRole')}">
        <button type="button" class="icon danger" aria-label="${t('remove')}"></button>
      </div>
      <textarea rows="1" data-role-field="prompt" placeholder="${t('charPrompt')}" aria-label="${t('charPrompt')}"></textarea>
      <textarea rows="1" data-role-field="negative" placeholder="${t('charNegative')}" aria-label="${t('charNegative')}"></textarea>
      <div class="cols">
        <label class="row">X<input type="number" min="0" max="1" step="any" inputmode="decimal" data-role-field="x"></label>
        <label class="row">Y<input type="number" min="0" max="1" step="any" inputmode="decimal" data-role-field="y"></label>
      </div>`
    const remove = row.querySelector('button')
    icon(remove,'close')
    remove.onclick = () => { row.remove(); addRole.disabled = false }
    const fields = Object.fromEntries([...row.querySelectorAll('[data-role-field]')].map(el => [el.dataset.roleField,el]))
    fields.name.value = name
    fields.prompt.value = prompt
    fields.negative.value = negative
    if (x !== undefined) {
      fields.x.value = x
      fields.y.value = y
    }
    fields.x.oninput = fields.y.oninput = () => {
      fields.x.required = fields.y.required = !!(fields.x.value || fields.y.value)
    }
    fields.x.oninput()
    row.read = () => {
      const role = {prompt:fields.prompt.value,negative:fields.negative.value}
      if (fields.name.value) role.name = fields.name.value
      if (fields.x.value) Object.assign(role,{x:fields.x.valueAsNumber,y:fields.y.valueAsNumber})
      return role
    }
    roles.append(row)
    addRole.disabled = roles.childElementCount >= 22
  }

  function edit(item,fromDraft = false) {
    $('promptHeading').textContent = t(fromDraft ? 'librarySave' : item.id ? 'libraryEdit' : 'libraryCreate')
    $('promptTitle').value = item.title
    $('promptStar').checked = item.favorite
    $('promptFields').hidden = fromDraft
    $('promptPositive').value = item.prompt
    $('promptNegative').value = item.negative
    roles.replaceChildren()
    addRole.disabled = false
    if (!fromDraft) item.characters.forEach(roleFields)
    const asNew = $('promptSaveAs'), submit = $('promptSave')
    asNew.hidden = !item.id
    submit.textContent = t(item.id ? 'libraryUpdate' : 'done')
    editor.querySelector('form').onsubmit = async event => {
      event.preventDefault()
      const row = {
        title:$('promptTitle').value.trim(), favorite:$('promptStar').checked,
        prompt:fromDraft ? item.prompt : $('promptPositive').value,
        negative:fromDraft ? item.negative : $('promptNegative').value,
        characters:fromDraft ? item.characters : [...roles.children].map(el => el.read())
      }
      if (!hasText(row)) return notify(t('libraryMissing'))
      if (item.id && event.submitter !== asNew) row.id = item.id
      submit.disabled = asNew.disabled = true
      const id = await save(row)
      if (fromDraft) loadedId = id
      submit.disabled = asNew.disabled = false
      editor.close()
      notify(t('saved'))
    }
    editor.showModal()
    editor.scrollTop = 0
  }
  addRole.onclick = () => {
    roleFields({prompt:'',negative:''})
    roles.lastChild.scrollIntoView({block:'nearest'})
  }
  $('promptNew').onclick = () => edit({title:'',prompt:'',negative:'',characters:[],favorite:false})
  $('savePrompt').onclick = $('saveStudioPrompt').onclick = () => {
    const draft = readDraft()
    if (!hasText(draft)) return notify(t('libraryMissing'))
    const loaded = items.find(row => row.id === loadedId)
    edit({id:loadedId,title:loaded?.title || '',favorite:!!loaded?.favorite,...draft},true)
  }

  $('promptImport').onclick = () => $('promptFile').click()
  $('promptFile').onchange = async event => {
    const [file] = event.target.files
    event.target.value = ''
    if (!file) return
    let rows
    try {
      rows = parseLibrary(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
    } catch {
      return notify(t('libraryInvalid'))
    }
    items = await transact(db,'readwrite',store => {
      for (const row of rows.reverse()) store.add(row)
      return store.getAll()
    })
    items.reverse()
    resetSearch()
    render()
    notify(t('imported') + ' · ' + rows.length)
  }
  $('promptExport').onclick = () => exportJSON(JSON.stringify(items.map(({id,...row}) => row),null,2),'SHANG-prompts.json')
  return {ready,translate() { grid.replaceChildren(); render() },detach() {
    const previous = loadedId
    loadedId = undefined
    return () => { loadedId = previous }
  }}
}
