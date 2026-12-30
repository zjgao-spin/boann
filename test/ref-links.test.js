const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const source = fs.readFileSync(require.resolve('../main.js'), 'utf8')
const sandbox = {
  module: {},
  URL,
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
    '\nmodule.exports = referenceLinks;module.exports.urls=referenceURLs',
  sandbox,
)
const extract = (...args) =>
  Array.from(sandbox.module.exports(...args), (item) => [item.label, item.href])

test('An embedded URL belongs to the same citation and column only', () => {
  const rows = [{ left: 305, right: 545, y: 120, h: 9 }]
  const link = (x, y, id) => ({
    subtype: 'Link',
    rect: [x, y - 4, x + 55, y + 4],
    url: 'https://doi.org/10.1234/' + id,
  })
  const urls = sandbox.module.exports.urls(
    rows,
    [link(45, 116, 'wrong'), link(370, 116, 'correct'), link(370, 129, 'next')],
    { convertToViewportRectangle: (r) => r },
  )
  assert.deepEqual(extract('Paper', urls), [
    ['DOI', 'https://doi.org/10.1234/correct'],
  ])
})

test('DOI links keep balanced parentheses and remove prose punctuation', () => {
  for (const sample of [
    'See (doi: 10.1234/Example(42)).',
    'DOI 10.1234/Example(42)，',
    'https://dx.doi.org/10.1234%2FExample(42).',
  ])
    assert.deepEqual(extract(sample), [
      ['DOI', 'https://doi.org/10.1234/Example(42)'],
    ])
})

test('Join split DOI paths and ignore a following identifier on the next line', () => {
  for (const sample of [
    'doi:10.1234/\n   ART-123.',
    'https://doi.org/10.1234/ART-\n123.',
    '10.1234/ART-1\n23.',
    '10.1234/ART-123.\nPMID: 232323',
    '10.1234/AR\u00adT-123.',
  ])
    assert.equal(extract(sample)[0]?.[1], 'https://doi.org/10.1234/ART-123')
})

test('PDF annotations canonicalize DOI, PMID and arXiv without repeats or trackers', () => {
  assert.deepEqual(
    extract('arXiv:2310.12345v2, PMID: 12345678.', [
      'https://pubmed.ncbi.nlm.nih.gov/12345678/?utm_medium=link',
      'https://arxiv.org/pdf/2310.12345v2.pdf',
      'http://dx.doi.org/10.1000/hello.2024',
      'https://doi.org/10.1000/hello.2024?referrer=paper',
      'https://example.org/paper?id=12&utm_source=x&fbclid=a#section',
    ]),
    [
      ['DOI', 'https://doi.org/10.1000/hello.2024'],
      ['PubMed', 'https://pubmed.ncbi.nlm.nih.gov/12345678/'],
      ['arXiv', 'https://arxiv.org/abs/2310.12345v2'],
      ['Source', 'https://example.org/paper?id=12'],
    ],
  )
})

test('Legacy preprints, publisher DOI paths and PDF-only PubMed links', () => {
  assert.deepEqual(
    extract('arXiv:hep-th/9901001.', [
      'https://www.ncbi.nlm.nih.gov/pubmed/12345678/',
      'https://example.org/doi/abs/10.1234/study',
    ]).slice(0, 3),
    [
      ['DOI', 'https://doi.org/10.1234/study'],
      ['PubMed', 'https://pubmed.ncbi.nlm.nih.gov/12345678/'],
      ['arXiv', 'https://arxiv.org/abs/hep-th/9901001'],
    ],
  )
})

test('No links are fabricated from unsafe, malformed or missing identifiers', () => {
  assert.deepEqual(
    extract('Author. 2026. Sample study. 10.12/fragment. PMID: 0.', [
      'obsidian://open?vault=Other',
      'file:///tmp/file.pdf',
      'javascript:alert(1)',
      'http://example.org/paper',
      'https://user@doi.org/10.1234/text',
      'https://127.0.0.1/',
      'https://localhost/path',
      'https://example.local/test',
      'https://example.org:5432/path',
      'https://doi.org/%FF',
      'https://doi.org/10.4444/',
      'https://doi.org/10.1234/a\nb',
      null,
    ]),
    [],
  )
})
