# Contributing to Boann

## Report a problem

1. Reproduce the problem in a test vault with a fictional paper or a public sample PDF.
2. Search [existing issues](https://github.com/zjgao-spin/boann/issues). Include your operating system, Boann, Obsidian and Zotero versions, the steps you took, and what you expected and observed.
3. Keep reports safe to share. GitHub issues are public. Omit private papers, notes, annotations, file paths, logs and credentials. If the problem involves sensitive material, describe it with a fictional example.

For example, “I read *Sample Study* to page 7, returned to page 1 using a highlight link, then opened **Continue reading**. The list still showed page 7.”

## Test a change

Edit `main.js` directly. No build step is needed. From the repository root, use Node.js 20 or later and Python 3. Leave `READING_TEST_LOCAL` unset so the tests use synthetic data.

```sh
node --check main.js
node --test
python -B -m unittest discover -s tools
git diff --check
```

In your pull request, describe the reader-visible change, include a regression test for a bug fix and mention any skipped platform checks.

## Review checklist

- [ ] Zotero library requests remain read-only. Only selected PDFs are copied.
- [ ] Reading progress stays local to the device and vault. Turning it off clears saved pages.
- [ ] Existing Markdown notes, highlights and page links still work.
- [ ] The plugin ID, installation folder and opening protocol remain `foliolark-papers`.
- [ ] The [user guide](./USER_GUIDE.md) matches the behavior.
