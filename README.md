# Quick Note (siyuan-quick-note)

A tiny "quick note" popup plugin for SiYuan: open a floating window, jot something down, save it to a document with a timestamp.

## Features

- Drag the popup by its header (the position is remembered), and drag any edge or corner to resize it (the size is remembered); double-clicking the header resets position and size to the centered default
- Open with `Alt+Shift+N` (default in-app hotkey; change it in Settings → Keymap → Plugin) or the "Open Quick Note" command
- Markdown is supported; the formatting toolbar inserts bold (`Ctrl+B`), italic (`Ctrl+I`), strikethrough, highlight, inline code, H1/H2/H3, bullet list, numbered list, task list, quote, code block, and divider; pressing `Enter` in a list/task/quote continues the item automatically, and `Enter` on an empty item exits the list
- `Ctrl + Enter` saves and closes, `Esc` closes, `Enter` inserts a newline
- Images: paste a clipboard image with `Ctrl+V`, drop image files onto the popup, or click the image button in the footer; images are uploaded as SiYuan assets and inserted at the cursor as `![alt](assets/...)` Markdown
- Quote & comment: select text in the SiYuan editor, then click the "Quote & comment (Quick Note)" bubble icon at the end of the selection toolbar; the popup opens with the selected text quoted, and saving writes a blockquote + a back-link to the source block (`[source](siyuan://blocks/blockID)`) + your comment
- Comment list: use the "Comment list" button (speech-bubble icon) at the top of the right sidebar; it lists all quote comments newest first with quoted text, your comment, time, and count badge, plus a refresh button; click "Source" to jump back to the quoted text or "Open" to open the comment block in the Quick Note document; the "Quick Note: comment list" command also opens the list as a dialog
- Screenshot: click the camera button in the footer (or run the "Quick Note: take screenshot" command); the popup hides, captures the current screen, lets you drag a region (Esc or right-click to cancel), then crops, uploads, and inserts the image at the cursor
- Each note is appended to the target document as:

  ```markdown
  **2026-12-16 10:30**

  your note
  ```

- Closing without saving (Esc / Cancel / backdrop click) keeps a local draft, which is restored next time; the draft is cleared after a successful save
- By default it uses or creates a root document named `随手记` in the first open notebook; pick any notebook and document in Settings → Quick Note
- Click the document chip in the popup header to jump to the destination settings
- Config, draft, position, and size live in browser `localStorage` (`siyuan-quick-note:config:v1` / `siyuan-quick-note:draft:v1` / `siyuan-quick-note:pos:v1` / `siyuan-quick-note:size:v1`), so they never trigger plugin reloads

## Commands

| Command | Description |
| --- | --- |
| Open Quick Note | Open the popup (default hotkey `Alt+Shift+N`) |
| Quick Note settings | Choose the target notebook / document |

## Development

```bash
npm install
npm run check   # tsc --noEmit
npm run build   # outputs to dist/
```

Copy `dist/` into your workspace `data/plugins/siyuan-quick-note/`, then reload the UI or re-enable the plugin.

## Known limitations

- Desktop / desktop browser only (no mobile frontend)
- Disabled in publish mode
- The document picker lists at most 500 documents
- Uninstalling the plugin clears its config and draft
