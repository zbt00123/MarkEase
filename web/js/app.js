// MarkEase 主逻辑（阶段 16-13 修复 2）
//   ★ v2.2.2 新增：
//     1) 格式按钮快捷键（setupFormatShortcuts）：行内格式需选中文字，
//        段落格式作用于光标所在段落；预览编辑态同样支持
//     2) 预览编辑态标题 / 正文 / 标题级别升降 / 列表：回写 Markdown 后
//        重新进入编辑（extractEditableMarkdown + previewBlockFormat）
//     3) 预览编辑态行内代码 / 插入链接（只作用于选中文字）
//     4) 视图模式改 Ctrl+Shift+1/2/3，重置缩放改 Ctrl+Shift+0，
//        把 Ctrl+1~6 / Ctrl+0 让给标题 / 正文
//   ★ v2.2.0 新增：
//     1) 有序列表 ⚡ 菜单“自动编号 / 手动编号”
//     2) 折叠按钮支持无选区插入模板
//     3) 表格列对齐 ⚡（见 table-align.js）
//     4) 用户可见文案统一走 i18n
//     5) 编辑内容写入崩溃恢复缓存；异常退出后自动重启并恢复
//   ★ v2.1.9 修复：
//     1) 任务列表项预览编辑提交时把前缀分隔空格收敛为一个，
//        修复加粗 / 取消格式后 "- [ ]  正文" 空格翻倍的问题
//   ★ v2.1.7 新增：
//     1) 有序列表自动编号（list-autonumber.js）：改号/删行自动续号
//     2) 自动编号后显示 ⚡，可保持自动或转为手动（仅当前会话）
//     3) 任务列表点击改为按“第几个任务项”定位，修复脚注导致点不动
//   ★ 本轮修改：
//     1) 新增 extractLiInlineText：li 编辑时只提取 inline 内容
//     2) applyPreviewEdit 用 extractLiInlineText 处理 li
//     3) applyPreviewEdit 加三重异常防护（跨行 / 膨胀 / 无输入）
//     4) enterEditable 增加 _editableHadInput 标记
//   ★ v2.1.2 新增：
//     5) 帮助菜单「日志」动作 onOpenLogs -> api.open_logs_dir()
//     6) 前端错误上报 setupFrontendErrorReporting()
//     7) 极早期错误队列消费 flushEarlyErrors()
//   ★ v2.1.3 新增：
//     8) 剪贴板粘贴改走后端 read_clipboard_text()（execCommand('paste') 被拒绝）
//     9) 预览编辑态自建右键菜单 + 选区保存/恢复
//    10) 预览编辑态 Ctrl+Z / Ctrl+B 交还浏览器原生编辑命令
//    11) 预览编辑态基础格式（加粗/斜体/下划线/删除线/清除格式）
//    12) 文件 / 模式操作前先提交预览编辑内容
import { EditorState, Compartment, EditorSelection, StateField, StateEffect, Transaction } from './vendor/state.mjs';
import { EditorView, keymap, lineNumbers, highlightActiveLineGutter, Decoration } from './vendor/view.mjs';
import { defaultKeymap, history, historyKeymap, undo, redo, isolateHistory } from './vendor/commands.mjs';
import { markdown } from './vendor/lang-markdown.mjs';
import {
    orderedListAutoNumber,
    listGroupAtPos,
    listGroupModeAt,
    setListGroupManual,
    restoreListAuto,
} from './list-autonumber.js';
import { tableColumnAlign } from './table-align.js';
import {
    tableAutoNumber,
    tableGroupManualAt,
    setTableGroupManual,
} from './table-autonumber.js';
import { createPreviewTableTools } from './preview-table-tools.js';
import { createPreviewListNumber } from './preview-list-number.js';
import { syntaxHighlighting, HighlightStyle, syntaxTree } from './vendor/language.mjs';
import { tags } from './vendor/lezer-highlight.mjs';

// ---------------- HighlightStyle ----------------
const lightHighlight = HighlightStyle.define([
    { tag: tags.heading1, color: '#0550ae', fontWeight: 'bold', fontSize: '1.4em' },
    { tag: tags.heading2, color: '#0550ae', fontWeight: 'bold', fontSize: '1.2em' },
    { tag: tags.heading3, color: '#0550ae', fontWeight: 'bold', fontSize: '1.1em' },
    { tag: [tags.heading4, tags.heading5, tags.heading6], color: '#0550ae', fontWeight: 'bold' },
    { tag: tags.strong, color: '#24292f', fontWeight: 'bold' },
    { tag: tags.emphasis, color: '#24292f', fontStyle: 'italic' },
    { tag: tags.strikethrough, color: '#6a737d', textDecoration: 'line-through' },
    { tag: tags.link, color: '#0969da', textDecoration: 'underline' },
    { tag: tags.url, color: '#0969da' },
    { tag: tags.monospace, color: '#cf222e' },
    { tag: tags.quote, color: '#6a737d', fontStyle: 'italic' },
    { tag: tags.meta, color: '#6a737d' },
    { tag: tags.processingInstruction, color: '#6a737d' },
    { tag: tags.contentSeparator, color: '#6a737d' },
    { tag: tags.list, color: '#e36209' },
    { tag: tags.keyword, color: '#cf222e' },
    { tag: tags.string, color: '#0a3069' },
    { tag: tags.comment, color: '#6a737d', fontStyle: 'italic' },
    { tag: tags.number, color: '#0550ae' },
    { tag: tags.operator, color: '#cf222e' },
    { tag: tags.bool, color: '#0550ae' },
    { tag: tags.null, color: '#0550ae' },
    { tag: tags.function(tags.variableName), color: '#8250df' },
    { tag: tags.className, color: '#953800' },
    { tag: tags.definition(tags.variableName), color: '#24292f' },
    { tag: tags.definition(tags.propertyName), color: '#24292f' }
]);

const darkHighlight = HighlightStyle.define([
    { tag: tags.heading1, color: '#79c0ff', fontWeight: 'bold', fontSize: '1.4em' },
    { tag: tags.heading2, color: '#79c0ff', fontWeight: 'bold', fontSize: '1.2em' },
    { tag: tags.heading3, color: '#79c0ff', fontWeight: 'bold', fontSize: '1.1em' },
    { tag: [tags.heading4, tags.heading5, tags.heading6], color: '#79c0ff', fontWeight: 'bold' },
    { tag: tags.strong, color: '#e6edf3', fontWeight: 'bold' },
    { tag: tags.emphasis, color: '#e6edf3', fontStyle: 'italic' },
    { tag: tags.strikethrough, color: '#adbac7', textDecoration: 'line-through' },
    { tag: tags.link, color: '#58a6ff', textDecoration: 'underline' },
    { tag: tags.url, color: '#58a6ff' },
    { tag: tags.monospace, color: '#ff7b72' },
    { tag: tags.quote, color: '#9ecbff', fontStyle: 'italic' },
    { tag: tags.meta, color: '#adbac7' },
    { tag: tags.processingInstruction, color: '#adbac7' },
    { tag: tags.contentSeparator, color: '#adbac7' },
    { tag: tags.list, color: '#ffa657' },
    { tag: tags.keyword, color: '#ff7b72' },
    { tag: tags.string, color: '#a5d6ff' },
    { tag: tags.comment, color: '#8b949e', fontStyle: 'italic' },
    { tag: tags.number, color: '#79c0ff' },
    { tag: tags.operator, color: '#ff7b72' },
    { tag: tags.bool, color: '#79c0ff' },
    { tag: tags.null, color: '#79c0ff' },
    { tag: tags.function(tags.variableName), color: '#d2a8ff' },
    { tag: tags.className, color: '#ffa657' },
    { tag: tags.definition(tags.variableName), color: '#e6edf3' },
    { tag: tags.definition(tags.propertyName), color: '#e6edf3' }
]);

// ---------------- 状态 ----------------
let editorView = null;
let previewTableTools = null;
let previewListNumber = null;
let isSyncing = false;
let syncingFromPreview = false;
let currentFile = '';
let currentDocDir = '';
let mode = 'split';
let zoomLevel = 100;

let isDirty = false;
let _lastSyncedDirty = null;

function setDirty(v) {
    isDirty = !!v;
    if (_lastSyncedDirty === isDirty) return;
    _lastSyncedDirty = isDirty;
    try {
        if (window.pywebview && window.pywebview.api &&
            window.pywebview.api.set_dirty) {
            window.pywebview.api.set_dirty(isDirty).catch(() => {});
        }
    } catch (e) { /* ignore */ }
}

let previewComposing = false;
let activeEditableEl = null;

// ★ 阶段 16-13：标记当前编辑元素是否真的被用户输入过
let _editableHadInput = false;

let currentLangChoice = 'system';
let lastUpdateInfo = null;

let _syncAnchors = [];
let _editorScrollRaf = null;
let _previewScrollRaf = null;
let _editorTocRaf = null;
let _scrollLock = null;
let _scrollLockTimer = null;

const SCROLL_LOCK_MS = 90;
const TOC_JUMP_LOCK_MS = 280;

let _lastPreviewUpdateTs = 0;
const MIN_PREVIEW_INTERVAL = 60;

let _tocScrolling = false;
let _lastActiveTocLine = null;

const themeCompartment = new Compartment();

const previewEl = document.getElementById('preview');
const mainEl = document.getElementById('main');
const filePathEl = document.getElementById('file-path');
const statusEl = document.getElementById('status-text');
const statsEl = document.getElementById('stats-text');
const tocEl = document.getElementById('toc');
const tocListEl = document.getElementById('toc-list');

let pendingDragConflict = null;

let _forceSaveAsNextTime = false;
let _recoveryNoticePending = false;
let _recoveryNoticeKey = 'recovered_after_crash';
let _openedOriginalContent = '';
let _openedFilePath = '';

let _footnoteRefsSnapshot = null;
let _footnoteCleanupTimer = null;

let _ctxMenuEl = null;

// ★ v2.1.3：预览编辑态保存的选区（右键菜单 / 菜单栏操作前保存，操作时恢复）
let _previewSavedRange = null;

// ★ v2.1.2：前端错误上报去重表
let _feErrorDedupe = new Map();
const FE_ERROR_DEDUPE_MS = 5000;
let _frontendErrorReportingReady = false;

// ---------------- i18n 辅助 ----------------
function T(key, fallback) {
    try {
        if (window.I18N && typeof window.I18N.t === 'function') {
            return window.I18N.t(key);
        }
    } catch (e) { /* ignore */ }
    return fallback || key;
}

function syncGlobalFileState() {
    window.__currentDocDir = currentDocDir || '';
    window.__currentFile = currentFile || '';
}

// ============================================================
//  ★ v2.1.2：前端错误上报
// ============================================================
function _feDedupeKey(rec) {
    return String(rec.kind || 'error') + '|' +
           String(rec.message || '') + '|' +
           String(rec.source || '') + '|' +
           String(rec.lineno || 0) + ':' +
           String(rec.colno || 0);
}

function _feShouldSkip(rec) {
    try {
        const key = _feDedupeKey(rec);
        const now = Date.now();
        const last = _feErrorDedupe.get(key) || 0;
        if (now - last < FE_ERROR_DEDUPE_MS) {
            return true;
        }
        _feErrorDedupe.set(key, now);
        // 清理过期项，避免内存增长
        if (_feErrorDedupe.size > 200) {
            for (const [k, t] of _feErrorDedupe) {
                if (now - t > FE_ERROR_DEDUPE_MS * 4) {
                    _feErrorDedupe.delete(k);
                }
            }
        }
        return false;
    } catch (e) {
        return false;
    }
}

function _feReport(rec) {
    try {
        if (!rec || typeof rec !== 'object') return;
        if (_feShouldSkip(rec)) return;

        const payload = {
            kind: rec.kind || 'error',
            message: String(rec.message || ''),
            source: String(rec.source || ''),
            lineno: Number(rec.lineno || 0),
            colno: Number(rec.colno || 0),
            stack: String(rec.stack || ''),
            url: String(rec.url || (typeof location !== 'undefined' ? location.href : '')),
            context: rec.context || null,
        };

        if (window.pywebview && window.pywebview.api &&
            window.pywebview.api.log_frontend_error) {
            try {
                const ret = window.pywebview.api.log_frontend_error(payload);
                if (ret && typeof ret.catch === 'function') {
                    ret.catch(() => {});
                }
            } catch (e) { /* ignore */ }
        }
    } catch (e) { /* ignore */ }
}

function _feNowIso() {
    try {
        return new Date().toISOString();
    } catch (e) {
        return String(Date.now());
    }
}

function setupFrontendErrorReporting() {
    if (_frontendErrorReportingReady) return;
    _frontendErrorReportingReady = true;

    window.addEventListener('error', function (e) {
        try {
            // 资源加载错误（<img> / <script>）
            if (e && e.target && e.target !== window) {
                _feReport({
                    kind: 'resource_error',
                    message: 'Failed to load resource',
                    source: (e.target && (e.target.src || e.target.href)) || '',
                    lineno: 0,
                    colno: 0,
                    stack: '',
                    url: location.href,
                    context: {
                        tag: e.target && e.target.tagName ? e.target.tagName : '',
                    },
                });
                return;
            }
            _feReport({
                kind: 'error',
                message: (e && e.message) || 'Unknown error',
                source: (e && e.filename) || '',
                lineno: (e && e.lineno) || 0,
                colno: (e && e.colno) || 0,
                stack: (e && e.error && e.error.stack) || '',
                url: location.href,
            });
        } catch (err) { /* ignore */ }
    }, true);

    window.addEventListener('unhandledrejection', function (e) {
        try {
            const reason = e && e.reason;
            const hasMessage = !!(reason && typeof reason === 'object' &&
                typeof reason.message === 'string');
            _feReport({
                kind: 'unhandledrejection',
                message: hasMessage ? reason.message :
                    ('Unhandled rejection (non-Error reason: ' +
                     typeof reason + ')'),
                source: '',
                lineno: 0,
                colno: 0,
                stack: hasMessage ? (reason.stack || '') : '',
                url: location.href,
            });
        } catch (err) { /* ignore */ }
    });
}

async function flushEarlyErrors() {
    try {
        const queue = window.__mkEarlyErrors;
        if (!Array.isArray(queue) || queue.length === 0) return;

        // 清空队列，防止重复上报
        const items = queue.splice(0, queue.length);

        for (const rec of items) {
            try {
                _feReport(rec);
            } catch (e) { /* ignore */ }
        }
    } catch (e) { /* ignore */ }
}

// ============================================================
//  ★ v2.1.2：帮助菜单 - 打开日志目录
// ============================================================
async function onOpenLogs() {
    if (!(window.pywebview && window.pywebview.api &&
          window.pywebview.api.open_logs_dir)) {
        setStatus(T('logs_unavailable', '日志接口未就绪'));
        return;
    }
    try {
        const r = await window.pywebview.api.open_logs_dir();
        if (r && r.ok) {
            setStatus(T('logs_opened', '已打开日志目录'));
        } else {
            const err = (r && r.error) || 'unknown';
            setStatus(T('logs_open_failed', '打开日志目录失败') + ': ' + err);
            showMessage(
                T('logs_open_failed_title', '打开日志目录失败'),
                String(err)
            );
        }
    } catch (e) {
        const err = (e && e.message) ? e.message : String(e);
        setStatus(T('logs_open_failed', '打开日志目录失败') + ': ' + err);
        showMessage(
            T('logs_open_failed_title', '打开日志目录失败'),
            err
        );
    }
}

// ---------------- 搜索高亮 ----------------
const setSearchMatches = StateEffect.define();

const searchMatchesField = StateField.define({
    create() { return Decoration.none; },
    update(deco, tr) {
        for (const e of tr.effects) {
            if (e.is(setSearchMatches)) {
                return e.value;
            }
        }
        if (tr.docChanged) {
            return deco.map(tr.changes);
        }
        return deco;
    },
    provide: f => EditorView.decorations.from(f)
});

function buildSearchDeco(matches, currentIdx) {
    if (!matches || matches.length === 0) return Decoration.none;
    const ranges = [];
    for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        const isCurrent = (i === currentIdx);
        const isFuzzy = m.kind === 'fuzzy';
        let cls;
        if (isFuzzy) {
            cls = isCurrent ? 'cm-search-fuzzy-current' : 'cm-search-fuzzy';
        } else {
            cls = isCurrent ? 'cm-search-match-current' : 'cm-search-match';
        }
        ranges.push(Decoration.mark({ class: cls }).range(m.from, m.to));
    }
    ranges.sort((a, b) => a.from - b.from);
    return Decoration.set(ranges);
}

window.SearchHighlight = {
    update(matches, currentIdx) {
        if (!editorView) return;
        try {
            const deco = buildSearchDeco(matches, currentIdx);
            editorView.dispatch({ effects: setSearchMatches.of(deco) });
        } catch (e) {
            console.warn('[search highlight]', e);
        }
    },
    clear() {
        if (!editorView) return;
        try {
            editorView.dispatch({ effects: setSearchMatches.of(Decoration.none) });
        } catch (e) { /* ignore */ }
    }
};

// ---------------- 启动 ----------------
async function startMarkEase() {
    if (window.__markEaseInitialized) {
        console.warn('[MarkEase] start skipped: already initialized');
        return;
    }
    window.__markEaseInitialized = true;
    window.__mkInitStage = 'start';

    try {
        try {
            const r = await window.pywebview.api.get_asset_base_url();
            if (r && r.ok && r.url) {
                window.__assetBaseUrl = r.url;
                console.log('[MarkEase] asset server:', r.url);
            }
        } catch (e) {
            console.warn('获取 asset server URL 失败', e);
        }
        window.__mkInitStage = 'asset';

        let settings = {};
        try {
            settings = await window.pywebview.api.get_settings() || {};
        } catch (e) {
            console.warn('加载设置失败', e);
        }
        window.__mkInitStage = 'settings';
        currentLangChoice = settings.language || 'system';
        window.__mkLangChoice = currentLangChoice;
        try {
            localStorage.setItem('markease_language', currentLangChoice);
        } catch (e) { /* ignore */ }

        if (window.I18N) {
            try {
                await window.I18N.init(currentLangChoice);
                window.I18N.onChange(() => {
                    onLanguageChanged();
                });
            } catch (e) {
                console.warn('[i18n] init failed', e);
            }
        }

        window.__mkInitStage = 'i18n';
        initEditor();
        window.__mkInitStage = 'editor';
        initMenubarByHandlers();
        // ★ 启动时按设置里的语言勾选（localStorage 在 private_mode 下可能为空）
        try {
            if (window.MenuBar && window.MenuBar.setChecked) {
                document.querySelectorAll('.menu-entry[data-action^="lang_"]')
                    .forEach(el => el.classList.remove('checked'));
                const act = (!currentLangChoice || currentLangChoice === 'system')
                    ? 'lang_system' : ('lang_' + currentLangChoice);
                window.MenuBar.setChecked(act, true);
            }
        } catch (e) { /* ignore */ }
        initToolbarByHandlers();
        window.__mkInitStage = 'toolbar';
        if (window.FindBar) window.FindBar.init(editorView);
        setupScrollSync();
        setupSyncAnchorRefresh();
        setupPreviewEditing();
        setupPreviewCopy();
        setupTaskListClick();
        setupFormatShortcuts();
        setupGlobalKeyboard();
        setupDragDrop();
        setupDragConflictModal();
        setupFilePathClick();
        setupTocResizer();
        setupUpdateModal();
        setupMessageModal();
        setupEditorCtrlClick();
        setupEditorContextMenu();
        setupPreviewContextMenu();

        // ★ v2.1.2：前端错误上报 + 早期错误队列消费
        setupFrontendErrorReporting();
        await flushEarlyErrors();

        await loadSettings(settings);
        initZoomHosts();
    initOverlayScrollbars();
    initZoomBar();

        await openStartupFileIfAny();
        await restoreRecoveryStateIfAny();

        _openedOriginalContent = getContent();
        _openedFilePath = currentFile || '';
        _forceSaveAsNextTime = false;

        setMode('split');
        updatePreview();
        updateStats();
        if (window.Toolbar) {
            window.Toolbar.refresh();
            if (window.Toolbar.refreshI18n) window.Toolbar.refreshI18n();
        }
        if (window.MenuBar && window.MenuBar.refreshI18n) {
            window.MenuBar.refreshI18n();
        }
        setStatus(T('ready', '就绪'));
        window.__mkInitStage = 'done';
        if (_recoveryNoticePending) {
            _recoveryNoticePending = false;
            setStatus(T(_recoveryNoticeKey,
                _recoveryNoticeKey === 'crash_recovered_notice'
                    ? '已从上次异常退出中恢复未保存内容，请确认后保存。'
                    : '界面异常后已恢复编辑内容'));
        }
        console.log('[MarkEase] 初始化完成');

        if (window.__markEaseSplashFallback) {
            clearTimeout(window.__markEaseSplashFallback.soft);
            clearTimeout(window.__markEaseSplashFallback.hard);
            window.__markEaseSplashFallback = null;
        }

        hideSplash();

        try {
            if (window.pywebview && window.pywebview.api &&
                window.pywebview.api.frontend_ready) {
                await window.pywebview.api.frontend_ready();
            }
        } catch (e) {
            console.warn('frontend_ready 调用失败', e);
        }

        scheduleSilentUpdateCheck();
    } catch (err) {
        console.error('[MarkEase] 初始化失败', err);
        window.__mkInitStage = 'failed';
        window.__mkInitError = {
            name: (err && err.name) || 'Error',
            message: (err && err.message) ? String(err.message) : String(err),
            stack: (err && err.stack) || ''
        };
        setStatus(T('init_failed', '初始化失败') + ': ' +
            (err && err.message ? err.message : err));

        // ★ v2.1.2：初始化失败也走一次错误上报
        try {
            _feReport({
                kind: 'init_failed',
                message: (err && err.message) ? err.message : String(err),
                source: 'app.js:pywebviewready',
                lineno: 0,
                colno: 0,
                stack: (err && err.stack) || '',
                url: location.href,
            });
        } catch (e) { /* ignore */ }

        if (window.__markEaseSplashFallback) {
            clearTimeout(window.__markEaseSplashFallback.soft);
            clearTimeout(window.__markEaseSplashFallback.hard);
            window.__markEaseSplashFallback = null;
        }
        hideSplash();
        try {
            if (window.pywebview && window.pywebview.api &&
                window.pywebview.api.frontend_ready) {
                await window.pywebview.api.frontend_ready();
            }
        } catch (e) { /* ignore */ }
    }
}

window.addEventListener('pywebviewready', startMarkEase);

// ★ macOS/WKWebView：pywebviewready 可能在 ES module 加载完成前就派发，
//   导致 app.js 的监听器永远收不到事件（界面只剩静态骨架、工具栏为空）。
//   模块加载完成后主动检查一次，并在 10 秒内轮询兜底。
(function bootstrapWhenReady() {
    function apiReady() {
        return !!(window.pywebview && window.pywebview.api);
    }
    if (window.__markEaseInitialized) return;
    if (apiReady()) {
        startMarkEase();
        return;
    }
    let tries = 0;
    const timer = setInterval(function () {
        tries += 1;
        if (window.__markEaseInitialized) {
            clearInterval(timer);
            return;
        }
        if (apiReady()) {
            clearInterval(timer);
            console.log('[MarkEase] pywebviewready missed; starting directly');
            startMarkEase();
            return;
        }
        if (tries >= 100) {
            clearInterval(timer);
            console.error('[MarkEase] pywebview API not ready after 10s');
        }
    }, 100);
})();

// ★ WebView2 进程异常、页面自动 reload 后，从后端恢复最近编辑内容
async function restoreRecoveryStateIfAny() {
    if (!(window.pywebview && window.pywebview.api &&
          window.pywebview.api.take_recovery_state)) {
        return;
    }
    try {
        // 已通过命令行/双击打开文件时，不用旧草稿覆盖它
        const allowOrphan = !currentFile;
        const r = await window.pywebview.api.take_recovery_state(allowOrphan);
        if (!r || !r.ok) return;

        const content = r.content == null ? '' : String(r.content);
        if (!content && !r.path) return;

        currentFile = r.path || '';
        currentDocDir = r.doc_dir
            ? String(r.doc_dir)
            : (currentFile ? currentFile.replace(/[\\/][^\\/]+$/, '') : '');
        syncGlobalFileState();

        setContent(content);
        setFilePathDisplay(currentFile || '');
        setDirty(!!r.dirty);
        const source = r.source || 'reload';
        _recoveryNoticePending = true;
        _recoveryNoticeKey = (source === 'crash' || source === 'orphan')
            ? 'crash_recovered_notice'
            : 'recovered_after_crash';
        setStatus(T(_recoveryNoticeKey,
            _recoveryNoticeKey === 'crash_recovered_notice'
                ? '已从上次异常退出中恢复未保存内容，请确认后保存。'
                : '界面异常后已恢复编辑内容'));
        console.log('[recovery] restored, source=' + source);
    } catch (e) {
        console.warn('[recovery] restore failed', e);
    }
}

async function openStartupFileIfAny() {
    if (!(window.pywebview && window.pywebview.api &&
          window.pywebview.api.get_startup_file)) {
        return;
    }
    try {
        const r = await window.pywebview.api.get_startup_file();
        if (!r) return;

        if (r.ok && r.content != null) {
            currentFile = r.path || '';
            currentDocDir = r.doc_dir
                ? String(r.doc_dir)
                : (r.path ? r.path.replace(/[\\/][^\\/]+$/, '') : '');
            syncGlobalFileState();

            setContent(r.content);

            if (r.path) {
                setFilePathDisplay(r.path);
            } else if (r.source_pdf) {
                setFilePathDisplay('', T('imported_from_pdf', '（来自 PDF）'));
            } else {
                setFilePathDisplay('');
            }

            if (r.imported) {
                setStatus(T('已从 PDF 导入', '已从 PDF 导入'));
            } else if (r.encoding && r.encoding !== 'utf-8') {
                setStatus(T('opened_with_encoding',
                    '已打开（编码: {encoding}）')
                    .replace('{encoding}', r.encoding));
            } else {
                setStatus(T('已打开', '已打开'));
            }

            try {
                await window.pywebview.api.set_current_file(currentFile || '');
            } catch (e) { /* ignore */ }

            console.log('[startup] opened:', r.path, 'docDir:', currentDocDir);
        } else if (!r.ok && r.path && r.error) {
            setStatus(T('打开启动文件失败: ', '打开启动文件失败: ') + r.error);
            console.warn('[startup] open failed:', r.error);
        }
    } catch (e) {
        console.warn('[startup] get_startup_file failed', e);
    }
}

// ★ 跨平台：应用运行中由系统再次要求打开文件时调用
//   （macOS open-file Apple Event → 平台层 evaluate_js）
window.MKOpenStartupFile = async function () {
    try {
        if (isDirty) {
            const ok = await showConfirm(T('open_new_file_confirm_title', '打开新文件'),
                T('open_new_file_confirm_message',
                    '当前文档有未保存的修改，仍要打开新文件吗？'),
                { okText: T('confirm_open', '打开'), cancelText: T('cancel', '取消') }
            );
            if (!ok) return;
        }
    } catch (e) { /* ignore */ }
    try { commitActivePreviewEdit(); } catch (e) { /* ignore */ }
    await openStartupFileIfAny();
};

function hideSplash() {
    const splash = document.getElementById('splash');
    if (!splash) return;
    splash.classList.add('hidden');
    setTimeout(() => {
        if (splash.parentNode) splash.parentNode.removeChild(splash);
    }, 320);
}

function initEditor() {
    if (editorView) {
        console.warn('[initEditor] skipped: already initialized');
        return;
    }

    const updateListener = EditorView.updateListener.of(update => {
        if (update.docChanged) {
            setDirty(true);
            if (!isSyncing) {
                if (!syncingFromPreview) {
                    updatePreview();
                }
                updateStats();
                if (window.pywebview && window.pywebview.api) {
                    window.pywebview.api.update_content(getContent());
                }
                if (!syncingFromPreview) {
                    scheduleFootnoteCleanup();
                }
            }
        }
        if (update.docChanged || update.selectionSet || update.focusChanged) {
            if (window.Toolbar) window.Toolbar.refresh();
        }
        // ★ 编辑文档时不自动重跑查找：否则每次输入都会把光标拽到匹配处。
        //   查找只在用户操作查找栏时触发（输入框 / 上一个 / 下一个 / 回车）。
    });

    editorView = new EditorView({
        state: EditorState.create({
            doc: '',
            extensions: [
                lineNumbers(),
                highlightActiveLineGutter(),
                history(),
                keymap.of([...defaultKeymap, ...historyKeymap]),
                markdown(),
                orderedListAutoNumber(),
                tableColumnAlign(),
                tableAutoNumber(),
                themeCompartment.of(syntaxHighlighting(lightHighlight)),
                EditorView.lineWrapping,
                EditorState.allowMultipleSelections.of(true),
                searchMatchesField,
                updateListener
            ]
        }),
        parent: document.getElementById('editor')
    });

    previewTableTools = createPreviewTableTools({
        getContent: function () { return getContent(); },
        applyContent: function (md) { applyPreviewTableContent(md); },
        exitCell: function (cell) { exitEditable(cell); },
        getPreviewEl: function () { return previewEl; },
        // ★ v2.2.2：表格序号“自动 / 手动”与编辑区共享状态
        numberMode: {
            isManual: function (from) {
                return !!(editorView &&
                    tableGroupManualAt(editorView.state, from));
            },
            setManual: function (from, to, manual) {
                if (editorView) {
                    setTableGroupManual(editorView, from, to, manual);
                }
            },
        },
    });

    previewListNumber = createPreviewListNumber({
        getActiveEl: function () { return activeEditableEl; },
        getPreviewEl: function () { return previewEl; },
        getGroupAt: function (pos) {
            return editorView
                ? listGroupAtPos(editorView.state.doc, pos) : null;
        },
        getGroupAtLine: function (lineNo) {
            if (!editorView) return null;
            const doc = editorView.state.doc;
            if (!(lineNo >= 1 && lineNo <= doc.lines)) return null;
            return listGroupAtPos(doc, doc.line(lineNo).from);
        },
        getMode: function (group) {
            return editorView
                ? listGroupModeAt(editorView.state, group) : 'auto';
        },
        setManual: function (group, manual) {
            if (editorView) {
                setListGroupManual(editorView, group.range, !!manual);
            }
        },
        restoreAuto: function (group) {
            if (editorView) restoreListAuto(editorView, group);
        },
        commitEdit: function () { commitActivePreviewEdit(); },
    });

    if (window.PreviewImageResize) {
        window.PreviewImageResize.init({
            previewEl: previewEl,
            editorView: editorView,
            getContent: function () { return getContent(); },
            applyContent: function (md) { applyPreviewTableContent(md); },
        });
    }
}

// ============================================================
//  脚注引用自动清理
// ============================================================
function scheduleFootnoteCleanup() {
    if (_footnoteCleanupTimer) clearTimeout(_footnoteCleanupTimer);
    _footnoteCleanupTimer = setTimeout(() => {
        _footnoteCleanupTimer = null;
        cleanupOrphanFootnotes();
    }, 200);
}

function cleanupOrphanFootnotes() {
    if (!editorView) return;
    if (syncingFromPreview || isSyncing) return;

    const doc = editorView.state.doc;
    const text = doc.toString();

    const refsNow = new Set();
    const refRe = /\[\^([^\]\s]+)\](?!:)/g;
    let m;
    while ((m = refRe.exec(text)) !== null) {
        refsNow.add(m[1]);
    }

    if (_footnoteRefsSnapshot === null) {
        _footnoteRefsSnapshot = refsNow;
        return;
    }

    const orphans = new Set();
    for (const key of _footnoteRefsSnapshot) {
        if (!refsNow.has(key)) orphans.add(key);
    }

    _footnoteRefsSnapshot = refsNow;

    if (orphans.size === 0) return;

    const changes = [];
    const lines = text.split('\n');
    let offset = 0;
    const defLineRe = /^[ \t]*\[\^([^\]\s]+)\]:/;
    for (const line of lines) {
        const dm = defLineRe.exec(line);
        if (dm && orphans.has(dm[1])) {
            const lineStart = offset;
            const lineEnd = offset + line.length;
            const hasNewline = lineEnd < text.length && text.charAt(lineEnd) === '\n';
            changes.push({
                from: lineStart,
                to: hasNewline ? lineEnd + 1 : lineEnd,
                insert: ''
            });
        }
        offset += line.length + 1;
    }

    if (changes.length === 0) return;

    changes.sort((a, b) => b.from - a.from);

    try {
        editorView.dispatch({
            changes,
            annotations: [isolateHistory.of('full')]
        });
    } catch (e) {
        console.warn('[footnote cleanup] dispatch failed', e);
    }
}

// ---------------- 菜单栏集成 ----------------
function initMenubarByHandlers() {
    window.MenuBar.init({
        new: onNew,
        open: onOpen,
        save: onSave,
        save_as: onSaveAs,
        insert_image: onInsertImage,
        import_pdf: onImportPdf,
        export_pdf: onExportPdf,
        import_html: onImportHtml,
        export_html: onExportHtml,
        exit: onExit,
        undo: menuUndo,
        redo: menuRedo,
        cut: menuCut,
        copy: menuCopy,
        paste: menuPaste,
        select_all: menuSelectAll,
        find: () => { if (window.FindBar) window.FindBar.open(false); },
        mode_edit:    () => setMode('edit'),
        mode_split:   () => setMode('split'),
        mode_preview: () => setMode('preview'),
        toggle_toc:   () => toggleToc(),
        zoom_in:      () => zoomIn(),
        zoom_out:     () => zoomOut(),
        zoom_reset:   () => zoomReset(),
        toggle_theme: () => toggleTheme(),

        lang_system: () => onSetLanguage('system'),
        lang_zh_CN:  () => onSetLanguage('zh_CN'),
        lang_zh_TW:  () => onSetLanguage('zh_TW'),
        lang_en_US:  () => onSetLanguage('en_US'),
        lang_ja_JP:  () => onSetLanguage('ja_JP'),
        lang_ko_KR:  () => onSetLanguage('ko_KR'),

        about: onAbout,
        help: onHelp,
        check_update: () => onCheckUpdate(false),

        // ★ v2.1.2：帮助菜单 - 日志
        logs: onOpenLogs,

        set_default_program: onSetDefaultProgram,
        register_shell_new:  onRegisterShellNew,
    });

    window.MenuBar.setChecked('toggle_toc', !tocEl.classList.contains('hidden'));

    if (window.RecentFiles) {
        window.RecentFiles.init({ openRecent: onOpenRecent });
    }
}

