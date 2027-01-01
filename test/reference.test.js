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
    '\nmodule.exports={Marks,citationKey,resolveReference,referencePoint,referenceItems,referenceEntry,ReferencePreview,printedCitation,referenceMembers}',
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
  printedCitation,
  referenceMembers,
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

function printed(parts, x, href, y = 25) {
  let left = 0
  const spans = parts.map((part) => {
    const nodeValue = typeof part === 'string' ? part : part.text
    if (typeof part === 'object') left = part.left
    const firstChild = { nodeType: 3, nodeValue, left }
    left += nodeValue.length * 10
    return { firstChild }
  })
  const rect = (left, right) => ({
    left,
    right,
    top: 20,
    bottom: 32,
    width: right - left,
    height: 12,
  })
  const doc = {
    createTreeWalker: () => ({ nextNode: () => spans.shift()?.firstChild }),
    createRange: () => ({
      setStart(node, offset) {
        this.left = node.left + offset * 10
      },
      setEnd(node, offset) {
        this.right = node.left + offset * 10
      },
      getBoundingClientRect() {
        return rect(this.left, this.right)
      },
    }),
  }
  const page = { querySelector: () => spans }
  const link = href ? { getBoundingClientRect: () => rect(x - 2, x + 2) } : null
  const numbers = printedCitation(
    doc,
    page,
    { clientX: x, clientY: y },
    link,
    citationKey(href),
  )
  return numbers && Array.from(numbers)
}

test('A plain citation requires a click inside the printed brackets', () => {
  const text = ['A sample [12] next to [13].']
  assert.deepEqual(printed(text, 108), [12])
  assert.equal(printed(text, 132), null)
  assert.equal(printed(text, 108, null, 8), null)
  assert.deepEqual(printed(text, 235), [13])
})

test('A split text layer, the last digit, and the middle of a range open the full list', () => {
  const parts = ['See [', '12', ', ', '14', '–', '16', '] and [17]']
  for (const x of [45, 65, 85, 115, 125, 135])
    assert.deepEqual(printed(parts, x), [12, 14, 15, 16])
  assert.deepEqual(printed(parts, 115, '#bib-0016'), [12, 14, 15, 16])
  assert.deepEqual(printed(parts, 115, '#anonymous'), [12, 14, 15, 16])
  assert.equal(printed(parts, 155), null)
})
test('A publisher linking only one superscript can expose a whole group without treating measurements as citations', () => {
  const parts = ['Results.', '3–5', ' Text.', '28,33,34']
  assert.deepEqual(printed(parts, 105, '#article-bib-0003'), [3, 4, 5])
  assert.deepEqual(printed(parts, 205, '#article-bib-0028'), [28, 33, 34])
  assert.equal(printed(parts, 105), null)
  assert.equal(printed(parts, 105, '#fig-0003'), null)
  assert.equal(printed(parts, 105, '#article-bib-0006'), null)
})
test('Do not append a distant section heading to a range, even if PDF search splits a digit', () => {
  const parts = ['Text.', '37–3', '9', { text: '2.1 Results', left: 400 }]
  assert.deepEqual(printed(parts, 95, '#bib-0037'), [37, 38, 39])
})
test('Intermediate links preserve zero padding and never share a different entry’s annotation', () => {
  const link = {}
  const members = referenceMembers(
    [8, 9, 10],
    citationKey('#work-bib-0010'),
    link,
  )
  assert.deepEqual(
    Array.from(members, (m) => m.name),
    ['work-bib-0008', 'work-bib-0009', 'work-bib-0010'],
  )
  assert.deepEqual(
    Array.from(members, (m) => m.link),
    [undefined, undefined, link],
  )
  assert.equal(
    referenceMembers([1, 10], citationKey('#CR10'), link)[0].name,
    'CR1',
  )
  for (const m of referenceMembers([8, 9], citationKey('#cite.Jones'), link)) {
    assert.equal(m.link, undefined)
    assert.equal(m.name, undefined)
  }
})

