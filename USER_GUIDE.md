# Boann user guide

Read a Zotero PDF beside an editable Markdown note. Each highlight links back to its page, so you can check the original passage as you write.

**Upgrading from FolioLark Papers?** Update the existing plugin. Keep its folder name and any launcher settings. Your highlights and reading notes stay in place.

## Install and connect

1. In Obsidian Desktop 1.13 or later, open **Settings → Community plugins → Browse**.
2. Search for **Boann** or open its [community listing](https://community.obsidian.md/plugins/foliolark-papers). Choose **Install**, then **Enable**.
3. Open Zotero Desktop. For the in-app picker and annotation import, enable the local API in **Settings → Advanced**. Make sure the PDF is downloaded in your personal library.

**Manual installation** — Download the **desktop ZIP** from [Releases](https://github.com/zjgao-spin/boann/releases/latest). Extract the `foliolark-papers` folder into `.obsidian/plugins/` inside your vault. Restart Obsidian and enable **Boann** under **Settings → Community plugins**.

**Updating manually?** Back up your vault first. Replace only `main.js`, `manifest.json` and `styles.css`. Keep `data.json` and the `annotations` folder, then restart Obsidian.

## Find the controls

Click the **Boann** open book icon in Obsidian’s left ribbon. The menu groups **Open paper from Zotero**, **Continue reading**, **Search all highlights**, **Browse highlights**, **Sync annotations**, **Quick start** and **Settings** in one place.

For keyboard access, press **Ctrl+P** (**Cmd+P** on macOS) and type **Boann** in the command palette.

## Open a paper

- **From Obsidian** — Choose **Open paper from Zotero**. Search for a filename, attachment title or item key. Select a PDF and press **Enter**.
- **From Zotero on Mac** — Use [Mac setup](#open-from-zotero-on-mac) once. Boann sets Zotero’s PDF reader for you.
- **From Zotero on Windows** — Set up the [optional launcher](./windows/README.md), then double-click a PDF attachment in Zotero.

![A fictional attachment opens in Obsidian with the PDF and note side by side.](./images/open.png)

The PDF copy goes into `02 Literature/Zotero/PDF`. The matching note starts in `02 Literature/Zotero`. You can move the note within the vault if you keep its filename unique and unchanged.

## Continue reading

Choose **Boann → Continue reading** and press **Enter** to reopen your most recent paper and its note. To resume another paper, search by filename. The list shows the last page you read, for example *Page 8 of 24*. This works offline.

When you reopen a closed PDF through Boann, it starts on the saved page. An open tab keeps its current position. Clicking a highlight takes you directly to that passage. If you return to page 1, the list remembers page 1 too. Papers without saved progress appear below recent ones in order of file modification.

## Open from Zotero on Mac

1. Open the vault where you want to read. Update Boann to **0.3.0** or later and enable it. If this is a new Zotero installation, open Zotero once. Save your work, then **quit Zotero with ⌘Q**. Leave Obsidian open.
2. In Obsidian, go to **Settings → Boann → Zotero**. Next to **Open from Zotero**, choose **Set up → Open Script Editor**.
3. Review the local script in Apple’s Script Editor. Press **⌘R** within 15 minutes. The script exports a reader to your user Applications folder. Boann verifies the reader, saves your previous Zotero PDF preference and switches it automatically. Wait for **Zotero connected** in Obsidian.
4. Reopen Zotero. **Double-click a downloaded PDF attachment** in My Library. The PDF and note should open side by side in the selected vault. A single click selects the item.

**Restore your previous reader** by quitting Zotero and choosing **Settings → Boann → Zotero → Set up → Restore**. Do this before uninstalling Boann or connecting another vault. You can then remove the exported Boann Reader app. Your system PDF default stays unchanged.

If setup cannot identify one default Zotero profile or detects a reader override, it stops without replacing your choice. Use **Open paper from Zotero** in Obsidian while you check the profile. If a setup link expires, start again from **Set up**. Keep the generated script private.

## Preview a figure or table

Click **Fig. 2**, **Figure 3** or **Table 1** in the paper. Boann shows one preview beside the text. Click the detail you want to enlarge, or choose **Zoom in** and scroll. Choose **Fit** to see the original crop again. Press **Esc** to close.

Boann checks the linked page first, then the current page, up to six pages on either side and the final four pages. It uses caption text and page layout to estimate the crop. Two-column layouts, split tables, rotated pages and scans can make the result incomplete. If only the link is available, choose **View source** to inspect the page in the card.

### Back to reading

Choose **Open page** in a figure, table or reference card to see the surrounding text. Click **Back to p. 6** to return to your previous reading position on page 6. The button shows your own page number. A new jump replaces the previous shortcut. Choose **×** to dismiss it.

## Preview a reference

Click an in-text citation such as **[12]** in a PDF opened through Boann. The reference appears in a card beside the page. Press **Esc** or click outside to dismiss it. Choose **Open page** only when you want to move to the bibliography.

For **[3–5, 8]**, click **8** to start with reference 8. Choose **3**, **4** or **5** along the top to switch entries in the same card. Boann also recognizes adjacent brackets and linked superscript lists. When a number has keyboard focus, use **←** or **→** to switch, **Home** to select the first entry or **End** for the last.

Choose **Copy reference** to copy the selected entry. Boann uses the printed reference number to follow columns and can join a continuation on the next page. Check the original before citing it. If the text cannot be isolated, **View source** shows the original PDF in the card without moving your reading position.

When available, choose **DOI**, **PubMed**, **arXiv** or a website name below the text to open it in a browser. Boann reads identifiers and embedded links from that entry. It performs no online lookup, so some entries have no link.

Boann recognizes common internal citation links. For selectable bracketed numbers without links, it looks for a numbered bibliography in the final 16 pages. Scans, unusual numbering and groups larger than 100 entries may not resolve. Turn off **Reference and figure previews** under **Settings → Boann → Reading** to restore the standard behavior.

## Save a reference for later

1. Click a citation in the PDF. In a group like **[3–5, 8]**, select the number you want.
2. Check the entry and choose **Save**. Boann adds one Markdown task under **To read** in the paired note. The task includes a DOI, PubMed or arXiv link when available.
3. Click **Cited on p. 6 · Ref. 8** to return to the page that cited the paper. Check the task off when you finish reading it.

Repeated saves of the same identifier or reference text leave the original task intact. **Undo** removes an accidental save. If you have edited the task, manage it directly in Markdown. **Save** is available only for readable text entries with a matching note. It does not download the cited paper, look up metadata online or add items to Zotero.

## Try a highlight

1. Select a sentence on one PDF page. Hover over a color to see its category. Click a color to highlight immediately, or choose **Note** to add a comment.
2. For example, select a sentence describing a ten-minute birdsong survey. Choose **Note**, select **Method** and write “Would a later start change the count?” Press **Ctrl+Enter** or **Cmd+Enter** to save.
3. In **Live Preview** or **Reading view**, click the card or its page number under **Highlights**. The PDF returns to the passage. Use **Browse highlights** to search comments and filter by category.

![A highlighted method and a question in the reading note.](./images/passage.png)

## Search across papers

1. Open your draft and choose **Search all highlights** from the open book menu or command palette. You can leave Zotero closed.
2. Enter one or more words, such as `birdsong sunrise`. Each word can match a different part of the same result, including the paper filename, category, excerpt and comment. Choose **Method** to narrow the results to your own methods highlights, or **Zotero** for imported annotations.
3. Click a result or press **Enter** for the first match to open the source passage. To stay in the draft, choose **Copy with source** instead. Press **Esc** and paste on a blank line.
4. The pasted quote includes the paper name, page, excerpt and any comment. Click the rendered quote to revisit the passage. Its page link still works if Boann is disabled. The quote is a snapshot, so later edits to the original highlight do not change it.

**Copy with source** also works in **Browse highlights** for the current paper. The copy uses the system clipboard and includes your comment and the vault-relative PDF path. Review it before sharing outside the vault. It is a reading aid. Verify citations against the original paper.

The search window reads paired notes and annotation files on demand. It searches active highlights from saved papers. Close and reopen the window to refresh. To restore a hidden highlight, use **Browse highlights → Removed** in its paper. If a paper is missing, check its matching note and annotation backup.

## Edit, remove or restore

| Goal | Action |
| --- | --- |
| Change a local highlight | Click the marked text in the PDF, edit the color or comment and choose **Save**. |
| Keep the excerpt and comment without color | Choose **Remove highlight**. |
| Bring the color back | Choose **Undo** immediately or **Browse highlights → Removed → Restore** later. |
| Delete the local excerpt and comment | Choose **Edit → Delete excerpt…** and confirm. Deleted excerpts stay out of **Removed**. Use **Undo** in the same session if needed. |

![Removing and restoring a highlight.](./images/undo.png)

If you edited a card directly in Markdown, continue editing it there. Boann protects those edits from replacement or deletion through the plugin.

## Adjust your settings

Open **Settings → Boann**.

| Group | Setting | How to use it |
| --- | --- | --- |
| Reading | Focus on open | Keep **Reading note** to start typing immediately, or choose **PDF** to start scrolling. |
| Reading | Remember reading progress | On by default. Turn off to clear saved pages for this vault on this device and stop recording progress. |
| Reading | Default category | New comments created with **Note** start as **Key point** unless you change this setting. Picking a color overrides the default. |
| Reading | Highlight opacity | Defaults to 22%. Lower it for lighter PDF highlights, or choose 36% for the previous appearance. |
| Reading | Reference and figure previews | Preview citations, figures and tables in one card without moving the PDF. |
| Zotero | Automatic import | On by default. Turn it off to import annotations manually with **Sync annotations**. |
| Zotero | Local connection | Click **Check connection** to test read-only access to Zotero’s local API. |
| Zotero | Open from Zotero (Mac) | Set up double-click opening or restore your earlier PDF reader. |

## Troubleshooting

- **Can't connect?** Open Zotero, check the local API setting and retry. For an empty list, check that your personal library has PDF attachments.
- **Missing file?** Download the PDF in Zotero first. The picker accepts local PDFs up to 512 MB.
- **Multiple notes match this PDF?** Move the intended note back to `02 Literature/Zotero` or rename the extra copies. Reopen the paper, then choose **Sync annotations** if needed.
- **No selection toolbar?** Select text on a single page. For scans without selectable text, place the cursor in the matching note and run **Insert page link**.
- **Missing highlights?** Run **Sync annotations** to refresh Zotero annotations. For local highlights, restore `.obsidian/plugins/foliolark-papers/annotations/` from backup. Without coordinates, links still open the page.

## Privacy

Reading progress stays in Obsidian’s local storage for this vault. Boann keeps up to 50 paper IDs in reading order with the last page and page count. No titles, paths, excerpts or reading times are stored in this history.

Boann reads your Zotero library and leaves the original PDF untouched. The optional Mac setup changes only Zotero’s PDF reader preference, with a private backup in the profile. A one-time local cache file passes each PDF path to the plugin. Local highlights stay in your vault. Your vault sync or backup provider may copy PDFs, notes and annotation data. Keep a backup of all three before uninstalling.
