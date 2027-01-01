const {
  Plugin,
  PluginSettingTab,
  Menu,
  Notice,
  SuggestModal,
  Modal,
} = require('obsidian')
const folder = '02 Literature/Zotero'
const attachmentName = (a) => (a.filename || a.path || '').split(/[\\/]/).pop()
const paperID = (key) => hash('zotero:library:' + key)
const diskID = (path) =>
  hash(process.platform === 'win32' ? path.toUpperCase() : path)
const cleanTitle = (name) =>
  name
    .replace(/\.pdf$/i, '')
    .replace(/[\x00-\x1f<>:"/\\|?*#%^[\]]/g, ' ')
    .trim() || 'Paper'

// The reader is a separate macOS document app. Script Editor lets the user
// review and run its export. Boann never executes downloaded code.
const isMac = () =>
  typeof process !== 'undefined' && process.platform === 'darwin'
function macTarget(app) {
  const vault = /^[a-f0-9]{16}$/i.test(app.appId)
    ? app.appId
    : app.vault.getName()
  const id = hash('mac-reader:' + vault)
  const home = require('os').homedir()
  const path = require('path')
  return {
    url: 'obsidian://foliolark-papers?vault=' + encodeURIComponent(vault),
    reader: path.join(home, 'Applications', 'Boann Reader ' + id + '.app'),
    inbox: path.join(home, 'Library', 'Caches', 'Boann', id),
  }
}

// No PDF path or title travels in a URL. A short-lived, private file holds
// one path for one open event. An arbitrary web link cannot supply a path.
function macScripts(target, nonce) {
  const literal = (value) => JSON.stringify(value)
  const quote = (s) => "'" + s.replace(/'/g, "'\\''") + "'"
  const inbox = quote(target.inbox)
  const stage =
    'set -eu; umask 077; /bin/mkdir -p ' +
    inbox +
    '; cd ' +
    inbox +
    '; t=$(/usr/bin/uuidgen); set -C; printf %s '
  const reader = [
    'on open pdfFiles',
    '  repeat with pdfItem in pdfFiles',
    '    set pdfPath to POSIX path of pdfItem',
    '    if pdfPath ends with ".pdf" then',
    '      set requestID to do shell script (' +
      literal(stage) +
      ' & quoted form of pdfPath & ' +
      literal(' > "$t"; printf %s "$t"') +
      ')',
    '      open location (' +
      literal(target.url + '&macPDF=') +
      ' & requestID)',
    '    end if',
    '  end repeat',
    'end open',
    'on run',
    '  display dialog "Double-click a PDF attachment in Zotero to open it in Boann." buttons {"OK"} default button 1',
    'end run',
  ].join('\n')
  const dest = quote(target.reader)
  const build =
    'set -eu; umask 077; /bin/mkdir -p ' +
    quote(require('path').dirname(target.reader)) +
    '; if [ ! -e ' +
    dest +
    ' ] && [ ! -L ' +
    dest +
    ' ]; then /usr/bin/osacompile -o ' +
    dest +
    ' -e '
  const setup = [
    '-- Boann • Run once with Zotero closed. Leave Obsidian open.',
    '-- Export a local reader for this vault and ask Boann to switch only Zotero’s PDF reader.',
    '-- To undo, choose Restore in Settings → Boann with Zotero closed.',
    'set readerSource to ' + literal(reader),
    'do shell script (' +
      literal(build) +
      ' & quoted form of readerSource & "; fi")',
    'open location ' + literal(target.url + '&macSetup=' + nonce),
  ].join('\n')
  return { reader, setup }
}

async function verifyMacReader(target) {
  const fs = require('fs').promises
  const path = require('path')
  const read = (tool, args) =>
    new Promise((resolve, reject) =>
      require('child_process').execFile(
        tool,
        args,
        { timeout: 8000 },
        (error, output) => (error ? reject(error) : resolve(output.trim())),
      ),
    )
  const root = path.join(target.reader, 'Contents')
  const bundle = await fs.lstat(target.reader)
  const invalid = () =>
    Error(
      'This app does not match your Boann reader. Check the exported app and try again.',
    )
  if (!bundle.isDirectory() || bundle.uid !== process.getuid()) throw invalid()
  const name = await read('/usr/bin/plutil', [
    '-extract',
    'CFBundleExecutable',
    'raw',
    '-o',
    '-',
    path.join(root, 'Info.plist'),
  ])
  if (!/^(droplet|applet)$/.test(name)) throw invalid()
  const executable = path.join(root, 'MacOS', name)
  if (!(await fs.lstat(executable)).isFile()) throw invalid()
  await fs.access(executable, require('fs').constants.X_OK)
  const source = await read('/usr/bin/osadecompile', [
    path.join(root, 'Resources', 'Scripts', 'main.scpt'),
  ])
  if (
    !source.includes(target.url + '&macPDF=') ||
    !source.includes('/usr/bin/uuidgen') ||
    !/on open /i.test(source)
  )
    throw invalid()
  return executable
}

const macToken = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i
async function readMacRequest(target, token, now = Date.now()) {
  const fs = require('fs').promises
  const path = require('path')
  const error = () =>
    Error('This request expired. Double-click the PDF in Zotero again.')
  if (typeof token !== 'string' || !macToken.test(token)) throw error()
  const dir = await fs.lstat(target.inbox)
  if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077)
    throw error()
  // Clear only abandoned private tickets belonging to this user and vault.
  for (const name of await fs.readdir(target.inbox)) {
    if (!macToken.test(name) || name === token) continue
    const file = path.join(target.inbox, name)
    const info = await fs.lstat(file).catch(() => null)
    if (
      info?.isFile() &&
      info.nlink === 1 &&
      info.uid === dir.uid &&
      !(info.mode & 0o077) &&
      now - info.mtimeMs > 300000
    )
      await fs.unlink(file).catch(() => {})
  }
  const request = path.join(target.inbox, token)
  const stat = await fs.lstat(request)
  if (
    !stat.isFile() ||
    stat.uid !== dir.uid ||
    stat.mode & 0o077 ||
    stat.nlink !== 1 ||
    stat.size > 16384
  )
    throw error()
  const source = await fs.readFile(request, 'utf8')
  await fs.unlink(request)
  if (
    now - stat.mtimeMs > 300000 ||
    now < stat.mtimeMs - 10000 ||
    !source.startsWith('/') ||
    source.startsWith('//') ||
    /[\x00-\x1f]/.test(source) ||
    !/\.pdf$/i.test(source)
  )
    throw error()
  return source
}

function macZoteroRunning() {
  return new Promise((resolve, reject) => {
    require('child_process').execFile(
      '/usr/bin/pgrep',
      ['-x', '[Zz]otero'],
      { timeout: 5000 },
      (error) => {
        if (!error || error.code === 1) resolve(!error)
        else reject(Error('Could not check whether Zotero is running.'))
      },
    )
  })
}

// Never evaluate the profile as JavaScript. Keep only the old reader setting,
// not a copy of the other preferences or any sync credentials.
async function macReaderPreference(
  mode,
  readerPath,
  home = require('os').homedir(),
  isRunning = macZoteroRunning,
) {
  const fs = require('fs').promises
  const path = require('path')
  const connect = mode === 'connect'
  if (
    process.platform !== 'darwin' ||
    (!connect && mode !== 'restore') ||
    !path.isAbsolute(readerPath) ||
    !readerPath.endsWith('.app') ||
    /[\x00-\x1f]/.test(readerPath)
  )
    throw Error('Choose a valid Mac reader.')
  const closed = async () => {
    if (await isRunning())
      throw Error('Quit Zotero with Command-Q, then try again.')
  }
  const read = async (file) => {
    let info
    try {
      info = await fs.lstat(file)
    } catch (e) {
      if (e.code === 'ENOENT') return null
      throw e
    }
    if (!info.isFile() || info.nlink !== 1 || info.size > 16 * 1024 * 1024)
      throw Error('Unsupported Zotero preferences file.')
    const text = await fs.readFile(file, 'utf8')
    if (text.includes('\ufffd'))
      throw Error('Unsupported Zotero preference encoding.')
    return text
  }
  await closed()
  try {
    let root = home
    for (const dir of [
      'Library',
      'Application Support',
      'Zotero',
      'Profiles',
    ]) {
      root = path.join(root, dir)
      if (!(await fs.lstat(root)).isDirectory())
        throw Error('Unsupported Zotero profile location.')
    }
    const dirs = (await fs.readdir(root, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
    const ini = await read(path.join(root, '..', 'profiles.ini'))
    const selected = new Set()
    if (ini !== null) {
      const profiles = []
      for (const section of ini.split(/(?=^\[)/m)) {
        const value = (key) =>
          section.match(new RegExp('^' + key + '=(.*)$', 'm'))?.[1].trim()
        if (/^\[Profile\d+\]/.test(section)) {
          const name = value('IsRelative') === '1' ? value('Path') : null
          profiles.push(name)
          if (value('Default') === '1') selected.add(name)
        }
        if (/^\[Install[^\]]+\]/.test(section) && value('Default'))
          selected.add(value('Default'))
      }
      if (!selected.size && profiles.length === 1) selected.add(profiles[0])
    } else if (dirs.length === 1) selected.add('Profiles/' + dirs[0])
    const dir = dirs.find((name) => selected.has('Profiles/' + name))
    if (!dir || selected.size !== 1)
      throw Error('Could not identify a single default Zotero profile.')
    const profile = path.join(root, dir)
    const prefs = path.join(profile, 'prefs.js')
    const backup = path.join(profile, '.boann-pdf-reader.json')
    const key = 'extensions.zotero.fileHandler.pdf'
    const before = await read(prefs)
    if (!before) throw Error('Open Zotero once and quit it before setup.')
    if ((await read(path.join(profile, 'user.js')))?.includes(key))
      throw Error('A Zotero user.js override controls this reader.')
    const lines =
      before.match(/^.*extensions\.zotero\.fileHandler\.pdf.*$/gm) || []
    const line = lines[0]
    const match = line?.match(
      /^\s*user_pref\(\s*"extensions\.zotero\.fileHandler\.pdf"\s*,\s*("(?:[^"\\]|\\.)*")\s*\);\s*$/,
    )
    if (lines.length > 1 || (line && !match))
      throw Error('The PDF reader preference is ambiguous.')
    const current = match ? JSON.parse(match[1]) : null
    const raw = await read(backup)
    const saved = raw === null ? null : JSON.parse(raw)
    if (
      raw !== null &&
      (saved?.reader !== readerPath ||
        (saved.previous !== null && typeof saved.previous !== 'string'))
    )
      throw Error(
        'The reader backup is invalid or belongs to a different vault.',
      )
    if (connect && current === readerPath && saved) return 'connected'
    if (!saved && (!connect || current === readerPath))
      throw Error('No previous reader backup was found.')
    if (
      saved &&
      current !== readerPath &&
      !(connect && current === saved.previous)
    )
      throw Error(
        'The PDF reader changed in Zotero. Your newer choice was kept.',
      )
    const next = connect ? readerPath : saved.previous
    const eol = before.includes('\r\n') ? '\r\n' : '\n'
    const entry = 'user_pref("' + key + '", ' + JSON.stringify(next) + ');'
    const start = line
      ? before.indexOf(line)
      : Math.max(0, before.search(/^user_pref\(/m))
    const end = start + (line?.length || 0)
    const updated =
      next === null
        ? before.slice(0, start) + before.slice(end).replace(/^\r?\n/, '')
        : before.slice(0, start) + entry + (line ? '' : eol) + before.slice(end)
    const temp = prefs + '.' + require('crypto').randomUUID() + '.tmp'
    await fs.writeFile(temp, updated, { mode: 0o600, flag: 'wx' })
    try {
      await closed()
      if ((await read(prefs)) !== before || (await read(backup)) !== raw)
        throw Error('Zotero preferences changed during setup. Try again.')
      if (!saved)
        await fs.writeFile(
          backup,
          JSON.stringify({ reader: readerPath, previous: current }),
          { mode: 0o600, flag: 'wx' },
        )
      await fs.rename(temp, prefs)
      if (!connect) await fs.unlink(backup)
    } finally {
      await fs.unlink(temp).catch(() => {})
    }
    return connect ? 'connected' : 'restored'
  } catch (error) {
    if (error.code === 'ENOENT')
      throw Error('Open Zotero once and quit it before setup.')
    if (error.code || error instanceof SyntaxError)
      throw Error('Could not safely update Zotero preferences.')
    throw error
  }
}

// Vault-specific, device-local. Array order is recency, so no timestamps,
// paths, titles or excerpts are needed. Use an object for the off state
// because some hosts treat a bare false as an absent local storage value.
const progressKey = 'foliolark-papers:reading-progress'
const progressLimit = 50
function validPosition(id, page, count) {
  return (
    typeof id === 'string' &&
    /^[A-F0-9]{12}$/.test(id) &&
    Number.isSafeInteger(page) &&
    Number.isSafeInteger(count) &&
    page > 0 &&
    page <= count
  )
}
class ReadingProgress {
  constructor(plugin) {
    this.plugin = plugin
    this.rows = []
    this.watching = new Map()
    this.targets = new WeakMap()
    this.enabled = true
    try {
      const data = plugin.app.loadLocalStorage(progressKey)
      this.enabled = data?.enabled !== false
      if (Array.isArray(data))
        for (const row of data.slice(0, progressLimit)) {
          const { id, page, count } = row || {}
          if (validPosition(id, page, count) && !this.get(id))
            this.rows.push({ id, page, count })
        }
    } catch {
      // Reading still works when the host cannot provide local storage.
    }
  }
  get(id) {
    return this.rows.find((row) => row.id === id)
  }
  save() {
    try {
      this.plugin.app.saveLocalStorage(
        progressKey,
        this.enabled ? this.rows : { enabled: false },
      )
      return true
    } catch {
      return false
    }
  }
  setEnabled(enabled) {
    const previous = this.rows
    if (this.enabled === enabled) return
    this.enabled = enabled
    this.rows = []
    if (!this.save()) {
      this.rows = previous
      this.enabled = !enabled
      new Notice('Could not update reading progress. Check local storage.')
    } else if (!enabled) this.clear()
  }
  remember(id, page, count) {
    if (!this.enabled || !validPosition(id, page, count)) return
    const top = this.rows[0]
    if (top?.id === id && top.page === page && top.count === count) return
    this.rows = [
      { id, page, count },
      ...this.rows.filter((r) => r.id !== id),
    ].slice(0, progressLimit)
    if (!this.save() && !this.warned) {
      this.warned = true
      new Notice('Reading progress is available only for this session.')
    }
  }
  sort(files) {
    const rank = new Map(this.rows.map(({ id }, i) => [id, i]))
    const order = (file) => rank.get(file.saved) ?? progressLimit
    return files.sort((a, b) => order(a) - order(b))
  }
  clear() {
    for (const watcher of this.watching.values()) watcher.stop()
    this.watching.clear()
    this.targets = new WeakMap()
    this.pending = null
  }
  resumeTarget(leaf, file, id) {
    const saved = this.get(id)
    if (!saved || saved.page === 1) return
    // setViewState can activate the leaf before its promise resolves.
    this.targets.set(leaf, { file, saved })
    return { subpath: '#page=' + saved.page }
  }
  visit(leaf, explicitLink = false) {
    if (
      !this.enabled ||
      this.plugin.marks?.dead ||
      leaf?.view?.file?.parent?.path !== folder + '/PDF'
    )
      return
    if (explicitLink) {
      this.targets.delete(leaf)
      const watcher = this.watching.get(leaf)
      if (watcher) watcher.initial = undefined
    }
    this.pending = { leaf, file: leaf.view.file }
    this.observe(leaf)
  }
  sync(leaves) {
    if (!this.enabled) return
    for (const [leaf, watcher] of this.watching) {
      if (
        !leaves.includes(leaf) ||
        watcher.file !== leaf.view.file ||
        watcher.viewer !== this.plugin.marks.viewer(leaf)
      ) {
        watcher.stop()
        this.watching.delete(leaf)
      }
    }
    // The paired note can take focus while a new PDF is still zero-width.
    // Keep the visit until layout completes, unless its tab closed or changed.
    if (this.pending) {
      const { leaf, file } = this.pending
      if (
        leaf.view?.file !== file ||
        (!leaves.includes(leaf) &&
          !this.plugin.app.workspace.getLeavesOfType('pdf').includes(leaf))
      ) {
        this.targets.delete(leaf)
        this.pending = null
      }
    }
    for (const leaf of leaves) this.observe(leaf)
  }
  observe(leaf) {
    const marks = this.plugin.marks
    const file = leaf.view.file
    const id = / - ([A-F0-9]{12})\.pdf$/.exec(file?.name)?.[1]
    const viewer = marks?.viewer(leaf)
    const page = viewer?.currentPageNumber,
      count = viewer?.pagesCount
    if (!validPosition(id, page, count) || !leaf.view.containerEl.offsetWidth)
      return
    let watcher = this.watching.get(leaf)
    const fresh = watcher?.viewer !== viewer || watcher.file !== file
    const visit = this.pending?.leaf === leaf && this.pending.file === file
    if (visit) this.pending = null
    if (fresh) {
      watcher?.stop()
      watcher = this.watch(leaf, viewer, file, id)
    }
    if (watcher.page !== page) watcher.update()
    else if (
      visit ||
      (fresh && !this.get(id) && this.plugin.app.workspace.activeLeaf === leaf)
    ) {
      this.remember(id, watcher.initial ?? page, count)
    }
  }
  watch(leaf, viewer, file, id) {
    const marks = this.plugin.marks
    const page = viewer.currentPageNumber
    const target = this.targets.get(leaf)
    this.targets.delete(leaf)
    const watcher = {
      viewer,
      file,
      page,
      // Page 1 is provisional only if Boann requested a native resume.
      initial:
        page === 1 &&
        target?.file === file &&
        target.saved.count === viewer.pagesCount
          ? target.saved.page
          : undefined,
      stop: () => {},
      update: () => {
        if (
          marks.dead ||
          leaf.view?.file !== file ||
          !leaf.view.containerEl.offsetWidth ||
          marks.viewer(leaf) !== viewer ||
          this.watching.get(leaf) !== watcher ||
          watcher.page === viewer.currentPageNumber
        )
          return
        watcher.initial = undefined
        watcher.page = viewer.currentPageNumber
        this.remember(id, watcher.page, viewer.pagesCount)
      },
    }
    this.watching.set(leaf, watcher)
    const bus = viewer.eventBus
    if (typeof bus?.on === 'function' && typeof bus.off === 'function') {
      bus.on('pagechanging', watcher.update)
      watcher.stop = () => bus.off('pagechanging', watcher.update)
    }
    return watcher
  }
}

class PaperPicker extends SuggestModal {
  constructor(plugin, files) {
    super(plugin.app)
    this.plugin = plugin
    this.files = files
    this.emptyStateText =
      'No match. Try a shorter filename or attachment title.'
    this.setPlaceholder('Find a PDF by file name or attachment title…')
    this.setInstructions([
      { command: 'Enter', purpose: 'Copy into vault & open' },
      { command: 'Esc', purpose: 'Cancel' },
    ])
  }
  getSuggestions(q) {
    const words = q.toLowerCase().split(/\s+/)
    return this.files
      .filter((a) =>
        words.every((w) =>
          [attachmentName(a), a.title, a.key]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(w),
        ),
      )
      .slice(0, 75)
  }
  renderSuggestion(a, el) {
    el.createDiv({ text: attachmentName(a) })
    const position = a.saved && this.plugin.progress?.get(a.saved)
    const label = position && 'Page ' + position.page + ' of ' + position.count
    el.createEl('small', {
      text: a.saved
        ? label
          ? (a.key ? 'In this vault · ' : '') + label
          : 'In this vault'
        : [a.title, a.key].filter(Boolean).join(' · '),
    })
  }
  onChooseSuggestion(a) {
    const p = this.plugin
    p.queue = p.queue
      .then(() => (a.saved ? p.show(a.saved) : p.importPDF(a)))
      .catch(
        (e) =>
          new Notice(
            e.code
              ? 'Could not open this file. Check that it is downloaded and the vault is writable.'
              : e.message,
            7000,
          ),
      )
  }
}

const defaultOpacity = 22
function preferences(data) {
  return {
    focus: data?.focus === 'pdf' ? 'pdf' : 'note',
    category: slugs.includes(data?.category) ? data.category : 'key',
    opacity:
      Number.isInteger(data?.opacity) &&
      data.opacity >= 10 &&
      data.opacity <= 60 &&
      data.opacity % 2 === 0
        ? data.opacity
        : defaultOpacity,
    referencePreview: data?.referencePreview !== false,
    autoImport: data?.autoImport !== false,
  }
}

class PaperSettings extends PluginSettingTab {
  constructor(plugin) {
    super(plugin.app, plugin)
    this.desk = plugin
    this.icon = 'book-open-text'
  }
  getControlValue(key) {
    return this.desk.settings[key]
  }
  setControlValue(key, value) {
    return this.desk.setPreference(key, value)
  }
  getSettingDefinitions() {
    return [
      {
        type: 'group',
        heading: 'Reading',
        items: [
          {
            name: 'Focus on open',
            desc: 'Choose the active pane when a paper opens.',
            control: {
              type: 'dropdown',
              key: 'focus',
              defaultValue: 'note',
              options: { note: 'Reading note', pdf: 'PDF' },
            },
          },
          {
            name: 'Remember reading progress',
            desc: 'Resume the last 50 papers on this device. Turning this off clears saved pages.',
            aliases: ['continue', 'page', 'history'],
            render: (setting) =>
              setting.addToggle((toggle) => {
                const progress = this.desk.progress
                toggle.setValue(progress.enabled).onChange((enabled) => {
                  progress.setEnabled(enabled)
                  if (progress.enabled !== enabled)
                    toggle.setValue(progress.enabled)
                })
              }),
          },
          {
            name: 'Default category',
            desc: 'Preselected when you add a note to a passage.',
            aliases: ['highlight', 'color'],
            control: {
              type: 'dropdown',
              key: 'category',
              defaultValue: 'key',
              options: Object.fromEntries(
                slugs.map((slug, i) => [slug, names[i]]),
              ),
            },
          },
          {
            name: 'Highlight opacity',
            desc: 'Lower values make PDF highlights more transparent.',
            aliases: ['transparency', 'color'],
            control: {
              type: 'slider',
              key: 'opacity',
              min: 10,
              max: 60,
              step: 2,
              defaultValue: defaultOpacity,
              displayFormat: (value) => value + '%',
            },
          },
          {
            name: 'Reference and figure previews',
            desc: 'Click [12], Fig. 2 or Table 1 to preview it without leaving the page. Press Esc to close.',
            aliases: ['citation', 'bibliography', 'table', 'reference preview'],
            control: {
              type: 'toggle',
              key: 'referencePreview',
              defaultValue: true,
            },
          },
        ],
      },
      {
        type: 'group',
        heading: 'Zotero',
        items: [
          ...(isMac()
            ? [
                {
                  name: 'Open from Zotero',
                  desc: 'Double-click a PDF in Zotero to open it beside its note in this vault.',
                  aliases: ['Mac', 'reader', 'PDF', 'double-click'],
                  render: (setting) =>
                    setting.addButton((button) =>
                      button
                        .setButtonText('Set up')
                        .onClick(() => this.desk.macSetupDialog()),
                    ),
                },
              ]
            : []),
          {
            name: 'Automatic import',
            desc: 'Import annotations on open and every minute while reading.',
            aliases: ['sync', 'highlights'],
            control: { type: 'toggle', key: 'autoImport', defaultValue: true },
          },
          {
            name: 'Local connection',
            desc: 'Read-only access to Zotero Desktop. No API key needed.',
            render: (setting) => {
              setting.descEl.setAttribute('aria-live', 'polite')
              setting.addButton((button) => {
                button.setButtonText('Check connection').onClick(async () => {
                  button.setDisabled(true).setButtonText('Checking…')
                  try {
                    const items = await getLocal(
                      '?itemType=attachment&limit=1&start=0',
                    )
                    if (!Array.isArray(items)) throw Error('Invalid response')
                    setting.setDesc(
                      'Connected to Zotero Desktop. Access is read-only.',
                    )
                  } catch {
                    setting.setDesc(
                      'Open Zotero Desktop and enable the local API in Settings → Advanced. Then try again.',
                    )
                  } finally {
                    button.setButtonText('Check connection').setDisabled(false)
                  }
                })
              })
            },
          },
        ],
      },
    ]
  }
}

module.exports = class ReadingDesk extends Plugin {
  async onload() {
    try {
      this.settings = preferences(await this.loadData())
    } catch {
      this.settings = preferences({ autoImport: false })
      new Notice(
        this.manifest.name +
          ' could not load preferences. Automatic import is paused.',
      )
    }
    this.savedSettings = this.settings
    this.saving = Promise.resolve()
    this.queue = Promise.resolve()
    this.progress = new ReadingProgress(this)
    this.marks = new Marks(this)
    this.register(() => this.progress.clear())
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) =>
        this.progress.visit(leaf),
      ),
    )
    this.addSettingTab(new PaperSettings(this))
    this.addCommand({
      id: 'quick-start',
      name: 'Quick start',
      callback: () => this.guide(),
    })
    if (
      this.app.viewRegistry?.getTypeByExtension &&
      !this.app.viewRegistry.getTypeByExtension('pdf')
    )
      this.registerExtensions(['pdf'], 'pdf')
    this.addCommand({
      id: 'open-paper',
      name: 'Open paper from Zotero',
      callback: () => this.pick(),
    })
    this.ribbon = this.addRibbonIcon(
      'book-open-text',
      this.manifest.name,
      (event) => this.openMenu(event),
    )
    const cite = () => {
      const w = this.app.workspace
      const pdf = this.marks.contextLeaf()
      const note =
        pdf &&
        w
          .getLeavesOfType('markdown')
          .find(
            (l) =>
              l.view.file === this.marks.note(pdf.view.file) &&
              l.view.containerEl.offsetWidth,
          )
      const page = Number(
        pdf?.view.containerEl.querySelector('.pdf-page-input')?.value,
      )
      if (!note || !page || note.view.getMode() !== 'source')
        return new Notice('Open the PDF and its note in edit mode.')
      const ed = note.view.editor
      ed.replaceRange(
        '[[' + pdf.view.file.path + '#page=' + page + '|p. ' + page + ']] ',
        ed.getCursor(),
      )
      w.setActiveLeaf(note, { focus: true })
    }
    this.addCommand({
      id: 'cite-page',
      name: 'Insert page link',
      callback: cite,
    })
    this.addCommand({
      id: 'resume',
      name: 'Continue reading',
      callback: () => this.resume(),
    })
    this.registerObsidianProtocolHandler(
      'foliolark-papers',
      ({ id, title, macSetup, macPDF }) => {
        if (isMac() && macSetup) return this.finishMacSetup(macSetup)
        if (isMac() && macPDF) {
          this.queue = this.queue
            .then(async () => {
              const source = await readMacRequest(macTarget(this.app), macPDF)
              await this.openMacPDF(source)
            })
            .catch(
              (e) =>
                new Notice(
                  e.code
                    ? 'Boann could not read this PDF. Download the attachment in Zotero and try again.'
                    : e.message,
                  9000,
                ),
            )
          return
        }
        if (/^[A-F0-9]{12}$/.test(id))
          this.queue = this.queue
            .then(() => this.show(id, title))
            .catch((e) => new Notice('Zotero • ' + e.message, 10000))
      },
    )
  }
  macSetupDialog() {
    const modal = new Modal(this.app)
    modal.setTitle('Open PDFs from Zotero')
    modal.modalEl.addClass('flp-guide')
    const el = modal.contentEl
    const step = (title, desc) => {
      const row = el.createDiv('flp-step')
      row.createEl('strong', { text: title })
      row.createDiv({ text: desc })
    }
    step(
      '1. Quit Zotero with ⌘Q',
      'Leave Obsidian open. Save any work in Zotero first.',
    )
    step(
      '2. Run the setup once',
      'Choose Open Script Editor, review the script, then press ▶ Run (⌘R). It creates Boann Reader in your Applications folder. Boann saves your previous Zotero PDF reader and switches it automatically.',
    )
    step(
      '3. Reopen Zotero',
      'Double-click a downloaded PDF attachment. Only the PDF you open is copied into this vault. Enable Zotero’s local API for annotation import.',
    )
    el.createDiv({
      cls: 'flp-detail',
      text: 'Only Zotero’s PDF preference changes. To undo, quit Zotero and choose Restore here before removing Boann.',
    })
    const status = el.createDiv({ cls: 'flp-detail', attr: { role: 'status' } })
    const buttons = el.createDiv('flp-actions')
    const restore = buttons.createEl('button', { text: 'Restore' })
    const setup = buttons.createEl('button', {
      text: 'Open Script Editor',
      cls: 'mod-cta',
    })
    const run = async (restoring) => {
      setup.disabled = restore.disabled = true
      try {
        if (await macZoteroRunning())
          throw Error('Quit Zotero with ⌘Q, then try again.')
        const target = macTarget(this.app)
        if (restoring) {
          await macReaderPreference('restore', target.reader)
          this.macPending = null
          status.setText('Previous reader restored. You can now reopen Zotero.')
          return
        }
        const fs = require('fs').promises,
          path = require('path')
        const nonce = require('crypto').randomBytes(24).toString('hex')
        const source = macScripts(target, nonce).setup
        const temp = await fs.mkdtemp(
          path.join(require('os').tmpdir(), 'boann-'),
        )
        const file = path.join(temp, 'Boann Setup.applescript')
        await fs.writeFile(file, source, { flag: 'wx', mode: 0o600 })
        this.macPending = { nonce, expires: Date.now() + 900000, status }
        await new Promise((resolve, reject) =>
          require('child_process').execFile(
            '/usr/bin/open',
            ['-b', 'com.apple.ScriptEditor2', file],
            (e) => (e ? reject(e) : resolve()),
          ),
        )
        status.setText(
          'In Script Editor, press ⌘R within 15 minutes. You can close the script after setup.',
        )
      } catch (e) {
        status.setText(
          e.code
            ? 'Could not open setup. Check access to your Applications and Zotero folders.'
            : e.message,
        )
      } finally {
        setup.disabled = restore.disabled = false
      }
    }
    setup.onclick = () => run(false)
    restore.onclick = () => run(true)
    modal.open()
  }
  async finishMacSetup(nonce) {
    const pending = this.macPending
    if (
      !pending ||
      pending.nonce !== nonce ||
      pending.busy ||
      Date.now() > pending.expires
    ) {
      if (!pending || Date.now() > pending.expires)
        new Notice('Open Settings → Boann → Set up to start a new session.')
      return
    }
    pending.busy = true
    let message
    try {
      const target = macTarget(this.app)
      await verifyMacReader(target)
      if (this.macPending !== pending || this.marks.dead) return
      await macReaderPreference('connect', target.reader)
      this.macPending = null
      message =
        'Zotero connected. Reopen Zotero and double-click a PDF attachment.'
    } catch (e) {
      message = e.code
        ? 'Boann could not connect the reader. Check your Zotero profile and folder permissions.'
        : e.message
    } finally {
      pending.busy = false
    }
    pending.status.setText(message)
    new Notice(message, 10000)
  }
  async openMacPDF(source) {
    const path = require('path')
    const key = path.basename(path.dirname(source))
    let match
    if (/^[A-Z0-9]{8}$/.test(key)) {
      const file = await this.marks.resolvePDF({ key }).catch(() => null)
      if (file && file.normalize() === source.normalize()) match = key
    }
    return this.importLocalPDF(source, path.basename(source), match)
  }
  setPreference(key, value) {
    const next = preferences({ ...this.settings, [key]: value })
    if (!Object.prototype.hasOwnProperty.call(next, key) || next[key] !== value)
      return Promise.resolve()
    this.settings = next
    if (key === 'opacity') this.marks.applyOpacity()
    if (!next.referencePreview) this.marks.references.close()
    this.saving = this.saving.then(async () => {
      try {
        await this.saveData(next)
        this.savedSettings = next
      } catch {
        if (this.settings === next) {
          this.settings = this.savedSettings
          this.marks.applyOpacity()
          new Notice(
            'Could not save preferences. Check vault permissions and try again.',
          )
        }
      }
    })
    return this.saving
  }
  openMenu(event) {
    const menu = new Menu()
    const action = (name, icon, run, disabled = false) =>
      menu.addItem((item) =>
        item.setTitle(name).setIcon(icon).setDisabled(disabled).onClick(run),
      )
    const hasPaper = !!this.marks.contextPDF()
    action('Open paper from Zotero', 'library', () => this.pick())
    action('Continue reading', 'book-open', () => this.resume())
    action('Search all highlights', 'search', () => this.marks.browse(true))
    menu.addSeparator()
    action(
      'Browse highlights',
      'highlighter',
      () => this.marks.browse(),
      !hasPaper,
    )
    action('Sync annotations', 'refresh-cw', () => this.marks.sync(), !hasPaper)
    menu.addSeparator()
    action('Quick start', 'circle-help', () => this.guide())
    action('Settings', 'settings', () => {
      const panel = this.app.setting
      if (!panel?.openTabById || !panel.open)
        return new Notice('Open Settings → ' + this.manifest.name + '.')
      panel.open()
      panel.openTabById(this.manifest.id)
    })
    const anchor = this.ribbon?.getBoundingClientRect?.()
    if (anchor?.width)
      menu.showAtPosition(
        { x: anchor.right + 6, y: anchor.top },
        this.ribbon.ownerDocument,
      )
    else menu.showAtMouseEvent(event)
  }
  savedPDFs() {
    return this.app.vault
      .getFiles()
      .filter(
        (f) =>
          f.parent?.path === folder + '/PDF' &&
          / - [0-9A-F]{12}\.pdf$/.test(f.name),
      )
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
  }
  saved() {
    return this.savedPDFs().map((f) => ({
      filename: f.basename.slice(0, -15) + '.pdf',
      saved: f.basename.slice(-12),
    }))
  }
  resume() {
    const files = this.saved()
    if (!files.length) return this.guide()
    this.progress?.sort(files)
    const modal = new PaperPicker(this, files)
    modal.setPlaceholder('Continue reading a saved PDF…')
    modal.setInstructions([{ command: 'Enter', purpose: 'Open PDF and note' }])
    modal.open()
  }
  guide(reason = 'start') {
    const dialog = new Modal(this.app)
    const empty = reason === 'empty',
      offline = reason === 'offline'
    dialog.setTitle(
      empty
        ? 'No PDF attachments yet'
        : offline
          ? 'Connect to Zotero'
          : 'Quick start',
    )
    dialog.modalEl.addClass('flp-guide')
    const el = dialog.contentEl
    const step = (title, body) => {
      const row = el.createDiv('flp-step')
      row.createEl('strong', { text: title })
      row.createDiv({ text: body })
    }
    if (empty)
      step(
        'Zotero is connected',
        'Add a PDF to My Library in Zotero and make sure it is downloaded. Group libraries are not supported.',
      )
    else
      step(
        '1. Connect your library',
        'Open Zotero Desktop. In Settings → Advanced, enable the local API. Keep Zotero open while importing.',
      )
    if (!empty) {
      step(
        '2. Choose a PDF',
        'Search by filename or attachment title. Only the selected PDF is copied into 02 Literature/Zotero/PDF.',
      )
      step(
        '3. Read and annotate',
        'Select text on one page. Choose a color or Note. Click the card in your note to return to the passage.',
      )
      step(
        '4. Reuse a passage',
        'Choose Search all highlights, then Copy with source. Paste the excerpt and its PDF link into another note.',
      )
    }
    el.createDiv({
      cls: 'flp-detail',
      text: 'Zotero is read-only. Your PDF copy, notes and highlights remain in this vault.',
    })
    const buttons = el.createDiv('flp-actions')
    const action = (label, run, cls = '') => {
      const b = buttons.createEl('button', { cls, text: label })
      b.onclick = () => {
        dialog.close()
        run()
      }
    }
    if (isMac())
      action('Set up Zotero double-click', () => this.macSetupDialog())
    if (this.saved().length) action('Continue reading', () => this.resume())
    action(
      reason === 'start' ? 'Open paper from Zotero' : 'Try again',
      () => this.pick(),
      'mod-cta',
    )
    dialog.open()
  }
  async pick() {
    if (this.choosing) return
    this.choosing = true
    const notice = new Notice('Loading PDFs from Zotero…', 0)
    try {
      const files = await this.marks.library()
      if (this.marks.dead) return
      if (!files.length) return this.guide('empty')
      const saved = new Set(this.saved().map((x) => x.saved))
      new PaperPicker(
        this,
        files.map((a) =>
          saved.has(paperID(a.key)) ? { ...a, saved: paperID(a.key) } : a,
        ),
      ).open()
    } catch {
      if (!this.marks.dead) this.guide('offline')
    } finally {
      this.choosing = false
      notice.hide()
    }
  }
  async importPDF(a) {
    const path = await this.marks.resolvePDF(a)
    return this.importLocalPDF(path, attachmentName(a), a.key)
  }
  async importLocalPDF(path, name, key) {
    const id = key ? paperID(key) : diskID(path),
      v = this.app.vault
    const prior = this.saved().find(
      (x) => x.saved === id || x.saved === diskID(path),
    )
    if (prior) {
      if (key) this.marks.keys.set(prior.saved, key)
      return this.show(prior.saved)
    }
    const full = cleanTitle(name)
    const dest =
      folder + '/PDF/' + full.slice(0, 105).trimEnd() + ' - ' + id + '.pdf'
    if (!v.getAbstractFileByPath(dest)) {
      const fs = require('fs').promises
      const unavailable = () => {
        throw Error(
          'This PDF is unavailable. Download it in Zotero or check the linked file, then try again.',
        )
      }
      const stat = await fs.stat(path).catch(unavailable)
      if (!stat.isFile() || stat.size > 512 * 1024 * 1024)
        throw Error('Choose a local PDF under 512 MB.')
      const data = await fs.readFile(path).catch(unavailable)
      if (!data.subarray(0, 1024).includes(Buffer.from('%PDF-')))
        throw Error('The attachment is not a PDF.')
      // A linked attachment or an offline Mac may lack a confirmed item key.
      // Reuse an existing picker import only on an unambiguous byte match.
      if (!key && v.readBinary) {
        const candidates = this.savedPDFs().filter(
          (f) =>
            f.basename.slice(0, -15).normalize() ===
              full.slice(0, 105).trimEnd().normalize() &&
            f.stat.size === data.length,
        )
        if (candidates.length === 1) {
          const original = await v.readBinary(candidates[0])
          if (Buffer.from(original).equals(data))
            return this.show(candidates[0].basename.slice(-12))
        }
      }
      for (const dir of ['02 Literature', folder, folder + '/PDF'])
        if (!v.getAbstractFileByPath(dir)) await v.createFolder(dir)
      await v.createBinary(
        dest,
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      )
    }
    if (key) this.marks.keys.set(id, key)
    return this.show(id, full)
  }
  async show(id, full) {
    const { vault: v, workspace: w } = this.app
    let pdf
    for (let i = 0; i < 120 && !pdf; i++) {
      pdf = v
        .getFiles()
        .find(
          (f) =>
            f.parent.path === folder + '/PDF' &&
            f.name.endsWith(' - ' + id + '.pdf'),
        )
      if (!pdf) await new Promise((r) => setTimeout(r, 200))
    }
    if (!pdf) throw Error('PDF unavailable. Try again once the vault loads.')
    const short = pdf.basename.slice(0, -15)
    const title = plain(
      typeof full === 'string' && full.startsWith(short) && full.length < 260
        ? full
        : short,
    )
    const path = folder + '/' + pdf.basename + '.md'
    let note = this.marks.note(pdf, true)
    const fresh = !note
    if (!note)
      note = await v.create(
        path,
        '# ' +
          title +
          '\n\n[[' +
          pdf.path +
          '|Open PDF]]\n\n## Summary\n\n\n\n## Research notes\n\n\n\n## Highlights\n',
      )
    const find = (f) =>
      w
        .getLeavesOfType(f.extension === 'pdf' ? 'pdf' : 'markdown')
        .find((l) => l.view.file?.path === f.path)
    const previous = w
      .getLeavesOfType('pdf')
      .find(
        (l) =>
          l.view.file?.parent.path === folder + '/PDF' &&
          l.view.containerEl.offsetWidth,
      )
    const partner =
      previous &&
      w
        .getLeavesOfType('markdown')
        .find(
          (l) =>
            l.view.file === this.marks.note(previous.view.file) &&
            l.view.containerEl.offsetWidth,
        )
    const openPDF = find(pdf)
    const left =
      openPDF ||
      (previous && partner
        ? w.createLeafInParent(previous.parent, previous.parent.children.length)
        : w.getLeaf('tab'))
    if (!openPDF) {
      // Use the native PDF target once, at open. Never schedule a second
      // scroll that could override an explicit page link or a user gesture.
      await left.setViewState(
        {
          type: 'pdf',
          state: { file: pdf.path },
          active: true,
        },
        this.progress?.resumeTarget(left, pdf, id),
      )
    }
    await w.revealLeaf(left)
    this.progress?.visit(left)
    const existing = find(note)
    const right =
      existing && existing.parent !== left.parent
        ? existing
        : partner && partner.parent !== left.parent
          ? w.createLeafInParent(partner.parent, partner.parent.children.length)
          : w.createLeafBySplit(left, 'vertical', false)
    await right.openFile(note, { active: true })

    if (fresh) right.view.editor?.setCursor({ line: 6, ch: 0 })
    w.setActiveLeaf(this.settings?.focus === 'pdf' ? left : right, {
      focus: true,
    })
    this.lastOpened = Date.now()
    this.marks.pull(left)
    return { pdf: pdf.name, split: left.parent !== right.parent }
  }
}

const hash = (s) =>
  require('crypto')
    .createHash('sha256')
    .update(s)
    .digest('hex')
    .toUpperCase()
    .slice(0, 12)
const plain = (s) =>
  String(s || '')
    .replace(/\s+/g, ' ')
    .replace(/([\\*_\[\]<>~$|])/g, '\\$1')
    .replace(/%%/g, '% %')
    .trim()
const palette = [
  '#edc451',
  '#73bd9e',
  '#7ba9e5',
  '#df8eaa',
  '#af94eb',
  '#ef9856',
  '#43bbca',
  '#d86a68',
]
const names = [
  'Key point',
  'Method',
  'Result',
  'Question',
  'Theory',
  'Application',
  'Reference',
  'Limitation',
]
const slugs = [
  'key',
  'method',
  'result',
  'question',
  'theory',
  'application',
  'reference',
  'limit',
]
function swatches(parent, select, current) {
  const row = parent.createDiv('zs-colors')
  palette.forEach((c, i) => {
    const label = 'Highlight · ' + names[i]
    const b = row.createEl('button', {
      attr: { 'aria-label': label, title: label },
    })
    b.style.setProperty('--ink', c)
    if (current) b.setAttribute('aria-pressed', String(c === current))
    b.onclick = () => {
      if (current)
        for (const x of row.children)
          x.setAttribute('aria-pressed', String(x === b))
      select(c)
    }
  })
}
class Comment extends Modal {
  constructor(app, a, save, actions) {
    super(app)
    this.a = a
    this.save = save
    this.actions = actions
  }
  onOpen() {
    const m = this.a,
      actions = this.actions
    const imported = actions && !actions.local
    const editable = !actions || actions.editable
    this.modalEl.addClass('zs-note')
    this.setTitle(
      imported ? 'Zotero highlight' : m.editing ? 'Edit highlight' : 'Note',
    )
    this.titleEl.createSpan({ text: 'p. ' + m.page })
    const el = this.contentEl
    const quote = el.createDiv({
      cls: 'zs-excerpt',
      text: editable ? m.text : actions.live || m.text || 'Page annotation',
    })
    quote.style.borderColor = m.hidden ? 'var(--text-faint)' : m.color
    let busy = false
    const run = async (fn) => {
      if (busy) return
      busy = true
      try {
        await fn()
        this.close()
      } catch (e) {
        new Notice(e.message)
        busy = false
      }
    }
    let dirty = false
    const update = () => {
      for (const b of el.querySelectorAll('.zs-action button'))
        b.disabled = dirty
      const hint = el.querySelector('.zs-hint-text')
      if (hint)
        hint.textContent = dirty
          ? 'Save your changes first.'
          : 'The excerpt and your notes will stay in Markdown.'
    }
    if (editable) {
      const initialColor = m.color
      const area = el.createEl('textarea', {
        placeholder: 'Add a note…',
        attr: { 'aria-label': 'Note' },
      })
      area.value = m.comment || ''
      const check = () => {
        dirty = area.value !== (m.comment || '') || m.color !== initialColor
        update()
      }
      area.oninput = check
      const label = el.createDiv({
        cls: 'zs-caption',
        text: names[palette.indexOf(m.color)],
      })
      const foot = el.createDiv('zs-foot')
      swatches(
        foot,
        (c) => {
          label.textContent = names[palette.indexOf(c)]
          m.color = c
          quote.style.borderColor = c
          check()
        },
        m.color,
      )
      const ok = foot.createEl('button', {
        cls: 'zs-save',
        text: 'Save',
        attr: { title: 'Ctrl / Cmd + Enter' },
      })
      ok.onclick = () =>
        run(() => this.save({ ...m, comment: area.value.trim() }))
      area.onkeydown = (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.isComposing) {
          e.preventDefault()
          ok.click()
        }
      }
      area.focus()
    } else
      el.createEl('p', {
        cls: 'zs-muted',
        text: imported
          ? 'Changes here affect this vault only. Zotero stays unchanged.'
          : 'This excerpt was edited in Markdown. Edit its text in the note.',
      })
    if (!actions) return
    const bar = el.createDiv('zs-action')
    const toggle = bar.createEl('button', {
      text: m.hidden ? 'Restore highlight' : 'Remove highlight',
    })
    toggle.onclick = () => run(actions.toggle)
    if (editable) {
      const del = bar.createEl('button', {
        cls: 'zs-danger',
        text: 'Delete excerpt…',
      })
      del.onclick = () => {
        if (dirty || busy) return
        bar.hidden = true
        const panel = el.createDiv('zs-confirm')
        panel.createEl('p', {
          text: 'Delete this highlight, excerpt and comment from the note? The PDF stays unchanged.',
        })
        const row = panel.createDiv('zs-action')
        const cancel = row.createEl('button', { text: 'Cancel' })
        cancel.onclick = () => {
          panel.remove()
          bar.hidden = false
        }
        row.createEl('button', {
          text: 'Delete excerpt',
          cls: 'mod-warning',
        }).onclick = () => {
          if (!dirty) run(actions.remove)
          else {
            cancel.click()
            new Notice('Save your changes first.')
          }
        }
        cancel.focus()
      }
    }
    el.createDiv('zs-hint-text')
    update()
  }
}
// Keep figure destinations separate from numbered bibliography links.
function figureKey(href) {
  if (!href?.startsWith('#')) return
  try {
    const name = decodeURIComponent(href.slice(1))
    const match = name.match(
      /(?:^|[._:-])(fig(?:ure)?|tbl|tab(?:le)?)[._:-]?(s?\d{1,4}|[ivxl]{1,6})$/i,
    )
    if (match)
      return {
        name,
        kind: /^fig/i.test(match[1]) ? 'Figure' : 'Table',
        number: match[2].replace(/^0+(?=\d)/, '').toUpperCase(),
      }
  } catch {}
}

// PDF.js can split the label, period and number into separate text nodes.
// Hit-test each fragment and reject unrelated lines or adjacent columns.
function printedFigure(doc, runs, text, x, y, box) {
  text = text.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))
  const pattern =
    /(?:\b(fig(?:ure)?|tab(?:le)?|tbl)\.?|([图圖表]))\s*(s?\d{1,4}(?:\.\d{1,3})*|[ivxl]{1,6})(?:[a-h](?=[^a-z]|$))?(?![a-z0-9]|\.\d)/gi
  let i = 0
  for (const hit of text.matchAll(pattern)) {
    const end = hit.index + hit[0].length
    while (runs[i + 1]?.start <= hit.index) i++
    let found = false,
      last
    for (let j = i; j < runs.length && runs[j].start < end; j++) {
      const { node, start } = runs[j]
      const range = doc.createRange()
      range.setStart(node, Math.max(0, hit.index - start))
      range.setEnd(node, Math.min(node.nodeValue.length, end - start))
      const r = range.getBoundingClientRect()
      if (!r.width || !r.height) continue
      if (
        last &&
        (Math.abs(last.top - r.top) > r.height * 0.7 ||
          Math.abs(r.left - last.right) > r.height * 1.6)
      ) {
        found = false
        break
      }
      last = r
      found ||= box
        ? r.left < box.right &&
          r.right > box.left &&
          r.top < box.bottom &&
          r.bottom > box.top
        : x >= r.left - 1 &&
          x <= r.right + 1 &&
          y >= r.top - 1 &&
          y <= r.bottom + 1
    }
    if (found)
      return {
        kind:
          /^fig/i.test(hit[1]) || /[图圖]/.test(hit[2]) ? 'Figure' : 'Table',
        number: hit[3].toUpperCase(),
      }
  }
}

