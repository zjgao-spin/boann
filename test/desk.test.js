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
          Modal: class {},
          SuggestModal: class {},
          Notice: class {},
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
