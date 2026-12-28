const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

// Keep references local. The mock PDF document only exposes read operations.
const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const sandbox = {
  module: {},
  require(id) {
    assert.equal(id, 'obsidian')
    return {
      Plugin: class {},
      PluginSettingTab: class {},
      Notice: class {},
      Modal: class {},
      SuggestModal: class {},
    }
  },
}
vm.runInNewContext(
  source +
    '\nmodule.exports={Marks,citationKey,resolveReference,referencePoint,referenceItems,referenceEntry,ReferencePreview,bracketAt}',
  sandbox,
)
const {
  Marks,
  citationKey,
  resolveReference,
  referencePoint,
  referenceItems,
  referenceEntry,
  ReferencePreview,
  bracketAt,
} = sandbox.module.exports

test('Citation fragments preserve PDF destination names and extract bibliography numbers', () => {
  for (const name of [
    'SomePrefix-bib-0012',
    'CR12',
    'R12',
    'ref-12',
    'bib12',
    'B12',
    'bb0012',
  ]) {
    const key = citationKey('#' + name)
    assert.equal(key?.name, name)
    assert.equal(key.number, 12)
  }
  const named = citationKey('#cite.Wu2025')
  assert.equal(named?.name, 'cite.Wu2025')
  assert.equal(named.number, null)
  assert.equal(citationKey('#cite%2EWu2025').name, named.name)
})

test('Figures, sections, page links and external URLs keep their normal behavior', () => {
  for (const href of [
    '',
    '#',
    '#cite.%ZZ',
    '#fig-12',
    '#sec.1',
    '#page=12',
    'https://example.org/paper#bib12',
    'https://example.org/#cite.Wu2025',
  ]) {
    assert.equal(citationKey(href), null, href)
  }
})

test('Named references resolve PDF object references and preserve their page coordinates', async () => {
  const ref = { num: 82, gen: 0 }
  const target = [ref, { name: 'XYZ' }, 36, 420, null]
  const pdf = {
    numPages: 9,
    async getDestination(name) {
      assert.equal(name, 'SomePrefix-bib-0012')
      return target
    },
    async getPageIndex(pageRef) {
      assert.deepEqual(pageRef, ref)
      return 7
    },
  }
  const key = citationKey('#SomePrefix-bib-0012')
  const resolved = await resolveReference(pdf, key.name)
  assert.equal(resolved.page, 8)
  assert.deepEqual(resolved.dest, target)
})

test('Explicit PDF destinations use zero-based page indexes, including both endpoints', async () => {
  const pdf = { numPages: 5 }
  for (const index of [0, 4]) {
    const target = [index, { name: 'FitH' }, 370]
    const resolved = await resolveReference(pdf, target)
    assert.equal(resolved.page, index + 1)
    assert.deepEqual(resolved.dest, target)
  }
})

test('Invalid destinations do not silently default to the first or last page', async () => {
  const pdf = {
    numPages: 5,
    getDestination: async () => null,
    getPageIndex: async () => 5,
  }
  await assert.rejects(resolveReference(pdf, 'missing'))
  await assert.rejects(resolveReference(pdf, []))
  for (const index of [-1, 1.5, 5, { num: 50, gen: 0 }]) {
    await assert.rejects(resolveReference(pdf, [index, { name: 'Fit' }]))
  }
})

const viewport = {
  width: 600,
  convertToViewportPoint: (x, y) => [x, 800 - y],
}

test('Reference coordinates respect destination type and PDF viewport orientation', () => {
  const point = (name, ...args) =>
    referencePoint(viewport, [1, { name }, ...args])
  assert.deepEqual({ ...point('XYZ', 30, 610, null) }, { x: 30, y: 190 })
  assert.deepEqual({ ...point('FitH', 630) }, { x: null, y: 170 })
  assert.deepEqual({ ...point('FitR', 40, 550, 275, 650) }, { x: 40, y: 150 })
  assert.equal(point('Fit'), null)
})

test('Reference excerpts stay in one column and fall back when the next boundary is unknown', () => {
  const item = (x, y, str, width) => ({
    str,
    width,
    height: 10,
    transform: [10, 0, 0, 10, x, y],
  })
  const items = referenceItems(viewport, [
    item(30, 610, '[12]', 16),
    item(52, 610, 'Wu. Survey of meadow birds.', 140),
    item(52, 596, 'Field notes, 2025.', 89),
    item(30, 575, '[13] Another publication.', 155),
    item(320, 610, '[23] A different column.', 112),
    item(320, 596, 'Other authors, 2024.', 90),
  ])
  const here = { x: 30, y: 190 }
  const citation = referenceEntry(items, here, 12, viewport.width)
  assert.equal(citation.text, 'Wu. Survey of meadow birds. Field notes, 2025.')
  const last = referenceEntry(items, { x: 30, y: 225 }, 13, viewport.width)
  assert.equal(last?.number, 13)
  assert.equal(last.text, undefined)
  assert.equal(referenceEntry(items, here, 23, viewport.width), null)
})

