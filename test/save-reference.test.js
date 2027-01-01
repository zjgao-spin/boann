const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const sandbox = {
  module: {},
  URL,
  require(name) {
    assert.equal(name, 'obsidian')
    return {
      Plugin: class {},
      PluginSettingTab: class {},
      Modal: class {},
      SuggestModal: class {},
    }
  },
}
vm.runInNewContext(source + '\nmodule.exports=Marks', sandbox)
const Marks = sandbox.module.exports
const root = '02 Literature/Zotero'
const basename = 'A fictional paper - AABBCCDDEEFF'
const pdf = { basename, path: root + '/PDF/' + basename + '.pdf' }
const sample = {
  number: 12,
  page: 6,
  text: 'Bird A. Patterns of song. 2026.',
  links: [{ label: 'DOI', href: 'https://doi.org/10.1234/ABC(42)' }],
}
const original = '# Paper\r\n\r\n## Highlights\r\n\r\nKeep this.\r\n'

function fixture(text = original) {
  const note = { basename, path: root + '/' + basename + '.md', text }
  const notes = [note],
    feedback = [],
    writes = []
  const vault = {
    getAbstractFileByPath: (path) => notes.find((n) => n.path === path),
    getMarkdownFiles: () => notes,
    async read(n) {
      return n.text
    },
    async process(n, edit) {
      n.text = edit(n.text)
      writes.push(n.path)
    },
  }
  const marks = Object.assign(Object.create(Marks.prototype), {
    app: { vault, workspace: { getLeavesOfType: () => [] } },
    feedback: (message, undo) => feedback.push({ message, undo }),
  })
  return {
    marks,
    note,
    notes,
    vault,
    writes,
    feedback,
    save: (s = sample) => marks.saveReference(pdf, s),
  }
}

test('Save one task with a DOI and a native link to the citing page, undo exactly', async () => {
  const { note, feedback, save } = fixture()
  assert.equal(await save(), true)
  assert.equal(
    note.text,
    original +
      '\r\n## To read\r\n\r\n- [ ] Bird A. Patterns of song. 2026. · [DOI](https://doi.org/10.1234/ABC%2842%29) · [[' +
      pdf.path +
      '#page=6|Cited on p. 6 · Ref. 12]]\r\n',
  )
  assert.equal(feedback[0].message, 'Saved for later')
  await feedback[0].undo()
  assert.equal(note.text, original)
})

test('An identifier at the end of a citation appears as one link without repeating the URL', async () => {
  const { save, note } = fixture()
  await save({
    ...sample,
    text: sample.text + ' https://doi.org/10.1234/ABC(42)',
  })
  assert.equal(note.text.match(/doi\.org/g).length, 1)
  assert.ok(note.text.includes('2026. · [DOI]('))
  const other = fixture()
  await other.save({ ...sample, text: sample.text + ' doi: 10.1234/other.' })
  assert.ok(other.note.text.includes('10.1234/other.'))
})

test('Concurrent saves and checked items deduplicate by DOI or normalized reference text', async () => {
  const { save, note, feedback, writes } = fixture()
  assert.deepEqual(await Promise.all([save(), save()]), [true, false])
  note.text = note.text.replace('- [ ]', '- [x]')
  assert.equal(
    await save({
      ...sample,
      page: 9,
      text: 'Different formatting',
      links: [{ href: 'https://doi.org/10.1234/abc(42)' }],
    }),
    false,
  )
  assert.equal(
    await save({
      ...sample,
      links: [],
      number: 45,
      page: 7,
      text: 'BIRD A.   Patterns of SONG. 2026.',
    }),
    false,
  )
  assert.equal(writes.length, 1)
  assert.equal(feedback.length, 1)
  await assert.rejects(feedback[0].undo(), /changed/)
  assert.match(note.text, /\[x\]/)
})