function nonReferenceLink(href) {
  return /^#(?:page=|(?:.*[._:-])?(?:fig(?:ure)?|tbl|table|tab|sec(?:tion)?|eq(?:uation)?|appendix|footnote|fn)[._:-]?\d)/i.test(
    href,
  )
}
function citationKey(href) {
  if (typeof href !== 'string' || !href.startsWith('#')) return null
  let name
  try {
    name = decodeURIComponent(href.slice(1))
  } catch {
    return null
  }
  if (
    !name ||
    /^(?:page=|https?:|\[)/i.test(name) ||
    nonReferenceLink('#' + name) ||
    /^(?:fig(?:ure)?|table|section|eq(?:uation)?)[._:-]/i.test(name)
  )
    return null
  const match = name.match(
    /(?:^|[._:-])(?:bib(?:ref|item|id)?|bibr|cite|cit|ref(?:erence)?|CR|bb|r|b)[._:-]?(\d{1,6})$/i,
  )
  if (match) return { name, number: Number(match[1]) || null }
  if (/^(?:cite|bibitem|bibref|bibr|bib|citation)[.:_-].+/i.test(name))
    return { name, number: null }
  return null
}
async function resolveReference(pdfDocument, dest) {
  if (typeof dest === 'string') dest = await pdfDocument.getDestination(dest)
  if (!Array.isArray(dest) || dest.length < 2) throw Error('No destination')
  const ref = dest[0]
  const index =
    ref && typeof ref === 'object' ? await pdfDocument.getPageIndex(ref) : ref
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= pdfDocument.numPages
  )
    throw Error('Invalid destination page')
  return { page: index + 1, dest }
}

