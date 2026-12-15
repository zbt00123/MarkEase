# MarkEase Help

> Applies to: **v2.2.3**
> This document covers the MarkEase layout, common tasks, Markdown syntax rules and frequently asked questions, and serves as a reference for everyday writing and troubleshooting.

---

## 1. MarkEase Overview

MarkEase is a Markdown editor for **Windows / macOS / Linux**, with an interface and preview styled after GitHub. It runs fully offline: it never uploads documents or collects usage data.

Key features:

- **Three working modes**: Edit, Split and Preview, switchable at any time.
- **Live preview**: GitHub-style typography with syntax highlighting, tables, task lists, footnotes, math and collapsible blocks.
- **Edit in the preview**: double-click a paragraph, table cell or footnote in the preview to change it directly; edits are written back to the Markdown source immediately.
- **A full toolbar**: insert headings, bold, italic, underline, strikethrough, lists, quotes, code, links, images, tables, footnotes and collapsible blocks with one click.
- **Outline and synchronized scrolling**: an outline is generated from headings, and clicking an entry locates the same spot in both the editor and the preview.
- **Find and replace**: case-insensitive or case-sensitive matching, plus fuzzy matching across inline formatting markers.
- **PDF / HTML**: import PDF and HTML and convert them to Markdown; export high-quality PDFs and standalone HTML files.
- **Languages and themes**: Simplified Chinese, Traditional Chinese, English, Japanese and Korean; light / dark themes.
- **Local-first**: documents, images and settings all stay on your machine, and images are collected into the `assets/` folder next to the document by default.

MarkEase suits Markdown-based writing such as technical documentation, study notes, project readmes and blog drafts.

---

## 2. Window Layout

![MarkEase split mode overview](assets/en_US/01-overview.png)

From top to bottom, the main window is divided into the **menu bar → toolbar → editor / preview → status bar**.

### 2.1 Menu Bar

The menu bar offers four groups: File, Edit, View and Help. The shortcut for each item is shown on its right.

| Menu | Main items |
|---|---|
| **File** | New, Open, Recent Files, Save, Save As, Insert Image, Import (PDF / HTML), Export (PDF / HTML), Exit |
| **Edit** | Undo, Redo, Cut, Copy, Paste, Select All, Find |
| **View** | Edit Mode, Split Mode, Preview Mode, Show / Hide TOC, Zoom In, Zoom Out, Reset Zoom, Toggle Theme, Language |
| **Help** | Help, About MarkEase, Check for Updates, Logs, Settings (Set as Default Program / Add to "New" Menu) |


### 2.2 Toolbar

The toolbar turns the most common actions into icon buttons; hover over one to see its name and shortcut. Buttons are grouped by function:

| Group | Contents |
|---|---|
| File | New, Open, Save |
| History | Undo, Redo |
| Inline formatting | Bold, Italic, Underline, Strikethrough, Heading level |
| Block formatting | Unordered List, Ordered List, Task List, Quote, Inline Code, Code Block |
| Insert | Footnote, Link, Image |
| Tools | Format Painter, Eraser, Insert Table, Collapsible Block |
| View | Edit / Split / Preview mode, Toggle Theme, Show / Hide TOC |

> When the window is narrow, a "More" button on the right of the toolbar holds the buttons that no longer fit.

### 2.3 Editor

The editor sits on the left of the window (Split mode) or fills it (Edit mode):

- **Line numbers** appear on the left, and Markdown syntax is highlighted by type.
- Undo / redo, multi-line selection, Tab indentation and automatic list continuation are supported.
- With several lines selected, the list, quote, task and code-block buttons apply to every line at once.
- When typing an ordered list, pressing Enter creates the next number automatically.

### 2.4 Preview

The preview renders the current Markdown in GitHub style:

- Headings, tables, task lists, footnotes, math and code blocks update instantly.
- Double-click a paragraph, table cell or footnote to edit it in the preview.
- Hovering over editable content shows a faint border.
- Click a task-list checkbox to toggle it directly.

### 2.5 Outline

The outline is generated from the document's headings and is hidden by default:

- Press `Ctrl+B` (`⌘ B` on macOS) or click the TOC button in the toolbar to show / hide it. **With no text selected**, `Ctrl/Cmd+B` toggles the outline; with text selected in the editor or in preview editing mode, the same shortcut applies **bold** (see 4.3 and 5.8).
- The help window's outline reads headings from level 1 to level 4 (`#` through `####`); the main window's outline covers all heading levels.
- As you scroll, the current section is highlighted in the outline.
- Click an outline entry to jump to that heading in both the editor and the preview.
- Drag the divider between the outline and the editor to resize the outline.
- The outline stays fixed while the content beside it scrolls, so you can jump at any time.