// ★ macOS 原生菜单 → 前端统一动作入口
//   平台层通过 window.evaluate_js("MKMenuAction('save')") 调用。
window.MKMenuAction = function (action) {
    try {
        if (window.MenuBar && typeof window.MenuBar.run === 'function') {
            return window.MenuBar.run(action);
        }
    } catch (e) {
        console.warn('[MKMenuAction] failed:', action, e);
    }
    return false;
};

// 自动化自检用：载入一段 Markdown 并立即刷新预览
window.MKTestLoad = function (md) {
    try {
        setContent(String(md == null ? '' : md));
        updatePreview();
        updateStats();
        return true;
    } catch (e) {
        console.warn('[MKTestLoad] failed:', e);
        return false;
    }
};

// 导出 PDF 前后临时把界面缩放归一到 100%，避免把当前 zoom 一起打进 PDF
window.MKSetPdfZoom = function (enable) {
    try {
        const main = document.getElementById('main');
        if (!main) return;
        if (enable) {
            window.__mkPdfSavedZoom = main.style.zoom || '';
            main.style.zoom = '1';
            const toc = document.getElementById('toc');
            if (toc) {
                window.__mkPdfSavedTocZoom = toc.style.zoom || '';
                toc.style.zoom = '1';
            }
        } else {
            main.style.zoom = window.__mkPdfSavedZoom || '';
            window.__mkPdfSavedZoom = null;
            const toc = document.getElementById('toc');
            if (toc) {
                toc.style.zoom = window.__mkPdfSavedTocZoom || '';
                window.__mkPdfSavedTocZoom = null;
            }
        }
    } catch (e) { /* ignore */ }
};

// createPDF / 原生打印导出时使用：浅色、无查找窗口/高亮/选区的打印版式
window.__mkPdfRect = function () {
    const p = document.getElementById('preview');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    const layoutW = p.offsetWidth || r.width || 1;
    const scale = layoutW ? (r.width / layoutW) : 1;
    return {
        w: r.width,
        h: (p.scrollHeight || p.offsetHeight || 0) * scale,
    };
};

window.MKSetPdfMode = function (enable) {
    try {
        let style = document.getElementById('mk-pdf-mode-style');
        if (!style) {
            style = document.createElement('style');
            style.id = 'mk-pdf-mode-style';
            style.textContent = [
                'html.mk-pdf-mode #menubar,',
                'html.mk-pdf-mode #toolbar,',
                'html.mk-pdf-mode #statusbar,',
                'html.mk-pdf-mode #toc,',
                'html.mk-pdf-mode #toc-resizer,',
                'html.mk-pdf-mode #editor-container,',
                'html.mk-pdf-mode #splash,',
                'html.mk-pdf-mode #findbar,',
                'html.mk-pdf-mode #find-toast,',
                'html.mk-pdf-mode .find-toast,',
                'html.mk-pdf-mode .modal-overlay { display: none !important; }',
                'html.mk-pdf-mode #main { display: block !important;',
                '  overflow: visible !important; zoom: 1 !important;',
                '  transform: none !important; width: auto !important;',
                '  height: auto !important; flex: initial !important; }',
                'html.mk-pdf-mode .mk-zoom-host { display: block !important;',
                '  height: auto !important; overflow: visible !important;',
                '  flex: initial !important; position: static !important; }',
                'html.mk-pdf-mode .mk-zoom-host > * { position: static !important;',
                '  width: auto !important; height: auto !important;',
                '  transform: none !important; }',
                'html.mk-pdf-mode .mk-vscroll { display: none !important; }',
                'html.mk-pdf-mode #preview-container { display: block !important;',
                '  overflow: visible !important; width: 554px !important;',
                '  height: auto !important; background: #fff !important; }',
                'html.mk-pdf-mode #preview { width: 554px !important;',
                '  max-width: 554px !important; margin: 0 !important;',
                '  padding: 0 !important; box-sizing: border-box !important;',
                '  background: #fff !important; }',
                'html.mk-pdf-mode body, html.mk-pdf-mode #app {',
                '  width: 554px !important; background: #fff !important;',
                '  color: #000 !important; overflow: visible !important;',
                '  height: auto !important; }',
                'html.mk-pdf-mode .markdown-body {',
                '  background: #fff !important; color: #000 !important; }',
                'html.mk-pdf-mode #preview table { display: table !important;',
                '  width: 100% !important; max-width: 100% !important;',
                '  table-layout: auto !important; overflow: visible !important; }',
                'html.mk-pdf-mode #preview thead { display: table-header-group !important; }',
                'html.mk-pdf-mode #preview tbody { display: table-row-group !important; }',
                'html.mk-pdf-mode #preview tr { page-break-inside: avoid !important;',
                '  break-inside: avoid !important; }',
                'html.mk-pdf-mode #preview th,',
                'html.mk-pdf-mode #preview td {',
                '  overflow-wrap: anywhere !important; word-break: break-word !important; }',
                'html.mk-pdf-mode ::selection,',
                'html.mk-pdf-mode *::selection { background: transparent !important; }',
                'html.mk-pdf-mode ::highlight(mk-find-match),',
                'html.mk-pdf-mode ::highlight(mk-find-current),',
                'html.mk-pdf-mode ::highlight(mk-find-fuzzy),',
                'html.mk-pdf-mode ::highlight(mk-find-fuzzy-current) {',
                '  background-color: transparent !important; }'
            ].join('\n');
            document.head.appendChild(style);
        }

        if (enable) {
            window.__mkPdfThemeState = {
                htmlDark: document.documentElement.classList.contains('dark'),
                bodyDark: document.body.classList.contains('dark'),
                colorScheme: document.documentElement.style.colorScheme || ''
            };
            // PDF 始终浅色：移除 dark 类，避免 body.dark 的变量/背景进入导出
            document.documentElement.classList.remove('dark');
            document.body.classList.remove('dark');
            document.documentElement.style.colorScheme = 'light';

            // 查找窗口、高亮、选区不能进入 PDF
            try {
                if (window.FindBar && window.FindBar.close) {
                    window.FindBar.close();
                }
            } catch (e) { /* ignore */ }
            try {
                const sel = window.getSelection && window.getSelection();
                if (sel) sel.removeAllRanges();
            } catch (e) { /* ignore */ }
            try {
                if (document.activeElement && document.activeElement.blur) {
                    document.activeElement.blur();
                }
            } catch (e) { /* ignore */ }

            document.documentElement.classList.add('mk-pdf-mode');
            // 强制一次布局，让 createPDF/打印拿到浅色版式
            void document.body.offsetHeight;
        } else {
            document.documentElement.classList.remove('mk-pdf-mode');
            const state = window.__mkPdfThemeState || {};
            if (state.htmlDark) document.documentElement.classList.add('dark');
            if (state.bodyDark) document.body.classList.add('dark');
            document.documentElement.style.colorScheme = state.colorScheme || '';
            window.__mkPdfThemeState = null;
        }
    } catch (e) { /* ignore */ }
};
async function onSetDefaultProgram() {
    if (!(window.pywebview && window.pywebview.api &&
          window.pywebview.api.set_as_default_program)) {
        setStatus(T('文件关联接口未就绪', '文件关联接口未就绪'));
        return;
    }
    setStatus(T('正在设置默认程序...', '正在设置默认程序...'));
    try {
        const r = await window.pywebview.api.set_as_default_program();
        setStatus(T('ready', '就绪'));
        if (r && r.ok) {
            let msg = T('set_default_program_success_msg',
                'MarkEase 已设为 .md / .markdown 文件的默认打开程序。');
            const warnings = (r.warnings || []);
            if (warnings.length > 0) {
                msg += '\n\n⚠ ' + warnings.join('\n⚠ ');
            }
            showMessage(T('set_default_program_success_title', '设置成功'), msg);
        } else {
            showMessage(
                T('set_default_program_failed_title', '设置失败'),
                T('set_default_program_failed_msg', '无法完成设置：{error}')
                    .replace('{error}', (r && r.error) ||
                        T('unknown_error', '未知错误'))
            );
        }
    } catch (e) {
        setStatus(T('ready', '就绪'));
        showMessage(
            T('set_default_program_failed_title', '设置失败'),
            T('set_default_program_failed_msg', '无法完成设置：{error}')
                .replace('{error}', (e && e.message) || String(e))
        );
    }
}

async function onRegisterShellNew() {
    if (!(window.pywebview && window.pywebview.api &&
          window.pywebview.api.register_shell_new)) {
        setStatus(T('文件关联接口未就绪', '文件关联接口未就绪'));
        return;
    }
    setStatus(T('正在注册「新建」菜单...', '正在注册「新建」菜单...'));
    try {
        const r = await window.pywebview.api.register_shell_new();
        setStatus(T('ready', '就绪'));
        if (r && r.ok) {
            const name = T('markdown_file_name',
                r.name || 'Markdown File');
            showMessage(
                T('register_shell_new_success_title', '注册成功'),
                T('register_shell_new_success_msg', '已在桌面右键 → 新建中添加「{name}」。')
                    .replace('{name}', name)
            );
        } else {
            showMessage(
                T('register_shell_new_failed_title', '注册失败'),
                T('register_shell_new_failed_msg', '无法写入注册表：{error}')
                    .replace('{error}', (r && r.error) ||
                        T('unknown_error', '未知错误'))
            );
        }
    } catch (e) {
        setStatus(T('ready', '就绪'));
        showMessage(
            T('register_shell_new_failed_title', '注册失败'),
            T('register_shell_new_failed_msg', '无法写入注册表：{error}')
                .replace('{error}', (e && e.message) || String(e))
        );
    }
}

// ---------------- 工具栏集成 ----------------
function initToolbarByHandlers() {
    window.Toolbar.init(
        editorView,
        {
            new: onNew,
            open: onOpen,
            save: onSave,
            undo: onUndo,
            redo: onRedo,
            insert_image: onInsertImage,
            setMode: (m) => setMode(m),
            toggle: (key) => {
                if (key === 'theme') toggleTheme();
                else if (key === 'toc') toggleToc();
            },
            status: (msg) => setStatus(msg),
            refreshPreview: () => {
                updatePreview();
                updateStats();
                try { editorView.requestMeasure(); } catch (e) { /* ignore */ }
            },
            download_icon: async (url) => {
                try {
                    const r = await window.pywebview.api.download_icon(url);
                    return r;
                } catch (e) {
                    return { ok: false, error: String(e) };
                }
            },
        },
        {
            EditorSelection: EditorSelection,
            isolateHistory: isolateHistory,
            syntaxTree: syntaxTree,
        }
    );
    window.Toolbar.setModeButtonState(mode);
}

function onUndo() {
    if (!editorView) return;
    const beforeDoc = editorView.state.doc.toString();
    undo({ state: editorView.state, dispatch: editorView.dispatch });
    const afterDoc = editorView.state.doc.toString();

    if (_openedFilePath && currentFile === _openedFilePath) {
        if (afterDoc !== beforeDoc) {
            _forceSaveAsNextTime = true;
        }
    }

    setTimeout(() => {
        updatePreview();
        if (window.Toolbar) window.Toolbar.refresh();
    }, 0);
    editorView.focus();
}

function onRedo() {
    if (!editorView) return;
    redo({ state: editorView.state, dispatch: editorView.dispatch });
    setTimeout(() => {
        updatePreview();
        if (window.Toolbar) window.Toolbar.refresh();
    }, 0);
    editorView.focus();
}

async function onExit() {
    // ★ v2.1.3：关闭前提交预览编辑态内容，保证脏状态检查生效
    commitActivePreviewEdit();
    if (window.pywebview && window.pywebview.api) {
        try {
            // 先等脏状态同步到后端，再请求关闭，避免竞态导致不弹保存提示
            if (window.pywebview.api.set_dirty) {
                await window.pywebview.api.set_dirty(isDirty);
            }
        } catch (e) { /* ignore */ }
        try {
            await window.pywebview.api.close_window();
        } catch (e) { /* ignore */ }
    }
}

function onAbout() {
    if (window.pywebview && window.pywebview.api && window.pywebview.api.open_about_window) {
        window.pywebview.api.open_about_window().catch(() => {});
    }
}

// 帮助菜单 → 打开软件帮助（独立窗口，左侧目录 / 右侧内容）
function onHelp() {
    if (window.pywebview && window.pywebview.api && window.pywebview.api.open_help_window) {
        window.pywebview.api.open_help_window().catch(() => {});
    }
}

// ---------------- 语言切换 ----------------
async function onSetLanguage(lang) {
    const previousLang = currentLangChoice;
    currentLangChoice = lang || 'system';
    window.__mkLangChoice = currentLangChoice;
    try {
        localStorage.setItem('markease_language', currentLangChoice);
    } catch (e) { /* ignore */ }

    if (window.I18N) {
        try {
            await window.I18N.setLanguage(currentLangChoice);
        } catch (e) {
            console.warn('[i18n] setLanguage failed', e);
        }
    }

    // 持久化到设置，否则重启后回到"跟随系统"
    try {
        if (window.pywebview && window.pywebview.api &&
            typeof window.pywebview.api.set_setting === 'function') {
            await window.pywebview.api.set_setting('language', currentLangChoice);
        }
    } catch (e) { /* ignore */ }

    if (window.MenuBar && window.MenuBar.refreshI18n) {
        window.MenuBar.refreshI18n();
    }
    // 刷新后再显式设置勾选，避免被 i18n 重绘覆盖
    if (window.MenuBar && window.MenuBar.setChecked) {
        document.querySelectorAll('.menu-entry[data-action^="lang_"]')
            .forEach(el => el.classList.remove('checked'));
        const action = currentLangChoice === 'system'
            ? 'lang_system' : ('lang_' + currentLangChoice);
        window.MenuBar.setChecked(action, true);
    }
    if (window.Toolbar && window.Toolbar.refreshI18n) {
        window.Toolbar.refreshI18n();
    }

    try {
        if (window.pywebview && window.pywebview.api &&
            window.pywebview.api.notify_about_refresh) {
            window.pywebview.api.notify_about_refresh().catch(() => {});
        }
        if (window.pywebview && window.pywebview.api &&
            window.pywebview.api.notify_help_refresh) {
            window.pywebview.api.notify_help_refresh().catch(() => {});
        }
    } catch (e) { /* ignore */ }

    // macOS 现在使用窗口内 HTML 菜单，语言切换无需重启
}

// 切换语言后重启（仅 macOS）：未保存内容先走「取消/不保存/保存」
async function maybeRestartForLanguage() {
    try {
        commitActivePreviewEdit();
    } catch (e) { /* ignore */ }

    if (isDirty) {
        let choice = 'cancel';
        try { await window.pywebview.api.flush_recovery_cache(); } catch (e) { /* ignore */ }
        try {
            choice = await showUnsavedCloseDialog();
        } catch (e) {
            choice = 'cancel';
        }
        if (choice === 'cancel') return;
        if (choice === 'discard') {
            try { await window.pywebview.api.clear_recovery_cache(); } catch (e) { /* ignore */ }
        }
        if (choice === 'save') {
            let saved = false;
            try {
                saved = await onSave();
            } catch (e) {
                setStatus(T('保存失败: ', '保存失败: ') + (e && e.message ? e.message : e));
                saved = false;
            }
            if (!saved) return;
        }
    }

    try {
        if (window.pywebview && window.pywebview.api &&
            window.pywebview.api.restart_app) {
            const r = await window.pywebview.api.restart_app();
            if (r && !r.ok) {
                setStatus(T('重启失败: ', '重启失败: ') + (r.error || ''));
            }
        }
    } catch (e) {
        setStatus(T('重启失败: ', '重启失败: ') + (e && e.message ? e.message : e));
    }
}

function onLanguageChanged() {
    if (window.MenuBar && window.MenuBar.refreshI18n) {
        window.MenuBar.refreshI18n();
    }
    if (window.Toolbar && window.Toolbar.refreshI18n) {
        window.Toolbar.refreshI18n();
    }
    setStatus(T('ready', '就绪'));
    updateStats();
    const tocTitle = document.querySelector('#toc .toc-title');
    if (tocTitle) tocTitle.textContent = T('toc_title', '目录');
    if (window.I18N && window.I18N.applyToDOM) {
        window.I18N.applyToDOM(document);
    }
    // 预览中由渲染管线生成的 ARIA / 公式错误等文字也跟随语言刷新
    try { updatePreview(); } catch (e) { /* ignore */ }
    // 未打开文件时，状态栏的“未命名”跟随语言刷新
    if (filePathEl && filePathEl.dataset.displayKind === 'untitled') {
        setFilePathDisplay('');
    }
    // 让 ⚡ 浮层按钮重新读取本地化的 title / aria-label
    try { window.dispatchEvent(new Event('resize')); } catch (e) { /* ignore */ }
    if (window.FindBar && typeof window.FindBar.isOpen === 'function' &&
        window.FindBar.isOpen() && typeof window.FindBar.refresh === 'function') {
        try { window.FindBar.refresh(); } catch (e) { /* ignore */ }
    }
    closeContextMenu();
}

// ---------------- 缩放 ----------------
function initOverlayScrollbars() {
    const pairs = [
        ['editor-container', () => {
            const pane = document.getElementById('editor-container');
            return pane ? pane.querySelector('.cm-scroller') : null;
        }],
        ['preview-container', () => document.getElementById('preview-container')],
    ];
    pairs.forEach(([id, getScroller]) => {
        const pane = document.getElementById(id);
        if (!pane) return;
        const host = pane.parentElement;
        if (!host || !host.classList.contains('mk-zoom-host')) return;
        const scroller = getScroller();
        if (!scroller) return;
        if (host.querySelector('.mk-vscroll')) return;

        const track = document.createElement('div');
        track.className = 'mk-vscroll mk-vscroll-' + id;
        const thumb = document.createElement('div');
        thumb.className = 'mk-vscroll-thumb';
        track.appendChild(thumb);
        host.appendChild(track);

        const update = () => {
            const ch = scroller.clientHeight || 1;
            const sh = scroller.scrollHeight || 1;
            const trackH = track.clientHeight || 1;
            const ratio = Math.min(1, ch / sh);
            const th = Math.max(24, Math.round(trackH * ratio));
            thumb.style.height = th + 'px';
            const max = Math.max(0, trackH - th);
            const p = sh > ch ? scroller.scrollTop / (sh - ch) : 0;
            thumb.style.transform = 'translateY(' + Math.round(max * p) + 'px)';
        };

        // 用捕获阶段监听 host 内所有滚动（CodeMirror 可能替换 scroller 节点）
        host.addEventListener('scroll', update, { capture: true, passive: true });
        scroller.addEventListener('scroll', update, { passive: true });
        if (window.ResizeObserver) {
            try {
                new ResizeObserver(update).observe(scroller);
                new ResizeObserver(update).observe(host);
            } catch (e) { /* ignore */ }
        }
        window.addEventListener('resize', update);

        // 拖动滑块
        let dragging = false;
        let startY = 0;
        let startTop = 0;
        track.addEventListener('pointerdown', (e) => {
            const rect = track.getBoundingClientRect();
            const thumbRect = thumb.getBoundingClientRect();
            if (e.target === thumb) {
                dragging = true;
                startY = e.clientY;
                startTop = scroller.scrollTop;
                track.classList.add('dragging');
                track.setPointerCapture(e.pointerId);
                e.preventDefault();
            } else {
                const p = (e.clientY - rect.top) / rect.height;
                scroller.scrollTop = p * (scroller.scrollHeight - scroller.clientHeight);
            }
        });
        track.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const ch = scroller.clientHeight || 1;
            const sh = scroller.scrollHeight || 1;
            const trackH = track.clientHeight || 1;
            const th = thumb.getBoundingClientRect().height;
            const max = Math.max(1, trackH - th);
            const dy = e.clientY - startY;
            const delta = (dy / max) * (sh - ch);
            scroller.scrollTop = startTop + delta;
        });
        const stop = () => {
            dragging = false;
            track.classList.remove('dragging');
        };
        track.addEventListener('pointerup', stop);
        track.addEventListener('pointercancel', stop);

        // 内容变化时更新（CodeMirror 会不断重排）
        if (window.MutationObserver) {
            try {
                new MutationObserver(update).observe(scroller, {
                    childList: true, subtree: true, characterData: true,
                });
            } catch (e) { /* ignore */ }
        }
        if (!window.__mkScrollbarUpdaters) window.__mkScrollbarUpdaters = [];
        window.__mkScrollbarUpdaters.push(update);
        update();
    });
}

function updateOverlayScrollbars() {
    (window.__mkScrollbarUpdaters || []).forEach((fn) => {
        try { fn(); } catch (e) { /* ignore */ }
    });
}

function initZoomHosts() {
    // 给编辑区/预览区各包一层尺寸固定的壳：
    // 缩放只作用于面板本身，壳的宽高始终跟随窗口，不影响状态栏/目录/分栏宽度。
    ['editor-container', 'preview-container'].forEach((id) => {
        const pane = document.getElementById(id);
        if (!pane) return;
        if (pane.parentElement &&
            pane.parentElement.classList.contains('mk-zoom-host')) {
            return;
        }
        const host = document.createElement('div');
        host.className = 'mk-zoom-host mk-host-' + id;
        pane.parentElement.insertBefore(host, pane);
        host.appendChild(pane);
        pane.style.position = 'absolute';
        pane.style.left = '0';
        pane.style.top = '0';
        pane.style.width = '100%';
        pane.style.height = '100%';
    });
}

function applyZoomValue(pct) {
    zoomLevel = pct;
    const scale = pct / 100;
    _invalidateSyncIndex();

    ['editor-container', 'preview-container'].forEach((id) => {
        const pane = document.getElementById(id);
        if (!pane) return;
        pane.style.zoom = '';
        pane.style.transformOrigin = 'top left';
        if (scale === 1) {
            pane.style.transform = '';
            pane.style.width = '100%';
            pane.style.height = '100%';
        } else {
            pane.style.transform = 'scale(' + scale + ')';
            pane.style.width = (100 / scale) + '%';
            pane.style.height = (100 / scale) + '%';
        }
    });

    // 目录宽度与缩放无关
    if (tocEl) {
        tocEl.style.transform = '';
        tocEl.style.zoom = '';
    }
    document.body.classList.toggle('mk-zoomed', scale !== 1);
    updateOverlayScrollbars();
    if (window.__mkSyncAnchorTimer) clearTimeout(window.__mkSyncAnchorTimer);
    // 缩放会改变两栏的布局宽度：等两帧让浏览器完成重排/重绘后再重建锚点
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            try {
                // 让预览按新宽度重新排版（含 KaTeX/图片测量）
                if (mode !== 'edit') updatePreview();
            } catch (e) { /* ignore */ }
            window.__mkSyncAnchorTimer = setTimeout(() => {
                window.__mkSyncAnchorTimer = null;
                try {
                    updateSyncAnchors();
                    _invalidateSyncIndex();
                    updateOverlayScrollbars();
                    if (mode === 'split') {
                        try { syncEditorToPreview(); } catch (e) { /* ignore */ }
                        try { updateActiveTocByScroll(); } catch (e) { /* ignore */ }
                    }
                } catch (e) { /* ignore */ }
            }, 60);
        });
    });
}

function initZoomBar() {
    if (!window.ZoomBar) return;
    window.ZoomBar.init({
        initialPct: zoomLevel,
        onChange: (pct) => {
            applyZoomValue(pct);
            setStatus(T('zoom', '缩放') + ': ' + pct + '%');
            try {
                window.pywebview.api.set_setting('zoom_percent', pct);
            } catch (e) { /* ignore */ }
        },
    });
    applyZoomValue(window.ZoomBar.getValue());
}

function zoomIn() {
    if (!window.ZoomBar) return;
    const cur = window.ZoomBar.getValue();
    window.ZoomBar.setValue(cur + 10);
}
function zoomOut() {
    if (!window.ZoomBar) return;
    const cur = window.ZoomBar.getValue();
    window.ZoomBar.setValue(cur - 10);
}
function zoomReset() {
    if (!window.ZoomBar) return;
    window.ZoomBar.setValue(100);
}

// ---------------- 模式 ----------------
function setMode(newMode) {
    // ★ v2.1.3：切换模式前先提交预览编辑态内容
    commitActivePreviewEdit();
    // 切换模式时清掉图片锚点 / 参考线 / 浮动工具栏，避免残留到编辑或分屏模式
    if (window.PreviewImageResize) window.PreviewImageResize.hide();
    mode = newMode;
    mainEl.setAttribute('data-mode', mode);
    if (window.Toolbar) {
        window.Toolbar.setModeButtonState(mode);
        if (typeof window.Toolbar.relayout === 'function') {
            window.Toolbar.relayout();
        }
    }
    if (mode === 'preview') setTimeout(() => updatePreview(), 30);
    if (mode === 'split') setTimeout(() => {
        updateSyncAnchors();
        _invalidateSyncIndex();
        try { syncEditorToPreview(); } catch (e) { /* ignore */ }
    }, 30);
    if (typeof window.__updateTocResizerPosition === 'function') {
        setTimeout(window.__updateTocResizerPosition, 60);
    }
    setTimeout(() => {
        if (mode === 'edit') updateTocByEditorScroll();
        else updateActiveTocByScroll();
    }, 80);

    // ★ v2.1.6：查找栏开着时，切模式后把当前匹配重新定位到新模式
    if (window.FindBar && typeof window.FindBar.onModeChanged === 'function') {
        setTimeout(() => {
            try { window.FindBar.onModeChanged(mode); } catch (e) { /* ignore */ }
        }, 100);
    }
}

function toggleToc() {
    tocEl.classList.toggle('hidden');
    if (!tocEl.classList.contains('hidden')) rebuildToc();
    if (window.MenuBar) {
        window.MenuBar.setChecked('toggle_toc', !tocEl.classList.contains('hidden'));
    }
    if (window.Toolbar && typeof window.Toolbar.relayout === 'function') {
        setTimeout(() => window.Toolbar.relayout(), 30);
    }
    if (typeof window.__updateTocResizerPosition === 'function') {
        window.__updateTocResizerPosition();
        setTimeout(window.__updateTocResizerPosition, 60);
    }
    if (!tocEl.classList.contains('hidden')) {
        setTimeout(() => {
            if (mode === 'edit') updateTocByEditorScroll();
            else updateActiveTocByScroll();
        }, 60);
    }
}

// ---------------- 编辑器内容 ----------------
function getContent() {
    return editorView ? editorView.state.doc.toString() : '';
}

function setContent(text) {
    if (!editorView) return;
    isSyncing = true;
    editorView.dispatch({
        changes: { from: 0, to: editorView.state.doc.length, insert: text }
    });
    isSyncing = false;
    setDirty(false);
    _footnoteRefsSnapshot = null;
    updatePreview();
    updateStats();
    if (window.Toolbar) window.Toolbar.refresh();
}

// ---------------- 预览 ----------------
function updatePreview() {
    syncGlobalFileState();

    const previewContainer = previewEl.parentElement;
    const savedScrollTop = (!_tocScrolling && previewContainer)
        ? previewContainer.scrollTop
        : null;

    activeEditableEl = null;
    _previewSavedRange = null;
    window.renderMarkdown(getContent(), {
        target: previewEl,
        docDir: currentDocDir
    });
    annotatePreviewBlocks();
    rebuildToc();
    updateSyncAnchors();
    _invalidateSyncIndex();
    // 图片/公式/字体可能在渲染后继续撑高内容，补两次
    setTimeout(() => {
        try { updateSyncAnchors(); } catch (e) { }
        _invalidateSyncIndex();
    }, 120);
    setTimeout(() => {
        try { updateSyncAnchors(); } catch (e) { }
        _invalidateSyncIndex();
    }, 400);
    updateActiveTocByScroll();

    // ★ v2.1.6：通知预览查找模块重建映射
    if (window.PreviewSearch) {
        try { window.PreviewSearch.onPreviewRendered(); }
        catch (e) { console.warn('[preview-search] render hook', e); }
    }

    if (savedScrollTop != null && previewContainer) {
        previewContainer.scrollTop = savedScrollTop;
    }

    if (previewTableTools) previewTableTools.hide();
    if (previewListNumber) previewListNumber.hide();
    if (window.PreviewImageResize) window.PreviewImageResize.hide();

    // ★ 预览重渲染后不再自动重跑查找（同样会拽光标）；高亮由用户手动刷新
}

function updateStats() {
    const text = getContent();
    statsEl.textContent = T('words', '字数') + ': ' + text.length +
                          ' | ' + T('lines', '行数') + ': ' +
                          text.split('\n').length;
}

