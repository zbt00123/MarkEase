# 📝 MarkEase

> A **fully offline**, GitHub-style Markdown editor for Windows, macOS and Linux

[![Release](https://img.shields.io/github/v/release/zbt00123/MarkEase)](https://github.com/zbt00123/MarkEase/releases) [![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0078d7.svg)](https://github.com/zbt00123/MarkEase/releases)

[中文](docs/README_ZH.md) | **English** | [日本語](docs/README_JA.md) | [한국어](docs/README_KO.md)

> 📖 **Help**: [User Guide](docs/help/en_US.md) — overview, layout, Markdown syntax, shortcuts and FAQ.

> ⚠️ **Windows SmartScreen / antivirus notice**
> The release packages are **not code-signed** yet. On first launch you may see "Windows protected your PC": click "More info → Run anyway".
> MarkEase renders with WebView2, whose background networking and component updates are disabled at startup. If your antivirus flags it, add `MarkEase.exe` to your trusted list.

> ⚠️ **macOS / Linux notes**
> macOS builds ship as `.dmg` (one for Intel, one for Apple Silicon) and are **unsigned / not notarized**; on first launch right-click the app → Open, or run `xattr -dr com.apple.quarantine /Applications/MarkEase.app`.
> Linux builds ship `.deb` and `tar.gz`, and need GTK3 / WebKit2GTK; the `.deb` is recommended.
> All three platforms share one codebase; see [docs/CROSS_PLATFORM.md](docs/CROSS_PLATFORM.md) for builds.

---

## ✨ Highlights

### ⚡ Writing and Formatting

- **Three modes**: Edit / Split / Preview, switch anytime with `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3`
- **Format shortcuts**: bold `Ctrl+B`, italic `Ctrl+I`, underline `Ctrl+U`, strikethrough `Ctrl+Shift+X`, inline code `Ctrl+E`, link `Ctrl+K`, H1–H6 `Ctrl+1`–`Ctrl+6`, paragraph `Ctrl+0`, lists `Ctrl+Shift+7/8`, task list `Alt+C`
- **Familiar editing**: syntax highlighting, line numbers, undo / redo, plus batch quote, list, task or code-block prefixes for selected lines
- **A full toolbar**: headings, bold, italic, underline, strikethrough, lists, tasks, quotes, inline code, code blocks, footnotes, links, images, tables and collapsible blocks
- **Format painter / eraser**: click once to paint, double-click to keep painting; the eraser clears inline formatting in one click
- **Insert link**: fetch the page title automatically, or set your own link text and favicon
- **Insert table**: pick rows and columns from a grid in the toolbar
- **Insert image**: choose a local file, drag it in, or use a URL; images are collected into an `assets/` folder next to the document

### 🔢 Automatic Numbering for Ordered Lists

- Ordered-list numbers renumber automatically
- Switch each list between **automatic and manual** numbering freely

### 👁️ Edit Right in the Preview

- Double-click to edit directly in the preview; changes are written back to the Markdown immediately

### 📖 Footnotes

- Insert a footnote in one click; click it to jump to the notes at the end

### 📑 Outline and Synchronized Scrolling

- An outline is generated automatically from all headings
- In split mode the editor and preview scroll together

### ✅ Task Lists

- Click a checkbox in the preview to toggle it, and the source updates immediately
- Select several lines and click any checkbox to toggle them together

### 🔎 Find and Replace

- Case-insensitive by default, with an option for case-sensitive matching
- Fuzzy matching across inline formatting

### 📊 Tables

- Headers and left / center / right alignment are rendered exactly as written
- Double-click a cell in the preview to edit it
- Use the floating tools to insert rows/columns, change alignment or auto-number
- Prefixed / suffixed numbering such as `P0/P1`, `第1条` or `1号` is recognised automatically when the whole column shares the same pattern

### 🖼️ Images

- Click an image in the preview to resize it; sizes snap to the guides
- The floating toolbar edits image properties quickly

### 🌍 Languages and Themes

- Simplified Chinese / Traditional Chinese / English / Japanese / Korean
- Light / Dark / Follow system

### 🎯 Zoom

- Free zoom of the display scale

### 📄 PDF

- Import a PDF and get Markdown
- Exported PDFs embed the original Markdown, so a re-import restores the document exactly

### 🌐 HTML

- Images are inlined automatically on export
- Re-importing an export restores it losslessly
- Third-party HTML can be converted to Markdown directly

### 🖥️ System Integration

- Set MarkEase as the default program for `.md` / `.markdown`
- Right-click "New → Markdown file" (Windows only)
- Click the file path in the status bar to locate the document quickly

### 🛡️ Offline and Secure

- Runs fully offline and never collects or uploads user data
- Scripts, inline event handlers and dangerous tags are stripped when opening third-party HTML

---

## 🖼️ Screenshots

> Captured from the real MarkEase interface, using a Markdown format demo document.

| Scenario | Screenshot |
|:---:|:---:|
| Split mode | <img src="Pic/P_01_en.png" width="400"/> |
| Edit mode | <img src="Pic/P_02_en.png" width="400"/> |
| Preview mode | <img src="Pic/P_03_en.png" width="400"/> |
| Syntax highlighting | <img src="Pic/P_04_en.png" width="400"/> |
| Math formulas | <img src="Pic/P_05_en.png" width="400"/> |
| Table cell editing | <img src="Pic/P_06_en.png" width="400"/> |
| Image toolbar and resizing | <img src="Pic/P_09_en.png" width="400"/> |
| Task list + outline | <img src="Pic/P_07_en.png" width="400"/> |
| Language switching | <img src="Pic/P_08_en.png" width="400"/> |

---

## 🚀 Quick Start

### 📦 Download

1. Get the latest release from [Releases](https://github.com/zbt00123/MarkEase/releases)
2. Pick your platform:

| Platform | Architecture | Package |
|---|---|---|
| Windows | x86_64 | [`MarkEase_v2.2.1_Windows_x86_64_portable.zip`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Windows_x86_64_portable.zip) |
| macOS Intel | x86_64 | [`MarkEase_v2.2.1_macOS_x86_64.dmg`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_macOS_x86_64.dmg) |
| macOS Apple Silicon | arm64 | [`MarkEase_v2.2.1_macOS_arm64.dmg`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_macOS_arm64.dmg) |
| Linux | amd64 | [`MarkEase_v2.2.1_Linux_amd64.deb`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Linux_amd64.deb) |
| Linux | arm64 | [`MarkEase_v2.2.1_Linux_arm64.deb`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Linux_arm64.deb) |

> `x86_64` = 64-bit Intel/AMD; `arm64` = Apple Silicon / ARM64. Linux packages use the Debian name `amd64`.

3. On Windows, the first launch adds a "New → Markdown file" item to the context menu.
   To make MarkEase the default `.md` handler: **Help → Settings → Set as default program**.
4. On macOS, right-click → Open the first time (unsigned), or run `xattr -dr com.apple.quarantine /Applications/MarkEase.app`.
5. On Linux, install the `.deb` and run `markease`.

### 🧑‍💻 Run from Source

```bash
git clone https://github.com/zbt00123/MarkEase.git
cd MarkEase
pip install -r requirements.txt
python main.py
```

> Python 3.11+ is recommended; Windows needs the WebView2 runtime, which is usually included in Windows 10/11.

### 🛠️ Build from Source

```bash
pip install pyinstaller
python -m PyInstaller --clean --noconfirm MarkEase.spec
```

macOS / Linux build and packaging commands are in [docs/CROSS_PLATFORM.md](docs/CROSS_PLATFORM.md).

---

## ⌨️ Keyboard Shortcuts

| Action | Shortcut |
|---|---|
| New / Open / Save / Save As | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` |
| Edit / Split / Preview mode | `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` |
| Bold selected text / toggle TOC (no selection) | `Ctrl+B` |
| Italic / Underline (selected text) | `Ctrl+I` / `Ctrl+U` |
| Strikethrough / Inline code (selected text) | `Ctrl+Shift+X` / `Ctrl+E` |
| Insert link (selected text) | `Ctrl+K` |
| Heading 1–6 / Paragraph | `Ctrl+1` … `Ctrl+6` / `Ctrl+0` |
| Promote / demote heading level | `Ctrl+Shift+]` / `Ctrl+Shift+[` |
| Unordered / Ordered / Task list | `Ctrl+Shift+8` / `Ctrl+Shift+7` / `Alt+C` |
| Zoom in / out / reset | `Ctrl+=` / `Ctrl+-` / `Ctrl+Shift+0` |
| Insert image | `Ctrl+Shift+I` |
| Find / Replace | `Ctrl+F` / `Ctrl+H` |
| Quit | `Ctrl+Q` |
| Help | `F1` |
| Jump to footnote / back to reference | `Ctrl + click [^N]` |

> On macOS, `Ctrl` means `⌘` (Command); labels adapt to the platform.
> Inline-format shortcuts require selected text; heading / paragraph / list shortcuts act on the paragraph at the cursor (or the block being edited in the preview).

---

## 🔐 Privacy

MarkEase does not collect or upload any user data, and has no telemetry or accounts. It accesses the network only when:

- you insert or open a network image — it is downloaded through the built-in `/proxy` using that image URL;
- you use "Insert link → Fetch title" — the target page title is fetched;
- every 30 days it checks GitHub Releases for updates (one HTTPS request, no personal information),
  which you can also trigger from **Help → Check for updates**; the check bypasses the system proxy to avoid VPN interference.

---

## 📄 License

This project is released under the [MIT License](LICENSE), Copyright (c) 2026 zbt00123.

- **You may**: use, copy, modify, merge, publish, distribute, sublicense and/or sell copies of this software, including for commercial projects.
- **The only requirement**: keep the above copyright notice and this license notice in all copies or substantial portions of the software.
- **Disclaimer**: the software is provided "as is", without warranty of any kind, express or implied.

Third-party components are released under their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

> **Note**: PDF features use **PyMuPDF**, licensed under **AGPL-3.0** (or a commercial Artifex license).
> See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full component list and compliance notes.

---

## 🙏 Acknowledgements

- [pywebview](https://pywebview.flowrl.com/) — lightweight Python WebView wrapper
- [CodeMirror 6](https://codemirror.net/) — modern editor core
- [marked](https://marked.js.org/) — Markdown parser
- [KaTeX](https://katex.org/) — math rendering
- [highlight.js](https://highlightjs.org/) — code highlighting
- [PyMuPDF](https://pymupdf.readthedocs.io/) — PDF parsing and generation
