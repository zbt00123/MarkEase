# 📝 MarkEase

> Windows / macOS / Linux에서 동작하는 **완전 오프라인** GitHub 스타일 Markdown 편집기

[![Release](https://img.shields.io/github/v/release/zbt00123/MarkEase)](https://github.com/zbt00123/MarkEase/releases) [![License](https://img.shields.io/badge/license-MIT-green.svg)](../LICENSE) [![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0078d7.svg)](https://github.com/zbt00123/MarkEase/releases)

[中文](README_ZH.md) | [English](../README.md) | [日本語](README_JA.md) | **한국어**

> 📖 **사용 안내**: [도움말](help/ko_KR.md) — 개요, 화면 구성, Markdown 문법, 단축키, FAQ.

> ⚠️ **Windows SmartScreen / 백신 경고**
> 배포 패키지는 아직 **코드 서명이 되어 있지 않습니다**. 처음 실행할 때 "Windows에서 PC를 보호했습니다"가 표시되면 "추가 정보 → 실행"을 클릭하세요.
> 이 앱은 WebView2로 렌더링하며, 시작할 때 백그라운드 네트워크와 구성 요소 업데이트를 비활성화합니다. 백신이 오탐하는 경우 `MarkEase.exe`를 신뢰 목록에 추가하세요.

> ⚠️ **macOS / Linux 안내**
> macOS 버전은 `.dmg`(Intel / Apple Silicon 각 1개)이며 **서명 및 공증이 되어 있지 않습니다**. 처음 실행할 때 앱을 마우스 오른쪽 버튼으로 클릭 → "열기"를 선택하거나 `xattr -dr com.apple.quarantine /Applications/MarkEase.app`를 실행하세요.
> Linux 버전은 `.deb`와 `tar.gz`를 제공하며 GTK3 / WebKit2GTK가 필요합니다. `.deb` 설치를 권장합니다.
> 세 플랫폼은 동일한 코드베이스를 공유합니다. 빌드 방법은 [docs/CROSS_PLATFORM.md](CROSS_PLATFORM.md)를 참고하세요.

---

## ✨ 주요 기능

### ⚡ 작성과 서식

- **세 가지 모드**: 편집 / 분할 / 미리보기, `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3`으로 언제든 전환
- **서식 단축키**: 굵게 `Ctrl+B`, 기울임 `Ctrl+I`, 밑줄 `Ctrl+U`, 취소선 `Ctrl+Shift+X`, 인라인 코드 `Ctrl+E`, 링크 `Ctrl+K`, 제목 H1–H6 `Ctrl+1`–`Ctrl+6`, 본문 `Ctrl+0`, 목록 `Ctrl+Shift+7/8`, 작업 목록 `Alt+C`
- **익숙한 편집 환경**: 구문 강조, 줄 번호, 실행 취소 / 다시 실행. 여러 줄을 선택해 인용, 목록, 할 일, 코드 블록 접두사를 한 번에 적용할 수 있습니다
- **풍부한 도구 모음**: 제목, 굵게, 기울임, 밑줄, 취소선, 목록, 할 일, 인용, 인라인 코드, 코드 블록, 각주, 링크, 이미지, 표, 접기 블록
- **서식 복사 / 서식 지우기**: 한 번 클릭하면 한 번 적용, 두 번 클릭하면 연속 적용. 서식 지우기는 인라인 서식을 한 번에 지웁니다
- **링크 삽입**: URL을 입력하면 페이지 제목을 자동으로 가져오고, 링크 텍스트와 사이트 아이콘도 지정할 수 있습니다
- **표 삽입**: 도구 모음의 그리드에서 행과 열을 선택해 생성
- **이미지 삽입**: 로컬 파일, 끌어다 놓기, URL 세 가지 방식. 이미지는 문서와 같은 위치의 `assets/` 폴더에 모입니다

### 🔢 번호 목록 자동 번호 매기기

- 번호 목록의 번호가 자동으로 이어집니다
- **자동 / 수동** 번호를 자유롭게 전환

### 👁️ 미리보기에서 바로 편집

- 두 번 클릭하면 미리보기에서 바로 편집할 수 있고 변경 내용은 즉시 Markdown에 반영됩니다

### 📖 각주

- 클릭 한 번으로 각주를 삽입하고, 클릭하면 문서 끝의 각주로 이동합니다

### 📑 목차와 동기 스크롤

- 문서의 제목을 자동으로 분석해 목차를 생성
- 분할 모드에서 편집 영역과 미리보기가 함께 스크롤

### ✅ 작업 목록

- 미리보기의 체크박스를 클릭하면 소스의 `[ ]` / `[x]`가 즉시 바뀝니다
- 여러 줄을 선택한 뒤 아무 체크박스나 클릭하면 한꺼번에 전환됩니다

### 🔎 찾기 및 바꾸기

- 기본은 대소문자 무시이며, 대소문자 구분으로 바꿀 수 있습니다
- 인라인 서식을 넘나드는 흐린 찾기를 지원합니다

### 📊 표

- 머리글과 왼쪽 / 가운데 / 오른쪽 정렬을 작성한 그대로 표시합니다
- 미리보기에서 셀을 두 번 클릭해 편집
- 플로팅 도구로 행/열 삽입, 정렬 변경, 자동 번호 매기기를 할 수 있습니다
- `P0/P1`, `第1条`, `1号`처럼 접두사/접미사가 붙은 번호도 자동 인식합니다 (열 전체가 같은 형식일 때)

### 🖼️ 이미지

- 미리보기에서 이미지를 클릭하면 크기를 조정할 수 있고, 가이드에 스냅됩니다
- 플로팅 도구 모음에서 이미지 속성을 빠르게 수정

### 🌍 언어와 테마

- 간체 중국어 / 번체 중국어 / English / 日本語 / 한국어
- 라이트 / 다크 / 시스템 연동

### 🎯 확대/축소

- 표시 비율을 자유롭게 확대/축소

### 📄 PDF

- PDF를 불러오면 Markdown으로 자동 변환
- 내보낸 PDF에는 원본 Markdown이 포함되어 다시 불러오면 원래대로 복원됩니다

### 🌐 HTML

- 내보낼 때 이미지를 자동으로 인라인 포함
- 다시 불러오면 손실 없이 복원
- 다른 도구의 HTML도 바로 Markdown으로 변환할 수 있습니다

### 🖥️ 시스템 연동

- `.md` / `.markdown`의 기본 프로그램으로 설정할 수 있습니다
- 마우스 오른쪽 버튼 "새로 만들기 → Markdown 파일" 지원 (Windows만)
- 상태 표시줄의 파일 경로를 클릭하면 문서 위치를 빠르게 엽니다

### 🛡️ 오프라인과 보안

- 완전 오프라인으로 동작하며 사용자 데이터를 수집하거나 전송하지 않습니다
- 다른 도구의 HTML을 열 때 스크립트, 인라인 이벤트, 위험한 태그를 자동으로 제거합니다

---

## 🖼️ 화면 미리보기

> 실제 MarkEase 화면에서 캡처했으며, Markdown 서식 데모 문서를 사용했습니다.

| 장면 | 스크린샷 |
|:---:|:---:|
| 분할 모드 | <img src="../Pic/P_01_ko.png" width="400"/> |
| 편집 모드 | <img src="../Pic/P_02_ko.png" width="400"/> |
| 미리보기 모드 | <img src="../Pic/P_03_ko.png" width="400"/> |
| 구문 강조 | <img src="../Pic/P_04_ko.png" width="400"/> |
| 수식 | <img src="../Pic/P_05_ko.png" width="400"/> |
| 표 셀 편집 | <img src="../Pic/P_06_ko.png" width="400"/> |
| 이미지 도구 모음과 크기 조정 | <img src="../Pic/P_09_ko.png" width="400"/> |
| 작업 목록 + 목차 | <img src="../Pic/P_07_ko.png" width="400"/> |
| 언어 전환 | <img src="../Pic/P_08_ko.png" width="400"/> |

---

## 🚀 시작하기

### 📦 다운로드

1. [Releases](https://github.com/zbt00123/MarkEase/releases)에서 최신 버전을 받습니다
2. 플랫폼에 맞게 선택합니다:

| 플랫폼 | 아키텍처 | 패키지 |
|---|---|---|
| Windows | x86_64 | [`MarkEase_v2.2.1_Windows_x86_64_portable.zip`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Windows_x86_64_portable.zip) |
| macOS Intel | x86_64 | [`MarkEase_v2.2.1_macOS_x86_64.dmg`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_macOS_x86_64.dmg) |
| macOS Apple Silicon | arm64 | [`MarkEase_v2.2.1_macOS_arm64.dmg`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_macOS_arm64.dmg) |
| Linux | amd64 | [`MarkEase_v2.2.1_Linux_amd64.deb`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Linux_amd64.deb) |
| Linux | arm64 | [`MarkEase_v2.2.1_Linux_arm64.deb`](https://github.com/zbt00123/MarkEase/releases/download/v2.2.1/MarkEase_v2.2.1_Linux_arm64.deb) |

> `x86_64`는 64비트 Intel/AMD, `arm64`는 Apple Silicon/ARM64를 의미합니다. Linux 패키지는 Debian 아키텍처 이름 `amd64`를 사용합니다.

3. Windows에서는 처음 실행할 때 마우스 오른쪽 버튼 "새로 만들기 → Markdown 파일"이 추가됩니다.
   `.md` 기본 프로그램으로 설정하려면: **도움말 → 설정 → 기본 프로그램으로 설정**.
4. macOS는 처음에 마우스 오른쪽 버튼 → "열기"(서명 없음). 또는 `xattr -dr com.apple.quarantine /Applications/MarkEase.app` 명령을 실행합니다.
5. Linux는 `.deb`를 설치한 뒤 `markease`를 실행합니다.

### 🧑‍💻 소스에서 실행

```bash
git clone https://github.com/zbt00123/MarkEase.git
cd MarkEase
pip install -r requirements.txt
python main.py
```

> Python 3.11 이상을 권장합니다. Windows에는 WebView2 런타임이 필요하며, Windows 10/11에는 보통 포함되어 있습니다.

### 🛠️ 소스에서 빌드

```bash
pip install pyinstaller
python -m PyInstaller --clean --noconfirm MarkEase.spec
```

macOS / Linux 빌드와 패키징 명령은 [docs/CROSS_PLATFORM.md](CROSS_PLATFORM.md)를 참고하세요.

---

## ⌨️ 단축키

| 동작 | 단축키 |
|---|---|
| 새로 만들기 / 열기 / 저장 / 다른 이름으로 저장 | `Ctrl+N` / `Ctrl+O` / `Ctrl+S` / `Ctrl+Shift+S` |
| 실행 취소 / 다시 실행 | `Ctrl+Z` / `Ctrl+Y` |
| 편집 / 분할 / 미리보기 모드 | `Ctrl+Shift+1` / `Ctrl+Shift+2` / `Ctrl+Shift+3` |
| 선택 텍스트 굵게 / 목차 여닫기(선택 없음) | `Ctrl+B` |
| 기울임 / 밑줄 (텍스트 선택 시) | `Ctrl+I` / `Ctrl+U` |
| 취소선 / 인라인 코드 (텍스트 선택 시) | `Ctrl+Shift+X` / `Ctrl+E` |
| 링크 삽입 (텍스트 선택 시) | `Ctrl+K` |
| 제목 1~6 / 본문 | `Ctrl+1` … `Ctrl+6` / `Ctrl+0` |
| 제목 수준 올리기 / 내리기 | `Ctrl+Shift+]` / `Ctrl+Shift+[` |
| 글머리 기호 / 번호 / 작업 목록 | `Ctrl+Shift+8` / `Ctrl+Shift+7` / `Alt+C` |
| 확대 / 축소 / 확대·축소 초기화 | `Ctrl+=` / `Ctrl+-` / `Ctrl+Shift+0` |
| 이미지 삽입 | `Ctrl+Shift+I` |
| 찾기 / 바꾸기 | `Ctrl+F` / `Ctrl+H` |
| 종료 | `Ctrl+Q` |
| 도움말 열기 | `F1` |
| 각주 정의로 / 인용 위치로 돌아가기 | `Ctrl + 클릭 [^N]` |

> macOS에서 `Ctrl`은 `⌘`(Command)에 해당하며, 표시는 플랫폼에 맞게 자동으로 바뀝니다.
> 인라인 서식 단축키는 텍스트를 선택했을 때만 동작합니다. 제목 / 본문 / 목록 단축키는 커서가 있는 문단(미리보기 편집 중에는 편집 중인 블록)에 적용됩니다.

---

## 🔐 개인정보

MarkEase는 사용자 데이터를 수집하거나 전송하지 않으며, 텔레메트리와 계정도 없습니다. 네트워크에 접속하는 경우는 다음과 같습니다:

- 네트워크 이미지를 삽입하거나 열 때 — 해당 이미지 URL로 내장 `/proxy`를 통해 내려받습니다;
- "링크 삽입 → 제목 가져오기"를 사용할 때 — 대상 페이지의 제목을 가져옵니다;
- 30일마다 GitHub Releases에서 업데이트를 확인할 때(HTTPS 요청 1회, 개인정보 없음).
  **도움말 → 업데이트 확인**에서 직접 실행할 수도 있습니다. 확인할 때는 VPN 간섭을 피하기 위해 시스템 프록시를 우회합니다.

---

## 📄 라이선스

이 프로젝트는 [MIT License](../LICENSE)로 배포되며, Copyright (c) 2026 zbt00123입니다.

- **할 수 있는 것**: 이 소프트웨어를 사용, 복사, 수정, 병합, 게시, 배포, 재라이선스 및 판매할 수 있으며 상업 프로젝트에도 사용할 수 있습니다.
- **유일한 조건**: 소프트웨어의 모든 복사본 또는 중요한 부분에 위 저작권 표시와 이 라이선스 표시를 유지해야 합니다.
- **면책**: 이 소프트웨어는 "있는 그대로" 제공되며, 명시적이든 묵시적이든 어떠한 보증도 하지 않습니다.

타사 구성 요소는 각자의 라이선스로 배포됩니다. 자세한 내용은 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)를 참고하세요.

> **참고**: PDF 기능은 **PyMuPDF**(**AGPL-3.0** 또는 Artifex 상용 라이선스)를 사용합니다.
> 전체 구성 요소 목록과 라이선스 준수 사항은 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)를 참고하세요.

---

## 🙏 감사의 글

- [pywebview](https://pywebview.flowrl.com/) — 가벼운 Python WebView 래퍼
- [CodeMirror 6](https://codemirror.net/) — 현대적인 편집기 코어
- [marked](https://marked.js.org/) — Markdown 파서
- [KaTeX](https://katex.org/) — 수식 렌더링
- [highlight.js](https://highlightjs.org/) — 코드 강조
- [PyMuPDF](https://pymupdf.readthedocs.io/) — PDF 분석 및 생성
