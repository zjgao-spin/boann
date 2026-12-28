const { Plugin, Notice } = require('obsidian')
const folder = '02 Literature/Zotero'
const { SuggestModal } = require('obsidian')
const attachmentName = (a) => (a.filename || a.path || '').split(/[\\/]/).pop()
const paperID = (key) => hash('zotero:library:' + key)
const diskID = (path) =>
  hash(process.platform === 'win32' ? path.toUpperCase() : path)
const cleanTitle = (name) =>
  name
    .replace(/\.pdf$/i, '')
    .replace(/[\x00-\x1f<>:"/\\|?*#%^[\]]/g, ' ')
    .trim() || 'Paper'
class PaperPicker extends SuggestModal {
  constructor(plugin, files) {
    super(plugin.app)
    this.plugin = plugin
    this.files = files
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
          (attachmentName(a) + ' ' + a.title + ' ' + a.key)
            .toLowerCase()
            .includes(w),
        ),
      )
      .slice(0, 75)
  }
  renderSuggestion(a, el) {
    el.createDiv({ text: attachmentName(a) })
    el.createEl('small', {
      text: a.saved
        ? 'In this vault'
        : [a.title, a.key].filter(Boolean).join(' · '),
    })
  }
  onChooseSuggestion(a) {
    const p = this.plugin
    p.queue = p.queue
      .then(() => (a.saved ? p.show(a.saved) : p.importPDF(a)))
      .catch((e) => new Notice(e.message, 7000))
  }
}

module.exports = class ReadingDesk extends Plugin {
  onload() {
    this.queue = Promise.resolve()
    this.marks = new Marks(this)
    if (this.app.viewRegistry?.getTypeByExtension?.('pdf') === null)
      this.registerExtensions(['pdf'], 'pdf')
    this.addCommand({
      id: 'open-paper',
      name: 'Open paper from Zotero',
      callback: () => this.pick(),
    })
    this.addRibbonIcon('library', 'Open paper from Zotero', () => this.pick())
    const cite = () => {
      const w = this.app.workspace
      const pdf = w
        .getLeavesOfType('pdf')
        .find(
          (l) =>
            l.view.file?.parent.path === folder + '/PDF' &&
            l.view.containerEl.offsetWidth,
        )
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
      ({ id, title }) => {
        if (/^[A-F0-9]{12}$/.test(id))
          this.queue = this.queue
            .then(() => this.show(id, title))
            .catch((e) => new Notice('Zotero • ' + e.message, 10000))
      },
    )
  }
  saved() {
    return this.app.vault
      .getFiles()
      .filter(
        (f) =>
          f.parent?.path === folder + '/PDF' &&
          / - [0-9A-F]{12}\.pdf$/.test(f.name),
      )
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .map((f) => ({
        filename: f.basename.slice(0, -15) + '.pdf',
        saved: f.basename.slice(-12),
      }))
  }
  resume() {
    const files = this.saved()
    if (!files.length)
      return new Notice(
        'Choose Open paper from Zotero to add your first paper.',
      )
    const modal = new PaperPicker(this, files)
    modal.setPlaceholder('Continue reading a saved PDF…')
    modal.setInstructions([{ command: 'Enter', purpose: 'Open PDF and note' }])
    modal.open()
  }
  async pick() {
    try {
      const files = await this.marks.library()
      if (!files.length) throw Error('No PDF attachments found in My Library.')
      const saved = new Set(this.saved().map((x) => x.saved))
      new PaperPicker(
        this,
        files.map((a) =>
          saved.has(paperID(a.key)) ? { ...a, saved: paperID(a.key) } : a,
        ),
      ).open()
    } catch (e) {
      new Notice(
        'Open Zotero and enable the local API in Settings → Advanced. ' +
          e.message,
        7000,
      )
      if (this.saved().length) this.resume()
    }
  }
  async importPDF(a) {
    const path = await this.marks.resolvePDF(a)
    const id = paperID(a.key),
      v = this.app.vault
    const prior = this.saved().find(
      (x) => x.saved === id || x.saved === diskID(path),
    )
    if (prior) {
      this.marks.keys.set(prior.saved, a.key)
      return this.show(prior.saved)
    }
    const full = cleanTitle(attachmentName(a))
    const dest =
      folder + '/PDF/' + full.slice(0, 105).trimEnd() + ' - ' + id + '.pdf'
    if (!v.getAbstractFileByPath(dest)) {
      const fs = require('fs').promises
      const data = await fs.readFile(path)
      if (!data.subarray(0, 1024).includes(Buffer.from('%PDF-')))
        throw Error('The attachment is not a PDF.')
      for (const dir of ['02 Literature', folder, folder + '/PDF'])
        if (!v.getAbstractFileByPath(dir)) await v.createFolder(dir)
      await v.createBinary(
        dest,
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      )
    }
    this.marks.keys.set(id, a.key)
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
    let note = this.marks.note(pdf)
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
    const left =
      find(pdf) ||
      (previous && partner
        ? w.createLeafInParent(previous.parent, previous.parent.children.length)
        : w.getLeaf('tab'))
    if (left.view.file !== pdf)
      await left.setViewState({
        type: 'pdf',
        state: { file: pdf.path },
        active: true,
      })
    await w.revealLeaf(left)
    const existing = find(note)
    const right =
      existing && existing.parent !== left.parent
        ? existing
        : partner && partner.parent !== left.parent
          ? w.createLeafInParent(partner.parent, partner.parent.children.length)
          : w.createLeafBySplit(left, 'vertical', false)
    await right.openFile(note, { active: true })

    w.setActiveLeaf(right, { focus: true })
    if (fresh) right.view.editor?.setCursor({ line: 6, ch: 0 })
    this.lastOpened = Date.now()
    this.marks.pull(left)
    return { pdf: pdf.name, split: left.parent !== right.parent }
  }
}