### 2.6 Status Bar

The status bar runs along the bottom of the window and shows, from left to right:

- **Status message**: Ready, saving, import finished, error messages and so on.
- **Export progress**: a progress bar while a PDF / HTML export runs.
- **Statistics**: the word and line counts of the current document.
- **File path**: the full path of the current document; a new, unsaved document shows "Untitled". Click the path to reveal the file in your file manager.
- **Zoom control**: the current zoom percentage; drag the slider or click the percentage to pick a preset level.

---

## 3. Quick Start

### 3.1 New, Open and Save

| Action | Windows / Linux | macOS |
|---|---|---|
| New | Menu "File → New", or `Ctrl+N` | Menu "File → New", or `⌘ N` |
| Open | Menu "File → Open", or `Ctrl+O` | Menu "File → Open", or `⌘ O` |
| Save | Menu "File → Save", or `Ctrl+S` | Menu "File → Save", or `⌘ S` |
| Save As | Menu "File → Save As", or `Ctrl+Shift+S` | Menu "File → Save As", or `⌘ ⇧ S` |

If the current document has unsaved changes, MarkEase asks whether to save before it creates, opens or closes a document. When closing the window you can choose **Cancel / Discard / Save**.

### 3.2 Switching Working Modes

| Mode | Windows / Linux | macOS | Notes |
|---|---|---|---|
| Edit mode | `Ctrl+Shift+1` | `⌘ ⇧ 1` | Editor only, good for long writing sessions |
| Split mode | `Ctrl+Shift+2` | `⌘ ⇧ 2` | Editor on the left, preview on the right; the default |
| Preview mode | `Ctrl+Shift+3` | `⌘ ⇧ 3` | Preview only, good for reading and presenting |

You can also switch from the "View" menu or the three mode buttons on the right of the toolbar.

### 3.3 Opening a Document by Dragging

Drag a `.md` / `.markdown` / `.txt` file from your file manager into the window to open it:

- The document opens straight away and the status bar shows the folder it lives in.
- Dropping a PDF starts the PDF import flow; dropping HTML converts it to Markdown.
- Dropping an image inserts an image link and files the image into the document's `assets/` folder.

### 3.4 Where Documents and Images Are Saved

MarkEase does not embed images in the Markdown file itself; it references them by relative path:

```text
my-notes/
├── my-notes.md
└── assets/
    ├── image_001.png
    └── image_002.jpg
```

In Markdown that looks like:

```markdown
![Diagram](assets/image_001.png)
```

- Inserting or dropping a local image copies it into the `assets/` folder next to the document.
- While the document is unsaved, images use absolute paths; after the first save they are migrated into `assets/` and referenced relatively.
- When moving or sharing a document, move the `assets/` folder with it.
- If an image name already exists, MarkEase compares the source and existing files in a dialog where you can choose "Replace file" or "Keep both files".

---

## 4. Markdown Syntax

MarkEase is built on **CommonMark + GitHub Flavored Markdown (GFM)** and adds extensions such as footnotes, math and collapsible blocks.

> All screenshots below come from Split mode: Markdown source on the left, the rendered result on the right.

### 4.1 Headings

Use 1–6 `#` characters followed by a space to set the heading level:

```markdown
# Heading 1
## Heading 2
### Heading 3
#### Heading 4
##### Heading 5
###### Heading 6
```

- Headings feed the outline.
- Keep to a single level-1 heading per document.
- A space is required between `#` and the heading text.

### 4.2 Paragraphs and Line Breaks

- Separate paragraphs with **one blank line**.
- MarkEase enables GFM soft line breaks: pressing Enter in the editor also breaks the line in the preview.
- To keep several sentences flowing together in the preview, leave them on one line instead of pressing Enter.

### 4.3 Emphasis, Underline and Strikethrough

```markdown
**Bold**
*Italic*
***Bold italic***
~~Strikethrough~~
<u>Underline</u>
<ins>Underline (the form the toolbar inserts)</ins>
`Inline code`
```

- With text selected, press `Ctrl+B` (`⌘ B` on macOS) to make it bold. With no selection, the shortcut toggles the outline instead.
- In preview editing mode, selecting text and pressing the same shortcut also applies bold.
- The toolbar's "Underline" button inserts `<ins>...</ins>`; both `<u>` and `<ins>` render as underline in the preview.
- Markdown markers inside inline code are not interpreted, so it is the right place for commands, variable names and file names.
- Wrap inline code in single backticks; if the content itself contains a backtick, wrap it in double backticks.

