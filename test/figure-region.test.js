const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const host = {
  module: {},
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
vm.runInNewContext(
  fs.readFileSync(require.resolve('../main.js'), 'utf8') +
    '\nmodule.exports = {figureRegion, referenceItems}',
  host,
)
const { figureRegion, referenceItems } = host.module.exports

const text = (x, y, w, str, h = 10) => ({ x, y, w, text: str, h })
const prose = (x, y, w = 245) =>
  text(x, y, w, 'The observation is only a fictional example.')
const region = (items, kind = 'Figure', number = '2', point) => {
  const rect = figureRegion(items, 600, 800, kind, number, point)
  if (rect) {
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0)
    assert.ok(rect.x + rect.width <= 600 && rect.y + rect.height <= 800)
  }
  return rect
}

test('A split figure label and wrapped caption share a crop with the chart, not the other column', () => {
  const items = [
    prose(35, 105),
    text(68, 167, 22, '0.5'),
    text(99, 216, 82, 'Temperature'),
    text(34, 255, 17, 'Fig.'),
    text(54, 255, 10, '2.'),
    text(67, 255, 206, 'Recorded measurements over'),
    text(34, 268, 174, 'the first ten days.'),
    prose(34, 292),
    prose(310, 255),
    prose(310, 268),
  ]
  const pdfItems = referenceItems(
    { convertToViewportPoint: (x, y) => [x, 800 - y] },
    items.map((t) => ({
      str: t.text,
      height: t.h,
      width: t.w,
      transform: [1, 0, 0, 1, t.x, 800 - t.y],
    })),
  )
  const rect = region(pdfItems)
  assert.equal(
    rect.caption,
    'Fig. 2. Recorded measurements over the first ten days.',
  )
  assert.ok(rect.y > 105 && rect.y < 155)
  assert.ok(rect.y + rect.height > 268 && rect.y + rect.height < 292)
  assert.ok(rect.x + rect.width <= 310)
})

test('The short final sentence of the preceding paragraph is outside the visual', () => {
  const rect = region([
    prose(35, 112, 520),
    text(35, 126, 178, 'A second sentence ends here.'),
    text(55, 210, 50, 'Inlet'),
    text(35, 384, 310, 'Figure 2. Example.'),
  ])
  assert.ok(rect.y > 126 && rect.y < 210)
})

test('Right-column tables include their cells, excluding the following paragraph', () => {
  const items = [
    prose(25, 204),
    text(315, 204, 223, 'TABLE IV. Model comparison'),
    text(315, 219, 44, 'Group'),
    text(423, 219, 52, 'Median'),
    text(315, 235, 42, 'Sample A'),
    text(423, 235, 35, '0.92'),
    text(315, 251, 42, 'Sample B'),
    text(423, 251, 35, '0.87'),
    prose(315, 273),
    prose(25, 273),
  ]
  const rect = region(items, 'Table', 'IV')
  assert.equal(rect.caption, 'TABLE IV. Model comparison')
  assert.ok(rect.x >= 290 && rect.y < 195)
  assert.ok(rect.y + rect.height > 251 && rect.y + rect.height < 273)
})

test('A wide caption can span columns and an explicit visual destination can refine its top', () => {
  const items = [
    prose(33, 85),
    prose(315, 85),
    text(35, 400, 510, 'Figure S1: Overview of the sample measurements.'),
    prose(33, 425),
    prose(315, 425),
  ]
  const rect = region(items, 'Figure', 'S1', { x: null, y: 140 })
  assert.ok(rect.x <= 35 && rect.x + rect.width >= 545)
  assert.ok(rect.y > 100 && rect.y <= 140)
  assert.ok(rect.y + rect.height < 425)
})

test('Exact numbers and caption prefixes matter, and uncertain pages do not trigger a crop', () => {
  for (const str of [
    'Fig. 20. Extra',
    'Fig. 2.1 Detail',
    'Figure 2 shows a trend.',
    'Figure 2(a) illustrates the effect.',
    'See Fig. 2.',
    'Table 2. Other',
    'Figures 2 and 3',
    'Fig. 2–4. Data',
    '图2中列出测试数据',
  ]) {
    assert.equal(region([text(25, 382, 245, str)]), null, str)
  }
  assert.equal(region([]), null)
  assert.equal(
    region([text(25, 382, 245, 'Figure 2. Caption')], 'Table', '2'),
    null,
  )
  assert.equal(
    region([
      prose(20, 368, 540),
      text(20, 380, 370, 'Figure 2. A sentence inside a paragraph.'),
      prose(20, 392, 540),
    ]),
    null,
  )
})

test('Matching labels in two columns need a destination to disambiguate them', () => {
  const items = [
    text(30, 360, 243, 'Figure 2. First study.'),
    text(315, 360, 243, 'Figure 2. Second study.'),
  ]
  assert.equal(region(items), null)
  assert.equal(
    region(items, 'Figure', '2', { x: 320, y: 127 }).caption,
    'Figure 2. Second study.',
  )
})

test('Chinese captions and equivalent full-width numerals are localized by their geometry', () => {
  assert.equal(
    region([text(40, 280, 180, '图２ 实验图像')]).caption,
    '图２ 实验图像',
  )
  const t = region(
    [
      text(45, 51, 130, '表 2 统计结果'),
      text(46, 80, 75, '观察组'),
      text(46, 94, 75, '对照组'),
    ],
    'Table',
    '2',
  )
  assert.ok(t.y < 43 && t.y + t.height > 94 && t.height < 120)
})

test('A top heading with space below includes the lower visual and stops before the body', () => {
  const rect = region([
    text(60, 58, 430, 'Fig. 2. Visual summary.'),
    text(85, 209, 60, 'Treatment'),
    prose(50, 321, 500),
  ])
  assert.ok(
    rect.y < 48 && rect.y + rect.height > 209 && rect.y + rect.height < 321,
  )
})

test('Narrow gutters keep an adjacent paragraph out of the caption', () => {
  const rect = region([
    text(35, 255, 260, 'Figure 2. Local example.'),
    prose(305, 255),
  ])
  assert.equal(rect.caption, 'Figure 2. Local example.')
  assert.ok(rect.x + rect.width <= 305)
})
