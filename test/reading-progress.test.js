const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const vm = require('node:vm')

const sandbox = {
  module: {},
  require: (name) =>
    name === 'obsidian'
      ? {
          Plugin: class {},
          PluginSettingTab: class {},
          Modal: class {},
          SuggestModal: class {
            setPlaceholder() {}
            setInstructions() {}
            open() {
              this.plugin.picker = this
            }
          },
          Notice: class {
            constructor(message) {
              assert.fail(message)
            }
          },
        }
      : require(name),
}
vm.runInNewContext(
  fs.readFileSync(require.resolve('../main.js'), 'utf8') +
    '\nmodule.exports={Desk:module.exports,Marks,ReadingProgress}',
  sandbox,
)
const { Desk, Marks, ReadingProgress } = sandbox.module.exports
const id = '101010101010'
const other = 'ABCDEF123456'
const root = '02 Literature/Zotero'
function paper(title, key, mtime) {
  const basename = title + ' - ' + key
  const name = basename + '.pdf'
  const parent = { path: root + '/PDF' }
  return {
    basename,
    name,
    parent,
    path: parent.path + '/' + name,
    stat: { mtime },
    extension: 'pdf',
  }
}

function fixture(
  history = [
    { id, page: 7, count: 24 },
    { id: other, page: 3, count: 10 },
  ],
) {
  const desk = new Desk()
  const pdf = paper('Survey', id, 1)
  const files = [
    paper('Report', other, 4),
    paper('Methods', '111111111111', 2),
    pdf,
    paper('Review', '222222222222', 3),
  ]
  const note = { path: root + '/' + pdf.basename + '.md', extension: 'md' }
  const calls = []
  const viewer = {
    pagesCount: 24,
    currentPageNumber: 1,
    eventBus: new EventEmitter(),
    scrollPageIntoView: () => assert.fail('Unexpected manual scroll'),
  }
  const left = {
    parent: {},
    view: {
      containerEl: { offsetWidth: 600 },
      viewer: { child: { pdfViewer: { pdfViewer: viewer } } },
    },
    async setViewState(state, ephemeral) {
      assert.equal(state.state.file, pdf.path)
      calls.push(ephemeral?.subpath)
      this.view.file = pdf
      if (state.active) workspace.setActiveLeaf(this)
    },
  }
  const right = {
    parent: {},
    view: { containerEl: { offsetWidth: 350 } },
    async openFile(file) {
      assert.equal(file, note)
      this.view.file = file
      workspace.setActiveLeaf(this)
    },
  }
  const workspace = {
    getLeavesOfType(type) {
      const leaf = type === 'pdf' ? left : right
      return leaf.view.file ? [leaf] : []
    },
    getLeaf: () => left,
    createLeafBySplit(leaf) {
      assert.equal(leaf, left)
      assert.equal(right.view.file, undefined)
      return right
    },
    async revealLeaf(leaf) {
      assert.equal(leaf, left)
    },
    setActiveLeaf(leaf) {
      this.activeLeaf = leaf
      desk.progress.visit(leaf)
    },
  }
  desk.app = {
    workspace,
    vault: {
      getFiles: () => files,
      getAbstractFileByPath: (path) => (path === note.path ? note : null),
    },
    loadLocalStorage: () => history,
    saveLocalStorage() {},
  }
  desk.queue = Promise.resolve()
  desk.marks = Object.assign(Object.create(Marks.prototype), {
    app: desk.app,
    p: desk,
    pull() {},
  })
  desk.progress = new ReadingProgress(desk)
  function turn(page) {
    viewer.currentPageNumber = page
    viewer.eventBus.emit('pagechanging', { pageNumber: page })
  }
  return { desk, workspace, left, right, calls, viewer, turn, pdf }
}

test('Continue reading prioritizes recent reading, then file date, with page labels', () => {
  const { desk } = fixture()
  desk.resume()
  const picker = desk.picker
  function render(item) {
    const row = []
    picker.renderSuggestion(item, {
      createDiv: ({ text }) => row.push(text),
      createEl: (_, { text }) => row.push(text),
    })
    return row
  }
  assert.deepEqual(Array.from(picker.getSuggestions(''), render), [
    ['Survey.pdf', 'Page 7 of 24'],
    ['Report.pdf', 'Page 3 of 10'],
    ['Review.pdf', 'In this vault'],
    ['Methods.pdf', 'In this vault'],
  ])
  const [row] = picker.getSuggestions('suRvey')
  assert.equal(row.saved, id)
  assert.deepEqual(render({ ...row, key: 'ABCD1234' }), [
    'Survey.pdf',
    'In this vault · Page 7 of 24',
  ])
})