const { Modal } = require('obsidian')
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
  constructor(app, a, save) {
    super(app)
    this.a = a
    this.save = save
  }
  onOpen() {
    this.modalEl.addClass('zs-note')
    this.setTitle(this.a.editing ? 'Edit highlight' : 'Note')
    this.titleEl.createSpan({ text: 'p. ' + this.a.page })
    const el = this.contentEl
    const quote = el.createDiv({ cls: 'zs-excerpt', text: this.a.text })
    quote.style.borderColor = this.a.color
    const area = el.createEl('textarea', {
      placeholder: 'Add a note…',
      attr: { 'aria-label': 'Note' },
    })
    area.value = this.a.comment || ''
    const caption = el.createDiv({
      cls: 'zs-caption',
      text: names[palette.indexOf(this.a.color)],
    })
    const foot = el.createDiv('zs-foot')
    swatches(
      foot,
      (c) => {
        caption.textContent = names[palette.indexOf(c)]
        this.a.color = c
        quote.style.borderColor = c
      },
      this.a.color,
    )
    const ok = foot.createEl('button', {
      cls: 'zs-save',
      text: 'Save',
      attr: { title: 'Ctrl + Enter' },
    })
    ok.onclick = async () => {
      ok.disabled = true
      try {
        await this.save({ ...this.a, comment: area.value.trim() })
        this.close()
      } catch (e) {
        ok.disabled = false
        new Notice(e.message)
      }
    }
    area.onkeydown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        ok.click()
      }
    }
    area.focus()
  }
}
class Marks {
  constructor(p) {
    this.p = p
    this.app = p.app
    this.cache = new Map()
    this.keys = new Map()
    this.pending = new Map()
    const run = () => {
      const l = this.leaves()[0]
      if (l) this.pull(l, true)
      else new Notice('Open a Zotero PDF first.')
    }
    p.addCommand({ id: 'sync', name: 'Sync annotations', callback: run })

    p.addCommand({
      id: 'highlight',
      name: 'Add note',
      callback: () => this.choose(),
    })
    p.addRibbonIcon('highlighter', 'Browse highlights', () => this.browse())
    p.addCommand({
      id: 'browse',
      name: 'Browse highlights',
      callback: () => this.browse(),
    })
    this.docs = new Set()
    this.bind = (doc) => {
      if (this.docs.has(doc)) return
      this.docs.add(doc)
      this.bindNavigation(doc)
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
      this.btn?.remove()
      for (const doc of this.docs)
        doc.querySelectorAll('.zs-layer').forEach((x) => x.remove())
    })
    p.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f.extension === 'md' && this.cache.has(f.path))
          this.cache.delete(f.path)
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
  note(pdf) {
    return (
      this.app.vault.getAbstractFileByPath(
        folder + '/' + pdf.basename + '.md',
      ) ||
      this.app.vault.getMarkdownFiles().find((f) => f.basename === pdf.basename)
    )
  }
  viewer(l) {
    return l.view.viewer?.child?.pdfViewer?.pdfViewer
  }
  selection(
    doc = this.leaves()[0]?.view.containerEl.ownerDocument || document,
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
        color: palette[0],
        id: 'local-' + Date.now(),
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
    doc = this.leaves()[0]?.view.containerEl.ownerDocument || document,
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
    const list = await this.items('?itemType=attachment')
    this.catalog = list.filter(
      (a) => /^[A-Z0-9]{8}$/.test(a.key) && /\.pdf$/i.test(attachmentName(a)),
    )
    return this.catalog
  }
  async resolvePDF(a) {
    if (!/^[A-Z0-9]{8}$/.test(a.key)) throw Error('Invalid attachment key.')
    const raw = await getLocal('/' + a.key + '/file/view/url', true)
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
  async pull(l, manual = false) {
    const pdf = l.view.file,
      id = pdf.basename.slice(-12)
    if (this.pending.has(id)) return
    this.pending.set(id, true)
    try {
      const rows = await this.fetch(id)
      if (this.dead) return
      const n = rows.length ? await this.append(pdf, rows) : 0
      if (manual || n)
        new Notice('Zotero · ' + n + ' new · ' + rows.length + ' total')
      this.status = { id, count: rows.length, n }
    } catch (e) {
      this.status = { id, error: e.message }
      if (manual) new Notice('Check that Zotero is open. ' + e.message)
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
    return JSON.parse(await a.read(path))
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
  append(pdf, rows, edit = false) {
    const job = (this.writes || Promise.resolve()).then(() =>
      this.commit(pdf, rows, edit),
    )
    this.writes = job.catch(() => {})
    return job
  }
  async commit(pdf, rows, edit) {
    const note = this.note(pdf)
    if (!note) throw Error('Reopen this PDF from Zotero to create a note.')
    const prev = await this.records(pdf),
      all = prev.slice()
    const ed = this.editor(note),
      v = this.app.vault
    const before = ed ? ed.getValue() : await v.read(note)
    let s = before.replace(/\r\n/g, '\n'),
      count = 0
    for (const row of rows) {
      const { pdf: unused, editing, ...m } = row
      const old = all.find((x) => x.id === m.id)
      const block = this.block(s, m)
      if (edit) {
        if (!old || !block || block.text !== this.format(pdf, old))
          throw Error('This excerpt has changed. Edit it directly in the note.')
        s =
          s.slice(0, block.start) +
          this.format(pdf, m) +
          s.slice(block.start + block.text.length)
        all[all.indexOf(old)] = m
      } else {
        if (old || block || s.includes('%%zs {"id":"' + m.id + '"')) continue
        if (
          m.id.startsWith('local-') &&
          all.some(
            (x) =>
              x.page === m.page &&
              x.text === m.text &&
              JSON.stringify(x.rects) === JSON.stringify(m.rects) &&
              this.block(s, x),
          )
        )
          throw Error('Already highlighted. Click the highlight to edit it.')
        s = this.insert(s, pdf, m, all)
        all.push(m)
      }
      count++
    }
    if (!count) return 0
    await this.store(pdf, all)
    const conflict = () => {
      throw Error('The note changed. Please try again.')
    }
    try {
      if (ed) {
        if (ed.getValue() !== before) conflict()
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
      } else await v.process(note, (t) => (t === before ? s : conflict()))
    } catch (e) {
      await this.store(pdf, prev)
      throw e
    }
    this.cache.delete(note.path)
    void this.paint().catch(() => {
      this.cache.delete(note.path)
    })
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
        m.id.startsWith('local-') &&
        m.rects.some(([u, v, w, z]) => x >= u && x <= w && y >= v && y <= z),
    )
    if (a?.text) this.choose({ ...a, pdf, editing: true }, doc)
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
          'button, input, textarea, .callout-fold, .edit-block-button, .cm-embed-block-edit',
        )
      )
        return
      const card = target.closest('.callout[data-callout^="zs-"]')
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
        card?.dataset.calloutMetadata,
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
          { opacity: 0.75, outline: '2px solid var(--text-normal)' },
          { opacity: 0.36, outline: '0px solid transparent' },
        ],
        { duration: reduced ? 0 : 1450, easing: 'ease-out' },
      )
    }
  }

  async browse() {
    const l = this.leaves()[0]
    if (!l) return new Notice('Open a Zotero PDF first.')
    const pdf = l.view.file,
      note = this.note(pdf)
    if (!note)
      return new Notice('Use Continue reading to open the matching note.')
    const s = this.editor(note)?.getValue() ?? (await this.app.vault.read(note))
    const rows = (await this.records(pdf))
      .filter((m) => this.block(s, m))
      .sort((a, b) => this.compare(a, b))
    const modal = new Modal(this.app)
    modal.setTitle('Highlights')
    modal.modalEl.addClass('zs-library')
    const el = modal.contentEl
    const search = el.createEl('input', {
      type: 'search',
      placeholder: 'Search excerpts and notes…',
    })
    const select = el.createEl('select')
    select.createEl('option', { value: '', text: 'All colors' })
    names.forEach((name, i) =>
      select.createEl('option', { value: palette[i], text: name }),
    )
    select.createEl('option', { value: 'z', text: 'Zotero' })
    const list = el.createDiv('zs-list')
    const draw = () => {
      list.empty()
      for (const m of rows) {
        const i = m.id.startsWith('local-') ? palette.indexOf(m.color) : -1
        if (select.value && select.value !== (i < 0 ? 'z' : m.color)) continue
        const live = this.block(s, m)
          .text.split('\n')
          .slice(1)
          .join('\n')
          .replace(/^> ?/gm, '')
          .replace(/\*\*/g, '')
        if (!live.toLowerCase().includes(search.value.toLowerCase())) continue
        const b = list.createEl('button')
        b.style.borderLeftColor = m.color || '#999'
        b.createEl('strong', {
          text: (names[i] || 'Zotero') + ' · p. ' + m.page,
        })
        b.createDiv({ text: live || 'View page' })
        b.onclick = async () => {
          modal.close()
          await this.navigate(pdf, m.page, this.token(m))
        }
      }
      if (!list.children.length)
        list.createEl('p', {
          text: rows.length
            ? 'No matches.'
            : 'Select text in the PDF to start highlighting.',
        })
    }
    search.oninput = select.onchange = draw
    draw()
    modal.open()
    search.focus()
  }
  async paint() {
    for (const l of this.leaves()) {
      if (!/[A-F0-9]{12}$/.test(l.view.file.basename)) continue
      this.bind(l.view.containerEl.ownerDocument)
      const note = this.note(l.view.file)
      if (!note) continue
      let data = this.cache.get(note.path)
      if (!data) {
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
        data = { marks: [...marks.values()], stamp: Date.now() }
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
              opacity: '.36',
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
      !/^\/[A-Z0-9]{8}\/file\/view\/url$/.test(route)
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