test('Group members share one page read, isolate misses, and navigate only on an explicit click', async () => {
  let reads = 0,
    actions = []
  const items = [1, 2, 3, 4].map((n) => ({
    str: '[' + n + '] A sample reference entry ' + n + '.',
    height: 10,
    width: 150,
    transform: [10, 0, 0, 10, 30, 700 - n * 30],
  }))
  const pdf = {
    numPages: 1,
    async getPage() {
      reads++
      return {
        getViewport: () => ({
          ...viewport,
          convertToPdfPoint: (x, y) => [x, 800 - y],
        }),
        getTextContent: async () => ({ items }),
      }
    },
  }
  const file = {},
    leaf = { view: { file, containerEl: { offsetWidth: 500 } } }
  const preview = new ReferencePreview({
    viewer: () => ({
      pdfDocument: pdf,
      scrollPageIntoView: (args) => actions.push(args),
    }),
  })
  preview.place = () => {}
  const group = {
    pdf,
    file,
    leaf,
    sourcePage: 1,
    el: { remove() {} },
    children: [],
    pages: new Map(),
  }
  preview.active = group
  const elem = () => ({
    buttons: [],
    empty() {},
    setText(t) {
      this.text = t
    },
    createEl(tag, opts) {
      const btn = { ...opts, setAttribute() {} }
      this.buttons.push(btn)
      return btn
    },
  })
  for (const number of [1, 99, 3]) {
    group.children.push({
      pdf,
      file,
      leaf,
      sourcePage: 1,
      number,
      group,
      pageLabel: elem(),
      body: elem(),
      footer: elem(),
    })
  }
  await Promise.all(group.children.map((c) => preview.load(c)))
  const [first, missing, third] = group.children
  assert.equal(reads, 1)
  assert.deepEqual(actions, [])
  assert.equal(first.body.text, 'A sample reference entry 1.')
  assert.match(missing.body.text, /No match/)
  assert.equal(missing.footer.buttons.length, 0)
  assert.equal(third.body.text, 'A sample reference entry 3.')
  assert.deepEqual(
    third.footer.buttons.map((b) => b.text),
    ['Open page', 'Copy reference', 'Save'],
  )
  third.footer.buttons[0].onclick()
  assert.equal(actions.length, 1)
  assert.equal(actions[0].destArray[3], 630)
  assert.equal(preview.active, null)
})

test('Number selection mounts one entry, retires pending previews and keeps the main PDF stationary', async () => {
  const pdf = {},
    file = {},
    leaf = { view: { file, containerEl: { offsetWidth: 480 } } }
  const preview = new ReferencePreview({ viewer: () => ({ pdfDocument: pdf }) })
  const elem = () => ({
    empty() {},
    setText(t) {
      this.text = t
    },
    remove() {},
    setAttribute(k, v) {
      this[k] = v
    },
  })
  const s = {
    pdf,
    leaf,
    file,
    el: elem(),
    nav: elem(),
    panel: elem(),
    label: elem(),
    pageLabel: elem(),
    members: referenceMembers([1, 2, 3, 4, 5, 6, 7], null, null),
    tabs: Array.from({ length: 7 }, elem),
  }
  let cancelled = 0
  preview.active = s
  preview.showEntry = (child) => {
    child.task = {
      cancel() {
        cancelled++
      },
    }
  }
  await preview.showGroup(s, 4)
  assert.equal(s.children.length, 1)
  assert.equal(s.label.text, 'Reference 5')
  assert.equal(s.tabs[4]['aria-pressed'], 'true')
  const old = s.children[0]
  assert.equal(preview.current(old), true)
  await preview.showGroup(s, 6)
  assert.equal(preview.current(old), false)
  assert.equal(s.tabs[4]['aria-pressed'], 'false')
  assert.equal(s.label.text, 'Reference 7')
  assert.equal(s.children.length, 1)
  assert.equal(s.children[0].number, 7)
  assert.equal(cancelled, 1)
  await preview.showGroup(s, 6)
  assert.equal(cancelled, 1)
  preview.close()
  assert.equal(cancelled, 2)
})