// ---------------- 目录 ----------------
function stripMdInline(text) {
    let s = String(text == null ? '' : text);
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
    s = s.replace(/`([^`]+)`/g, '$1');
    s = s.replace(/\*\*(.+?)\*\*/g, '$1');
    s = s.replace(/__(.+?)__/g, '$1');
    s = s.replace(/~~(.+?)~~/g, '$1');
    s = s.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1$2');
    s = s.replace(/(^|[^_])_([^_\n]+?)_(?!_)/g, '$1$2');
    s = s.replace(/<[^>]+>/g, '');
    s = s.replace(/&amp;/g, '&')
         .replace(/&lt;/g, '<')
         .replace(/&gt;/g, '>')
         .replace(/&quot;/g, '"')
         .replace(/&#39;/g, "'")
         .replace(/&nbsp;/g, ' ');
    return s.trim();
}

function rebuildToc() {
    const content = getContent();
    const lines = content.split('\n');

    const headings = [];
    let fence = null;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fenceMatch = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
        if (fence) {
            if (fenceMatch && fenceMatch[1][0] === fence.char &&
                fenceMatch[1].length >= fence.len) {
                fence = null;
            }
            continue;
        }
        if (fenceMatch) {
            fence = {
                char: fenceMatch[1][0],
                len: fenceMatch[1].length,
            };
            continue;
        }
        const m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (m) {
            headings.push({
                level: m[1].length,
                text: m[2],
                line: i,
            });
        }
    }

    tocListEl.innerHTML = '';
    headings.forEach(h => {
        const el = document.createElement('div');
        el.className = 'toc-item toc-level-' + h.level;
        el.textContent = stripMdInline(h.text);
        el.dataset.line = String(h.line);
        el.addEventListener('click', () => scrollEditorToLine(h.line));
        tocListEl.appendChild(el);
    });

    _lastActiveTocLine = null;

    applyTocAnchors(headings);
}

function applyTocAnchors(headings) {
    if (!previewEl) return;

    previewEl.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(el => {
        el.removeAttribute('data-line');
    });

    if (!headings || headings.length === 0) return;

    const domHeads = Array.from(
        previewEl.querySelectorAll('h1,h2,h3,h4,h5,h6')
    );
    if (domHeads.length === 0) return;

    function norm(s) {
        return String(s || '')
            .replace(/<[^>]+>/g, '')
            .replace(/\s+/g, '')
            .toLowerCase();
    }

    let domIdx = 0;

    for (let hi = 0; hi < headings.length; hi++) {
        const h = headings[hi];
        const wantLevel = h.level;
        const wantText = norm(stripMdInline(h.text));

        for (let j = domIdx; j < domHeads.length; j++) {
            const el = domHeads[j];
            const elLevel = parseInt(el.tagName.substring(1), 10);
            if (elLevel !== wantLevel) continue;
            const elText = norm(el.textContent);
            if (elText === wantText) {
                el.setAttribute('data-line', String(h.line));
                domIdx = j + 1;
                break;
            }
        }
    }
}

function scrollEditorToLine(line) {
    if (!editorView) return;
    const doc = editorView.state.doc;
    if (line < 0 || line >= doc.lines) return;

    try { updateSyncAnchors(); } catch (e) { /* ignore */ }

    if (mode !== 'preview') {
        try {
            const lineInfo = doc.line(line + 1);
            editorView.dispatch({
                selection: { anchor: lineInfo.from }
            });

            // 交给 CodeMirror 自己滚动：它内部按当前布局/缩放计算，最可靠
            try {
                if (typeof EditorView !== 'undefined' && EditorView.scrollIntoView) {
                    editorView.dispatch({
                        effects: EditorView.scrollIntoView(lineInfo.from, {
                            y: 'center', yMargin: 0,
                        }),
                    });
                }
            } catch (e) { /* ignore */ }
        } catch (e) { /* ignore */ }
    }

    const previewContainer = previewEl.parentElement;
    if (!previewContainer) {
        if (mode !== 'preview') editorView.focus();
        return;
    }

    _acquireScrollLockLong('editor');
    _tocScrolling = true;

    const doPreviewScroll = () => {
        try {
            if (mode === 'edit') return;   // 编辑模式不驱动预览
            // 预览：直接用该行对应 DOM 元素的布局位置（offsetTop），不做任何换算
            const target = previewEl.querySelector('[data-line="' + line + '"]');
            if (!target) return;
            const top = _layoutTopInScroller(target, previewContainer);
            if (top == null) return;
            const h = previewContainer.clientHeight;
            _setScrollTop(previewContainer, Math.max(0, top - h / 3));
        } catch (e) { /* ignore */ }
    };

    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            doPreviewScroll();
            setTimeout(() => {
                _setActiveTocItem(String(line), true);
                _tocScrolling = false;
                try { updateSyncAnchors(); } catch (e) { /* ignore */ }
            }, 60);
        });
    });

    if (mode !== 'preview') {
        editorView.focus();
    }
}

function _setActiveTocItem(lineStr, forceScroll) {
    if (lineStr == null) return;
    if (lineStr === _lastActiveTocLine && !forceScroll) return;

    document.querySelectorAll('.toc-item').forEach(el => {
        el.classList.toggle('active', el.dataset.line === lineStr);
    });

    _lastActiveTocLine = lineStr;

    scrollTocToActive();
}

function scrollTocToActive() {
    if (!tocEl || !tocListEl) return;
    if (tocEl.classList.contains('hidden')) return;

    const activeEl = tocListEl.querySelector('.toc-item.active');
    if (!activeEl) return;

    const tocRect = tocEl.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();

    if (itemRect.top >= tocRect.top && itemRect.bottom <= tocRect.bottom) {
        return;
    }

    const itemTopRel = itemRect.top - tocRect.top + tocEl.scrollTop;
    const desired = itemTopRel - (tocEl.clientHeight - itemRect.height) / 2;
    const maxTop = tocEl.scrollHeight - tocEl.clientHeight;
    tocEl.scrollTop = Math.max(0, Math.min(maxTop, desired));
}

function updateActiveTocByScroll() {
    if (!previewEl || !previewEl.parentElement) return;

    const heads = previewEl.querySelectorAll('[data-line]');
    if (heads.length === 0) {
        _setActiveTocItem(null);
        return;
    }

    const containerRect = previewEl.parentElement.getBoundingClientRect();
    const pivot = containerRect.top + containerRect.height / 2;

    let activeLine = null;

    for (let i = 0; i < heads.length; i++) {
        const rect = heads[i].getBoundingClientRect();
        if (rect.top < pivot) {
            activeLine = heads[i].getAttribute('data-line');
        } else {
            break;
        }
    }

    if (activeLine == null) {
        activeLine = heads[0].getAttribute('data-line');
    }

    _setActiveTocItem(activeLine);
}

function updateTocByEditorScroll() {
    if (!editorView) return;

    const scroller = document.querySelector('#editor .cm-scroller');
    if (!scroller) return;

    let block;
    try {
        block = editorView.lineBlockAtHeight(
            scroller.scrollTop + scroller.clientHeight / 2
        );
    } catch (e) { return; }
    if (!block) return;

    const pivotPos = block.from;

    const tocItems = document.querySelectorAll('.toc-item');
    if (tocItems.length === 0) return;

    const doc = editorView.state.doc;
    let activeLine = null;

    for (let i = 0; i < tocItems.length; i++) {
        const line = parseInt(tocItems[i].dataset.line, 10);
        if (!Number.isFinite(line)) continue;
        try {
            const lineFrom = doc.line(line + 1).from;
            if (lineFrom < pivotPos) {
                activeLine = tocItems[i].dataset.line;
            } else {
                break;
            }
        } catch (e) { /* ignore */ }
    }

    if (activeLine == null && tocItems.length > 0) {
        activeLine = tocItems[0].dataset.line;
    }

    _setActiveTocItem(activeLine);
}

// ---------------- 目录宽度拖动 ----------------
function setupTocResizer() {
    const resizer = document.getElementById('toc-resizer');
    if (!resizer || !tocEl) return;

    let dragging = false;
    let startX = 0;
    let startWidth = 0;

    function updateResizerPosition() {
        if (!resizer || !tocEl || !mainEl) return;
        if (tocEl.classList.contains('hidden')) {
            resizer.style.display = 'none';
            return;
        }
        resizer.style.display = '';
        const tocRect = tocEl.getBoundingClientRect();
        const mainRect = mainEl.getBoundingClientRect();
        const leftPx = tocRect.right - mainRect.left;
        resizer.style.left = leftPx + 'px';
    }

    updateResizerPosition();

    if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => updateResizerPosition());
        ro.observe(tocEl);
    }

    window.addEventListener('resize', updateResizerPosition);

    window.__updateTocResizerPosition = updateResizerPosition;

    resizer.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        startX = e.clientX;
        startWidth = tocEl.clientWidth;
        e.preventDefault();
        e.stopPropagation();
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        resizer.classList.add('dragging');
    });

    document.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const newW = Math.max(120, Math.min(600, startWidth + dx));
        tocEl.style.width = newW + 'px';
        updateResizerPosition();
    });

    document.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        resizer.classList.remove('dragging');
        updateResizerPosition();
        if (window.Toolbar && typeof window.Toolbar.relayout === 'function') {
            window.Toolbar.relayout();
        }
        updateSyncAnchors();
    });
}

// ============================================================
//  同步滚动
// ============================================================
function _acquireScrollLock(src) {
    _scrollLock = src;
    if (_scrollLockTimer) clearTimeout(_scrollLockTimer);
    _scrollLockTimer = setTimeout(() => {
        if (_scrollLock === src) _scrollLock = null;
        _scrollLockTimer = null;
    }, SCROLL_LOCK_MS);
}

function _acquireScrollLockLong(src) {
    _scrollLock = src;
    if (_scrollLockTimer) clearTimeout(_scrollLockTimer);
    _scrollLockTimer = setTimeout(() => {
        if (_scrollLock === src) _scrollLock = null;
        _scrollLockTimer = null;
    }, TOC_JUMP_LOCK_MS);
}

function _releaseScrollLockSoon(src) {
    if (_scrollLockTimer) clearTimeout(_scrollLockTimer);
    _scrollLockTimer = setTimeout(() => {
        if (_scrollLock === src) _scrollLock = null;
        _scrollLockTimer = null;
    }, SCROLL_LOCK_MS);
}

// ★ v2.1.6：查找跳转时短暂冻结双向同步，避免程序化滚动被反向覆盖
function _lockScrollSync(src, ms) {
    _scrollLock = src;
    if (_scrollLockTimer) clearTimeout(_scrollLockTimer);
    _scrollLockTimer = setTimeout(() => {
        if (_scrollLock === src) _scrollLock = null;
        _scrollLockTimer = null;
    }, ms || 500);
}

window.MKScrollSync = {
    lock: function (src, ms) { _lockScrollSync(src, ms); },
    unlock: function () {
        if (_scrollLockTimer) clearTimeout(_scrollLockTimer);
        _scrollLockTimer = null;
        _scrollLock = null;
    }
};

function annotatePreviewBlocks() {
    if (!previewEl || !editorView) return;
    const totalLen = editorView.state.doc.length;
    const BLOCK_RE = /^(p|h[1-6]|ul|ol|pre|blockquote|table|hr|div|details)$/;

    const blocks = [];
    for (let i = 0; i < previewEl.children.length; i++) {
        const el = previewEl.children[i];
        if (el.nodeType !== 1) continue;
        if (!BLOCK_RE.test(el.tagName.toLowerCase())) continue;
        blocks.push(el);
    }

    let prevEnd = 0;
    for (let i = 0; i < blocks.length; i++) {
        const el = blocks[i];
        let synthetic = false;

        let startAttr = el.getAttribute('data-md-start');
        let startNum = startAttr != null ? parseInt(startAttr, 10) : NaN;
        if (!Number.isFinite(startNum) || startNum < 0) {
            startNum = prevEnd;
            el.setAttribute('data-md-start', String(startNum));
            synthetic = true;
        }

        let endAttr = el.getAttribute('data-md-end');
        let endNum = endAttr != null ? parseInt(endAttr, 10) : NaN;
        if (!Number.isFinite(endNum) || endNum < startNum) {
            let nextStart = totalLen;
            for (let j = i + 1; j < blocks.length; j++) {
                const ns = blocks[j].getAttribute('data-md-start');
                if (ns != null) {
                    const n = parseInt(ns, 10);
                    if (Number.isFinite(n) && n > startNum) { nextStart = n; break; }
                }
            }
            endNum = Math.max(startNum, nextStart);
            el.setAttribute('data-md-end', String(endNum));
            synthetic = true;
        }

        // 标记“占位区间”：这是按前后块推算出来的，不是真实源码位置，
        // 只能用于可编辑区块兜底，不能用于同步滚动锚点（会让映射整体偏移）。
        if (synthetic) el.setAttribute('data-md-synthetic', '1');
        else el.removeAttribute('data-md-synthetic');

        prevEnd = endNum;
    }
}

// 元素在滚动容器内容坐标系中的纵向位移。
// 用 offsetTop 链（布局坐标），不受面板 transform 缩放影响，
// 可以直接和 scrollTop 比较。
function _layoutTopInScroller(el, scroller) {
    if (!el || !scroller) return null;
    try {
        if (getComputedStyle(scroller).position === 'static') {
            scroller.style.position = 'relative';
        }
    } catch (e) { /* ignore */ }
    let y = 0;
    let n = el;
    let guard = 0;
    while (n && n !== scroller && guard < 300) {
        y += n.offsetTop || 0;
        n = n.offsetParent;
        guard += 1;
    }
    return n === scroller ? y : null;
}
window.__mkLayoutTopInScroller = _layoutTopInScroller;

function buildPreviewAnchors() {
    if (!editorView || !previewEl) return [];
    const scroller = previewEl.parentElement;
    if (!scroller) return [];
    const doc = editorView.state.doc;

    const raw = [];
    const els = previewEl.querySelectorAll('[data-md-start], [data-line]');
    for (let i = 0; i < els.length; i++) {
        const el = els[i];
        let pos = -1;

        const s = el.getAttribute('data-md-start');
        if (s != null) {
            const n = parseInt(s, 10);
            if (Number.isFinite(n) && n >= 0) pos = n;
        }
        if (pos < 0) {
            const l = el.getAttribute('data-line');
            if (l != null) {
                const lineNum = parseInt(l, 10);
                if (Number.isFinite(lineNum) && lineNum >= 0 &&
                    lineNum < doc.lines) {
                    pos = doc.line(lineNum + 1).from;
                }
            }
        }
        if (pos < 0) continue;

        const top = _layoutTopInScroller(el, scroller);
        if (top == null) continue;
        const lineNo = doc.lineAt(Math.min(pos, doc.length)).number;
        raw.push({ pos, top, el, line: lineNo });
    }

    raw.sort((a, b) => a.pos - b.pos);
    const out = [];
    if (raw.length > 0 && raw[0].line > 1) {
        out.push({ line: 1, pos: 0, top: 0, el: null });
    }
    for (let i = 0; i < raw.length; i++) {
        if (i > 0) {
            const prev = out[out.length - 1];
            if (raw[i].pos === prev.pos && raw[i].top <= prev.top) continue;
        }
        out.push(raw[i]);
    }
    return out;
}

// ============ 行阶梯：line <-> 布局 top ============
// 编辑区：按行采样 CodeMirror 的 layout top；预览区：取各块 data-md-start 的 offsetTop。
// 两侧都是“绝对行号 -> 布局坐标”，与缩放/窗口大小无关。
let _editorLadder = [];
let _syncAnchorsAt = 0;

function buildEditorLadder() {
    if (!editorView || !editorView.state) return [];
    const doc = editorView.state.doc;
    const step = Math.max(1, Math.ceil(doc.lines / 600));
    // CodeMirror 在 CSS transform 下用 getBoundingClientRect 测量，
    // block.top 是“视觉坐标”（= 布局坐标 * scale），而 scrollTop 是布局坐标，
    // 必须除以 scale 换算回布局坐标，否则缩放后行号会整体偏移。
    const scale = zoomLevel / 100 || 1;
    const out = [];
    for (let ln = 1; ln <= doc.lines; ln += step) {
        try {
            const block = editorView.lineBlockAt(doc.line(ln).from);
            if (block) out.push({ line: ln, top: block.top });
        } catch (e) { /* ignore */ }
    }
    if (out.length === 0 || out[out.length - 1].line !== doc.lines) {
        try {
            const block = editorView.lineBlockAt(doc.line(doc.lines).from);
            if (block) out.push({ line: doc.lines, top: block.top });
        } catch (e) { /* ignore */ }
    }
    return out;
}

function _ladderTopForLine(ladder, line) {
    if (!ladder || ladder.length === 0) return null;
    if (line <= ladder[0].line) return ladder[0].top;
    const last = ladder[ladder.length - 1];
    if (line >= last.line) return last.top;
    let lo = 0, hi = ladder.length - 1;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (ladder[mid].line <= line) lo = mid;
        else hi = mid;
    }
    const a = ladder[lo], b = ladder[hi];
    if (a.line === b.line) return a.top;
    const t = (line - a.line) / (b.line - a.line);
    return a.top + (b.top - a.top) * t;
}

function _ladderLineForTop(ladder, top) {
    if (!ladder || ladder.length === 0) return null;
    if (top <= ladder[0].top) return ladder[0].line;
    const last = ladder[ladder.length - 1];
    if (top >= last.top) return last.line;
    let lo = 0, hi = ladder.length - 1;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (ladder[mid].top <= top) lo = mid;
        else hi = mid;
    }
    const a = ladder[lo], b = ladder[hi];
    if (a.top === b.top) return a.line;
    const t = (top - a.top) / (b.top - a.top);
    return a.line + (b.line - a.line) * t;
}

function updateSyncAnchors() {
    _syncAnchorsAt = Date.now();
    try {
        _syncAnchors = buildPreviewAnchors();
    } catch (e) {
        console.warn('[sync] build anchors failed', e);
        _syncAnchors = [];
    }
    try {
        _editorLadder = buildEditorLadder();
    } catch (e) {
        _editorLadder = [];
    }
}

function _editorPosToPreviewTop(pos, anchors) {
    if (!anchors || anchors.length === 0) return null;
    const doc = editorView && editorView.state ? editorView.state.doc : null;
    const line = doc ? doc.lineAt(Math.max(0, Math.min(doc.length, pos))).number : 0;
    if (line <= anchors[0].line) return anchors[0].top;
    const last = anchors[anchors.length - 1];
    if (line >= last.line) return last.top;

    let lo = 0, hi = anchors.length - 1;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (anchors[mid].line <= line) lo = mid;
        else hi = mid;
    }
    const a = anchors[lo], b = anchors[hi];
    if (a.line === b.line) return a.top;
    // 按“行号”插值：行高比字符偏移更接近实际排版高度
    const t = (line - a.line) / (b.line - a.line);
    return a.top + (b.top - a.top) * t;
}

function _previewTopToEditorPos(top, anchors) {
    if (!anchors || anchors.length === 0) return null;
    if (top <= anchors[0].top) return anchors[0].pos;
    const last = anchors[anchors.length - 1];
    if (top >= last.top) return last.pos;

    let lo = 0, hi = anchors.length - 1;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (anchors[mid].top <= top) lo = mid;
        else hi = mid;
    }
    const a = anchors[lo], b = anchors[hi];
    if (a.top === b.top) return a.pos;
    const t = (top - a.top) / (b.top - a.top);
    const doc = editorView && editorView.state ? editorView.state.doc : null;
    if (!doc) return a.pos;
    const line = Math.round(a.line + (b.line - a.line) * t);
    return doc.line(Math.max(1, Math.min(doc.lines, line))).from;
}

// ★ v2.1.6：供预览查找把视口位置换算成源码位置
window.MKPreviewPos = {
    topToSourcePos: function (top) {
        try {
            return _previewTopToEditorPos(top, _syncAnchors);
        } catch (e) {
            return null;
        }
    }
};

// 标记“程序设置的滚动”，避免同步时自己触发自己形成回环/漂移
let _progScroll = null;
function _setScrollTop(el, top) {
    if (!el) return;
    _progScroll = el;
    el.scrollTop = top;
    requestAnimationFrame(() => {
        if (_progScroll === el) _progScroll = null;
    });
}

function _maybeRefreshAnchors() {
    if (Date.now() - _syncAnchorsAt > 500) {
        try { updateSyncAnchors(); } catch (e) { /* ignore */ }
    }
}

let _freshAt = 0;

// 取当前这一刻的布局锚点：不用缓存，避免缩放/换行/图片撑高后失效
// 以“标题行号”为锚点：标题的 data-line 由目录解析 Markdown 得到，
// 与编辑器文档行号严格一致（正文块的 data-md-start 依赖文本匹配，可能漂移）。
// 目录B：同步滚动专用的“块级索引”。
// 每个可编辑块都有 data-md-start/end（源码字符区间）与真实高度，
// 把它同时映射到“行号”和“布局像素”，分屏同步时按块内的行比例对齐，
// 图片/表格/代码块/公式造成的局部高度差异不会再累积成全局漂移。
function _buildSyncIndex() {
    if (!editorView || !editorView.state || !previewEl) return [];
    const scroller = previewEl.parentElement;
    if (!scroller) return [];
    const doc = editorView.state.doc;
    const items = [];
    const els = previewEl.querySelectorAll('[data-md-start]');
    for (let i = 0; i < els.length; i++) {
        const el = els[i];
        const s = parseInt(el.getAttribute('data-md-start'), 10);
        if (!Number.isFinite(s) || s < 0 || s > doc.length) continue;
        let e = parseInt(el.getAttribute('data-md-end'), 10);
        if (!Number.isFinite(e) || e <= s) {
            e = Math.min(doc.length, s + (el.textContent || '').length);
        }
        const top = _layoutTopInScroller(el, scroller);
        if (top == null) continue;
        const h = el.offsetHeight || 0;
        if (h <= 0) continue;
        const l1 = doc.lineAt(Math.min(s, doc.length)).number;
        const l2 = doc.lineAt(Math.min(Math.max(e - 1, s), doc.length)).number;
        items.push({ l1: l1, l2: Math.max(l1, l2), top: top, h: h });
    }
    items.sort((a, b) => (a.l1 - b.l1) || (a.top - b.top));

    // 转成“line -> top”的锚点序列：块首行 -> 块顶，块末行+1 -> 块底
    const anchors = [];
    const push = (line, top) => {
        const prev = anchors[anchors.length - 1];
        if (prev && prev.line === line) {
            if (top > prev.top) prev.top = top;
            return;
        }
        anchors.push({ line: line, top: top });
    };
    push(1, 0);
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        push(it.l1, it.top);
        push(it.l2 + 1, it.top + it.h);
    }
    const lastTop = scroller.scrollHeight || 0;
    push(doc.lines, lastTop);
    anchors.sort((a, b) => a.line - b.line);
    return anchors;
}

function _buildHeadingAnchors() {
    if (!editorView || !editorView.state || !previewEl) return [];
    const scroller = previewEl.parentElement;
    if (!scroller) return [];
    const doc = editorView.state.doc;
    const raw = [];
    const els = previewEl.querySelectorAll('[data-line]');
    for (let i = 0; i < els.length; i++) {
        const ln = parseInt(els[i].getAttribute('data-line'), 10);
        if (!Number.isFinite(ln) || ln < 0) continue;
        const top = _layoutTopInScroller(els[i], scroller);
        if (top == null) continue;
        raw.push({ line: ln + 1, top, el: els[i] });
    }
    raw.sort((a, b) => a.line - b.line);
    const out = [];
    for (let i = 0; i < raw.length; i++) {
        const prev = out[out.length - 1];
        if (prev && prev.line === raw[i].line) continue;
        out.push(raw[i]);
    }
    if (out.length === 0 || out[0].line > 1) {
        out.unshift({ line: 1, top: 0, el: null });
    }
    const lastLine = doc.lines;
    if (out[out.length - 1].line < lastLine) {
        out.push({ line: lastLine, top: scroller.scrollHeight || 0, el: null });
    }
    return out;
}

function _freshLadders() {
    const now = Date.now();
    if (now - _freshAt < 80) {
        return { anchors: _syncAnchors, editor: _editorLadder };
    }
    _freshAt = now;
    try { _syncAnchors = _buildSyncIndex(); } catch (e) { /* ignore */ }
    try { _editorLadder = buildEditorLadder(); } catch (e) { /* ignore */ }
    return { anchors: _syncAnchors, editor: _editorLadder };
}

// ============================================================
//  分屏同步滚动（按源码行锚点重写）
//
//  坐标系（历史偏移的根因，务必按此换算）：
//   - #editor-container / #preview-container 使用 CSS transform: scale() 缩放。
//     面板内的 scrollTop / offsetHeight 是“布局坐标”；
//     getBoundingClientRect() 是“视觉坐标”（= 布局坐标 × scale）。
//   - CodeMirror 的 lineBlock.top 来自 heightMap，是“视觉坐标”，
//     所以与 scrollTop 换算时必须除以 scale。
//   - 预览侧不再按整篇高度比例，而是用每个真实块的源码“行区间”
//     + 实际布局位置建立锚点。行号来自 data-md-start/end（字符偏移），
//     图片、表格、代码块、标题的行距差异不会再累积成整体漂移。
//   - annotatePreviewBlocks 为引用、分割线等补的“占位区间”
//     （data-md-synthetic=1）偏移是推算的，必须排除，否则会污染锚点。
// ============================================================
let _syncIndex = [];
let _syncIndexAt = 0;
let _syncIndexDirty = true;

function _panelScale() {
    try {
        const el = document.getElementById('preview-container') ||
            document.getElementById('editor-container');
        if (!el) return zoomLevel / 100 || 1;
        const tr = getComputedStyle(el).transform;
        if (!tr || tr === 'none') return 1;
        const m = tr.match(/^matrix\(([^)]+)\)$/);
        if (m) {
            const n = parseFloat(m[1].split(',')[0]);
            if (Number.isFinite(n) && n > 0) return n;
        }
    } catch (e) { /* ignore */ }
    return zoomLevel / 100 || 1;
}

function _invalidateSyncIndex() {
    _syncIndexDirty = true;
}

function _previewLayoutTop(el, scroller, scale) {
    const scRect = scroller.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return scroller.scrollTop + (r.top - scRect.top) / scale;
}

function _buildLineSyncIndex() {
    if (!editorView || !editorView.state || !previewEl) return [];
    const scroller = previewEl.parentElement;
    if (!scroller) return [];
    const doc = editorView.state.doc;
    const scale = _panelScale();
    const items = [];
    // 普通可编辑块用 data-md-start/end（字符区间）；
    // 表格行用 render.js 标注的 data-md-row-line（0-based 行号）做逐行锚点。
    const els = previewEl.querySelectorAll('[data-md-start], [data-md-row-line]');
    for (let i = 0; i < els.length; i++) {
        const el = els[i];
        let l1 = 0, l2 = 0;
        const rowLine = parseInt(el.getAttribute('data-md-row-line'), 10);
        if (el.hasAttribute('data-md-row-line') && Number.isFinite(rowLine)) {
            l1 = rowLine + 1;
            l2 = rowLine + 1;
        } else {
            if (el.getAttribute('data-md-synthetic') === '1') continue;
            let start = parseInt(el.getAttribute('data-md-sync-start'), 10);
            let end = parseInt(el.getAttribute('data-md-sync-end'), 10);
            if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
                start = parseInt(el.getAttribute('data-md-start'), 10);
                end = parseInt(el.getAttribute('data-md-end'), 10);
            }
            if (!Number.isFinite(start) || start < 0 || start > doc.length) continue;
            if (!Number.isFinite(end) || end <= start) continue;
            end = Math.min(end, doc.length);
            l1 = doc.lineAt(start).number;
            l2 = doc.lineAt(Math.max(start, end - 1)).number;
        }
        const h = el.offsetHeight || 0;
        if (h <= 0) continue;
        const top = _previewLayoutTop(el, scroller, scale);
        items.push({ l1: l1, l2: l2, top: top, bottom: top + h });
    }
    // 标题始终带 data-line（目录解析得到，行号可靠）：作为兜底锚点，
    // 即使某个标题没匹配到 data-md-start 也能参与同步。
    const heads = previewEl.querySelectorAll(
        'h1[data-line], h2[data-line], h3[data-line], ' +
        'h4[data-line], h5[data-line], h6[data-line]');
    for (let i = 0; i < heads.length; i++) {
        const el = heads[i];
        const ln = parseInt(el.getAttribute('data-line'), 10);
        if (!Number.isFinite(ln) || ln < 0) continue;
        const h = el.offsetHeight || 0;
        if (h <= 0) continue;
        const top = _previewLayoutTop(el, scroller, scale);
        items.push({ l1: ln + 1, l2: ln + 1, top: top, bottom: top + h });
    }
    items.sort((a, b) => (a.l1 - b.l1) || (a.top - b.top));

    // anchors: {line, top}，line 为 1-based 源码行号
    const anchors = [{ line: 1, top: 0 }];
    let lastL2 = 0;
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        // 嵌套/重叠块只保留先出现的一块，避免同一段内容被映射两次
        if (it.l1 <= lastL2) continue;
        const prev = anchors[anchors.length - 1];
        const top = Math.max(prev.top, it.top);
        if (it.l1 > prev.line) {
            anchors.push({ line: it.l1, top: top });
        } else {
            prev.top = Math.max(prev.top, top);
        }
        const endTop = Math.max(top, it.bottom);
        const last = anchors[anchors.length - 1];
        const endLine = it.l2 + 1;
        if (endLine > last.line) {
            anchors.push({ line: endLine, top: endTop });
        } else {
            last.top = Math.max(last.top, endTop);
        }
        lastL2 = it.l2;
    }
    const last = anchors[anchors.length - 1];
    if (last.line < doc.lines) {
        anchors.push({ line: doc.lines, top: last.top });
    }
    // 保证 top 单调不减（负 margin / 浮动元素等极端布局下仍可二分）
    for (let i = 1; i < anchors.length; i++) {
        if (anchors[i].top < anchors[i - 1].top) {
            anchors[i].top = anchors[i - 1].top;
        }
    }
    return anchors;
}

function _ensureSyncIndex(force) {
    const now = Date.now();
    if (force || _syncIndexDirty || !_syncIndex.length ||
        now - _syncIndexAt > 1500) {
        try { _syncIndex = _buildLineSyncIndex(); } catch (e) {
            console.warn('[sync] build index failed', e);
            _syncIndex = [];
        }
        _syncIndexAt = now;
        _syncIndexDirty = false;
    }
    return _syncIndex;
}

// 源码行号（可为小数）→ 预览内容坐标 top（布局坐标）
function _previewTopForSourceLine(lineFloat) {
    const a = _ensureSyncIndex();
    if (!a.length) return null;
    const docLines = editorView.state.doc.lines;
    const ln = Math.max(1, Math.min(docLines, lineFloat));
    if (ln <= a[0].line) return a[0].top;
    const last = a[a.length - 1];
    if (ln >= last.line) return last.top;
    let lo = 0, hi = a.length - 1;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (a[mid].line <= ln) lo = mid; else hi = mid;
    }
    const A = a[lo], B = a[hi];
    if (B.line === A.line) return B.top;
    const t = (ln - A.line) / (B.line - A.line);
    return A.top + (B.top - A.top) * t;
}

// 预览内容坐标 top → 源码行号（可为小数）
function _sourceLineForPreviewTop(top) {
    const a = _ensureSyncIndex();
    if (!a.length) return null;
    if (top <= a[0].top) return a[0].line;
    const last = a[a.length - 1];
    if (top >= last.top) return last.line;
    let lo = 0, hi = a.length - 1;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (a[mid].top <= top) lo = mid; else hi = mid;
    }
    const A = a[lo], B = a[hi];
    if (B.top === A.top) return B.line;
    const t = (top - A.top) / (B.top - A.top);
    return A.line + (B.line - A.line) * t;
}

// 编辑区视口顶端对应的源码字符位置。
// posAtCoords 在缩放（transform）下会按 scaleX/scaleY 正确换算；
// 拿不到时退回 lineBlockAtHeight —— 注意它接收的是“视觉坐标”。
function _editorTopSourcePos(scale) {
    if (!editorView) return null;
    const scroller = document.querySelector('#editor .cm-scroller');
    if (!scroller) return null;
    const scRect = scroller.getBoundingClientRect();
    try {
        const contentRect = editorView.contentDOM.getBoundingClientRect();
        const x = contentRect.left + Math.min(12, Math.max(1, contentRect.width / 5));
        const pos = editorView.posAtCoords({ x: x, y: scRect.top + 2 });
        if (pos != null) return pos;
    } catch (e) { /* ignore */ }
    try {
        const block = editorView.lineBlockAtHeight(
            scroller.scrollTop * (scale || 1) + 1);
        if (block) return block.from;
    } catch (e) { /* ignore */ }
    return null;
}

// 编辑区视口顶端对应的源码行号（含行内小数比例）
function _editorTopSourceLine(scale) {
    const pos = _editorTopSourcePos(scale);
    if (pos == null || !editorView) return null;
    const doc = editorView.state.doc;
    const line = doc.lineAt(pos);
    const frac = line.length > 0
        ? Math.max(0, Math.min(1, (pos - line.from) / line.length))
        : 0;
    return line.number + frac;
}

// 源码行号（可为小数）→ 编辑区让该行落在视口顶端所需的 scrollTop（布局坐标）。
function _editorScrollTopForSourceLine(lineFloat, scale) {
    if (!editorView) return null;
    const doc = editorView.state.doc;
    const ln = Math.max(1, Math.min(doc.lines, Math.floor(lineFloat)));
    const frac = Math.max(0, Math.min(1, lineFloat - ln));
    try {
        const line = doc.line(ln);
        const block = editorView.lineBlockAt(line.from);
        if (!block) return null;
        let visualTop = block.top;
        if (frac > 0) visualTop += Math.max(0, block.height) * frac;
        return visualTop / (scale || 1);
    } catch (e) {
        return null;
    }
}

function syncEditorToPreview() {
    if (mode !== 'split' || !editorView || !previewEl) return;
    const editorScroller = document.querySelector('#editor .cm-scroller');
    const previewScroller = previewEl.parentElement;
    if (!editorScroller || !previewScroller) return;

    const editorMax = editorScroller.scrollHeight - editorScroller.clientHeight;
    const previewMax = previewScroller.scrollHeight - previewScroller.clientHeight;
    const doc = editorView.state.doc;

    if (editorScroller.scrollTop <= 1) {
        if (previewScroller.scrollTop > 0) _setScrollTop(previewScroller, 0);
        return;
    }
    if (editorMax <= 0) return;

    // ★ 同步修复：按“源码行 → 预览块布局位置”映射。
    //   旧实现用整篇高度比例，图片/表格/标题等行距差异会累积成几十行漂移。
    const scale = _panelScale();
    const line = _editorTopSourceLine(scale);
    let target = line == null ? null : _previewTopForSourceLine(line);
    if (target == null) {
        // 兜底：锚点不可用时退回行数比例（正常不会走到这里）
        const ratio = editorMax > 0 ? editorScroller.scrollTop / editorMax : 0;
        const fallbackLine = ratio * doc.lines + 1;
        target = Math.max(0, Math.min(previewMax,
            (fallbackLine / doc.lines) * previewMax));
    }
    target = Math.max(0, Math.min(previewMax, target));
    if (Math.abs(previewScroller.scrollTop - target) < 0.5) return;
    _setScrollTop(previewScroller, target);
}

function syncPreviewToEditor() {
    if (mode !== 'split' || !editorView || !previewEl) return;
    const editorScroller = document.querySelector('#editor .cm-scroller');
    const previewScroller = previewEl.parentElement;
    if (!editorScroller || !previewScroller) return;

    const editorMax = editorScroller.scrollHeight - editorScroller.clientHeight;
    const previewMax = previewScroller.scrollHeight - previewScroller.clientHeight;
    const doc = editorView.state.doc;

    if (previewScroller.scrollTop <= 1) {
        if (editorScroller.scrollTop > 0) _setScrollTop(editorScroller, 0);
        return;
    }
    if (previewMax <= 0) return;

    const scale = _panelScale();
    const line = _sourceLineForPreviewTop(previewScroller.scrollTop);
    let target = line == null ? null : _editorScrollTopForSourceLine(line, scale);
    if (target == null) {
        const lineNo = Math.round((previewScroller.scrollTop / Math.max(1, previewMax)) * doc.lines);
        target = Math.max(0, Math.min(editorMax, (lineNo / doc.lines) * editorMax));
    }
    target = Math.max(0, Math.min(editorMax, target));
    if (Math.abs(editorScroller.scrollTop - target) < 0.5) return;
    _setScrollTop(editorScroller, target);
}

function onEditorScrollEvent() {
    const _sc = document.querySelector('#editor .cm-scroller');
    if (_progScroll && _sc === _progScroll) return;
    if (mode === 'edit') {
        if (_editorTocRaf) return;
        _editorTocRaf = requestAnimationFrame(() => {
            _editorTocRaf = null;
            updateTocByEditorScroll();
        });
        return;
    }

    if (mode !== 'split') return;
    if (_tocScrolling) return;
    if (_scrollLock === 'preview' || _scrollLock === 'find') return;

    _acquireScrollLock('editor');
    if (_editorScrollRaf) return;
    _editorScrollRaf = requestAnimationFrame(() => {
        _editorScrollRaf = null;
        try { syncEditorToPreview(); } catch (e) { console.warn('[sync e→p]', e); }
        _releaseScrollLockSoon('editor');

        requestAnimationFrame(() => {
            try { updateActiveTocByScroll(); } catch (e) { /* ignore */ }
        });
    });
}

function onPreviewScrollEvent() {
    if (_progScroll && previewEl && previewEl.parentElement === _progScroll) return;
    if (mode !== 'preview' && mode !== 'split') return;
    if (_tocScrolling) return;
    if (mode === 'split' &&
        (_scrollLock === 'editor' || _scrollLock === 'find')) return;

    _acquireScrollLock('preview');
    if (_previewScrollRaf) return;
    _previewScrollRaf = requestAnimationFrame(() => {
        _previewScrollRaf = null;
        try {
            if (mode === 'split') syncPreviewToEditor();
        } catch (e) { console.warn('[sync p→e]', e); }
        updateActiveTocByScroll();
        _releaseScrollLockSoon('preview');
    });
}

function setupSyncAnchorRefresh() {
    const schedule = () => {
        _invalidateSyncIndex();
        if (window.__mkAnchorRefreshTimer) return;
        window.__mkAnchorRefreshTimer = setTimeout(() => {
            window.__mkAnchorRefreshTimer = null;
            try { updateSyncAnchors(); } catch (e) { /* ignore */ }
            _invalidateSyncIndex();
            // 图片/公式加载完成后预览高度会变：立刻按编辑区当前位置补一次同步，
            // 否则用户静止时会看到两栏错位，直到下一次滚动才恢复。
            if (mode === 'split' && !_scrollLock) {
                try { syncEditorToPreview(); } catch (e) { /* ignore */ }
            }
        }, 150);
    };

    // 预览里的图片/公式加载完成会改变高度 → 锚点必须重建
    try {
        document.addEventListener('load', (e) => {
            const t = e.target;
            if (t && t.tagName === 'IMG' && previewEl && previewEl.contains(t)) {
                schedule();
            }
        }, true);
    } catch (e) { /* ignore */ }

    // 预览尺寸变化（窗口 resize、分屏、缩放后重排）
    if (window.ResizeObserver && previewEl) {
        try {
            const ro = new ResizeObserver(schedule);
            ro.observe(previewEl);
            const scroller = previewEl.parentElement;
            if (scroller) ro.observe(scroller);
        } catch (e) { /* ignore */ }
    }

    window.__mkSyncSelfTest = function () {
    const out = { ok: false };
    try {
        const before = getContent();
        const parts = [];
        const img = '![x](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7)';
        for (let i = 1; i <= 60; i++) {
            parts.push('## H' + i +
                '\n\npara ' + i + ' line one with some longer text to wrap a bit\npara ' + i + ' line two');
            if (i % 5 === 0) parts.push('```python\ndef f' + i + '(n):\n    return n * ' + i + '\n```');
            if (i % 7 === 0) parts.push(img + '\n\n图片说明 ' + i);
            if (i % 9 === 0) parts.push('| a | b |\n| --- | --- |\n| 1 | 2 |');
        }
        const doc = parts.join('\n\n');
        setContent(doc);
        updatePreview();
        applyZoomValue(50);
        updateSyncAnchors();
        if (mode !== 'split') setMode('split');
        const es = document.querySelector('#editor .cm-scroller');
        const ps = previewEl.parentElement;
        es.scrollTop = Math.round((es.scrollHeight - es.clientHeight) / 2);
        syncEditorToPreview();
        const eLine = _ladderLineForTop(_editorLadder, es.scrollTop + 1);
        const pLine = _ladderLineForTop(_syncAnchors, ps.scrollTop + 1);
        out.deltaLines = Math.abs((eLine || 0) - (pLine || 0));
        // 与 CodeMirror 自己认定的顶部行对照（它按视觉坐标测量）
        try {
            const sc = zoomLevel / 100 || 1;
            const b = editorView.lineBlockAtHeight(es.scrollTop + 1);
            const cmLine = editorView.state.doc.lineAt(b.from).number;
            out.cmLine = cmLine;
            out.eLineErr = Math.abs((eLine || 0) - cmLine);
        } catch (e) { out.cmLineErr = String(e); }
        out.eTop = es.scrollTop; out.pTop = ps.scrollTop;
        out.eLine = eLine; out.pLine = pLine;
        out.anchors = (_syncAnchors || []).length;
        // 反向
        syncPreviewToEditor();
        const eLine2 = _ladderLineForTop(_editorLadder, es.scrollTop + 1);
        out.deltaLinesBack = Math.abs((eLine2 || 0) - (pLine || 0));
        // 校验：锚点阶梯给出的位置 与 DOM 元素实际 offsetTop 的偏差
        let maxDiff = 0, sampled = 0, bad = [];
        try {
            const all = buildPreviewAnchors();
            for (let i = 0; i < all.length; i += 7) {
                const a = all[i];
                if (!a || a.line == null || a.top == null) continue;
                const ladderTop = _ladderTopForLine(all, a.line);
                if (ladderTop == null) continue;
                const d = Math.abs(ladderTop - a.top);
                sampled += 1;
                if (d > maxDiff) { maxDiff = d; if (bad.length < 3) bad.push({line: a.line, ladder: ladderTop, dom: a.top}); }
            }
        } catch (e) { out.anchorCheckError = String(e); }
        out.anchorVsDomMaxDiff = Math.round(maxDiff * 10) / 10;
        out.anchorSampled = sampled;
        out.anchorBad = bad;
        out.ok = out.deltaLines <= 3;
        applyZoomValue(100);
        setContent(before);
        updatePreview();
        updateSyncAnchors();
    } catch (e) {
        out.error = String(e);
    }
    return out;
};

window.__mkAnchorSelfTest = function () {
    try {
        const before = getContent();
        setContent('# T1\n\npara\n\n## T2\n\npara\n\n## T3\n\nend');
        updatePreview();
        updateSyncAnchors();
        const count = (_syncAnchors || []).length;
        const sample = (_syncAnchors || []).slice(0, 3);
        setContent(before);
        updatePreview();
        updateSyncAnchors();
        return { count: count, sample: sample };
    } catch (e) {
        return { count: -1, error: String(e) };
    }
};

window._mkSyncDiagnose = function () {
    try {
        const es = document.querySelector('#editor .cm-scroller');
        const ps = previewEl && previewEl.parentElement;
        if (!es || !ps) return 'no scroller';
        const L = _freshLadders();
        const eLine = _ladderLineForTop(L.editor, es.scrollTop + 1);
        const pLine = _ladderLineForTop(L.anchors, ps.scrollTop + 1);
        const eMax = es.scrollHeight - es.clientHeight;
        const pMax = ps.scrollHeight - ps.clientHeight;

        // 用 DOM 实测：找出预览滚动位置下方最近的块，报告它的源码行号
        let probe = null;
        try {
            const doc = editorView.state.doc;
            const all = previewEl.querySelectorAll('[data-md-start]');
            let best = null;
            for (let i = 0; i < all.length; i++) {
                const t = _layoutTopInScroller(all[i], ps);
                if (t == null) continue;
                if (t <= ps.scrollTop + 1) best = { el: all[i], top: t };
                else if (!best) { best = { el: all[i], top: t }; break; }
                else break;
            }
            if (best) {
                const pos = parseInt(best.el.getAttribute('data-md-start'), 10);
                probe = {
                    domLine: Number.isFinite(pos) ? doc.lineAt(Math.min(pos, doc.length)).number : null,
                    domTop: Math.round(best.top),
                    tag: best.el.tagName,
                };
            }
        } catch (e2) { probe = { error: String(e2) }; }

        const idx = (_syncAnchors || []);
        const head = idx.slice(0, 3).map(a => a.line + '@' + Math.round(a.top)).join(',');
        const tail = idx.slice(-3).map(a => a.line + '@' + Math.round(a.top)).join(',');

        return 'sync eLine=' + (eLine == null ? '-' : eLine.toFixed(1)) +
            ' pLine=' + (pLine == null ? '-' : pLine.toFixed(1)) +
            ' | eRange=' + eMax + ' pRange=' + pMax +
            ' | eTop=' + Math.round(es.scrollTop) + ' pTop=' + Math.round(ps.scrollTop) +
            ' | eH=' + es.scrollHeight + ' pH=' + ps.scrollHeight +
            ' | zoom=' + zoomLevel + '%' +
            ' | anchors=' + idx.length +
            ' first=' + head + ' last=' + tail +
            ' | domProbe=' + JSON.stringify(probe) +
            ' | previewW=' + Math.round(previewEl.getBoundingClientRect().width) +
            ' editorW=' + Math.round(es.getBoundingClientRect().width);
    } catch (e) { return 'diagnose error: ' + e; }
};

window.__mkSyncDebug = () => ({
        anchors: (_syncAnchors || []).length,
        first: (_syncAnchors && _syncAnchors[0]) || null,
        last: (_syncAnchors && _syncAnchors[_syncAnchors.length - 1]) || null,
        editorScrollTop: (document.querySelector('#editor .cm-scroller') || {}).scrollTop,
        previewScrollTop: (previewEl && previewEl.parentElement
            ? previewEl.parentElement.scrollTop : null),
    });

// ★ 同步滚动诊断（自动化测试 / 排查用）：返回当前坐标与锚点索引
window.__mkSyncProbe = function () {
    try {
        const es = document.querySelector('#editor .cm-scroller');
        const ps = previewEl && previewEl.parentElement;
        if (!es || !ps) return null;
        const scale = _panelScale();
        const idx = _ensureSyncIndex(true);
        const pos = _editorTopSourcePos(scale);
        const line = _editorTopSourceLine(scale);
        const previewLine = ps.scrollTop <= 1 ? 1 : _sourceLineForPreviewTop(ps.scrollTop);
        return {
            ok: true,
            scale: scale,
            zoom: zoomLevel,
            editorScrollTop: es.scrollTop,
            previewScrollTop: ps.scrollTop,
            editorMax: es.scrollHeight - es.clientHeight,
            previewMax: ps.scrollHeight - ps.clientHeight,
            pos: pos,
            line: pos == null ? null : editorView.state.doc.lineAt(pos).number,
            lineFloat: line,
            target: line == null ? null : _previewTopForSourceLine(line),
            previewLine: previewLine,
            previewToEditorTarget: previewLine == null ? null
                : _editorScrollTopForSourceLine(previewLine, scale),
            anchors: idx.length,
            head: idx.slice(0, 6),
            tail: idx.slice(-4),
            all: idx,
        };
    } catch (e) {
        return { ok: false, error: String(e) };
    }
};

    try {
        if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(() => {
                try { updateSyncAnchors(); } catch (e) { /* ignore */ }
            });
        }
    } catch (e) { /* ignore */ }

    window.__mkRefreshSyncAnchors = () => {
        try { updateSyncAnchors(); } catch (e) { /* ignore */ }
    };
}

function setupScrollSync() {
    const editorScroller = () => document.querySelector('#editor .cm-scroller');
    const previewScroller = previewEl.parentElement;

    setTimeout(() => {
        const sc = editorScroller();
        if (sc) sc.addEventListener('scroll', onEditorScrollEvent, { passive: true });
        if (previewScroller) {
            previewScroller.addEventListener('scroll', onPreviewScrollEvent, { passive: true });
        }
        updateSyncAnchors();
    }, 200);

    window.addEventListener('resize', () => {
        setTimeout(updateSyncAnchors, 120);
    });
}

// ============================================================
//  任务列表点击切换
// ============================================================
const TASK_LINE_RE = /^(\s*(?:>[ \t]*)?[-*+][ \t]+)\[([ xX])\]/;

// ★ v2.1.7：用“第几个任务项”定位源码，避免脚注预处理改变偏移后点不动。
function findTaskBracketPos(doc, ordinal) {
    if (!editorView || !doc || ordinal < 0) return -1;

    let count = 0;
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;
    let prevText = '';

    for (let ln = 1; ln <= doc.lines; ln++) {
        const line = doc.line(ln);
        const text = line.text;
        const fence = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(text);

        if (inFence) {
            if (fence && fence[1][0] === fenceChar &&
                fence[1].length >= fenceLen) {
                inFence = false;
            }
            prevText = text;
            continue;
        }
        if (fence) {
            inFence = true;
            fenceChar = fence[1][0];
            fenceLen = fence[1].length;
            prevText = text;
            continue;
        }

        const m = /^([ \t]*)(>[ \t]*)?([-*+][ \t]+)\[([ xX])\]/.exec(text);
        if (!m) {
            prevText = text;
            continue;
        }

        const indent = m[1] || '';
        const quote = m[2] || '';
        if (!quote && indent.length >= 4) {
            const prevIsList = /^[ \t]*[-*+][ \t]|^[ \t]*\d+\.[ \t]/.test(prevText);
            if (!prevIsList) {
                prevText = text;
                continue;
            }
        }

        if (count === ordinal) {
            return line.from + indent.length + quote.length + m[3].length;
        }
        count++;
        prevText = text;
    }

    return -1;
}

function setupTaskListClick() {
    previewEl.addEventListener('click', (e) => {
        const target = e.target && e.target.closest
            ? e.target.closest('.task-list-checkbox')
            : null;
        if (!target) return;
        const ordStr = target.getAttribute('data-md-task-ordinal');
        if (ordStr == null) return;
        const ordinal = parseInt(ordStr, 10);
        if (!Number.isFinite(ordinal) || ordinal < 0) return;

        const bracketPos = findTaskBracketPos(editorView.state.doc, ordinal);
        if (bracketPos < 0) return;

        e.preventDefault();
        e.stopPropagation();
        toggleTaskCheckbox(bracketPos);
    }, true);

    if (!editorView) return;

    editorView.dom.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;

        let pos;
        try {
            pos = editorView.posAtCoords({ x: e.clientX, y: e.clientY });
        } catch (err) { return; }
        if (pos == null) return;

        const state = editorView.state;
        const sel = state.selection.main;

        if (sel.empty) return;

        const selStartLine = state.doc.lineAt(sel.from).number;
        const selEndLine = state.doc.lineAt(sel.to).number;
        if (selStartLine === selEndLine) return;

        const line = state.doc.lineAt(pos);
        const text = line.text;
        const m = TASK_LINE_RE.exec(text);
        if (!m) return;

        const bracketStart = line.from + m[1].length;
        const bracketEnd = bracketStart + 3;
        if (pos < bracketStart || pos > bracketEnd) return;

        e.preventDefault();
        e.stopPropagation();

        const clickedChecked = (m[2] === 'x' || m[2] === 'X');
        const target = clickedChecked ? ' ' : 'x';

        batchToggleTaskCheckbox(selStartLine, selEndLine, target);
    }, true);

    editorView.dom.addEventListener('click', (e) => {
        let pos;
        try {
            pos = editorView.posAtCoords({ x: e.clientX, y: e.clientY });
        } catch (err) { return; }
        if (pos == null) return;

        const state = editorView.state;
        const line = state.doc.lineAt(pos);
        const text = line.text;
        const m = TASK_LINE_RE.exec(text);
        if (!m) return;

        const bracketStart = line.from + m[1].length;
        const bracketEnd = bracketStart + 3;
        if (pos < bracketStart || pos > bracketEnd) return;

        const sel = state.selection.main;
        if (!sel.empty) {
            const selStartLine = state.doc.lineAt(sel.from).number;
            const selEndLine = state.doc.lineAt(sel.to).number;
            if (selStartLine !== selEndLine) return;
        }

        e.preventDefault();
        e.stopPropagation();
        toggleTaskCheckbox(bracketStart);
    }, true);
}

function toggleTaskCheckbox(bracketPos) {
    if (!editorView) return;
    const doc = editorView.state.doc;
    if (bracketPos < 0 || bracketPos + 3 > doc.length) return;

    const slice = doc.sliceString(bracketPos, bracketPos + 3);
    if (!/^\[[ xX]\]$/.test(slice)) return;

    const cur = slice[1];
    const next = (cur === ' ') ? 'x' : ' ';

    editorView.dispatch({
        changes: {
            from: bracketPos + 1,
            to: bracketPos + 2,
            insert: next
        },
        annotations: [isolateHistory.of('full')]
    });

    setTimeout(() => {
        updatePreview();
        if (window.Toolbar) window.Toolbar.refresh();
    }, 0);
}

function batchToggleTaskCheckbox(startLine, endLine, target) {
    if (!editorView) return;
    const doc = editorView.state.doc;
    const changes = [];

    for (let ln = startLine; ln <= endLine; ln++) {
        if (ln < 1 || ln > doc.lines) continue;
        const line = doc.line(ln);
        const m = TASK_LINE_RE.exec(line.text);
        if (!m) continue;
        if (m[2].toLowerCase() === target.toLowerCase()) continue;
        const bracketContentPos = line.from + m[1].length + 1;
        changes.push({
            from: bracketContentPos,
            to: bracketContentPos + 1,
            insert: target,
        });
    }

    if (changes.length === 0) return;

    editorView.dispatch({
        changes,
        annotations: [isolateHistory.of('full')]
    });

    setTimeout(() => {
        updatePreview();
        if (window.Toolbar) window.Toolbar.refresh();
    }, 0);
}

// ============================================================
//  Ctrl+点击脚注双向跳转
// ============================================================
function setupEditorCtrlClick() {
    if (!editorView) return;
    editorView.dom.addEventListener('mousedown', (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        if (e.button !== 0) return;

        let pos;
        try {
            pos = editorView.posAtCoords({ x: e.clientX, y: e.clientY });
        } catch (err) { return; }
        if (pos == null) return;

        const doc = editorView.state.doc;
        const line = doc.lineAt(pos);
        const lineText = line.text;

        const defRe = /^([ \t]*)(\[\^([^\]\s]+)\]:)/;
        const dm = defRe.exec(lineText);
        if (dm) {
            const indentLen = dm[1].length;
            const bracketStart = line.from + indentLen;
            const bracketEnd = line.from + indentLen + dm[2].length;
            if (pos >= bracketStart && pos <= bracketEnd) {
                const key = dm[3];
                const jumpPos = findFirstFootnoteRefPos(doc, key);
                if (jumpPos == null) {
                    setStatus(T('footnote_ref_not_found',
                        '未找到脚注 [^{key}] 的引用').replace('{key}', key));
                    return;
                }
                e.preventDefault();
                e.stopPropagation();

                const targetLine = doc.lineAt(jumpPos);
                editorView.dispatch({
                    selection: { anchor: targetLine.from, head: targetLine.to }
                });
                editorView.focus();

                requestAnimationFrame(() => {
                    try {
                        const block = editorView.lineBlockAt(targetLine.from);
                        const scroller = document.querySelector('#editor .cm-scroller');
                        if (scroller && block) {
                            const h = scroller.clientHeight;
                            const targetTop = block.top - h / 3;
                            scroller.scrollTop = Math.max(0, targetTop);
                        }
                    } catch (err) { /* ignore */ }
                });

                setStatus(T('footnote_back_done',
                    '已回到脚注 [^{key}] 引用位置').replace('{key}', key));
                return;
            }
        }

        const refRe = /\[\^([^\]\s]+)\](?!:)/g;
        let m;
        let matchedKey = null;
        while ((m = refRe.exec(lineText)) !== null) {
            const absStart = line.from + m.index;
            const absEnd = absStart + m[0].length;
            if (pos >= absStart && pos <= absEnd) {
                matchedKey = m[1];
                break;
            }
        }
        if (!matchedKey) return;

        const allLines = doc.toString().split('\n');
        let targetLineNum = -1;
        const defLineRe = /^[ \t]*\[\^([^\]\s]+)\]:/;
        for (let i = 0; i < allLines.length; i++) {
            const d = defLineRe.exec(allLines[i]);
            if (d && d[1] === matchedKey) {
                targetLineNum = i;
                break;
            }
        }

        if (targetLineNum < 0) {
            setStatus(T('footnote_def_not_found',
                '未找到脚注 [^{key}] 的定义').replace('{key}', matchedKey));
            return;
        }

        e.preventDefault();
        e.stopPropagation();

        const targetLine = doc.line(targetLineNum + 1);
        editorView.dispatch({
            selection: { anchor: targetLine.from, head: targetLine.to }
        });
        editorView.focus();

        requestAnimationFrame(() => {
            try {
                const block = editorView.lineBlockAt(targetLine.from);
                const scroller = document.querySelector('#editor .cm-scroller');
                if (scroller && block) {
                    const h = scroller.clientHeight;
                    const targetTop = block.top - h / 3;
                    scroller.scrollTop = Math.max(0, targetTop);
                }
            } catch (err) { /* ignore */ }
        });

        setStatus(T('footnote_jump_done', '已跳转到脚注 [^{key}]')
            .replace('{key}', matchedKey));
    }, true);
}

function findFirstFootnoteRefPos(doc, key) {
    const refPattern = '[^' + key + ']';
    const defLineRe = /^[ \t]*\[\^([^\]\s]+)\]:/;

    for (let ln = 1; ln <= doc.lines; ln++) {
        const line = doc.line(ln);
        const text = line.text;

        if (defLineRe.test(text)) continue;

        let idx = 0;
        while ((idx = text.indexOf(refPattern, idx)) >= 0) {
            const after = text.charAt(idx + refPattern.length);
            if (after !== ':') {
                return line.from + idx;
            }
            idx += refPattern.length;
        }
    }
    return null;
}

// ============================================================
//  右键菜单
// ============================================================
function closeContextMenu() {
    if (_ctxMenuEl && _ctxMenuEl.parentNode) {
        _ctxMenuEl.parentNode.removeChild(_ctxMenuEl);
    }
    _ctxMenuEl = null;
}

function _renderContextMenu(x, y, items) {
    closeContextMenu();

    const menu = document.createElement('div');
    menu.className = 'mk-context-menu';
    menu.style.position = 'fixed';
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.style.zIndex = '50000';

    for (const item of items) {
        if (!item) continue;
        if (item.type === 'sep') {
            const sep = document.createElement('div');
            sep.className = 'mk-context-sep';
            menu.appendChild(sep);
            continue;
        }

        const row = document.createElement('div');
        row.className = 'mk-context-item';
        if (item.key) row.setAttribute('data-ctx-action', item.key);

        const labelSpan = document.createElement('span');
        labelSpan.className = 'mk-context-label';
        labelSpan.textContent = T(item.labelKey, item.fallback);

        const shortcutSpan = document.createElement('span');
        shortcutSpan.className = 'mk-context-shortcut';
        shortcutSpan.textContent = window.MKPlatform
            ? MKPlatform.label(item.shortcut)
            : (item.shortcut || '');

        row.appendChild(labelSpan);
        row.appendChild(shortcutSpan);

        row.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
        });
        row.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const fn = item.action;
            closeContextMenu();
            try { if (typeof fn === 'function') fn(); }
            catch (err) { console.warn('[ctx menu]', err); }
        });

        menu.appendChild(row);
    }

    document.body.appendChild(menu);
    _ctxMenuEl = menu;

    requestAnimationFrame(() => {
        if (!_ctxMenuEl) return;
        const rect = menu.getBoundingClientRect();
        const maxX = window.innerWidth - rect.width - 4;
        const maxY = window.innerHeight - rect.height - 4;
        let nx = x, ny = y;
        if (nx > maxX) nx = Math.max(4, maxX);
        if (ny > maxY) ny = Math.max(4, maxY);
        menu.style.left = nx + 'px';
        menu.style.top = ny + 'px';
    });
}

function openSearchInBrowser(text) {
    const q = String(text || '').trim();
    if (!q) return;
    try {
        if (window.pywebview && window.pywebview.api &&
            typeof window.pywebview.api.open_search === 'function') {
            window.pywebview.api.open_search(q).catch(() => {});
        }
    } catch (e) { /* ignore */ }
}

function showEditorContextMenu(x, y) {
    let selectedText = '';
    try {
        const sel = editorView.state.selection.main;
        if (!sel.empty) {
            selectedText = editorView.state.sliceDoc(sel.from, sel.to);
        }
    } catch (e) { /* ignore */ }
    const items = [
        { key: 'undo', labelKey: 'undo', fallback: '撤销', shortcut: 'Ctrl+Z', action: () => onUndo() },
        { key: 'redo', labelKey: 'redo', fallback: '重做', shortcut: 'Ctrl+Y', action: () => onRedo() },
        { type: 'sep' },
        { key: 'cut', labelKey: 'cut', fallback: '剪切', shortcut: 'Ctrl+X', action: () => editorExecCommand('cut') },
        { key: 'copy', labelKey: 'copy', fallback: '复制', shortcut: 'Ctrl+C', action: () => editorExecCommand('copy') },
        // ★ v2.1.3：execCommand('paste') 被 Chromium 拒绝，改为后端读取剪贴板
        { key: 'paste', labelKey: 'paste', fallback: '粘贴', shortcut: 'Ctrl+V', action: () => { pasteIntoEditor(); } },
        { type: 'sep' },
        {
            key: 'select_all', labelKey: 'select_all', fallback: '全选', shortcut: 'Ctrl+A',
            action: () => {
                if (editorView) {
                    editorView.dispatch({
                        selection: { anchor: 0, head: editorView.state.doc.length }
                    });
                    editorView.focus();
                }
            }
        },
        {
            key: 'find', labelKey: 'find', fallback: '查找', shortcut: 'Ctrl+F',
            action: () => { if (window.FindBar) window.FindBar.open(false, selectedText); }
        },
        {
            key: 'search', labelKey: 'search_web', fallback: '搜索',
            action: () => openSearchInBrowser(selectedText)
        },
    ];
    _renderContextMenu(x, y, items);
}

// ★ v2.1.3：预览编辑态右键菜单
//   pywebview 在 debug=False 时关闭了 WebView2 原生右键菜单，
//   因此 contenteditable 内必须由应用自己提供菜单。
function showPreviewEditContextMenu(x, y) {
    savePreviewSelection();
    let selectedText = '';
    try { selectedText = String(window.getSelection().toString() || ''); }
    catch (e) { /* ignore */ }

    const items = [
        { key: 'undo', labelKey: 'undo', fallback: '撤销', shortcut: 'Ctrl+Z', action: () => previewExecCommand('undo') },
        { key: 'redo', labelKey: 'redo', fallback: '重做', shortcut: 'Ctrl+Y', action: () => previewExecCommand('redo') },
        { type: 'sep' },
        { key: 'cut', labelKey: 'cut', fallback: '剪切', shortcut: 'Ctrl+X', action: () => previewExecCommand('cut') },
        { key: 'copy', labelKey: 'copy', fallback: '复制', shortcut: 'Ctrl+C', action: () => previewExecCommand('copy') },
        { key: 'paste', labelKey: 'paste', fallback: '粘贴', shortcut: 'Ctrl+V', action: () => { pasteIntoPreviewEditable(); } },
        { key: 'select_all', labelKey: 'select_all', fallback: '全选', shortcut: 'Ctrl+A', action: () => previewSelectAll() },
        { type: 'sep' },
        { key: 'bold', labelKey: 'bold', fallback: '加粗', shortcut: 'Ctrl+B', action: () => previewFormat('bold') },
        { key: 'italic', labelKey: 'italic', fallback: '斜体', shortcut: 'Ctrl+I', action: () => previewFormat('italic') },
        { key: 'underline', labelKey: 'underline', fallback: '下划线', shortcut: 'Ctrl+U', action: () => previewFormat('underline') },
        { key: 'strike', labelKey: 'strikethrough', fallback: '删除线', action: () => previewFormat('strike') },
        { key: 'clear_format', labelKey: 'clear_format', fallback: '清除格式', action: () => previewFormat('clear') },
        { type: 'sep' },
        {
            key: 'find', labelKey: 'find', fallback: '查找', shortcut: 'Ctrl+F',
            action: () => { if (window.FindBar) window.FindBar.open(false, selectedText); }
        },
        {
            key: 'search', labelKey: 'search_web', fallback: '搜索',
            action: () => openSearchInBrowser(selectedText)
        },
    ];

    _renderContextMenu(x, y, items);
}

function showPreviewContextMenu(x, y, hasSelection) {
    const items = [];
    let selectedText = '';
    try { selectedText = String(window.getSelection().toString() || ''); }
    catch (e) { /* ignore */ }

    if (hasSelection) {
        items.push({
            key: 'copy', labelKey: 'copy', fallback: '复制', shortcut: 'Ctrl+C',
            action: () => { try { document.execCommand('copy'); } catch (e) { /* ignore */ } }
        });
    }

    items.push({
        key: 'select_all', labelKey: 'select_all', fallback: '全选', shortcut: 'Ctrl+A',
        action: () => {
            if (previewEl) {
                const range = document.createRange();
                range.selectNodeContents(previewEl);
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
            }
        }
    });

    items.push({ type: 'sep' });
    items.push({
        key: 'find', labelKey: 'find', fallback: '查找', shortcut: 'Ctrl+F',
        action: () => { if (window.FindBar) window.FindBar.open(false, selectedText); }
    });
    items.push({
        key: 'search', labelKey: 'search_web', fallback: '搜索',
        action: () => openSearchInBrowser(selectedText)
    });

    _renderContextMenu(x, y, items);
}

function setupEditorContextMenu() {
    if (!editorView) return;

    editorView.dom.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        showEditorContextMenu(e.clientX, e.clientY);
    });

    document.addEventListener('mousedown', (e) => {
        if (!_ctxMenuEl) return;
        if (_ctxMenuEl.contains(e.target)) return;
        closeContextMenu();
    }, true);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && _ctxMenuEl) {
            e.preventDefault();
            e.stopPropagation();
            closeContextMenu();
        }
    }, true);

    window.addEventListener('blur', () => {
        closeContextMenu();
    });

    window.addEventListener('resize', () => {
        closeContextMenu();
    });
}

function setupPreviewContextMenu() {
    const container = (previewEl && previewEl.parentElement) || previewEl;
    if (!container) return;

    container.addEventListener('contextmenu', (e) => {
        if (isInsideContentEditable(e.target)) {
            // ★ v2.1.3：预览编辑态提供应用内右键菜单
            //   WebView2 原生菜单在 debug=False 时被 pywebview 关闭，
            //   之前这里直接 return，导致编辑态下完全没有可用菜单。
            e.preventDefault();
            e.stopPropagation();
            if (!isPreviewEditingActive()) return;
            showPreviewEditContextMenu(e.clientX, e.clientY);
            return;
        }

        // 右键点击编辑区外：先结束当前预览编辑（与左键点击空白处一致）
        if (isPreviewEditingActive()) {
            exitEditable(activeEditableEl);
        }

        e.preventDefault();
        e.stopPropagation();

        const sel = window.getSelection();
        const hasSel = !!(sel && sel.rangeCount > 0 && !sel.isCollapsed &&
            !isInsideContentEditable(sel.anchorNode) &&
            !isInsideContentEditable(sel.focusNode));

        showPreviewContextMenu(e.clientX, e.clientY, hasSel);
    });
}

// ============================================================
//  拖拽导入
// ============================================================
function setupDragDrop() {
    const targets = [
        document.getElementById('editor-container'),
        document.getElementById('preview-container'),
        previewEl,
    ];

    targets.forEach(el => {
        if (!el) return;

        el.addEventListener('dragover', (e) => {
            if (!e.dataTransfer) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        });

        // 部分 WebKitGTK 版本要求 dragenter 也 preventDefault，否则 drop
        // 事件里 dataTransfer 是空的（表现就是"未能识别拖入内容"）。
        el.addEventListener('dragenter', (e) => {
            if (!e.dataTransfer) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        });

        el.addEventListener('drop', async (e) => {
            if (!e.dataTransfer) return;
            e.preventDefault();
            // 三个容器可能是嵌套关系，事件会冒泡到多个监听器 → 只处理一次
            e.stopPropagation();
            await handleImageDrop(e.dataTransfer);
        });
    });
}

async function handleImageDrop(dt) {
    // ★ drop 事件返回后 dataTransfer 会失效，所有数据必须在任何 await 之前
    //   同步读出来 —— 否则 Windows/macOS 上会读到空字符串（表现为"未能识别
    //   拖入内容"）。
    const uriList = dt.getData('text/uri-list');
    const plainTextData = dt.getData('text/plain') || '';
    const htmlData = dt.getData('text/html') || '';
    const droppedFiles = Array.from(dt.files || []);

    // 系统原生文件路径（三平台统一入口）：
    //   - Linux：GTK drag-data-received 在拖放过程中就缓存好路径；
    //   - Windows(WebView2) / macOS(WKWebView)：pywebview 在 drop 之后通过
    //     CoreWebView2File.Path / NSPasteboard 异步转发，比页面 drop 事件稍晚，
    //     所以文件类拖入时短暂等待（原生钩子见 app/platform/base.py）。
    //   真正"松手"才导入：文件只是拖过窗口不会触发本函数。
    try {
        if (window.pywebview && window.pywebview.api &&
            typeof window.pywebview.api.take_native_drop === 'function') {
            const hasFilePayload = droppedFiles.length > 0 ||
                /^file:\/\//im.test(uriList || '') ||
                !!_pathFromPlainText(plainTextData);
            const native = await window.pywebview.api.take_native_drop(
                hasFilePayload ? 800 : 0);
            if (native && native.ok && Array.isArray(native.paths) &&
                native.paths.length) {
                console.log('[drag] native drop paths:', native.paths);
                await importDroppedPaths(native.paths);
                return;
            }
        }
    } catch (e) { /* ignore */ }

    if (uriList) {
        const firstUrl = String(uriList).split(/\r?\n/)[0].trim();
        if (firstUrl && !firstUrl.startsWith('#') && /^https?:\/\//i.test(firstUrl)) {
            console.log('[drag] uri-list URL:', firstUrl);
            await importDroppedUrl(firstUrl);
            return;
        }
    }

    // ★ WebKitGTK（Linux）从文件管理器拖入时只提供 text/uri-list 里的
    //   file:///... 路径，dataTransfer.files 是空的 —— 旧逻辑会一路落到
    //   "未能识别拖入内容"。这里解析出路径，交给 Python 按扩展名处理。
    if (uriList) {
        const filePaths = String(uriList)
            .split(/\r?\n/)
            .map(s => s.trim())
            .filter(s => s && !s.startsWith('#') && /^file:\/\//i.test(s))
            .map(s => {
                let p = s.replace(/^file:\/\//i, '');
                try { p = decodeURIComponent(p); } catch (e) { /* keep raw */ }
                return p;
            });
        if (filePaths.length) {
            console.log('[drag] uri-list files:', filePaths);
            await importDroppedPaths(filePaths);
            return;
        }
    }

    const plainText = plainTextData.trim();
    if (plainText && /^https?:\/\/\S+$/i.test(plainText)) {
        console.log('[drag] text/plain URL:', plainText);
        await importDroppedUrl(plainText);
        return;
    }

    // 还有一些 WebKitGTK 版本连 uri-list 都不给，只在 text/plain 里放
    // 文件绝对路径（/home/user/xxx.pdf）。同样按路径处理。
    const plainPath = _pathFromPlainText(plainText);
    if (plainPath) {
        console.log('[drag] text/plain path:', plainPath);
        await importDroppedPaths([plainPath]);
        return;
    }

    const html = htmlData;
    if (html) {
        let imgSrc = null;
        const m1 = html.match(/<img[^>]+\bsrc\s*=\s*["']([^"']+)["']/i);
        if (m1 && m1[1]) imgSrc = m1[1];

        if (imgSrc && /^(blob:|data:)/i.test(imgSrc)) {
            const m2 = html.match(/\bdata-original\s*=\s*["']([^"']+)["']/i) ||
                       html.match(/\bdata-src\s*=\s*["']([^"']+)["']/i) ||
                       html.match(/\bdata-lazy-src\s*=\s*["']([^"']+)["']/i);
            if (m2 && m2[1]) imgSrc = m2[1];
        }

        if (imgSrc && /^https?:\/\//i.test(imgSrc)) {
            console.log('[drag] text/html img src:', imgSrc);
            await importDroppedUrl(imgSrc);
            return;
        }
    }

    const files = droppedFiles;
    if (files && files.length > 0) {
        console.log('[drag] files:', Array.from(files).map(f => ({
            name: f.name, type: f.type, size: f.size,
            hasPath: !!f.path,
        })));

        for (const f of files) {
            const name = (f.name || '').toLowerCase();

            if (name.endsWith('.pdf')) {
                await _handleDroppedPdf(f);
                continue;
            }
            if (name.endsWith('.html') || name.endsWith('.htm')) {
                await _handleDroppedHtml(f);
                continue;
            }
            if (name.endsWith('.md') || name.endsWith('.markdown') ||
                name.endsWith('.txt')) {
                await _handleDroppedMarkdown(f);
                continue;
            }
            if (/^image\//.test(f.type) ||
                /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(f.name)) {
                await importDroppedLocalFile(f);
                continue;
            }
            setStatus(T('unsupported_file_type','不支持的文件类型') + ': ' + (f.name || ''));
        }
        return;
    }

    if (plainText && /^https?:\/\//i.test(plainText)) {
        await importDroppedUrl(plainText);
        return;
    }

    setStatus(T('未能识别拖入内容', '未能识别拖入内容'));
}

async function _handleDroppedPdf(file) {
    if (isDirty) {
        const ok = await showConfirm(
            T('unsaved_content_title', '未保存的内容'),
            T('unsaved_content_warning', '未保存的内容将丢失，继续？')
        );
        if (!ok) return;
    }

    const path = file.path || '';

    if (path) {
        setStatus(T('正在导入 PDF...', '正在导入 PDF...'));
        try {
            const r = await window.pywebview.api.import_dropped_pdf(path);
            if (!r || !r.ok) {
                setStatus(T('PDF 导入失败: ', 'PDF 导入失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
                return;
            }
            await _applyDroppedPdfResult(r, path);
        } catch (e) {
            setStatus(T('PDF 导入异常: ', 'PDF 导入异常: ') + (e && e.message ? e.message : e));
        }
        return;
    }

    setStatus(T('正在读取 PDF...', '正在读取 PDF...'));
    let buf;
    try {
        buf = await file.arrayBuffer();
    } catch (e) {
        setStatus(T('读取 PDF 失败: ', '读取 PDF 失败: ') + (e && e.message ? e.message : e));
        return;
    }
    if (!buf || buf.byteLength === 0) {
        setStatus(T('PDF 文件为空', 'PDF 文件为空'));
        return;
    }

    const sizeKB = Math.round(buf.byteLength / 1024);
    setStatus(T('opening_pdf_size', '正在解析 PDF（{size} KB）...')
        .replace('{size}', String(sizeKB)));

    let b64;
    try {
        b64 = arrayBufferToBase64(buf);
    } catch (e) {
        setStatus(T('PDF 编码失败: ', 'PDF 编码失败: ') + (e && e.message ? e.message : e));
        return;
    }

    try {
        const r = await window.pywebview.api.import_dropped_pdf_bytes(
            file.name || 'dropped.pdf', b64);
        if (!r || !r.ok) {
            setStatus(T('PDF 导入失败: ', 'PDF 导入失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
            return;
        }
        await _applyDroppedPdfResult(r, '');
    } catch (e) {
        setStatus(T('PDF 导入异常: ', 'PDF 导入异常: ') + (e && e.message ? e.message : e));
    }
}

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
        const sub = bytes.subarray(i, i + CHUNK);
        binary += String.fromCharCode.apply(null, sub);
    }
    return btoa(binary);
}

async function _applyDroppedPdfResult(r, path) {
    currentFile = '';
    currentDocDir = (r && r.doc_dir) ? String(r.doc_dir) : '';
    syncGlobalFileState();
    setContent(r.content);
    setFilePathDisplay('', T('imported_from_pdf', '（来自 PDF）'));
    setStatus(T('PDF 导入完成', 'PDF 导入完成'));
    try { await window.pywebview.api.set_current_file(''); } catch (e) {}

    _openedOriginalContent = getContent();
    _openedFilePath = '';
    _forceSaveAsNextTime = false;
}

function extractMarkEaseMeta(htmlText) {
    if (!htmlText) return null;
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(htmlText, 'text/html');

        const mdMeta = doc.querySelector('meta[name="markease-source-md"]');
        if (!mdMeta) return null;

        const mdB64 = mdMeta.getAttribute('content') || '';
        if (!mdB64) return null;

        const dirMeta = doc.querySelector('meta[name="markease-source-doc-dir"]');
        const dirB64 = dirMeta ? (dirMeta.getAttribute('content') || '') : '';

        function decodeB64Utf8(b64) {
            if (!b64) return '';
            const binary = atob(b64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i);
            }
            try {
                return new TextDecoder('utf-8').decode(bytes);
            } catch (e) {
                return binary;
            }
        }

        return {
            markdown: decodeB64Utf8(mdB64),
            docDir: dirB64 ? decodeB64Utf8(dirB64) : '',
        };
    } catch (e) {
        console.warn('[extractMarkEaseMeta]', e);
        return null;
    }
}

async function _handleDroppedHtml(file) {
    console.log('[drag html] name=', file.name, 'path=', file.path);

    if (isDirty) {
        const ok = await showConfirm(
            T('unsaved_content_title', '未保存的内容'),
            T('unsaved_content_warning', '未保存的内容将丢失，继续？')
        );
        if (!ok) return;
    }

    const path = file.path || '';

    if (!path) {
        let text;
        try {
            text = await file.text();
        } catch (e) {
            setStatus(T('无法读取 HTML 文件', '无法读取 HTML 文件'));
            return;
        }

        const meta = extractMarkEaseMeta(text);
        if (meta && meta.markdown) {
            let content = meta.markdown;
            const docDir = meta.docDir || '';

            try {
                if (window.pywebview && window.pywebview.api &&
                    window.pywebview.api.recover_missing_images) {
                    const rr = await window.pywebview.api.recover_missing_images(
                        docDir, content, text);
                    if (rr && rr.ok && rr.content != null) {
                        content = rr.content;
                        if (rr.recovered > 0) {
                            console.log('[drag html] 从 HTML 恢复图片:',
                                rr.recovered);
                        }
                    }
                }
            } catch (e) {
                console.warn('[drag html] recover failed', e);
            }

            currentFile = '';
            currentDocDir = docDir;
            syncGlobalFileState();

            setContent(content);
            setFilePathDisplay('', T('imported_from_html', '（来自 HTML）'));
            setStatus(T('import_html_success_roundtrip',
                'HTML 导入完成（无损还原）'));
            try { await window.pywebview.api.set_current_file(''); } catch (e) {}

            _openedOriginalContent = getContent();
            _openedFilePath = '';
            _forceSaveAsNextTime = false;
            return;
        }

        let content = convertHtmlToMarkdown(text);
        if (content == null) {
            setStatus(T('HTML 解析失败：无法提取内容', 'HTML 解析失败：无法提取内容'));
            return;
        }

        let docDir = '';
        if (file.name) {
            docDir = currentDocDir || '';
        }

        if (docDir) {
            try {
                const fr = await window.pywebview.api.finalize_imported_html(
                    docDir, content);
                if (fr && fr.ok && fr.content != null) {
                    content = fr.content;
                    if (fr.migrated_images > 0) {
                        console.log('[html] data URL 图片落盘:',
                            fr.migrated_images);
                    }
                }
            } catch (e) {
                console.warn('[html] finalize_imported_html failed', e);
            }
        }

        currentFile = '';
        currentDocDir = docDir;
        syncGlobalFileState();
        setContent(content);
        setFilePathDisplay('', T('imported_from_html', '（来自 HTML）'));
        setStatus(T('import_html_success', 'HTML 导入完成'));
        try { await window.pywebview.api.set_current_file(''); } catch (e) {}

        _openedOriginalContent = getContent();
        _openedFilePath = '';
        _forceSaveAsNextTime = false;
        return;
    }

    setStatus(T('正在导入 HTML...', '正在导入 HTML...'));
    try {
        const r = await window.pywebview.api.import_dropped_html(path);
        if (!r || !r.ok) {
            setStatus(T('HTML 导入失败: ', 'HTML 导入失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
            return;
        }
        await _applyImportedHtmlResult(r, /* dirtyChecked */ true);
    } catch (e) {
        setStatus(T('HTML 导入异常: ', 'HTML 导入异常: ') + (e && e.message ? e.message : e));
    }
}

async function _handleDroppedMarkdown(file) {
    console.log('[drag md] name=', file.name, 'path=', file.path);
    const _name = (file && file.name) || '';

    if (isDirty) {
        const ok = await showConfirm(
            T('unsaved_content_title', '未保存的内容'),
            T('unsaved_content_warning', '未保存的内容将丢失，继续？')
        );
        if (!ok) return;
    }

    let path = file.path || '';
    let content = '';

    try {
        content = await file.text();
    } catch (e) {
        setStatus(T('读取文件失败: ', '读取文件失败: ') + (e && e.message ? e.message : e));
        return;
    }

    currentFile = path || '';
    currentDocDir = path ? path.replace(/[\\/][^\\/]+$/, '') : '';
    syncGlobalFileState();

    setContent(content);

    if (path) {
        setFilePathDisplay(path);
        setStatus(T('opened_with_path', '已打开：{path}').replace('{path}',
            String(path).replace(/[\\/][^\\/]+$/, '')));
    } else {
        // 兜底：原生拖放钩子不可用 / 路径转发失败时，浏览器只能给文件名；
        // 保存一次后路径即可正常显示。（Windows / macOS 正常情况下会先走
        // handleImageDrop 里的 take_native_drop，不会到这里。）
        setFilePathDisplay('', _name || T('dropped_file_label', '（拖入）'));
        setStatus(T('opened_with_path', '已打开：{path}').replace('{path}',
            (_name || T('dropped_file_label', '（拖入）'))));
    }

    try {
        await window.pywebview.api.set_current_file(currentFile || '');
    } catch (e) { /* ignore */ }

    _openedOriginalContent = getContent();
    _openedFilePath = currentFile || '';
    _forceSaveAsNextTime = false;
}

// Linux 原生拖放兜底：Python 侧连了 WebView 的 GTK drag-data-received，
// 把文件绝对路径回调到这里（WebKitGTK 的 HTML5 drop 事件有时什么都不给）。
window.onNativeFileDrop = function (paths) {
    if (!Array.isArray(paths) || !paths.length) return;
    console.log('[drag] native paths:', paths);
    importDroppedPaths(paths);
};

// 从纯文本里提取文件绝对路径（WebKitGTK 的 text/plain 拖入）
function _pathFromPlainText(text) {
    if (!text) return '';
    const first = String(text).split(/\r?\n/)[0].trim();
    if (!first) return '';
    if (/^file:\/\//i.test(first)) {
        let p = first.replace(/^file:\/\//i, '');
        try { p = decodeURIComponent(p); } catch (e) { /* keep raw */ }
        return p;
    }
    if (first.startsWith('/') || /^[A-Za-z]:[\\/]/.test(first)) return first;
    return '';
}

// 只拿到文件路径（Linux/WebKitGTK 的 text/uri-list 拖入）时的统一入口：
// 按扩展名分派到已有的 PDF / HTML / 图片处理链路。
async function importDroppedPaths(paths) {
    for (const p of paths) {
        await importDroppedPath(p);
    }
}

async function importDroppedPath(path) {
    if (!path) return;
    const name = (String(path).split(/[\\/]/).pop() || '').toLowerCase();

    try {
        if (name.endsWith('.pdf')) {
            setStatus(T('正在导入 PDF...', '正在导入 PDF...'));
            const r = await window.pywebview.api.import_dropped_pdf(path);
            if (!r || !r.ok) {
                setStatus(T('PDF 导入失败: ', 'PDF 导入失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
                return;
            }
            await _applyDroppedPdfResult(r, path);
            return;
        }

        if (name.endsWith('.html') || name.endsWith('.htm')) {
            setStatus(T('正在导入 HTML...', '正在导入 HTML...'));
            const r = await window.pywebview.api.import_dropped_html(path);
            if (!r || !r.ok) {
                setStatus(T('HTML 导入失败: ', 'HTML 导入失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
                return;
            }
            await _applyImportedHtmlResult(r, true);
            return;
        }

        if (/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(name)) {
            setStatus(T('正在导入本地图片...', '正在导入本地图片...'));
            const r = await window.pywebview.api.import_dropped_file(path);
            if (r && r.conflict) {
                showDragConflictModal(r);
                return;
            }
            if (r && r.ok) {
                insertImageMarkdown(r.md_path, r.unsaved);
                if (r.reused) setStatus(T('图片内容相同，已复用 assets 中的文件', '图片内容相同，已复用 assets 中的文件'));
                return;
            }
            setStatus(T('导入失败: ', '导入失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
            return;
        }

        if (/\.(md|markdown|txt)$/i.test(name)) {
            setStatus(T('正在打开 Markdown...', '正在打开 Markdown...'));
            const r = await window.pywebview.api.read_markdown_file(path);
            if (!r || !r.ok) {
                setStatus(T('打开失败: ', '打开失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
                return;
            }
            _openMarkdownFromPath(r.path || path, r.content || '');
            return;
        }

        setStatus(T('unsupported_file_type','不支持的文件类型') + ': ' + name);
    } catch (e) {
        setStatus(T('导入异常: ', '导入异常: ') + (e && e.message ? e.message : e));
    }
}

// 以"路径 + 内容"打开 Markdown（供拖拽 .md 使用）
function _openMarkdownFromPath(path, content) {
    currentFile = path || '';
    currentDocDir = path ? path.replace(/[\\/][^\\/]+$/, '') : '';
    syncGlobalFileState();
    setContent(content);
    if (path) setFilePathDisplay(path);
    const _dir = path ? String(path).replace(/[\\/][^\\/]+$/, '') : '';
    setStatus(_dir
        ? T('opened_with_path', '已打开：{path}').replace('{path}', _dir)
        : T('已打开', '已打开'));
    try { window.pywebview.api.set_current_file(currentFile || ''); }
    catch (e) { /* ignore */ }
    _openedOriginalContent = getContent();
    _openedFilePath = currentFile || '';
    _forceSaveAsNextTime = false;
    isDirty = false;
}

async function importDroppedLocalFile(file) {
    const _name = (file && file.name) || '';
    if (/\.(md|markdown|txt)$/i.test(_name)) {
        setStatus(T('正在打开 Markdown...', '正在打开 Markdown...'));
        try {
            const text = await file.text();
            _openMarkdownFromPath(file.path || '', text);
        } catch (e) {
            setStatus(T('打开失败: ', '打开失败: ') + e);
        }
        return;
    }
    setStatus(T('正在导入本地图片...', '正在导入本地图片...'));

    const path = file.path || '';
    if (path) {
        try {
            const r = await window.pywebview.api.import_dropped_file(path);
            if (r && r.conflict) {
                showDragConflictModal(r);
                return;
            }
            if (r && r.ok) {
                insertImageMarkdown(r.md_path, r.unsaved);
                return;
            }
            if (r && r.error) {
                setStatus(T('导入失败: ', '导入失败: ') + r.error);
                return;
            }
        } catch (e) {
            console.warn('import_dropped_file 失败，改走字节流', e);
        }
    }

    try {
        const buf = await file.arrayBuffer();
        const bytes = Array.from(new Uint8Array(buf));
        const r = await window.pywebview.api.import_dropped_bytes(file.name, bytes);
        if (r && r.conflict) {
            showDragConflictModal(r);
            return;
        }
        if (r && r.ok) {
            insertImageMarkdown(r.md_path, r.unsaved);
            if (r.reused) {
                setStatus(T('图片内容相同，已复用 assets 中的文件', '图片内容相同，已复用 assets 中的文件'));
            }
        } else {
            setStatus(T('导入失败: ', '导入失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
        }
    } catch (e) {
        setStatus(T('导入异常: ', '导入异常: ') + (e && e.message ? e.message : e));
    }
}

async function importDroppedUrl(url) {
    if (!url) {
        setStatus(T('未能识别拖入内容', '未能识别拖入内容'));
        return;
    }

    let cleanUrl = String(url).trim();
    if (cleanUrl.startsWith('<') && cleanUrl.endsWith('>')) {
        cleanUrl = cleanUrl.slice(1, -1);
    }

    if (!/^https?:\/\//i.test(cleanUrl)) {
        setStatus(T('unsupported_image_url','不支持的图片地址') + ': ' + cleanUrl.slice(0, 60));
        return;
    }

    insertImageMarkdown(cleanUrl, false);
    setStatus(T('已插入网络图片链接', '已插入网络图片链接'));
}

function insertImageMarkdown(mdPath, unsaved) {
    if (!editorView || !mdPath) return;
    const src = /[\s()<>]/.test(mdPath) && !mdPath.startsWith('<')
        ? '<' + mdPath + '>'
        : mdPath;
    const mdText = `![](${src})`;

    const cursor = editorView.state.selection.main.head;
    const doc = editorView.state.doc.toString();
    let insert = mdText;
    const before = doc.slice(Math.max(0, cursor - 2), cursor);
    if (cursor > 0 && !/\n\s*$/.test(before)) {
        insert = '\n\n' + insert;
    }
    if (cursor < doc.length && !/^\s*\n/.test(doc.slice(cursor, cursor + 2))) {
        insert = insert + '\n\n';
    }

    editorView.dispatch({
        changes: { from: cursor, to: cursor, insert },
        selection: { anchor: cursor + insert.length },
    });
    editorView.focus();
    updatePreview();

    if (unsaved) {
        setStatus(T('图片已插入（文档未保存，使用绝对路径）', '图片已插入（文档未保存，使用绝对路径）'));
    } else {
        setStatus(T('图片已插入', '图片已插入'));
    }
}

// ---------------- 拖拽冲突弹窗 ----------------
function setupDragConflictModal() {
    const modal = document.getElementById('drag-conflict-modal');
    document.getElementById('drag-conflict-cancel')
        .addEventListener('click', () => resolveDragConflict('cancel'));
    document.getElementById('drag-conflict-keep-both')
        .addEventListener('click', () => resolveDragConflict('keep_both'));
    document.getElementById('drag-conflict-replace')
        .addEventListener('click', () => resolveDragConflict('replace'));
    if (modal) modal.addEventListener('click', (e) => {
        if (e.target === modal) resolveDragConflict('cancel');
    });
}

// 同名图片"替换"是原地覆盖文件，URL 不变 → WebKit 会一直用缓存里的旧图。
// 每次替换后推进版本号，渲染时把 ?v=... 拼到 /fs/ URL 上，强制重新拉取。
function bumpAssetVersion() {
    window.__mkAssetVersion = Date.now();
}

function fileUrlForPreview(absPath) {
    if (!window.__assetBaseUrl || !absPath) return '';
    const normalized = String(absPath).replace(/\\/g, '/');
    const url = window.__assetBaseUrl + '/fs/' + encodeURIComponent(normalized);
    return window.__mkAssetVersion ? url + '?v=' + window.__mkAssetVersion : url;
}

function _formatSize(bytes) {
    if (bytes == null) return '';
    const b = Number(bytes);
    if (!isFinite(b) || b <= 0) return b === 0 ? '0 B' : '';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0, v = b;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i];
}

function showDragConflictModal(info) {
    pendingDragConflict = { src_path: info.src_path };
    document.getElementById('drag-conflict-src-img').src =
        fileUrlForPreview(info.src_path);
    document.getElementById('drag-conflict-src-name').textContent =
        info.src_name || '';
    document.getElementById('drag-conflict-src-size').textContent =
        _formatSize(info.src_size);
    document.getElementById('drag-conflict-target-img').src =
        fileUrlForPreview(info.target_path);
    document.getElementById('drag-conflict-target-name').textContent =
        info.target_name || '';
    document.getElementById('drag-conflict-target-size').textContent =
        _formatSize(info.target_size);
    // ★ 这个弹窗在 index.html 里带 inline style="display:none"，
    //   只去掉 .hidden 类是不够的（inline 样式优先级更高）——旧版因此
    //   永远不会显示，拖入同名图片时表现为"什么都没发生"。
    const modal = document.getElementById('drag-conflict-modal');
    modal.style.display = '';
    modal.classList.remove('hidden');
}

function hideDragConflictModal() {
    const modal = document.getElementById('drag-conflict-modal');
    modal.style.display = 'none';
    modal.classList.add('hidden');
    pendingDragConflict = null;
}

// CI 冒烟测试钩子：app.js 是 ES module，函数不在全局作用域，
// 所以显式挂一个到 window 供 main.py 的 --ui-test 调用，
// 用来回归"同名图片冲突弹窗必须真的可见"。
window.__mkTestDragConflictModal = function () {
    try {
        showDragConflictModal({
            src_path: '/tmp/a.jpg', src_name: 'a.jpg', src_size: 1,
            target_path: '/tmp/b.jpg', target_name: 'b.jpg', target_size: 1,
        });
        const el = document.getElementById('drag-conflict-modal');
        const vis = !!el && getComputedStyle(el).display !== 'none' &&
            el.offsetHeight > 0;
        hideDragConflictModal();
        return vis;
    } catch (e) {
        return 'err:' + e;
    }
};

async function resolveDragConflict(action) {
    if (!pendingDragConflict) return;
    const src = pendingDragConflict.src_path;
    try {
        const r = await window.pywebview.api.resolve_dropped_conflict(src, action);
        hideDragConflictModal();
        if (r && r.ok) {
            bumpAssetVersion();   // 覆盖了同名文件，让预览强制重新拉图
            insertImageMarkdown(r.md_path, r.unsaved);
        } else if (r && r.cancelled) {
            setStatus(T('已取消', '已取消'));
        } else {
            setStatus(T('操作失败: ', '操作失败: ') + ((r && r.error) || T('unknown_error', '未知错误')));
        }
    } catch (e) {
        hideDragConflictModal();
        setStatus(T('操作异常: ', '操作异常: ') + (e && e.message ? e.message : e));
    }
}

// ============================================================
//  预览编辑
// ============================================================
let _linkClickTimer = null;

// ★ v2.1.3：进入预览编辑前，把 Markdown 渲染出的 <ins>/<del> 换成
//   浏览器原生格式命令认识的 <u>/<s>。
//   否则再次点击「下划线 / 删除线」会叠加一层 <u>/<strike>，无法取消。
//   提交时 domToMarkdown / extractLiInlineText 会还原为 <ins> / ~~。
function normalizePreviewFormatTags(root) {
    if (!root || !root.querySelectorAll) return;
    const map = { ins: 'u', del: 's' };
    const nodes = root.querySelectorAll('ins, del');
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (!node.parentNode) continue;
        if (node.closest && node.closest('pre')) continue;
        const tag = node.tagName.toLowerCase();
        const newTag = map[tag];
        if (!newTag) continue;

        const repl = document.createElement(newTag);
        for (let a = 0; a < node.attributes.length; a++) {
            repl.setAttribute(node.attributes[a].name, node.attributes[a].value);
        }
        while (node.firstChild) repl.appendChild(node.firstChild);
        node.parentNode.replaceChild(repl, node);
    }
}

function enterEditable(el, e) {
    if (!el) return;
    if (el.getAttribute('contenteditable') === 'true') return;

    e.preventDefault();
    e.stopPropagation();

    if (activeEditableEl && activeEditableEl !== el) {
        exitEditable(activeEditableEl);
    }

    el.setAttribute('contenteditable', 'true');
    el.__mkExiting = false;
    el.classList.add('preview-editing');
    activeEditableEl = el;
    _previewSavedRange = null;

    // ★ v2.1.3：<ins>/<del> → <u>/<s>，让原生格式命令可以正确切换/取消
    normalizePreviewFormatTags(el);

    // ★ 阶段 16-13：重置输入标记
    _editableHadInput = false;

    // ★ 阶段 16-13：监听 input 事件
    // ★ v2.1.3：预览编辑期间立即标记为脏，避免关闭窗口时静默丢失内容
    const onInput = () => {
        _editableHadInput = true;
        setDirty(true);
    };
    el.addEventListener('input', onInput);
    el.__mkInputHandler = onInput;

    const isLi = el.tagName && el.tagName.toLowerCase() === 'li';
    if (isLi) {
        el.querySelectorAll('ul, ol').forEach(list => {
            if (list.getAttribute('contenteditable') !== 'false') {
                list.setAttribute('data-md-tmp-cedisabled', '1');
                list.setAttribute('contenteditable', 'false');
            }
        });
    }

    el.querySelectorAll('[contenteditable="false"]').forEach(sub => {
        if (sub.getAttribute && sub.getAttribute('data-no-edit') === '1') {
            return;
        }
        if (sub.classList &&
            (sub.classList.contains('task-list-bullet') ||
             sub.classList.contains('task-list-checkbox'))) {
            return;
        }
        if (sub.tagName &&
            (sub.tagName.toLowerCase() === 'ul' ||
             sub.tagName.toLowerCase() === 'ol')) {
            return;
        }
        sub.setAttribute('data-md-ce-was-false', '1');
        sub.setAttribute('contenteditable', 'true');
    });

    el.focus();

    if (e && document.caretRangeFromPoint) {
        try {
            const range = document.caretRangeFromPoint(e.clientX, e.clientY);
            if (range) {
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
            }
        } catch (err) { /* ignore */ }
    }

    // ★ v2.2.2：有序列表项进入编辑后，显示与编辑区共享状态的序号菜单
    if (previewListNumber) {
        try { previewListNumber.refresh(); } catch (err) { /* ignore */ }
    }
}

function findFootnoteLiByY(section, clientY) {
    if (!section) return null;
    const lis = section.querySelectorAll('li[data-footnote-item]');
    if (lis.length === 0) return null;
    for (let i = 0; i < lis.length; i++) {
        const r = lis[i].getBoundingClientRect();
        if (clientY >= r.top && clientY <= r.bottom) return lis[i];
    }
    const first = lis[0];
    const last = lis[lis.length - 1];
    const fr = first.getBoundingClientRect();
    const lr = last.getBoundingClientRect();
    if (clientY < fr.top) return first;
    if (clientY > lr.bottom) return last;
    return null;
}

function setupPreviewEditing() {

    // ★ 新增：点击预览区非编辑区域时，主动退出编辑（修复现象 1）
    const previewContainerEl = previewEl.parentElement;
    if (previewContainerEl) {
        previewContainerEl.addEventListener('mousedown', (e) => {
            if (!activeEditableEl) return;
            if (e.button !== 0) return;
            if (activeEditableEl.contains(e.target)) return;
            const el = activeEditableEl;
            setTimeout(() => {
                if (activeEditableEl === el) exitEditable(el);
            }, 0);
        });
    }

    // ★ 新增：拦截粘贴，列表内只粘贴行内内容（修复现象 2）
    previewEl.addEventListener('paste', (e) => {
        const target = e.target;
        if (!target || !target.closest) return;
        const editable = target.closest('[contenteditable="true"]');
        if (!editable) return;

        const html = e.clipboardData && e.clipboardData.getData('text/html');
        if (!html) return;

        // 只有粘贴内容中带列表结构时才处理
        if (!/<(ul|ol|li)[\s>]/i.test(html)) return;

        const inline = extractInlineFromListHtml(html);
        if (!inline) return;

        e.preventDefault();
        insertHtmlAtCursor(inline);
        try {
            editable.dispatchEvent(new Event('input', { bubbles: true }));
        } catch (err) { /* ignore */ }
        markPreviewEditDirty();
    }, true);

    previewEl.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a) return;
        if (a.closest('[contenteditable="true"]')) return;

        e.preventDefault();
        e.stopPropagation();

        if (_linkClickTimer) {
            clearTimeout(_linkClickTimer);
            _linkClickTimer = null;
            return;
        }

        _linkClickTimer = setTimeout(() => {
            _linkClickTimer = null;
            const href = a.getAttribute('href');
            if (!href) return;
            if (/^(https?:|mailto:)/i.test(href)) {
                if (window.pywebview && window.pywebview.api &&
                    window.pywebview.api.open_external_url) {
                    window.pywebview.api.open_external_url(href).catch(() => {});
                } else {
                    setStatus(T('无法打开外部链接：pywebview.api 未就绪', '无法打开外部链接：pywebview.api 未就绪'));
                }
            } else {
                setStatus(T('unsupported_link_scheme','不支持此链接协议') + ': ' + href);
            }
        }, 250);
    }, true);

    previewEl.addEventListener('dblclick', (e) => {
        const cell = e.target.closest && e.target.closest(
            'td[data-md-editable="1"], th[data-md-editable="1"]');
        if (cell) {
            startTableCellEdit(cell, e);
            return;
        }

        if (e.target.closest && e.target.closest('a[data-footnote-backref="1"]')) {
            return;
        }

        let fnLi = e.target.closest && e.target.closest('li[data-footnote-item]');
        if (!fnLi) {
            const sec = e.target.closest && e.target.closest('section.footnotes');
            if (sec) {
                fnLi = findFootnoteLiByY(sec, e.clientY);
            }
        }
        if (fnLi) {
            const fnP = fnLi.querySelector('p[data-md-editable="footnote"]');
            if (fnP) {
                enterEditable(fnP, e);
                return;
            }
        }

        const el = e.target.closest && e.target.closest(
            '[data-md-editable="1"], [data-md-editable="footnote"]');
        if (!el) return;
        if (el.getAttribute('contenteditable') === 'true') return;

        enterEditable(el, e);
    });

    previewEl.addEventListener('keydown', (e) => {
        const cell = e.target.closest && e.target.closest(
            'td[contenteditable="true"], th[contenteditable="true"]');
        if (cell) {
            if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                exitEditable(cell);
            }
            return;
        }

        if (e.key === 'Escape') {
            const el = e.target.closest && e.target.closest(
                '[data-md-editable="1"][contenteditable="true"], ' +
                '[data-md-editable="footnote"][contenteditable="true"]');
            if (el) {
                e.preventDefault();
                e.stopPropagation();
                exitEditable(el);
            }
        }
    }, true);

    previewEl.addEventListener('blur', (e) => {
        const el = e.target;
        if (!el || !el.matches) return;
        if (!el.matches('[data-md-editable="1"], [data-md-editable="footnote"]')) return;
        if (el.getAttribute('contenteditable') !== 'true') return;
        // ★ v2.2.2：插入链接弹窗会临时抢走焦点，此时不能退出预览编辑，
        //   否则弹窗确认时选区已经不存在。
        if (isAppLinkDialogOpen()) return;
        exitEditable(el);
    }, true);

    previewEl.addEventListener('compositionstart', () => {
        previewComposing = true;
    });
    previewEl.addEventListener('compositionend', () => {
        previewComposing = false;
    });

    previewEl.addEventListener('input', () => {
        if (previewComposing) return;
    });

    // ★ v2.1.3：持续记录预览编辑态选区
    //   点击菜单栏 / 右键菜单时焦点与选区可能变化，操作前用它恢复目标
    document.addEventListener('selectionchange', () => {
        if (!isPreviewEditingActive()) return;
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const node = sel.anchorNode;
        if (!node) return;
        try {
            if (activeEditableEl.contains(node)) {
                _previewSavedRange = sel.getRangeAt(0).cloneRange();
            }
        } catch (e) { /* ignore */ }
    });

    // ★ v2.1.3：预览编辑态同步工具栏格式按钮状态
    ['mouseup', 'keyup'].forEach(function (evt) {
        previewEl.addEventListener(evt, function () {
            if (isPreviewEditingActive() && window.Toolbar &&
                typeof window.Toolbar.refresh === 'function') {
                try { window.Toolbar.refresh(); } catch (e) { /* ignore */ }
            }
        }, true);
    });

    if (window.setupInlineFormat) {
        window.setupInlineFormat(previewEl, {
            isComposing: function () { return previewComposing; }
        });
    }
}

// ★ 新增：从剪贴板 HTML 中提取列表里的行内内容（丢掉序号、缩进、外层列表）
function extractInlineFromListHtml(html) {
    let doc;
    try {
        const parser = new DOMParser();
        doc = parser.parseFromString(html, 'text/html');
    } catch (err) {
        return '';
    }
    if (!doc || !doc.body) return '';

    const body = doc.body;

    // 优先找顶层 ul / ol
    const topLists = [];
    for (let i = 0; i < body.childNodes.length; i++) {
        const c = body.childNodes[i];
        if (c.nodeType === 1) {
            const tag = c.tagName.toLowerCase();
            if (tag === 'ul' || tag === 'ol') topLists.push(c);
        }
    }

    const out = [];

    if (topLists.length > 0) {
        for (let i = 0; i < topLists.length; i++) {
            const lis = topLists[i].children;
            for (let j = 0; j < lis.length; j++) {
                const li = lis[j];
                if (li.tagName.toLowerCase() !== 'li') continue;
                const s = getLiInlineHtml(li);
                if (s) out.push(s);
            }
        }
    } else {
        // 兜底：直接找所有 li
        const lis = body.querySelectorAll('li');
        for (let i = 0; i < lis.length; i++) {
            const s = getLiInlineHtml(lis[i]);
            if (s) out.push(s);
        }
    }

    return out.join('<br>');
}

// ★ 新增：递归提取 li 的行内 HTML，跳过嵌套列表
function getLiInlineHtml(li) {
    let out = '';
    const nodes = li.childNodes;
    const INLINE = {
        'strong': 1, 'b': 1, 'em': 1, 'i': 1, 'ins': 1, 'u': 1,
        'del': 1, 's': 1, 'code': 1, 'span': 1, 'sub': 1, 'sup': 1,
        'mark': 1, 'small': 1, 'big': 1, 'tt': 1, 'kbd': 1, 'var': 1,
        'samp': 1, 'abbr': 1, 'cite': 1, 'q': 1, 'dfn': 1, 'time': 1
    };
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node.nodeType === 3) {
            out += escapeHtmlText(node.nodeValue);
            continue;
        }
        if (node.nodeType !== 1) continue;
        const tag = node.tagName.toLowerCase();

        // 跳过嵌套列表（不粘贴子列表）
        if (tag === 'ul' || tag === 'ol') continue;

        if (tag === 'a') {
            const href = node.getAttribute('href') || '';
            const inner = getLiInlineHtml(node);
            out += '<a href="' + escapeHtmlAttr(href) + '">' + inner + '</a>';
            continue;
        }
        if (INLINE[tag]) {
            const inner = getLiInlineHtml(node);
            out += '<' + tag + '>' + inner + '</' + tag + '>';
            continue;
        }
        // p / div 等：递归进去，但内容仍按行内处理
        out += getLiInlineHtml(node);
    }
    return out;
}

function escapeHtmlText(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ★ 新增：在当前选区插入 HTML
function insertHtmlAtCursor(html) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    let fragment;
    try {
        fragment = range.createContextualFragment(html);
    } catch (e) {
        return;
    }
    range.insertNode(fragment);
    // 光标移到插入内容之后
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
}

// ============================================================
//  ★ v2.1.3：剪贴板 & 预览编辑态菜单操作
//
//  背景：WebView2 下 document.execCommand('paste') 会被 Chromium 拒绝，
//  navigator.clipboard.readText() 又依赖权限；同时 pywebview 在
//  debug=False 时关闭了原生右键菜单。因此：
//    1) 「粘贴」统一走后端 read_clipboard_text() 读取系统剪贴板；
//    2) 预览编辑态由应用内菜单提供剪切 / 复制 / 粘贴 / 撤销 / 基础格式；
//    3) 所有操作前先恢复保存的选区，避免点击菜单导致目标丢失。
// ============================================================
function isPreviewEditingActive() {
    return !!(activeEditableEl &&
        activeEditableEl.getAttribute &&
        activeEditableEl.getAttribute('contenteditable') === 'true');
}

// 预览编辑态下是否真的选中了文字（折叠光标 / 仅选中空格都算“没有选中文字”）
function hasPreviewEditableSelection() {
    if (!isPreviewEditingActive()) return false;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    let text = '';
    try { text = sel.toString(); } catch (e) { return false; }
    if (!text || !text.trim()) return false;
    try {
        const range = sel.getRangeAt(0);
        return activeEditableEl.contains(range.startContainer) &&
            activeEditableEl.contains(range.endContainer);
    } catch (e) {
        return false;
    }
}

function markPreviewEditDirty() {
    _editableHadInput = true;
    setDirty(true);
}

// ★ v2.2.2：插入链接弹窗是否打开（弹窗抢焦点时不要退出预览编辑）
function isAppLinkDialogOpen() {
    const modal = document.getElementById('tb-link-modal');
    if (!modal) return false;
    if (modal.classList.contains('hidden')) return false;
    return modal.style.display !== 'none';
}

// ---------- 剪贴板 ----------
async function readClipboardText() {
    // 1) 后端（Windows 系统剪贴板，最可靠）
    try {
        if (window.pywebview && window.pywebview.api &&
            typeof window.pywebview.api.read_clipboard_text === 'function') {
            const r = await window.pywebview.api.read_clipboard_text();
            if (r && r.ok) {
                return String(r.text == null ? '' : r.text);
            }
        }
    } catch (e) {
        console.warn('[clipboard] backend read failed', e);
    }

    // 2) 浏览器 Clipboard API 兜底（可能需要权限）
    try {
        if (navigator.clipboard && navigator.clipboard.readText) {
            return await navigator.clipboard.readText();
        }
    } catch (e) {
        console.warn('[clipboard] navigator read failed', e);
    }
    return null;
}

// ---------- 预览编辑态选区保存 / 恢复 ----------
function getSelectionRangeIn(root) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!root) return range;
    try {
        if (root.contains(range.startContainer) && root.contains(range.endContainer)) {
            return range;
        }
    } catch (e) { /* ignore */ }
    return null;
}

function savePreviewSelection() {
    if (!isPreviewEditingActive()) return;
    const range = getSelectionRangeIn(activeEditableEl);
    if (range) {
        try { _previewSavedRange = range.cloneRange(); } catch (e) { /* ignore */ }
    }
}

function restorePreviewSelection() {
    if (!isPreviewEditingActive()) return false;
    const el = activeEditableEl;
    try { el.focus({ preventScroll: true }); } catch (e) {
        try { el.focus(); } catch (e2) { /* ignore */ }
    }

    const sel = window.getSelection();
    if (!sel) return false;

    if (_previewSavedRange) {
        try {
            if (el.contains(_previewSavedRange.startContainer) &&
                el.contains(_previewSavedRange.endContainer)) {
                sel.removeAllRanges();
                sel.addRange(_previewSavedRange);
                return true;
            }
        } catch (e) { /* ignore */ }
    }

    const current = getSelectionRangeIn(el);
    if (current) {
        sel.removeAllRanges();
        sel.addRange(current);
        return true;
    }
    return false;
}

// ---------- 编辑器（CodeMirror）剪切 / 复制 / 粘贴 ----------
function editorExecCommand(cmd) {
    if (!editorView) return false;
    try { editorView.focus(); } catch (e) { /* ignore */ }
    let ok = false;
    try { ok = document.execCommand(cmd, false, null); } catch (e) {
        console.warn('[editor exec]', cmd, e);
    }
    if (!ok) {
        setStatus(cmd === 'cut'
            ? T('select_cut_hint', '请先选中要剪切的文字')
            : T('select_copy_hint', '请先选中要复制的文字'));
    }
    return ok;
}

function insertTextIntoEditor(text) {
    if (!editorView) return false;
    try { editorView.focus(); } catch (e) { /* ignore */ }
    const sel = editorView.state.selection.main;
    const from = sel.from;
    const to = sel.to;
    editorView.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
        annotations: [isolateHistory.of('full')]
    });
    return true;
}

async function pasteIntoEditor() {
    if (!editorView) return;
    try {
        const text = await readClipboardText();
        if (text == null) {
            setStatus(T('无法读取剪贴板内容', '无法读取剪贴板内容'));
            return;
        }
        if (text.length === 0) {
            setStatus(T('剪贴板为空', '剪贴板为空'));
            return;
        }
        insertTextIntoEditor(text);
        setStatus(T('已粘贴', '已粘贴'));
    } catch (e) {
        console.warn('[paste] editor', e);
        setStatus(T('粘贴失败: ', '粘贴失败: ') + (e && e.message ? e.message : e));
    }
}

// ---------- 预览编辑态插入 ----------
function insertPlainTextAtSelection(text) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
}

async function pasteIntoPreviewEditable() {
    if (!isPreviewEditingActive()) return;
    const el = activeEditableEl;

    try {
        const text = await readClipboardText();
        if (text == null) {
            setStatus(T('无法读取剪贴板内容', '无法读取剪贴板内容'));
            return;
        }
        if (text.length === 0) {
            setStatus(T('剪贴板为空', '剪贴板为空'));
            return;
        }

        // 异步读取期间可能已经退出编辑
        if (!isPreviewEditingActive() || activeEditableEl !== el) return;

        restorePreviewSelection();

        const tag = (el.tagName || '').toLowerCase();
        const normalized = text.replace(/\r\n?/g, '\n');
        let ok = false;

        try {
            if (tag === 'pre') {
                ok = document.execCommand('insertText', false, normalized);
            } else {
                const html = normalized
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/\n/g, '<br>');
                ok = document.execCommand('insertHTML', false, html);
            }
        } catch (e) {
            console.warn('[preview paste]', e);
            ok = false;
        }

        if (!ok) {
            ok = insertPlainTextAtSelection(normalized);
        }
        if (!ok) {
            setStatus(T('粘贴失败：未找到插入位置', '粘贴失败：未找到插入位置'));
            return;
        }

        markPreviewEditDirty();
        try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* ignore */ }
        savePreviewSelection();
        setStatus(T('已粘贴', '已粘贴'));
    } catch (e) {
        console.warn('[paste] preview', e);
        setStatus(T('粘贴失败: ', '粘贴失败: ') + (e && e.message ? e.message : e));
    }
}

// ---------- 预览编辑态其它编辑命令 ----------
function previewExecCommand(cmd) {
    if (!isPreviewEditingActive()) return false;
    restorePreviewSelection();

    let ok = false;
    try { ok = document.execCommand(cmd, false, null); } catch (e) {
        console.warn('[preview exec]', cmd, e);
    }
    if (ok) {
        savePreviewSelection();
    } else if (cmd === 'cut' || cmd === 'copy') {
        setStatus(cmd === 'cut'
            ? T('select_cut_hint', '请先选中要剪切的文字')
            : T('select_copy_hint', '请先选中要复制的文字'));
    }
    return ok;
}

function previewSelectAll() {
    if (!isPreviewEditingActive()) return;
    const el = activeEditableEl;
    try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ }

    let range = document.createRange();
    range.selectNodeContents(el);

    // li 内的嵌套列表是 contenteditable=false 的临时禁用区，
    // 全选时不要把子列表一起选中（否则剪切会破坏结构）
    const nested = el.querySelector && el.querySelector('[data-md-tmp-cedisabled="1"]');
    if (nested && el.contains(nested)) {
        try {
            const inlineRange = document.createRange();
            inlineRange.setStart(el, 0);
            inlineRange.setEndBefore(nested);
            range = inlineRange;
        } catch (e) { /* 保留整体选择 */ }
    }

    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
    _previewSavedRange = range.cloneRange();
}

// ---------- 预览编辑态基础格式（加粗 / 斜体 / 下划线 / 删除线 / 清除） ----------
const PREVIEW_FORMAT_COMMANDS = {
    bold: 'bold',
    italic: 'italic',
    underline: 'underline',
    strike: 'strikeThrough',
};

// 去掉选中内容中的内联格式标签，保留文字 / 链接 / 图片 / 脚注引用 / 公式
function stripInlineFormatHtml(node) {
    let out = '';
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.nodeType === 3) {
            out += escapeHtmlText(child.nodeValue);
            continue;
        }
        if (child.nodeType !== 1) continue;

        const tag = child.tagName.toLowerCase();

        if (tag === 'br') { out += '<br>'; continue; }
        if (tag === 'img') { out += child.outerHTML; continue; }
        if (tag === 'code') {
            out += '<code>' + escapeHtmlText(child.textContent) + '</code>';
            continue;
        }
        if (tag === 'sup' && child.getAttribute('data-footnote-ref') === '1') {
            out += child.outerHTML;
            continue;
        }
        if (child.classList &&
            (child.classList.contains('katex') ||
             child.classList.contains('math-block'))) {
            out += child.outerHTML;
            continue;
        }
        if (tag === 'a') {
            const href = child.getAttribute('href') || '';
            out += '<a href="' + escapeHtmlAttr(href) + '">' +
                   stripInlineFormatHtml(child) + '</a>';
            continue;
        }
        out += stripInlineFormatHtml(child);
    }
    return out;
}

function previewClearFormat() {
    const sel = window.getSelection();
    const el = activeEditableEl;
    if (!el || !sel || !sel.rangeCount) return false;

    const range = sel.getRangeAt(0);

    // 光标：清除「后续输入」的格式状态
    if (range.collapsed) {
        try { return document.execCommand('removeFormat', false, null); }
        catch (e) { return false; }
    }

    const fragment = range.cloneContents();
    const plainHtml = stripInlineFormatHtml(fragment);
    if (!plainHtml) return false;

    let ok = false;
    try { ok = document.execCommand('insertHTML', false, plainHtml); } catch (e) { ok = false; }

    if (!ok) {
        // 兜底：直接替换选区（不进入原生撤销栈）
        range.deleteContents();
        let frag = null;
        try { frag = range.createContextualFragment(plainHtml); } catch (e) { frag = null; }
        if (frag) {
            range.insertNode(frag);
        } else {
            range.insertNode(document.createTextNode(fragment.textContent || ''));
        }
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        ok = true;
    }
    return ok;
}

function previewFormat(kind) {
    if (!isPreviewEditingActive()) return false;
    const el = activeEditableEl;
    if (!el) return false;

    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'pre') {
        setStatus(T('no_format_in_code','代码块内不支持格式操作'));
        return false;
    }

    restorePreviewSelection();
    try { document.execCommand('styleWithCSS', false, false); } catch (e) { /* ignore */ }

    let ok = false;
    if (kind === 'clear') {
        ok = previewClearFormat();
    } else {
        const cmd = PREVIEW_FORMAT_COMMANDS[kind];
        if (!cmd) return false;
        try { ok = document.execCommand(cmd, false, null); } catch (e) {
            console.warn('[preview format]', e);
        }
    }

    if (!ok) {
        setStatus(T('格式操作未生效（请先选中文字）', '格式操作未生效（请先选中文字）'));
        return false;
    }

    markPreviewEditDirty();
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* ignore */ }
    savePreviewSelection();

    if (window.Toolbar && typeof window.Toolbar.refresh === 'function') {
        try { window.Toolbar.refresh(); } catch (e) { /* ignore */ }
    }
    return true;
}

// ============================================================
//  ★ v2.2.2：预览编辑态 —— 行内代码 / 链接 / 段落级格式
//
//  说明：标题、正文、标题级别升降、列表这些“整段格式”在预览编辑态
//  不能只改 DOM，必须回写 Markdown 行首标记，然后重新进入编辑。
// ============================================================
function closestAncestorTag(node, tagName, root) {
    let cur = node;
    while (cur && cur !== root) {
        if (cur.nodeType === 1 && cur.tagName &&
            cur.tagName.toLowerCase() === tagName) {
            return cur;
        }
        cur = cur.parentNode;
    }
    return null;
}

function selectNodeContents(node) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    sel.removeAllRanges();
    sel.addRange(range);
    try { _previewSavedRange = range.cloneRange(); } catch (e) { /* ignore */ }
}

function placeCaretAtEnd(el) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    // li 里可能带嵌套列表 / 表格等块级子元素，光标应停在行内文字末尾，
    // 而不是跳到这些块级子元素之后。
    const BLOCK = /^(ul|ol|table|pre|blockquote|div|section|figure|details|p|h[1-6])$/;
    let target = null;
    for (let i = 0; i < el.childNodes.length; i++) {
        const node = el.childNodes[i];
        if (node.nodeType === 1 && BLOCK.test(node.tagName.toLowerCase())) break;
        target = node;
    }
    if (target) {
        range.setStartAfter(target);
        range.collapse(true);
    } else {
        range.selectNodeContents(el);
        range.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(range);
    try { _previewSavedRange = range.cloneRange(); } catch (e) { /* ignore */ }
}

function previewInlineCode() {
    if (!isPreviewEditingActive()) return false;
    const el = activeEditableEl;
    if (!el) return false;

    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'pre') {
        setStatus(T('no_format_in_code', '代码块内不支持格式操作'));
        return false;
    }

    restorePreviewSelection();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    if (range.collapsed || !range.toString().trim()) return false;

    const codeEl = closestAncestorTag(range.startContainer, 'code', el);
    if (codeEl && codeEl.contains(range.endContainer)) {
        // 已在行内代码中 → 取消
        const textNode = document.createTextNode(codeEl.textContent || '');
        if (!codeEl.parentNode) return false;
        codeEl.parentNode.replaceChild(textNode, codeEl);
        selectNodeContents(textNode);
    } else {
        const code = document.createElement('code');
        try {
            range.surroundContents(code);
        } catch (e) {
            try {
                code.appendChild(range.extractContents());
                range.insertNode(code);
            } catch (e2) {
                return false;
            }
        }
        selectNodeContents(code);
    }

    markPreviewEditDirty();
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* ignore */ }
    savePreviewSelection();
    if (window.Toolbar && typeof window.Toolbar.refresh === 'function') {
        try { window.Toolbar.refresh(); } catch (e) { /* ignore */ }
    }
    return true;
}

function previewInsertLink(url, name) {
    if (!isPreviewEditingActive()) return false;
    const el = activeEditableEl;
    if (!el) return false;

    const href = String(url || '').trim();
    if (!href) return false;

    restorePreviewSelection();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    const selected = range.toString();
    if (range.collapsed || !selected.trim()) return false;

    const text = String(name == null ? '' : name).trim() || selected.trim();

    // 选区已经是一个完整链接 → 只更新地址 / 文字
    const aEl = closestAncestorTag(range.startContainer, 'a', el);
    if (aEl && aEl.contains(range.endContainer) &&
        (aEl.textContent || '').trim() === selected.trim()) {
        aEl.setAttribute('href', href);
        if (text !== selected) aEl.textContent = text;
        selectNodeContents(aEl);
    } else {
        const link = document.createElement('a');
        link.setAttribute('href', href);
        link.textContent = text;
        range.deleteContents();
        range.insertNode(link);
        const after = document.createRange();
        after.setStartAfter(link);
        after.collapse(true);
        sel.removeAllRanges();
        sel.addRange(after);
        try { _previewSavedRange = after.cloneRange(); } catch (e) { /* ignore */ }
    }

    markPreviewEditDirty();
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* ignore */ }
    savePreviewSelection();
    if (window.Toolbar && typeof window.Toolbar.refresh === 'function') {
        try { window.Toolbar.refresh(); } catch (e) { /* ignore */ }
    }
    return true;
}

function lineNumberAtOffset(text, offset) {
    const end = Math.max(0, Math.min(offset == null ? 0 : offset, text.length));
    let n = 1;
    for (let i = 0; i < end; i++) {
        if (text.charCodeAt(i) === 10) n++;
    }
    return n;
}

// 预览重渲染后，把编辑状态恢复到指定源码行对应的块上
function focusEditableBlockAtLine(lineNo) {
    if (!previewEl) return false;
    const md = getContent();
    const nodes = previewEl.querySelectorAll(
        '[data-md-editable="1"], [data-md-editable="footnote"]');
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node.closest && node.closest('td, th')) continue;
        const s = parseInt(node.getAttribute('data-md-start'), 10);
        if (!Number.isFinite(s)) continue;
        if (lineNumberAtOffset(md, s) !== lineNo) continue;
        if (node.getAttribute('contenteditable') === 'true') return true;
        const fakeEvent = {
            preventDefault: function () { },
            stopPropagation: function () { },
        };
        enterEditable(node, fakeEvent);
        placeCaretAtEnd(node);
        return true;
    }
    return false;
}

// action: 'heading'（arg = 0~6）| 'headingLevel'（arg = +1 / -1）
//       | 'paragraph' | 'list'（arg = ul / ol / task）
function previewBlockFormat(action, arg) {
    if (!isPreviewEditingActive()) return false;
    const el = activeEditableEl;
    if (!el) return false;

    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'pre' || tag === 'td' || tag === 'th') {
        setStatus(T('preview_edit_unsupported',
            '预览编辑状态下不支持该操作，请先点击空白处结束编辑'));
        return false;
    }
    // 脚注定义行带 `[^1]:` 前缀，整段格式会破坏脚注结构，直接拒绝
    if (el.getAttribute('data-md-editable') === 'footnote') {
        setStatus(T('preview_edit_unsupported',
            '预览编辑状态下不支持该操作，请先点击空白处结束编辑'));
        return false;
    }

    const start = parseInt(el.getAttribute('data-md-start'), 10);
    const end = parseInt(el.getAttribute('data-md-end'), 10);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return false;

    const blockText = extractEditableMarkdown(el);
    const oldText = el.getAttribute('data-md-old-text') || '';
    const mdBefore = getContent();
    if (start < 0 || start > mdBefore.length) return false;

    const lineStartBefore = mdBefore.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const lineNo = lineNumberAtOffset(mdBefore, lineStartBefore);
    const prefixBefore = mdBefore.slice(lineStartBefore, start);

    // 引用块（`> `）只是外层容器：在它内部转换标题 / 列表时要保留引用前缀
    const quoteBefore = /^((?:[ \t]*>[ \t]*)+)/.exec(prefixBefore);
    const innerPrefixBefore = prefixBefore.slice(quoteBefore ? quoteBefore[1].length : 0);
    const headMatch = /^(#{1,6})[ \t]+/.exec(innerPrefixBefore);
    const listMatch = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(\[[ xX]\][ \t]*)?/.exec(innerPrefixBefore);
    const currentLevel = headMatch ? headMatch[1].length : 0;
    const currentList = listMatch
        ? (listMatch[3] ? 'task'
            : (/\d/.test(listMatch[2]) ? 'ol' : 'ul'))
        : '';

    let target = null;
    if (action === 'heading') {
        let level = arg | 0;
        if (level > 0 && level === currentLevel) level = 0;
        target = { kind: 'heading', level: level };
    } else if (action === 'headingLevel') {
        if (currentLevel === 0) {
            if (arg > 0) return false;
            target = { kind: 'heading', level: 1 };
        } else {
            const lv = Math.max(1, Math.min(6,
                currentLevel + (arg > 0 ? 1 : -1)));
            if (lv === currentLevel) return false;
            target = { kind: 'heading', level: lv };
        }
    } else if (action === 'paragraph') {
        target = { kind: 'heading', level: 0 };
    } else if (action === 'list') {
        if (arg !== 'ul' && arg !== 'ol' && arg !== 'task') return false;
        target = { kind: 'list', type: arg };
    } else {
        return false;
    }

    // 1) 先把正在编辑的内容提交回 Markdown
    exitEditable(el);

    let md = getContent();
    let text = blockText;
    if (md.slice(start, start + text.length) !== text) {
        if (oldText && md.slice(start, start + oldText.length) === oldText) {
            text = oldText;
        } else {
            setStatus(T('预览编辑与源文本已不一致，已放弃本次同步',
                '预览编辑与源文本已不一致，已放弃本次同步'));
            return false;
        }
    }

    const lineStart = md.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const prefix = md.slice(lineStart, start);
    const blockEnd = start + text.length;
    if (blockEnd > md.length || blockEnd < lineStart) return false;

    const quote = /^((?:[ \t]*>[ \t]*)+)/.exec(prefix);
    const quotePrefix = quote ? quote[1] : '';
    const innerPrefix = prefix.slice(quotePrefix.length);
    const body = text.replace(/^[ \t]+/, '');
    const indent = listMatch ? (listMatch[1] || '')
        : ((/^([ \t]*)/.exec(innerPrefix) || ['', ''])[1]);

    let newPrefix = '';
    let joined = false;
    if (target.kind === 'heading') {
        if (target.level > 0) {
            newPrefix = quotePrefix + indent + '#'.repeat(target.level) + ' ';
            joined = true;
        } else {
            // 正文：标题前缀和列表标记都去掉（引用前缀保留）
            newPrefix = quotePrefix + indent;
        }
    } else if (target.type === currentList) {
        // 再按一次 → 取消列表，恢复正文
        newPrefix = quotePrefix + indent;
    } else if (target.type === 'ul') {
        newPrefix = quotePrefix + indent + '- ';
    } else if (target.type === 'ol') {
        newPrefix = quotePrefix + indent + '1. ';
    } else if (target.type === 'task') {
        newPrefix = quotePrefix + indent + '- [ ] ';
    }

    let insert;
    if (joined) {
        // 标题只能是一行：段落里的软换行合并为空格
        insert = newPrefix + body.replace(/[ \t]*\n[ \t]*/g, ' ').trim();
    } else if (target.kind === 'list' && body.indexOf('\n') >= 0) {
        insert = body.split('\n').map(function (line) {
            const piece = line.replace(/^[ \t]+/, '');
            return piece ? newPrefix + piece : '';
        }).join('\n');
    } else {
        insert = newPrefix + body;
    }

    if (md.slice(lineStart, blockEnd) === insert) return false;

    dispatchPreviewMarkdownChange({
        from: lineStart,
        to: blockEnd,
        insert: insert,
    });

    // 2) 重新进入同一源码行的编辑状态，方便继续输入
    focusEditableBlockAtLine(lineNo);
    return true;
}

// ---------- 菜单栏统一切口 ----------
function menuUndo() {
    if (isPreviewEditingActive()) { previewExecCommand('undo'); return; }
    onUndo();
}

function menuRedo() {
    if (isPreviewEditingActive()) { previewExecCommand('redo'); return; }
    onRedo();
}

function menuCut() {
    if (isPreviewEditingActive()) { previewExecCommand('cut'); return; }
    editorExecCommand('cut');
}

function menuCopy() {
    if (isPreviewEditingActive()) { previewExecCommand('copy'); return; }
    editorExecCommand('copy');
}

function menuPaste() {
    if (isPreviewEditingActive()) { pasteIntoPreviewEditable(); return; }
    pasteIntoEditor();
}

function menuSelectAll() {
    if (isPreviewEditingActive()) { previewSelectAll(); return; }
    if (!editorView) return;
    editorView.dispatch({
        selection: { anchor: 0, head: editorView.state.doc.length }
    });
    editorView.focus();
}

// 在执行「文件 / 模式」类操作前，把预览编辑态的内容先提交到 Markdown
function commitActivePreviewEdit() {
    if (!isPreviewEditingActive()) return;
    const el = activeEditableEl;
    if (el) exitEditable(el);
}

// 预览区发起的 Markdown 改动统一走这里。
//
// CodeMirror 的 undo/redo 会 scrollIntoView 到 history 记录里的
// startSelection。预览编辑发生在用户已经滚到文档下方、而编辑区光标还停在
// 顶部时，如果直接 dispatch(changes)，history 会记录“顶部光标”，撤销就会
// 把整个窗口拽回顶部。这里先把撤销锚点放到实际修改位置，再恢复用户原来的
// 选区（用 addToHistory.of(false)，不污染撤销栈），撤销时就会停在改动处。
function dispatchPreviewMarkdownChange(change) {
    if (!editorView || !change) return;
    const doc = editorView.state.doc;
    const from = Math.max(0, Math.min(doc.length, change.from));
    const to = Math.max(from, Math.min(doc.length, change.to));
    const insert = change.insert == null ? '' : String(change.insert);
    const changeSet = editorView.state.changes({ from, to, insert });

    const savedSelection = editorView.state.selection;
    const needsAnchor = savedSelection.ranges.length !== 1 ||
        !savedSelection.main.empty ||
        savedSelection.main.head !== from;

    if (needsAnchor) {
        editorView.dispatch({
            selection: EditorSelection.cursor(from),
            annotations: [Transaction.addToHistory.of(false)],
        });
    }

    editorView.dispatch({
        changes: changeSet,
        annotations: [isolateHistory.of('full')],
    });

    if (needsAnchor) {
        let restored = savedSelection;
        try { restored = savedSelection.map(changeSet); } catch (e) { /* ignore */ }
        try {
            editorView.dispatch({
                selection: restored,
                annotations: [Transaction.addToHistory.of(false)],
            });
        } catch (e) { /* ignore */ }
    }
}

// 预览区表格工具（对齐 / 序号）修改 Markdown 后统一走这里，
// 避免绕过 CodeMirror 的历史与崩溃缓存。
function applyPreviewTableContent(newMd) {
    if (!editorView) return;
    const oldMd = getContent();
    if (newMd === oldMd) return;
    const change = computeMinimalChange(oldMd, newMd);
    syncingFromPreview = true;
    isSyncing = true;
    try {
        dispatchPreviewMarkdownChange(change);
    } finally {
        isSyncing = false;
        syncingFromPreview = false;
    }
    setDirty(true);
    updateStats();
    updatePreview();
    try {
        if (window.pywebview && window.pywebview.api) {
            window.pywebview.api.update_content(getContent());
        }
    } catch (e) { /* ignore */ }
}

// 工具栏 / 其它模块使用的预览编辑态接口
window.MKPreviewEdit = {
    isActive: isPreviewEditingActive,
    saveSelection: savePreviewSelection,
    restoreSelection: restorePreviewSelection,
    hasSelection: hasPreviewEditableSelection,
    getSelectionText: function () {
        try { return String(window.getSelection().toString() || ''); }
        catch (e) { return ''; }
    },
    format: previewFormat,
    inlineCode: previewInlineCode,
    insertLink: previewInsertLink,
    blockFormat: previewBlockFormat,
    clearFormat: function () { return previewFormat('clear'); },
    exec: previewExecCommand,
    selectAll: previewSelectAll,
    commit: commitActivePreviewEdit,
};

function startTableCellEdit(cell, e) {    if (!cell) return;
    if (cell.getAttribute('contenteditable') === 'true') return;

    if (activeEditableEl && activeEditableEl !== cell) {
        // exitEditable 会触发预览重渲染；先记下目标单元格的位置，
        // 重渲染后重新取新 DOM，避免继续编辑已经脱离文档的旧节点。
        const tableIndex = cell.getAttribute('data-md-table-index');
        const row = cell.getAttribute('data-md-row');
        const col = cell.getAttribute('data-md-col');
        exitEditable(activeEditableEl);
        if (tableIndex !== null && row !== null && col !== null) {
            cell = document.querySelector(
                '#preview [data-md-table-index="' + tableIndex +
                '"][data-md-row="' + row +
                '"][data-md-col="' + col + '"]');
        } else {
            cell = null;
        }
        if (!cell) return;
    }

    cell.setAttribute('contenteditable', 'true');
    cell.classList.add('preview-editing', 'table-cell-editing');
    activeEditableEl = cell;
    _previewSavedRange = null;

    // ★ v2.1.3：单元格内同样规范化 <ins>/<del>
    normalizePreviewFormatTags(cell);

    // ★ v2.1.3：表格单元格编辑同样立即标记为脏
    const onInput = () => {
        _editableHadInput = true;
        setDirty(true);
    };
    cell.addEventListener('input', onInput);
    cell.__mkInputHandler = onInput;

    cell.focus();

    if (document.caretRangeFromPoint) {
        const range = document.caretRangeFromPoint(e.clientX, e.clientY);
        if (range) {
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        }
    }

    if (previewTableTools) previewTableTools.show(cell);
}

function applyTableCellEdit(cell) {
    if (!cell || !cell.getAttribute) return;
    if (cell.getAttribute('data-md-editable') !== '1') return;
    if (!editorView) return;

    const oldText = cell.getAttribute('data-md-old-text') || '';
    const newText = cellToMarkdown(cell);
    if (newText === oldText) return;

    const tableEl = cell.closest('table');
    if (!tableEl) return;

    const rowIdx = parseInt(cell.getAttribute('data-md-row'), 10);
    const colIdx = parseInt(cell.getAttribute('data-md-col'), 10);
    if (!Number.isFinite(rowIdx) || !Number.isFinite(colIdx)) return;

    const tableStart = parseInt(tableEl.getAttribute('data-md-table-start'), 10);
    const tableEnd = parseInt(tableEl.getAttribute('data-md-table-end'), 10);
    if (!Number.isFinite(tableStart) || !Number.isFinite(tableEnd)) return;

    const md = getContent();
    if (tableStart < 0 || tableEnd > md.length || tableStart >= tableEnd) return;

    const tableSrc = md.slice(tableStart, tableEnd);
    const parsed = parseMarkdownTable(tableSrc);
    if (!parsed) {
        setStatus(T('表格解析失败，已放弃本次同步', '表格解析失败，已放弃本次同步'));
        return;
    }
    if (rowIdx >= parsed.rows.length || colIdx >= parsed.rows[rowIdx].length) {
        setStatus(T('表格单元格越界，已放弃本次同步', '表格单元格越界，已放弃本次同步'));
        return;
    }

    parsed.rows[rowIdx][colIdx] = newText;
    const newTableSrc = serializeMarkdownTable(parsed);
    if (newTableSrc === tableSrc) return;

    const newMd = md.slice(0, tableStart) + newTableSrc + md.slice(tableEnd);
    const change = computeMinimalChange(md, newMd);

    syncingFromPreview = true;
    isSyncing = true;
    dispatchPreviewMarkdownChange(change);
    isSyncing = false;
    syncingFromPreview = false;

    // 预览编辑绕过了 CodeMirror 的普通 update_content 路径，主动写入崩溃缓存
    try {
        if (window.pywebview && window.pywebview.api) {
            window.pywebview.api.update_content(getContent());
        }
    } catch (e) { /* ignore */ }

    setStatus(T('表格编辑已同步到 Markdown', '表格编辑已同步到 Markdown'));
}

function splitTableRow(line) {
    let s = String(line).trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);

    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\\' && i + 1 < s.length && s[i + 1] === '|') {
            cur += '|';
            i++;
        } else if (ch === '|') {
            cells.push(cur);
            cur = '';
        } else {
            cur += ch;
        }
    }
    cells.push(cur);
    return cells.map(c => c.trim());
}

function parseMarkdownTable(src) {
    const lines = String(src).split('\n').filter(l => l.trim() !== '');
    if (lines.length < 2) return null;

    const SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/;
    if (!SEP_RE.test(lines[1])) return null;

    const rows = [];
    for (let i = 0; i < lines.length; i++) {
        if (i === 1) continue;
        rows.push(splitTableRow(lines[i]));
    }

    return {
        rows: rows,
        sepLine: lines[1],
        hasLeadingPipe: /^\s*\|/.test(lines[0]),
        hasTrailingPipe: /\|\s*$/.test(lines[0]),
    };
}

function serializeMarkdownTable(parsed) {
    const out = [];
    for (let r = 0; r < parsed.rows.length; r++) {
        const row = parsed.rows[r];
        out.push('| ' + row.join(' | ') + ' |');
        if (r === 0) {
            out.push(parsed.sepLine.trim());
        }
    }
    return out.join('\n');
}

function escapePipeForTable(s) {
    let out = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '|' && (i === 0 || s[i - 1] !== '\\')) {
            out += '\\|';
        } else {
            out += ch;
        }
    }
    return out;
}

function cellToMarkdown(cell) {
    let md = window.domToMarkdown ? window.domToMarkdown(cell) : cell.textContent;
    md = String(md).replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
    md = escapePipeForTable(md);
    return md;
}

// ---------------- 预览跨段选复制 ----------------
// ★ v2.1.5：复制前还原代码块的行包裹，避免 text/html 落到其他应用
// 时「块级行 + 原始换行文本」叠加成多余空行。
function unwrapCodeLineWrappers(root) {
    if (!root || !root.querySelectorAll) return;

    root.querySelectorAll('.md-code-line').forEach(span => {
        const parent = span.parentNode;
        if (!parent) return;
        while (span.firstChild) {
            parent.insertBefore(span.firstChild, span);
        }
        parent.removeChild(span);
    });

    root.querySelectorAll('pre.md-code-wrap').forEach(pre => {
        pre.classList.remove('md-code-wrap');
        pre.removeAttribute('data-md-code-wrapped');
    });
}

function setupPreviewCopy() {
    previewEl.addEventListener('copy', (e) => {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || sel.isCollapsed) return;

        if (isInsideContentEditable(sel.anchorNode) ||
            isInsideContentEditable(sel.focusNode)) {
            return;
        }

        const range = sel.getRangeAt(0);
        if (!previewEl.contains(range.commonAncestorContainer) &&
            !previewEl.contains(sel.anchorNode)) {
            return;
        }

        try {
            const fragment = range.cloneContents();
            const wrap = document.createElement('div');
            wrap.appendChild(fragment);

            unwrapCodeLineWrappers(wrap);

            const md = fragmentToMarkdown(wrap);
            const plain = sel.toString();

            if (e.clipboardData) {
                if (md) {
                    e.clipboardData.setData('text/plain', md);
                } else {
                    e.clipboardData.setData('text/plain', plain);
                }
                e.clipboardData.setData('text/html', wrap.innerHTML);
                e.preventDefault();
                setStatus(T('已复制选中内容（Markdown 格式）', '已复制选中内容（Markdown 格式）'));
            }
        } catch (err) {
            console.warn('[preview copy]', err);
        }
    });
}

function isInsideContentEditable(node) {
    if (!node) return false;
    let el = node.nodeType === 1 ? node : node.parentElement;
    while (el) {
        if (el.getAttribute && el.getAttribute('contenteditable') === 'true') {
            return true;
        }
        el = el.parentElement;
    }
    return false;
}

// ★ v2.1.3：当前 DOM 选区起点节点（用于判断是否处于 contenteditable 内）
function getSelectionAnchorNode() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || !sel.rangeCount) return null;
    return sel.anchorNode;
}

function fragmentToMarkdown(node) {
    let out = '';
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.nodeType === 3) {
            out += child.nodeValue;
            continue;
        }
        if (child.nodeType !== 1) continue;

        const tag = child.tagName.toLowerCase();

        if (/^h[1-6]$/.test(tag)) {
            const level = parseInt(tag[1], 10);
            out += '#'.repeat(level) + ' ' +
                   (window.domToMarkdown ? window.domToMarkdown(child) : child.textContent) +
                   '\n\n';
        } else if (tag === 'p') {
            out += (window.domToMarkdown ? window.domToMarkdown(child) : child.textContent) + '\n\n';
        } else if (tag === 'br') {
            out += '\n';
        } else if (tag === 'hr') {
            out += '---\n\n';
        } else if (tag === 'ins' || tag === 'u') {
            const inner = fragmentToMarkdown(child);
            out += '<ins>' + inner + '</ins>';
        } else if (tag === 'ul' || tag === 'ol') {
            const ordered = (tag === 'ol');
            let idx = 1;
            for (const li of child.children) {
                if (li.tagName.toLowerCase() !== 'li') continue;

                let prefix;
                if (li.classList && li.classList.contains('task-list-item')) {
                    const cb = li.querySelector('.task-list-checkbox');
                    const checked = cb && cb.getAttribute('data-md-task-checked') === '1';
                    prefix = '- ' + (checked ? '[x] ' : '[ ] ');
                } else if (ordered) {
                    // ★ v2.1.7：优先使用 <li value> 恢复源码中的手动编号
                    const explicit = parseInt(li.getAttribute('value'), 10);
                    prefix = ((Number.isFinite(explicit) ? explicit : idx) + '. ');
                    idx++;
                } else {
                    prefix = '- ';
                }

                const clone = li.cloneNode(true);
                const cbClone = clone.querySelector('.task-list-checkbox');
                if (cbClone) cbClone.remove();
                const bulletClone = clone.querySelector('.task-list-bullet');
                if (bulletClone) bulletClone.remove();

                let liText;
                let nested = '';
                const nestedList = clone.querySelector(':scope > ul, :scope > ol');
                if (nestedList) {
                    const nestedClone = nestedList.cloneNode(true);
                    nestedList.remove();
                    liText = window.domToMarkdown
                        ? window.domToMarkdown(clone)
                        : clone.textContent;
                    nested = fragmentToMarkdown(nestedClone);
                } else {
                    liText = window.domToMarkdown
                        ? window.domToMarkdown(clone)
                        : clone.textContent;
                }

                out += prefix + liText.trim() + '\n';
                if (nested) {
                    out += nested.split('\n').filter(l => l).map(l => '  ' + l).join('\n') + '\n';
                }
            }
            out += '\n';
        } else if (tag === 'blockquote') {
            const inner = fragmentToMarkdown(child);
            const lines = inner.split('\n');
            out += lines.map(l => l ? '> ' + l : '>').join('\n') + '\n\n';
        } else if (tag === 'pre') {
            const codeEl = child.querySelector('code');
            const text = codeEl ? codeEl.textContent : child.textContent;
            let lang = '';
            if (codeEl && codeEl.className) {
                const m = /language-([\w-]+)/.exec(codeEl.className);
                if (m) lang = m[1];
            }
            out += '```' + lang + '\n' + text.replace(/\n$/, '') + '\n```\n\n';
        } else if (tag === 'table') {
            out += tableToMarkdown(child) + '\n\n';
        } else if (tag === 'details') {
            const summary = child.querySelector(':scope > summary');
            const title = summary
                ? summary.textContent.trim()
                : T('fold_expand', '展开');
            let body = '';
            for (const sub of child.childNodes) {
                if (sub === summary) continue;
                const tmp = document.createElement('div');
                tmp.appendChild(sub.cloneNode(true));
                body += fragmentToMarkdown(tmp);
            }
            out += '<details>\n<summary>' + title + '</summary>\n\n' +
                   body.trim() + '\n\n</details>\n\n';
        } else if (tag === 'div' && child.classList &&
                   (child.classList.contains('math-block') ||
                    child.querySelector('.math-block'))) {
            const mb = child.classList.contains('math-block')
                ? child : child.querySelector('.math-block');
            if (mb) {
                const annotation = mb.querySelector('annotation[encoding="application/x-tex"]');
                if (annotation) {
                    out += '\n\n$$' + annotation.textContent + '$$\n\n';
                } else {
                    const tex = mb.getAttribute('data-tex');
                    if (tex) {
                        try {
                            const decoded = decodeURIComponent(tex);
                            out += '\n\n$$\n' + decoded + '\n$$\n\n';
                        } catch (e2) { /* ignore */ }
                    }
                }
            }
        } else if (child.querySelector && child.querySelector('.katex-inline, .katex, .math-block')) {
            out += fragmentToMarkdown(child);
        } else {
            out += window.domToMarkdown
                ? window.domToMarkdown(child)
                : child.textContent;
        }
    }
    return out.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

function tableToMarkdown(table) {
    const rows = [];
    const trs = table.querySelectorAll('tr');
    for (const tr of trs) {
        const cells = [];
        const childEls = tr.children;
        for (let i = 0; i < childEls.length; i++) {
            const c = childEls[i];
            const txt = window.domToMarkdown
                ? window.domToMarkdown(c)
                : c.textContent;
            cells.push(String(txt).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim());
        }
        rows.push('| ' + cells.join(' | ') + ' |');
        if (rows.length === 1) {
            rows.push('| ' + cells.map(() => '---').join(' | ') + ' |');
        }
    }
    return rows.join('\n');
}

// ---------------- 状态栏路径点击 ----------------
function setupFilePathClick() {
    if (!filePathEl) return;
    filePathEl.addEventListener('click', async () => {
        const p = filePathEl.dataset.path || '';
        if (!p) {
            setStatus(T('当前文档尚未保存，无法定位所在位置', '当前文档尚未保存，无法定位所在位置'));
            return;
        }
        if (!(window.pywebview && window.pywebview.api &&
              window.pywebview.api.reveal_in_explorer)) {
            setStatus(T('文件管理器接口未就绪', '文件管理器接口未就绪'));
            return;
        }
        try {
            const r = await window.pywebview.api.reveal_in_explorer(p);
            if (r && !r.ok) setStatus(T('无法打开目录: ', '无法打开目录: ') + (r.error || ''));
        } catch (e) {
            setStatus(T('打开目录失败: ', '打开目录失败: ') + (e && e.message ? e.message : e));
        }
    });
}

function setFilePathDisplay(path, customText) {
    if (!filePathEl) return;
    if (path) {
        filePathEl.textContent = path;
        filePathEl.title = path;
        filePathEl.classList.remove('no-file');
        filePathEl.dataset.path = path;
        filePathEl.dataset.displayKind = 'path';
    } else {
        const txt = customText || T('untitled', '未命名');
        filePathEl.textContent = txt;
        filePathEl.title = txt;
        filePathEl.classList.add('no-file');
        filePathEl.dataset.path = '';
        filePathEl.dataset.displayKind = customText ? 'custom' : 'untitled';
    }
}

// ---------------- 全局键盘 ----------------
// ============================================================
//  ★ v2.2.2：格式快捷键
//
//  行内格式（加粗 / 斜体 / 下划线 / 删除线 / 行内代码 / 链接）：
//    只有选中文字时才生效；预览编辑态只作用于选中的文字。
//  段落格式（标题 / 正文 / 级别升降 / 列表 / 任务列表）：
//    直接作用于光标所在段落；预览编辑态作用于当前编辑块。
//
//  冲突取舍（以行业通用快捷键为准）：
//    - Ctrl+1~6 / Ctrl+0 让位给标题 / 正文；视图模式改为
//      Ctrl+Shift+1/2/3，缩放重置改为 Ctrl+Shift+0。
//    - Ctrl+Shift+] / [ 用于标题级别升降；列表改用 GitHub 的
//      Ctrl+Shift+7 / Ctrl+Shift+8，避免同一组合键两种含义。
//    - 删除线用 Ctrl+Shift+X（Ctrl+Shift+S 是通用的“另存为”）。
// ============================================================
function shortcutKeyId(e) {
    const code = e.code || '';
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (code === 'BracketLeft') return '[';
    if (code === 'BracketRight') return ']';

    // 没有 code（老 WebView / 合成事件）时按字符回退
    const shifted = {
        '!': '1', '@': '2', '#': '3', '$': '4', '%': '5',
        '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
        '{': '[', '}': ']', '+': '=', '_': '-', '~': '`', ':': ';',
    };
    const k = String(e.key || '');
    if (shifted[k]) return shifted[k];
    return k.toLowerCase();
}

