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
