const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

const sandbox = {
  module: {},
  require(name) {
    assert.equal(name, 'obsidian')
    return {
      Plugin: class {},
      PluginSettingTab: class {},
      SuggestModal: class {},
      Modal: class {},
      Notice: class {},
      setIcon() {},
    }
  },
}
vm.runInNewContext(
  fs.readFileSync(require.resolve('../main.js'), 'utf8') +
    '\nmodule.exports=ReferencePreview',
  sandbox,
)

function element() {
  return {
    isConnected: true,
    children: [],
    createDiv(opts) {
      return this.createEl('div', opts)
    },
    createEl(tag, opts) {
      const child = { ...element(), tag, ...opts }
      this.children.push(child)
      return child
    },
    setText(value) {
      this.text = value
    },
    setAttribute() {},
    empty() {
      this.children = []
    },
    remove() {
      this.isConnected = false
    },
  }
}

function fixture() {
  const pdf = {},
    file = {},
    doc = {}
  const containerEl = { ...element(), offsetWidth: 580 }
  const leaf = { view: { file, containerEl } }
  const calls = []
  const pane = {
    scrollTop: 4150,
    scrollLeft: 35,
    getBoundingClientRect: () => ({ top: 50, left: 120 }),
  }
  const viewer = {
    currentPageNumber: 6,
    pdfDocument: pdf,
    container: pane,
    scale: 1,
    getPageView(index) {
      return {
        div: {
          getBoundingClientRect: () => ({
            top: 50 + index * 800 * viewer.scale - pane.scrollTop,
            left: 120 - pane.scrollLeft,
            width: 600 * viewer.scale,
            height: 800 * viewer.scale,
          }),
        },
      }
    },
    scrollPageIntoView({ pageNumber, destArray }) {
      calls.push({ pageNumber, destArray })
      this.currentPageNumber = pageNumber
      pane.scrollTop = (pageNumber - 1) * 800 * this.scale
      pane.scrollLeft = 0
    },
  }
  const preview = new sandbox.module.exports({ viewer: () => viewer })
  const show = () =>
    (preview.active = {
      pdf,
      leaf,
      file,
      doc,
      sourcePage: viewer.currentPageNumber,
      el: element(),
    })
  return { preview, show, pane, viewer, calls, leaf }
}

test('Open page closes the card and Back restores the reading point after zoom', () => {
  const { preview, show, pane, viewer, calls } = fixture()
  const dest = [null, { name: 'XYZ' }, 60, 720, null]
  const card = show()
  preview.openPage(card, 12, dest)
  assert.equal(card.el.isConnected, false)
  assert.deepEqual(calls, [{ pageNumber: 12, destArray: dest }])
  const shortcut = preview.returnPoint.el
  const back = shortcut.children[0]
  assert.equal(back.text, 'Back to p. 6')
  viewer.scale = 2
  back.onclick()
  assert.equal(viewer.currentPageNumber, 6)
  assert.equal(pane.scrollTop, 8300)
  assert.equal(pane.scrollLeft, 70)
  assert.equal(shortcut.isConnected, false)
  assert.equal(preview.returnPoint, null)
})

test('Back restores scroll offsets if the source page is temporarily unrendered', () => {
  const { preview, show, pane, viewer } = fixture()
  preview.openPage(show(), 10)
  viewer.getPageView = () => undefined
  preview.returnPoint.el.children[0].onclick()
  assert.equal(pane.scrollTop, 4150)
  assert.equal(pane.scrollLeft, 35)
})

test('Closing a preview keeps the return shortcut until separately dismissed', () => {
  const { preview, show, calls } = fixture()
  preview.openPage(show(), 11)
  const el = preview.returnPoint.el
  show()
  preview.close()
  assert.equal(el.isConnected, true)
  el.children[1].onclick()
  preview.clearReturn()
  assert.equal(el.isConnected, false)
  assert.equal(calls.length, 1)
})

test('Only the latest jump can return, even if an old click arrives late', () => {
  const { preview, show, calls } = fixture()
  preview.openPage(show(), 9)
  const old = preview.returnPoint.el
  preview.openPage(show(), 12)
  const next = preview.returnPoint.el
  assert.equal(old.isConnected, false)
  old.children[0].onclick()
  old.children[1].onclick()
  assert.equal(next.isConnected, true)
  next.children[0].onclick()
  assert.deepEqual(
    calls.map((c) => c.pageNumber),
    [9, 12, 9],
  )
})

test('A replaced document, closed leaf, or hidden pane cannot receive a stale return', () => {
  for (const change of [
    ({ viewer }) => {
      viewer.pdfDocument = {}
    },
    ({ leaf }) => {
      leaf.view = null
    },
    ({ leaf }) => {
      leaf.view.containerEl.offsetWidth = 0
    },
  ]) {
    const f = fixture()
    f.preview.openPage(f.show(), 12)
    const el = f.preview.returnPoint.el
    change(f)
    f.preview.check()
    assert.equal(el.isConnected, false)
    el.children[0].onclick()
    assert.equal(f.calls.length, 1)
  }
})

test('Save takes only the selected reference and links back to the citing page', async () => {
  const { preview, show, calls } = fixture()
  const group = Object.assign(show(), {
    panel: element(),
    tabs: [element(), element()],
    nav: element(),
    label: element(),
    pageLabel: element(),
    members: [{ number: 3 }, { number: 8 }],
  })
  const writes = []
  preview.marks.saveReference = async (file, entry) => {
    assert.equal(file, group.file)
    writes.push({ ...entry })
    return true
  }
  const links = [{ label: 'DOI', href: 'https://doi.org/10.1234/example' }]
  preview.place = () => {}
  preview.findEntry = async (s) => ({
    page: 21,
    data: {},
    entry: { number: s.number, text: 'Study ' + s.number },
  })
  preview.entryLinks = async () => links
  const button = () =>
    group.children[0].footer.children.find((b) => b.text === 'Save')
  await preview.showGroup(group, 0)
  const first = button()
  await preview.showGroup(group, 1)
  await first.onclick()
  const selected = button()
  await Promise.all([selected.onclick(), selected.onclick()])
  assert.deepEqual(writes, [{ number: 8, text: 'Study 8', page: 6, links }])
  assert.equal(selected.text, 'Saved')
  assert.deepEqual(calls, [])
})