function isTypingTarget(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = (node.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (node.isContentEditable) {
        if (node.closest && (node.closest('#editor') ||
            node.closest('.cm-editor') || node.closest('#preview'))) {
            return false;
        }
        return true;
    }
    return false;
}

function openPreviewLinkDialog() {
    if (!isPreviewEditingActive() || !hasPreviewEditableSelection()) {
        return false;
    }
    savePreviewSelection();
    if (window.Toolbar && typeof window.Toolbar.openLinkDialog === 'function') {
        window.Toolbar.openLinkDialog();
        return true;
    }
    return false;
}

function setupFormatShortcuts() {
    document.addEventListener('keydown', function (e) {
        if (e.defaultPrevented || e.isComposing) return;

        const mod = e.ctrlKey || e.metaKey;
        const altOnly = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
        if (!mod && !altOnly) return;
        // Ctrl+Alt 组合通常给输入法 / 系统，不拦截
        if (mod && e.altKey) return;

        const id = shortcutKeyId(e);

        const active = document.activeElement;
        const insideEditor = !!(active && active.closest &&
            (active.closest('#editor') || active.closest('.cm-editor')));
        const previewEditing = isPreviewEditingActive();

        // 查找栏 / 链接弹窗等输入框里不抢快捷键
        // （isTypingTarget 已排除 CodeMirror 与 #preview 内的 contenteditable）
        if (isTypingTarget(active)) return;

        function consume() {
            e.preventDefault();
            e.stopPropagation();
        }

        const editorHasSelection = !!(editorView &&
            !editorView.state.selection.main.empty);
        const previewHasSelection = previewEditing &&
            hasPreviewEditableSelection();

        // ---------- 行内格式 ----------
        const inlineKeys = {
            b: 'bold', i: 'italic', u: 'underline',
            k: 'link', e: 'inlineCode',
        };
        let fmt = null;
        if (mod && e.shiftKey && id === 'x') fmt = 'strike';
        else if (mod && !e.shiftKey && inlineKeys[id]) fmt = inlineKeys[id];

        if (fmt) {
            consume();

            if (insideEditor) {
                if (!editorHasSelection) {
                    // Ctrl+B 无选区时保持 v2.2.1 起的“开关目录”行为
                    if (fmt === 'bold') {
                        toggleToc();
                        return;
                    }
                    setStatus(T('format_need_selection',
                        '请先选中文字再使用格式快捷键'));
                    return;
                }
                if (window.Toolbar &&
                    typeof window.Toolbar.shortcutFormat === 'function') {
                    window.Toolbar.shortcutFormat(fmt);
                }
                return;
            }

            if (previewEditing) {
                if (!previewHasSelection) {
                    if (fmt === 'bold') {
                        toggleToc();
                        return;
                    }
                    setStatus(T('format_need_selection',
                        '请先选中文字再使用格式快捷键'));
                    return;
                }
                savePreviewSelection();
                if (fmt === 'inlineCode') previewInlineCode();
                else if (fmt === 'link') openPreviewLinkDialog();
                else previewFormat(fmt);
                return;
            }

            // 焦点不在编辑上下文：只有 Ctrl+B 保留“开关目录”
            if (fmt === 'bold') {
                toggleToc();
                return;
            }
            return;
        }

        // ---------- 段落格式 ----------
        let block = null;
        if (mod && !e.shiftKey && /^[1-6]$/.test(id)) {
            block = { action: 'heading', arg: Number(id) };
        } else if (mod && !e.shiftKey && id === '0') {
            block = { action: 'paragraph', arg: 0 };
        } else if (mod && e.shiftKey && id === ']') {
            block = { action: 'headingLevel', arg: -1 };
        } else if (mod && e.shiftKey && id === '[') {
            block = { action: 'headingLevel', arg: 1 };
        } else if (mod && e.shiftKey && id === '8') {
            block = { action: 'list', arg: 'ul' };
        } else if (mod && e.shiftKey && id === '7') {
            block = { action: 'list', arg: 'ol' };
        } else if (altOnly && id === 'c') {
            block = { action: 'list', arg: 'task' };
        }

        if (!block) return;
        if (!insideEditor && !previewEditing) return;

        consume();
        if (insideEditor) {
            if (window.Toolbar &&
                typeof window.Toolbar.shortcutBlock === 'function') {
                window.Toolbar.shortcutBlock(block.action, block.arg);
            }
        } else if (!previewBlockFormat(block.action, block.arg)) {
            // 无法转换时给出提示（例如代码块 / 表格单元格）
        }
    }, true);
}

function setupGlobalKeyboard() {
    // 帮助窗口（F1）：capture 阶段优先处理，避免被编辑器/预览编辑态吞掉
    document.addEventListener('keydown', (e) => {
        if (e.key === 'F1') {
            e.preventDefault();
            e.stopPropagation();
            onHelp();
        }
    }, true);
    // Ctrl+Alt+D 显示同步诊断（排查分屏同步用）
    document.addEventListener('keydown', (e) => {
        // 诊断入口已移到「关于」窗口（连续点击 MarkEase 标题 10 次）
    }, true);
    document.addEventListener('keydown', (e) => {
        if (e.defaultPrevented) return;
        const isCtrl = e.ctrlKey || e.metaKey;
        if (!isCtrl) return;

        const k = shortcutKeyId(e);

        // ★ v2.1.3：预览编辑态（contenteditable）的撤销 / 重做交给浏览器原生命令。
        //   ★ v2.2.2：Ctrl+I / Ctrl+U 已改由格式快捷键统一处理（选中文字才生效），
        //   这里只保留撤销 / 重做。
        const activeEl = document.activeElement;
        const inPreviewEditable = (node) => {
            if (!node || !previewEl) return false;
            if (!previewEl.contains(node)) return false;
            return isInsideContentEditable(node);
        };
        const editingInPreview =
            inPreviewEditable(activeEl) ||
            inPreviewEditable(getSelectionAnchorNode());
        if (editingInPreview && (k === 'z' || k === 'y')) {
            return;
        }

        const isUndo = (k === 'z' && !e.shiftKey);
        const isRedo = (k === 'y') || (k === 'z' && e.shiftKey);
        if (isUndo || isRedo) {
            if (activeEl && activeEl.closest &&
                (activeEl.closest('#editor') || activeEl.closest('.cm-editor'))) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            if (isUndo) onUndo(); else onRedo();
            return;
        }

        if (k === 'n' && !e.shiftKey) {
            e.preventDefault(); onNew(); return;
        }
        if (k === 'o' && !e.shiftKey) {
            e.preventDefault(); onOpen(); return;
        }
        if (k === 's') {
            e.preventDefault();
            if (e.shiftKey) onSaveAs(); else onSave();
            return;
        }
        if (k === 'q' && !e.shiftKey) {
            e.preventDefault(); onExit(); return;
        }
        if (k === 'w') {
            e.preventDefault();
            // ★ v2.1.3：与「退出」一致，先提交预览编辑内容
            onExit();
            return;
        }
        // ★ v2.2.2：视图模式与缩放重置改到 Ctrl+Shift+1/2/3、Ctrl+Shift+0，
        //   把 Ctrl+1~6 / Ctrl+0 让给行业通用的标题 / 正文字号快捷键。
        if (e.shiftKey) {
            if (k === '1') { e.preventDefault(); setMode('edit'); return; }
            if (k === '2') { e.preventDefault(); setMode('split'); return; }
            if (k === '3') { e.preventDefault(); setMode('preview'); return; }
            if (k === '0') { e.preventDefault(); zoomReset(); return; }
        }
        if (k === '=') { e.preventDefault(); zoomIn(); return; }
        if (k === '-') { e.preventDefault(); zoomOut(); return; }
        if (k === 'i' && e.shiftKey) {
            e.preventDefault(); onInsertImage(); return;
        }
        if (k === 'f' && !e.shiftKey) {
            e.preventDefault();
            if (window.FindBar) window.FindBar.open(false);
            return;
        }
        if (k === 'h' && !e.shiftKey) {
            e.preventDefault();
            if (window.FindBar) window.FindBar.open(true);
            return;
        }
    }, true);
}

// ---------------- 退出预览编辑 ----------------
function exitEditable(el) {
    if (!el) return;
    // ★ 防止重复退出（blur + mousedown 双重触发）
    if (el.getAttribute('contenteditable') !== 'true') return;
    // ★ v2.2.2：提交表格单元格时预览会重新渲染、节点被摘除，随后浏览器
    //   还会补发一次 blur；第二次退出会用旧节点的 data-md-table-start/end
    //   去改新文档，导致表格末尾被截断（例如 “可交互” 变成 “可 |交互”）。
    if (el.__mkExiting) return;
    el.__mkExiting = true;

    if (previewTableTools) previewTableTools.hide();
    if (previewListNumber) previewListNumber.hide();

    const tag = (el.tagName || '').toLowerCase();
    const isTableCell = (tag === 'td' || tag === 'th') &&
        el.getAttribute('data-md-table-index') != null;

    if (isTableCell) {
        const oldText = el.getAttribute('data-md-old-text') || '';
        const newText = cellToMarkdown(el);
        applyTableCellEdit(el);
        if (previewTableTools && oldText !== newText) {
            previewTableTools.autoAfterEdit(el, oldText, newText);
        }
    } else {
        el.querySelectorAll('[data-md-tmp-cedisabled="1"]').forEach(list => {
            list.removeAttribute('data-md-tmp-cedisabled');
            list.removeAttribute('contenteditable');
        });

        el.querySelectorAll('[data-md-ce-was-false="1"]').forEach(sub => {
            sub.removeAttribute('data-md-ce-was-false');
            sub.setAttribute('contenteditable', 'false');
        });
        applyPreviewEdit(el);
    }

    // ★ 清理 input 监听
    if (el.__mkInputHandler) {
        try { el.removeEventListener('input', el.__mkInputHandler); } catch (e) {}
        el.__mkInputHandler = null;
    }

    el.setAttribute('contenteditable', 'false');
    el.classList.remove('preview-editing', 'table-cell-editing');
    if (activeEditableEl === el) activeEditableEl = null;
    _previewSavedRange = null;
    updatePreview();
}

function computeMinimalChange(oldStr, newStr) {
    let start = 0;
    const oldLen = oldStr.length;
    const newLen = newStr.length;
    while (start < oldLen && start < newLen &&
           oldStr.charCodeAt(start) === newStr.charCodeAt(start)) {
        start++;
    }
    let oldEnd = oldLen;
    let newEnd = newLen;
    while (oldEnd > start && newEnd > start &&
           oldStr.charCodeAt(oldEnd - 1) === newStr.charCodeAt(newEnd - 1)) {
        oldEnd--;
        newEnd--;
    }
    return {
        from: start,
        to: oldEnd,
        insert: newStr.slice(start, newEnd)
    };
}

// ★ 新增：从 <pre> 中提取纯代码文本（保留换行，去掉尾部空行）
function extractPreText(pre) {
    let out = '';
    function walk(node) {
        if (node.nodeType === 3) {
            out += node.nodeValue;
        } else if (node.nodeType === 1) {
            const tag = node.tagName.toLowerCase();
            if (tag === 'br') {
                out += '\n';
            } else {
                const kids = node.childNodes;
                for (let i = 0; i < kids.length; i++) {
                    walk(kids[i]);
                }
            }
        }
    }
    walk(pre);
    return out.replace(/\n+$/, '');
}

// ★ 阶段 16-13：专门从 li 提取 inline 文本，跳过块级子元素
function extractLiInlineText(li) {
    let out = '';
    const nodes = li.childNodes;
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node.nodeType === 3) {
            // ★ 与 domToMarkdown 保持一致：&nbsp; 还原为普通空格
            out += node.nodeValue.replace(/\u00a0/g, ' ');
            continue;
        }
        if (node.nodeType !== 1) continue;

        const tag = node.tagName.toLowerCase();

        // 跳过所有块级元素（列表、引用、代码块、表格、标题、折叠块、章节）
        if (tag === 'ul' || tag === 'ol' ||
            tag === 'blockquote' || tag === 'pre' || tag === 'table' ||
            tag === 'section' || tag === 'article' || tag === 'figure' ||
            tag === 'details' || tag === 'summary' ||
            /^h[1-6]$/.test(tag)) {
            continue;
        }

        // ★ 修复现象 1：浏览器有时会把外层 li 的内容包进 <p> / <div>，
        //   此时需要递归进去，而不是直接跳过。
        if (tag === 'p' || tag === 'div') {
            out += extractLiInlineText(node);
            continue;
        }

        // inline 元素
        if (tag === 'br') {
            out += '\n';
        } else if (tag === 'img') {
            const src = node.getAttribute('src') || '';
            const width = node.getAttribute('width') || '';
            const height = node.getAttribute('height') || '';

            // ★ 与 domToMarkdown 一致：优先使用渲染时保存的原始 src / alt
            const mdSrc = node.getAttribute('data-md-src');
            const mdAlt = node.getAttribute('data-md-alt');
            const alt = mdAlt !== null ? mdAlt : (node.getAttribute('alt') || '');
            let realSrc = mdSrc || src;

            if (!mdSrc) {
                if (/^http:\/\/127\.0\.0\.1:\d+\/proxy\?url=/i.test(src)) {
                    try {
                        realSrc = decodeURIComponent(src.replace(
                            /^http:\/\/127\.0\.0\.1:\d+\/proxy\?url=/i, ''));
                    } catch (e) { /* 保留 */ }
                } else if (/^http:\/\/127\.0\.0\.1:\d+\/fs\//i.test(src)) {
                    try {
                        realSrc = decodeURIComponent(src.replace(
                            /^http:\/\/127\.0\.0\.1:\d+\/fs\//i, ''));
                    } catch (e) { /* 保留 */ }
                } else if (/^file:\/\//i.test(src)) {
                    try {
                        realSrc = decodeURIComponent(src.replace(
                            /^file:\/\/\/?/i, ''));
                    } catch (e) { /* 保留 */ }
                }
            }
            if (width || height) {
                // 带尺寸的图标图片：与 domToMarkdown 保持一致，输出内联 HTML
                let attrs = ' src="' + String(realSrc).replace(/"/g, '&quot;') + '"';
                if (alt || mdAlt !== null) {
                    attrs += ' alt="' + String(alt).replace(/"/g, '&quot;') + '"';
                }
                if (width) attrs += ' width="' + String(width).replace(/"/g, '&quot;') + '"';
                if (height) attrs += ' height="' + String(height).replace(/"/g, '&quot;') + '"';
                out += '<img' + attrs + '>';
            } else {
                if (/[\s()<>]/.test(realSrc) && !realSrc.startsWith('<')) {
                    realSrc = '<' + realSrc + '>';
                }
                out += '![' + alt + '](' + realSrc + ')';
            }
        } else if (tag === 'code') {
            if (node.textContent) out += '`' + node.textContent + '`';
        } else if (tag === 'strong' || tag === 'b') {
            const inner = extractLiInlineText(node);
            if (inner) out += '**' + inner + '**';
        } else if (tag === 'em' || tag === 'i') {
            const inner = extractLiInlineText(node);
            if (inner) out += '*' + inner + '*';
        } else if (tag === 'del' || tag === 's' || tag === 'strike') {
            const inner = extractLiInlineText(node);
            if (inner) out += '~~' + inner + '~~';
        } else if (tag === 'ins' || tag === 'u') {
            const inner = extractLiInlineText(node);
            if (inner) out += '<ins>' + inner + '</ins>';
        } else if (tag === 'a') {
            // ★ 图标链接也还原为 Markdown：[<img ...> 名称](地址)
            const href = node.getAttribute('href') || '';
            const txt = extractLiInlineText(node);
            if (!href) {
                out += txt;
            } else {
                const title = node.getAttribute('title');
                if (title) {
                    out += '[' + txt + '](' + href + ' "' + title + '")';
                } else {
                    out += '[' + txt + '](' + href + ')';
                }
            }
        } else if (tag === 'sup' && node.getAttribute('data-footnote-ref') === '1') {
            const idx = node.getAttribute('data-footnote-index') || '';
            out += '[^' + idx + ']';
        } else if (tag === 'span') {
            if (node.classList && (
                node.classList.contains('task-list-bullet') ||
                node.classList.contains('task-list-checkbox'))) {
                continue;
            }
            out += extractLiInlineText(node);
        } else {
            out += extractLiInlineText(node);
        }
    }
    return out;
}

// ★ v2.1.9：判断 li 是否任务列表项（渲染时先加复选框，稍后才加
//   task-list-item 类，所以两种标记都要认）
function isTaskListItemEl(el) {
    if (!el) return false;
    if (el.classList && el.classList.contains('task-list-item')) return true;
    if (!el.children) return false;
    for (let i = 0; i < el.children.length; i++) {
        const child = el.children[i];
        if (child.classList && child.classList.contains('task-list-checkbox')) {
            return true;
        }
    }
    return false;
}

// ★ v2.2.2：统一“预览编辑块 → Markdown”提取逻辑，
//   applyPreviewEdit 与标题/列表快捷键共用，避免两处规则不一致。
function extractEditableMarkdown(el) {
    if (!el || !el.getAttribute) return '';
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'li') {
        let text = extractLiInlineText(el).replace(/[\s\u200B\uFEFF]+$/g, '');
        // ★ v2.1.9 修复：任务列表项的可编辑区间从复选框后的空格开始
        //   （见 render.js markEditableBlocks），这里统一收敛为一个空格，
        //   否则每次加粗 / 取消格式都会把前缀空格再叠一层。
        if (isTaskListItemEl(el)) {
            text = text.replace(/^[ \t\u00A0]+/, '');
            if (text) text = ' ' + text;
        }
        return text;
    }
    if (tag === 'pre') return extractPreText(el);
    return window.domToMarkdown
        ? window.domToMarkdown(el)
        : (window.getEditableText ? window.getEditableText(el) : el.textContent);
}

function applyPreviewEdit(el) {
    if (!el || !el.getAttribute) return;
    const editable = el.getAttribute('data-md-editable');
    if (editable !== '1' && editable !== 'footnote') return;

    const startStr = el.getAttribute('data-md-start');
    const endStr = el.getAttribute('data-md-end');
    const oldText = el.getAttribute('data-md-old-text') || '';
    if (startStr == null || endStr == null) return;

    const start = parseInt(startStr, 10);
    const end = parseInt(endStr, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;

    const tag = (el.tagName || '').toLowerCase();
    const isLi = (tag === 'li');

    // ★ 提取 newText
    const newText = extractEditableMarkdown(el);

    // ★ 三重异常防护（仅 li，且放宽阈值）
    if (isLi) {
        // 防护 1：内容膨胀
        if (oldText && newText.length > oldText.length * 3 + 100) {
            setStatus(T('预览编辑异常（内容膨胀），已放弃本次同步', '预览编辑异常（内容膨胀），已放弃本次同步'));
            return;
        }
        // 防护 2：跨行污染（原本单行，现在跨行且行数过多）
        if (oldText.indexOf('\n') < 0 && newText.indexOf('\n') >= 0) {
            if (newText.split('\n').length > 3) {
                setStatus(T('预览编辑异常（跨行），已放弃本次同步', '预览编辑异常（跨行），已放弃本次同步'));
                return;
            }
        }
        // 防护 3：未输入任何内容时，若内容确实没变才跳过
        if (!_editableHadInput) {
            const oldNorm = String(oldText).replace(/\s+/g, '');
            const newNorm = String(newText).replace(/\s+/g, '');
            if (oldNorm === newNorm) return;
        }
    }

    if (start === end && !newText && !oldText) return;

    function stripWs(s) { return String(s).replace(/\s+/g, ''); }
    if (start !== end && stripWs(newText) === stripWs(oldText)) return;

    const md = getContent();

    if (start !== end) {
        if (md.slice(start, end) !== oldText) {
            setStatus(T('预览编辑与源文本已不一致，已放弃本次同步', '预览编辑与源文本已不一致，已放弃本次同步'));
            return;
        }
    } else {
        if (start < 0 || start > md.length) {
            setStatus(T('预览编辑位置越界，已放弃本次同步', '预览编辑位置越界，已放弃本次同步'));
            return;
        }
    }

    const newMd = md.slice(0, start) + newText + md.slice(end);
    if (newMd === md) return;
    const change = computeMinimalChange(md, newMd);

    syncingFromPreview = true;
    isSyncing = true;
    dispatchPreviewMarkdownChange(change);
    isSyncing = false;
    syncingFromPreview = false;

    // 预览编辑绕过了 CodeMirror 的普通 update_content 路径，主动写入崩溃缓存
    try {
        if (window.pywebview && window.pywebview.api) {
            window.pywebview.api.update_content(getContent());
        }
    } catch (e) { /* ignore */ }

    const newEnd = start + newText.length;
    el.setAttribute('data-md-old-text', newText);
    el.setAttribute('data-md-end', String(newEnd));

    updateStats();
    setStatus(T('预览编辑已同步到 Markdown', '预览编辑已同步到 Markdown'));
}

// ---------------- 文件 ----------------
async function onNew() {
    commitActivePreviewEdit();
    if (isDirty) {
        // 先把最新内容落盘，避免关闭提示期间崩溃丢内容
        try { await window.pywebview.api.flush_recovery_cache(); } catch (e) { /* ignore */ }
        // ★ 与关闭窗口一致：取消 / 不保存 / 保存
        const choice = await showUnsavedCloseDialog();

        if (choice === 'cancel') return;

        if (choice === 'discard') {
            try { await window.pywebview.api.clear_recovery_cache(); } catch (e) { /* ignore */ }
        }

        if (choice === 'save') {
            // 保存被取消、失败或只导出了 PDF 时，不新建文档
            let saved = false;
            try {
                saved = await onSave();
            } catch (e) {
                setStatus(T('保存失败: ', '保存失败: ') + (e && e.message ? e.message : e));
                saved = false;
            }
            if (!saved) return;
        }
    }

    // 新文档从空白开始，旧草稿不应继续保留
    try { await window.pywebview.api.clear_recovery_cache(); } catch (e) { /* ignore */ }

    currentFile = '';
    currentDocDir = '';
    syncGlobalFileState();

    setContent('');
    setFilePathDisplay('');
    setStatus(T('新建文档', '新建文档'));
    try { await window.pywebview.api.set_current_file(''); } catch (e) {}

    _openedOriginalContent = '';
    _openedFilePath = '';
    _forceSaveAsNextTime = false;
}

async function confirmReplaceCurrentDocument() {
    commitActivePreviewEdit();
    if (isDirty) {
        try { await window.pywebview.api.flush_recovery_cache(); } catch (e) { /* ignore */ }
        const choice = await showUnsavedCloseDialog();
        if (choice === 'cancel') return false;
        if (choice === 'save') {
            let saved = false;
            try {
                saved = await onSave();
            } catch (e) {
                setStatus(T('保存失败: ', '保存失败: ') + (e && e.message ? e.message : e));
                saved = false;
            }
            if (!saved) return false;
        }
    }
    return true;
}

function applyOpenedDocument(result) {
    currentFile = result.path || '';
    currentDocDir = result.doc_dir
        ? String(result.doc_dir)
        : (result.path ? result.path.replace(/[\\/][^\\/]+$/, '') : '');
    syncGlobalFileState();

    setContent(result.content);

    if (result.path) {
        setFilePathDisplay(result.path);
    } else if (result.source_pdf) {
        setFilePathDisplay('', T('imported_from_pdf', '（来自 PDF）'));
    } else {
        setFilePathDisplay('');
    }
    if (result.imported) {
        setStatus(T('已从 PDF 导入', '已从 PDF 导入'));
    } else {
        setStatus(T('已打开', '已打开'));
    }
    try { window.pywebview.api.set_current_file(currentFile || ''); } catch (e) { /* ignore */ }

    _openedOriginalContent = getContent();
    _openedFilePath = currentFile || '';
    _forceSaveAsNextTime = false;

    if (window.RecentFiles && window.RecentFiles.refresh) {
        window.RecentFiles.refresh();
    }
}

// ============================================================
//  ★ v2.2.2：原生文件对话框统一入口
//
//  WebView2 在点击事件栈里同步弹出 WinForms 文件对话框时，浏览器进程
//  偶尔会以 0xC0000005 崩溃。这里做三件事降低概率：
//    1) 同一时间只允许一个对话框，避免连点叠加；
//    2) 先把焦点从 WebView 移开，并让出两帧（+40ms）再调用；
//    3) 对话框返回后把焦点还给编辑区。
// ============================================================
let _nativeDialogBusy = false;
async function runNativeDialog(invoke) {
    if (_nativeDialogBusy) {
        setStatus(T('dialog_busy', '正在打开对话框，请稍候…'));
        return { ok: false, cancelled: true };
    }
    _nativeDialogBusy = true;
    try {
        const active = document.activeElement;
        if (active && typeof active.blur === 'function') {
            try { active.blur(); } catch (e) { /* ignore */ }
        }
        await new Promise(function (resolve) {
            let settled = false;
            function finish() {
                if (settled) return;
                settled = true;
                resolve();
            }
            requestAnimationFrame(function () {
                requestAnimationFrame(function () {
                    setTimeout(finish, 40);
                });
            });
            // 窗口最小化 / 页面不可见时 rAF 不会触发，兜底避免一直等待
            setTimeout(finish, 250);
        });
        return await invoke();
    } finally {
        _nativeDialogBusy = false;
        try { if (editorView) editorView.focus(); } catch (e) { /* ignore */ }
    }
}

async function onOpen() {
    if (!(await confirmReplaceCurrentDocument())) return;
    const result = await runNativeDialog(function () {
        return window.pywebview.api.open_file_dialog();
    });
    if (!result || !result.ok) {
        if (result && !result.cancelled) {
            setStatus(T('打开失败: ', '打开失败: ') + (result.error || ''));
        }
        return;
    }

    if (result.need_frontend_convert && result.html) {
        await _applyImportedHtmlResult(result, /* dirtyChecked */ false);
        if (window.RecentFiles && window.RecentFiles.refresh) {
            window.RecentFiles.refresh();
        }
        return;
    }

    applyOpenedDocument(result);
}

async function onOpenRecent(path) {
    if (!path) return;
    if (!(await confirmReplaceCurrentDocument())) return;
    let result = null;
    try {
        result = await window.pywebview.api.open_recent_file(path);
    } catch (e) {
        result = { ok: false, error: String(e && e.message ? e.message : e) };
    }
    if (!result || !result.ok) {
        const msg = result && result.error_key
            ? T(result.error_key, result.error || '')
            : (result && result.error ? result.error : '');
        setStatus(T('打开失败: ', '打开失败: ') + msg);
        if (window.RecentFiles && window.RecentFiles.refresh) {
            window.RecentFiles.refresh();
        }
        return;
    }
    applyOpenedDocument(result);
}

// ★ 返回 true 表示文档已写入 Markdown 文件；
//   取消保存 / 保存失败 / 只导出了 PDF 都返回 false（关闭流程会保持窗口打开）。
async function onSave() {
    commitActivePreviewEdit();
    if (_forceSaveAsNextTime) {
        _forceSaveAsNextTime = false;
        return await onSaveAs();
    }

    const result = !currentFile
        ? await runNativeDialog(function () {
            return window.pywebview.api.save_file(getContent());
        })
        : await window.pywebview.api.save_file(getContent());
    if (!result.ok) {
        if (!result.cancelled) setStatus(T('保存失败: ', '保存失败: ') + (result.error || ''));
        return false;
    }
    if (result.path && result.path.toLowerCase().endsWith('.pdf')) {
        currentFile = '';
        currentDocDir = '';
        syncGlobalFileState();
        setFilePathDisplay('', T('exported_pdf_label', '（已导出 PDF）'));
        setStatus(T('已导出 PDF：', '已导出 PDF：') + result.path);
        return false;
    }

    if (result.content != null && result.content !== getContent()) {
        currentFile = result.path;
        currentDocDir = result.path.replace(/[\\/][^\\/]+$/, '');
        syncGlobalFileState();
        setContent(result.content);
        setFilePathDisplay(result.path);
        setDirty(false);
        const mig = result.migrated_images || 0;
        if (mig > 0) {
            setStatus(T('saved_migrated',
                '已保存（迁移 {count} 张图片到 assets/）')
                .replace('{count}', String(mig)));
        } else {
            setStatus(T('已保存', '已保存'));
        }
        _openedOriginalContent = getContent();
        _openedFilePath = currentFile || '';
        try { await window.pywebview.api.set_current_file(currentFile || ''); } catch (e) {}
        return true;
    }

    currentFile = result.path;
    currentDocDir = result.path.replace(/[\\/][^\\/]+$/, '');
    syncGlobalFileState();
    setFilePathDisplay(result.path);
    setStatus(T('已保存', '已保存'));
    setDirty(false);
    _openedOriginalContent = getContent();
    _openedFilePath = currentFile || '';
    try { await window.pywebview.api.set_current_file(currentFile || ''); } catch (e) {}
    return true;
}

// ★ 返回 true 表示文档已写入 Markdown 文件（PDF 导出不算保存）。
async function onSaveAs() {
    commitActivePreviewEdit();
    const result = await runNativeDialog(function () {
        return window.pywebview.api.save_file_as(getContent());
    });
    if (!result.ok) {
        if (!result.cancelled) setStatus(T('保存失败: ', '保存失败: ') + (result.error || ''));
        return false;
    }
    if (result.path && result.path.toLowerCase().endsWith('.pdf')) {
        currentFile = '';
        currentDocDir = '';
        syncGlobalFileState();
        setFilePathDisplay('', T('exported_pdf_label', '（已导出 PDF）'));
        setStatus(T('已导出 PDF：', '已导出 PDF：') + result.path);
        return false;
    }

    if (result.content != null && result.content !== getContent()) {
        currentFile = result.path;
        currentDocDir = result.path.replace(/[\\/][^\\/]+$/, '');
        syncGlobalFileState();
        setContent(result.content);
        setFilePathDisplay(result.path);
        setDirty(false);
        const mig = result.migrated_images || 0;
        if (mig > 0) {
            setStatus(T('saved_as_migrated',
                '已另存为（迁移 {count} 张图片到 assets/）')
                .replace('{count}', String(mig)));
        } else {
            setStatus(T('已另存为', '已另存为'));
        }
        _openedOriginalContent = getContent();
        _openedFilePath = currentFile || '';
        _forceSaveAsNextTime = false;
        try { await window.pywebview.api.set_current_file(currentFile || ''); } catch (e) {}
        return true;
    }

    currentFile = result.path;
    currentDocDir = result.path.replace(/[\\/][^\\/]+$/, '');
    syncGlobalFileState();
    setFilePathDisplay(result.path);
    setStatus(T('已另存为', '已另存为'));
    setDirty(false);
    _openedOriginalContent = getContent();
    _openedFilePath = currentFile || '';
    _forceSaveAsNextTime = false;
    try { await window.pywebview.api.set_current_file(currentFile || ''); } catch (e) {}
    return true;
}

// ---------------- 插入图片 ----------------
async function onInsertImage() {
    // ★ v2.1.3：预览编辑态禁止插入图片等复杂操作
    if (isPreviewEditingActive()) {
        setStatus(T('请先结束预览编辑（点击空白处或按 Esc），再插入图片', '请先结束预览编辑（点击空白处或按 Esc），再插入图片'));
        return;
    }
    try {
        const result = await window.pywebview.api.open_image_picker();
        if (!result || !result.ok) {
            setStatus(T('打开图片选择器失败: ', '打开图片选择器失败: ') + ((result && result.error) || T('unknown_error', '未知错误')));
        } else {
            setStatus(T('请选择图片...', '请选择图片...'));
        }
    } catch (e) {
        setStatus(T('打开图片选择器异常: ', '打开图片选择器异常: ') + (e && e.message ? e.message : e));
    }
}

window.onImagePickerResult = function (payload) {
    if (!payload) return;
    // 图片浮动工具栏的“插入图片”用于替换当前图片
    if (window.__mkReplaceImageCallback) {
        const cb = window.__mkReplaceImageCallback;
        window.__mkReplaceImageCallback = null;
        try { bumpAssetVersion(); } catch (e) { /* ignore */ }
        try { cb(payload); } catch (e) { /* ignore */ }
        return;
    }
    // 选择器里也可能"替换"同名图片，同样要推进版本号
    bumpAssetVersion();
    if (typeof payload === 'string') {
        insertImageMarkdown_fromText(payload, false);
        return;
    }
    const md = payload.md || '';
    const unsaved = !!payload.unsaved;
    insertImageMarkdown_fromText(md, unsaved);
};

function insertImageMarkdown_fromText(mdText, unsaved) {
    if (!editorView || !mdText) return;
    const cursor = editorView.state.selection.main.head;
    const doc = editorView.state.doc.toString();
    let insert = mdText;
    const before = doc.slice(Math.max(0, cursor - 2), cursor);
    if (cursor > 0 && !/\n\s*$/.test(before)) {
        insert = '\n\n' + insert;
    }
    if (cursor < doc.length && !/^\s*\n/.test(doc.slice(cursor, cursor + 2))) {
        insert = insert + '\n\n';
    }
    editorView.dispatch({
        changes: { from: cursor, to: cursor, insert: insert },
        selection: { anchor: cursor + insert.length },
    });
    editorView.focus();
    updatePreview();
    setStatus(unsaved
        ? T('图片已插入（文档未保存，使用绝对路径）',
            '图片已插入（文档未保存，使用绝对路径）')
        : T('图片已插入', '图片已插入'));
}

// ---------------- PDF ----------------
async function onImportPdf() {
    commitActivePreviewEdit();
    setStatus(T('正在导入 PDF...', '正在导入 PDF...'));
    const result = await runNativeDialog(function () {
        return window.pywebview.api.import_pdf_dialog();
    });
    if (!result.ok) {
        if (!result.cancelled) setStatus(T('PDF 导入失败: ', 'PDF 导入失败: ') + (result.error || ''));
        return;
    }

    currentFile = '';
    currentDocDir = result.doc_dir
        ? String(result.doc_dir)
        : (result.source_pdf ? result.source_pdf.replace(/[\\/][^\\/]+$/, '') : '');
    syncGlobalFileState();

    setContent(result.content);
    setFilePathDisplay('', T('imported_from_pdf', '（来自 PDF）'));
    setStatus(T('PDF 导入完成', 'PDF 导入完成'));
    try { await window.pywebview.api.set_current_file(''); } catch (e) {}

    _openedOriginalContent = getContent();
    _openedFilePath = '';
    _forceSaveAsNextTime = false;
}

let _exportProgressTimer = null;
let _exporting = false;

function showExportProgress(label) {
    const box = document.getElementById('export-progress');
    if (!box) return;
    const text = box.querySelector('.ep-label');
    box.classList.remove('hidden', 'done');
    if (text) text.textContent = label ||
        T('export_progress_exporting', '正在导出...');
}

function finishExportProgress(label, autoHideMs) {
    const box = document.getElementById('export-progress');
    if (!box) return;
    const text = box.querySelector('.ep-label');
    box.classList.remove('hidden');
    box.classList.add('done');
    if (text) text.textContent = label ||
        T('export_progress_done', '导出完成');
    if (_exportProgressTimer) clearTimeout(_exportProgressTimer);
    _exportProgressTimer = setTimeout(() => {
        box.classList.add('hidden');
        box.classList.remove('done');
    }, autoHideMs || 4000);
}

function failExportProgress(label) {
    const box = document.getElementById('export-progress');
    if (!box) return;
    box.classList.add('hidden');
    box.classList.remove('done');
}

async function onExportPdf() {
    commitActivePreviewEdit();
    _exporting = true;
    showExportProgress(T('exporting_pdf', '正在导出 PDF...'));
    try {
        const result = await runNativeDialog(function () {
            return window.pywebview.api.export_pdf(getContent());
        });
        if (!result || !result.ok) {
            if (result && result.cancelled) {
                setStatus(T('ready', '就绪'));
            } else {
                setStatus(T('export_pdf_failed', 'PDF 导出失败') + ': ' +
                          ((result && result.error) || ''));
            }
            return;
        }
        finishExportProgress(T('export_pdf_done', 'PDF 导出完成'));
        // 状态栏只留一行：不显示文件路径
        let msg = T('export_pdf_success', 'PDF 导出成功');
        if (result.embedded) msg += T('pdf_embedded_suffix', '，已嵌入 Markdown 源');
        setStatus(msg);
    } catch (e) {
        setStatus(T('export_pdf_failed', 'PDF 导出失败') + ': ' + e);
    } finally {
        _exporting = false;
        if (!document.getElementById('export-progress')) return;
        // 取消/失败时进度条不应残留
        const box = document.getElementById('export-progress');
        if (box && !box.classList.contains('done')) failExportProgress();
    }
}

// ============================================================
//  HTML 导入 / 导出
// ============================================================

async function onExportHtml() {
    if (!editorView) return;

    commitActivePreviewEdit();
    _exporting = true;
    showExportProgress(T('exporting_html', '正在导出 HTML...'));

    try {
        updatePreview();

        await new Promise(r => requestAnimationFrame(r));
        await new Promise(r => requestAnimationFrame(r));

        const htmlFragment = previewEl ? previewEl.innerHTML : '';
        const markdown = getContent();

        const r = await runNativeDialog(function () {
            return window.pywebview.api.export_html({
                html: htmlFragment,
                markdown: markdown,
                title: currentFile
                    ? currentFile.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '')
                    : T('export_dialog_title', 'MarkEase 导出'),
                doc_dir: currentDocDir || '',
            });
        });

        if (!r || !r.ok) {
            if (r && r.cancelled) {
                setStatus(T('ready', '就绪'));
                failExportProgress();
                return;
            }
            setStatus(T('export_html_failed', '导出失败') + ': ' +
                      ((r && r.error) || T('unknown_error', '未知错误')));
            failExportProgress();
            return;
        }
        finishExportProgress(T('export_html_done', 'HTML 导出完成'));

        const stats = r.stats || {};
        let msg = T('export_html_success', 'HTML 导出成功');
        const details = [];
        if (stats.embedded) details.push(T('html_stats_embedded', '内嵌图片 {count}')
            .replace('{count}', String(stats.embedded)));
        if (stats.transcoded) details.push(T('html_stats_transcoded', '转码 {count}')
            .replace('{count}', String(stats.transcoded)));
        if (stats.compressed) details.push(T('html_stats_compressed', '压缩 {count}')
            .replace('{count}', String(stats.compressed)));
        if (stats.remote) details.push(T('html_stats_remote', '保留网络图 {count}')
            .replace('{count}', String(stats.remote)));
        if (details.length > 0) {
            msg += T('stats_wrapper', '（{details}）')
                .replace('{details}',
                    details.join(T('stats_separator', '，')));
        }
        setStatus(msg);
    } catch (e) {
        setStatus(T('export_html_failed', '导出失败') + ': ' +
                  (e && e.message ? e.message : e));
        console.error('[export html]', e);
    }
}

async function onImportHtml() {
    commitActivePreviewEdit();
    setStatus(T('importing_html', '正在导入 HTML...'));
    try {
        const r = await runNativeDialog(function () {
            return window.pywebview.api.import_html_dialog();
        });
        if (!r) {
            setStatus(T('ready', '就绪'));
            return;
        }
        if (!r.ok) {
            if (r.cancelled) {
                setStatus(T('ready', '就绪'));
                return;
            }
            setStatus(T('import_html_failed', '导入失败') + ': ' +
                      (r.error || T('unknown_error', '未知错误')));
            return;
        }

        await _applyImportedHtmlResult(r, /* dirtyChecked */ false);
    } catch (e) {
        setStatus(T('import_html_failed', '导入失败') + ': ' +
                  (e && e.message ? e.message : e));
        console.error('[import html]', e);
    }
}

async function _applyImportedHtmlResult(r, dirtyChecked) {
    if (!dirtyChecked && isDirty) {
        const ok = await showConfirm(
            T('unsaved_content_title', '未保存的内容'),
            T('unsaved_content_warning', '未保存的内容将丢失，继续？')
        );
        if (!ok) {
            setStatus(T('ready', '就绪'));
            return;
        }
    }

    let content = '';
    let sourceLabel = '';
    let docDir = '';

    if (r.source === 'markease' && r.content != null) {
        content = r.content;
        docDir = (r && r.doc_dir) ? String(r.doc_dir) : '';
        sourceLabel = T('import_html_success_roundtrip', 'HTML 导入完成（无损还原）');
    } else if (r.need_frontend_convert && r.html) {
        content = convertHtmlToMarkdown(r.html);
        docDir = (r && r.doc_dir) ? String(r.doc_dir) : '';

        if (docDir) {
            try {
                const fr = await window.pywebview.api.finalize_imported_html(
                    docDir, content);
                if (fr && fr.ok && fr.content != null) {
                    content = fr.content;
                    if (fr.migrated_images > 0) {
                        console.log('[html] data URL 图片落盘:', fr.migrated_images);
                    }
                }
            } catch (e) {
                console.warn('[html] finalize_imported_html failed', e);
            }
        }
        sourceLabel = T('import_html_success', 'HTML 导入完成');
    } else if (r.content != null) {
        content = r.content;
        docDir = (r && r.doc_dir) ? String(r.doc_dir) : '';
        sourceLabel = T('import_html_success', 'HTML 导入完成');
    }

    if (!content && content !== '') {
        setStatus(T('import_html_no_content', 'HTML 导入失败：无法提取内容'));
        return;
    }

    currentFile = '';
    currentDocDir = docDir;
    syncGlobalFileState();

    setContent(content);
    setFilePathDisplay('', T('imported_from_html', '（来自 HTML）'));
    setStatus(sourceLabel);
    try { await window.pywebview.api.set_current_file(''); } catch (e) {}

    _openedOriginalContent = getContent();
    _openedFilePath = '';
    _forceSaveAsNextTime = false;
}

// ---------------- HTML → Markdown 转换（第三方 HTML） ----------------
function convertHtmlToMarkdown(html) {
    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const body = doc.body;
        if (!body) return '';

        return htmlNodeToMarkdown(body).replace(/\n{3,}/g, '\n\n').trim();
    } catch (e) {
        console.error('[convertHtmlToMarkdown]', e);
        return '';
    }
}

function htmlNodeToMarkdown(node) {
    let out = '';
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
        out += htmlNodeOneToMarkdown(children[i]);
    }
    return out;
}

function extractKatexTex(node) {
    if (!node || !node.querySelector) return null;
    const ann = node.querySelector('annotation[encoding="application/x-tex"]');
    if (!ann) return null;
    return ann.textContent || '';
}

function htmlNodeOneToMarkdown(node) {
    if (node.nodeType === 3) {
        return node.nodeValue || '';
    }
    if (node.nodeType !== 1) return '';

    const tag = node.tagName.toLowerCase();

    if (node.classList &&
        (node.classList.contains('task-list-bullet') ||
         node.classList.contains('md-summary'))) {
        return '';
    }

    if (tag === 'script' || tag === 'style' || tag === 'noscript') {
        return '';
    }

    if (node.classList && node.classList.contains('math-block')) {
        const tex = extractKatexTex(node);
        if (tex != null && tex !== '') {
            return '\n\n$$' + tex + '$$\n\n';
        }
        const dataTex = node.getAttribute && node.getAttribute('data-tex');
        if (dataTex) {
            try {
                return '\n\n$$' + decodeURIComponent(dataTex) + '$$\n\n';
            } catch (e) { /* ignore */ }
        }
        return '';
    }
    if (node.classList && node.classList.contains('katex-display')) {
        const tex = extractKatexTex(node);
        if (tex != null && tex !== '') {
            return '\n\n$$' + tex + '$$\n\n';
        }
        return '';
    }
    if (node.classList && node.classList.contains('katex')) {
        const tex = extractKatexTex(node);
        if (tex != null && tex !== '') {
            return '$' + tex + '$';
        }
        return '';
    }
    if (node.classList &&
        (node.classList.contains('katex-mathml') ||
         node.classList.contains('katex-html'))) {
        return '';
    }

    if (/^h[1-6]$/.test(tag)) {
        const level = parseInt(tag[1], 10);
        const text = inlineChildrenToMarkdown(node).trim();
        return '#'.repeat(level) + ' ' + text + '\n\n';
    }

    if (tag === 'p') {
        const text = inlineChildrenToMarkdown(node).trim();
        if (!text) return '';
        return text + '\n\n';
    }

    if (tag === 'br') return '\n';

    if (tag === 'hr') return '\n---\n\n';

    if (tag === 'ul' || tag === 'ol') {
        return listToMarkdown(node, tag === 'ol', 0);
    }

    if (tag === 'blockquote') {
        const inner = htmlNodeToMarkdown(node);
        const lines = inner.split('\n');
        const quoted = lines.map(l => l ? '> ' + l : '>').join('\n');
        return quoted + '\n\n';
    }

    if (tag === 'pre') {
        const codeEl = node.querySelector('code');
        const text = codeEl ? (codeEl.textContent || '') : (node.textContent || '');
        let lang = '';
        if (codeEl) {
            const cls = codeEl.className || '';
            const m = /language-([\w-]+)/.exec(cls);
            if (m) lang = m[1];
        }
        return '```' + lang + '\n' + text.replace(/\n$/, '') + '\n```\n\n';
    }

    if (tag === 'code') {
        const text = node.textContent || '';
        if (!text) return '';
        return '`' + text + '`';
    }

    if (tag === 'table') {
        return tableToMarkdown(node) + '\n\n';
    }

    if (tag === 'img') {
        const src = node.getAttribute('src') || '';
        const alt = node.getAttribute('alt') || '';
        if (!src) return '';
        if (/[\s()<>]/.test(src) && !src.startsWith('<')) {
            return '![' + alt + '](<' + src + '>)';
        }
        return '![' + alt + '](' + src + ')';
    }

    if (tag === 'a') {
        const href = node.getAttribute('href') || '';
        const text = inlineChildrenToMarkdown(node);
        if (!href) return text;
        return '[' + text + '](' + href + ')';
    }

    if (tag === 'strong' || tag === 'b') {
        return '**' + inlineChildrenToMarkdown(node) + '**';
    }
    if (tag === 'em' || tag === 'i') {
        return '*' + inlineChildrenToMarkdown(node) + '*';
    }
    if (tag === 'del' || tag === 's' || tag === 'strike') {
        return '~~' + inlineChildrenToMarkdown(node) + '~~';
    }
    if (tag === 'ins' || tag === 'u') {
        return '<ins>' + inlineChildrenToMarkdown(node) + '</ins>';
    }

    if (tag === 'details') {
        const summary = node.querySelector(':scope > summary');
        const title = summary
            ? (summary.textContent || '').trim()
            : T('fold_expand', '展开');
        let body = '';
        for (const sub of node.childNodes) {
            if (sub === summary) continue;
            body += htmlNodeOneToMarkdown(sub);
        }
        return '<details>\n<summary>' + title + '</summary>\n\n' +
               body.trim() + '\n\n</details>\n\n';
    }

    if (tag === 'tr' || tag === 'td' || tag === 'th' ||
        tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
        return htmlNodeToMarkdown(node);
    }

    if (tag === 'div' || tag === 'section' || tag === 'article' ||
        tag === 'main' || tag === 'header' || tag === 'footer' ||
        tag === 'nav' || tag === 'aside' || tag === 'figure') {
        return htmlNodeToMarkdown(node);
    }

    return htmlNodeToMarkdown(node);
}

function inlineChildrenToMarkdown(node) {
    let out = '';
    for (const child of node.childNodes) {
        out += htmlNodeOneToMarkdown(child);
    }
    return out;
}

function listToMarkdown(listEl, ordered, depth) {
    let out = '';
    let idx = 1;
    const indent = '    '.repeat(depth);

    for (const li of listEl.children) {
        if (li.tagName.toLowerCase() !== 'li') continue;

        const checkbox = li.querySelector(':scope > .task-list-checkbox, :scope > input[type="checkbox"]');
        const isTask = !!checkbox ||
            (li.classList && li.classList.contains('task-list-item'));

        const clone = li.cloneNode(true);
        clone.querySelectorAll('.task-list-bullet, .task-list-checkbox').forEach(e => e.remove());
        const nestedLists = [];
        clone.querySelectorAll(':scope > ul, :scope > ol').forEach(n => {
            nestedLists.push(n);
            n.remove();
        });

        const text = inlineChildrenToMarkdown(clone).trim();
        let prefix;
        if (isTask) {
            const checked = checkbox &&
                (checkbox.getAttribute('data-md-task-checked') === '1' ||
                 checkbox.checked);
            prefix = '- [' + (checked ? 'x' : ' ') + '] ';
        } else if (ordered) {
            // ★ v2.1.7：优先使用 <li value> 恢复源码中的手动编号
            const explicit = parseInt(li.getAttribute('value'), 10);
            prefix = (Number.isFinite(explicit) ? explicit : idx) + '. ';
            idx++;
        } else {
            prefix = '- ';
        }

        out += indent + prefix + text + '\n';

        for (const nested of nestedLists) {
            const nTag = nested.tagName.toLowerCase();
            out += listToMarkdown(nested, nTag === 'ol', depth + 1);
        }
    }

    if (depth === 0) out += '\n';
    return out;
}

// ============================================================
//  通用消息弹窗
// ============================================================
function setupMessageModal() {
    const modal = document.getElementById('message-modal');
    if (!modal) return;
    const okBtn = document.getElementById('message-modal-ok');
    if (okBtn) {
        okBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        });
    }
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        }
    });
}

