const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const src = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const sandbox = {
  module: {},
  Buffer,
  URL,
  process,
  setTimeout,
  require: (id) =>
    id === 'obsidian'
      ? {
          Plugin: class {},
          PluginSettingTab: class {},
          Modal: class {},
          SuggestModal: class {},
          Notice: class {
            hide() {}
          },
        }
      : require(id),
}
vm.runInNewContext(
  src +
    '\nmodule.exports={Desk:module.exports,Marks,paperID,getLocal,cleanTitle,PaperPicker}',
  sandbox,
)
const { Desk, Marks, paperID, getLocal, cleanTitle, PaperPicker } =
  sandbox.module.exports
const a = {
  id: 'local-1',
  page: 5,
  color: '#73bd9e',
  text: 'A sample passage',
  rects: [[10, 10, 50, 25]],
  comment: 'First line\nSecond line',
}
const pdf = { path: 'Example.pdf', basename: 'Example - 111111111111' }
function mock() {
  let text = '# Paper\n\n## Highlights\n\n## My work\n\nKeep this sentence.\n'
  let rows = []
  const m = Object.create(Marks.prototype)
  const note = { path: 'Example.md' }
  Object.assign(m, {
    keys: new Map(),
    cache: new Map(),
    app: {
      workspace: { getLeavesOfType: () => [] },
      vault: {
        read: async () => text,
        process: async (f, fn) => (text = fn(text)),
      },
    },
    note: () => note,
    store: async (_, r) => (rows = r),
    records: async () => rows,
    paint: async () => {},
  })
  return { m, read: () => text, change: (t) => (text = t) }
}
test('Orders by page, preserves other sections, handles repeated imports', async () => {
  const { m, read } = mock()
  assert.equal(await m.append(pdf, [a, { ...a, id: 'local-2', page: 2 }]), 2)
  assert.equal(await m.append(pdf, [a]), 0)
  assert.ok(read().indexOf('p. 2') < read().indexOf('p. 5'))
  assert.match(read(), /Keep this sentence\.\n$/)
  assert.ok(!read().includes('rects'))
})
test('Editing a highlight never overwrites a hand edit', async () => {
  const { m, read, change } = mock()
  await m.append(pdf, [a])
  await m.append(pdf, [{ ...a, comment: 'Replacement' }], true)
  change(read().replace('Replacement', 'My revision'))
  await assert.rejects(m.append(pdf, [a], true), /changed/)
  assert.ok(read().includes('My revision'))
})
test('A concurrent edit cancels the update and rolls back new coordinates', async () => {
  const { m } = mock()
  m.app.vault.process = async (f, fn) => fn('Changed')
  await assert.rejects(m.append(pdf, [a]), /changed/)
  assert.equal((await m.records(pdf)).length, 0)
})
test('Attachment IDs are portable and distinct', () => {
  assert.match(paperID('ABCDEFGH'), /^[0-9A-F]{12}$/)
  assert.notEqual(paperID('ABCDEFGH'), paperID('ABCDEFGJ'))
  assert.equal(cleanTitle('Study [A] #3.pdf'), 'Study  A   3')
})
test('Only local attachment and annotation read routes are accepted', async () => {
  for (const route of [
    '/local/authorize',
    '/../keys',
    '/ABCDEFGH?key=x',
    'https://example.org',
  ])
    await assert.rejects(getLocal(route), /Unsupported/)
})
test('Zotero reads use only the local API without proxy, credentials or writes', async () => {
  const requests = []
  const host = {
    ...sandbox,
    module: {},
    require(name) {
      if (name !== 'child_process') return sandbox.require(name)
      return {
        execFile(tool, args, options, done) {
          requests.push({ tool, args })
          done(null, '[]')
        },
      }
    },
  }
  vm.runInNewContext(src + '\nmodule.exports = getLocal', host)
  const routes = [
    '?itemType=attachment&limit=1&start=0',
    '?itemType=attachment&limit=100&start=100',
    '/ABCDEFGH/children?itemType=annotation&limit=100&start=0',
    '/ABCDEFGH/file/view/url',
  ]
  for (const route of routes) await host.module.exports(route)
  assert.equal(requests.length, routes.length)
  for (const [i, { tool, args }] of requests.entries()) {
    assert.match(tool, /curl(?:\.exe)?$/)
    assert.deepEqual(Array.from(args), [
      '-q',
      '--noproxy',
      '*',
      '-fsS',
      '--max-time',
      '8',
      'http://127.0.0.1:23119/api/users/0/items' + routes[i],
    ])
  }
})
test('Offline picker finds a saved file without starting Zotero', () => {
  const p = Object.create(Desk.prototype)
  p.app = {
    vault: {
      getFiles: () => [
        {
          parent: { path: '02 Literature/Zotero/PDF' },
          name: 'Example - 111111111111.pdf',
          basename: pdf.basename,
          stat: { mtime: 1 },
        },
      ],
    },
  }
  const picker = Object.create(PaperPicker.prototype)
  picker.files = p.saved()
  assert.equal(picker.getSuggestions('example')[0].saved, '111111111111')
})
test('PDFs and matching notes stay in the vault after re-opening', async () => {
  const p = Object.create(Desk.prototype),
    file = { key: 'ABCDEFGH', filename: 'Example.pdf' }
  let opened
  p.app = { vault: { getFiles: () => [] } }
  p.saved = () => [{ saved: paperID(file.key) }]
  p.marks = { keys: new Map(), resolvePDF: async () => '/test/Example.pdf' }
  p.show = (id) => {
    opened = id
  }
  await p.importPDF(file)
  assert.equal(opened, paperID(file.key))
})
if (process.env.READING_TEST_LOCAL === '1')
  test('Local Zotero round trip using GET only', async () => {
    const { m } = mock(),
      items = await m.library()
    assert.ok(items.length > 0)
    const first = items.find((x) => x.key === process.env.READING_TEST_KEY)
    assert.ok(first)
    assert.ok((await m.resolvePDF(first)).toLowerCase().endsWith('.pdf'))
    const id = paperID(first.key)
    m.keys.set(id, first.key)
    const rows = await m.fetch(id)
    assert.ok(rows.length)
    assert.equal(await m.append(pdf, rows), rows.length)
    assert.equal(await m.append(pdf, rows), 0)
  })

