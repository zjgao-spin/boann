const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const defaults = {
  focus: 'note',
  category: 'key',
  opacity: 22,
  referencePreview: true,
  autoImport: true,
}
const leaf = { view: { file: { basename: 'Example - 123456ABCDEF' } } }

// Load the real plugin against an in-memory host. No timers or Zotero calls.
async function load(data = null, local = null) {
  const commands = {},
    ribbons = [],
    tabs = [],
    items = {},
    calls = []
  const shown = []
  const notices = []
  let writes = 0
  class Menu {
    addItem(build) {
      const item = {
        setTitle(title) {
          this.title = title
          return this
        },
        setIcon() {
          return this
        },
        setDisabled(value) {
          this.disabled = value
          return this
        },
        onClick(callback) {
          this.click = callback
          return this
        },
      }
      build(item)
      items[item.title] = item.disabled ? null : item.click
      return this
    }
    addSeparator() {
      return this
    }
    showAtMouseEvent(event) {
      shown.push(event)
    }
    showAtPosition(pos) {
      shown.push({ ...pos })
    }
  }
  const api = {
    Menu,
    Plugin: class {},
    PluginSettingTab: class {
      constructor(app, plugin) {
        Object.assign(this, { app, plugin })
      }
    },
    Notice: class {
      constructor(text) {
        notices.push(text)
      }
    },
    SuggestModal: class {},
    Modal: class {},
  }
  const sandbox = {
    module: {},
    window: { setInterval() {} },
    document: {},
    require(id) {
      if (id === 'crypto') return require('node:crypto')
      assert.equal(id, 'obsidian')
      return api
    },
  }
  vm.runInNewContext(source, sandbox)
  const plugin = new sandbox.module.exports()
  Object.assign(plugin, {
    manifest: require('../manifest.json'),
    app: {
      loadLocalStorage(key) {
        assert.equal(key, 'foliolark-papers:reading-progress')
        return structuredClone(local || null)
      },
      saveLocalStorage(key, value) {
        assert.equal(key, 'foliolark-papers:reading-progress')
        writes++
        local = structuredClone(value)
      },
      workspace: {
        on() {},
        onLayoutReady: (f) => f(),
        getLeavesOfType: () => [],
      },
      vault: { on() {} },
      setting: {
        open: () => calls.push('open'),
        openTabById: (id) => calls.push(id),
      },
    },
    loadData: async () => structuredClone(data),
    saveData: async (value) => {
      data = structuredClone(value)
    },
    addSettingTab: (tab) => tabs.push(tab),
    addCommand: ({ id, callback }) => {
      commands[id] = callback
    },
    addRibbonIcon(icon, title, click) {
      const ribbon = { icon, title, click }
      ribbons.push(ribbon)
      return ribbon
    },
    register() {},
    registerEvent() {},
    registerDomEvent() {},
    registerInterval() {},
    registerObsidianProtocolHandler(id) {
      this.protocol = id
    },
  })
  await plugin.onload()
  return {
    plugin,
    tabs,
    commands,
    ribbons,
    items,
    calls,
    shown,
    saved: () => data,
    local: () => local,
    writes: () => writes,
    notices,
  }
}

test('Progress keeps 50 recent IDs, never paths, titles or repeated page writes', async () => {
  const { plugin, local, writes, saved } = await load()
  const key = (n) => n.toString(16).padStart(12, '0').toUpperCase()
  const history = plugin.progress
  for (let n = 1; n <= 52; n++) history.remember(key(n), 5, 20)
  history.remember(key(52), 5, 20)
  assert.equal(writes(), 52)
  assert.equal(local().length, 50)
  assert.deepEqual(local()[0], { id: key(52), page: 5, count: 20 })
  assert.equal(local().at(-1).id, key(3))
  history.remember(key(4), 1, 20)
  assert.equal(local().length, 50)
  assert.equal(local()[0].id, key(4))
  assert.equal(saved(), null)
  const reopened = await load(null, local())
  assert.equal(reopened.plugin.progress.get(key(4)).page, 1)
  assert.equal(reopened.plugin.progress.get(key(2)), undefined)
})

test('Invalid or duplicate local history can never become a page target', async () => {
  const id = 'ABCD00112233'
  const good = { id, page: 6, count: 10 }
  const { plugin, local } = await load(null, [
    null,
    'Example',
    { ...good, page: 0 },
    { ...good, page: 11 },
    { ...good, id: 'path.pdf' },
    { ...good, page: 1.5 },
    { ...good, page: '1#page=2' },
    { ...good, count: Infinity },
    { ...good, path: 'Example.pdf' },
    { ...good, page: 8 },
  ])
  plugin.progress.remember('AABBCCDDEEFF', 2, 2)
  assert.deepEqual(local(), [{ id: 'AABBCCDDEEFF', page: 2, count: 2 }, good])
  assert.equal((await load(null, { id })).plugin.progress.rows.length, 0)
})

