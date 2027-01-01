const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const sandbox = {
  module: {},
  require: () => ({
    Plugin: class {},
    PluginSettingTab: class {},
    Modal: class {},
    SuggestModal: class {},
  }),
}
vm.runInNewContext(
  fs.readFileSync(require.resolve('../main.js'), 'utf8') +
    '\nmodule.exports={ReferencePreview,figureKey}',
  sandbox,
)
const { ReferencePreview, figureKey } = sandbox.module.exports

function click(parts, x, options = {}) {
  let index = 0,
    pos = 0,
    blocked = 0,
    shown
  const nodes = parts.map((str) => {
    const node = { nodeValue: str, left: pos }
    pos += str.length * 10 + (options.gap || 0)
    return node
  })
  const doc = {
    getSelection: () => ({ isCollapsed: !options.selection }),
    createTreeWalker: () => ({ nextNode: () => nodes[index++] }),
    createRange: () => ({
      setStart(n, i) {
        this.left = n.left + 10 * i
      },
      setEnd(n, i) {
        this.right = n.left + 10 * i
      },
      getBoundingClientRect() {
        return {
          top: 0,
          bottom: 10,
          left: this.left,
          right: this.right,
          width: this.right - this.left,
          height: 10,
        }
      },
    }),
  }
  const page = { dataset: { pageNumber: '4' }, querySelector: () => ({}) }
  const link = options.href
    ? {
        getAttribute: () => options.href,
        getBoundingClientRect: () => ({
          top: 0,
          bottom: 10,
          left: x - 3,
          right: x + 3,
          width: 6,
          height: 10,
        }),
      }
    : null
  const leaf = { view: { containerEl: { contains: () => true }, file: {} } }
  const preview = new ReferencePreview({
    p: { settings: { referencePreview: !options.off } },
    leaves: () => [leaf],
    viewer: () => ({ pdfDocument: {} }),
  })
  preview.show = (s) => {
    shown = s
  }
  preview.handle(
    {
      target: {
        closest: (q) =>
          q.startsWith('.annotationLayer')
            ? link
            : q.startsWith('.page')
              ? page
              : {},
      },
      clientX: x,
      clientY: 5,
      button: 0,
      ctrlKey: options.ctrl,
      preventDefault() {
        blocked++
      },
      stopImmediatePropagation() {
        blocked++
      },
    },
    doc,
  )
  assert.equal(blocked, shown ? 2 : 0)
  return shown
}

test('Figure hits follow the printed glyphs across PDF text spans and select only the intended item', () => {
  const parts = ['See Fig', '. ', '2 and Table IV.']
  assert.equal(click(parts, 93).figure.number, '2')
  assert.equal(click(parts, 45).figure.kind, 'Figure')
  assert.equal(click(parts, 160).figure.kind, 'Table')
  assert.equal(click(parts, 205).figure.number, 'IV')
  assert.equal(click(parts, 115), undefined)
  assert.equal(click(['如圖２所示'], 24).figure.number, '2')
  assert.equal(click(['表 S1'], 24).figure.kind, 'Table')
  assert.equal(click(['Figure 3.2'], 84).figure.number, '3.2')
  assert.equal(click(['Fig. 2a'], 64).figure.number, '2')
  assert.equal(click(['See Fig. ', '2'], 55, { gap: 180 }), undefined)
})

test('Only internal links and deliberate clicks can show a visual', () => {
  const text = ['See Figure 12 here']
  for (const opts of [
    { off: true },
    { selection: true },
    { ctrl: true },
    { href: 'https://example.org/#fig.12' },
    { href: '#sec.12' },
  ])
    assert.equal(click(text, 60, opts), undefined)
  assert.equal(
    click(['2'], 4, { href: '#article-fig-0002' }).figure.number,
    '2',
  )
  assert.equal(click(['2'], 4, { href: '#Table.2' }).figure.kind, 'Table')
  assert.equal(click(text, 60, { href: '#%5B3%2CXYZ%5D' }).sourcePage, 4)
  assert.equal(click(['configure 2'], 65), undefined)
  assert.equal(figureKey('#tab%2ES2').number, 'S2')
  assert.equal(figureKey('#section.3'), undefined)
  assert.equal(figureKey('#bib-12'), undefined)
  assert.equal(figureKey('#%XX'), undefined)
})

test('An unresolved or cancelled search is bounded and never draws a full page', async () => {
  const preview = new ReferencePreview({})
  const pages = []
  const s = {
    pdf: { numPages: 300 },
    figure: { kind: 'Figure', number: '5' },
    sourcePage: 80,
  }
  preview.current = () => true
  preview.readPage = async (_, page) => {
    pages.push(page)
    return {
      items: [],
      vp: { width: 612, height: 792 },
      target: { render: () => assert.fail('unrequested render') },
    }
  }
  const result = await preview.findFigure(s, {
    page: 42,
    dest: [41, { name: 'Fit' }],
  })
  assert.equal(result.page, 42)
  assert.equal(pages[0], 42)
  assert.equal(new Set(pages).size, pages.length)
  assert.ok(pages.length <= 18)
  pages.length = 0
  preview.current = () => !pages.length
  assert.equal(await preview.findFigure(s, null), undefined)
  assert.equal(pages.length, 1)
})

test('The preview renders a capped independent crop and toggles local zoom without scrolling the PDF', async () => {
  const preview = new ReferencePreview({})
  let render,
    enabled = false
  const canvas = { getContext: () => ({}), clientWidth: 900, clientHeight: 800 }
  const box = {
    createEl: () => canvas,
    clientWidth: 400,
    clientHeight: 320,
    classList: { toggle: (_, on) => (enabled = on) },
  }
  const zoom = { setText() {}, setAttribute() {} }
  const s = {
    body: { empty() {}, createDiv: () => box },
    footer: { createEl: () => zoom },
  }
  preview.current = () => true
  preview.place = () => {}
  const page = {
    getViewport: ({ scale }) => ({ scale }),
    render: (opts) => {
      render = opts
      return { promise: Promise.resolve() }
    },
  }
  await preview.drawFigure(s, page, {
    x: 80,
    y: 120,
    width: 300,
    height: 250,
    caption: 'Figure 1. Example',
  })
  assert.deepEqual([canvas.width, canvas.height], [1200, 1000])
  assert.deepEqual(Array.from(render.transform), [1, 0, 0, 1, -320, -480])
  assert.equal(render.annotationMode, 0)
  assert.equal(render.intent, 'display')
  zoom.onclick()
  assert.equal(enabled, true)
  assert.equal(box.scrollLeft, 250)
  canvas.onclick({ offsetX: 10, offsetY: 15 })
  assert.equal(enabled, false)
  s.doc = { hidden: true }
  await preview.drawFigure(s, page, {
    x: 0,
    y: 0,
    width: 20000,
    height: 40000,
    caption: 'Table 1',
  })
  assert.ok(canvas.width <= 2400 && canvas.height <= 2400)
  assert.equal(render.intent, 'print')
})