function jumpFixture({ closed = false, rects = [[5, 20, 40, 40]] } = {}) {
  const { m } = mock()
  const record = { ...a, rects }
  const scrolls = []
  const view = {
    viewport: { width: 100, height: 200, convertToViewportRectangle: (r) => r },
    div: {
      clientWidth: 200,
      clientHeight: 400,
      clientTop: 0,
      clientLeft: 0,
      hasAttribute: () => true,
      getBoundingClientRect: () => ({ top: 100, left: 0 }),
      querySelectorAll: () => [],
    },
  }
  const container = {
    clientHeight: 200,
    clientWidth: 200,
    scrollTop: 0,
    scrollLeft: 0,
    getBoundingClientRect: () => ({ top: 100, left: 0, right: 200 }),
  }
  const viewer = {
    pagesCount: 7,
    container,
    getPageView: () => view,
    scrollPageIntoView: ({ pageNumber }) => scrolls.push(pageNumber),
  }
  const origin = {
    parent: {},
    view: { containerEl: { ownerDocument: { defaultView: {} } } },
  }
  const leaf = {
    parent: {},
    view: {
      file: pdf,
      containerEl: {
        offsetWidth: 500,
        ownerDocument: { defaultView: { focus() {} } },
      },
    },
    async setViewState(s) {
      assert.equal(s.state.file, pdf.path)
    },
  }
  const unrelated = { view: { file: { path: 'another.pdf' } } }
  let splits = 0
  m.app.workspace = {
    getLeavesOfType: () => (closed ? [unrelated] : [unrelated, leaf]),
    createLeafBySplit: (source) => {
      assert.equal(source, origin)
      splits++
      return leaf
    },
    revealLeaf: async (target) => assert.equal(target, leaf),
  }
  m.viewer = (l) => (l === leaf ? viewer : null)
  m.records = async () => [record]
  m.navigation = {}
  const go = (page = 5, token = m.token(record)) =>
    m.jump(pdf, page, token, origin, m.navigation)
  return { go, scrolls, container, splits: () => splits }
}
test('Jump uses the matching window and scales the highlight even on the same page', async () => {
  const { go, scrolls, container, splits } = jumpFixture()
  await go()
  assert.equal(splits(), 0)
  assert.equal(scrolls[0], 5)
  assert.equal(container.scrollTop, -20)
})
test('Open a missing PDF alongside the note and fall back to the page if the mark is gone', async () => {
  const { go, scrolls, splits, container } = jumpFixture({ closed: true })
  await go(3, '000000000000')
  assert.equal(splits(), 1)
  assert.equal(scrolls.at(-1), 3)
  assert.equal(container.scrollTop, 0)
})
test('Ignore unrelated card clicks, modifier keys, text selections and other links', () => {
  const { m } = mock(),
    handlers = {}
  m.p = { registerDomEvent: (_, event, fn) => (handlers[event] = fn) }
  m.bindNavigation({ getSelection: () => ({ isCollapsed: false }) })
  const card = {
    dataset: { calloutMetadata: 'a123456789ab' },
    querySelector: () => ({ getAttribute: () => 'Sample.pdf#page=5' }),
  }
  const origin = {
    view: { containerEl: { contains: () => true }, file: { path: 'test.md' } },
  }
  m.app.workspace.getLeavesOfType = () => [origin]
  m.app.metadataCache = {
    getFirstLinkpathDest: () => ({
      ...pdf,
      parent: { path: '02 Literature/Zotero/PDF' },
    }),
  }
  m.navigate = () => assert.fail('Unexpected PDF navigation')
  const e = {
    button: 0,
    target: { closest: (q) => (q.startsWith('.callout[') ? card : null) },
  }
  handlers.click(e)
  handlers.click({ ...e, ctrlKey: true })
  handlers.click({ ...e, target: { closest: () => null } })
  handlers.click({
    ...e,
    target: {
      closest: (q) =>
        q.startsWith('.callout[') ? card : q === 'a.internal-link' ? {} : null,
    },
  })
})
test('Out of range page numbers produce an error without scrolling', async () => {
  const { go, scrolls } = jumpFixture()
  await assert.rejects(go(8), /Page not found/)
  assert.equal(scrolls.length, 0)
})