test('Choosing a saved paper opens one native page target and focuses the paired note', async () => {
  const { desk, calls, workspace, right, turn } = fixture()
  desk.resume()
  desk.picker.onChooseSuggestion(desk.picker.getSuggestions('')[0])
  await desk.queue
  assert.deepEqual(calls, ['#page=7'])
  assert.equal(workspace.activeLeaf, right)
  // Repeated activation while the first frame is visible must not erase page 7.
  assert.equal(desk.progress.get(id).page, 7)
  turn(7)
  turn(8)
  assert.equal(desk.progress.get(id).page, 8)
})

test('An already open PDF keeps its actual page, pane and chosen focus', async () => {
  const { desk, left, viewer, calls, workspace } = fixture()
  desk.settings = { focus: 'pdf' }
  await desk.show(id)
  viewer.currentPageNumber = 15
  await desk.show(id)
  assert.deepEqual(calls, ['#page=7'])
  assert.equal(workspace.activeLeaf, left)
  assert.equal(viewer.currentPageNumber, 15)
  assert.equal(desk.progress.get(id).page, 15)
})

test('An existing PDF on page one takes precedence over older saved progress', async () => {
  const { desk, left, pdf, viewer, calls } = fixture()
  left.view.file = pdf
  await desk.show(id)
  desk.progress.sync(desk.marks.leaves())
  assert.deepEqual(calls, [])
  assert.equal(viewer.currentPageNumber, 1)
  assert.equal(desk.progress.get(id).page, 1)
})

async function followFirstPage({ desk, left, pdf, viewer }) {
  left.view.containerEl.ownerDocument = { defaultView: null }
  viewer.container = { clientHeight: 500 }
  viewer.getPageView = () => ({
    viewport: {},
    div: { clientHeight: 500, hasAttribute: () => true },
  })
  const targets = []
  viewer.scrollPageIntoView = ({ pageNumber }) => targets.push(pageNumber)
  await desk.marks.navigate(pdf, 1)
  desk.progress.sync(desk.marks.leaves())
  assert.ok(targets.includes(1))
  assert.equal(viewer.currentPageNumber, 1)
  assert.equal(desk.progress.get(id).page, 1)
}

test('A first-page link updates progress even when PDF.js emits no page change', async () => {
  await followFirstPage(fixture())
})

test('A link to page one supersedes a pending resume in the same tab', async () => {
  const view = fixture()
  await view.desk.show(id)
  assert.equal(view.desk.progress.get(id).page, 7)
  await followFirstPage(view)
  view.desk.progress.visit(view.left)
  assert.equal(view.desk.progress.get(id).page, 1)
})

test('A slow first layout records page one while the paired note has focus', async () => {
  const { desk, left, viewer, workspace, right } = fixture([])
  viewer.pagesCount = 0
  left.view.containerEl.offsetWidth = 0
  await desk.show(id)
  desk.progress.sync(desk.marks.leaves())
  assert.equal(desk.progress.get(id), undefined)
  viewer.pagesCount = 24
  left.view.containerEl.offsetWidth = 600
  desk.progress.sync(desk.marks.leaves())
  assert.equal(workspace.activeLeaf, right)
  assert.equal(desk.progress.get(id)?.page, 1)
})

test('A loading PDF cannot claim a visit after its tab closes or changes files', async () => {
  for (const replace of [false, true]) {
    const { desk, left, pdf, workspace } = fixture([])
    left.view.containerEl.offsetWidth = 0
    await desk.show(id)
    if (replace) left.view.file = paper('Second paper', other, 2)
    else workspace.getLeavesOfType = () => []
    desk.progress.sync([])
    left.view.file = pdf
    left.view.containerEl.offsetWidth = 600
    desk.progress.sync([left])
    assert.equal(desk.progress.get(id), undefined)
  }
})

test('Hidden PDF events are ignored and only one listener survives reactivation', async () => {
  const { desk, left, viewer, turn } = fixture()
  await desk.show(id)
  turn(9)
  const listeners = () => viewer.eventBus.listenerCount('pagechanging')
  left.view.containerEl.offsetWidth = 0
  turn(10)
  assert.equal(desk.progress.get(id).page, 9)
  desk.progress.sync(desk.marks.leaves())
  assert.equal(listeners(), 0)
  left.view.containerEl.offsetWidth = 600
  desk.progress.sync([left])
  desk.progress.sync([left])
  assert.equal(listeners(), 1)
  turn(1)
  assert.equal(desk.progress.get(id).page, 1)
  desk.progress.clear()
  assert.equal(listeners(), 0)
})