// PDF coordinates start at the lower left. Work in unscaled viewport units
// for both text layout and the fallback rendering of the original page.
function referencePoint(viewport, dest) {
  const kind = dest?.[1]?.name
  const x = dest?.[2],
    y = kind === 'FitR' ? dest[5] : dest?.[3]
  if ((kind === 'FitH' || kind === 'FitBH') && Number.isFinite(x))
    return { x: null, y: viewport.convertToViewportPoint(0, x)[1] }
  if (!['XYZ', 'FitR'].includes(kind) || !Number.isFinite(y)) return null
  const point = viewport.convertToViewportPoint(Number.isFinite(x) ? x : 0, y)
  return { x: Number.isFinite(x) ? point[0] : null, y: point[1] }
}
function referenceItems(viewport, items) {
  const result = []
  for (const item of items) {
    if (!item.str?.trim() || !item.transform || item.dir === 'ttb') continue
    const [x, y] = viewport.convertToViewportPoint(
      item.transform[4],
      item.transform[5],
    )
    const text = item.str.trim()
    const h = Math.abs(item.height) || 10
    if (![x, y, h, item.width].every(Number.isFinite)) continue
    const label = text.match(
      /^(?:[\[［]\s*(\d{1,4})\s*[\]］]|\(?(\d{1,4})[.)](?=\s|\p{Lu}|$)|(\d{1,4})$)/u,
    )
    result.push({
      x,
      y,
      h,
      w: item.width,
      text,
      spaceBefore: /^\s/.test(item.str),
      spaceAfter: /\s$/.test(item.str),
      number: label ? Number(label[1] || label[2] || label[3]) : null,
    })
  }
  // Some text layers split "[", the digits and "]" into separate glyphs.
  for (let i = result.length - 3; i >= 0; i--) {
    const a = result[i],
      b = result[i + 1],
      c = result[i + 2]
    if (
      !/^[\[［]$/.test(a.text) ||
      !/^\d{1,4}$/.test(b.text) ||
      !/^[\]］]/.test(c.text)
    )
      continue
    if (
      [b, c].some((t) => Math.abs(t.y - a.y) > a.h * 0.4) ||
      b.x < a.x ||
      c.x < b.x ||
      c.x - a.x > a.h * 4
    )
      continue
    result.splice(i, 3, {
      ...a,
      number: Number(b.text),
      text: a.text + b.text + c.text,
      w: c.x + c.w - a.x,
      spaceAfter: c.spaceAfter,
    })
  }
  return result
}

// A PDF destination often points to the page margin, even for right-column
// references. A matching printed label in a consecutive series is stronger
// evidence than an approximate destination. Keep geometry for URL matching.
function referenceLines(parts, h) {
  const rows = []
  for (const t of parts.sort((a, b) => a.y - b.y)) {
    if (!rows.length || t.y - rows.at(-1)[0].y > h * 0.46) rows.push([])
    rows.at(-1).push(t)
  }
  return rows.map((row) => {
    let text = '',
      last
    for (const t of row.sort((a, b) => a.x - b.x)) {
      if (
        last &&
        (t.spaceBefore || last.spaceAfter || t.x - last.x - last.w > h * 0.12)
      )
        text += ' '
      text += t.text
      last = t
    }
    return {
      text,
      left: row[0].x,
      right: Math.max(...row.map((t) => t.x + t.w)),
      y: row[0].y,
      h: Math.max(...row.map((t) => t.h)),
    }
  })
}
function referenceEntry(items, point, number, width, following, height = 0) {
  const labels = items.filter((t) => t.number && t.number < 10000)
  const near = (t) =>
    point &&
    Math.abs(t.y - point.y) <= t.h * 2.2 &&
    (point.x == null || Math.abs(t.x - point.x) <= Math.max(36, t.h * 4))
  const sameColumn = (a, b) =>
    Math.abs(a.x - b.x) < Math.max(9, a.h * 1.4) &&
    Math.abs(a.h - b.h) < a.h * 0.35
  const sequence = (t) =>
    labels.some(
      (u) =>
        sameColumn(t, u) &&
        Math.abs(u.number - t.number) === 1 &&
        (u.y - t.y) * (u.number - t.number) > t.h * 0.6,
    )
  const candidates = labels
    .filter((t) => (number ? t.number === number : near(t)))
    .filter((t) => near(t) || sequence(t))
    .sort(
      (a, b) =>
        Number(sequence(b)) - Number(sequence(a)) ||
        (point ? Math.abs(a.y - point.y) - Math.abs(b.y - point.y) : 0),
    )
  if (!candidates.length) return null
  const start = candidates[0],
    h = start.h
  if (candidates.length > 1 && !near(start) && sequence(candidates[1]))
    return null
  const marker = { x: start.x, y: start.y, number: start.number }
  const aligned = (t) => sameColumn(t, start)
  const next = labels
    .filter(
      (t) =>
        aligned(t) && t.number === start.number + 1 && t.y > start.y + h * 0.6,
    )
    .sort((a, b) => a.y - b.y)[0]
  const other = labels.filter(
    (t) =>
      t.x > start.x + width * 0.28 &&
      t.x < start.x + width * 0.65 &&
      // A running page number or an isolated publication year is not
      // evidence that a second column starts here.
      t.x < width * 0.8 &&
      (!/^\d+$/.test(t.text) || sequence(t)) &&
      t.number > start.number &&
      Math.abs(t.h - h) < h * 0.35,
  )
  const edge = other.length
    ? Math.min(...other.map((t) => t.x)) - 2
    : start.x < width * 0.27 &&
        items.some(
          (t) => t.x > width * 0.49 && t.x < width * 0.63 && t.w > width * 0.23,
        )
      ? width * 0.5
      : width
  marker.right = edge
  if (next && next.y - start.y > h * 18) return marker
  const fragments = items.filter(
    (t) =>
      t.x >= start.x - 2 &&
      t.x < edge &&
      t.y >= start.y - h * 0.42 &&
      t.y < (next ? next.y - h * 0.5 : start.y + h * 18),
  )
  const lines = []
  for (const row of referenceLines(fragments, h)) {
    // Avoid running footers and the next section after the bibliography.
    if (
      lines.length &&
      (row.y - lines.at(-1).y > h * 1.95 || row.h > h * 1.35)
    ) {
      if (next) return marker
      break
    }
    if (
      row.right > edge + 4 ||
      (lines.length && /^\[\s*\d{1,4}\s*\]/.test(row.text))
    )
      return marker
    lines.push(row)
  }
  if (!lines.length) return marker
  marker.bottom = lines.at(-1).y + h * 0.45
  if (!next) {
    if (!sequence(start)) return marker
    // At the foot of a column the rest may precede the next label in
    // the following column or on the following page. Follow one boundary.
    const adjacent = other.find((t) => t.number === start.number + 1)
    const after =
      adjacent || following?.items.find((t) => t.number === start.number + 1)
    if (
      !adjacent &&
      following === undefined &&
      height &&
      lines.at(-1).y > height * 0.68
    )
      return { ...marker, needsNext: true }
    if (after && Math.abs(after.h - h) < h * 0.35) {
      const source = adjacent ? items : following.items
      const w = adjacent ? width : following.vp.width
      const right =
        after.x < w * 0.28 &&
        source.some((t) => t.number > after.number && t.x > w * 0.47)
          ? w * 0.5
          : w
      const above = referenceLines(
        source.filter(
          (t) =>
            t.x >= after.x - 2 &&
            t.x < right &&
            t.y < after.y - h * 0.5 &&
            t.y > after.y - h * 14,
        ),
        h,
      )
      let y = after.y
      const continuation = []
      for (const line of above.reverse()) {
        if (y - line.y > h * 1.95 || line.h < h * 0.78 || line.h > h * 1.25)
          break
        if (
          line.left < after.x + h * 0.4 ||
          line.left > after.x + h * 5 ||
          line.right > right + 4 ||
          /^\[\d+\]/.test(line.text)
        )
          return marker
        continuation.unshift({ ...line, nextPage: !adjacent })
        y = line.y
      }
      lines.push(...continuation)
    }
    // Without a following label require a complete final line, so an
    // interrupted title is never offered as a copyable citation.
    if (
      !after &&
      (other.length ||
        !/[.。!?)](?:["'”’\]]*)$|(?:10\.\d{4,9}\/|https?:\/\/)\S+$/i.test(
          lines.at(-1).text,
        ))
    )
      return marker
  }
  const raw = lines
    .map((l) => l.text)
    .join('\n')
    .replace(/^(?:[\[［]\s*\d{1,4}\s*[\]］]|\(?\d{1,4}[.)]?)[ \t]*/, '')
    .replace(/\u00ad\n?/g, '')
  const text = raw
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length < 16 || text.length > 2400) return marker
  return { ...marker, raw, text, lines }
}

