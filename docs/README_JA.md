# 📝 MarkEase

> Windows / macOS / Linux で動作する、**完全オフライン**の GitHub 風 Markdown エディター

[![Release](https://img.shields.io/github/v/release/zbt00123/MarkEase)](https://github.com/zbt00123/MarkEase/releases) [![License](https://img.shields.io/badge/license-MIT-green.svg)](../LICENSE) [![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0078d7.svg)](https://github.com/zbt00123/MarkEase/releases)

[中文](README_ZH.md) | [English](../README.md) | **日本語** | [한국어](README_KO.md)

> 📖 **使い方**：[ヘルプ](help/ja_JP.md) — 概要、画面構成、Markdown 記法、ショートカット、FAQ。

> ⚠️ **Windows SmartScreen / ウイルス対策ソフトの警告**
> 配布パッケージはまだ**コード署名されていません**。初回起動時に「Windows によって PC が保護されました」と表示された場合は、「詳細情報 → 実行」をクリックしてください。
> 本アプリは WebView2 で描画しており、起動時にバックグラウンド通信とコンポーネント更新を無効化しています。ウイルス対策ソフトが誤検知する場合は `MarkEase.exe` を信頼リストに追加してください。

> ⚠️ **macOS / Linux について**
> macOS 版は `.dmg`（Intel / Apple Silicon 各 1 つ）で、**署名・公証は未対応**です。初回起動時はアプリを右クリック →「開く」を選ぶか、`xattr -dr com.apple.quarantine /Applications/MarkEase.app` を実行してください。
> Linux 版は `.deb` と `tar.gz` を用意しており、GTK3 / WebKit2GTK が必要です。`.deb` のインストールを推奨します。
> 3 プラットフォームは同じコードベースを共有しています。ビルド方法は [docs/CROSS_PLATFORM.md](CROSS_PLATFORM.md) を参照してください。

---

## ✨ 主な機能

### ⚡ 執筆と整形

- **3 つのモード**：編集 / 分割 / プレビュー。`Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` でいつでも切り替え
- **書式ショートカット**：太字 `Ctrl+B`、斜体 `Ctrl+I`、下線 `Ctrl+U`、取り消し線 `Ctrl+Shift+X`、インラインコード `Ctrl+E`、リンク `Ctrl+K`、見出し H1–H6 `Ctrl+1`–`Ctrl+6`、本文 `Ctrl+0`、リスト `Ctrl+Shift+7/8`、タスクリスト `Alt+C`
- **見慣れた編集体験**：シンタックスハイライト、行番号、元に戻す / やり直し。複数行を選んで引用・リスト・タスク・コードブロックをまとめて付けられます
- **充実したツールバー**：見出し、太字、斜体、下線、取り消し線、リスト、タスク、引用、インラインコード、コードブロック、脚注、リンク、画像、表、折りたたみブロック
- **書式コピー / 書式クリア**：1 回クリックで 1 回適用、ダブルクリックで連続適用。書式クリアはインライン書式をまとめて解除します
- **リンク挿入**：URL を入れるとページタイトルを自動取得。リンク文字やサイトアイコンも指定できます
- **表の挿入**：ツールバーのグリッドから行と列を選んで作成
- **画像の挿入**：ローカルファイル、ドラッグ＆ドロップ、URL の 3 通り。画像は文書と同じ階層の `assets/` にまとめられます

### 🔢 番号付きリストの自動採番

- 番号付きリストの番号は自動で振り直されます
- **自動 / 手動**の切り替えは自由

### 👁️ プレビュー上で直接編集

- ダブルクリックでプレビュー上で直接編集でき、変更はすぐ Markdown に書き戻されます

### 📖 脚注

- ワンクリックで脚注を挿入。クリックすると文末の脚注へ移動します

### 📑 目次と同期スクロール

- 本文の見出しから目次を自動生成
- 分割モードでは編集側とプレビュー側が同期してスクロール

### ✅ タスクリスト

- プレビューのチェックボックスをクリックすると、ソースの `[ ]` / `[x]` がすぐ更新されます
- 複数行を選んでチェックボックスをクリックすると、まとめて切り替えられます

### 🔎 検索と置換

- 既定では大文字と小文字を区別せず、区別する設定にも切り替え可能
- インライン書式をまたぐあいまい検索に対応

### 📊 表

- ヘッダーと左 / 中央 / 右の配置を、書いたとおりに表示
- プレビュー上でセルをダブルクリックして編集
- フローティングツールで行/列の挿入、配置変更、自動採番ができます
- `P0/P1`、`第1条`、`1号` のような接頭辞 / 接尾辞付きの番号も自動認識します（列全体が同じ書き方であれば対象）

### 🖼️ 画像

- プレビューで画像をクリックするとサイズ変更でき、ガイドにスナップします
- フローティングツールバーで画像の属性をすばやく変更

### 🌍 言語とテーマ

- 簡体字中国語 / 繁体字中国語 / English / 日本語 / 한국어
- ライト / ダーク / システム連動

### 🎯 ズーム

- 表示倍率を自由にズーム

### 📄 PDF

- PDF を読み込むと Markdown に自動変換
- 書き出した PDF には元の Markdown が埋め込まれ、再読み込みで元どおりに復元できます

### 🌐 HTML

- 書き出し時に画像を自動でインライン化
- 再読み込みで無劣化に復元
- 第三者の HTML も直接 Markdown に変換できます

### 🖥️ システム連携

- `.md` / `.markdown` の既定のプログラムに設定可能
- 右クリック「新規作成 → Markdown ファイル」に対応（Windows のみ）
- ステータスバーのファイルパスをクリックすると、文書の場所をすばやく開きます

### 🛡️ オフラインと安全性

- 完全オフラインで動作し、ユーザーデータの収集や送信は行いません
- 第三者の HTML を開くときは、スクリプト、インラインイベント、危険なタグを自動的に除去します

---

## 🖼️ スクリーンショット

> 実際の MarkEase 画面から取得したものです。Markdown 書式デモ文書を使用しています。

| シーン | スクリーンショット |
|:---:|:---:|
| 分割モード | <img src="../Pic/P_01_ja.png" width="400"/> |
| 編集モード | <img src="../Pic/P_02_ja.png" width="400"/> |
| プレビューモード | <img src="../Pic/P_03_ja.png" width="400"/> |
| シンタックスハイライト | <img src="../Pic/P_04_ja.png" width="400"/> |
| 数式 | <img src="../Pic/P_05_ja.png" width="400"/> |
| 表のセル編集 | <img src="../Pic/P_06_ja.png" width="400"/> |
| 画像ツールバーとサイズ変更 | <img src="../Pic/P_09_ja.png" width="400"/> |
| タスクリスト + 目次 | <img src="../Pic/P_07_ja.png" width="400"/> |
| 言語の切り替え | <img src="../Pic/P_08_ja.png" width="400"/> |

---

## 🚀 はじめかた

### 📦 ダウンロード

1. [Releases](https://github.com/zbt00123/MarkEase/releases) から最新版を取得
2. プラットフォームに合わせて選択：

| プラットフォーム | アーキテクチャ | パッケージ |
|---|---|---|
| Windows | x86_64 | [`MarkEase_v2.2.1_Windows_x86_64_portable.zip`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Windows_x86_64_portable.zip) |
| macOS Intel | x86_64 | [`MarkEase_v2.2.1_macOS_x86_64.dmg`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_macOS_x86_64.dmg) |
| macOS Apple Silicon | arm64 | [`MarkEase_v2.2.1_macOS_arm64.dmg`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_macOS_arm64.dmg) |
| Linux | amd64 | [`MarkEase_v2.2.1_Linux_amd64.deb`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Linux_amd64.deb) |
| Linux | arm64 | [`MarkEase_v2.2.1_Linux_arm64.deb`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Linux_arm64.deb) |

> `x86_64` は 64 ビット Intel / AMD、`arm64` は Apple Silicon / ARM64 です。Linux パッケージは Debian のアーキテクチャ名 `amd64` を使用します。

3. Windows では初回起動時に、右クリック「新規作成 → Markdown ファイル」が追加されます。
   `.md` の既定のプログラムにするには：**ヘルプ → 設定 → 既定のプログラムに設定**。
4. macOS は初回のみ右クリック →「開く」（未署名）。または `xattr -dr com.apple.quarantine /Applications/MarkEase.app` を実行します。
5. Linux は `.deb` をインストールして `markease` を実行します。

### 🧑‍💻 ソースから実行

```bash
git clone https://github.com/zbt00123/MarkEase.git
cd MarkEase
pip install -r requirements.txt
python main.py
```

> Python 3.11 以上を推奨します。Windows では WebView2 ランタイムが必要です（Windows 10/11 には通常含まれています）。

### 🛠️ ソースからビルド

```bash
pip install pyinstaller
python -m PyInstaller --clean --noconfirm MarkEase.spec
```

macOS / Linux のビルドとパッケージング手順は [docs/CROSS_PLATFORM.md](CROSS_PLATFORM.md) を参照してください。

---

## ⌨️ ショートカット一覧

| 操作 | ショートカット |
|---|---|
| 新規 / 開く / 保存 / 名前を付けて保存 | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` |
| 元に戻す / やり直し | `Ctrl+Z` / `Ctrl+Y` |
| 編集 / 分割 / プレビューモード | `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` |
| 選択テキストを太字 / 目次を開閉（未選択） | `Ctrl+B` |
| 斜体 / 下線（テキスト選択時） | `Ctrl+I` / `Ctrl+U` |
| 取り消し線 / インラインコード（テキスト選択時） | `Ctrl+Shift+X` / `Ctrl+E` |
| リンクを挿入（テキスト選択時） | `Ctrl+K` |
| 見出し 1〜6 / 本文 | `Ctrl+1` … `Ctrl+6` / `Ctrl+0` |
| 見出しレベルの上げ / 下げ | `Ctrl+Shift+]` / `Ctrl+Shift+[` |
| 箇条書き / 番号付き / タスクリスト | `Ctrl+Shift+8` / `Ctrl+Shift+7` / `Alt+C` |
| 拡大 / 縮小 / ズームリセット | `Ctrl+=` / `Ctrl+-` / `Ctrl+Shift+0` |
| 画像を挿入 | `Ctrl+Shift+I` |
| 検索 / 置換 | `Ctrl+F` / `Ctrl+H` |
| 終了 | `Ctrl+Q` |
| ヘルプを開く | `F1` |
| 脚注定義へ / 引用位置へ戻る | `Ctrl + クリック [^N]` |

> macOS では `Ctrl` は `⌘`（Command）に対応します。表示はプラットフォームに合わせて自動的に切り替わります。
> インライン書式のショートカットはテキスト選択時のみ有効です。見出し / 本文 / リストのショートカットはカーソルがある段落（プレビュー編集時は編集中のブロック）に作用します。

---

## 🔐 プライバシー

MarkEase はユーザーデータを収集・送信せず、テレメトリーやアカウントもありません。ネットワークにアクセスするのは次の場合だけです：

- ネットワーク画像を挿入 / 開いたとき — その画像 URL を使って内蔵の `/proxy` からダウンロードします；
- 「リンク挿入 → タイトルを取得」を使ったとき — 対象ページのタイトルを取得します；
- 30 日ごとに GitHub Releases へ更新を確認するとき（HTTPS リクエスト 1 回のみ、個人情報は含みません）。
  **ヘルプ → 更新を確認** から手動で実行することもできます。確認時は VPN の影響を避けるためシステムプロキシを迂回します。

---

## 📄 ライセンス

本プロジェクトは [MIT License](../LICENSE) で公開されています。Copyright (c) 2026 zbt00123.

- **できること**：本ソフトウェアを使用、コピー、変更、結合、公開、配布、再許諾、販売できます。商用プロジェクトでも利用可能です。
- **唯一の条件**：ソフトウェアのすべての複製または重要な部分に、上記の著作権表示と本ライセンス表示を残してください。
- **免責**：本ソフトウェアは「現状のまま」提供され、明示・黙示を問わずいかなる保証も伴いません。

第三者コンポーネントはそれぞれのライセンスで公開されています。詳細は [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) を参照してください。

> **注意**：PDF 機能は **PyMuPDF**（**AGPL-3.0** または Artifex の商用ライセンス）を使用しています。
> コンポーネント一覧とコンプライアンスについては [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) を参照してください。

---

## 🙏 謝辞

- [pywebview](https://pywebview.flowrl.com/) — 軽量な Python WebView ラッパー
- [CodeMirror 6](https://codemirror.net/) — モダンなエディターコア
- [marked](https://marked.js.org/) — Markdown パーサー
- [KaTeX](https://katex.org/) — 数式レンダリング
- [highlight.js](https://highlightjs.org/) — コードハイライト
- [PyMuPDF](https://pymupdf.readthedocs.io/) — PDF の解析と生成
