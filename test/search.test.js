const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const sandbox = {
  module: {},
  setTimeout,
  require(id) {
    if (id === 'crypto') return require('node:crypto')
    assert.equal(id, 'obsidian')
    return {
      Plugin: class {},
      PluginSettingTab: class {},
      Modal: class {},
      SuggestModal: class {},
      Notice: class {},
    }
  },
}
vm.runInNewContext(
  source + '\nmodule.exports={Desk:module.exports,Marks}',
  sandbox,
)
const { Desk, Marks } = sandbox.module.exports
const root = '02 Literature/Zotero'
const passage = {
  id: 'local-1',
  page: 4,
  text: 'The meadow was quiet.',
  comment: 'Compare with sunrise.\nRepeat next season.',
  color: '#73bd9e',
  rects: [[3, 12, 50, 23]],
}

// Use the real saved-PDF lookup, Markdown formatter and sidecar reader.
// Nothing in this vault touches a personal library or the system clipboard.
function fixture() {
  const files = new Map()
  const sidecars = new Map()
  const reads = []
  const vault = {
    getFiles: () => [...files.values()],
    getMarkdownFiles: () =>
      vault.getFiles().filter((f) => f.extension === 'md'),
    getAbstractFileByPath: (path) => files.get(path) || null,
    async read(note) {
      reads.push(note.path)
      return note.content
    },
    adapter: {
      exists: async (path) => sidecars.has(path),
      read: async (path) => sidecars.get(path),
    },
  }
  const p = Object.create(Desk.prototype)
  p.app = { vault, workspace: { getLeavesOfType: () => [] } }
  p.manifest = { dir: '.obsidian/plugins/foliolark-papers' }
  const marks = Object.assign(Object.create(Marks.prototype), { p, app: p.app })
  function file(dir, basename, extension) {
    const name = basename + '.' + extension
    const path = dir + '/' + name
    const f = {
      path,
      name,
      basename,
      extension,
      parent: { path: dir },
      stat: { mtime: files.size },
    }
    files.set(path, f)
    return f
  }
  function paper(title, records = [passage], dir = root) {
    const id = (files.size + 1).toString(16).toUpperCase().padStart(12, '0')
    const basename = title + ' - ' + id
    const pdf = file(root + '/PDF', basename, 'pdf')
    const note = file(dir, basename, 'md')
    note.content =
      '# ' +
      title +
      '\n\n## Highlights\n\n' +
      records.map((m) => marks.format(pdf, m)).join('\n\n') +
      '\n'
    sidecars.set(marks.path(pdf), JSON.stringify(records))
    return { pdf, note }
  }
  return { marks, paper, file, files, sidecars, reads }
}

test('Search follows moved notes and uses open editor text without reading unrelated notes', async () => {
  const { marks, paper, file, reads } = fixture()
  const moved = paper('Highland birds', [passage], 'Archive')
  const other = paper('Coastal birds')
  file('Journal', 'Private', 'md').content = moved.note.content
  file('Other', 'Unmanaged - AAAAAAAAAAAA', 'pdf')
  file(root, 'Unmanaged - AAAAAAAAAAAA', 'md').content = moved.note.content
  const edited = moved.note.content
    .replace('sunrise', 'twilight')
    .replace(/\n/g, '\r\n')
  marks.editor = (note) =>
    note === moved.note ? { getValue: () => edited } : null
  const progress = []
  const { rows, incomplete } = await marks.scanPapers(undefined, (n, total) =>
    progress.push([n, total]),
  )
  assert.ok(!incomplete)
  assert.equal(rows.length, 2)
  assert.deepEqual(reads, [other.note.path])
  assert.deepEqual(progress.at(-1), [2, 2])
  const results = marks.matchRows(rows, '  TWILIGHT  meadow highland ', '')
  assert.equal(results.length, 1)
  assert.equal(results[0].note, moved.note)
  assert.equal(results[0].pdf, moved.pdf)
  assert.match(results[0].live, /twilight/)
  assert.equal(marks.matchRows(rows, 'highland sunrise', '').length, 0)
  assert.equal(marks.matchRows(rows, 'coastal sunrise', '')[0].pdf, other.pdf)
})

test('Search skips ambiguous moved notes without reading either candidate', async () => {
  const { marks, paper, file, reads } = fixture()
  const { note } = paper('Duplicate', [passage], 'Archive')
  file('Journal', note.basename, 'md').content = note.content
  const { rows, incomplete } = await marks.scanPapers()
  assert.ok(incomplete)
  assert.equal(rows.length, 0)
  assert.deepEqual(reads, [])
})

test('Search keeps only the latest imported revision and distinguishes colors from Zotero', async () => {
  const { marks, paper } = fixture()
  const older = {
    ...passage,
    id: 'ABCDEFGH-111111111111',
    text: 'Obsolete count',
  }
  const latest = {
    ...older,
    id: 'ABCDEFGH-222222222222',
    text: 'Revised count',
  }
  const hidden = {
    ...passage,
    id: 'local-2',
    page: 9,
    hidden: true,
    text: 'Withdrawn',
  }
  const { pdf, note } = paper('Observations', [older, latest, passage, hidden])
  const { rows, incomplete } = await marks.highlightRows(pdf, note)
  assert.ok(!incomplete)
  assert.equal(rows.length, 3)
  const ids = (...args) =>
    Array.from(marks.matchRows(rows, ...args), (row) => row.m.id)
  assert.deepEqual(ids('obsolete', ''), [])
  assert.deepEqual(ids('revised', 'z'), [latest.id])
  assert.deepEqual(ids('', passage.color), [passage.id])
  assert.deepEqual(ids('withdrawn', ''), [])
  assert.deepEqual(ids('', '', true), [hidden.id])
  const library = await marks.scanPapers()
  assert.deepEqual(
    Array.from(library.rows, (row) => row.m.id).sort(),
    [latest.id, passage.id].sort(),
  )
})