test('Remove, persist, and restore leave the Markdown byte-for-byte intact', async () => {
  const { m, read, change } = mock()
  await m.append(pdf, [a])
  change(read().replace('First line', 'My own edited lines'))
  const before = read()
  await m.visibleChange(pdf, a.id, true)
  assert.equal(read(), before)
  assert.equal((await m.records(pdf))[0].hidden, true)
  const reboot = mock().m
  reboot.records = m.records
  reboot.store = m.store
  assert.equal(await reboot.visibleChange(pdf, a.id, false), true)
  assert.equal((await m.records(pdf))[0].hidden, false)
  assert.equal(read(), before)
})
test('Hidden Zotero annotations stay hidden after importing a revision', async () => {
  const { m, read } = mock(),
    remote = { ...a, id: 'ABCDEFGH-AAAA' }
  await m.append(pdf, [remote])
  await m.visibleChange(pdf, remote.id, true)
  await m.append(pdf, [{ ...remote, id: 'ABCDEFGH-BBBB', comment: 'Revised' }])
  assert.ok((await m.records(pdf)).every((row) => row.hidden))
  await assert.rejects(m.removeExcerpt(pdf, remote), /Zotero/)
  await m.visibleChange(pdf, 'ABCDEFGH-BBBB', false)
  assert.ok((await m.records(pdf)).every((row) => !row.hidden))
  assert.ok(read().includes('Revised'))
})
test('Delete one generated excerpt and undo while preserving unrelated writing', async () => {
  const { m, read } = mock()
  m.feedback = (label, undo) => (m.undoAction = undo)
  const other = { ...a, id: 'local-2', page: 2, text: 'Another passage' }
  await m.append(pdf, [a, other])
  const saved = read()
  await m.removeExcerpt(pdf, a)
  assert.ok(!read().includes(a.text))
  assert.ok(read().includes(other.text))
  assert.ok(read().includes('Keep this sentence.'))
  assert.equal((await m.records(pdf)).length, 1)
  await m.undoAction()
  assert.equal(read(), saved)
  assert.equal((await m.records(pdf)).length, 2)
})
test('A hand edit, duplicated token, or stale dialog prevents deletion', async () => {
  const { m, read, change } = mock()
  await m.append(pdf, [a])
  const orig = read()
  for (const s of [
    orig.replace('First line', 'Do not delete'),
    orig + '\n' + m.format(pdf, a),
  ]) {
    change(s)
    await assert.rejects(m.removeExcerpt(pdf, a), /changed/)
    assert.equal(read(), s)
  }
  change(orig)
  await m.append(pdf, [{ ...a, comment: 'Changed' }], true)
  await assert.rejects(m.removeExcerpt(pdf, a), /changed/)
  assert.ok(read().includes('Changed'))
})
test('Switching the editor while saving cannot write an excerpt to another paper', async () => {
  const { m } = mock()
  let writes = 0,
    open = true
  const editor = { getValue: () => '# Note', replaceRange: () => writes++ }
  m.editor = () => (open ? editor : null)
  const save = m.store
  m.store = async (...args) => {
    open = false
    await save(...args)
  }
  await assert.rejects(m.append(pdf, [a]), /changed/)
  assert.equal(writes, 0)
  assert.equal((await m.records(pdf)).length, 0)
})
test('Resolve active PDF or its matching note; never guess between two windows', () => {
  const { m } = mock()
  const leaves = ['A', 'B'].map((name) => ({
    view: {
      file: { name },
      containerEl: { ownerDocument: { hasFocus: () => false } },
    },
  }))
  const note = { name: 'note' }
  m.leaves = () => leaves
  m.note = (p) => (p.name === 'B' ? note : undefined)
  const w = m.app.workspace
  w.activeLeaf = leaves[1]
  assert.equal(m.contextLeaf(), leaves[1])
  w.activeLeaf = { view: { file: note } }
  assert.equal(m.contextLeaf(), leaves[1])
  w.activeLeaf = null
  assert.equal(m.contextLeaf(), null)
})
test('Slight zoom changes do not duplicate the same passage', async () => {
  const { m } = mock()
  await m.append(pdf, [a])
  await assert.rejects(
    m.append(pdf, [{ ...a, id: 'local-zoom', rects: [[10.3, 10.2, 51, 25]] }]),
    /Already highlighted/,
  )
  assert.equal((await m.records(pdf)).length, 1)
})