// Normalize one character at a time so the offsets still refer to PDF.js
// text nodes. Unbracketed numbers need a verified bibliography link.
function citationGroups(text, bare = false) {
  const normalized = text
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)))
    .replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))
    .replace(/［/g, '[')
    .replace(/］/g, ']')
    .replace(/[‐‑‒–—−⁻－]/g, '-')
    .replace(/[;，；、]/g, ',')
    .replace(/[\u200b\u2060]/g, ' ')
  const list = '\\d{1,4}(?:\\s*[,-]\\s*\\d{1,4})*'
  const bracket = '\\[\\s*' + list + '\\s*\\]'
  const pattern = new RegExp(
    bracket +
      '(?:\\s*(?:[,-]\\s*)?' +
      bracket +
      ')*' +
      (bare ? '|(?<!\\d)' + list + '(?!\\d)' : ''),
    'g',
  )
  const result = []
  for (const hit of normalized.matchAll(pattern)) {
    const value = hit[0]
      .replace(/\s/g, '')
      .replace(/\]([,-]?)\[/g, (_, sep) => sep || ',')
      .replace(/[[\]]/g, '')
    const numbers = new Set()
    for (const part of value.split(',')) {
      const [a, b = a, extra] = part.split('-').map(Number)
      if (!a || b < a || b - a >= 100 || extra != null) {
        numbers.clear()
        break
      }
      for (let n = a; n <= b; n++) numbers.add(n)
      if (numbers.size > 100) break
    }
    if (numbers.size && numbers.size <= 100)
      result.push({
        index: hit.index,
        end: hit.index + hit[0].length,
        numbers: [...numbers],
      })
  }
  return result
}

// A single link can cover an entire superscript like 3–5 but point only to
// entry 3. Reassemble the printed text, including punctuation split across
// spans, and test the actual glyph bounds rather than the whole line.
function printedCitation(doc, page, event, link, key, selection = {}) {
  const box = link?.getBoundingClientRect()
  if (link && (!box.width || !box.height)) return null
  const x = event.clientX,
    y = event.clientY
  const runs = []
  let text = ''
  const layer = page.querySelector?.('.textLayer')
  if (!layer) return null
  // PDF search highlights can split one span into nested text nodes.
  const walker = doc.createTreeWalker(layer, 4 /* SHOW_TEXT */)
  const digit = /[\d０-９⁰¹²³⁴⁵⁶⁷⁸⁹]/
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue) continue
    // Reading order can put a section number immediately after the last
    // superscript on a line. Keep consecutive digits together only when
    // they touch on the page (e.g. a search result split inside "39").
    const previous = runs.at(-1)?.node
    if (
      previous &&
      digit.test(previous.nodeValue.at(-1)) &&
      digit.test(node.nodeValue[0])
    ) {
      const range = doc.createRange()
      range.setStart(previous, previous.nodeValue.length - 1)
      range.setEnd(previous, previous.nodeValue.length)
      const before = range.getBoundingClientRect()
      range.setStart(node, 0)
      range.setEnd(node, 1)
      const after = range.getBoundingClientRect()
      const tolerance = Math.min(before.height, after.height) * 0.32
      if (
        Math.abs(before.top - after.top) > tolerance ||
        Math.abs(before.right - after.left) > tolerance
      )
        text += '\ufffc'
    }
    runs.push({ node, start: text.length })
    text += node.nodeValue
  }
  if (!key) {
    selection.figure = printedFigure(doc, runs, text, x, y, box)
    if (selection.figure) return null
  }
  let i = 0
  for (const hit of citationGroups(text, !!key)) {
    const bare = !/[\[［]/.test(text[hit.index])
    if (
      bare &&
      (hit.numbers.length === 1 ||
        (key?.number && !hit.numbers.includes(key.number)))
    )
      continue
    while (runs[i + 1]?.start <= hit.index) i++
    let overlaps = false,
      previous
    for (let j = i; j < runs.length && runs[j].start < hit.end; j++) {
      const { node, start } = runs[j]
      const range = doc.createRange()
      range.setStart(node, Math.max(0, hit.index - start))
      range.setEnd(node, Math.min(node.nodeValue.length, hit.end - start))
      const r = range.getBoundingClientRect()
      if (!r.width || !r.height) continue
      // Never join unbracketed numbers across columns or unrelated lines.
      if (
        bare &&
        previous &&
        (Math.abs(r.top - previous.top) > r.height * 0.75 ||
          Math.abs(r.left - previous.right) > r.height * 1.5)
      ) {
        overlaps = false
        break
      }
      previous = r
      overlaps ||= box
        ? r.left < box.right &&
          r.right > box.left &&
          r.top < box.bottom &&
          r.bottom > box.top
        : x >= r.left - 1 &&
          x <= r.right + 1 &&
          y >= r.top - 1 &&
          y <= r.bottom + 1
    }
    if (!overlaps) continue
    // A link can span the entire group, or just one glyph. Select the
    // number actually clicked, even if its destination targets the first.
    if (hit.numbers.length > 1) {
      const flat = text
        .slice(hit.index, hit.end)
        .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)))
        .replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))
      let j = i
      for (const token of flat.matchAll(/\d+/g)) {
        const begin = token.index + hit.index,
          end = begin + token[0].length
        while (runs[j + 1]?.start <= begin) j++
        const first = runs[j],
          rg = doc.createRange()
        rg.setStart(first.node, begin - first.start)
        while (runs[j + 1]?.start < end) j++
        rg.setEnd(runs[j].node, end - runs[j].start)
        const box = rg.getBoundingClientRect()
        if (
          x >= box.left - 1 &&
          x <= box.right + 1 &&
          y >= box.top - 2 &&
          y <= box.bottom + 2
        ) {
          selection.number = Number(token[0])
          break
        }
      }
    }
    return hit.numbers
  }
  return null
}

function referenceMembers(numbers, key, link) {
  if (key?.number && !numbers.includes(key.number))
    key = { name: key.name, number: null }
  return numbers.map((number) => {
    // An anonymous link may cover the last digit or the whole group. Only
    // reuse it if there is exactly one candidate.
    if (key?.number ? number === key.number : numbers.length === 1)
      return { number, link, name: key?.name }
    // Try the publisher's own destination convention for intermediate
    // entries. Never reuse the first link's annotation for another number.
    const name = key?.number
      ? key.name.replace(/\d+$/, (digits) =>
          String(number).padStart(
            digits.startsWith('0') ? digits.length : 1,
            '0',
          ),
        )
      : undefined
    return { number, name }
  })
}

// Only parse identifiers and URLs actually present in this entry. No lookup.
function referenceLinks(text, urls = []) {
  const links = new Map()
  const add = (label, href) => {
    if (!links.has(label)) links.set(label, { label, href })
  }
  const trim = (s) => {
    s = s.replace(/[.,;:!?，。；：、]+$/u, '')
    let extra = s.split(')').length - s.split('(').length
    while (extra-- > 0 && s.endsWith(')')) s = s.slice(0, -1)
    return s
  }
  const doi = (s) => {
    const id = trim(s)
    if (/^10\.\d{4,9}\/(?=.*[a-z\d])[-.();/:_+a-z\d]+$/i.test(id))
      add('DOI', 'https://doi.org/' + id)
  }
  const pubmed = (id) => {
    if (/^[1-9]\d{0,8}$/.test(id))
      add('PubMed', 'https://pubmed.ncbi.nlm.nih.gov/' + id + '/')
  }
  const arxiv = (id) => {
    if (/^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v[1-9]\d*)?$/i.test(id))
      add('arXiv', 'https://arxiv.org/abs/' + id)
  }
  const visit = (raw) => {
    if (
      typeof raw !== 'string' ||
      !/^https?:\/\//i.test(raw) ||
      /[\s\\\x00-\x1f]/.test(raw) ||
      raw.length > 2048
    )
      return
    try {
      const u = new URL(trim(raw))
      const host = u.hostname.replace(/^www\./, '')
      if (
        u.username ||
        u.password ||
        u.port ||
        !/\.[a-z]{2,}$/i.test(host) ||
        /\.(?:localhost|local|internal)$/i.test(host)
      )
        return
      const path = decodeURIComponent(u.pathname.slice(1))
      if (host === 'doi.org' || host === 'dx.doi.org') return doi(path)
      if (host === 'pubmed.ncbi.nlm.nih.gov')
        return pubmed(path.replace(/\/$/, ''))
      if (host === 'ncbi.nlm.nih.gov' && path.startsWith('pubmed/'))
        return pubmed(path.split('/')[1])
      if (host === 'arxiv.org' && /^(?:pdf|abs|html)\//.test(path))
        return arxiv(path.slice(path.indexOf('/') + 1).replace(/\.pdf$/i, ''))
      if (u.protocol !== 'https:') return
      const publisher = path.match(
        /(?:^|\/)doi\/(?:abs\/|full\/|pdf\/)?(10\.\d{4,9}\/.+)$/i,
      )
      if (publisher) doi(publisher[1])
      for (const key of [...u.searchParams.keys()]) {
        if (
          /^(?:utm_.+|gclid|fbclid|msclkid|mc_[ce]id|referrer|tracking)$/i.test(
            key,
          )
        )
          u.searchParams.delete(key)
      }
      u.hash = ''
      add('Source', u.href)
    } catch {}
  }
  const body = String(text || '')
    .replace(/[\u00ad\u200b]/g, '')
    .replace(
      /((?:10\.\d{4,9}\/|https?:\/\/)[^\s]*?[-/_:])[\t ]*\r?\n\s*(?=[a-z\d])/gi,
      '$1',
    )
    .replace(
      /(10\.\d{4,9}\/[-.();/:_+a-z\d]*[a-z\d])[\t ]*\r?\n\s*(?=\d)/gi,
      '$1',
    )
    .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s<>"'\[\]]+/gi, (raw) => {
      visit(raw)
      return ' '
    })
  const printed = body.match(/\b10\.\d{4,9}\/\s*[-.();/:_+a-z\d]+/i)
  if (printed) doi(printed[0].replace(/\s+/g, ''))
  const pm = body.match(/\bPMID\s*[:#]?\s*(\d+)\b/i)
  if (pm) pubmed(pm[1])
  const preprint = body.match(/\barxiv\s*:\s*([a-z\d./-]+)/i)
  if (preprint) arxiv(trim(preprint[1]))
  for (const raw of urls) visit(raw)
  return ['DOI', 'PubMed', 'arXiv', 'Source']
    .map((key) => links.get(key))
    .filter(Boolean)
}

// PDF.js supplies text runs, not figure boxes. Group nearby runs on a
// baseline but keep a journal gutter and separate table cells intact.
function figureLines(items, width, height) {
  const rows = []
  const parts = items.filter(
    (t) =>
      t.text &&
      t.h > 0 &&
      t.w >= 0 &&
      t.x >= 0 &&
      t.x < width &&
      t.y > 0 &&
      t.y <= height,
  )
  for (const t of parts.sort((a, b) => a.y - b.y)) {
    const start = rows.at(-1)?.[0]
    if (!start || t.y - start.y > start.h * 0.42) rows.push([])
    rows.at(-1).push(t)
  }
  const lines = []
  for (const row of rows) {
    let line
    for (const t of row.sort((a, b) => a.x - b.x)) {
      const gap = t.x - line?.right
      const gutter = line?.right < width / 2 && t.x >= width / 2
      if (!line || gap > Math.min((gutter ? 0.75 : 1.4) * t.h, width * 0.025)) {
        line = { left: t.x, right: t.x + t.w, y: t.y, h: t.h, text: t.text }
        lines.push(line)
      } else {
        if (gap > t.h * 0.12 || t.spaceBefore || line.spaceAfter)
          line.text += ' '
        line.text += t.text
        line.right = Math.max(line.right, t.x + t.w)
      }
      line.spaceAfter = t.spaceAfter
    }
  }
  return lines
}
function figureLabel(text) {
  const match = text
    .normalize('NFKC')
    .match(
      /^(fig(?:ure)?\.?|tab(?:le)?\.?|tbl\.?|图|圖|表)\s*(S?\d+(?:\.\d+)*[a-z]?|[IVXLCDM]+)(?![\da-z])\s*(.*)$/i,
    )
  if (!match) return null
  // A sentence starting “Figure 2 shows …” is a mention, not a caption.
  const tail = match[3].replace(/^\([a-z]\)\s*/i, '')
  if (
    /^(?:[,;)]|[-–—]\s*\d|(?:and|or|shows?|lists?|illustrates?|summari[sz]es?|demonstrates?|compares?|reveals?|displays?|provides?|indicates?|reports?|presents?|contains?|depicts?|gives?|is|are|was|were|can|has|in|of|above|below)\b|中|所示|显示|展示|给出|列出|和)/i.test(
      tail,
    )
  )
    return null
  return {
    kind: /^(?:f|图|圖)/i.test(match[1]) ? 'Figure' : 'Table',
    number: match[2].toUpperCase(),
  }
}
function figureRegion(items, width, height, kind, number, point = null) {
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height))
    return null
  const lines = figureLines(items, width, height)
  const matches = []
  const mid = width / 2
  for (const title of lines) {
    const label = figureLabel(title.text)
    if (label?.kind !== kind || label.number !== String(number).toUpperCase())
      continue
    const { h, y } = title
    const right = title.left >= mid - 1
    const split =
      right ||
      (title.right <= mid &&
        lines.some(
          (t) =>
            t.left >= mid &&
            t.right - t.left > width * 0.16 &&
            Math.abs(t.y - y) < height * 0.35,
        ))
    const left = right ? mid : 0
    const edge = split && !right ? mid : width
    const column = lines.filter((t) => t.left >= left - 1 && t.left < edge)
    // Refuse a reference embedded halfway through a line.
    if (column.some((t) => t.left < title.left && Math.abs(t.y - y) < h * 0.45))
      continue
    let last = title,
      caption = title.text
    for (const t of column) {
      if (t.y <= last.y + h * 0.5) continue
      if (
        t.y - last.y > h * 1.65 ||
        t.y - y > h * 15 ||
        Math.abs(t.h - h) > h * 0.25 ||
        figureLabel(t.text) ||
        (Math.abs(t.left - title.left) > h * 4 &&
          Math.abs(t.left + t.right - title.left - title.right) > h * 4) ||
        column.some((s) => s !== t && Math.abs(s.y - t.y) < h * 0.4) ||
        (/[.!?。]$/.test(last.text) &&
          last.right - last.left < (edge - left) * 0.55)
      )
        break
      caption += ' ' + t.text
      last = t
    }
    // Axis labels and data cells lie inside the visual. Long prose lines
    // or a neighbouring caption mark its outer edge instead.
    const boundary = (t) =>
      figureLabel(t.text) ||
      ((t.right - t.left > (edge - left) * 0.45 ||
        (Math.abs(t.left - title.left) < h &&
          /[.?!。]$/.test(t.text) &&
          t.text.split(/\s+/).length >= 4)) &&
        t.text.length >= 22 &&
        !column.some((s) => s !== t && Math.abs(s.y - t.y) < h * 0.4))
    const above = column.filter((t) => t.y < y - h * 0.5).reverse()
    const below = column.filter((t) => t.y > last.y + h * 0.5)
    const prev = above.find(boundary),
      next = below.find(boundary)
    const anchor =
      Number.isFinite(point?.y) &&
      (point.x == null || (point.x >= left - h && point.x <= edge + h))
    let top = Math.max(0, y - h * 1.65)
    let bottom = Math.min(height, last.y + h * 0.85)
    const before = Math.max(0, y - height * 0.65, prev ? prev.y + h * 0.4 : 0)
    const after = Math.min(
      height,
      last.y + height * 0.65,
      next ? next.y - next.h * 1.3 : height,
    )
    // Tables conventionally open with a heading. A label in the top
    // margin can also introduce a figure if there is no room above it.
    const heading =
      y < height * 0.13 && after - last.y > Math.max(1.5 * (y - before), h * 6)
    if (kind === 'Table' || heading) {
      bottom = after
      const cells = below.filter((t) => t.y < after && t.y < height * 0.97)
      if (kind === 'Table' && cells.length >= 2)
        bottom = Math.min(after, cells.at(-1).y + h * 2)
    } else {
      top = before
      if (anchor && point.y >= before && point.y < y - h * 4)
        top = Math.max(before, point.y - h)
    }
    if (bottom - top < last.y - y + h * 4) continue
    const crop = {
      x: left,
      y: top,
      width: edge - left,
      height: bottom - top,
      caption,
    }
    const near = anchor && point.y >= top - h && point.y <= bottom + h
    matches.push({ crop, near })
  }
  const anchored = matches.filter((m) => m.near)
  if (anchored.length === 1) return anchored[0].crop
  return matches.length === 1 ? matches[0].crop : null
}

// Match only web annotations inside the selected entry. The page may have
// a second column of links on the very same baselines.
function referenceURLs(lines, annotations, vp) {
  const urls = []
  if (!vp?.convertToViewportRectangle) return urls
  for (const a of annotations || []) {
    if (
      a.subtype !== 'Link' ||
      typeof a.url !== 'string' ||
      a.rect?.length !== 4
    )
      continue
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect)
    const x = (x1 + x2) / 2,
      y = (y1 + y2) / 2
    if (
      lines.some(
        (t) =>
          x >= t.left - 1 &&
          x <= t.right + 1 &&
          y >= t.y - t.h * 1.1 &&
          y < t.y + t.h * 0.24,
      )
    )
      urls.push(a.url)
  }
  return urls
}