function showMessage(title, body) {
    const modal = document.getElementById('message-modal');
    if (!modal) return;
    const titleEl = document.getElementById('message-modal-title');
    const bodyEl = document.getElementById('message-modal-body');
    if (titleEl) titleEl.textContent = title || '';
    if (bodyEl) bodyEl.textContent = body || '';
    modal.style.display = '';
    modal.classList.remove('hidden');
}

function showConfirm(title, message, options) {
    options = options || {};
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'modal message-modal';
        modal.style.maxWidth = '440px';
        modal.style.width = '92%';

        const h3 = document.createElement('h3');
        h3.textContent = title || '';

        const p = document.createElement('p');
        p.className = 'message-modal-body';
        p.textContent = message || '';
        if ((message || '').indexOf('\n') >= 0) {
            p.style.whiteSpace = 'pre-wrap';
        }

        const actions = document.createElement('div');
        actions.className = 'modal-actions';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn-plain';
        cancelBtn.textContent = options.cancelText || T('cancel', '取消');

        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'btn-primary';
        okBtn.textContent = options.okText || T('confirm', '确定');

        actions.appendChild(cancelBtn);
        actions.appendChild(okBtn);
        modal.appendChild(h3);
        modal.appendChild(p);
        modal.appendChild(actions);
        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        let done = false;
        function finish(result) {
            if (done) return;
            done = true;
            document.removeEventListener('keydown', onKey, true);
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            resolve(result);
        }
        function onKey(e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finish(false);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                finish(true);
            }
        }

        cancelBtn.addEventListener('click', () => finish(false));
        okBtn.addEventListener('click', () => finish(true));
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) finish(false);
        });
        document.addEventListener('keydown', onKey, true);

        setTimeout(() => okBtn.focus(), 20);
    });
}