test('A missing Zotero coordinate record can be restored without changing user edits', async () => {
  const { m, read, change } = mock()
  const imported = { ...a, id: 'ABCDEFGH-ABC123' }
  await m.append(pdf, [imported])
  change(read().replace('First line', 'Revised by hand'))
  const original = read()
  await m.store(pdf, [])
  assert.equal(await m.append(pdf, [imported]), 0)
  assert.equal(read(), original)
  assert.equal((await m.records(pdf))[0].id, imported.id)
})
test('Picker clears its loading state and distinguishes an offline library from an empty one', async () => {
  const p = Object.create(Desk.prototype)
  const phases = []
  p.guide = (reason) => phases.push(reason)
  p.marks = { library: async () => [] }
  await p.pick()
  assert.equal(p.choosing, false)
  p.marks.library = async () => {
    throw Error('offline')
  }
  await p.pick()
  assert.deepEqual(phases, ['empty', 'offline'])
  assert.equal(p.choosing, false)
})
test('Missing local attachment prompts a download without disclosing the file location', async () => {
  const p = Object.create(Desk.prototype)
  p.marks = {
    resolvePDF: async () => '/unavailable/fictional-file-not-present.pdf',
  }
  p.saved = () => []
  p.app = { vault: { getAbstractFileByPath: () => null } }
  await assert.rejects(
    p.importPDF({ key: 'ABCDEFGH', filename: 'example.pdf' }),
    (err) =>
      err.message.includes('Download it in Zotero') &&
      !err.message.includes('fictional-file'),
  )
})