class ReferencePreview {
  constructor(marks) {
    this.marks = marks
  }
  bind(doc) {
    const p = this.marks.p
    p.registerDomEvent(doc, 'click', (event) => this.handle(event, doc), true)
    p.registerDomEvent(
      doc,
      'mousedown',
      (event) => {
        const current = this.active
        if (current && !current.el.contains(event.target)) this.close()
      },
      true,
    )
    p.registerDomEvent(doc, 'keydown', (event) => {
      if (event.key === 'Escape' && this.active?.doc === doc) this.close()
    })
    if (doc.defaultView)
      p.registerDomEvent(doc.defaultView, 'resize', () => {
        if (this.active?.doc === doc) this.place(this.active)
      })
  }
  close() {
    const active = this.active
    if (!active) return
    this.active = null
    active.task?.cancel()
    for (const child of active.children || []) child.task?.cancel()
    active.el.remove()
  }
  check() {
    const s = this.active
    if (s && !this.current(s)) this.close()
    const back = this.returnPoint
    if (back && !this.canReturn(back)) this.clearReturn()
  }
  canReturn(back) {
    return (
      this.returnPoint === back &&
      !this.marks.dead &&
      back.leaf.view?.file === back.file &&
      !!back.leaf.view.containerEl.offsetWidth &&
      this.marks.viewer(back.leaf)?.pdfDocument === back.pdf &&
      back.el.isConnected !== false
    )
  }
  clearReturn() {
    this.returnPoint?.el.remove()
    this.returnPoint = null
  }
  openPage(s, page, destArray) {
    if (!this.current(s)) return
    const viewer = this.marks.viewer(s.leaf)
    const pane = viewer.container
    const source = viewer.currentPageNumber || s.sourcePage
    const frame = () =>
      viewer.getPageView?.(source - 1)?.div?.getBoundingClientRect()
    const rect = frame()
    const box = pane?.getBoundingClientRect?.()
    const top = pane?.scrollTop,
      left = pane?.scrollLeft
    this.close()
    this.clearReturn()
    viewer.scrollPageIntoView({ pageNumber: page, destArray })
    const parent = s.leaf.view.containerEl
    if (!parent.createDiv || !pane) return
    const el = parent.createDiv({
      cls: 'boann-return',
      attr: { role: 'group', 'aria-label': 'Return to reading' },
    })
    const back = (this.returnPoint = {
      el,
      leaf: s.leaf,
      file: s.file,
      pdf: s.pdf,
      doc: s.doc,
    })
    const jump = el.createEl('button', {
      text: 'Back to p. ' + source,
      attr: { title: 'Back to reading' },
    })
    const dismiss = el.createEl('button', {
      attr: { 'aria-label': 'Dismiss return shortcut', title: 'Dismiss' },
    })
    require('obsidian').setIcon(dismiss, 'x')
    dismiss.onclick = () => {
      if (this.returnPoint === back) this.clearReturn()
    }
    jump.onclick = () => {
      if (this.returnPoint !== back) return
      if (!this.canReturn(back)) return this.clearReturn()
      this.clearReturn()
      viewer.scrollPageIntoView({ pageNumber: source })
      // Preserve the same point on the source page after zoom or resizing.
      const now = frame(),
        bounds = pane.getBoundingClientRect?.()
      if (
        rect?.width &&
        rect.height &&
        now?.width &&
        now.height &&
        box &&
        bounds
      ) {
        pane.scrollTop +=
          now.top -
          bounds.top +
          ((box.top - rect.top) * now.height) / rect.height
        pane.scrollLeft +=
          now.left -
          bounds.left +
          ((box.left - rect.left) * now.width) / rect.width
      } else {
        if (Number.isFinite(top)) pane.scrollTop = top
        if (Number.isFinite(left)) pane.scrollLeft = left
      }
      this.marks.p?.progress?.visit(s.leaf, true)
    }
  }
  current(s) {
    return (
      this.active === (s.group || s) &&
      (!s.group || s.group.children.includes(s)) &&
      !this.marks.dead &&
      s.leaf.view?.file === s.file &&
      !!s.leaf.view.containerEl.offsetWidth &&
      this.marks.viewer(s.leaf)?.pdfDocument === s.pdf
    )
  }
  handle(event, doc) {
    if (
      this.marks.dead ||
      this.marks.p.settings?.referencePreview === false ||
      event.button !== 0 ||
      event.defaultPrevented ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey
    )
      return
    const target = event.target
    const link = target.closest?.('.annotationLayer .linkAnnotation a')
    const text = target.closest?.('.textLayer')
    if (!link && !text) return
    if (
      !link &&
      (event.detail > 1 || doc.getSelection()?.isCollapsed === false)
    )
      return
    const page = target.closest('.page[data-page-number]')
    if (!page) return
    const leaf = this.marks
      .leaves()
      .find((l) => l.view.containerEl.contains(page))
    if (!leaf) return
    const pdf = this.marks.viewer(leaf)?.pdfDocument
    if (!pdf) return
    const href = link?.getAttribute('href')
    if (link && !href?.startsWith('#')) return
    const hint = figureKey(href)
    const excluded =
      nonReferenceLink(href) ||
      /^#(?:fig(?:ure)?|table|section|eq(?:uation)?)[._:-]/i.test(href)
    if (excluded && !hint && !/^#(?:page=|fig|tab|tbl)/i.test(href)) return
    const key = citationKey(href)
    const selection = {}
    const numbers = printedCitation(doc, page, event, link, key, selection)
    const figure =
      selection.figure ||
      (hint && link.getBoundingClientRect().width > 0 ? hint : null)
    if (!figure && (excluded || (!key && !numbers))) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const base = {
      doc,
      leaf,
      pdf,
      file: leaf.view.file,
      sourcePage: Number(page.dataset.pageNumber),
      x: event.clientX,
      y: event.clientY,
    }
    if (figure) return this.show({ ...base, figure, link, name: hint?.name })
    const members = referenceMembers(numbers || [key.number], key, link)
    this.show({
      ...base,
      ...members[0],
      members,
      selected: Math.max(
        0,
        members.findIndex(
          (m) => m.number === (selection.number || key?.number),
        ),
      ),
    })
  }
  place(s) {
    if (s.group) s = s.group
    const { innerWidth: w, innerHeight: h } = s.doc.defaultView
    const pane = s.leaf.view.containerEl.getBoundingClientRect()
    const width = s.el.offsetWidth
    const left = Math.max(10, pane.left + 12),
      right = Math.min(w - 10, pane.right - 12) - width
    let x = right
    if (right < s.x + 20) {
      if (left + width < s.x - 20) x = left
      else if (w - pane.right >= width + 22) x = pane.right + 10
      else if (pane.left >= width + 22) x = pane.left - width - 10
      else x = Math.max(10, (pane.left + pane.right - width) / 2)
    }
    const inline = s.x >= x - 16 && s.x <= x + width + 16
    const below = h - s.y - 30,
      above = s.y - 30
    s.el.style.maxHeight = (inline ? Math.max(below, above) : h - 24) + 'px'
    const height = s.el.offsetHeight
    const y = inline
      ? below >= above
        ? s.y + 18
        : s.y - height - 18
      : s.y - 48
    s.el.style.left = Math.max(10, Math.min(w - width - 10, x)) + 'px'
    s.el.style.top = Math.max(10, Math.min(h - height - 10, y)) + 'px'
  }
  show(s) {
    this.close()
    this.active = s
    const title = s.figure
      ? s.figure.kind + ' ' + s.figure.number
      : s.number
        ? 'Reference ' + s.number
        : 'Reference'
    const el = (s.el = s.doc.body.createDiv({
      cls: s.figure ? 'boann-ref boann-figure' : 'boann-ref',
      attr: {
        role: 'region',
        'aria-label': s.figure ? title + ' preview' : 'Reference preview',
      },
    }))
    const header = el.createDiv('boann-ref-head')
    s.label = header.createEl('strong', {
      text: title,
    })
    s.pageLabel = header.createSpan()
    const close = header.createEl('button', {
      attr: { 'aria-label': 'Close preview', title: 'Close (Esc)' },
    })
    require('obsidian').setIcon(close, 'x')
    close.onclick = () => this.close()
    if (s.figure) return this.showFigure(s)
    if (s.members?.length > 1) {
      s.pages = new Map()
      s.nav = el.createDiv({
        cls: 'boann-ref-nav',
        attr: { role: 'group', 'aria-label': 'Select a reference' },
      })
      s.tabs = s.members.map((member, index) => {
        const button = s.nav.createEl('button', {
          text: String(member.number),
          attr: { 'aria-label': 'Reference ' + member.number },
        })
        button.onclick = () => this.showGroup(s, index)
        button.onkeydown = (e) => {
          const next = {
            ArrowLeft: index - 1,
            ArrowRight: index + 1,
            Home: 0,
            End: s.members.length - 1,
          }[e.key]
          if (!s.tabs[next]) return
          e.preventDefault()
          e.stopPropagation()
          this.showGroup(s, next)
          s.tabs[next].focus({ preventScroll: true })
        }
        return button
      })
      s.panel = el.createDiv('boann-ref-panel')
      return this.showGroup(s, s.selected || 0)
    }
    return this.showEntry(s, el)
  }
  showGroup(s, index) {
    if (!this.current(s) || !s.members[index]) return
    if (s.children?.[0]?.number === s.members[index].number) return
    for (const old of s.children || []) old.task?.cancel()
    s.panel.empty()
    s.selected = index
    const { doc, leaf, file, pdf, sourcePage, label, pageLabel } = s
    const child = {
      doc,
      leaf,
      file,
      pdf,
      sourcePage,
      label,
      pageLabel,
      ...s.members[index],
      group: s,
    }
    s.children = [child]
    label.setText('Reference ' + child.number)
    pageLabel.setText('')
    s.tabs.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index))
      button.tabIndex = i === index ? 0 : -1
    })
    const tab = s.tabs[index]
    if (
      tab.offsetTop < s.nav.scrollTop ||
      tab.offsetTop + tab.offsetHeight > s.nav.scrollTop + s.nav.clientHeight
    )
      s.nav.scrollTop = Math.max(
        0,
        tab.offsetTop - (s.nav.clientHeight - tab.offsetHeight) / 2,
      )
    return this.showEntry(child, s.panel)
  }
  showEntry(s, el) {
    s.body = el.createDiv({
      cls: 'boann-ref-body',
      attr: { 'aria-live': 'polite' },
      text: 'Finding reference…',
    })
    s.footer = el.createDiv('boann-ref-footer')
    this.place(s)
    return this.load(s).catch(() => {
      if (!this.current(s)) return
      s.body.setText(
        'Reference unavailable. Try the PDF’s original link or check its bibliography.',
      )
      this.place(s)
    })
  }
  async linked(s) {
    if (s.name) {
      try {
        return await resolveReference(s.pdf, s.name)
      } catch {}
    }
    if (!this.current(s)) return
    const id = s.link?.closest('[data-annotation-id]')?.dataset.annotationId
    if (!id) return
    const source = await s.pdf.getPage(s.sourcePage)
    const annotations = await source.getAnnotations({ intent: 'display' })
    const hit = annotations.find(
      (a) =>
        a.id === id && a.subtype === 'Link' && a.dest && !a.url && !a.action,
    )
    return hit ? resolveReference(s.pdf, hit.dest) : null
  }
  async readPage(s, page) {
    const target = await s.pdf.getPage(page)
    if (!this.current(s)) return
    const vp = target.getViewport({ scale: 1 })
    const content = vp.rotation
      ? null
      : await target.getTextContent().catch(() => null)
    return {
      target,
      vp,
      items: content ? referenceItems(vp, content.items) : [],
    }
  }
  async pageData(s, page) {
    const root = s.group || s
    const pages = root.pages || (root.pages = new Map())
    if (!pages.has(page)) pages.set(page, this.readPage(root, page))
    return pages.get(page)
  }
  async entryLinks(entry, data, following) {
    const urls = []
    for (const [page, nextPage] of [
      [data, false],
      [following, true],
    ]) {
      if (!page?.target?.getAnnotations) continue
      const lines = entry.lines.filter((l) => !!l.nextPage === nextPage)
      if (!lines.length) continue
      try {
        if (!page.links)
          page.links = page.target.getAnnotations({ intent: 'display' })
        urls.push(...referenceURLs(lines, await page.links, page.vp))
      } catch {}
    }
    return referenceLinks(entry.raw, urls)
  }
  async findEntry(s, resolved) {
    // Check the linked page first. If its label disagrees with the printed
    // number, also look for a confirmed numbered sequence in the bibliography.
    const last = s.pdf.numPages
    const pages = new Set()
    if (resolved) pages.add(resolved.page)
    if (s.number)
      for (let i = last; i >= Math.max(1, s.sourcePage, last - 15); i--)
        pages.add(i)
    let fallback
    for (const page of pages) {
      if (!this.current(s)) return
      const data = await this.pageData(s, page).catch(() => null)
      if (!this.current(s)) return
      if (!data) continue
      const { vp, items } = data
      const direct = page === resolved?.page
      const point = direct ? referencePoint(vp, resolved.dest) : null
      let entry =
        s.number || point
          ? referenceEntry(
              items,
              point,
              s.number,
              vp.width,
              undefined,
              vp.height,
            )
          : null
      let following
      if (entry?.needsNext) {
        following =
          page < last
            ? await this.pageData(s, page + 1).catch(() => null)
            : null
        if (!this.current(s)) return
        entry = referenceEntry(
          items,
          point,
          s.number,
          vp.width,
          following,
          vp.height,
        )
      }
      if (entry?.text) return { page, entry, data, following }
      if (entry || (direct && !fallback))
        fallback = { page, entry, data, point }
      if (entry || (direct && !s.number)) break
    }
    return fallback
  }
  async load(s) {
    const resolved =
      s.link || s.name ? await this.linked(s).catch(() => null) : null
    if (!this.current(s)) return
    const match = await this.findEntry(s, resolved)
    if (!this.current(s)) return
    if (!match) {
      s.body.setText(
        'No matching entry in the last 16 pages. Check the bibliography for this number.',
      )
      this.place(s)
      return
    }
    const { page, entry, data, following, point } = match
    const { target, vp } = data
    const spans = entry?.lines?.some((l) => l.nextPage)
    s.pageLabel.setText(spans ? 'pp. ' + page + '–' + (page + 1) : 'p. ' + page)
    if (entry?.number) s.label?.setText('Reference ' + entry.number)
    s.body.empty()
    const go = s.footer.createEl('button', {
      text: 'Open page',
      cls: 'boann-ref-go',
    })
    go.onclick = () => {
      if (!this.current(s)) return
      if (!entry && resolved) this.openPage(s, page, resolved.dest)
      else {
        const [x, y] = vp.convertToPdfPoint(
          Math.max(0, entry.x - 6),
          Math.max(0, entry.y - 20),
        )
        this.openPage(s, page, [null, { name: 'XYZ' }, x, y, null])
      }
    }
    if (entry?.text) {
      s.body.setText(entry.text)
      const copy = s.footer.createEl('button', { text: 'Copy reference' })
      copy.onclick = async () => {
        try {
          await s.doc.defaultView.navigator.clipboard.writeText(entry.text)
          copy.setText('Copied')
        } catch {
          new Notice('Select the reference text to copy it manually.')
        }
      }
      this.place(s)
      const links = await this.entryLinks(entry, data, following)
      if (!this.current(s)) return
      const compact = referenceWithoutIdentifier(entry.text, links)
      if (compact !== entry.text) s.body.setText(compact)
      const save = s.footer.createEl('button', {
        text: 'Save',
        cls: 'boann-ref-save',
        attr: {
          title: 'Save for later in the reading note',
          'aria-label': 'Save reference for later',
        },
      })
      save.onclick = async () => {
        if (save.disabled || !this.current(s)) return
        save.disabled = true
        try {
          const added = await this.marks.saveReference(s.file, {
            number: entry.number || s.number,
            text: entry.text,
            page: s.sourcePage,
            links,
          })
          if (!this.current(s)) return
          save.setText('Saved')
          save.setAttribute('aria-label', 'Reference saved')
          if (!added) new Notice('Already saved in this note.')
        } catch (e) {
          save.disabled = false
          new Notice(
            e.code
              ? 'Could not update the reading note. Check vault permissions.'
              : e.message,
          )
        }
      }
      if (links.length) {
        const row = s.body.createDiv('boann-ref-links')
        for (const { label, href } of links) {
          const host = new URL(href).hostname
          row.createEl('a', {
            text: label === 'Source' ? host : label,
            attr: {
              href,
              target: '_blank',
              rel: 'noopener noreferrer',
              title: href,
              'aria-label': 'Open ' + label + ' on ' + host,
            },
          })
        }
      }
    } else {
      // Do not allocate or stack full-page canvases automatically.
      s.body.setText(
        'Could not isolate this reference as text. View the source here without leaving your page.',
      )
      const view = s.footer.createEl('button', { text: 'View source' })
      view.onclick = async () => {
        if (!this.current(s) || view.disabled) return
        view.disabled = true
        s.body.empty()
        try {
          await this.pagePreview(s, target, vp, entry || point)
          if (this.current(s)) view.remove()
        } catch {
          if (!this.current(s)) return
          s.body.setText(
            'Page preview unavailable. Choose Open page to see the original.',
          )
          view.remove()
        }
        if (this.current(s)) this.place(s)
      }
    }
    if (this.current(s)) this.place(s)
  }
  async showFigure(s) {
    s.body = s.el.createDiv({
      cls: 'boann-ref-body',
      attr: { 'aria-live': 'polite' },
      text: 'Finding ' + s.figure.kind.toLowerCase() + '…',
    })
    s.footer = s.el.createDiv('boann-ref-footer')
    this.place(s)
    try {
      const resolved = s.link ? await this.linked(s).catch(() => null) : null
      if (!this.current(s)) return
      const match = await this.findFigure(s, resolved)
      if (!this.current(s)) return
      if (!match) {
        s.body.setText(
          'No matching caption nearby. Try the PDF’s original link or search for the caption.',
        )
        return
      }
      const { page, data, region } = match
      const { vp, target } = data
      s.pageLabel.setText('p. ' + page)
      const go = s.footer.createEl('button', {
        text: 'Open page',
        cls: 'boann-ref-go',
      })
      go.onclick = () => {
        if (!region) return this.openPage(s, page, resolved.dest)
        const [x, y] = vp.convertToPdfPoint(region.x, region.y)
        this.openPage(s, page, [null, { name: 'XYZ' }, x, y, null])
      }
      if (region) await this.drawFigure(s, target, region)
      else {
        s.body.setText(
          'Could not isolate the caption. View the linked page here or open it in the reader.',
        )
        const source = s.footer.createEl('button', { text: 'View source' })
        source.onclick = async () => {
          if (!this.current(s)) return
          source.remove()
          s.body.empty()
          try {
            await this.pagePreview(
              s,
              target,
              vp,
              referencePoint(vp, resolved.dest),
            )
          } catch {
            if (this.current(s))
              s.body.setText(
                'Preview unavailable. Choose Open page to see the original.',
              )
          }
          if (this.current(s)) this.place(s)
        }
      }
    } catch {
      if (this.current(s))
        s.body.setText('Preview unavailable. Check the original PDF.')
    } finally {
      if (this.current(s)) this.place(s)
    }
  }
  async findFigure(s, resolved) {
    const { kind, number } = s.figure
    const pages = new Set()
    if (resolved) pages.add(resolved.page)
    // Figures often follow the first mention or appear after the references.
    // Keep the lookup bounded, with only one text request in flight.
    pages.add(s.sourcePage)
    for (let n = 1; n <= 6; n++) {
      if (s.sourcePage + n <= s.pdf.numPages) pages.add(s.sourcePage + n)
      if (s.sourcePage > n) pages.add(s.sourcePage - n)
    }
    for (let i = s.pdf.numPages; i > Math.max(0, s.pdf.numPages - 4); i--)
      pages.add(i)
    let fallback
    for (const page of pages) {
      if (!this.current(s)) return
      const data = await this.readPage(s, page).catch(() => null)
      if (!this.current(s)) return
      if (!data) continue
      const direct = page === resolved?.page
      const point = direct ? referencePoint(data.vp, resolved.dest) : null
      const region = figureRegion(
        data.items,
        data.vp.width,
        data.vp.height,
        kind,
        number,
        point,
      )
      if (region) return { page, data, region }
      if (direct) fallback = { page, data }
    }
    return fallback
  }
  async drawFigure(s, page, region) {
    const { x, y, width, height, caption } = region
    const scale = Math.min(4, 2400 / width, 2400 / height)
    if (
      !(scale > 0 && width > 0 && height > 0) ||
      !Number.isFinite(x + y + width + height)
    )
      throw Error('Invalid figure dimensions')
    const view = page.getViewport({ scale })
    s.body.empty()
    const box = s.body.createDiv({
      cls: 'boann-ref-image boann-figure-frame',
      attr: { tabindex: '0', 'aria-label': 'Scroll preview' },
    })
    const canvas = box.createEl('canvas', {
      attr: { role: 'img', 'aria-label': caption },
    })
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(height * scale)
    // Draw only the crop. The main PDF viewer keeps its scroll and zoom.
    const task = (s.task = page.render({
      canvasContext: canvas.getContext('2d'),
      viewport: view,
      // Hidden windows suspend animation frames. PDF.js can still render
      // to an offscreen canvas using its non-interactive rendering path.
      intent: s.doc?.hidden ? 'print' : 'display',
      transform: [1, 0, 0, 1, -x * scale, -y * scale],
      annotationMode: 0,
    }))
    await task.promise
    if (!this.current(s)) return
    s.task = null
    const zoom = s.footer.createEl('button', {
      text: 'Zoom in',
      attr: { 'aria-pressed': 'false' },
    })
    let enlarged = false
    const toggle = (fx, fy) => {
      if (!this.current(s)) return
      enlarged = !enlarged
      box.classList.toggle('is-zoomed', enlarged)
      zoom.setText(enlarged ? 'Fit' : 'Zoom in')
      zoom.setAttribute('aria-pressed', String(enlarged))
      this.place(s)
      box.scrollLeft = enlarged
        ? canvas.clientWidth * fx - box.clientWidth / 2
        : 0
      box.scrollTop = enlarged
        ? canvas.clientHeight * fy - box.clientHeight / 2
        : 0
    }
    zoom.onclick = () => toggle(0.5, 0.5)
    canvas.onclick = (event) =>
      toggle(
        event.offsetX / canvas.clientWidth,
        event.offsetY / canvas.clientHeight,
      )
  }
  async pagePreview(s, page, vp, point) {
    // Render independently of the live viewer. Limit the backing bitmap
    // even when a PDF declares a very large page size.
    const scale = Math.min(3, 2200 / vp.width, 2600 / vp.height)
    const view = page.getViewport({ scale })
    const box = s.body.createDiv({
      cls: 'boann-ref-image',
      attr: { tabindex: '0', 'aria-label': 'Reference page preview' },
    })
    const canvas = box.createEl('canvas')
    canvas.width = Math.ceil(view.width)
    canvas.height = Math.ceil(view.height)
    const zoom =
      point?.right && point.right > point.x
        ? Math.min(1.8, box.clientWidth / (point.right - point.x + 16))
        : box.clientWidth / vp.width
    canvas.style.width = Math.round(vp.width * zoom) + 'px'
    const task = (s.task = page.render({
      canvasContext: canvas.getContext('2d'),
      viewport: view,
      annotationMode: 0,
    }))
    await task.promise
    if (!this.current(s)) return
    s.task = null
    if (point) {
      box.scrollTop = Math.max(0, point.y * zoom - 42)
      box.scrollLeft = Math.max(0, (point.x || 0) * zoom - 10)
    }
  }
}