test('Existing example headings in frontmatter or comments stay untouched', async () => {
  const original =
    '---\n## To read\n---\n%%\n## To read\n%%\n<!--\n## To read\n-->\n'
  const { save, note, feedback } = fixture(original)
  await save()
  assert.ok(note.text.startsWith(original + '\n## To read\n\n- [ ] Bird'))
  await feedback[0].undo()
  assert.equal(note.text, original)
})

test('A live moved note uses a narrow editor change and keeps subsequent writing', async () => {
  const { marks, note, save, feedback, writes } = fixture()
  note.path = 'Research/' + basename + '.md'
  const before =
    '# Draft\n\n## To read\n\n- [ ] Another task\n\n## Summary\nMy edits.'
  let live = before
  const editor = {
    getValue: () => live,
    offsetToPos: (i) => i,
    replaceRange: (text, from, to) => {
      live = live.slice(0, from) + text + live.slice(to)
    },
  }
  marks.editor = () => editor
  await save()
  assert.match(live, /## To read\n\n- \[ \] Bird/)
  assert.equal(live.split('## To read').length, 2)
  live = 'Intro\n' + live + ' More text.'
  await feedback[0].undo()
  assert.equal(live, 'Intro\n' + before + ' More text.')
  assert.equal(note.text, original)
  assert.equal(writes.length, 0)
})

test('Undo never removes a user edit or a second saved reference', async () => {
  const { save, note, feedback } = fixture()
  await save()
  await save({ page: 2, number: 6, text: 'Fictional study. PMID: 12345678.' })
  await feedback[0].undo()
  assert.match(note.text, /## To read/)
  assert.match(
    note.text,
    /\[PubMed\]\(https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/12345678\/\)/,
  )
  assert.doesNotMatch(note.text, /Bird A/)
  note.text = note.text.replace('Fictional study', 'Edited by hand')
  const edited = note.text
  await assert.rejects(feedback[1].undo(), /changed/)
  assert.equal(note.text, edited)
})

test('Ignore example headings, sanitize PDF syntax and omit untrusted link targets', async () => {
  const before = '~~~md\n## To read\n~~~\n'
  const { save, note } = fixture(before)
  await save({
    page: 1,
    text: 'Title.\n## Inject\n- [ ] ![[embed]] <b> %%hide%%',
    links: [
      { label: 'DOI', href: 'javascript:alert(1)' },
      { label: 'DOI', href: 'https://example.org/view?private=123' },
    ],
  })
  assert.ok(note.text.startsWith(before + '\n## To read\n'))
  assert.equal(note.text.match(/^- \[ \]/gm).length, 1)
  assert.doesNotMatch(note.text, /## Inject|!\[\[|<b>|%%|javascript|private=/)
  assert.match(note.text, /#page=1\|Cited on p\. 1\]\]/)
})

test('Missing, ambiguous or concurrently edited notes are left untouched', async () => {
  const { save, notes, note, writes, vault } = fixture()
  notes.length = 0
  await assert.rejects(save(), /matching note/)
  note.path = 'Archive/' + basename + '.md'
  notes.push(note, { ...note, path: 'Draft/' + basename + '.md' })
  await assert.rejects(save(), /Multiple notes/)
  notes.pop()
  const process = vault.process
  vault.process = async (n, fn) => {
    n.text += 'Concurrent edit'
    return process(n, fn)
  }
  await assert.rejects(save(), /changed/)
  assert.equal(note.text, original + 'Concurrent edit')
  assert.deepEqual(writes, [])
})

test('Invalid links or unfinished Markdown blocks never create a hidden task', async () => {
  const { save, marks, writes } = fixture('~~~\n## To read\n')
  await assert.rejects(save(), /code block/)
  await assert.rejects(save({ ...sample, page: 0 }), /page link/)
  await assert.rejects(
    marks.saveReference({ ...pdf, path: 'file]]bad.pdf' }, sample),
    /page link/,
  )
  assert.equal(writes.length, 0)
})