test('Opacity changes immediately reach existing highlights in all windows', () => {
  const marks = Object.create(Marks.prototype)
  assert.equal(marks.opacity(), 0.22)
  const values = new Map()
  const layer = (name) => ({
    style: {
      setProperty(key, value) {
        assert.equal(key, '--boann-opacity')
        values.set(name, value)
      },
    },
  })
  const doc = (...layers) => ({
    querySelectorAll(selector) {
      assert.equal(selector, '.zs-layer')
      return layers
    },
  })
  marks.docs = new Set([
    doc(layer('page 1'), layer('page 2')),
    doc(layer('popout')),
    doc(),
  ])
  marks.p = { settings: {} }
  for (const value of [22, 10, 60, 36]) {
    marks.p.settings.opacity = value
    marks.applyOpacity()
    assert.equal(marks.opacity(), value / 100)
    for (const name of ['page 1', 'page 2', 'popout'])
      assert.equal(values.get(name), String(value / 100))
  }
})

test('Click interception is restricted to unmodified reference links in a managed PDF', () => {
  const doc = { getSelection: () => ({ isCollapsed: true }) }
  const page = { dataset: { pageNumber: '2' } }
  const pdf = {}
  let inside = true,
    previews = 0
  const leaf = {
    view: {
      containerEl: { contains: (node) => inside && node === page },
      file: {},
    },
  }
  const marks = {
    p: { settings: { referencePreview: true } },
    viewer: () => ({ pdfDocument: pdf }),
    leaves: () => [leaf],
  }
  const preview = new ReferencePreview(marks)
  preview.show = (s) => {
    assert.equal(s.pdf, pdf)
    assert.equal(s.sourcePage, 2)
    assert.equal(s.number, 12)
    previews++
  }
  const run = (href, changes = {}) => {
    const link = {
      getAttribute: () => href,
      getBoundingClientRect: () => ({ width: 0 }),
    }
    let blocked = 0
    preview.handle(
      {
        button: 0,
        detail: 1,
        target: {
          closest: (selector) =>
            selector.startsWith('.annotationLayer')
              ? link
              : selector.startsWith('.page')
                ? page
                : null,
        },
        preventDefault: () => blocked++,
        stopImmediatePropagation: () => blocked++,
        ...changes,
      },
      doc,
    )
    return blocked
  }
  const ref = '#article-bib-0012'
  assert.equal(run(ref), 2)
  assert.equal(run(ref, { detail: 2 }), 2)
  for (const change of [
    { button: 2 },
    { metaKey: true },
    { ctrlKey: true },
    { altKey: true },
    { shiftKey: true },
    { defaultPrevented: true },
  ])
    assert.equal(run(ref, change), 0)
  assert.equal(run('https://example.org/#bib-0012'), 0)
  assert.equal(run('#fig-0012'), 0)
  inside = false
  assert.equal(run(ref), 0)
  inside = true
  marks.p.settings.referencePreview = false
  assert.equal(run(ref), 0)
  assert.equal(previews, 2)
})

test('A plain citation requires a click inside the printed brackets', () => {
  const node = { nodeType: 3, nodeValue: 'A sample [12] next to [13].' }
  const layer = { contains: (n) => n === node }
  const doc = {
    caretPositionFromPoint: () => ({ offsetNode: node, offset: 10 }),
    createRange: () => ({
      setStart() {},
      setEnd() {},
      getBoundingClientRect: () => ({
        left: 100,
        right: 122,
        top: 20,
        bottom: 32,
      }),
    }),
  }
  assert.equal(bracketAt(doc, { clientX: 108, clientY: 30 }, layer), 12)
  assert.equal(bracketAt(doc, { clientX: 132, clientY: 30 }, layer), null)
  assert.equal(
    bracketAt(doc, { clientX: 108, clientY: 30 }, { contains: () => false }),
    null,
  )
})

test('Closing a pending preview or changing the PDF cancels further work and never scrolls the reader', async () => {
  let finish,
    pages = 0,
    closed = 0,
    tasks = 0
  const pdf = {
    numPages: 10,
    getDestination: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    getPage: () => {
      pages++
    },
  }
  const file = {}
  const leaf = { view: { file, containerEl: { offsetWidth: 600 } } }
  const viewer = {
    pdfDocument: pdf,
    scrollPageIntoView() {
      assert.fail('Unexpected navigation')
    },
  }
  const preview = new ReferencePreview({ viewer: () => viewer })
  const s = {
    file,
    leaf,
    pdf,
    link: {},
    name: 'cite.Test',
    el: {
      remove() {
        closed++
      },
    },
    task: {
      cancel() {
        tasks++
      },
    },
  }
  preview.active = s
  const pending = preview.load(s)
  leaf.view.file = {}
  preview.check()
  finish([9, { name: 'XYZ' }, 20, 30, null])
  await pending
  assert.equal(preview.active, null)
  assert.deepEqual([closed, tasks, pages], [1, 1, 0])
})
