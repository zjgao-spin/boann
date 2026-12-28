# FolioLark Papers user guide

Read a Zotero PDF beside an editable Markdown note. Each highlight links back to its page, so you can check the original passage as you write.

## Install and connect

1. In Obsidian Desktop 1.13 or later, open **Settings → Community plugins → Browse**.
2. Search for **FolioLark Papers** or open its [community listing](https://community.obsidian.md/plugins/foliolark-papers). Choose **Install**, then **Enable**.
3. Open Zotero Desktop. In **Settings → Advanced**, enable the local API. Make sure the PDF opens locally in your personal library.

**Manual installation** — Download the **desktop ZIP** from [Releases](https://github.com/zjgao-spin/foliolark-papers/releases/latest). Extract the `foliolark-papers` folder into `.obsidian/plugins/` inside your vault. Restart Obsidian and enable **FolioLark Papers** under **Settings → Community plugins**.

**Updating manually?** Back up your vault first. Replace only `main.js`, `manifest.json` and `styles.css`. Keep the `annotations` folder, then restart Obsidian.

## Find the controls

Click the **FolioLark Papers** open book icon in Obsidian’s left ribbon. The menu groups **Open paper from Zotero**, **Continue reading**, **Browse highlights**, **Sync annotations**, **Quick start** and **Settings** in one place.

For keyboard access, press **Ctrl+P** (**Cmd+P** on macOS) and type **FolioLark** in the command palette.

## Open a paper

- **From Obsidian** — Choose **Open paper from Zotero**. Search for a filename, attachment title or item key. Select a PDF and press **Enter**.
- **From Zotero on Windows** — Set up the [optional launcher](./windows/README.md), then double-click a PDF attachment in Zotero.

![A fictional attachment opens in Obsidian with the PDF and note side by side.](./images/open.png)

The PDF copy goes into `02 Literature/Zotero/PDF`. The matching note starts in `02 Literature/Zotero`. You can move the note within the vault if you keep its filename. Choose **Continue reading** to reopen a saved paper, even when Zotero is closed.

## Try a highlight

1. Select a sentence on one PDF page. Hover over a color to see its category. Click a color to highlight immediately, or choose **Note** to add a comment.
2. For example, select a sentence describing a ten-minute birdsong survey. Choose **Note**, select **Method** and write “Would a later start change the count?” Press **Ctrl+Enter** or **Cmd+Enter** to save.
3. In **Live Preview** or **Reading view**, click the card or its page number under **Highlights**. The PDF returns to the passage. Use **Browse highlights** to search comments and filter by category.

![A highlighted method and a question in the reading note.](./images/passage.png)

## Edit, remove or restore

| Goal | Action |
| --- | --- |
| Change a local highlight | Click the marked text in the PDF, edit the color or comment and choose **Save**. |
| Keep the excerpt and comment without color | Choose **Remove highlight**. |
| Bring the color back | Choose **Undo** immediately or **Browse highlights → Removed → Restore** later. |
| Delete the local excerpt and comment | Choose **Edit → Delete excerpt…** and confirm. Deleted excerpts stay out of **Removed**. Use **Undo** in the same session if needed. |

![Removing and restoring a highlight.](./images/undo.png)

If you edited a card directly in Markdown, continue editing it there. FolioLark protects those edits from replacement or deletion through the plugin.

## Adjust your settings

Open **Settings → FolioLark Papers**.

| Group | Setting | How to use it |
| --- | --- | --- |
| Reading | Focus on open | Keep **Reading note** to start typing immediately, or choose **PDF** to start scrolling. |
| Reading | Default category | New comments created with **Note** start as **Key point** unless you change this setting. Picking a color overrides the default. |
| Zotero | Automatic import | On by default. Turn it off to import annotations manually with **Sync annotations**. |
| Zotero | Local connection | Click **Check connection** to test read-only access to Zotero’s local API. |

## Troubleshooting

- **Can't connect?** Open Zotero, check the local API setting and retry. For an empty list, check that your personal library has PDF attachments.
- **Missing file?** Download the PDF in Zotero first. The picker accepts local PDFs up to 512 MB.
- **No selection toolbar?** Select text on a single page. For scans without selectable text, place the cursor in the matching note and run **Insert page link**.
- **Missing highlights?** Run **Sync annotations** to refresh Zotero annotations. For local highlights, restore `.obsidian/plugins/foliolark-papers/annotations/` from backup. Without coordinates, links still open the page.

## Privacy

Zotero access is read-only. Local highlights stay in your vault. The plugin leaves the original PDF untouched. Your vault sync or backup provider may copy PDFs, notes and annotation data. Keep a backup of all three before uninstalling.
