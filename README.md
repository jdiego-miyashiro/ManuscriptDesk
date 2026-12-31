# Manuscript Desk · Writing Edition

Static version of the Writing Edition. The two entry points are index.html and writing.html. GitHub Pages can serve this folder directly under a project path. It needs no build step or Python server.

## Work with a manuscript

- Select **Open PDF** and choose a text PDF or a project ZIP. Restoring a project creates a new copy. The original file is preserved.
- Edit the formatted text, use review colors and strikeout, or switch to Markdown to edit the source, tables and math. Save pending edits before moving between formatted text and Markdown.
- **PDF preview** shows the original or the latest generated review copy. **Generate PDF** renders a reflowed copy. Check the result before sharing.
- **Review tickets** can open saved comments or add a ticket by passage. Save ticket progress separately from the draft.
- **Backup** downloads the saved draft, local images, review progress and PDFs. Use it before switching computers or clearing browser storage.

## Storage and limitations

The app stores documents in IndexedDB in the browser on this site. It does not send manuscript files to GitHub. The scripts and styles depend on pinned libraries from jsDelivr. Use a trusted hosting origin. Other pages on the same origin share its storage. Keep private files and backups out of the publishing directory and Git history.

Use a text PDF up to 100 MB. Scans need separate OCR. Reading order, math, tables and images extracted from a PDF may need correction. A project ZIP keeps its editable Markdown and local figures. The browser export is rasterized and may differ in typography, page breaks and equation rendering from a desktop typesetter. Large files may exceed mobile memory or browser quotas. Save regular backups. No automatic cloud sync, desktop file history or Overleaf connection is included.