test('Turning progress off locally clears positions immediately, even after reload', async () => {
  const { plugin, tabs, saved, local } = await load()
  const id = 'AABBCCDDEEFF'
  plugin.progress.remember(id, 7, 10)
  const setting = tabs[0]
    .getSettingDefinitions()[0]
    .items.find((s) => s.name === 'Remember reading progress')
  const toggle = {
    setValue(value) {
      this.value = value
      return this
    },
    onChange(handler) {
      this.change = handler
      return this
    },
  }
  setting.render({ addToggle: (fn) => fn(toggle) })
  assert.equal(toggle.value, true)
  toggle.change(false)
  assert.equal(plugin.progress.get(id), undefined)
  plugin.progress.remember(id, 8, 10)
  assert.deepEqual(local(), { enabled: false })
  assert.equal(saved(), null)
  assert.equal((await load(null, local())).plugin.progress.enabled, false)
  toggle.change(true)
  assert.deepEqual(local(), [])
})

test('Local storage failure does not block reading or report a false deletion', async () => {
  const { plugin, notices } = await load()
  plugin.app.saveLocalStorage = () => {
    throw Error('Unavailable')
  }
  const id = 'AABBCCDDEEFF'
  plugin.progress.remember(id, 4, 7)
  plugin.progress.remember(id, 5, 7)
  assert.equal(notices.length, 1)
  assert.match(notices[0], /session/)
  plugin.progress.setEnabled(false)
  assert.equal(plugin.progress.enabled, true)
  assert.equal(plugin.progress.get(id).page, 5)
  assert.match(notices[1], /local storage/)
})

test('one menu and existing commands route to the same actions', async () => {
  const { plugin, commands, ribbons, items, calls, shown } = await load()
  assert.equal(ribbons.length, 1)
  assert.equal(ribbons[0].title, 'Boann')
  assert.equal(plugin.manifest.id, 'foliolark-papers')
  assert.equal(plugin.protocol, plugin.manifest.id)
  assert.equal(ribbons[0].icon, 'book-open-text')
  const event = { clientX: 5, clientY: 10 }
  plugin.marks.contextPDF = () => null
  ribbons[0].click(event)
  assert.equal(shown[0], event)
  assert.equal(items['Browse highlights'], null)
  assert.equal(items['Sync annotations'], null)
  assert.equal(typeof items['Search all highlights'], 'function')
  plugin.pick = () => calls.push('open-paper')
  plugin.resume = () => calls.push('resume')
  plugin.guide = () => calls.push('quick-start')
  plugin.marks.browse = (all) =>
    calls.push(all ? 'search-highlights' : 'browse')
  plugin.marks.contextPDF = () => leaf.view.file
  plugin.marks.pull = (target, manual) => {
    assert.equal(target.view.file, leaf.view.file)
    assert.equal(manual, true)
    calls.push('sync')
  }
  ribbons[0].getBoundingClientRect = () => ({ width: 20, right: 24, top: 70 })
  ribbons[0].click(event)
  assert.ok(shown[1].x >= 24 && shown[1].y === 70)
  const actions = {
    'Open paper from Zotero': 'open-paper',
    'Continue reading': 'resume',
    'Search all highlights': 'search-highlights',
    'Browse highlights': 'browse',
    'Sync annotations': 'sync',
    'Quick start': 'quick-start',
  }
  for (const [title, id] of Object.entries(actions)) {
    await items[title]()
    await commands[id]()
    assert.deepEqual(calls.splice(0), [id, id])
  }
  await items.Settings()
  assert.deepEqual(calls, ['open', plugin.manifest.id])
})

test('preferences use safe defaults, persist, and reload', async () => {
  const { plugin, tabs, saved } = await load()
  assert.deepEqual({ ...plugin.settings }, defaults)
  const invalid = await load({
    focus: 'x',
    category: 'other',
    opacity: '24',
    referencePreview: 'false',
    autoImport: 'false',
  })
  assert.deepEqual({ ...invalid.plugin.settings }, defaults)
  assert.equal(tabs.length, 1)
  const tab = tabs[0]
  const controls = tab
    .getSettingDefinitions()
    .flatMap((group) => group.items)
    .map((item) => item.control)
    .filter(Boolean)
  assert.deepEqual(
    Object.fromEntries(controls.map((c) => [c.key, c.defaultValue])),
    defaults,
  )
  const slider = controls.find((c) => c.key === 'opacity')
  assert.equal(slider.type, 'slider')
  assert.deepEqual([slider.min, slider.max, slider.step], [10, 60, 2])
  assert.equal(slider.displayFormat(22), '22%')
  assert.equal(
    controls.find((c) => c.key === 'referencePreview').type,
    'toggle',
  )
  const choices = {
    focus: 'pdf',
    category: 'method',
    opacity: 36,
    referencePreview: false,
    autoImport: false,
  }
  for (const { key, type, options } of controls) {
    const value = choices[key]
    if (type === 'dropdown') assert.ok(options[value])
    else if (type === 'slider') assert.equal(key, 'opacity')
    else assert.equal(type, 'toggle')
    await tab.setControlValue(key, value)
    assert.equal(tab.getControlValue(key), value)
    assert.equal(saved()[key], value)
  }
  assert.deepEqual({ ...plugin.settings }, choices)
  assert.deepEqual({ ...(await load(saved())).plugin.settings }, choices)
})

