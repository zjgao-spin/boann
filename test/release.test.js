const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const manifest = require('../manifest.json')
const versions = require('../versions.json')
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

// The repository moved, but installed vaults and older launchers use the
// original ID. Keep these separate when changing the name or release links.
const repository = 'zjgao-spin/boann'
const guides = ['README.md', 'USER_GUIDE.md']

test('Community links and the Windows launcher use the installed plugin ID', () => {
  assert.equal(manifest.id, 'foliolark-papers')
  const launcher = read('windows/Reader.cs')
  assert.ok(launcher.includes('obsidian://' + manifest.id + '?vault='))
  for (const file of guides) {
    const guide = read(file)
    assert.ok(
      guide.includes(
        'https://community.obsidian.md/plugins/' + manifest.id + ')',
      ),
      file,
    )
    assert.ok(
      guide.includes('.obsidian/plugins/' + manifest.id + '/annotations/'),
      file,
    )
  }
})

test('Download links and release counters use the current GitHub repository', () => {
  for (const file of guides) {
    const guide = read(file)
    assert.ok(
      guide.includes('https://github.com/' + repository + '/releases/latest)'),
      file,
    )
    assert.ok(!guide.includes('github.com/zjgao-spin/foliolark-papers/'), file)
  }
  assert.ok(
    read('tools/downloads.py').includes(
      'https://api.github.com/repos/' + repository + '/releases"',
    ),
  )
})

test('The current release has a matching minimum Obsidian version', () => {
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.match(manifest.minAppVersion, /^\d+\.\d+\.\d+$/)
  assert.equal(versions[manifest.version], manifest.minAppVersion)
})