// Compact a trailing identifier only when the identical link is available
// beside the reference. Copy reference still preserves the original text.
function referenceWithoutIdentifier(text, links) {
  if (!links?.length || !text) return text
  const match = text.match(
    /\s+(?:(?:doi\s*:\s*)?(?:https?:\/\/\S+|10\.\d{4,9}\/\S+)|PMID\s*[:#]?\s*\d+\.?|arxiv\s*:\s*\S+)\s*$/i,
  )
  if (!match || !match.index) return text
  const id = referenceLinks(match[0])[0]
  if (!id || id.label === 'Source' || !links.some((l) => l.href === id.href))
    return text
  return text.slice(0, match.index).trimEnd() || text
}

// A reading-list item is a normal Markdown task, with no sidecar or hidden ID.
function readingTask(pdf, { text, links = [], page, number }) {
  const stable = (links) => links.find((l) => l.label !== 'Source')
  const link =
    stable(
      referenceLinks(
        '',
        links.map((l) => l.href),
      ),
    ) || stable(referenceLinks(text))
  const body = plain(
    referenceWithoutIdentifier(text, link ? [link] : []),
  ).replace(/([`#=])/g, '\\$1')
  if (
    !body ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !pdf?.path ||
    /[\x00-\x1f\[\]#|]/.test(pdf.path)
  )
    throw Error('Could not save this reference with a page link.')
  const url = link?.href.replace(/\(/g, '%28').replace(/\)/g, '%29')
  const source = url ? ' · [' + link.label + '](' + url + ')' : ''
  const label =
    'Cited on p. ' +
    page +
    (Number.isSafeInteger(number) && number > 0 ? ' · Ref. ' + number : '')
  const line =
    '- [ ] ' +
    body +
    source +
    ' · [[' +
    pdf.path +
    '#page=' +
    page +
    '|' +
    label +
    ']]'
  return { body, source, line }
}

function readingListInsert(before, task) {
  const nl = before.includes('\r\n') ? '\r\n' : '\n'
  const key = (s) =>
    s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  const body = key(task.body),
    source = key(task.source)
  let at, fence, block
  for (const match of before.matchAll(/^[^\r\n]+/gm)) {
    const line = match[0]
    // A heading in frontmatter, a comment or a Markdown example is not a list.
    if (block) {
      if (
        block === '---' ? /^(---|\.\.\.)\s*$/.test(line) : line.includes(block)
      )
        block = null
      continue
    }
    if (fence) {
      if (line.trim().startsWith(fence) && /^[`~]+$/.test(line.trim()))
        fence = null
      continue
    }
    if (match.index === 0 && /^\uFEFF?---\s*$/.test(line)) block = '---'
    if (/^\s*%%/.test(line) && !line.trimStart().slice(2).includes('%%'))
      block = '%%'
    if (/^\s*<!--/.test(line) && !line.includes('-->')) block = '-->'
    if (block) continue
    fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) continue
    if (/^##[ \t]+To read[ \t]*$/i.test(line)) {
      if (at !== undefined)
        throw Error('Keep a single To read heading in this note.')
      at = match.index + line.length
      continue
    }
    const entry = /^- \[.\] (.+) · \[\[.+#page=\d+\|Cited on p\. /.exec(
      line,
    )?.[1]
    if (
      entry &&
      ((source && key(entry).endsWith(source)) ||
        key(entry.replace(/ · \[(?:DOI|PubMed|arXiv)\]\([^)]+\)$/, '')) ===
          body)
    )
      return
  }
  const heading = at === undefined
  if (heading && fence)
    throw Error('Close the code block in your note before saving.')
  if (heading && block)
    throw Error('Close the comment or frontmatter in your note before saving.')
  if (heading) at = before.length
  const gap =
    before && !before.endsWith(nl + nl)
      ? before.endsWith(nl)
        ? nl
        : nl + nl
      : ''
  let prefix = heading ? gap + '## To read' + nl + nl : nl + nl
  if (!heading && before.startsWith(nl + nl, at)) {
    at += 2 * nl.length
    prefix = ''
  }
  const add = prefix + task.line + (before.startsWith(nl, at) ? '' : nl)
  return { at, add, line: task.line, heading }
}

function readingListUndo(before, saved) {
  const { line, heading } = saved
  const nl = before.includes('\r\n') ? '\r\n' : '\n'
  const add = saved.add.replace(/\r?\n/g, nl)
  const start = before.indexOf(line),
    end = start + line.length
  if (
    start < 0 ||
    before.lastIndexOf(line) !== start ||
    (start && before[start - 1] !== '\n') ||
    (end < before.length && !before.startsWith(nl, end))
  )
    throw Error('The saved task changed. Edit it directly in your note.')
  const at = start - add.indexOf(line)
  if (
    at >= 0 &&
    before.startsWith(add, at) &&
    (!heading || at + add.length === before.length)
  )
    return { at, remove: add.length }
  // Keep the heading and any text the reader added around the original task.
  return {
    at: start,
    remove: line.length + (end < before.length ? nl.length : 0),
  }
}