test('Missing notes, missing coordinates and corrupt files leave healthy matches usable', async () => {
  for (const problem of ['note', 'coordinates', 'json']) {
    const { marks, paper, files, sidecars } = fixture()
    const good = paper('Available')
    const broken = paper('Unavailable')
    const path = marks.path(broken.pdf)
    if (problem === 'note') files.delete(broken.note.path)
    else if (problem === 'coordinates') sidecars.delete(path)
    else sidecars.set(path, '{')
    const { rows, incomplete } = await marks.scanPapers()
    assert.ok(incomplete, problem)
    assert.equal(rows.length, 1, problem)
    assert.equal(rows[0].pdf, good.pdf)
  }
})

test('Cancelling a scan stops further reads', async () => {
  const { marks, paper, reads } = fixture()
  paper('One')
  paper('Two')
  await marks.scanPapers(() => true)
  assert.equal(reads.length, 0)
  await marks.scanPapers(() => reads.length > 0)
  assert.equal(reads.length, 1)
})

test('A pasted source quote keeps the live note and never masks the managed card', async () => {
  const { marks, paper } = fixture()
  const { pdf, note } = paper('River study')
  note.content = note.content.replace('next season', 'in April')
  const { rows } = await marks.highlightRows(pdf, note)
  const quote = marks.sourceQuote(rows[0])
  const header =
    '> [!quote|boann-' +
    marks.token(passage) +
    '] [[' +
    pdf.path +
    '#page=4|River study · p. 4]]'
  const card = marks.block(note.content, passage).text
  assert.equal(quote, header + card.slice(card.indexOf('\n')) + '\n')
  assert.match(quote, /Repeat in April\./)
  note.content = quote.replace('in April', 'in July') + '\n\n' + note.content
  assert.equal(marks.block(note.content, passage).text, card)
  const again = await marks.scanPapers()
  assert.ok(!again.incomplete)
  assert.equal(again.rows.length, 1)
  assert.equal(marks.sourceQuote(again.rows[0]), quote)
  assert.equal(marks.matchRows(again.rows, 'July', '').length, 0)
})

test('A copied quote in a different note routes to the original PDF, page and token', async () => {
  const { marks, paper, file } = fixture()
  const { pdf, note } = paper('River study')
  const { rows } = await marks.highlightRows(pdf, note)
  const handlers = {}
  const doc = { getSelection: () => ({ isCollapsed: true }) }
  marks.p.registerDomEvent = (_, type, fn) => (handlers[type] = fn)
  marks.bindNavigation(doc)
  const dest = file('Drafts', 'Literature review', 'md')
  const origin = { view: { file: dest, containerEl: { contains: () => true } } }
  marks.app.workspace.getLeavesOfType = () => [origin]
  marks.app.metadataCache = {
    getFirstLinkpathDest: (path, from) => {
      assert.equal(from, dest.path)
      return marks.app.vault.getAbstractFileByPath(path)
    },
  }
  const quote = marks.sourceQuote(rows[0])
  const [, metadata, href] = quote.match(/^> \[!quote\|([^\]]+)\] \[\[([^|]+)/)
  const card = {
    dataset: { calloutMetadata: metadata },
    querySelector: () => ({ getAttribute: () => href }),
  }
  const calls = []
  marks.navigate = (...args) => calls.push(args)
  handlers.click({
    type: 'click',
    button: 0,
    target: {
      closest: (q) => (q.includes('[data-callout="quote"]') ? card : null),
    },
    preventDefault() {},
    stopImmediatePropagation() {},
  })
  assert.deepEqual(calls, [[pdf, passage.page, marks.token(passage), origin]])
})

test('Copy only writes the selected Markdown snapshot and handles clipboard refusal', async () => {
  const { marks, paper } = fixture()
  const { pdf, note } = paper('Fictional study')
  const { rows } = await marks.highlightRows(pdf, note)
  const writes = []
  const clipboard = { writeText: async (s) => writes.push(s) }
  const doc = { defaultView: { navigator: { clipboard } } }
  await marks.copySource(rows[0], doc)
  assert.deepEqual(writes, [marks.sourceQuote(rows[0])])
  assert.doesNotMatch(writes[0], /rects|local-1|annotations\/|## Highlights/)
  clipboard.writeText = async () => {
    throw Error('Unavailable')
  }
  await assert.rejects(marks.copySource(rows[0], doc), /clipboard/)
})

test('Results surface a matching comment even after a long passage', () => {
  const { marks } = fixture()
  const text = 'Sample passage. '.repeat(100) + '\nMy note\nCompare at dawn.'
  assert.equal(marks.resultPreview(text, 'dawn'), '… Compare at dawn.')
  assert.equal(marks.resultPreview(text, ''), text)
})