### 4.4 Lists

**Unordered list**:

```markdown
- First item
- Second item
  - Nested child item
  - Another child item
- Third item
```

**Ordered list**:

```markdown
1. Step one
2. Step two
3. Step three
```

**Task list**:

```markdown
- [x] Done
- [ ] Not done
- [x] Done, and **formatting** is allowed
```

- Unordered lists accept `-`, `*` or `+`; staying with `-` is recommended.
- Nest lists by indenting, usually with 2 or 4 spaces.

![Emphasis, lists and task lists in Split mode](assets/en_US/02-inline-lists.png)
### 4.5 Quotes

```markdown
> First-level quote.
>
> > Second-level quote.
> >
> > > Third-level quote.
```

- Quotes can hold other Markdown content such as headings, lists and code blocks.
- The `>` at the start of each line sets the quote level.
- Task lists inside a quote can still be checked normally.

### 4.6 Code

**Inline code**:

```markdown
Use `console.log('Hello')` to print to the console.
```

**Fenced code block**:

````markdown
```python
def hello(name):
    print(f"Hello, {name}!")
```
````

- Fences use three backticks ` ``` ` or three tildes `~~~`.
- Put a language name after the opening fence (such as `python`, `javascript`, `css`, `html` or `bash`) and the preview will highlight the code.
- Markdown markers inside a code block are not interpreted.
- Long lines in a code block wrap in both the preview and exported PDFs instead of being cut off.

### 4.7 Links

```markdown
[MarkEase repository](https://github.com/zbt00123/MarkEase)

<https://github.com/zbt00123/MarkEase>
```

- The square brackets hold the link text and the parentheses the address.
- If the address contains spaces, wrap it in angle brackets: `[Docs](<assets/my docs.md>)`.
- An address starting with `https://` or `http://` becomes a clickable link on its own.
- Hold `Ctrl` (`⌘` on macOS) and click a link in the preview to open it in your system browser.

### 4.8 Images

```markdown
![Image description](assets/example.png)

![Network image](https://example.com/image.png)

![Image with a title](assets/example.png "Image title")
```

- Keep local images in the `assets/` folder next to the document and reference them relatively.
- Network images are downloaded through the built-in proxy when inserted or opened, so they cannot display while offline.
- The image description (alt) is shown when an image fails to load.
- Drag an image in, or click "Insert Image" in the toolbar to insert one from the file picker or a URL.

### 4.9 Tables

```markdown
| Feature | Shortcut | Description |
|---|---|---|
| New | `Ctrl+N` | Create a new document |
| Save | `Ctrl+S` | Save the current file |
| Find | `Ctrl+F` | Open the find bar |
```

**Alignment**: control it with colons in the delimiter row.

```markdown
| Left | Center | Right |
|:---|:---:|---:|
| A | B | 100 |
| C | D | 200 |
```

- The first row is the header, the second the delimiter row, and the rest are data rows.
- Cells accept inline formatting such as bold, italic and inline code.
- Cells cannot contain line breaks directly; for multi-line content, split it across rows or use a list.

![Tables and alignment in Split mode](assets/en_US/03-table.png)
### 4.10 Horizontal Rules

Put three or more `-`, `*` or `_` on a line of their own:

```markdown
---
```

Horizontal rules usually separate large sections. Leave a blank line before and after one.

### 4.11 Footnotes

**Reference**:

```markdown
MarkEase supports footnotes.[^1]
```

**Definition** (usually at the end of the document):

```markdown
[^1]: Footnote text, which can use **bold**, `inline code` and other inline formatting.
```

- Click a superscript in the body to jump to the footnote area.
- The `↩` at the end of a footnote jumps back to the reference.
- Hold `Ctrl` (`⌘` on macOS) and click `[^1]` in the editor to jump as well.
- Deleting a reference from the body automatically cleans up its definition at the end.
- Keep each footnote definition on a line of its own.

### 4.12 Math

Inline math:

```markdown
Mass–energy equivalence $E = mc^2$, the Pythagorean theorem $a^2 + b^2 = c^2$.
```

Block math:

```markdown
$$
\int_{-\infty}^{+\infty} e^{-x^2} \, dx = \sqrt{\pi}
$$
```

A `math` code block works too:

````markdown
```math
f(x) = \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}(x-a)^n
```
````

- Math is rendered by KaTeX and supports common LaTeX math syntax.
- Wrap inline math in single `$`; put block math between `$$` as its own paragraph.
- To show a literal dollar sign in the body, escape it as `\$`.
- A math syntax error shows an error hint in the preview and leaves the rest of the content intact.

![Code blocks and math in Split mode](assets/en_US/04-code-math.png)

### 4.13 Collapsible Blocks

Create collapsible content with the HTML `<details>` / `<summary>` elements:

```html
<details>
<summary>Click to expand: more details</summary>

This content is collapsed and can contain **Markdown**, lists, code blocks and tables.

- First item
- Second item

</details>
```

- A blank line is required between `<summary>` and `<details>` for the inner content to be parsed as Markdown.


![Footnotes and collapsible blocks in Split mode](assets/en_US/05-footnote-details.png)



### 4.14 HTML and Safety

MarkEase supports a subset of common, safe HTML tags, for example:

- Inline tags: `<u>`, `<ins>`, `<span>`, `<sub>`, `<sup>`, `<mark>`, `<kbd>`, `<abbr>`, `<cite>`, `<q>`, `<small>`
- Block structures: `<details>`, `<summary>`, `<picture>`, `<a>`

For safety, scripts, inline events (such as `onclick`) and dangerous tags are filtered out. When opening third-party HTML, MarkEase strips scripts and event attributes before converting.

### 4.15 Escaping

In Markdown, a backslash `\` escapes characters with a special meaning:

```markdown
\*not italic\*
\# not a heading
\[not a link\]
\$100
```

Characters commonly escaped: `\`, `` ` ``, `*`, `_`, `{}`, `[]`, `()`, `#`, `+`, `-`, `.`, `!`, `|`, `$`.

### 4.16 Syntax Cheat Sheet

| Syntax | Result |
|---|---|
| `# Heading` | Heading 1 |
| `## Heading` | Heading 2 |
| `**text**` | Bold |
| `*text*` | Italic |
| `~~text~~` | Strikethrough |
| `<u>text</u>` | Underline |
| `- item` | Unordered list |
| `1. item` | Ordered list |
| `- [x] item` | Completed task |
| `- [ ] item` | Incomplete task |
| `> quote` | Quote block |
| `` `code` `` | Inline code |
| ` ```lang ` | Fenced code block |
| `[text](url)` | Link |
| `![alt](url)` | Image |
| `\| cell \|` | Table cell |
| `---` | Horizontal rule |
| `[^1]` | Footnote reference |
| `$formula$` | Inline math |
| `$$formula$$` | Block math |
| `<details>` | Collapsible block |

> The pipe in table syntax needs no escaping in ordinary body text; the `\|` in the table above only shows a literal pipe inside a cell.

---

## 5. Feature Guide

### 5.1 Format Painter and Eraser

- **Format painter**: place the cursor inside text that already has formatting, click the format painter, then select the target text to apply it; double-click the painter to keep it active, and press `Esc` or click it again to exit.
- **Eraser**: select text and click the eraser to clear inline formatting such as bold, italic, underline, strikethrough and inline code.

### 5.2 Inserting Links

Click the link button in the toolbar, or use the menu item, to open the "Insert Link" dialog:

- After entering a URL, click "Auto Fetch" to read the page title as the link text.
- The link text and site icon can be customized.
- To change a link afterwards, edit the Markdown in the editor directly.

### 5.3 Inserting Tables

Click the table button in the toolbar and pick rows and columns in the grid to insert a standard table. Afterwards:

- Change the header and delimiter rows in the editor to adjust alignment.
- To add or remove rows or columns, edit the Markdown source.

#### Table Column Alignment

- When the cursor is inside a cell, an alignment icon appears next to the `|` on its left.
- Click it to choose Default / Align left / Center / Align right.
- Only the current table's column format is changed; other columns are unaffected.
- In a number cell, the alignment icon is stacked below the numbering `⚡` so they do not overlap.

![Table alignment menu](assets/en_US/08-table-align.png)

#### Automatic Table Row Numbering

- When a table has a number column (the header contains Number / No. / #, or the column is a sequence of numbers, letters, or Chinese numerals), place the cursor in a number cell to show `⚡` on the left.
- Editing a number or deleting a whole row renumbers the current contiguous group automatically.
- A non-number row, or a sequence restarting at `1` / `A` / `一`, starts a new group; automatic numbering only affects the group containing the cursor.
- Click `⚡` to choose Auto numbering / Manual numbering:
  - Auto numbering restores sequential numbering for the group.
  - Manual numbering keeps your edited number and reverts this automatic renumbering.
- The auto / manual mode is shared between the editor and the preview: switching it in one window applies the same mode to the same group in the other window, and the menu highlights the current mode.
- Supports `1.`, `1、`, `1)`, `A/B/C`, `一/二/三`, and bold numbers such as `**1**`.
- Prefixed and suffixed numbers are now recognized too, such as `P0/P1/P2`, `阶段1`, `第1条`, `No.3`, `#4`, `(5)`, `1号` and `1st`; `P0`-style numbering that starts at 0 is supported.
- After manual numbering, if the first row is changed to a larger number (for example `P0` to `P2`), choosing "Auto numbering" again renumbers continuously from that value: `P2`, `P3`, `P4`, …
- A column counts as a number column only when the whole column shares the same prefix / suffix and the values increase regularly, so `UTF8/UTF16`, dates and version numbers are not misdetected.
- Digit width is preserved: changing `8,9,10,11` to `7` gives `7,8,9,10`; changing `08,09,10,11` to `7` gives `07,08,09,10`; the same applies to `001` and `0001`.
- If only leading zeros are deleted (for example `01` to `1`), numbering continues with the new width: `1,2,3`.
- If the first number of a group is changed back to fewer digits (for example `P10` to `P0`), the following rows use the new digit count: `P0`, `P1`, `P2`, … (no `P01`).

