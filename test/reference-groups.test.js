const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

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
vm.runInNewContext(source + '\nmodule.exports = citationGroups', sandbox)

function groups(text, ...args) {
  // Copy across VM realms and check offsets against the original PDF text.
  return Array.from(sandbox.module.exports(text, ...args), (group) => ({
    index: group.index,
    end: group.end,
    numbers: Array.from(group.numbers),
  }))
}

test('A citation list expands numbered ranges without changing the printed order', () => {
  for (const [text, numbers] of [
    ['[12, 15]', [12, 15]],
    ['[12–15]', [12, 13, 14, 15]],
    ['[1, 3–5]', [1, 3, 4, 5]],
    ['[12, 14-16; 8]', [12, 14, 15, 16, 8]],
    ['[8, 3–5, 4, 8, 5–7]', [8, 3, 4, 5, 6, 7]],
  ]) {
    assert.deepEqual(
      groups(text),
      [{ index: 0, end: text.length, numbers }],
      text,
    )
  }
})

test('Adjacent and separately bracketed references form one clickable group', () => {
  for (const [text, numbers] of [
    ['[12][13]', [12, 13]],
    ['[1], [3]', [1, 3]],
    ['[1]–[4]', [1, 2, 3, 4]],
  ]) {
    assert.deepEqual(
      groups(text),
      [{ index: 0, end: text.length, numbers }],
      text,
    )
  }
})

test('Full-width punctuation and nonbreaking spaces retain the original offsets', () => {
  const prefix = '实验结果 '
  const printed = '［2，\u00a04、7；9–11］'
  assert.deepEqual(groups(prefix + printed + '。'), [
    {
      index: prefix.length,
      end: prefix.length + printed.length,
      numbers: [2, 4, 7, 9, 10, 11],
    },
  ])
})

test('Prose separates groups and each single citation still has its own hit area', () => {
  const text = 'See [2] and [8, 9] versus [2].'
  assert.deepEqual(groups(text), [
    { index: 4, end: 7, numbers: [2] },
    { index: 12, end: 18, numbers: [8, 9] },
    { index: 26, end: 29, numbers: [2] },
  ])
})

test('Bare superscript lists and singles require the linked citation mode', () => {
  for (const [text, numbers] of [
    ['3,5–7', [3, 5, 6, 7]],
    ['12', [12]],
  ]) {
    assert.deepEqual(groups(text), [])
    assert.deepEqual(groups(text, true), [
      { index: 0, end: text.length, numbers },
    ])
  }
})

test('Ordinary numbers, incomplete brackets and invalid labels do not trigger previews', () => {
  for (const text of [
    'In 2025, 12 of 14 samples',
    'Figure 3, 5–7',
    '[12, 14',
    '12, 14]',
    '[Fig. 2]',
    '[0]',
    '[12345]',
  ])
    assert.deepEqual(groups(text), [], text)
})

test('Unreasonably large ranges cannot trigger hundreds of reference lookups', () => {
  for (const text of ['[1–9999]', '[1-101]']) {
    const numbers = groups(text).flatMap((group) => group.numbers)
    assert.ok(numbers.length <= 100, text)
  }
})
