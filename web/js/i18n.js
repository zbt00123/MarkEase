// MarkEase 多语言模块（阶段 14）
//   ★ v2.1.2：FALLBACK 增加 logs 相关键
// 普通 script 加载，挂 window.I18N
(function (global) {
    'use strict';

    let _dict = {};
    let _lang = 'zh_CN';
    let _callbacks = [];
    let _ready = false;

    const FALLBACK = {
        file: '文件',
        new: '新建',
        open: '打开',
        save: '保存',
        save_as: '另存为',
        export_pdf: '导出为 PDF',
        exit: '退出',
        edit: '编辑',
        view: '查看',
        help: '帮助',
        undo: '撤销',
        redo: '重做',
        cut: '剪切',
        copy: '复制',
        paste: '粘贴',
        find: '查找',
        replace: '替换',
        find_no_match: '无匹配内容',
        find_first: '已经是第一个',
        find_last: '已经是最后一个',
        find_replaced_one: '已替换 1 处',
        find_replaced_one_hidden: '已替换 1 处（该处在预览中不可见）',
        find_replaced_hidden_suffix: '（其中 {hidden} 处在预览中不可见）',
        find_preview_invisible: '该处在预览中不可见',
        find_preview_unsupported: '当前环境不支持预览高亮，请更新 WebView 运行时',
        fuzzy: '模糊',
        fuzzy_search: '跨 Markdown 行内标记搜索（忽略 **、*、~~、反引号等）',
        find_exact_count: '精确 {count}',
        find_fuzzy_count: '模糊 {count}',
        find_fuzzy_hint: '检测到 {count} 处跨格式匹配；勾选「模糊」后可替换，或在编辑区手动修改。',
        find_fuzzy_replace_note: '模糊匹配替换时会连同格式标记一起替换。',
        find_fuzzy_replace_title: '替换跨格式匹配',
        find_fuzzy_replace_message: '将替换源码片段：\n{source}\n\n替换为：\n{replacement}\n\n格式标记会一并替换。',
        find_fuzzy_danger_warning: '警告：该片段包含链接地址、图片、HTML 标签或公式，替换会删除这些结构。',
        find_fuzzy_replace_all_title: '替换全部跨格式匹配',
        find_fuzzy_replace_all_message: '将替换 {count} 处模糊匹配，格式标记会一并替换。',
        find_fuzzy_danger_warning_all: '其中 {dangerous} 处包含链接地址、图片、HTML 标签或公式，替换会删除这些结构。',
        find_fuzzy_replace_done: '已替换 1 处模糊匹配',
        find_fuzzy_replace_all_done: '已替换 {count} 处（其中 {fuzzy} 处模糊匹配）。',
        find_fuzzy_not_replaced: '已替换 {exact} 处精确匹配；{fuzzy} 处模糊匹配未替换。',
        find_preview_fuzzy_blocked_title: '无法在预览中替换',
        find_preview_fuzzy_blocked_message: '这是跨格式的模糊匹配，当前未勾选「模糊」。请勾选「模糊」后替换，或切换到分屏手动修改。',
        find_switch_to_split: '切换到分屏',
        find_fuzzy_need_checkbox: '跨格式匹配需要勾选「模糊」后才能替换',
        edit_mode: '编辑模式',
        preview_mode: '预览模式',
        split_mode: '分屏模式',
        show_toc: '显示目录',
        close_toc: '关闭目录',
        zoom_in: '放大',
        zoom_out: '缩小',
        reset_zoom: '重置缩放',
        toggle_theme: '切换主题',
        theme: '主题',
        language: '语言',
        system: '跟随系统',
        light: '浅色',
        dark: '深色',
        about: '关于 MarkEase',
        check_update: '检查更新',

        // ★ v2.1.9：软件帮助窗口
        help_guide: '帮助',
        help_title: 'MarkEase 帮助',
        help_search_placeholder: '搜索帮助…',
        help_no_results: '没有匹配内容',
        help_loading: '正在加载帮助…',
        help_load_failed: '帮助加载失败',
        help_match_count: '{current} / {total}',
        help_prev: '上一个匹配',
        help_next: '下一个匹配',
        help_clear_search: '清除搜索',
        help_back_to_top: '回到顶部',
        help_applies_to: '适用版本',

        close: '关闭',
        cancel: '取消',
        discard: '不保存',
        later: '稍后',
        open_download_page: '打开发布页',
        update_notes: '更新内容',
        current_version: '当前版本',
        latest_version: '最新版本',
        update_available_title: '发现新版本',
        update_latest_title: '已是最新版本',
        update_error_title: '检查更新失败',
        update_error_message: '无法连接到 GitHub，请稍后重试。',
        update_latest_message: '当前已是最新版本（v{version}）。',
        format_painter: '格式刷',
        eraser: '橡皮擦',
        collapse: '折叠/展开',
        table: '插入表格',
        insert_link: '插入链接',
        insert_image: '插入图片',
        bold: '加粗',
        italic: '斜体',
        strikethrough: '删除线',
        clear_format: '清除格式',
        quote: '引用',
        inline_code: '行内代码',
        code_block: '代码块',
        unordered_list: '无序列表',
        ordered_list: '有序列表',
        task_list: '任务列表',
        heading: '标题',
        toolbar_more: '更多',
        heading_1: '一级标题',
        heading_2: '二级标题',
        heading_3: '三级标题',
        heading_4: '四级标题',
        heading_5: '五级标题',
        heading_6: '六级标题',
        toc_title: '目录',
        ready: '就绪',
        words: '字数',
        lines: '行数',
        ok: '确定',

        // ★ 关闭未保存文档提示
        unsaved_content_title: '未保存的内容',
        unsaved_message: '当前文档有未保存的修改，是否保存？',
        recovered_after_crash: '界面异常后已恢复编辑内容',

        // ★ v2.1.2：帮助菜单 - 日志
        logs: '日志',
        logs_opened: '已打开日志目录',
        logs_open_failed: '打开日志目录失败',
        logs_open_failed_title: '打开日志目录失败',
        logs_unavailable: '日志接口未就绪',

        // ★ v2.2.0：有序列表编号 / 折叠 / 表格对齐 / 通用提示
        list_number_title: '有序列表编号',
        list_number_auto: '自动编号',
        list_number_manual: '手动编号',
        list_number_button: '有序列表编号',
        fold_title_placeholder: '折叠标题',
        fold_content_placeholder: '(折叠内容)',
        fold_expand: '展开',
        table_align_title: '表格对齐',
        table_align_button: '表格对齐',
        table_align_default: '默认',
        table_align_left: '左对齐',
        table_align_center: '居中',
        table_align_right: '右对齐',
        table_number_title: '表格序号',
        table_number_button: '表格序号编号',
        table_insert_button: '插入行/列',
        table_insert_title: '插入行/列',
        table_insert_row_before: '在上一行前插入',
        table_insert_row_after: '在下一行后插入',
        table_insert_col_before: '在左侧插入列',
        table_insert_col_after: '在右侧插入列',
        image_resize_width: '拖动调整宽度',
        image_resize_height: '拖动调整高度',
        image_resize_proportional: '拖动等比缩放',
        image_toolbar_width: '宽',
        image_toolbar_height: '高',
        image_toolbar_title: '图片标题',
        image_toolbar_lock: '锁定宽高比',
        image_toolbar_unlock: '解除宽高比',
        image_toolbar_reset: '重置图片大小',
        image_toolbar_replace: '替换图片',
        image_toolbar_title_ph: '图片标题（可选）',
        help_context_copy: '复制',
        help_context_search_web: '在浏览器中搜索',
        help_context_find: '在帮助中查找',
        search_web: '搜索',
        recent_files: '最近打开',
        recent_empty: '（空）',
        recent_clear: '清除记录',
        preview_edit_unsupported: '预览编辑状态下不支持该操作，请先点击空白处结束编辑',
        format_need_selection: '请先选中文字再使用格式快捷键',
        dialog_busy: '正在打开对话框，请稍候…',
        footnote_content_placeholder: '脚注内容',
        footnote_inserted: '已插入脚注 {ref}',
        painter_footnote_removed: '格式刷：已删除脚注',
        painter_need_format: '格式刷：请先在带格式的文本上放置光标',
        painter_footnote_ref_removed: '格式刷：已删除脚注引用',
        eraser_footnote_removed: '橡皮擦：已删除脚注',
        eraser_no_format: '橡皮擦：当前选区无格式可清除',
        eraser_cleared: '橡皮擦：已清除格式',
        eraser_footnote_and_cleared: '橡皮擦：已删除脚注并清除格式',
        task_list_added: '已添加任务列表',
        task_list_removed: '已取消任务列表',
        link_url_required: '请输入网址',
        table_col_prefix: '列',
        heading_range: '（H1~H6）',
        open_new_file_confirm_title: '打开新文件',
        open_new_file_confirm_message: '当前文档有未保存的修改，仍要打开新文件吗？',
        confirm_open: '打开',
        unknown_error: '未知错误',
        select_cut_hint: '请先选中要剪切的文字',
        select_copy_hint: '请先选中要复制的文字',
        untitled: '未命名',
        exported_pdf_label: '（已导出 PDF）',
        dropped_file_label: '（拖入）',
        export_progress_exporting: '正在导出...',
        export_progress_done: '导出完成',
        export_dialog_title: 'MarkEase 导出',
        html_stats_embedded: '内嵌图片 {count}',
        html_stats_transcoded: '转码 {count}',
        html_stats_compressed: '压缩 {count}',
        html_stats_remote: '保留网络图 {count}',
        stats_wrapper: '（{details}）',
        stats_separator: '，',
        init_failed: '初始化失败',
        aria_footnote_back: '返回引用',
        aria_footnote: '脚注',
        math_error: '公式错误',
        image_load_failed: '图片加载失败',
        click_retry: '点击重试',
        image_load_failed_title: '图片加载失败：{url}（点击重试）',
        file_filter_markdown_open: 'Markdown 文件 (*.md;*.markdown)',
        file_filter_markdown_save: 'Markdown 文件 (*.md)',
        file_filter_pdf: 'PDF 文件 (*.pdf)',
        file_filter_html_open: 'HTML 文件 (*.html;*.htm)',
        file_filter_all: '所有文件 (*.*)',
        untitled_filename: '未命名.md',
        markdown_file_name: 'Markdown 文件',
        err_window_not_ready: '窗口未就绪',
        err_title_empty: '标题为空',
        err_main_api_not_ready: '主 Api 未就绪',
        err_icon_not_found: '未找到图标文件',
        err_asset_server_not_ready: 'asset server 未就绪',
        err_url_empty: 'URL 为空',
        err_empty_url: '空 URL',
        err_translation_not_found: '未找到翻译文件',
        err_help_doc_not_found: '未找到帮助文档',
        err_restart_unsupported: '当前平台不支持自动重启',
        err_path_empty: '路径为空',
        err_empty_path: '空路径',
        err_file_not_found: '文件不存在',
        err_file_not_found_prefix: '文件不存在：',
        err_picker_html_missing: '缺少 web/image_picker.html',
        err_not_markdown: '不是 Markdown 文件',
        err_unsupported_image_format: '不是支持的图片格式',
        err_empty_data: '空数据',
        err_unknown_operation: '未知操作',
        err_document_unsaved: '文档未保存',
        err_pdf_export_unavailable: '当前系统缺少 PDF 导出组件',
        err_pdf_no_text: 'PDF 无可提取文本',
        err_pdf_export_failed: '导出 PDF 失败',
        err_pdf_not_generated: '未生成 PDF 文件',
        err_no_content_export: '无内容可导出',
        err_pdf_parse_failed: 'PDF 解析失败',
        err_pdf_parse_failed_prefix: 'PDF 解析失败: ',
        err_data_convert_failed_prefix: '数据转换失败: ',
        err_base64_decode_failed_prefix: 'base64 解码失败: ',
        err_decoded_data_empty: '解码后数据为空',
        err_invalid_pdf: '文件不是有效的 PDF',
        err_html_parse_failed: 'HTML 解析失败',
        err_title_not_found: '页面中未找到标题',
        err_invalid_url: 'URL 格式无效',
        err_html_decode_failed: '无法解码 HTML 文件',
        err_registry_unsupported: '当前系统不支持注册表操作',
        err_dir_not_exist: '目录不存在',
        err_http_only: '仅支持 http/https 链接',
        err_url_no_host: 'URL 缺少主机名',
        err_pymupdf_missing: '未安装 PyMuPDF，请先运行: pip install PyMuPDF',
        err_image_too_large: '图片超过 {size}MB',
        err_pdf_too_large: 'PDF 超过 {size}MB',
        err_pdf_import_failed: 'PDF 导入失败',
        err_html_import_failed: 'HTML 导入失败',
        err_file_assoc_user_choice: '{ext} 已被用户在「设置 → 默认应用」里指定过，请手动改选 MarkEase 才能生效',
        starting_slow: '启动较慢，请稍候…',
        js_error_prefix: 'JS 错误: ',
        js_async_error_prefix: 'JS 异步错误: ',
        zoom_pick_level: '点击选择缩放级别',
        zoom_reset_100: '点击恢复 100%',
        help_search_aria: '搜索帮助',
        help_toc_aria: '帮助目录',
        help_image_preview: '图片预览',
        opened_with_encoding: '已打开（编码: {encoding}）',
        opening_pdf_size: '正在解析 PDF（{size} KB）...',
        opened_with_path: '已打开：{path}',
        saved_migrated: '已保存（迁移 {count} 张图片到 assets/）',
        saved_as_migrated: '已另存为（迁移 {count} 张图片到 assets/）',
        footnote_ref_not_found: '未找到脚注 [^{key}] 的引用',
        footnote_back_done: '已回到脚注 [^{key}] 引用位置',
        footnote_def_not_found: '未找到脚注 [^{key}] 的定义',
        footnote_jump_done: '已跳转到脚注 [^{key}]',
        import_html_no_content: 'HTML 导入失败：无法提取内容',
        crash_recovered_notice: '已从上次异常退出中恢复未保存内容，请确认后保存。',
    };

    function normalizeLang(lang) {
        if (!lang) return 'zh_CN';
        const s = String(lang).trim().replace('-', '_');
        const low = s.toLowerCase();

        if (low === 'system') return 'system';

        const map = {
            zh_cn: 'zh_CN',
            zh_hans: 'zh_CN',
            zh_sg: 'zh_CN',
            zh_tw: 'zh_TW',
            zh_hk: 'zh_TW',
            zh_hant: 'zh_TW',
            en: 'en_US',
            en_us: 'en_US',
            en_gb: 'en_US',
            ja: 'ja_JP',
            ja_jp: 'ja_JP',
            ko: 'ko_KR',
            ko_kr: 'ko_KR',
        };
        if (map[low]) return map[low];

        if (low.startsWith('zh')) return 'zh_CN';
        if (low.startsWith('en')) return 'en_US';
        if (low.startsWith('ja')) return 'ja_JP';
        if (low.startsWith('ko')) return 'ko_KR';
        return 'zh_CN';
    }

    function detectSystemLang() {
        const nav = global.navigator || {};
        const raw = nav.language || nav.userLanguage || 'zh-CN';
        return normalizeLang(raw);
    }

    async function ensureApi() {
        if (global.pywebview && global.pywebview.api) return global.pywebview.api;
        await new Promise(resolve => {
            global.addEventListener('pywebviewready', resolve, { once: true });
        });
        return global.pywebview.api;
    }

    async function loadDict(lang) {
        const api = await ensureApi();
        if (!api || !api.get_translations) {
            _dict = Object.assign({}, FALLBACK);
            return;
        }
        try {
            const r = await api.get_translations(lang);
            if (r && r.ok && r.dict) {
                _dict = Object.assign({}, FALLBACK, r.dict);
                _lang = r.lang || lang;
            } else {
                _dict = Object.assign({}, FALLBACK);
            }
        } catch (e) {
            console.warn('[i18n] load failed', e);
            _dict = Object.assign({}, FALLBACK);
        }
    }

    async function init(lang) {
        const requested = normalizeLang(lang || 'system');
        const realLang = requested === 'system' ? detectSystemLang() : requested;
        _lang = realLang;
        await loadDict(realLang);
        applyToDOM(document);
        _ready = true;
        return _lang;
    }

    function t(key, vars) {
        let s = _dict[key];
        if (s == null) s = FALLBACK[key];
        if (s == null) s = key;
        if (vars && typeof s === 'string') {
            Object.keys(vars).forEach(k => {
                s = s.split('{' + k + '}').join(String(vars[k]));
            });
        }
        return s;
    }

    function applyToDOM(root) {
        const scope = root || document;

        scope.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (!key) return;
            el.textContent = t(key);
        });

        scope.querySelectorAll('[data-i18n-title]').forEach(el => {
            const key = el.getAttribute('data-i18n-title');
            if (!key) return;
            el.setAttribute('title', t(key));
        });

        scope.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (!key) return;
            el.setAttribute('placeholder', t(key));
        });

        scope.querySelectorAll('[data-i18n-tooltip]').forEach(el => {
            const key = el.getAttribute('data-i18n-tooltip');
            if (!key) return;
            el.setAttribute('data-tooltip', t(key));
        });

        scope.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
            const key = el.getAttribute('data-i18n-aria-label');
            if (!key) return;
            el.setAttribute('aria-label', t(key));
        });
    }

    async function setLanguage(lang) {
        const requested = normalizeLang(lang || 'system');
        const realLang = requested === 'system' ? detectSystemLang() : requested;
        _lang = realLang;
        await loadDict(realLang);

        try {
            const api = await ensureApi();
            if (api && api.set_language) {
                await api.set_language(requested);
            }
        } catch (e) {
            console.warn('[i18n] set_language failed', e);
        }

        applyToDOM(document);
        _callbacks.forEach(cb => {
            try { cb(_lang); } catch (e) { console.warn('[i18n] callback', e); }
        });
        return _lang;
    }

    function onChange(cb) {
        if (typeof cb === 'function') _callbacks.push(cb);
    }

    function getLanguage() {
        return _lang;
    }

    function isReady() {
        return _ready;
    }

    global.I18N = {
        init,
        t,
        setLanguage,
        getLanguage,
        applyToDOM,
        onChange,
        normalizeLang,
        isReady,
    };
})(window);