![Table numbering menu](assets/en_US/09-table-number.png)

#### Inserting Table Rows/Columns

- After double-clicking a table cell, click the `＋` button below the alignment button.
- The menu can insert an empty row before/after the current row, or an empty column to the left/right.
- Rows cannot be inserted in the header row (the row options are disabled), but columns can.

![Table insert menu](assets/en_US/13-table-insert.png)

### 5.4 Editing in the Preview

Double-click a paragraph, list item, table cell or footnote in the preview to start editing:

- Edits are written back to the Markdown when the field loses focus, or when you switch modes, save or search.
- Bold, italic and inline code still work inside table cells.
- While editing in the preview, the same formatting shortcuts work: inline formats apply to the selected text, and heading / paragraph / list shortcuts apply to the current block.
- Editing in the preview does not handle complex work such as inserting images or footnotes; if a prompt appears, click a blank area to finish editing and use the editor instead.

#### Editing Tables in the Preview

- Double-click a table cell in the preview to edit it; the alignment button appears on the left of the cell being edited. If the column is a number column, `⚡` also appears.
- The alignment button changes the whole column; the `⚡` menu offers Auto numbering / Manual numbering.
- Edits in the preview are synced back to the Markdown source and added to undo history.

![Preview table tools](assets/en_US/11-preview-table-tools.png)

