const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

// Keep every test offline, including the transport tests. Only the plugin
// source is read from disk. All note edits are held in memory.
const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
function fixture(reply = () => '[]') {
  const requests = []
  const sandbox = {
    module: {},
    process: { platform: 'linux', env: {} },
    URL,
    setTimeout,
    require(id) {
      if (id === 'obsidian')
        return {
          Plugin: class {},
          PluginSettingTab: class {},
          Notice: class {},
          Modal: class {},
          SuggestModal: class {},
        }
      if (id === 'crypto' || id === 'path' || id === 'url') return require(id)
      if (id === 'child_process')
        return {
          execFile(exe, args, options, callback) {
            requests.push({ exe, args, options })
            callback(null, reply(args.at(-1)))
          },
        }
      throw Error('Unexpected dependency: ' + id)
    },
  }
  vm.runInNewContext(source + '\nmodule.exports={Marks,getLocal}', sandbox)
  const { Marks, getLocal } = sandbox.module.exports
  const m = Object.create(Marks.prototype)
  let rows = []
  let text = '# Example\n\nA line I wrote.\n'
  const note = { path: 'Example.md' }
  Object.assign(m, {
    keys: new Map(),
    pending: new Map(),
    cache: new Map(),
    app: {
      workspace: { getLeavesOfType: () => [] },
      vault: {
        read: async () => text,
        process: async (_, fn) => (text = fn(text)),
      },
    },
    note: () => note,
    records: async () => rows,
    store: async (_, next) => (rows = next),
    paint: async () => {},
  })
  return { m, getLocal, requests, read: () => text }
}

const pdf = { path: 'Example.pdf', basename: 'Example - 111111111111' }
const record = {
  id: 'ABCDEFGH-123456789ABC',
  page: 3,
  text: 'An excerpt.',
  comment: 'An interpretation.',
  rects: [[5, 10, 35, 20]],
  color: '#edc451',
}

test('Queued overlapping imports keep one copy and preserve original text', async () => {
  const { m, read } = fixture()
  const counts = await Promise.all([
    m.append(pdf, [record, record]),
    m.append(pdf, [record]),
  ])
  assert.equal(counts[0] + counts[1], 1)
  assert.equal((await m.records(pdf)).length, 1)
  assert.equal(read().split(record.text).length - 1, 1)
  assert.match(read(), /A line I wrote\./)
})

test('Duplicate local selections do not overwrite comments or block later writes', async () => {
  const { m, read } = fixture()
  const local = { ...record, id: 'local-1' }
  await m.append(pdf, [local])
  const original = read()
  await assert.rejects(
    m.append(pdf, [{ ...local, id: 'local-2', comment: '' }]),
  )
  assert.equal(read(), original)
  assert.equal(await m.append(pdf, [{ ...local, id: 'local-3', page: 7 }]), 1)
  assert.equal((await m.records(pdf)).length, 2)
})

test('A failed sidecar write leaves the note untouched and allows a retry', async () => {
  const { m, read } = fixture()
  const original = read()
  const save = m.store
  m.store = async () => {
    throw Error('No space left')
  }
  await assert.rejects(m.append(pdf, [record]), /No space/)
  assert.equal(read(), original)
  m.store = save
  assert.equal(await m.append(pdf, [record]), 1)
})

test('Empty, collapsed and cross-page ranges never create a highlight', () => {
  const { m } = fixture()
  const startPage = { contains: () => false }
  const selection = {
    rangeCount: 1,
    isCollapsed: false,
    toString: () => 'First page to second page',
    getRangeAt: () => ({
      startContainer: { parentElement: { closest: () => startPage } },
      endContainer: {},
    }),
  }
  for (const override of [{}, { isCollapsed: true }, { toString: () => ' ' }]) {
    const doc = { getSelection: () => ({ ...selection, ...override }) }
    assert.ok(!m.selection(doc))
  }
})

test('Late navigation cannot scroll after cancellation or a PDF swap', async () => {
  for (const reason of ['cancel', 'swap', 'unload']) {
    const { m } = fixture()
    const leaf = { view: { file: pdf, containerEl: { offsetWidth: 500 } } }
    const request = (m.navigation = {})
    m.app.workspace = {
      getLeavesOfType: () => [leaf],
      revealLeaf: async () => {
        if (reason === 'cancel') m.navigation = {}
        if (reason === 'swap') leaf.view.file = { path: 'Other.pdf' }
        if (reason === 'unload') m.dead = true
      },
    }
    m.viewer = () => assert.fail('Stale navigation accessed the viewer')
    await m.jump(pdf, 3, null, null, request)
  }
})

test('Ordinary PDF links retain their native click behavior', () => {
  const { m } = fixture()
  const handlers = {}
  m.p = { registerDomEvent: (_, kind, fn) => (handlers[kind] = fn) }
  m.bindNavigation({ getSelection: () => ({ isCollapsed: true }) })
  const link = { getAttribute: () => 'Example.pdf#page=3' }
  const origin = {
    view: {
      file: { basename: 'Other' },
      containerEl: { contains: () => true },
    },
  }
  m.app.workspace.getLeavesOfType = () => [origin]
  m.navigate = () => assert.fail('Unrelated link captured')
  for (const path of ['02 Literature/Zotero/PDF', 'Other']) {
    m.app.metadataCache = {
      getFirstLinkpathDest: () => ({ ...pdf, parent: { path } }),
    }
    handlers.click({
      button: 0,
      target: {
        closest: (selector) => (selector === 'a.internal-link' ? link : null),
      },
      preventDefault: () => assert.fail('Native behavior prevented'),
    })
  }
})

test('Attachment pagination uses loopback GET without credentials or redirects', async () => {
  const { m, requests } = fixture((url) =>
    JSON.stringify(
      Array.from({ length: url.endsWith('start=0') ? 100 : 1 }, () => ({
        data: {},
      })),
    ),
  )
  assert.equal((await m.items('?itemType=attachment')).length, 101)
  assert.equal(requests.length, 2)
  for (const [i, { args, options }] of requests.entries()) {
    assert.equal(
      args.at(-1),
      'http://127.0.0.1:23119/api/users/0/items?itemType=attachment&limit=100&start=' +
        i * 100,
    )
    assert.equal(args[0], '-q')
    assert.equal(args[args.indexOf('--noproxy') + 1], '*')
    assert.ok(!options.shell)
    assert.ok(
      !args.some((x) =>
        /^(?:-X|-L|-d|--location|--data|--user|--request|--upload-file)/.test(
          x,
        ),
      ),
    )
  }
})

test('Reject remote file references, non-PDF paths and unexpected routes', async () => {
  for (const url of [
    'file://remote/share/file.pdf',
    'https://example.org/example.pdf',
    'file:///tmp/example.txt',
  ]) {
    const { m } = fixture(() => url)
    await assert.rejects(m.resolvePDF({ key: 'ABCDEFGH' }))
  }
  const { getLocal, requests } = fixture()
  for (const route of [
    '/ABCDEFGH/file/view/url?redirect=true',
    '/ABCDEFGH/children?itemType=annotation&limit=100&start=0&key=other',
    '/ABCDEFGH/../../keys',
  ])
    await assert.rejects(getLocal(route))
  assert.equal(requests.length, 0)
})
