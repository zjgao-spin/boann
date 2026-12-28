# FolioLark Papers

Read a Zotero PDF beside its Markdown note. Select text for a highlight, add your interpretation, and use the page link to check the original passage later.

**Desktop beta · Personal Zotero library · One-way import**

## Start with one paper

1. Open Zotero Desktop and enable its local API in Settings → Advanced.
2. In Obsidian, open the command palette and choose **FolioLark Papers → Open paper from Zotero**. Search by attachment title, filename or item key.
3. Select a PDF. Its local copy opens beside a note with sections for a summary, research notes and highlights.
4. Select text on one page. Hover over the colors to preview categories, or choose **Note** and press Ctrl+Enter (Cmd+Enter on macOS) to save.
5. Choose **Browse highlights** to search excerpts or filter by category. Pick a result to return to the passage.

**Jump back to the source.** In Live Preview or Reading view, click the rendered highlight card or its page number. The matching PDF opens alongside the note or comes forward in its existing window. A short pulse marks the passage, even on the current page. If coordinates are missing, the link returns to the page. Modifier-clicks keep their normal behavior.

Choose **Continue reading** for papers already in this vault, even when Zotero is closed. Click a local highlight to revise its color or note. If you edited a generated passage in Markdown, continue editing there so the plugin can preserve your changes.

## How import works

- The plugin copies selected PDFs to **02 Literature/Zotero/PDF**. Existing copies are left alone. Changes to the original PDF do not refresh the copy.
- Notes begin in **02 Literature/Zotero**. You can move them within the vault. Keep their filenames unchanged.
- Zotero annotations are checked when a PDF opens and once per minute while visible. Use **Sync annotations** for a manual check.
- Changed Zotero annotations are appended as revisions. Deletions do not propagate. Local highlights and comments stay in the vault. The original PDF and Zotero records are never edited.
- The eight categories are Key point, Method, Result, Question, Theory, Application, Reference and Limitation. Each note includes a page link. Screen coordinates are stored separately.

## Installing the beta

Use Obsidian Desktop 1.13 or newer. Download main.js, styles.css and manifest.json from the same release into your vault's .obsidian/plugins/foliolark-papers/ folder. Restart Obsidian and enable **FolioLark Papers** under Settings → Community plugins. Try it in a test vault first.

The optional Windows helper in the source repository opens PDFs from Zotero by double-click. The plugin works without it. The helper is installed manually.

## Privacy and moving devices

There is no plugin account, payment, analytics or cloud backend. Network requests are read-only GET requests to Zotero Desktop on 127.0.0.1 port 23119 using system curl. The plugin reads personal-library attachment metadata, requests file locations, reads selected PDF files outside the vault to copy them, and imports annotations. It does not request API credentials or contact an AI service. Your own vault sync provider may upload the resulting files.

For your other desktop, sync the vault, PDFs and .obsidian/plugins/foliolark-papers/annotations/ folder. The latter contains excerpts, comments and PDF coordinates. Back it up before uninstalling. Use the same Zotero personal library. The in-app picker uses the Zotero attachment key across devices. The optional Windows helper uses local paths, so mixing the two entry points can produce separate copies. Avoid simultaneous changes on two devices. There is no automatic conflict resolution.

## Limits and troubleshooting

- Windows is the primary test platform. macOS and Linux need /usr/bin/curl and have not been tested. Mobile, group libraries, OCR and freehand drawings are outside this beta.
- A scanned PDF needs selectable text for highlighting. A page link still works without it.
- If the picker is empty, check that Zotero is open and PDF files are available locally. Linked folders on network shares are unsupported.
- Highlight overlays use internal PDF viewer APIs that can change between Obsidian releases. Markdown notes remain readable without the plugin.
- If reporting a bug, include app versions, platform and steps using a public sample PDF. Do not upload your library or private notes.

## Development

The unbundled main.js is the runtime source. There is no build step or package installation. Run node --test test/desk.test.js with Node.js 20 or later. Tests use synthetic data by default.

License: MIT. Independent community project. Unaffiliated with Obsidian or Zotero.