#### Image Resizing

- Click an image in the preview to show handles on the right, bottom, and bottom-right.
- Drag the right handle to change width (height unchanged), the bottom handle to change height (width unchanged), or the bottom-right handle to resize proportionally.
- Releasing writes the size back to Markdown (the image becomes an HTML `<img>` with `width` / `height`).
- Left and top handles are not shown.
- A dashed guide appears while dragging and snaps to other image edges within 10 px; corner resizing stops at the preview container width while keeping the aspect ratio.

![Image resize handles](assets/en_US/14-image-resize.png)

#### Image Floating Toolbar

- When the cursor is inside image source in the editor, or an image is clicked in the preview, a one-row toolbar appears above the image.
- Type `Width` / `Height` directly. The `🔗` button locks the aspect ratio by default; click it to adjust them independently.
- If the entered width exceeds the preview container, it is automatically limited to the maximum allowed width.
- `↺` removes the image width/height and restores the default size; when no size is present, the fields show the default dimensions.
- `Image title` edits the image title; an existing title is filled in automatically.
- The image icon (hover tooltip “Replace image”) opens the picker and replaces the current image while keeping the title and default size.
- The toolbar is translucent when not hovered, opaque when hovered, and follows page scrolling.

![Image floating toolbar](assets/en_US/15-image-toolbar.png)



#### Right-click Find and Search

- Select text in the editor or preview and right-click:
  - **Find** fills the selected text into the find bar automatically.
  - **Search** opens the system default browser with its default search engine.
- The help content also supports right-click **Copy / Search on the web / Find in help** after selecting text.

### 5.5 Task Lists

- Type `- [ ]` or `- [x]` in the editor to create a task.
- Click a checkbox in the preview to toggle it.
- Copied content stays as the literal `- [x]` / `- [ ]` text, so other editors recognize it too.

### 5.6 Automatic Numbering for Ordered Lists