test('A margin link with an unreliable vertical position resolves by its printed label in the right column', () => {
  const make = (x, y, text) => ({
    x,
    y,
    h: 8,
    w: 200,
    text,
    number: Number(text.match(/^\[(\d+)\]/)?.[1]) || null,
  })
  const items = [
    make(540, 40, '225'),
    make(42, 73, 'Materials and methods unrelated to the reference.'),
    make(305, 73, '[4] An isolated research paper.'),
    make(319, 82, 'Details. 2025.'),
    make(305, 100, '[5] Another publication.'),
  ]
  items[0].number = 225
  items[2].w = 246
  const result = referenceEntry(items, { x: 0, y: 52 }, 4, 594)
  assert.equal(result.text, 'An isolated research paper. Details. 2025.')
  assert.equal(result.x, 305)
})
test('A column or page continuation joins the same entry without headers, footers or the next label', () => {
  const part = (x, y, text, number = null) => ({
    x,
    y,
    h: 9,
    w: 180,
    text,
    number,
  })
  const left = [
    part(40, 674, '[8] First research paper.', 8),
    part(40, 714, '[9] A report on', 9),
    part(54, 725, 'forests and'),
    part(40, 773, 'Unrelated page footer'),
  ]
  const continued = (x) => [
    part(x, 28, 'Journal header'),
    part(x + 14, 58, 'their wildlife. 2023.'),
    part(x, 69, '[10] A different entry.', 10),
  ]
  const page = referenceEntry(
    left,
    { x: 0, y: 700 },
    9,
    600,
    { items: continued(40), vp: viewport },
    800,
  )
  assert.equal(page.text, 'A report on forests and their wildlife. 2023.')
  assert.equal(page.lines.at(-1).nextPage, true)
  const column = referenceEntry(left.concat(continued(316)), null, 9, 600)
  assert.equal(column.text, page.text)
  assert.equal(column.lines.at(-1).nextPage, false)
})
test('A complete final reference is isolated above a section break and an unfinished one stays uncopyable', () => {
  const part = (y, text, number = null) => ({
    x: 40,
    y,
    h: 9,
    w: 180,
    text,
    number,
  })
  const items = [
    part(501, '[24] A prior paper.', 24),
    part(533, '[25] A complete research paper.', 25),
    part(581, 'Appendix starts here.'),
  ]
  assert.equal(
    referenceEntry(items, null, 25, 600).text,
    'A complete research paper.',
  )
  items[1].text = '[25] A partial study of'
  assert.equal(referenceEntry(items, null, 25, 600).text, undefined)
})
test('Split brackets and a conflicting destination suffix use the printed citation', () => {
  const items = referenceItems(
    viewport,
    ['[', '1', ']', 'A single publication.', '[2] Another publication.'].map(
      (str, i) => ({
        str,
        width: [3, 4, 3, 150, 180][i],
        height: 9,
        transform: [9, 0, 0, 9, [42, 45, 49, 56, 42][i], i === 4 ? 570 : 600],
      }),
    ),
  )
  assert.equal(
    referenceEntry(items, { x: 0, y: 180 }, 1, 600).text,
    'A single publication.',
  )
  assert.deepEqual(printed(['[12–14]'], 45, '#ref-0034'), [12, 13, 14])
  assert.ok(
    referenceMembers([12, 13, 14], citationKey('#ref-0034'), {}).every(
      (m) => !m.name,
    ),
  )
})
test('An uncertain entry waits for View source before requesting even one canvas', async () => {
  const pdf = {},
    file = {},
    leaf = { view: { file, containerEl: { offsetWidth: 480 } } }
  const preview = new ReferencePreview({ viewer: () => ({ pdfDocument: pdf }) })
  const buttons = []
  const el = {
    setText() {},
    empty() {},
    createEl(_, opts) {
      const btn = { ...opts, remove() {} }
      buttons.push(btn)
      return btn
    },
  }
  const s = { pdf, file, leaf, label: el, pageLabel: el, body: el, footer: el }
  preview.active = s
  preview.place = () => {}
  preview.findEntry = async () => ({
    page: 2,
    entry: { x: 40, y: 90, number: 3 },
    data: { vp: {}, target: {} },
  })
  let draws = 0
  preview.pagePreview = async () => {
    draws++
  }
  await preview.load(s)
  assert.equal(draws, 0)
  assert.deepEqual(
    buttons.map((b) => b.text),
    ['Open page', 'View source'],
  )
  await buttons[1].onclick()
  assert.equal(draws, 1)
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
