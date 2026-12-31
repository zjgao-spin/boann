const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const root = '02 Literature/Zotero'
const id = '112233AABBCC'
const basename = 'Survey - ' + id
const pdf = {
  name: basename + '.pdf',
  path: root + '/PDF/' + basename + '.pdf',
  basename,
  parent: { path: root + '/PDF' },
}
const row = { id: 'local-1', page: 2, text: 'Sample', rects: [] }
const guidance = /Multiple notes match.*02 Literature\/Zotero/

function fixture() {
  const notices = []
  const sandbox = {
    module: {},
    require: (id) =>
      id === 'obsidian'
        ? {
            Plugin: class {},
            PluginSettingTab: class {},
            Modal: class {},
            SuggestModal: class {},
            Notice: class {
              constructor(message) {
                notices.push(message)
              }
            },
          }
        : require(id),
  }
  vm.runInNewContext(
    source + '\nmodule.exports={Desk:module.exports,Marks}',
    sandbox,
  )
  const { Desk, Marks } = sandbox.module.exports
  const notes = []
  const add = (dir) => {
    const file = {
      basename,
      path: dir + '/' + basename + '.md',
      extension: 'md',
      text: '# Survey',
    }
    notes.push(file)
    return file
  }
  const events = []
  const vault = {
    getFiles: () => [pdf, ...notes],
    getMarkdownFiles: () => notes,
    getAbstractFileByPath: (path) =>
      vault.getFiles().find((f) => f.path === path),
    create: async () => events.push('create'),
    read: async (file) => {
      events.push('read')
      return file.text
    },
    process: async (file, update) => {
      file.text = update(file.text)
      events.push('write')
    },
  }
  const desk = Object.create(Desk.prototype)
  desk.app = { vault, workspace: { getLeavesOfType: () => [] } }
  desk.marks = Object.assign(Object.create(Marks.prototype), {
    app: desk.app,
    p: desk,
    pending: new Map(),
    fetch: async () => [{ ...row, id: 'ABCD1234-example' }],
    records: async () => [],
    store: async (_, rows) => events.push('store ' + rows.length),
    refresh: async () => {},
  })
  return { desk, marks: desk.marks, add, notices, events, vault }
}

test('Duplicate moved notes block reopening and edits before reading or creating any note', async () => {
  const { desk, marks, add, events } = fixture()
  add('Archive')
  add('Drafts')
  assert.equal(marks.note(pdf), undefined)
  await assert.rejects(desk.show(id), guidance)
  await assert.rejects(marks.append(pdf, [row]), guidance)
  await assert.rejects(marks.append(pdf, [row], true), guidance)
  assert.deepEqual(events, [])
})

test('Ambiguous imports remain quiet in the background and give guidance on manual sync', async () => {
  const { marks, add, notices, events } = fixture()
  add('Archive')
  add('Drafts')
  const leaf = { view: { file: pdf } }
  await marks.pull(leaf)
  assert.deepEqual(notices, [])
  await marks.pull(leaf, true)
  assert.equal(notices.length, 1)
  assert.match(notices[0], guidance)
  assert.deepEqual(events, [])
})

test('An ambiguous active note never falls back to another visible PDF', () => {
  const { marks, add } = fixture()
  const note = add('Drafts')
  add('Archive')
  marks.app.workspace.activeLeaf = { view: { file: note } }
  marks.contextLeaf = () => ({ view: { file: { basename: 'Other' } } })
  assert.equal(marks.contextPDF(), null)
})

test('A unique moved note still works and the original location resolves duplicates', async () => {
  const { marks, add } = fixture()
  const moved = add('Drafts')
  assert.equal(marks.note(pdf, true), moved)
  const archived = add('Archive')
  const original = add(root)
  assert.equal(await marks.append(pdf, [row]), 1)
  assert.match(original.text, /Sample/)
  assert.equal(moved.text, '# Survey')
  assert.equal(archived.text, '# Survey')
})

test('A duplicate arriving during a note update cancels the write and rolls back coordinates', async () => {
  const { marks, add, vault, events } = fixture()
  const moved = add('Drafts')
  const process = vault.process
  vault.process = (file, update) => {
    add('Archive')
    return process(file, update)
  }
  await assert.rejects(marks.append(pdf, [row]), guidance)
  assert.equal(moved.text, '# Survey')
  assert.deepEqual(events, ['read', 'store 1', 'store 0'])
})
