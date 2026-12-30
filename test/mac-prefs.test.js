const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const vm = require('node:vm')

// Only fixtures in a unique temporary directory. Never inspect a real
// profile, start a process or modify an installed reader.
const source = require('node:fs').readFileSync(
  require.resolve('../main.js'),
  'utf8',
)
function load(probe) {
  const sandbox = {
    module: {},
    process: { platform: 'darwin' },
    require(id) {
      if (id === 'obsidian')
        return {
          Plugin: class {},
          Modal: class {},
          PluginSettingTab: class {},
          SuggestModal: class {},
        }
      if (id === 'child_process') return { execFile: probe }
      if (['crypto', 'fs', 'path'].includes(id)) return require(id)
      assert.fail('Unexpected module ' + id)
    },
  }
  vm.runInNewContext(
    source + '\nmodule.exports = {macReaderPreference,macZoteroRunning}',
    sandbox,
  )
  return sandbox.module.exports
}

const key = 'extensions.zotero.fileHandler.pdf'
const pref = (value) =>
  'user_pref("' + key + '", ' + JSON.stringify(value) + ');'
const keep =
  '// Mozilla User Preferences\r\nuser_pref("example", "retain");\r\n'
const reader = '/Applications/Boann Reader.app'
const profile =
  '[Profile0]\nName=default\nIsRelative=1\nPath=Profiles/a.default\nDefault=1\n'

async function setup(t, initial = keep) {
  const home = await fs.mkdtemp(
    path.join(require('node:os').tmpdir(), 'boann-prefs-'),
  )
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  const base = path.join(home, 'Library', 'Application Support', 'Zotero')
  const dir = path.join(base, 'Profiles', 'a.default')
  const ini = path.join(base, 'profiles.ini')
  const prefs = path.join(dir, 'prefs.js')
  const backup = path.join(dir, '.boann-pdf-reader.json')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(ini, profile)
  await fs.writeFile(prefs, initial)
  const { macReaderPreference } = load()
  const run = (mode, probe = () => false) =>
    macReaderPreference(mode, reader, home, probe)
  return {
    dir,
    ini,
    prefs,
    backup,
    run,
    read: () => fs.readFile(prefs, 'utf8'),
  }
}

test('Zotero process check distinguishes no matches from a failed check', async () => {
  const runner = (error) =>
    load((exe, args, options, cb) => {
      assert.equal(exe, '/usr/bin/pgrep')
      assert.deepEqual(Array.from(args), ['-x', '[Zz]otero'])
      cb(error)
    }).macZoteroRunning()
  assert.equal(await runner(null), true)
  assert.equal(await runner({ code: 1 }), false)
  await assert.rejects(runner({ code: 2 }), /Could not check/)
})

for (const original of [
  null,
  '',
  'system',
  '/Applications/A & B $& "Reader".app',
]) {
  test(
    'Switch and restore just the PDF handler (' +
      (original === null ? 'unset' : original || 'built-in') +
      ')',
    async (t) => {
      const initial = keep + (original == null ? '' : pref(original) + '\r\n')
      const f = await setup(t, initial)
      assert.equal(await f.run('connect'), 'connected')
      assert.equal(await f.run('connect'), 'connected')
      assert.equal((await f.read()).split(pref(reader)).length, 2)
      assert.deepEqual(JSON.parse(await fs.readFile(f.backup, 'utf8')), {
        reader,
        previous: original,
      })
      if (process.platform !== 'win32')
        assert.equal((await fs.stat(f.backup)).mode & 0o777, 0o600)
      const extra = 'user_pref("sample", true);\r\n'
      await fs.appendFile(f.prefs, extra)
      assert.equal(await f.run('restore'), 'restored')
      assert.equal(await f.read(), initial + extra)
      await assert.rejects(fs.stat(f.backup), { code: 'ENOENT' })
    },
  )
}

test('A changed handler is never overwritten on restore', async (t) => {
  const f = await setup(t)
  await f.run('connect')
  await fs.writeFile(f.prefs, keep + pref('system'))
  await assert.rejects(f.run('restore'), /newer choice/)
  assert.equal(await f.read(), keep + pref('system'))
})

test('Stop if Zotero opens or the preference file changes during setup', async (t) => {
  const f = await setup(t)
  let checks = 0
  await assert.rejects(
    f.run('connect', () => ++checks === 2),
    /Quit Zotero/,
  )
  assert.equal(await f.read(), keep)
  await assert.rejects(
    f.run('connect', async () => {
      if (++checks === 4) await fs.appendFile(f.prefs, '// concurrent edit')
      return false
    }),
    /changed during setup/,
  )
  assert.equal(await f.read(), keep + '// concurrent edit')
  assert.deepEqual(await fs.readdir(f.dir), ['prefs.js'])
})

test('Default profile must be local and unambiguous', async (t) => {
  const f = await setup(t)
  await fs.mkdir(path.join(f.dir, '..', 'b.default'))
  for (const bad of [
    profile.replace('a.default', '../a.default'),
    profile.replace('IsRelative=1', 'IsRelative=0'),
    profile + '[Install123]\nDefault=Profiles/b.default\n',
    profile.replace('Default=1', '') +
      '[Profile1]\nIsRelative=1\nPath=Profiles/b.default\n',
  ]) {
    await fs.writeFile(f.ini, bad)
    await assert.rejects(f.run('connect'), /single default/)
  }
  assert.equal(await f.read(), keep)
  await fs.writeFile(
    f.ini,
    '[Install123]\r\nDefault=Profiles/a.default\r\n' + profile,
  )
  assert.equal(await f.run('connect'), 'connected')
})

test('Conflicting user overrides and ambiguous preferences cause no writes', async (t) => {
  const f = await setup(t)
  for (const bad of [
    pref('a') + '\n' + pref('b'),
    pref('a').replace('"a"', 'true'),
  ]) {
    await fs.writeFile(f.prefs, bad)
    await assert.rejects(f.run('connect'), /ambiguous/)
    assert.equal(await f.read(), bad)
  }
  await fs.writeFile(f.prefs, keep)
  await fs.writeFile(path.join(f.dir, 'user.js'), pref('system'))
  await assert.rejects(f.run('connect'), /user\.js/)
  assert.equal(await f.read(), keep)
})