// 查找栏等普通 <script> 模块使用的确认框 / 模式切换入口
window.MKConfirm = showConfirm;
window.MKSetMode = setMode;

// ============================================================
//  关闭未保存文档：取消 / 不保存 / 保存
//    - 取消：关闭提示框，保持文档打开
//    - 不保存：不写入文件，直接关闭窗口
//    - 保存：保存成功后关闭窗口（从未保存过会先弹另存为）
// ============================================================
function showUnsavedCloseDialog() {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';
        // ★ 高于工具栏链接弹窗（z-index: 20000）等浮层，保证关闭提示始终可见
        overlay.style.zIndex = '30000';

        const modal = document.createElement('div');
        modal.className = 'modal message-modal';
        modal.style.maxWidth = '440px';
        modal.style.width = '92%';

        const h3 = document.createElement('h3');
        h3.textContent = T('unsaved_content_title', '未保存的内容');

        const p = document.createElement('p');
        p.className = 'message-modal-body';
        p.textContent = T('unsaved_message', '当前文档有未保存的修改，是否保存？');

        const actions = document.createElement('div');
        actions.className = 'modal-actions';

        function makeBtn(className, text) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = className;
            btn.textContent = text;
            return btn;
        }

        const cancelBtn = makeBtn('btn-plain', T('cancel', '取消'));
        const discardBtn = makeBtn('btn-plain', T('discard', '不保存'));
        const saveBtn = makeBtn('btn-primary', T('save', '保存'));

        actions.appendChild(cancelBtn);
        actions.appendChild(discardBtn);
        actions.appendChild(saveBtn);
        modal.appendChild(h3);
        modal.appendChild(p);
        modal.appendChild(actions);
        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        let done = false;
        function finish(result) {
            if (done) return;
            done = true;
            document.removeEventListener('keydown', onKey, true);
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            resolve(result);
        }
        function onKey(e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finish('cancel');
            } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                finish('save');
            }
        }

        cancelBtn.addEventListener('click', () => finish('cancel'));
        discardBtn.addEventListener('click', () => finish('discard'));
        saveBtn.addEventListener('click', () => finish('save'));
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) finish('cancel');
        });
        document.addEventListener('keydown', onKey, true);

        setTimeout(() => saveBtn.focus(), 20);
    });
}

