![Boann. Trace every idea to its source.](./images/cover.png)

**Boann** opens a Zotero PDF beside its Markdown note in Obsidian. Highlight a passage, add your interpretation, then find it across papers and copy it into your draft with a link to the original page.

**Desktop · Zotero personal library · Read-only library access**

[Install in Obsidian](https://community.obsidian.md/plugins/foliolark-papers) · [User guide](./USER_GUIDE.md) · [Desktop ZIP](https://github.com/zjgao-spin/boann/releases/latest) · [Report a problem](https://github.com/zjgao-spin/boann/issues)

> **Already using FolioLark Papers?** Update in place to get Boann. Your settings, annotations and Zotero launcher keep working. The plugin ID and folder stay `foliolark-papers`.

In Obsidian Desktop, go to **Settings → Community plugins → Browse**, search for **Boann**, then choose **Install** and **Enable**. If your directory still shows **FolioLark Papers**, it is the same plugin. Click the **open book** icon in the left ribbon and choose **Quick start**.

![Double-click a Zotero attachment to open a PDF and reading note side by side in Obsidian.](./images/open.png)

**From Zotero on Mac** · Quit Zotero. Choose **Settings → Boann → Zotero → Open from Zotero → Set up → Open Script Editor**. Review the script and press **⌘R** once. Boann switches Zotero’s PDF reader automatically. Reopen Zotero and double-click a downloaded PDF. [Mac setup and restore](./USER_GUIDE.md#open-from-zotero-on-mac)

**From Zotero on Windows** · Set up the [optional PDF launcher](./windows/README.md) once, then double-click an attachment in Zotero.

**From Obsidian** · Use the Boann menu in the left ribbon or the command palette (**Ctrl+P** or **Cmd+P**). This route needs no launcher. Pick one opening method per paper to avoid duplicate copies.

*Illustrations use a fictional study. No personal library, account or screenshot is shown.*

## Start with one paper

1. Open Zotero Desktop and enable its local API in Settings → Advanced.
2. In Obsidian, click the open book and choose **Open paper from Zotero**. Search by attachment title, filename or item key.
3. Select a PDF. Its local copy opens beside a note with sections for a summary, research notes and highlights.
4. Select text on one page. Hover over the colors to preview categories, or choose **Note** and press Ctrl+Enter (Cmd+Enter on macOS) to save.
5. Choose **Browse highlights** to search excerpts or filter by category. Pick a result to return to the passage.

![An illustrated example. A research question sits next to a passage highlighted on page four of a fictional paper about birdsong.](./images/passage.png)

**Jump back to the source.** In Live Preview or Reading view, click the rendered highlight card or its page number. The matching PDF opens alongside the note or comes forward in its existing window. A short pulse marks the passage, even on the current page. If coordinates are missing, the link returns to the page. Modifier-clicks keep their normal behavior.

**Pick up where you left off.** Choose **Continue reading** and press **Enter** to reopen your most recent paper beside its note, even with Zotero closed. The list shows your last page, such as *Page 8 of 24*. Already open PDFs keep their position.

Click a local highlight to revise its color or note. If you edited a generated passage in Markdown, continue editing there so the plugin can preserve your changes.

## Read without losing your place

Click **Fig. 2** or **Table 1** to see a cropped preview with its caption. Click a detail to enlarge it, or choose **Zoom in** and scroll inside the card. Choose **Fit** to reset. The PDF stays in place.

If you want the surrounding context, choose **Open page**. A small **Back to p. 6** button takes you back to where you were reading. This works for figures, tables and references.

Click **[12]** in a PDF to read the reference as selectable text. A group like **[3–5, 8]** opens one card. Select **3**, **4**, **5** or **8** along the top to switch entries. With a number focused, use the left and right arrow keys to move through the group.

Choose **Save** to add just the selected reference to **To read** in the paired note. The task includes a link to the page where you found it and a DOI, PubMed or arXiv link when available. Choose **Undo** to remove an accidental save. **Copy reference** still copies the original entry.

If the crop or text is uncertain, use **View source** when offered. Press **Esc** to close the card. Scanned pages, unusual layouts or missing captions can limit previews. [See how previews work](./USER_GUIDE.md#preview-a-figure-or-table).

Boann reads the current PDF locally, including numbered references in two-column layouts. It can show **DOI**, **PubMed**, **arXiv** and source links found in the entry or its embedded links. Only clicking an external link opens the website. Boann does not send your citations to a lookup service. For bracketed citations without a working link, it checks the final 16 pages. Scans and unusual numbering may prevent a match.

## Write with sources

From any note, choose **Search all highlights** in the open book menu. Search for words in saved paper names, excerpts or comments, then filter by category. Try **Method** to compare protocols, or **Limitation** to review caveats across studies. Press **Enter** to open the first result.

Choose **Copy with source** on a result. Paste on a blank line in your draft to add a Markdown quote with the excerpt, its comment and a PDF page link. Click the rendered quote to check the passage. The copy stays independent of the original highlight.

Search works offline. It reads matching notes and annotation files in this vault when you open the search window. It skips removed highlights and shows the latest saved revision of each imported annotation. See the [user guide](./USER_GUIDE.md#search-across-papers) for examples.

## Change or remove a highlight

Click marked text in the PDF or use **Browse highlights**. The list also works from a matching reading note when the PDF is closed.

| I want to… | What to choose |
| --- | --- |
| Change the color or comment | Select **Edit** on a local highlight and save. |
| Remove the color but keep the passage and comment | **Remove highlight**. The Markdown card and its page link remain. |
| Bring the color back | **Undo** in the notification, or **Browse highlights → Removed → Restore**. |
| Remove a local excerpt and its comment | **Edit → Delete excerpt…** and confirm. This removes the generated card and annotation. Use **Undo** immediately if needed. |
| Hide a Zotero annotation | **Remove highlight**. This hides its overlay in this vault. The Zotero library is unchanged. |

![Quick guide showing Remove highlight, Undo and Restore.](./images/undo.png)

**Undo last reference save, highlight removal or restore** remembers up to 20 actions in the current plugin session. Removed colors persist across restarts. Deleted excerpts do not appear under Removed. To protect hand edits, the plugin disables editing and deletion of cards whose text you have changed directly in Markdown. You can still hide their highlights.

## Reading preferences

Open **Settings → Boann → Reading**. Highlights default to **22% opacity**. Lower **Highlight opacity** for a lighter touch or set it to **36%** for the previous look. Turn off **Reference and figure previews** if you prefer links to open directly.

Boann remembers the last 50 papers in local storage for this vault on this device. Turn off **Remember reading progress** to clear the saved pages and stop recording them. You can also choose whether the note or PDF gets focus first and set a default category for new notes. Under **Zotero**, use **Check connection** to test the local API.

## How import works

- The in-app picker copies selected PDFs of up to 512 MB to **02 Literature/Zotero/PDF**. Existing copies are left alone. Changes to the original PDF do not refresh the copy.
- Notes begin in **02 Literature/Zotero**. You can move them within the vault. Keep their filenames unchanged and unique. If several moved notes match a paper, Boann pauses updates until you resolve the conflict.
- **Automatic import** is on by default. Boann checks for Zotero annotations when a PDF opens and once per minute while visible. Turn it off to import only when you choose **Sync annotations**.
- Changed Zotero annotations are appended as revisions. Deletions do not propagate. Local highlights and comments stay in the vault. The original PDF and Zotero records are never edited.
- The eight categories are Key point, Method, Result, Question, Theory, Application, Reference and Limitation. Each note includes a page link. PDF coordinates are stored separately.

## Manual installation

Use Obsidian Desktop 1.13 or newer. Download the desktop ZIP from [GitHub Releases](https://github.com/zjgao-spin/boann/releases) and extract the `foliolark-papers` folder into your vault's `.obsidian/plugins/` directory. **Updating?** Keep `annotations/` and `data.json`. Replace only `main.js`, `styles.css` and `manifest.json`. Restart Obsidian and enable **Boann** under Settings → Community plugins. Try it in a test vault first.

The [optional Windows helper](./windows/README.md) in the source repository opens PDFs from Zotero by double-click. The plugin works without it. The helper is installed manually.

## Privacy and backups

Boann runs locally without an account, analytics or a cloud backend. Your vault sync provider may upload files you add to the vault.

### Why Boann needs desktop access

- **Files.** Boann lists vault files to pair PDFs with notes, including notes you moved. It reads the PDFs you select from outside the vault to make local copies. Highlight search reads matching notes and annotation files without creating a persistent index.
- **System commands.** Boann runs the system `curl` tool to read attachment details, file locations and annotations from Zotero Desktop at `127.0.0.1:23119`. These are read-only GET requests. No API key is needed. On macOS, system utilities also open Script Editor, check the reader app and check whether Zotero is running during setup or restore.
- **Clipboard.** **Copy reference** writes the selected reference. **Copy with source** writes the excerpt, comment and vault-relative PDF link. Review private comments before sharing. Boann does not read the clipboard.

**Optional Mac setup** opens a temporary local script in Script Editor. Running it exports a reader to your user Applications folder. With Zotero closed, Boann checks the default profile under ~/Library/Application Support/Zotero, saves only the previous PDF reader preference in .boann-pdf-reader.json and updates that preference in prefs.js. It leaves the system PDF default and Zotero library untouched. To undo, quit Zotero and use **Set up → Restore** before removing Boann. Each open passes a random ID to Obsidian. A private file in ~/Library/Caches/Boann holds the selected PDF path until read. Abandoned requests expire after five minutes and are cleared on the next open in that vault.

Before updating or uninstalling, back up your PDFs, notes and the `.obsidian/plugins/foliolark-papers/annotations/` folder. This folder contains excerpts, comments and page coordinates. Keep the folder private. If location data goes missing, **Sync annotations** can rebuild matching Zotero entries. Restore local entries from a backup.

## Limits and troubleshooting

- Windows is the primary desktop test platform. Automated macOS tests cover the reader export, simulated file opens and preference changes in temporary profiles. Full Mac desktop integration and Linux remain unverified. Mobile, group libraries, OCR and freehand drawings are outside this beta.
- A scanned PDF needs selectable text for highlighting. A page link still works without it.
- If the picker is empty, check that Zotero is open and PDF files are available locally. Linked folders on network shares are unsupported.
- Highlight overlays use internal PDF viewer APIs that can change between Obsidian releases. Markdown notes remain readable without the plugin.
- If reporting a bug, include app versions, platform and steps using a public sample PDF. Do not upload your library or private notes.

## Download history

![Cumulative GitHub release file downloads](./images/downloads.svg)

[Daily snapshots](./stats/downloads.csv) · Public GitHub release counters, recorded in UTC. The plugin file and desktop ZIP are counted separately. Repeat downloads, updates and automated checks are included. These numbers cannot identify people or measure active users.

## Contributors

- [zjgao-spin](https://github.com/zjgao-spin) maintains Boann and directs the product.
- [OpenAI Codex](https://github.com/codex) assisted with plugin development, testing, documentation and release preparation.

## Development

See [Contributing to Boann](./CONTRIBUTING.md) for bug reports, test commands and the review checklist.

The unbundled main.js is the runtime source. There is no build step or package installation. Run 'node --test' with Node.js 20 or later. Tests use synthetic data by default. The cover and launcher diagram have editable SVG sources in `images/`. The diagrams use fictional examples.

[MIT license](./LICENSE). Independent community project. Unaffiliated with Obsidian or Zotero.
