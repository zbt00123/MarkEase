# MarkEase 平台分层约定

> 目的：Windows / macOS / Linux 共用同一套业务与界面代码，但**系统层差异必须
> 收敛在 `app/platform/`**。这样为麒麟、统信等新系统做适配时，只新增一个平台
> 实现，不会影响已经稳定的平台。

## 分层结构

```
main.py                    启动流程、窗口创建、把平台能力接进来
app/api.py                 业务 API（JS 通过 pywebview 调用）
app/platform/base.py       平台接口基类（能力清单 + 默认实现）
app/platform/win.py        Windows 实现
app/platform/mac.py        macOS 实现
app/platform/linux.py      Linux 实现（GNOME / Wayland / fcitx 等差异都在这里）
web/js/*.js                前端；需要平台分支时只用 window.MKPlatform
```

`app/platform/__init__.py` 按 `sys.platform` 选择实现，**这是唯一允许出现
`sys.platform` 判断的地方**（`app/logging_setup.py` 里的日志目录判断除外）。

## 平台能力清单（`PlatformBase`）

| 能力 | 方法 | 说明 |
|---|---|---|
| 窗口后端 | `webview_gui()` | linux→gtk / mac→cocoa / win→edgechromium |
| 启动前环境 | `prepare_webview_env()` | WebView2 数据目录、WebKit 渲染开关、GTK_PATH 等 |
| 窗口前集成 | `init_app_integration()` | 文件关联、Apple Event、GTK 设置 |
| 窗口后动作 | `on_webview_started(window)` | 标题栏、菜单、输入法 |
| 页面就绪 | `start_open_file_watcher(window, api)` | 打开文件事件、原生拖放钩子 |
| 对话框 | `install_ui_thread_dialogs(window)` | Windows 需要切回 UI 线程 |
| 剪贴板 | `read_clipboard_text()` / 写入 | xclip / pbpaste / Win32 |
| 打开目录 | `open_directory(path, select_path)` | 资源管理器 / Finder / xdg-open |
| PDF | `supports_pdf_export()` / `export_pdf()` | WebView2 / WKWebView / WebKit2 |
| 文件关联 | `init_app_integration()` + 打包脚本 | 注册表 / LaunchServices / MIME |

## 前端约定

- 需要平台差异时用 `window.MKPlatform.isWindows / isMac / isLinux`；
- **不要在共用 JS 里直接判断 `navigator.platform`**（统一走 `platform.js`）；
- Linux 专有逻辑（GTK 原生拖放、fcitx 输入法、HeaderBar）必须包在
  `isLinux` 分支里，并且失败时要能回退到通用逻辑。

## 修改共用代码的规矩

1. 改 `app/api.py`、`web/js/*.js`、`main.py` 前先问一句：这属于系统差异吗？
   是 → 放平台层；不是 → 才改共用代码。
2. 合并前跑三平台冒烟（Windows 构建、macOS `--ui-test`/`--quit-test`、
   Linux 装包 + `--ui-test`），不要只测自己手边的平台。
3. CI 的 `repo-hygiene` 会扫描共用文件里的 `sys.platform` / `os.name` 分支并
   给出告警，看到告警先想清楚是否该挪到平台层。

## 新增一个发行版（例如麒麟 / 统信）

1. 优先复用 `app/platform/linux.py`——它是"Linux 通用 + GNOME/Wayland 适配"；
2. 只有确实不同的地方（例如系统 WebKit 版本、输入法模块名、文件管理器）
   再用环境变量/能力探测做分支，不要 `if distro == ...` 硬编码；
3. 打包侧新增 `packaging/<target>.spec` + `package.py` 的一个 variant，
   `.deb` 的 `Depends` 按目标系统的包名写（注意 t64 与非 t64、WebKit 4.0/4.1）；
4. 加一条 CI：在该发行版容器里装包 + 启动冒烟，失败不阻塞主线；
5. 不要为了单个发行版修改共用代码——一旦要改，说明平台接口缺能力，先补接口。