// ============================================================
//  检查更新
// ============================================================
function setupUpdateModal() {
    const modal = document.getElementById('update-modal');
    if (!modal) return;

    const openBtn = document.getElementById('update-open');
    const laterBtn = document.getElementById('update-later');

    if (laterBtn) {
        laterBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        });
    }
    if (openBtn) {
        openBtn.addEventListener('click', () => {
            const url = modal.dataset.url || 'https://github.com/zbt00123/MarkEase/releases';
            if (window.pywebview && window.pywebview.api &&
                window.pywebview.api.open_external_url) {
                window.pywebview.api.open_external_url(url).catch(() => {});
            }
            modal.classList.add('hidden');
            modal.style.display = 'none';
        });
    }
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
            modal.classList.add('hidden');
            modal.style.display = 'none';
        }
    });
}

function renderUpdateNotes(notes, target) {
    if (!target) return;
    target.innerHTML = '';
    const text = String(notes || '').trim();
    if (!text) return;

    try {
        if (window.renderMarkdown) {
            window.renderMarkdown(text, { target: target, docDir: '' });
        } else {
            target.textContent = text;
        }
    } catch (e) {
        console.warn('[update] render notes failed', e);
        target.textContent = text;
    }
}

function showUpdateModal(info) {
    const modal = document.getElementById('update-modal');
    if (!modal) return;

    lastUpdateInfo = info;

    const titleEl = document.getElementById('update-modal-title');
    if (titleEl) titleEl.textContent = T('update_available_title', '发现新版本');

    const curEl = document.getElementById('update-current-version');
    const latestEl = document.getElementById('update-latest-version');
    if (curEl) curEl.textContent = 'v' + (info.current_version || '-');
    if (latestEl) latestEl.textContent = 'v' + (info.latest_version || '-');

    const notesEl = document.getElementById('update-notes');
    renderUpdateNotes(info.notes, notesEl);

    modal.dataset.url = info.html_url || 'https://github.com/zbt00123/MarkEase/releases';

    if (window.I18N && window.I18N.applyToDOM) {
        window.I18N.applyToDOM(modal);
    }
    if (titleEl) titleEl.textContent = T('update_available_title', '发现新版本');

    modal.style.display = '';
    modal.classList.remove('hidden');
}