- With the cursor on an ordered-list item, `⚡` appears on the left.
- Choose Auto numbering / Manual numbering.
- Double-clicking an ordered-list item in the preview also shows the ⚡ menu, and both windows share the same auto / manual state.
- Auto numbering continues sibling numbers after edits or row deletions.
- Manual numbering keeps the numbers you typed, reverts this automatic renumbering, and stops automatic renumbering for that list block.
- Only the current list block and level are affected.

![Ordered list numbering menu](assets/en_US/10-list-number.png)

### 5.7 Find and Replace

Press `Ctrl+F` (`⌘ F` on macOS) to open the floating find bar, or `Ctrl+H` (`⌘ H` on macOS) to go straight to replace:

- Matching is case-insensitive by default; tick "Aa" for case-sensitive matching.
- Ticking "Fuzzy" ignores inline markers such as `**`, `*`, `~~` and backticks when matching.
- Matches are highlighted in the preview and the match count is shown.
- "Replace" replaces the current match and "Replace All" replaces every match.
- The find bar can be dragged out of the way; press `Esc` to close it.

### 5.8 Outline and Synchronized Scrolling

- With the outline open, the current section is highlighted as you scroll.
- Clicking an outline entry jumps both the editor and the preview to that spot.
- The editor and preview scroll in sync by default, staying aligned as far as possible even when code blocks, tables and quotes have very different line heights.
- Use "View → Show TOC" or `Ctrl+B` (`⌘ B` on macOS) to toggle the outline when no text is selected; with selected text the same shortcut bolds it instead.
- The help window's outline reads headings from level 1 to level 4, with level-4 headings indented one step further.

![Outline and synchronized scrolling in Split mode](assets/en_US/06-outline-task.png)

### 5.9 Zoom

- Use `Ctrl+=` (`⌘ =` on macOS) to zoom in, `Ctrl+-` (`⌘ -`) to zoom out and `Ctrl+Shift+0` (`⌘ ⇧ 0`) to reset to 100%.
- The status bar shows the current zoom percentage; drag the slider for continuous adjustment.
- Clicking the percentage offers the preset levels 50%, 75%, 100%, 125%, 150%, 200%, 300%, 400% and 500%.
- Zoom ranges from 10% to 500% and applies to both the editor and the preview.

### 5.10 PDF Import and Export

**Importing a PDF**:

- Menu "File → Import → Import PDF".
- MarkEase extracts the text and images from the PDF and converts them to Markdown.
- Images are saved to the `assets/` folder in the PDF's directory.
- If the PDF was exported by MarkEase, the embedded original Markdown is restored first.

**Exporting a PDF**:

- Menu "File → Export → Export PDF".
- A4 paper with margins close to Word's, exported as a high-quality vector PDF.
- Long code lines wrap instead of being clipped.
- The exported file embeds the original Markdown, so importing it again restores it losslessly.
- The status bar shows progress during the export.

### 5.11 HTML Import and Export

**Exporting HTML**:

- Menu "File → Export → Export HTML".
- Images are inlined into the HTML, producing a single file that opens directly in a browser.
- Dark-mode styles are cleaned up, and the source Markdown and the outline are embedded.
- Importing that HTML again restores the document losslessly.

**Importing HTML**:

- Menu "File → Import → Import HTML".
- HTML exported by MarkEase is restored from the embedded Markdown first.
- Third-party HTML is converted to Markdown; scripts, inline events and dangerous tags are filtered out.
- Missing local images are recovered from the HTML where possible.

### 5.12 Themes and Languages

- The theme button in the toolbar or "View → Toggle Theme" switches between light and dark, and the editor and preview change together.
- The first launch follows the system theme.
- "View → Language" offers Simplified Chinese, Traditional Chinese, English, Japanese and Korean; the switch takes effect immediately, with no restart.

![Switching the interface language](assets/en_US/07-language.png)

### 5.13 System Integration

Windows:

- The first launch adds a right-click "New → Markdown file" item automatically.
- Use "Help → Settings → Set as Default Program" to make MarkEase the default program for `.md` / `.markdown`.
- Use "Help → Settings → Add to 'New' Menu" to register the right-click New item again.

macOS:

- Double-clicking a `.md` file opens it in MarkEase.
- When opening the unsigned build for the first time, right-click the app → "Open", or run `xattr -dr com.apple.quarantine /Applications/MarkEase.app`.

Linux:

- After installing the `.deb`, run `markease` directly.
- Requires GTK3 and WebKit2GTK.

Click the file path in the status bar to reveal the current document in your system file manager.

### 5.14 Logs and Updates

