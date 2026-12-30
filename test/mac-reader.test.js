const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const sandbox = {
  process,
  Buffer,
  URL,
  module: {},
  require: (id) =>
    id === 'obsidian'
      ? {
          Plugin: class {},
          PluginSettingTab: class {},
          SuggestModal: class {},
          Modal: class {},
          Notice: class {},
        }
      : require(id),
}
vm.runInNewContext(
  source +
    '\nmodule.exports={Desk:module.exports,macScripts,macTarget,readMacRequest,verifyMacReader,paperID,diskID}',
  sandbox,
)
const { Desk, macScripts, macTarget, readMacRequest, paperID, diskID } =
  sandbox.module.exports
function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "Boann user's test "))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  return {
    reader: path.join(temp, 'Applications', 'Boann Reader.app'),
    inbox: path.join(temp, 'Private cache'),
    url: 'obsidian://foliolark-papers?vault=Example%20%26%20Study',
  }
}
test('Mac setup binds the reader to one vault and never puts an attachment path in the link', (t) => {
  const target = macTarget({ appId: 'abababababababab' })
  assert.match(target.url, /vault=abababababababab$/)
  assert.match(
    macTarget({ vault: { getName: () => 'A & 学' } }).url,
    /vault=A%20%26%20%E5%AD%A6$/,
  )
  const testTarget = fixture(t)
  const { reader, setup } = macScripts(testTarget, 'abc123')
  assert.match(setup, /macSetup=abc123/)
  assert.match(reader, /on open pdfFiles/)
  assert.match(reader, /quoted form of pdfPath/)
  assert.doesNotMatch(
    reader.split('\n').find((line) => line.includes('open location')),
    /pdfPath|pdfItem|title=/,
  )
  assert.doesNotMatch(reader, /macSetup|abc123/)
})
test('A missing, expired or forged setup callback cannot touch a reader preference', async () => {
  const desk = Object.create(Desk.prototype)
  await desk.finishMacSetup('bad')
  const pending = { nonce: 'good', expires: Date.now() + 50000 }
  desk.macPending = pending
  await desk.finishMacSetup('bad')
  assert.equal(pending.busy, undefined)
  pending.expires = 0
  await desk.finishMacSetup('good')
  assert.equal(pending.busy, undefined)
})
test('Zotero attachment keys are used only when the local API confirms the exact path', async () => {
  const desk = Object.create(Desk.prototype)
  const seen = []
  desk.importLocalPDF = (...args) => seen.push(args)
  const pdf = path.join('storage', 'ABCD1234', "Test's #1.pdf")
  desk.marks = { resolvePDF: async () => pdf }
  await desk.openMacPDF(pdf)
  desk.marks.resolvePDF = async () => pdf + '2'
  await desk.openMacPDF(pdf)
  desk.marks.resolvePDF = async () => {
    throw Error('offline')
  }
  await desk.openMacPDF(pdf)
  assert.equal(seen[0][1], "Test's #1.pdf")
  assert.deepEqual(
    seen.map((a) => a[2]),
    ['ABCD1234', undefined, undefined],
  )
})
test('A picker import can be reopened offline, but a different file of the same name and size stays separate', async (t) => {
  const { inbox } = fixture(t)
  fs.mkdirSync(inbox)
  const filename = path.join(inbox, 'Sample.pdf')
  const data = Buffer.from('%PDF-1.6\nsample A')
  fs.writeFileSync(filename, data)
  const desk = Object.create(Desk.prototype)
  const id = paperID('ABCDEF12')
  const old = {
    parent: { path: '02 Literature/Zotero/PDF' },
    basename: 'Sample - ' + id,
    name: 'Sample - ' + id + '.pdf',
    stat: { size: data.length },
  }
  let writes = 0
  desk.app = {
    vault: {
      getFiles: () => [old],
      getAbstractFileByPath: (p) => !p.endsWith('.pdf'),
      readBinary: async () => data,
      createBinary: async () => writes++,
    },
  }
  desk.show = async (id) => id
  assert.equal(await desk.openMacPDF(filename), id)
  assert.equal(writes, 0)
  fs.writeFileSync(filename, '%PDF-1.6\nsample B')
  assert.equal(await desk.openMacPDF(filename), diskID(filename))
  assert.equal(writes, 1)
})
test('Two Mac opens and a subsequent library import reuse one saved PDF', async (t) => {
  const { inbox } = fixture(t)
  fs.mkdirSync(inbox)
  const filename = path.join(inbox, 'Test paper.pdf')
  fs.writeFileSync(filename, '%PDF-1.6\nsynthetic example')
  const desk = Object.create(Desk.prototype)
  const saved = [],
    opened = []
  desk.saved = () => saved
  desk.marks = { keys: new Map(), resolvePDF: async () => filename }
  desk.app = {
    vault: {
      getAbstractFileByPath: (p) => !p.endsWith('.pdf'),
      createBinary: async (dest) => saved.push({ saved: dest.slice(-16, -4) }),
    },
  }
  desk.show = async (id) => opened.push(id)
  await desk.openMacPDF(filename)
  await desk.openMacPDF(filename)
  await desk.importPDF({ key: 'ABCDEF12', filename: 'Test paper.pdf' })
  assert.equal(saved.length, 1)
  assert.deepEqual(opened, Array(3).fill(diskID(filename)))
  assert.equal(desk.marks.keys.get(diskID(filename)), 'ABCDEF12')
  assert.notEqual(diskID(filename), paperID('ABCDEF12'))
})
test(
  'Mac requests reject traversal, other file types, public, stale, replayed or linked files',
  { skip: process.platform === 'win32' },
  async (t) => {
    const target = fixture(t)
    fs.mkdirSync(target.inbox, { mode: 0o700 })
    const id = crypto.randomUUID()
    const ticket = path.join(target.inbox, id)
    const write = (s, mode = 0o600) => fs.writeFileSync(ticket, s, { mode })
    const pdf = '/Library/Study.pdf'
    await assert.rejects(readMacRequest(target, '../secret'))
    write('/a/file.txt')
    await assert.rejects(readMacRequest(target, id))
    write(pdf)
    await assert.rejects(readMacRequest(target, id, Date.now() + 360000))
    write(pdf)
    assert.equal(await readMacRequest(target, id), pdf)
    await assert.rejects(readMacRequest(target, id))
    write(pdf)
    fs.chmodSync(ticket, 0o644)
    await assert.rejects(readMacRequest(target, id))
    fs.unlinkSync(ticket)
    fs.symlinkSync(__filename, ticket)
    await assert.rejects(readMacRequest(target, id))
  },
)
test(
  'macOS exports the app, accepts Unicode PDF open events and consumes a private ticket',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const target = fixture(t)
    const scripts = macScripts(target, 'testnonce')
    const run = (script, ...args) =>
      execFileSync('/usr/bin/osascript', ['-e', script, '--', ...args], {
        encoding: 'utf8',
        timeout: 20000,
      }).trim()
    const setup = scripts.setup.replace('\nopen location ', '\nreturn ')
    assert.equal(run(setup), target.url + '&macSetup=testnonce')
    const executable = await sandbox.module.exports.verifyMacReader(target)
    await assert.rejects(
      sandbox.module.exports.verifyMacReader({
        ...target,
        url: 'obsidian://foliolark-papers?vault=Other',
      }),
    )
    fs.accessSync(executable, fs.constants.X_OK)
    const stamp = fs.statSync(executable).mtimeMs
    run(setup)
    assert.equal(fs.statSync(executable).mtimeMs, stamp)
    const compiled = execFileSync(
      '/usr/bin/osadecompile',
      [path.join(target.reader, 'Contents/Resources/Scripts/main.scpt')],
      { encoding: 'utf8' },
    )
    assert.match(compiled, /on open/i)
    assert.match(compiled, /macPDF=/)
    const file = path.join(
      path.dirname(target.inbox),
      "Article '1' $ & (实验) #.PDF",
    )
    fs.writeFileSync(file, '%PDF-1.5\nsynthetic')
    // Exercise the real event body. Return the URI instead of opening a desktop app in CI.
    const receive =
      scripts.reader
        .split('\nend open')[0]
        .replace(
          'on open pdfFiles',
          'on run argv\nset pdfFiles to {(POSIX file (item 1 of argv)) as alias}',
        )
        .replace('open location ', 'return ') + '\nend run'
    const url = new URL(run(receive, file))
    assert.equal(url.protocol, 'obsidian:')
    assert.equal(url.searchParams.get('vault'), 'Example & Study')
    assert.equal(
      (
        await readMacRequest(target, url.searchParams.get('macPDF'))
      ).normalize(),
      fs.realpathSync(file).normalize(),
    )
  },
)