async function onCheckUpdate(silent) {
    if (!silent) {
        setStatus(T('checking', '检查中...'));
    }

    try {
        const r = await window.pywebview.api.check_update(false);

        if (!r || !r.ok) {
            if (!silent) {
                setStatus(T('ready', '就绪'));
                showMessage(
                    T('update_error_title', '检查更新失败'),
                    T('update_error_message', '无法连接到 GitHub，请稍后重试。')
                );
            }
            return;
        }

        if (r.has_update) {
            showUpdateModal(r);
            if (!silent) setStatus(T('update_available_title', '发现新版本'));
        } else {
            if (!silent) {
                setStatus(T('ready', '就绪'));
                const msg = T('update_latest_message', '当前已是最新版本（v{version}）。')
                    .replace('{version}', r.current_version || '');
                showMessage(T('update_latest_title', '已是最新版本'), msg);
            }
        }
    } catch (e) {
        if (!silent) {
            setStatus(T('ready', '就绪'));
            showMessage(
                T('update_error_title', '检查更新失败'),
                T('update_error_message', '无法连接到 GitHub，请稍后重试。')
            );
            console.warn('[update] check failed', e);
        }
    }
}

function scheduleSilentUpdateCheck() {
    setTimeout(async () => {
        try {
            const r = await window.pywebview.api.maybe_check_update();
            if (!r) return;
            if (r.skipped) return;
            if (r.ok && r.has_update) {
                showUpdateModal(r);
            }
        } catch (e) {
            console.warn('[update] silent check failed', e);
        }
    }, 5000);
}

// ---------------- 主题 ----------------
async function loadSettings(preloaded) {
    let settings = preloaded;
    try {
        if (!settings) {
            settings = await window.pywebview.api.get_settings();
        }
        applyTheme(settings.theme || 'system');
        // 未打开文件时，状态栏文件名也按当前界面语言显示
        setFilePathDisplay('');
        // 每次启动固定 100%（不恢复上次的缩放比例）
        zoomLevel = 100;
    } catch (e) {
        console.warn('加载设置失败', e);
    }
}

function isDarkTheme(theme) {
    if (theme === 'dark') return true;
    if (theme === 'light') return false;
    return window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyTheme(theme) {
    const dark = isDarkTheme(theme);
    document.documentElement.classList.toggle('dark', dark);
    document.body.classList.toggle('dark', dark);
    reconfigureEditorTheme(dark);
    try {
        localStorage.setItem('markease_theme', theme);
    } catch (e) { /* ignore */ }

    try {
        if (window.pywebview && window.pywebview.api &&
            window.pywebview.api.notify_about_refresh) {
            window.pywebview.api.notify_about_refresh().catch(() => {});
        }
        if (window.pywebview && window.pywebview.api &&
            window.pywebview.api.notify_help_refresh) {
            window.pywebview.api.notify_help_refresh().catch(() => {});
        }
    } catch (e) { /* ignore */ }
}

function reconfigureEditorTheme(dark) {
    if (!editorView) return;
    const style = dark ? darkHighlight : lightHighlight;
    editorView.dispatch({
        effects: themeCompartment.reconfigure(syntaxHighlighting(style))
    });
}

function toggleTheme() {
    const isDark = document.body.classList.contains('dark');
    const newTheme = isDark ? 'light' : 'dark';
    applyTheme(newTheme);
    if (window.pywebview && window.pywebview.api) {
        window.pywebview.api.set_theme(newTheme);
    }
}

// ★ 关闭前的未保存确认（由后端 closing 事件触发）
//   v2.1.4：改为 取消 / 不保存 / 保存 三个按钮
let _closeDialogOpen = false;
window.onCloseRequested = async function () {
    if (_closeDialogOpen) return;
    _closeDialogOpen = true;
    try {
        // 先把最新内容落盘，避免关闭提示期间崩溃丢内容
        try { await window.pywebview.api.flush_recovery_cache(); } catch (e) { /* ignore */ }
        const choice = await showUnsavedCloseDialog();

        if (choice === 'cancel') return;

        if (choice === 'discard') {
            try { await window.pywebview.api.clear_recovery_cache(); } catch (e) { /* ignore */ }
            try {
                await window.pywebview.api.force_close();
            } catch (e) { /* ignore */ }
            return;
        }

        if (choice === 'save') {
            // 已保存过的文档直接保存；从未保存过会弹“另存为”。
            // 取消/失败/仅导出 PDF 时 onSave 返回 false → 保持窗口打开。
            let saved = false;
            try {
                saved = await onSave();
            } catch (e) {
                setStatus(T('保存失败: ', '保存失败: ') + (e && e.message ? e.message : e));
                saved = false;
            }
            if (!saved) return;
            try {
                await window.pywebview.api.force_close();
            } catch (e) { /* ignore */ }
        }
    } finally {
        _closeDialogOpen = false;
    }
};

function setStatus(text) {
    if (!_exporting) {
        const box = document.getElementById('export-progress');
        if (box && !box.classList.contains('hidden') && !box.classList.contains('done')) {
            box.classList.add('hidden');
            box.classList.remove('done');
        }
    } statusEl.textContent = text; }