- "Help → Logs" opens the logs folder in your file manager, which helps with failed launches, crashes and similar problems.
- "Help → Check for Updates" queries GitHub Releases for a new version. MarkEase checks automatically every 30 days by default, and the request carries no personal information.
- The update check bypasses the system proxy so a VPN cannot cause a false result.

---

### 5.15 Collapsible Button

- **Folding**: a single selected line becomes the summary; with no selection, the fold button inserts a localized "Collapsed title / Collapsed content" template.
- Click the summary line to expand or collapse.
- The expanded state is remembered and restored the next time the same document is opened.
- Collapsible blocks suit secondary content such as appendices, long code and FAQs.

### 5.16 Recent

- File → Recent records the last 10 Markdown documents you opened.
- Each entry shows the file name on top and its folder below; long folders are shortened in the middle while keeping the beginning and end.
- Click an entry to open that document.
- When records exist, Clear Recent appears at the bottom; otherwise the menu shows (Empty).

![Recent menu](assets/en_US/12-recent-files.png)

## 6. Keyboard Shortcuts

| Action | Windows / Linux | macOS |
|---|---|---|
| New | `Ctrl+N` | `⌘ N` |
| Open | `Ctrl+O` | `⌘ O` |
| Save | `Ctrl+S` | `⌘ S` |
| Save As | `Ctrl+Shift+S` | `⌘ ⇧ S` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` | `⌘ Z` / `⌘ Y` |
| Cut / Copy / Paste | `Ctrl+X` / `Ctrl+C` / `Ctrl+V` | `⌘ X` / `⌘ C` / `⌘ V` |
| Select All | `Ctrl+A` | `⌘ A` |
| Edit / Split / Preview mode | `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` | `⌘ ⇧ 1` / `⌘ ⇧ 2` / `⌘ ⇧ 3` |
| Bold (with text selected) | `Ctrl+B` | `⌘ B` |
| Italic (with text selected) | `Ctrl+I` | `⌘ I` |
| Underline (with text selected) | `Ctrl+U` | `⌘ U` |
| Strikethrough (with text selected) | `Ctrl+Shift+X` | `⌘ ⇧ X` |
| Inline code (with text selected) | `Ctrl+E` | `⌘ E` |
| Insert link (with text selected) | `Ctrl+K` | `⌘ K` |
| Show / hide TOC (with no selection) | `Ctrl+B` | `⌘ B` |
| Heading 1–6 | `Ctrl+1` … `Ctrl+6` | `⌘ 1` … `⌘ 6` |
| Paragraph / body text | `Ctrl+0` | `⌘ 0` |
| Promote / demote heading level | `Ctrl+Shift+]` / `Ctrl+Shift+[` | `⌘ ⇧ ]` / `⌘ ⇧ [` |
| Unordered list | `Ctrl+Shift+8` | `⌘ ⇧ 8` |
| Ordered list | `Ctrl+Shift+7` | `⌘ ⇧ 7` |
| Task list | `Alt+C` | `⌥ C` |
| Zoom in / out / reset zoom | `Ctrl+=` / `Ctrl+-` / `Ctrl+Shift+0` | `⌘ =` / `⌘ -` / `⌘ ⇧ 0` |
| Insert image | `Ctrl+Shift+I` | `⌘ ⇧ I` |
| Find / replace | `Ctrl+F` / `Ctrl+H` | `⌘ F` / `⌘ H` |
| Quit | `Ctrl+Q` | `⌘ Q` |
| Open help | `F1` | `F1` |
| Jump to footnote / back to reference | Hold `Ctrl` and click `[^N]` | Hold `⌘` and click `[^N]` |

> On macOS the actual modifier keys follow what the interface shows; the app automatically replaces `Ctrl` with `⌘` in menus and the toolbar.
>
> - **Inline formats** (bold, italic, underline, strikethrough, inline code, link) only take effect when text is selected, and in preview editing they only affect the selected text. With no selection, `Ctrl/Cmd+B` still toggles the outline.
> - **Paragraph-level shortcuts** (headings, paragraph, promote / demote heading level, lists, task list) act on the paragraph or block where the cursor is, and in preview editing (double-click a block) they act on that block.
> - **Conflict resolution**: `Ctrl+1`–`Ctrl+6` and `Ctrl+0` follow the common heading / paragraph convention; view modes moved to `Ctrl+Shift+1/2/3` and zoom reset to `Ctrl+Shift+0`. Lists use the GitHub convention `Ctrl+Shift+7/8`, and strikethrough uses `Ctrl+Shift+X` (`Ctrl+Shift+S` is Save As).

---

## 7. Settings and Data Locations

MarkEase stores user settings in your home directory:

| Platform | Settings file |
|---|---|
| Windows | `%USERPROFILE%\.markease\settings.json` |
| macOS | `~/.markease/settings.json` |
| Linux | `~/.markease/settings.json` |

The logs directory is chosen in the following order and usually lives in:

- Packaged build: `logs/` next to `MarkEase.exe` (or the app / executable);
- Development: `logs/` in the project root;
- Fallback: `%LOCALAPPDATA%\MarkEase\logs` (Windows) or `~/.markease/logs`.

Logs use the JSON Lines format and are written only on errors or crashes. They are automatically redacted before being written (usernames, local paths, URLs, credentials, and similar data are removed). Normal writing produces no logs.

---

## 8. FAQ

### 8.1 Blank Window After Launch / Cannot Start

- Windows: make sure **WebView2 Runtime** is installed. Windows 10/11 usually ships with it; if it is missing, install the Microsoft Edge WebView2 Runtime.
- If SmartScreen blocks the first launch, click "More info → Run anyway".
- If the problem keeps coming back, open "Help → Logs" and use the logs in `logs/` for diagnosis.

### 8.2 After Dropping a Markdown File the Status Bar Shows Only the File Name

MarkEase gets the full path through the native drag-and-drop hook. Normally the status bar shows the document's folder after a `.md` file is dropped. If it still shows only the file name:

- Make sure you are on a recent version (v2.2.1 or later).
- Try dropping the file inside the editor or the preview rather than on the menu bar or status bar.
- If it persists, send the logs from "Help → Logs" and mention your operating system version.

### 8.3 Images Do Not Display

- Check that the image paths referenced in the Markdown are correct; relative `assets/...` paths are recommended.
- After moving a document, the `assets/` folder has to move with it.
- Network images need a connection and may be blocked by hotlink protection; use a local image instead.
- Local images inserted before the document is saved use absolute paths; after one save they migrate into `assets/`.

### 8.4 Task Checkboxes in the Preview Do Not Respond

- Make sure you are not in "edit in preview" mode; if you are, click a blank area to finish editing first.
- Make sure the Markdown uses task-list syntax, `- [ ]` / `- [x]`.

### 8.5 Closing the Window Prompts About Unsaved Content

This is the normal safeguard. "Save" saves to the current file, and "Save As" appears for a document that has never been saved. "Discard" throws the changes away and "Cancel" returns you to editing.

### 8.6 Exported PDF Margins or Page Breaks Are Not Ideal

- MarkEase uses a fixed A4 page with margins close to Word's.
- Control pagination with page breaks or by adjusting the content structure; custom margins are not available yet.
- Long code lines wrap automatically, so avoid inserting very long lines by hand.

- **PDF pagination**: long tables follow their heading and paginate at the page bottom; headers repeat across pages and a row is never split. If the next row is taller than the remaining space, it moves to the next page.

### 8.7 How to Recover Accidentally Deleted Content

- The editor supports undo with `Ctrl+Z` (`⌘ Z` on macOS).
- If the WebView2 render process fails, MarkEase tries to recover the current edit and shows "Recovered unsaved content after a UI error" in the status bar.
- Save important documents regularly, or keep them in a folder with version control.
- **Crash recovery**: unsaved edits are cached in the system temp folder; after an abnormal exit MarkEase restarts and offers the recovered content. Saving, choosing Discard, or closing normally clears the cache.


---


## 9. Privacy and License

- MarkEase runs **fully offline**: it does not collect or upload document content or usage data, and there are no accounts or telemetry.
- It accesses the network only in these cases:
  - when you insert or open a network image, it is downloaded through the built-in proxy;
  - when you use "Insert Link → Auto Fetch", the target page title is read;
  - every 30 days it checks GitHub Releases for updates, or you click "Check for Updates".
- The project is released under the **MIT License**; the PDF features use PyMuPDF (AGPL-3.0 or a commercial Artifex license). Third-party component licenses are listed in `THIRD_PARTY_NOTICES.md` in the repository.

---

## 10. Getting Help and Feedback

- Repository: <https://github.com/zbt00123/MarkEase>
- Issues: <https://github.com/zbt00123/MarkEase/issues>
- Release notes and downloads: <https://github.com/zbt00123/MarkEase/releases>

If this document does not answer your question, please open a GitHub Issue and include:

1. your operating system and MarkEase version;
2. the steps to reproduce;
3. relevant screenshots or logs (logs are redacted automatically; remove sensitive content from screenshots).

---

**Happy writing!**
