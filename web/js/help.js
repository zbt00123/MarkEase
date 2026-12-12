// MarkEase Help window (v2.1.9)
// 左侧目录固定不可关闭；右侧内容；搜索：目录过滤 + 全文高亮 + 上下跳转。
(function () {
    'use strict';

    let api = null;
    let baseUrl = '';
    let docLang = 'zh_CN';
    let headings = [];
    let tocLinks = [];
    let hits = [];
    let hitIndex = -1;
    let searchTerm = '';
    let searchTimer = null;
    let activeId = '';
    let scrollRaf = 0;
    let scrollRequest = 0;

    const $ = (id) => document.getElementById(id);

    let contentEl = null;
    let contentWrap = null;
    let tocEl = null;
    let tocEmptyEl = null;
    let searchInput = null;
    let searchCount = null;
    let searchStatus = null;
    let backTop = null;
    let lightbox = null;
    let lightboxImg = null;

    function T(key, fallback) {
        try {
            if (window.I18N && typeof window.I18N.t === 'function') {
                const value = window.I18N.t(key);
                if (value && value !== key) return value;
            }
        } catch (e) { /* ignore */ }
        return fallback || key;
    }

    function ensureApi() {
        if (window.pywebview && window.pywebview.api) {
            return Promise.resolve(window.pywebview.api);
        }
        return new Promise((resolve) => {
            window.addEventListener('pywebviewready', () => {
                resolve(window.pywebview && window.pywebview.api);
            }, { once: true });
        });
    }

    async function getSettings() {
        try {
            return await api.get_settings() || {};
        } catch (e) {
            console.warn('[help] get_settings failed', e);
            return {};
        }
    }

    function isDarkTheme(theme) {
        if (theme === 'dark') return true;
        if (theme === 'light') return false;
        return !!(window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches);
    }

    function applyTheme(settings) {
        const dark = isDarkTheme((settings && settings.theme) || 'system');
        document.documentElement.classList.toggle('dark', dark);
        document.body.classList.toggle('dark', dark);
    }

    async function initI18n(settings) {
        if (!window.I18N) return;
        const choice = (settings && settings.language) || 'system';
        try {
            await window.I18N.init(choice);
            window.I18N.applyToDOM(document);
        } catch (e) {
            console.warn('[help] i18n init failed', e);
        }
    }

    function applyLanguageAttributes() {
        let lang = 'zh-CN';
        try {
            const code = window.I18N && window.I18N.getLanguage
                ? window.I18N.getLanguage() : 'zh_CN';
            const map = {
                zh_CN: 'zh-CN', zh_TW: 'zh-TW',
                en_US: 'en', ja_JP: 'ja', ko_KR: 'ko',
            };
            lang = map[code] || 'zh-CN';
        } catch (e) { /* ignore */ }
        document.documentElement.setAttribute('lang', lang);
    }

    async function updateChromeText() {
        const title = T('help_title', 'MarkEase 帮助');
        document.title = title;
        const titleEl = $('help-title');
        if (titleEl) titleEl.textContent = title;

        const tocTitle = $('help-toc-title');
        if (tocTitle) tocTitle.textContent = T('toc_title', '目录');

        if (api && api.set_window_title) {
            try { await api.set_window_title(title); } catch (e) { /* ignore */ }
        }
        applyLanguageAttributes();
    }

    // 与「关于」窗口使用同一个应用图标（AboutApi.get_icon_url）
    async function loadIcon() {
        if (!api || typeof api.get_icon_url !== 'function') return;
        try {
            const result = await api.get_icon_url();
            if (!result || !result.ok || !result.url) return;
            const img = $('help-logo-img');
            const wrap = $('help-logo');
            const fallback = $('help-logo-fallback');
            if (!img || !wrap) return;
            img.onload = () => {
                img.style.display = 'block';
                wrap.classList.add('has-icon');
                if (fallback) fallback.style.display = 'none';
            };
            img.onerror = () => {
                img.style.display = 'none';
                wrap.classList.remove('has-icon');
                if (fallback) fallback.style.display = '';
            };
            img.src = result.url;
        } catch (e) {
            console.warn('[help] loadIcon failed', e);
        }
    }

    function showLoading() {
        if (!contentEl) return;
        contentEl.innerHTML = '';
        const p = document.createElement('p');
        p.className = 'help-loading';
        p.textContent = T('help_loading', '正在加载帮助…');
        contentEl.appendChild(p);
        if (searchCount) searchCount.textContent = '';
        if (searchStatus) searchStatus.textContent = '';
        if (tocEl) tocEl.innerHTML = '';
        if (tocEmptyEl) tocEmptyEl.classList.add('hidden');
        headings = [];
        tocLinks = [];
    }

    function showError(message) {
        if (!contentEl) return;
        contentEl.innerHTML = '';
        const p = document.createElement('p');
        p.className = 'help-error';
        p.textContent = T('help_load_failed', '帮助加载失败') +
            (message ? '：' + message : '');
        contentEl.appendChild(p);
        if (searchCount) searchCount.textContent = '';
        if (searchStatus) searchStatus.textContent = '';
        if (tocEl) tocEl.innerHTML = '';
        if (tocEmptyEl) tocEmptyEl.classList.add('hidden');
        headings = [];
        tocLinks = [];
    }

    function rewriteImages() {
        if (!contentEl) return;
        contentEl.querySelectorAll('img').forEach((img) => {
            let src = img.getAttribute('src') || '';
            if (!src) return;
            if (!/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(src)) {
                src = src.replace(/^\.\//, '');
                if (baseUrl) {
                    img.setAttribute('src', baseUrl + src);
                }
            }
            img.setAttribute('loading', 'eager');
            img.addEventListener('error', () => {
                img.classList.add('help-img-broken');
                img.setAttribute('title', img.getAttribute('alt') || '');
            });
        });
    }

    function slugify(text, used) {
        let base = String(text || '')
            .trim()
            .toLowerCase()
            .replace(/[\s\u3000]+/g, '-')
            .replace(/[^\w\u0080-\uFFFF-]+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');
        if (!base) base = 'section';
        let id = base;
        let n = 2;
        while (used[id] || document.getElementById(id)) {
            id = base + '-' + n++;
        }
        used[id] = true;
        return id;
    }

    function addHeadingIds() {
        headings = [];
        if (!contentEl) return;
        const used = {};
        contentEl.querySelectorAll('h2, h3, h4').forEach((el) => {
            const text = (el.textContent || '').trim();
            let id = el.getAttribute('id');
            if (!id) {
                id = slugify(text, used);
                el.setAttribute('id', id);
            } else {
                used[id] = true;
            }
            const level = ({ H2: 2, H3: 3, H4: 4 })[el.tagName] || 3;
            headings.push({ id, text, level, el });
        });
    }

    function buildToc() {
        if (!tocEl) return;
        tocEl.innerHTML = '';
        tocLinks = [];
        headings.forEach((heading) => {
            const link = document.createElement('a');
            link.className = 'help-toc-link level-' + heading.level;
            link.textContent = heading.text;
            link.setAttribute('href', '#' + heading.id);
            link.setAttribute('data-target', heading.id);
            link.setAttribute('title', heading.text);
            link.addEventListener('click', (e) => {
                e.preventDefault();
                scrollToHeading(heading.id);
            });
            tocEl.appendChild(link);
            tocLinks.push({ link, heading });
        });
        if (tocEmptyEl) tocEmptyEl.classList.add('hidden');
        updateActiveFromScroll();
    }

    function scrollToHeading(id, smooth) {
        if (!contentEl || !contentWrap) return;
        const el = document.getElementById(id);
        if (!el) return;

        // 首次打开帮助时图片可能仍在解码，目录点击后目标高度会变化。
        // 这里先立即定位，再在图片加载完成后校正一次，避免第一次点击
        // 停在上一节（例如点“九、隐私”却停在 5.14）。
        scrollRequest += 1;
        const token = scrollRequest;
        const targetTop = () => {
            const current = document.getElementById(id);
            if (!current) return null;
            return Math.max(0,
                current.getBoundingClientRect().top -
                contentWrap.getBoundingClientRect().top +
                contentWrap.scrollTop - 16);
        };
        const top = targetTop();
        if (top == null) return;
        contentWrap.scrollTop = top;
        setActive(id, false);

        const correct = () => {
            if (token !== scrollRequest) return;
            const next = targetTop();
            if (next == null) return;
            if (Math.abs(contentWrap.scrollTop - next) > 3) {
                contentWrap.scrollTop = next;
            }
            setActive(id, false);
        };

        const images = Array.from(contentEl.querySelectorAll('img'));
        const pending = images.filter(img => !img.complete);
        if (pending.length) {
            let left = pending.length;
            const done = () => {
                left -= 1;
                if (left <= 0) setTimeout(correct, 0);
            };
            pending.forEach(img => {
                img.addEventListener('load', done, { once: true });
                img.addEventListener('error', done, { once: true });
            });
            setTimeout(correct, 700);
        } else {
            setTimeout(correct, 60);
        }
    }

    function setActive(id, scrollToc) {
        if (!id || id === activeId) return;
        activeId = id;
        tocLinks.forEach(({ link, heading }) => {
            const on = heading.id === id;
            link.classList.toggle('active', on);
            if (on && scrollToc !== false) {
                try {
                    link.scrollIntoView({ block: 'nearest' });
                } catch (e) { /* ignore */ }
            }
        });
    }

    function updateActiveFromScroll() {
        if (!contentWrap || !headings.length) return;
        const wrapTop = contentWrap.getBoundingClientRect().top;
        const y = contentWrap.scrollTop + 96;
        let current = headings[0].id;
        for (const heading of headings) {
            const top = heading.el.getBoundingClientRect().top - wrapTop +
                contentWrap.scrollTop;
            if (top <= y) current = heading.id;
            else break;
        }
        setActive(current, true);
    }

    function updateBackTop() {
        if (!contentWrap || !backTop) return;
        backTop.classList.toggle('show', contentWrap.scrollTop > 480);
    }

    function onScroll() {
        if (scrollRaf) return;
        scrollRaf = window.requestAnimationFrame(() => {
            scrollRaf = 0;
            updateActiveFromScroll();
            updateBackTop();
        });
    }

    function wireLinks() {
        if (!contentEl || contentEl.__helpLinksWired) return;
        contentEl.__helpLinksWired = true;
        contentEl.addEventListener('click', (e) => {
            const img = e.target.closest && e.target.closest('img');
            if (img) {
                e.preventDefault();
                openLightbox(img.getAttribute('src') || '',
                    img.getAttribute('alt') || '');
                return;
            }
            const link = e.target.closest && e.target.closest('a');
            if (!link) return;
            const href = link.getAttribute('href') || '';
            if (!href) return;
            if (href.charAt(0) === '#') {
                e.preventDefault();
                scrollToHeading(href.slice(1));
                return;
            }
            e.preventDefault();
            if (api && api.open_external_url) {
                api.open_external_url(href).catch(() => {});
            }
        });
    }

    function highlightCode() {
        if (!contentEl || typeof hljs === 'undefined') return;
        contentEl.querySelectorAll('pre code').forEach((block) => {
            try {
                if (block.dataset.highlighted === 'yes') return;
                hljs.highlightElement(block);
            } catch (e) { /* ignore */ }
        });
    }

    // ★ v2.2.2：帮助里的快捷键符号（⌘ ⇧ ⌥ ⌃）单独包一层，
    // 用符号字体渲染。否则等宽字体缺字时 ⇧ 会回退到很小的字形。
    function decorateShortcutSymbols() {
        if (!contentEl) return;
        const SYMS = '⌘⇧⌥⌃';
        contentEl.querySelectorAll('code').forEach(function (code) {
            if (code.closest('pre')) return;
            const text = code.textContent || '';
            let hasSym = false;
            for (let i = 0; i < text.length; i++) {
                if (SYMS.indexOf(text.charAt(i)) >= 0) { hasSym = true; break; }
            }
            if (!hasSym) return;
            const frag = document.createDocumentFragment();
            for (let i = 0; i < text.length; i++) {
                const ch = text.charAt(i);
                if (SYMS.indexOf(ch) >= 0) {
                    const span = document.createElement('span');
                    span.className = 'help-key-sym';
                    span.textContent = ch;
                    frag.appendChild(span);
                } else {
                    frag.appendChild(document.createTextNode(ch));
                }
            }
            code.textContent = '';
            code.appendChild(frag);
        });
    }

    function renderMarkdown(markdown) {
        if (!contentEl) return;
        let html = '';
        if (window.marked && typeof window.marked.parse === 'function') {
            if (typeof window.marked.setOptions === 'function') {
                window.marked.setOptions({
                    gfm: true,
                    breaks: true,
                    headerIds: false,
                    mangle: false,
                });
            }
            html = window.marked.parse(String(markdown || ''));
        } else {
            html = String(markdown || '');
        }
        contentEl.innerHTML = html;
        decorateShortcutSymbols();
        rewriteImages();
        addHeadingIds();
        buildToc();
        wireLinks();
        highlightCode();
        searchTerm = '';
        hits = [];
        hitIndex = -1;
        activeId = '';
        scrollRequest += 1;
        if (searchInput) searchInput.value = '';
        if (searchCount) searchCount.textContent = '';
        if (searchStatus) searchStatus.textContent = '';
        if (tocEmptyEl) tocEmptyEl.classList.add('hidden');
        updateBackTop();
        updateActiveFromScroll();
    }

    async function loadDoc() {
        showLoading();
        let result = null;
        try {
            result = await api.get_help_doc(null);
        } catch (e) {
            showError(e && e.message ? e.message : String(e));
            return;
        }
        if (!result || !result.ok) {
            showError((result && result.error) || '');
            return;
        }
        baseUrl = result.base_url || '';
        docLang = result.lang || 'zh_CN';
        renderMarkdown(result.markdown || '');
    }

    // ---------------- 搜索 ----------------
    function clearHighlights() {
        if (!contentEl) return;
        const marks = contentEl.querySelectorAll('mark.help-hit');
        marks.forEach((mark) => {
            const parent = mark.parentNode;
            if (!parent) return;
            while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
            parent.removeChild(mark);
            parent.normalize();
        });
    }

    function highlightTerm(term) {
        if (!contentEl || !term) return [];
        const needle = term.toLocaleLowerCase();
        const walker = document.createTreeWalker(
            contentEl,
            NodeFilter.SHOW_TEXT,
            {
                acceptNode(node) {
                    const parent = node.parentNode;
                    if (!parent) return NodeFilter.FILTER_REJECT;
                    const tag = parent.nodeName;
                    if (tag === 'SCRIPT' || tag === 'STYLE' ||
                        tag === 'NOSCRIPT' || tag === 'MARK' ||
                        tag === 'TEXTAREA') {
                        return NodeFilter.FILTER_REJECT;
                    }
                    if (!node.nodeValue ||
                        !node.nodeValue.toLocaleLowerCase().includes(needle)) {
                        return NodeFilter.FILTER_REJECT;
                    }
                    return NodeFilter.FILTER_ACCEPT;
                },
            }
        );
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);

        nodes.forEach((node) => {
            const text = node.nodeValue;
            const lower = text.toLocaleLowerCase();
            let index = lower.indexOf(needle);
            if (index < 0) return;
            const fragment = document.createDocumentFragment();
            let pos = 0;
            while (index >= 0) {
                if (index > pos) {
                    fragment.appendChild(
                        document.createTextNode(text.slice(pos, index)));
                }
                const mark = document.createElement('mark');
                mark.className = 'help-hit';
                mark.textContent = text.slice(index, index + term.length);
                fragment.appendChild(mark);
                pos = index + term.length;
                index = lower.indexOf(needle, pos);
            }
            if (pos < text.length) {
                fragment.appendChild(document.createTextNode(text.slice(pos)));
            }
            node.parentNode.replaceChild(fragment, node);
        });
        return Array.from(contentEl.querySelectorAll('mark.help-hit'));
    }

    function filterToc(term) {
        if (!tocLinks.length) {
            if (tocEmptyEl) {
                tocEmptyEl.textContent = T('help_no_results', '没有匹配内容');
                tocEmptyEl.classList.toggle('hidden', !term);
            }
            return 0;
        }
        const needle = (term || '').toLocaleLowerCase();
        let visible = 0;
        tocLinks.forEach(({ link, heading }) => {
            const on = !needle ||
                heading.text.toLocaleLowerCase().includes(needle);
            link.classList.toggle('hidden', !on);
            if (on) visible += 1;
        });
        if (tocEmptyEl) {
            tocEmptyEl.textContent = T('help_no_results', '没有匹配内容');
            tocEmptyEl.classList.toggle('hidden', !(needle && visible === 0));
        }
        return visible;
    }

    function updateSearchCounter() {
        if (!searchCount) return;
        if (!searchTerm || !hits.length) {
            searchCount.textContent = '';
            return;
        }
        const tpl = T('help_match_count', '{current} / {total}');
        searchCount.textContent = tpl
            .replace('{current}', String(hitIndex + 1))
            .replace('{total}', String(hits.length));
    }

    function updateSearchStatus() {
        if (!searchStatus) return;
        if (!searchTerm) {
            searchStatus.textContent = '';
            return;
        }
        if (!hits.length) {
            searchStatus.textContent = T('help_no_results', '没有匹配内容');
        } else {
            searchStatus.textContent = '';
        }
    }

    function goToHit(index) {
        if (!hits.length) {
            updateSearchCounter();
            return;
        }
        hitIndex = ((index % hits.length) + hits.length) % hits.length;
        hits.forEach((mark, i) => {
            mark.classList.toggle('current', i === hitIndex);
        });
        const mark = hits[hitIndex];
        const top = mark.getBoundingClientRect().top -
            contentWrap.getBoundingClientRect().top +
            contentWrap.scrollTop - Math.max(80, contentWrap.clientHeight * 0.32);
        contentWrap.scrollTo({
            top: Math.max(0, top),
            behavior: 'smooth',
        });
        updateSearchCounter();
    }

    function runSearch(raw) {
        const term = String(raw == null ? '' : raw).trim();
        searchTerm = term;
        clearHighlights();
        hits = [];
        hitIndex = -1;

        if (!term) {
            filterToc('');
            if (tocEmptyEl) tocEmptyEl.classList.add('hidden');
            updateSearchCounter();
            updateSearchStatus();
            return;
        }

        filterToc(term);
        hits = highlightTerm(term);
        if (hits.length) {
            hitIndex = 0;
            hits[0].classList.add('current');
            if (tocEmptyEl) tocEmptyEl.classList.add('hidden');
            goToHit(0);
        }
        updateSearchStatus();
        updateSearchCounter();
    }

    function scheduleSearch() {
        if (!searchInput) return;
        const value = searchInput.value;
        if (searchTimer) window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => {
            searchTimer = null;
            runSearch(value);
        }, 120);
    }

    function clearSearch() {
        if (searchInput) searchInput.value = '';
        if (searchTimer) {
            window.clearTimeout(searchTimer);
            searchTimer = null;
        }
        runSearch('');
        if (searchInput) searchInput.focus();
    }

    function setupSearch() {
        searchInput = $('help-search-input');
        searchCount = $('help-search-count');
        searchStatus = $('help-search-status');
        if (!searchInput) return;

        searchInput.addEventListener('input', scheduleSearch);
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                if (!hits.length) {
                    runSearch(searchInput.value);
                    return;
                }
                goToHit(e.shiftKey ? hitIndex - 1 : hitIndex + 1);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                clearSearch();
            }
        });

        const prev = $('help-search-prev');
        const next = $('help-search-next');
        const clear = $('help-search-clear');
        if (prev) prev.addEventListener('click', () => goToHit(hitIndex - 1));
        if (next) next.addEventListener('click', () => goToHit(hitIndex + 1));
        if (clear) clear.addEventListener('click', clearSearch);

        document.addEventListener('keydown', (e) => {
            const isSearchKey = (e.ctrlKey || e.metaKey) &&
                (e.key || '').toLowerCase() === 'f';
            if (isSearchKey) {
                e.preventDefault();
                searchInput.focus();
                searchInput.select();
                return;
            }
            if (e.key === '/' && document.activeElement !== searchInput &&
                !isEditable(document.activeElement)) {
                e.preventDefault();
                searchInput.focus();
            }
        });
    }

    function isEditable(el) {
        if (!el) return false;
        const tag = (el.tagName || '').toLowerCase();
        return tag === 'input' || tag === 'textarea' || el.isContentEditable;
    }

    // ---------------- 图片灯箱 ----------------
    function openLightbox(src, alt) {
        if (!lightbox || !lightboxImg || !src) return;
        lightboxImg.setAttribute('src', src);
        lightboxImg.setAttribute('alt', alt || '');
        lightbox.classList.remove('hidden');
    }

    function closeLightbox() {
        if (!lightbox) return;
        lightbox.classList.add('hidden');
        if (lightboxImg) lightboxImg.removeAttribute('src');
    }

    function setupLightbox() {
        lightbox = $('help-lightbox');
        lightboxImg = $('help-lightbox-img');
        if (lightbox) {
            lightbox.addEventListener('click', (e) => {
                if (e.target === lightbox || e.target === lightboxImg) {
                    closeLightbox();
                }
            });
        }
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && lightbox &&
                !lightbox.classList.contains('hidden')) {
                e.preventDefault();
                closeLightbox();
            }
        });
    }

    // ---------------- 初始化 / 刷新 ----------------
    async function refreshFromMain() {
        try {
            const settings = await getSettings();
            applyTheme(settings);
            await initI18n(settings);
            await updateChromeText();
            await loadIcon();
            await loadDoc();
        } catch (e) {
            console.warn('[help] refresh failed', e);
        }
    }

    function setupContextMenu() {
        let menu = null;

        function close() {
            if (menu && menu.parentNode) menu.parentNode.removeChild(menu);
            menu = null;
        }

        function makeButton(text, disabled, handler) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = text;
            btn.disabled = !!disabled;
            if (!disabled) {
                btn.addEventListener('click', function (e) {
                    e.preventDefault();
                    e.stopPropagation();
                    try { handler(); } finally { close(); }
                });
            }
            return btn;
        }

        function show(x, y, text) {
            close();
            menu = document.createElement('div');
            menu.className = 'help-context-menu';
            menu.setAttribute('role', 'menu');

            menu.appendChild(makeButton(
                T('help_context_copy', '复制'), !text, function () {
                    try {
                        const ta = document.createElement('textarea');
                        ta.value = text;
                        ta.style.position = 'fixed';
                        ta.style.left = '-9999px';
                        ta.style.top = '0';
                        document.body.appendChild(ta);
                        ta.select();
                        document.execCommand('copy');
                        document.body.removeChild(ta);
                    } catch (e) { /* ignore */ }
                }));
            menu.appendChild(makeButton(
                T('help_context_search_web', '在浏览器中搜索'), !text, function () {
                    try { api.open_search(text); } catch (e) { /* ignore */ }
                }));
            menu.appendChild(makeButton(
                T('help_context_find', '在帮助中查找'), !text, function () {
                    if (!searchInput) return;
                    searchInput.value = text;
                    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
                    searchInput.focus();
                }));

            document.body.appendChild(menu);
            const rect = menu.getBoundingClientRect();
            let left = x;
            let top = y;
            if (left + rect.width > window.innerWidth - 8) {
                left = window.innerWidth - rect.width - 8;
            }
            if (top + rect.height > window.innerHeight - 8) {
                top = window.innerHeight - rect.height - 8;
            }
            menu.style.left = Math.max(8, left) + 'px';
            menu.style.top = Math.max(8, top) + 'px';
        }

        document.addEventListener('contextmenu', function (e) {
            if (!contentEl || !contentEl.contains(e.target)) return;
            const text = String(window.getSelection().toString() || '').trim();
            e.preventDefault();
            if (!text) { close(); return; }
            show(e.clientX, e.clientY, text);
        });

        document.addEventListener('mousedown', function (e) {
            if (menu && !menu.contains(e.target)) close();
        }, true);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') close();
        }, true);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
    }

    async function init() {
        contentEl = $('help-content');
        contentWrap = $('help-content-wrap');
        tocEl = $('help-toc');
        tocEmptyEl = $('help-toc-empty');
        backTop = $('help-back-top');

        api = await ensureApi();
        if (!api) {
            showError('pywebview API unavailable');
            return;
        }

        const settings = await getSettings();
        applyTheme(settings);
        await initI18n(settings);
        await updateChromeText();
        await loadIcon();

        setupSearch();
        setupContextMenu();
        setupLightbox();
        wireLinks();

        if (contentWrap) contentWrap.addEventListener('scroll', onScroll, { passive: true });
        if (backTop) {
            backTop.addEventListener('click', () => {
                contentWrap.scrollTo({ top: 0, behavior: 'smooth' });
            });
        }

        window.__refreshFromMain = refreshFromMain;
        await loadDoc();
    }

    init().catch((e) => {
        console.error('[help] init failed', e);
        showError(e && e.message ? e.message : String(e));
    });
})();