test('existing reading preferences survive the new reader defaults', async () => {
  const old = { focus: 'pdf', category: 'result', autoImport: false }
  const { plugin, saved } = await load(old)
  assert.deepEqual({ ...plugin.settings }, { ...defaults, ...old })
  await plugin.setPreference('referencePreview', false)
  assert.deepEqual(saved(), { ...old, opacity: 22, referencePreview: false })
})

test('opacity accepts both limits and rejects out-of-range and non-integer values', async () => {
  const { plugin, saved } = await load()
  for (const opacity of [10, 60]) {
    await plugin.setPreference('opacity', opacity)
    assert.equal(saved().opacity, opacity)
    assert.equal((await load(saved())).plugin.settings.opacity, opacity)
  }
  for (const opacity of [8, 62, 22.5, '24', null, NaN, Infinity]) {
    const invalid = await load({ opacity, referencePreview: false })
    assert.equal(invalid.plugin.settings.opacity, defaults.opacity)
    assert.equal(invalid.plugin.settings.referencePreview, false)
    await plugin.setPreference('opacity', opacity)
    assert.equal(plugin.settings.opacity, 60)
    assert.equal(saved().opacity, 60)
  }
})

test('invalid choices and failed saves preserve the last saved preferences', async () => {
  const { plugin, saved } = await load()
  await plugin.setPreference('category', 'limit')
  await plugin.setPreference('category', 'invalid')
  assert.equal(saved().category, 'limit')
  plugin.saveData = async () => {
    throw Error('Read-only vault')
  }
  await plugin.setPreference('category', 'method')
  await plugin.setPreference('opacity', 18)
  await plugin.setPreference('referencePreview', false)
  assert.deepEqual({ ...plugin.settings }, saved())
})

test('disabling automatic import blocks pending and future imports but permits manual sync', async () => {
  const { plugin } = await load()
  const marks = plugin.marks
  let reads = 0,
    writes = 0
  marks.fetch = async () => {
    reads++
    if (reads === 1) await plugin.setPreference('autoImport', false)
    return [{ id: 'sample' }]
  }
  marks.append = async () => ++writes
  await marks.pull(leaf)
  assert.deepEqual([reads, writes], [1, 0])
  await marks.pull(leaf)
  assert.deepEqual([reads, writes], [1, 0])
  await marks.pull(leaf, true)
  assert.deepEqual([reads, writes], [2, 1])
})

test('pending background writes respect the latest import preference', async () => {
  const { plugin } = await load()
  const marks = plugin.marks
  let release
  marks.writes = new Promise((resolve) => {
    release = resolve
  })
  marks.fetch = async () => [{ id: 'sample' }]
  let writes = 0
  marks.commit = async () => ++writes
  const pending = marks.pull(leaf)
  await Promise.resolve()
  await plugin.setPreference('autoImport', false)
  release()
  await pending
  assert.equal(writes, 0)
})

test('a default category colors only new notes and respects an explicit choice', async () => {
  const { plugin } = await load()
  const marks = plugin.marks
  const page = {
    dataset: { pageNumber: '1' },
    contains: () => true,
    querySelector: () => ({
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 100,
        height: 100,
      }),
    }),
  }
  const doc = {
    getSelection: () => ({
      rangeCount: 1,
      toString: () => 'An example',
      getRangeAt: () => ({
        startContainer: { parentElement: { closest: () => page } },
        getClientRects: () => [
          { left: 1, top: 1, right: 6, bottom: 4, width: 5, height: 3 },
        ],
      }),
    }),
  }
  marks.leaves = () => [
    { view: { file: leaf.view.file, containerEl: { contains: () => true } } },
  ]
  marks.viewer = () => ({
    getPageView: () => ({
      viewport: {
        width: 100,
        height: 100,
        convertToPdfPoint: (x, y) => [x, y],
      },
    }),
  })
  const first = marks.selection(doc)
  await plugin.setPreference('category', 'method')
  const second = marks.selection(doc)
  assert.equal(first.color, '#edc451')
  assert.equal(second.color, '#73bd9e')
  assert.match(
    marks.format({ path: 'sample.pdf' }, { ...second, color: '#7ba9e5' }),
    /Result/,
  )
})