class Marks {
  constructor(p) {
    this.p = p
    this.app = p.app
    this.cache = new Map()
    this.keys = new Map()
    this.pending = new Map()
    this.references = new ReferencePreview(this)
    p.addCommand({
      id: 'undo-removal',
      name: 'Undo last reference save, highlight removal or restore',
      callback: () => this.undo(),
    })
    p.addCommand({
      id: 'sync',
      name: 'Sync annotations',
      callback: () => this.sync(),
    })

    p.addCommand({
      id: 'highlight',
      name: 'Add note',
      callback: () => this.choose(),
    })
    p.addCommand({
      id: 'browse',
      name: 'Browse highlights',
      callback: () => this.browse(),
    })
    p.addCommand({
      id: 'search-highlights',
      name: 'Search all highlights',
      callback: () => this.browse(true),
    })
    this.docs = new Set()
    this.bind = (doc) => {
      if (this.docs.has(doc)) return
      this.docs.add(doc)
      this.bindNavigation(doc)
      this.references.bind(doc)
      p.registerDomEvent(
        doc,
        'mousedown',
        (e) => {
          if (!this.btn?.contains(e.target)) this.btn?.remove()
        },
        true,
      )
      p.registerDomEvent(doc, 'mouseup', (e) => {
        if (e.button !== 0 || !e.target.closest?.('.textLayer')) return
        const a = this.selection(doc)
        if (!a) {
          if (
            !doc.getSelection()?.isCollapsed &&
            this.leaves().some((l) => l.view.containerEl.contains(e.target))
          )
            new Notice('Select text on one page at a time.')
          else this.hit(e, doc)
          return
        }
        this.btn?.remove()
        this.toolbar(doc, a, e.clientX, e.clientY)
      })
      p.registerDomEvent(doc, 'keydown', (e) => {
        if (e.key === 'Escape') this.btn?.remove()
      })
      p.registerDomEvent(doc, 'scroll', () => this.btn?.remove(), true)
      p.registerDomEvent(doc, 'selectionchange', () => {
        if (this.btn?.ownerDocument === doc && doc.getSelection()?.isCollapsed)
          this.btn.remove()
      })
    }
    this.bind(document)
    p.registerEvent(
      this.app.workspace.on('window-close', (_, win) => {
        if (win?.document && this.references.returnPoint?.doc === win.document)
          this.references.clearReturn()
        if (win?.document && this.references.active?.doc === win.document)
          this.references.close()
        if (win?.document) this.docs.delete(win.document)
      }),
    )
    const bindNotes = () => {
      if (!this.dead)
        for (const l of this.app.workspace.getLeavesOfType('markdown'))
          this.bind(l.view.containerEl.ownerDocument)
    }
    this.app.workspace.onLayoutReady(bindNotes)
    p.registerEvent(this.app.workspace.on('layout-change', bindNotes))
    p.registerEvent(
      this.app.workspace.on('window-open', (_, win) => {
        if (win?.document) this.bind(win.document)
      }),
    )
    p.register(() => {
      this.dead = true
      this.references.close()
      this.references.clearReturn()
      for (const panel of this.panels || []) panel.close()
      this.btn?.remove()
      for (const doc of this.docs)
        doc.querySelectorAll('.zs-layer').forEach((x) => x.remove())
    })
    p.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f.extension === 'md') {
          this.cache.delete(f.path)
          this.revision = (this.revision || 0) + 1
        }
      }),
    )
    p.registerInterval(
      window.setInterval(
        () =>
          this.paint().catch(() => {
            if (!this.warned) {
              this.warned = true
              new Notice(
                'Cannot load highlight data. Check the annotations folder in this plugin.',
              )
            }
          }),
        1000,
      ),
    )
    p.registerInterval(
      window.setInterval(
        () => this.leaves().forEach((l) => this.pull(l)),
        60000,
      ),
    )
    this.app.workspace.onLayoutReady(() => {
      if (!this.dead) this.leaves().forEach((l) => this.pull(l))
    })
  }
  leaves() {
    return this.app.workspace
      .getLeavesOfType('pdf')
      .filter(
        (l) =>
          l.view.file?.parent?.path === folder + '/PDF' &&
          l.view.containerEl.offsetWidth,
      )
  }
  note(pdf, strict = false) {
    const vault = this.app.vault
    const original = vault.getAbstractFileByPath(
      folder + '/' + pdf.basename + '.md',
    )
    if (original) return original
    // Match scanPapers: a moved note is safe only when its name is unique.
    let moved
    for (const file of vault.getMarkdownFiles()) {
      if (file.basename !== pdf.basename) continue
      if (moved) {
        if (strict)
          throw Error(
            'Multiple notes match this PDF. Move the intended note back to ' +
              folder +
              '.',
          )
        return
      }
      moved = file
    }
    return moved
  }
  viewer(l) {
    return l.view.viewer?.child?.pdfViewer?.pdfViewer
  }
  opacity() {
    return (this.p?.settings?.opacity ?? defaultOpacity) / 100
  }
  applyOpacity() {
    for (const doc of this.docs || [])
      for (const layer of doc.querySelectorAll?.('.zs-layer') || [])
        layer.style.setProperty('--boann-opacity', String(this.opacity()))
  }
  selection(
    doc = this.contextLeaf()?.view.containerEl.ownerDocument || document,
  ) {
    const s = doc.getSelection()
    if (!s?.rangeCount || s.isCollapsed || !s.toString().trim()) return
    const r = s.getRangeAt(0),
      page = r.startContainer.parentElement?.closest('.page')
    if (!page || !page.contains(r.endContainer)) return
    const l = this.leaves().find((x) => x.view.containerEl.contains(page))
    if (!l) return
    const n = Number(page.dataset.pageNumber),
      vp = this.viewer(l)?.getPageView(n - 1)?.viewport
    if (!vp) return
    const box = page.querySelector('.textLayer').getBoundingClientRect()
    const point = (x, y) =>
      vp
        .convertToPdfPoint(
          ((x - box.left) * vp.width) / box.width,
          ((y - box.top) * vp.height) / box.height,
        )
        .map((k) => +k.toFixed(3))
    const rects = []
    for (const b of r.getClientRects()) {
      if (!b.width || !b.height || b.height > box.height * 0.18) continue
      const [x, y] = point(b.left, b.top),
        [u, v] = point(b.right, b.bottom)
      rects.push([
        Math.min(x, u),
        Math.min(y, v),
        Math.max(x, u),
        Math.max(y, v),
      ])
    }
    if (rects.length)
      return {
        pdf: l.view.file,
        page: n,
        rects,
        text: s.toString(),
        color: palette[slugs.indexOf(this.p.settings?.category)] || palette[0],
        id: 'local-' + require('crypto').randomUUID(),
      }
  }
  toolbar(doc, a, x, y) {
    const b = (this.btn = doc.body.createDiv('zs-bar'))
    b.setAttribute('role', 'toolbar')
    b.setAttribute('aria-label', 'Highlight')
    b.onmousedown = (e) => e.preventDefault()
    swatches(b, async (color) => {
      b.remove()
      try {
        await this.saveMark({ ...a, color }, doc)
      } catch (e) {
        new Notice(e.message)
      }
    })
    b.createDiv('zs-divider')
    const note = b.createEl('button', { cls: 'zs-add' })
    require('obsidian').setIcon(note, 'message-square')
    note.createSpan({ text: 'Note' })
    note.onclick = () => {
      b.remove()
      this.choose(a, doc)
    }
    const hint = b.createDiv({ cls: 'zs-hint', text: 'Highlight' })
    b.querySelectorAll('.zs-colors button').forEach((btn, i) => {
      btn.onmouseenter = btn.onfocus = () => {
        hint.textContent = names[i]
        hint.style.setProperty('--ink', palette[i])
      }
      btn.onmouseleave = btn.onblur = () => {
        hint.textContent = 'Highlight'
        hint.style.removeProperty('--ink')
      }
    })
    b.style.left =
      Math.max(
        8,
        Math.min(
          doc.defaultView.innerWidth - b.offsetWidth - 8,
          x - b.offsetWidth / 2,
        ),
      ) + 'px'
    b.style.top =
      (y > b.offsetHeight + 26 ? y - b.offsetHeight - 18 : y + 20) + 'px'
  }
  async saveMark(a, doc) {
    await this.append(a.pdf, [a], !!a.editing)
    new Notice(a.editing ? 'Highlight updated' : 'Saved to Highlights', 1500)
    doc.getSelection()?.removeAllRanges()
  }
  choose(
    a = this.selection(),
    doc = this.contextLeaf()?.view.containerEl.ownerDocument || document,
  ) {
    if (!a) return new Notice('Select text on a single page.')
    new Comment(this.app, a, (m) => this.saveMark(m, doc)).open()
  }
  async items(route) {
    const out = []
    for (let start = 0; ; start += 100) {
      const list = await getLocal(route + '&limit=100&start=' + start)

      out.push(...list.map((x) => x.data))
      if (list.length < 100) return out
    }
  }
  async library() {
    if (this.loading) return this.loading
    this.loading = this.loadLibrary()
    try {
      return await this.loading
    } finally {
      this.loading = null
    }
  }
  async loadLibrary() {
    const list = await this.items('?itemType=attachment')
    this.catalog = list.filter(
      (a) => /^[A-Z0-9]{8}$/.test(a.key) && /\.pdf$/i.test(attachmentName(a)),
    )
    return this.catalog
  }
  async resolvePDF(a) {
    if (!/^[A-Z0-9]{8}$/.test(a.key)) throw Error('Invalid attachment key.')
    const raw = await getLocal('/' + a.key + '/file/view/url', true)
    if (!raw.trim()) throw Error('Download this PDF in Zotero first.')
    const url = new URL(raw.trim())
    if (url.protocol !== 'file:' || url.host) throw Error('Select a local PDF.')
    const path = require('url').fileURLToPath(url)
    if (!/\.pdf$/i.test(path) || path.startsWith('\\\\'))
      throw Error('Only local PDF files are supported.')
    return path
  }
  async lookup(id) {
    const pdf = this.app.vault
      .getFiles()
      .find(
        (f) =>
          f.parent.path === folder + '/PDF' && f.basename.endsWith(' - ' + id),
      )
    if (!pdf) return
    const base = pdf.basename.slice(0, -15)
    const list = this.catalog || (await this.library())
    const direct = list.find((a) => paperID(a.key) === id)
    if (direct) {
      this.keys.set(id, direct.key)
      return
    }
    const match = list.filter(
      (a) => cleanTitle(attachmentName(a)).slice(0, 105).trimEnd() === base,
    )
    if (!match.length && this.catalog === list) this.catalog = null
    for (const a of match) {
      if (diskID(await this.resolvePDF(a)) === id) {
        this.keys.set(id, a.key)
        return
      }
    }
  }
  async fetch(id) {
    if (!this.keys.has(id)) await this.lookup(id)
    const k = this.keys.get(id)
    if (!k || !/^[A-Z0-9]{8}$/.test(k))
      throw Error('No matching attachment in My Library.')
    const rows = await this.items('/' + k + '/children?itemType=annotation')
    return rows
      .flatMap((a) => {
        let pos
        try {
          pos = JSON.parse(a.annotationPosition)
        } catch {
          return []
        }
        if (!Number.isInteger(pos.pageIndex)) return []
        return [
          {
            id:
              a.key +
              '-' +
              hash(
                JSON.stringify([
                  a.annotationText,
                  a.annotationComment,
                  a.annotationColor,
                  pos,
                ]),
              ),
            page: pos.pageIndex + 1,
            text: a.annotationText,
            comment: a.annotationComment,
            color: a.annotationColor,
            rects: pos.rects || [],
            type: a.annotationType,
            order: a.annotationSortIndex,
          },
        ]
      })
      .sort((a, b) => String(a.order).localeCompare(String(b.order)))
  }
  sync() {
    const pdf = this.contextPDF()
    if (pdf) return this.pull({ view: { file: pdf } }, true)
    new Notice('Select a paper or its reading note first.')
  }
  async pull(l, manual = false) {
    const cancelled = () =>
      this.dead || (!manual && this.p?.settings?.autoImport === false)
    if (cancelled()) return
    const pdf = l.view.file,
      id = pdf.basename.slice(-12)
    if (this.pending.has(id)) {
      if (manual) new Notice('Already checking this paper for annotations.')
      return
    }
    this.pending.set(id, true)
    try {
      const rows = await this.fetch(id)
      if (cancelled()) return
      const n = rows.length ? await this.append(pdf, rows, false, cancelled) : 0
      if (cancelled()) return
      if (manual || n)
        new Notice('Zotero · ' + n + ' new · ' + rows.length + ' total')
      this.status = { id, count: rows.length, n }
    } catch (e) {
      this.status = { id, error: e.message }
      if (manual) new Notice(e.message)
    } finally {
      this.pending.delete(id)
    }
  }
  format(pdf, m) {
    const i = m.id.startsWith('local-') ? palette.indexOf(m.color) : -1,
      key = i < 0 ? 'zotero' : slugs[i]
    const label = i < 0 ? 'Zotero' : names[i]
    const quote = plain(
      String(m.text || '')
        .replace(/\u00ad\s*/g, '')
        .replace(/([a-z])-\s*\n\s*([a-z])/g, '$1$2'),
    )
    const comment = String(m.comment || '')
      .trim()
      .split(/\r?\n/)
      .map(plain)
      .join('\n> ')
    const link = '[[' + pdf.path + '#page=' + m.page + '|p. ' + m.page + ']]'
    return (
      '> [!zs-' +
      key +
      '|' +
      this.token(m) +
      '] ' +
      label +
      ' · ' +
      link +
      (quote ? '\n> ' + quote : '') +
      (comment
        ? '\n>\n> **' + (i < 0 ? 'Comment' : 'My note') + '**  \n> ' + comment
        : '')
    )
  }
  token(m) {
    return hash(m.id).toLowerCase()
  }
  editor(note) {
    return this.app.workspace
      .getLeavesOfType('markdown')
      .find((l) => l.view.file === note && l.view.getMode() === 'source')?.view
      .editor
  }
  path(pdf) {
    const id = pdf.basename.slice(-12)
    if (!/^[A-F0-9]{12}$/.test(id)) throw Error('Unknown PDF identifier.')
    return this.p.manifest.dir + '/annotations/' + id + '.json'
  }
  async records(pdf) {
    const a = this.app.vault.adapter,
      path = this.path(pdf)
    if (!(await a.exists(path))) return []
    const rows = JSON.parse(await a.read(path))
    if (
      !Array.isArray(rows) ||
      rows.some(
        (x) =>
          !x ||
          typeof x.id !== 'string' ||
          !Number.isInteger(x.page) ||
          !Array.isArray(x.rects),
      )
    )
      throw Error(
        'Cannot read the saved highlights. Check your backup before continuing.',
      )
    return rows
  }
  async store(pdf, rows) {
    const a = this.app.vault.adapter,
      path = this.path(pdf),
      dir = path.slice(0, path.lastIndexOf('/'))
    if (!(await a.exists(dir))) await a.mkdir(dir)
    await a.write(path, JSON.stringify(rows))
  }
  block(s, m) {
    const hit = s.indexOf('|' + this.token(m) + '] ')
    if (hit < 0) return
    const start = s.lastIndexOf('\n', hit) + 1
    if (!s.startsWith('> [!zs-', start)) return
    const text = s.slice(start).match(/^>[^\n]*(?:\n>[^\n]*)*/)[0]
    return { start, text }
  }
  compare(a, b) {
    const [x, y] = a.rects?.[0] || [0, 0],
      [u, v] = b.rects?.[0] || [0, 0]
    return a.page - b.page || v - y || x - u
  }
  insert(s, pdf, m, all) {
    const heading = /^## Highlights[ \t]*$/m.exec(s)
    if (!heading) s = s.trimEnd() + '\n\n## Highlights\n'
    const start = s.indexOf(
      '\n',
      heading?.index ?? s.lastIndexOf('## Highlights'),
    )
    const rest = start < 0 ? '' : s.slice(start)
    const next = rest.search(/^#{1,2} /m)
    let at = next < 0 ? s.length : start + next
    for (const row of all) {
      if (this.compare(m, row) >= 0) continue
      const b = this.block(s, row)
      if (b && b.start > start && b.start < at) at = b.start
    }
    return (
      s.slice(0, at).trimEnd() +
      '\n\n' +
      this.format(pdf, m) +
      '\n\n' +
      s.slice(at)
    )
  }
  append(pdf, rows, edit = false, cancelled) {
    return this.enqueue(() =>
      cancelled?.() ? 0 : this.commit(pdf, rows, edit, cancelled),
    )
  }
  async commit(pdf, rows, edit, cancelled) {
    const note = this.note(pdf, true)
    if (!note) throw Error('Reopen this PDF from Zotero to create a note.')
    const conflict = () => {
      throw Error('The note changed. Please try again.')
    }
    const checkNote = () => {
      if (this.note(pdf, true) !== note) conflict()
    }
    const prev = await this.records(pdf),
      all = prev.slice()
    const ed = this.editor(note),
      v = this.app.vault
    const before = ed ? ed.getValue() : await v.read(note)
    if (cancelled?.()) return 0
    let s = before.replace(/\r\n/g, '\n'),
      count = 0
    for (const row of rows) {
      const { pdf: unused, editing, ...m } = row
      const old = all.find((x) => x.id === m.id)
      const block = this.block(s, m)
      if (edit) {
        if (
          !old ||
          !block ||
          block.text !== this.format(pdf, old) ||
          s.split('|' + this.token(m) + '] ').length !== 2 ||
          (edit === 'remove' &&
            (!m.id.startsWith('local-') ||
              this.format(pdf, m) !== this.format(pdf, old)))
        )
          throw Error('This excerpt has changed. Edit it directly in the note.')
        if (edit === 'remove') {
          const end = block.start + block.text.length
          s = s.slice(0, block.start) + s.slice(end).replace(/^\n\n/, '')
          all.splice(all.indexOf(old), 1)
          count++
          continue
        }
        if (old.hidden) m.hidden = true
        else delete m.hidden
        s =
          s.slice(0, block.start) +
          this.format(pdf, m) +
          s.slice(block.start + block.text.length)
        all[all.indexOf(old)] = m
      } else {
        // Rebuild a missing Zotero coordinate record without touching the Markdown.
        if (!old && block && !m.id.startsWith('local-')) {
          if (all.some((x) => this.family(x) === this.family(m) && x.hidden))
            m.hidden = true
          all.push(m)
          continue
        }
        if (old || block || s.includes('%%zs {"id":"' + m.id + '"')) continue
        if (m.id.startsWith('local-')) {
          const prior = all.find(
            (x) =>
              x.id.startsWith('local-') &&
              this.samePlace(x, m) &&
              this.block(s, x),
          )
          if (prior)
            throw Error(
              prior.hidden
                ? 'Already saved. Restore it in Browse highlights → Removed.'
                : 'Already highlighted. Click the highlight to edit it.',
            )
        } else if (
          all.some((x) => this.family(x) === this.family(m) && x.hidden)
        )
          m.hidden = true
        s = this.insert(s, pdf, m, all)
        all.push(m)
      }
      count++
    }
    if (!count && all.length === prev.length) return 0
    checkNote()
    if (before.includes('\r\n')) s = s.replace(/\n/g, '\r\n')
    await this.store(pdf, all)
    try {
      checkNote()
      if (!count) {
        await this.refresh(pdf)
        return 0
      }
      if (ed) {
        if (this.dead || this.editor(note) !== ed || ed.getValue() !== before)
          conflict()
        let i = 0,
          j = 0
        while (i < before.length && i < s.length && before[i] === s[i]) i++
        while (
          j < before.length - i &&
          j < s.length - i &&
          before[before.length - 1 - j] === s[s.length - 1 - j]
        )
          j++
        ed.replaceRange(
          s.slice(i, s.length - j),
          ed.offsetToPos(i),
          ed.offsetToPos(before.length - j),
        )
      } else
        await v.process(note, (t) => {
          checkNote()
          return !this.dead && !this.editor(note) && t === before
            ? s
            : conflict()
        })
    } catch (e) {
      await this.store(pdf, prev)
      throw e
    }
    await this.refresh(pdf)
    return count
  }
  hit(e, doc) {
    const page = e.target.closest?.('.page')
    if (!page || !doc.getSelection()?.isCollapsed) return
    const l = this.leaves().find((x) => x.view.containerEl.contains(page))
    if (!l) return
    const pdf = l.view.file,
      entry = this.cache.get(this.note(pdf)?.path)
    const n = Number(page.dataset.pageNumber),
      vp = this.viewer(l)?.getPageView(n - 1)?.viewport
    const box = page.querySelector('.zs-layer')?.getBoundingClientRect()
    if (!entry || !vp || !box) return
    const [x, y] = vp.convertToPdfPoint(
      ((e.clientX - box.left) * vp.width) / box.width,
      ((e.clientY - box.top) * vp.height) / box.height,
    )
    const a = entry.marks.find(
      (m) =>
        m.page === n &&
        m.rects.some(([u, v, w, z]) => x >= u && x <= w && y >= v && y <= z),
    )
    if (a) void this.manage(pdf, a, doc).catch((e) => new Notice(e.message))
  }
  // A highlight card carries its annotation token, and its link identifies the PDF.
  bindNavigation(doc) {
    const capture = (e) => {
      if (
        e.button !== 0 ||
        e.altKey ||
        e.shiftKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.defaultPrevented
      )
        return
      const target = e.target
      if (
        !target.closest ||
        target.closest(
          'button, [role=button], input, textarea, a:not(.internal-link), .callout-fold, .edit-block-button, .cm-embed-block-edit',
        )
      )
        return
      const card = target.closest(
        '.callout[data-callout^="zs-"], .callout[data-callout="quote"][data-callout-metadata^="boann-"]',
      )
      const anchor = target.closest('a.internal-link')
      if (!card && !anchor) return
      const pageLink =
        card?.querySelector('.callout-title a.internal-link') || anchor
      if (!pageLink || (anchor && anchor !== pageLink)) return
      const dest =
        pageLink.getAttribute('data-href') ||
        pageLink.getAttribute('href') ||
        ''
      const match = /^(.+\.pdf)#page=([1-9]\d*)$/i.exec(dest)
      if (!match) return
      const origin = this.app.workspace
        .getLeavesOfType('markdown')
        .find((l) => l.view.containerEl.contains(target))
      if (!origin) return
      const pdf = this.app.metadataCache.getFirstLinkpathDest(
        match[1],
        origin.view.file?.path || '',
      )
      if (
        pdf?.parent?.path !== folder + '/PDF' ||
        !/[A-F0-9]{12}$/.test(pdf.basename)
      )
        return
      if (!card && origin.view.file?.basename !== pdf.basename) return
      if (e.type === 'mousedown') {
        // Keep a rendered link from turning into editable source before click.
        if (anchor) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        return
      }
      if (!anchor && (e.detail > 1 || !doc.getSelection()?.isCollapsed)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      this.navigate(
        pdf,
        Number(match[2]),
        card?.dataset.calloutMetadata?.replace(/^boann-/, ''),
        origin,
      )
    }
    this.p.registerDomEvent(doc, 'mousedown', capture, true)
    this.p.registerDomEvent(doc, 'click', capture, true)
  }
  navigate(pdf, page, token, origin) {
    const request = (this.navigation = {})
    return this.jump(pdf, page, token, origin, request).catch((e) => {
      if (this.navigation === request && !this.dead)
        new Notice(e.message || 'Could not open the PDF.')
    })
  }
  async jump(pdf, page, token, origin, request) {
    const w = this.app.workspace
    const same = w
      .getLeavesOfType('pdf')
      .filter(
        (l) =>
          l.view.file?.path === pdf.path &&
          (!origin || l.parent !== origin.parent),
      )
    let leaf = same.find((l) => l.view.containerEl.offsetWidth) || same[0]
    if (!leaf) {
      leaf = origin
        ? w.createLeafBySplit(origin, 'vertical', true)
        : w.getLeaf('tab')
      await leaf.setViewState({
        type: 'pdf',
        state: { file: pdf.path },
        active: true,
      })
    }
    await w.revealLeaf(leaf)
    const current = () =>
      !this.dead &&
      this.navigation === request &&
      leaf.view.file?.path === pdf.path
    if (!current()) return
    const win = leaf.view.containerEl.ownerDocument.defaultView
    if (win && win !== origin?.view.containerEl.ownerDocument.defaultView)
      win.focus()
    const pause = (ms) => new Promise((done) => setTimeout(done, ms))
    let v
    for (let i = 0; i < 150 && current(); i++) {
      v = this.viewer(leaf)
      if (
        v?.pagesCount > 0 &&
        v.container?.clientHeight &&
        v.getPageView?.(0)?.viewport
      )
        break
      await pause(60)
    }
    if (!current()) return
    if (!v?.pagesCount || !v.container?.clientHeight)
      throw Error('The PDF is still loading. Try again in a moment.')
    if (!Number.isSafeInteger(page) || page < 1 || page > v.pagesCount)
      throw Error('Page not found in this PDF.')
    // Always scroll, even when PDF.js already reports this page as current.
    v.scrollPageIntoView({ pageNumber: page })
    // An explicit page link may land on page one without a pagechanging event.
    this.p?.progress?.visit(leaf, true)
    let mark
    if (token && /^[a-f0-9]{12}$/i.test(token)) {
      try {
        mark = (await this.records(pdf)).find(
          (a) => a.page === page && this.token(a) === token,
        )
      } catch {}
    }
    if (!current()) return
    for (let i = 0; i < 90; i++) {
      if (!current()) return
      const view = v.getPageView(page - 1)
      if (
        view?.div?.clientHeight &&
        (view.div.hasAttribute('data-loaded') || i >= 40)
      )
        break
      await pause(45)
    }
    if (!current()) return
    const view = v.getPageView(page - 1)
    const rect = mark?.rects?.find(
      (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite),
    )
    if (!rect || !view?.viewport || !view.div?.clientHeight) {
      v.scrollPageIntoView({ pageNumber: page })
      return
    }
    const [x, y, u, z] = view.viewport.convertToViewportRectangle(rect)
    const box = view.div.getBoundingClientRect(),
      pane = v.container.getBoundingClientRect()
    const left =
      box.left +
      view.div.clientLeft +
      (Math.min(x, u) * view.div.clientWidth) / view.viewport.width
    const right =
      box.left +
      view.div.clientLeft +
      (Math.max(x, u) * view.div.clientWidth) / view.viewport.width
    const yMid =
      box.top +
      view.div.clientTop +
      ((y + z) * 0.5 * view.div.clientHeight) / view.viewport.height
    v.container.scrollTop += yMid - pane.top - v.container.clientHeight * 0.4
    if (left < pane.left || right > pane.right) {
      v.container.scrollLeft +=
        Math.min((left + right) / 2 - v.container.clientWidth / 2, left - 20) -
        pane.left
    }
    await this.paint()
    if (!current()) return
    const reduced = win?.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    ).matches
    for (const el of view.div.querySelectorAll(
      '.zs-layer [data-zs-id="' + token + '"]',
    )) {
      el.animate?.(
        [
          {
            opacity: Math.min(0.7, this.opacity() + 0.2),
            outline: '2px solid var(--text-normal)',
          },
          { opacity: this.opacity(), outline: '0px solid transparent' },
        ],
        { duration: reduced ? 0 : 1450, easing: 'ease-out' },
      )
    }
  }

  contextLeaf() {
    const leaves = this.leaves(),
      active = this.app.workspace.activeLeaf
    const same = leaves.find(
      (l) =>
        l === active ||
        (active?.view.file && this.note(l.view.file) === active.view.file),
    )
    if (same) return same
    const focused = leaves.filter((l) =>
      l.view.containerEl.ownerDocument.hasFocus(),
    )
    return focused.length === 1
      ? focused[0]
      : leaves.length === 1
        ? leaves[0]
        : null
  }
  // A linked note may be active even when its PDF has been closed.
  contextPDF() {
    const w = this.app.workspace,
      f = w.activeLeaf?.view.file
    if (f?.extension === 'md' && / - [A-F0-9]{12}$/.test(f.basename)) {
      const pdf = this.app.vault.getAbstractFileByPath(
        folder + '/PDF/' + f.basename + '.pdf',
      )
      if (pdf) return this.note(pdf) === f ? pdf : null
    }
    return this.contextLeaf()?.view.file
  }
  saveReference(pdf, entry) {
    return this.enqueue(async () => {
      const note = this.note(pdf, true)
      if (!note) throw Error('Use Continue reading to open the matching note.')
      const task = readingTask(pdf, entry)
      const saved = await this.editReadingList(pdf, note, (before) =>
        readingListInsert(before, task),
      )
      if (!saved) return false
      this.feedback('Saved for later', () =>
        this.enqueue(() =>
          this.editReadingList(pdf, note, (before) =>
            readingListUndo(before, saved),
          ),
        ),
      )
      return true
    })
  }
  async editReadingList(pdf, note, change) {
    const ed = this.editor(note),
      vault = this.app.vault
    const before = ed ? ed.getValue() : await vault.read(note)
    const patch = change(before)
    if (!patch) return
    const { at, add = '', remove = 0 } = patch
    const check = (text) => {
      if (
        this.dead ||
        this.note(pdf, true) !== note ||
        this.editor(note) !== ed ||
        text !== before
      )
        throw Error('The reading note changed. Please try again.')
    }
    if (ed) {
      check(ed.getValue())
      ed.replaceRange(add, ed.offsetToPos(at), ed.offsetToPos(at + remove))
    } else {
      await vault.process(note, (text) => {
        check(text)
        return text.slice(0, at) + add + text.slice(at + remove)
      })
    }
    return patch
  }
  enqueue(job) {
    const result = (this.writes || Promise.resolve()).then(() => {
      if (this.dead) throw Error('Plugin unloaded. Reopen the paper.')
      return job()
    })
    this.writes = result.catch(() => {})
    return result
  }
  async refresh(pdf) {
    const note = this.note(pdf)
    if (note) this.cache.delete(note.path)
    this.revision = (this.revision || 0) + 1
    try {
      await this.paint()
    } catch {
      new Notice('Saved. Reopen the PDF to refresh its highlights.')
    }
    for (const refresh of this.panels || [])
      if (refresh.pdf === pdf) void refresh()
  }
  async visibleChange(pdf, id, hidden) {
    return this.enqueue(async () => {
      const rows = await this.records(pdf)
      const m = rows.find((x) => x.id === id)
      if (!m) throw Error('This highlight is no longer available.')
      if (Boolean(m.hidden) === hidden) return false
      const next = rows.map((x) =>
        this.family(x) === this.family(m) ? { ...x, hidden } : x,
      )
      await this.store(pdf, next)
      await this.refresh(pdf)
      return true
    })
  }
  family(m) {
    return m.id.startsWith('local-') ? m.id : m.id.split('-')[0]
  }
  feedback(message, undo) {
    const item = { undo }
    this.undoStack = (this.undoStack || []).slice(-19)
    this.undoStack.push(item)
    const fragment = document.createDocumentFragment()
    const box = fragment.createDiv('zs-undo')
    box.createSpan({ text: message })
    const btn = box.createEl('button', { text: 'Undo' })
    const n = new Notice(fragment, 8000)
    item.close = () => n.hide()
    btn.onclick = () => this.undo(item)
  }
  async undo(item = this.undoStack?.at(-1)) {
    if (!item) return new Notice('Nothing to undo.')
    if (item.busy) return
    item.busy = true
    try {
      await item.undo()
      this.undoStack = this.undoStack.filter((i) => i !== item)
      item.close()
      new Notice('Undone', 1400)
    } catch (e) {
      new Notice(e.message)
    } finally {
      item.busy = false
    }
  }
  async toggle(pdf, m) {
    const hidden = !m.hidden
    if (await this.visibleChange(pdf, m.id, hidden))
      this.feedback(
        hidden ? 'Highlight removed · Note kept' : 'Highlight restored',
        () => this.visibleChange(pdf, m.id, !hidden),
      )
  }
  async removeExcerpt(pdf, m) {
    if (!m.id.startsWith('local-'))
      throw Error('Zotero annotations can only be hidden here.')
    await this.enqueue(() => this.commit(pdf, [m], 'remove'))
    this.feedback('Excerpt removed from note', () => this.append(pdf, [m]))
  }
  async manage(pdf, m, doc) {
    const note = this.note(pdf, true)
    if (!note) throw Error('Open the matching note first.')
    const text =
      this.editor(note)?.getValue() ?? (await this.app.vault.read(note))
    const block = this.block(text, m)
    if (!block) throw Error('This excerpt is no longer in the note.')
    const local = m.id.startsWith('local-')
    const editable = local && block.text === this.format(pdf, m)
    const modal = new Comment(
      this.app,
      { ...m, pdf, editing: true },
      (row) => this.saveMark(row, doc),
      {
        editable,
        local,
        live: this.previewText(block),
        toggle: () => this.toggle(pdf, m),
        remove: () => this.removeExcerpt(pdf, m),
      },
    )
    modal.open()
  }
  previewText(block) {
    return block.text
      .split('\n')
      .slice(1)
      .join('\n')
      .replace(/^> ?/gm, '')
      .replace(/\*\*/g, '')
      .replace(/\\([\\*_\[\]<>~$|])/g, '$1')
      .trim()
  }
  samePlace(a, b) {
    if (a.page !== b.page || plain(a.text) !== plain(b.text)) return false
    const p = a.rects?.[0],
      q = b.rects?.[0]
    return !!p && !!q && Math.abs(p[0] - q[0]) < 3 && Math.abs(p[1] - q[1]) < 3
  }
  // Pair managed cards with their coordinates in one pass. Use the Markdown
  // bodies, including unsaved edits, instead of stale annotation text.
  async highlightRows(pdf, note) {
    const text = (
      this.editor(note)?.getValue() ?? (await this.app.vault.read(note))
    ).replace(/\r\n/g, '\n')
    const cards = new Map()
    for (const match of text.matchAll(
      /^> \[!zs-[a-z]+\|([0-9a-f]{12})\] [^\n]*((?:\n>[^\n]*)*)/gm,
    )) {
      if (!cards.has(match[1])) cards.set(match[1], match[2])
    }
    const records = await this.records(pdf)
    const latest = new Map()
    const paper = pdf.basename.slice(0, -15)
    for (const m of records) {
      const token = this.token(m)
      if (!cards.has(token)) continue
      const body = cards.get(token)
      cards.delete(token)
      const i = m.id.startsWith('local-') ? palette.indexOf(m.color) : -1
      const label = (names[i] || 'Zotero') + ' · p. ' + m.page
      const live = this.previewText({ text: body })
      const haystack = [paper, label, live]
        .join(' ')
        .normalize('NFKC')
        .toLowerCase()
      latest.set(this.family(m), {
        m,
        pdf,
        note,
        paper,
        live,
        i,
        label,
        body,
        haystack,
      })
    }
    const rows = [...latest.values()].sort((a, b) => this.compare(a.m, b.m))
    return { rows, incomplete: cards.size > 0 }
  }
  // Search is an on-demand snapshot. Only read notes paired with saved
  // PDFs. Avoid a vault-wide text index and cap parallel disk reads.
  async scanPapers(cancelled = () => false, progress = () => {}) {
    const vault = this.app.vault
    const files = this.p.savedPDFs()
    const byName = new Map()
    for (const f of vault.getMarkdownFiles()) {
      if (/ - [0-9A-F]{12}$/.test(f.basename))
        byName.set(f.basename, byName.has(f.basename) ? null : f)
    }
    const rows = []
    let incomplete = false
    for (let start = 0; start < files.length && !cancelled(); start += 4) {
      const batch = files.slice(start, start + 4)
      const results = await Promise.all(
        batch.map(async (pdf) => {
          const note =
            vault.getAbstractFileByPath(folder + '/' + pdf.basename + '.md') ||
            byName.get(pdf.basename)
          if (!note || cancelled()) return null
          try {
            return await this.highlightRows(pdf, note)
          } catch {
            return null
          }
        }),
      )
      if (cancelled()) break
      for (const result of results) {
        if (!result || result.incomplete) incomplete = true
        if (result)
          for (const row of result.rows) if (!row.m.hidden) rows.push(row)
      }
      progress(start + batch.length, files.length)
    }
    return { rows, incomplete }
  }
  matchRows(rows, query, category, removed = false) {
    const terms = query.normalize('NFKC').trim().toLowerCase().split(/\s+/)
    return rows.filter(
      ({ m, i, haystack }) =>
        !!m.hidden === removed &&
        (!category || category === (i < 0 ? 'z' : m.color)) &&
        terms.every((term) => haystack.includes(term)),
    )
  }
  resultPreview(live, query) {
    if (!live) return 'View page'
    const text = live.toLowerCase()
    const hits = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .map((term) => text.indexOf(term))
      .filter((at) => at >= 0)
    const at = hits.length ? Math.min(...hits) : 0
    if (at < 95 && text.slice(0, at).split('\n').length <= 3) return live
    // Show the matching sentence even when it falls beyond the preview.
    const from = Math.max(at - 48, text.lastIndexOf('\n', at) + 1)
    return '… ' + live.slice(from).trimStart()
  }
  sourceQuote({ pdf, m, paper, body }) {
    // A separate quote namespace keeps a pasted copy out of the editable
    // highlight collection, even when both cards are in the same note.
    const title = plain(paper.replace(/[\[\]|]/g, ' '))
    return (
      '> [!quote|boann-' +
      this.token(m) +
      '] [[' +
      pdf.path +
      '#page=' +
      m.page +
      '|' +
      title +
      ' · p. ' +
      m.page +
      ']]' +
      body +
      '\n'
    )
  }
  async copySource(row, doc) {
    try {
      await doc.defaultView.navigator.clipboard.writeText(this.sourceQuote(row))
    } catch {
      throw Error('Could not copy. Allow clipboard access and try again.')
    }
    new Notice('Excerpt and source link copied', 1700)
  }
  async browse(all = false) {
    const current = all ? null : this.contextPDF()
    if (!all && !current)
      return new Notice('Select a paper or its reading note first.')
    const currentNote = current && this.note(current)
    if (!all && !currentNote)
      return new Notice('Use Continue reading to open the matching note.')
    const modal = new Modal(this.app)
    modal.setTitle(all ? 'Search all highlights' : 'Highlights')
    modal.modalEl.addClass('zs-library')
    const el = modal.contentEl
    if (!all)
      el.createDiv({ cls: 'zs-paper', text: current.basename.slice(0, -15) })
    const filters = el.createDiv('zs-filters')
    const search = filters.createEl('input', {
      type: 'search',
      placeholder: all
        ? 'Search papers, excerpts and comments…'
        : 'Search excerpts and comments…',
      attr: {
        'aria-label': all ? 'Search all highlights' : 'Search this paper',
      },
    })
    const select = filters.createEl('select', {
      attr: { 'aria-label': 'Category' },
    })
    select.createEl('option', { value: '', text: 'All categories' })
    names.forEach((name, i) =>
      select.createEl('option', { value: palette[i], text: name }),
    )
    select.createEl('option', { value: 'z', text: 'Zotero' })
    const tabs = all ? null : el.createDiv('zs-tabs')
    const active = tabs?.createEl('button'),
      hidden = tabs?.createEl('button')
    const status = el.createDiv({ cls: 'zs-count', attr: { role: 'status' } })
    const warning = el.createDiv('flp-detail')
    warning.hidden = true
    const list = el.createDiv('zs-list')
    let removed = false,
      rows = [],
      version = 0,
      limit = 30,
      loading = true
    const draw = () => {
      list.empty()
      if (loading) return
      const n = rows.filter((x) => x.m.hidden).length
      if (!all) {
        active.textContent = 'Highlights · ' + (rows.length - n)
        hidden.textContent = 'Removed · ' + n
        active.setAttribute('aria-pressed', String(!removed))
        hidden.setAttribute('aria-pressed', String(removed))
      }
      const matches = this.matchRows(rows, search.value, select.value, removed)
      const papers = new Set(matches.map((row) => row.pdf)).size
      status.textContent =
        matches.length +
        (matches.length === 1 ? ' match' : ' matches') +
        (all ? ' in ' + papers + (papers === 1 ? ' paper' : ' papers') : '')
      for (const row of matches.slice(0, limit)) {
        const { pdf, note, m, live, i, label, paper } = row
        const title = all ? paper + ' · ' + label : label
        const item = list.createDiv('zs-item')
        item.style.borderLeftColor = m.hidden
          ? 'var(--text-faint)'
          : m.color || '#999'
        const b = item.createEl('button', {
          cls: 'zs-open',
          attr: { title: 'Go to passage' },
        })
        if (all) b.createSpan({ cls: 'zs-source', text: paper })
        b.createEl('strong', { text: label })
        b.createDiv({ text: this.resultPreview(live, search.value) })
        b.onclick = () => {
          modal.close()
          const w = this.app.workspace
          const source =
            all && w.activeLeaf?.view.file?.extension === 'md'
              ? w.activeLeaf
              : w
                  .getLeavesOfType('markdown')
                  .find(
                    (l) =>
                      l.view.file === note && l.view.containerEl.offsetWidth,
                  )
          this.navigate(pdf, m.page, this.token(m), source)
        }
        const controls = item.createDiv('zs-tools')
        const action = (label, fn, hint = label) => {
          const btn = controls.createEl('button', {
            text: label,
            attr: { 'aria-label': label + ' · ' + title, title: hint },
          })
          btn.onclick = async () => {
            btn.disabled = true
            try {
              await fn()
            } catch (e) {
              new Notice(e.message)
            } finally {
              btn.disabled = false
            }
          }
        }
        action(
          'Copy with source',
          () => this.copySource(row, el.ownerDocument),
          'Copy the full excerpt, any comment and the PDF link as Markdown.',
        )
        if (all) continue
        if (i >= 0) action('Edit', () => this.manage(pdf, m, el.ownerDocument))
        action(removed ? 'Restore' : 'Remove highlight', () =>
          this.toggle(pdf, m),
        )
      }
      if (matches.length > limit) {
        const more = list.createEl('button', {
          cls: 'zs-more',
          text: 'Show more',
        })
        more.onclick = () => {
          const top = list.scrollTop
          const previous = limit
          limit += 30
          draw()
          list.scrollTop = top
          list
            .querySelectorAll('.zs-open')
            [previous]?.focus({ preventScroll: true })
        }
      }
      if (!list.children.length && (warning.hidden || rows.length))
        list.createEl('p', {
          cls: 'zs-empty',
          text:
            search.value || select.value
              ? 'No matches. Try another search or category.'
              : all
                ? 'No active highlights yet. Open a paper and highlight a passage or import annotations from Zotero.'
                : removed
                  ? 'Removed highlights will appear here.'
                  : n
                    ? 'Check Removed to restore a highlight.'
                    : 'Select text in the PDF to add your first highlight.',
        })
    }
    const refresh = async () => {
      const seq = ++version
      const cancelled = () => this.dead || seq !== version
      status.textContent = 'Reading highlights…'
      try {
        const result = all
          ? await this.scanPapers(cancelled, (done, total) => {
              status.textContent = 'Reading papers · ' + done + ' of ' + total
            })
          : await this.highlightRows(current, currentNote)
        if (cancelled()) return
        warning.hidden = !result.incomplete
        warning.textContent = warning.hidden
          ? ''
          : all
            ? 'Some papers are missing a note or readable highlight data. Check the reading notes and your annotations backup.'
            : 'Some highlights are missing location data. Run Sync annotations for Zotero excerpts. For local highlights, restore the annotations folder from backup.'
        rows = result.rows
        loading = false
        draw()
      } catch {
        if (cancelled()) return
        loading = true
        list.empty()
        status.textContent =
          'Could not read highlights. Check the reading note and annotations folder.'
      }
    }
    this.panels ??= new Set()
    refresh.pdf = current
    refresh.close = () => modal.close()
    this.panels.add(refresh)
    modal.onClose = () => {
      this.panels.delete(refresh)
      version++
    }
    const reset = () => {
      limit = 30
      list.scrollTop = 0
      draw()
    }
    if (!all) {
      active.onclick = () => {
        removed = false
        reset()
      }
      hidden.onclick = () => {
        removed = true
        reset()
      }
    }
    search.oninput = select.onchange = reset
    search.onkeydown = (event) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
        return
      const first = list.querySelector('.zs-open')
      if (!first || !['Enter', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Enter') first.click()
      else first.focus()
    }
    modal.open()
    search.focus()
    await refresh()
  }
  async paint() {
    this.references?.check()
    const leaves = this.leaves()
    this.p?.progress?.sync(leaves)
    for (const l of leaves) {
      if (!/[A-F0-9]{12}$/.test(l.view.file.basename)) continue
      this.bind(l.view.containerEl.ownerDocument)
      const note = this.note(l.view.file)
      if (!note) {
        l.view.containerEl
          .querySelectorAll('.zs-layer')
          .forEach((el) => el.remove())
        continue
      }
      let data = this.cache.get(note.path)
      if (!data) {
        const revision = this.revision,
          file = l.view.file
        const s =
          this.editor(note)?.getValue() ?? (await this.app.vault.read(note))
        if (this.dead) return
        const marks = new Map()
        for (const a of await this.records(l.view.file)) {
          if (this.block(s, a))
            marks.set(a.id.startsWith('local-') ? a.id : a.id.split('-')[0], a)
        }
        for (const m of s.matchAll(/^%%zs (.+)%%$/gm)) {
          try {
            const a = JSON.parse(m[1])
            if (Array.isArray(a.rects))
              marks.set(
                a.id.split('-')[0] === 'local' ? a.id : a.id.split('-')[0],
                a,
              )
          } catch {}
        }
        if (this.dead || revision !== this.revision || file !== l.view.file)
          continue
        this.stamp = (this.stamp || 0) + 1
        data = {
          marks: [...marks.values()].filter((x) => !x.hidden),
          stamp: this.stamp,
        }
        this.cache.set(note.path, data)
      }
      for (const page of l.view.containerEl.querySelectorAll(
        '.page[data-loaded]',
      )) {
        const n = Number(page.dataset.pageNumber),
          vp = this.viewer(l)?.getPageView(n - 1)?.viewport
        if (!vp) continue
        const old = page.querySelector('.zs-layer'),
          tag = data.stamp + '-' + vp.rotation
        if (old?.dataset.tag === tag) continue
        old?.remove()
        const layer = page.createDiv('zs-layer')
        layer.dataset.tag = tag
        layer.style.cssText =
          'position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden'
        layer.style.setProperty('--boann-opacity', String(this.opacity()))
        for (const a of data.marks.filter((m) => m.page === n))
          for (const rect of a.rects) {
            if (
              !Array.isArray(rect) ||
              rect.length !== 4 ||
              !rect.every(Number.isFinite)
            )
              continue
            const [x, y, u, v] = vp.convertToViewportRectangle(rect)
            const color = /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : palette[0]
            const stripe = layer.createDiv()
            stripe.dataset.zsId = this.token(a)
            Object.assign(stripe.style, {
              position: 'absolute',
              left: (100 * Math.min(x, u)) / vp.width + '%',
              top: (100 * Math.min(y, v)) / vp.height + '%',
              width: (100 * Math.abs(u - x)) / vp.width + '%',
              height: (100 * Math.abs(v - y)) / vp.height + '%',
              background: color,
              opacity: 'var(--boann-opacity, 0.22)',
            })
          }
      }
    }
  }
}

const getLocal = (route, raw = false) =>
  new Promise((resolve, reject) => {
    if (
      !/^(?:\?itemType=attachment|\/[A-Z0-9]{8}\/children\?itemType=annotation)&limit=100&start=\d+$/.test(
        route,
      ) &&
      !/^\/[A-Z0-9]{8}\/file\/view\/url$/.test(route) &&
      route !== '?itemType=attachment&limit=1&start=0'
    )
      return reject(Error('Unsupported Zotero route.'))
    const curl =
      process.platform === 'win32'
        ? require('path').join(
            process.env.SystemRoot || 'C:\\Windows',
            'System32',
            'curl.exe',
          )
        : '/usr/bin/curl'
    const url = 'http://127.0.0.1:23119/api/users/0/items' + route
    require('child_process').execFile(
      curl,
      ['-q', '--noproxy', '*', '-fsS', '--max-time', '8', url],
      { windowsHide: true, maxBuffer: 16777216 },
      (e, s) => {
        if (e)
          return reject(Error('Zotero is unavailable or the PDF is missing.'))
        try {
          resolve(raw ? s : JSON.parse(s))
        } catch {
          reject(Error('Unexpected Zotero response.'))
        }
      },
    )
  })
