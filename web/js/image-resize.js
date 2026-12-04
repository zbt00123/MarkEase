// ============================================================
//  MarkEase 预览图片缩放（v2.2.0）
//  单击图片显示右 / 下 / 右下三个锚点，拖动后写回 Markdown。
// ============================================================
(function () {
    'use strict';

    let previewEl = null;
    let scrollEl = null;
    let getContent = null;
    let applyContent = null;
    let currentImg = null;
    let selection = null;
    let handles = {};
    let guides = {};
    let drag = null;
    let outsideBound = false;
    let editorView = null;
    let toolbar = null;
    let toolbarToken = null;
    let toolbarImg = null;
    let toolbarMode = '';
    let toolbarIndex = -1;
    let toolbarAspect = 1;
    let linkActive = true;
    let dirtyWidth = false;
    let dirtyHeight = false;
    let dirtyTitle = false;
    let keepToolbar = false;
    const REPLACE_ICON =
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" ' +
        'stroke="currentColor" stroke-width="1.5" aria-hidden="true">' +
        '<rect x="2" y="3" width="12" height="10" rx="1.5"/>' +
        '<circle cx="5.5" cy="6.5" r="1"/>' +
        '<path d="M2 11l3.5-3 3 2.5L11.5 8l2.5 3"/></svg>';

    function T(key, fallback) {
        try {
            if (window.I18N && typeof window.I18N.t === 'function') {
                const value = window.I18N.t(key);
                if (value && value !== key) return value;
            }
        } catch (e) { /* ignore */ }
        return fallback || key;
    }

    function escAttr(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function attrValue(tag, name) {
        const re = new RegExp('\\b' + name +
            '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
        const m = re.exec(tag);
        if (!m) return '';
        return m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] || ''));
    }

    function hasAttr(tag, name) {
        return new RegExp('\\b' + name + '\\s*=', 'i').test(tag);
    }

    function maskCode(text) {
        const lines = String(text).split('\n');
        let inFence = false;
        let fenceChar = '';
        let fenceLen = 0;
        const out = [];
        for (const line of lines) {
            const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
            if (inFence) {
                if (fm && fm[1][0] === fenceChar && fm[1].length >= fenceLen) {
                    inFence = false;
                }
                out.push(' '.repeat(line.length));
                continue;
            }
            if (fm) {
                inFence = true;
                fenceChar = fm[1][0];
                fenceLen = fm[1].length;
                out.push(' '.repeat(line.length));
                continue;
            }
            out.push(line.replace(/(`+)([\s\S]*?)\1/g,
                function (m) { return ' '.repeat(m.length); }));
        }
        return out.join('\n');
    }

    function scanImages(md) {
        const source = String(md || '');
        const masked = maskCode(source);
        const sourceLines = source.split('\n');
        const maskedLines = masked.split('\n');
        const tokens = [];
        let offset = 0;
        for (let li = 0; li < maskedLines.length; li++) {
            const line = maskedLines[li];
            const original = sourceLines[li] || '';
            const found = [];
            const mdRe = /!\[([^\]]*)\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+["']([^"']*)["'])?\s*\)/g;
            let m;
            while ((m = mdRe.exec(line)) !== null) {
                found.push({
                    start: offset + m.index,
                    end: offset + m.index + m[0].length,
                    kind: 'md',
                    text: original.slice(m.index, m.index + m[0].length),
                    alt: m[1],
                    src: (m[2].charAt(0) === '<'
                        ? m[2].slice(1, -1) : m[2]),
                    title: m[3] || '',
                    width: 0,
                    height: 0,
                });
            }
            const htmlRe = /<img\b[^>]*>/gi;
            while ((m = htmlRe.exec(line)) !== null) {
                const tag = original.slice(m.index, m.index + m[0].length);
                found.push({
                    start: offset + m.index,
                    end: offset + m.index + m[0].length,
                    kind: 'html',
                    text: tag,
                    src: attrValue(tag, 'src'),
                    alt: attrValue(tag, 'alt'),
                    title: attrValue(tag, 'title'),
                    width: parseInt(attrValue(tag, 'width'), 10) || 0,
                    height: parseInt(attrValue(tag, 'height'), 10) || 0,
                });
            }
            found.sort(function (a, b) { return a.start - b.start; });
            tokens.push.apply(tokens, found);
            offset += original.length + 1;
        }
        return tokens;
    }

    function tokenToHtml(token, width, height, omitHeight) {
        if (token.kind === 'html') {
            let tag = token.text;
            tag = tag.replace(/\s+width\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
            tag = tag.replace(/\s+height\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
            tag = tag.replace(/\s+title\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
            const selfClose = /\/\s*>$/.test(tag);
            tag = tag.replace(/\s*\/?>$/, '');
            return tag + ' width="' + width + '"' +
                (omitHeight ? '' : ' height="' + height + '"') +
                (token.title ? ' title="' + escAttr(token.title) + '"' : '') +
                (selfClose ? ' />' : '>');
        }
        let out = '<img src="' + escAttr(token.src) +
            '" alt="' + escAttr(token.alt) +
            '" width="' + width + '"';
        if (!omitHeight) out += ' height="' + height + '"';
        if (token.title) out += ' title="' + escAttr(token.title) + '"';
        return out + '>';
    }

    function ensureElements() {
        if (selection) return;
        selection = document.createElement('div');
        selection.className = 'preview-img-selection';
        document.body.appendChild(selection);
        guides.vertical = document.createElement('div');
        guides.vertical.className =
            'preview-img-guide preview-img-guide-vertical';
        document.body.appendChild(guides.vertical);
        guides.horizontal = document.createElement('div');
        guides.horizontal.className =
            'preview-img-guide preview-img-guide-horizontal';
        document.body.appendChild(guides.horizontal);
        const modes = ['right', 'bottom', 'corner'];
        const titles = {
            right: T('image_resize_width', '拖动调整宽度'),
            bottom: T('image_resize_height', '拖动调整高度'),
            corner: T('image_resize_proportional', '拖动等比缩放'),
        };
        modes.forEach(function (mode) {
            const h = document.createElement('div');
            h.className = 'preview-img-handle preview-img-handle-' + mode;
            h.title = titles[mode];
            h.setAttribute('aria-label', titles[mode]);
            h.addEventListener('mousedown', function (e) {
                startDrag(mode, e);
            });
            document.body.appendChild(h);
            handles[mode] = h;
        });
    }

    function hideGuides() {
        if (guides.vertical) guides.vertical.style.display = 'none';
        if (guides.horizontal) guides.horizontal.style.display = 'none';
    }

    function collectEdges() {
        const xs = [];
        const ys = [];
        if (!previewEl) return { xs: xs, ys: ys };
        const pr = previewEl.getBoundingClientRect();
        previewEl.querySelectorAll('img').forEach(function (img) {
            if (!img || img === currentImg || !img.isConnected) return;
            const r = img.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) return;
            xs.push(r.left, r.right, r.left + r.width / 2);
            ys.push(r.top, r.bottom, r.top + r.height / 2);
        });
        return {
            xs: xs.filter(function (x) {
                return x >= pr.left - 10 && x <= pr.right + 10;
            }),
            ys: ys.filter(function (y) {
                return y >= pr.top - 10 && y <= pr.bottom + 10;
            }),
        };
    }

    function nearest(value, list, threshold) {
        let best = null;
        let bestDelta = threshold + 1;
        for (const item of list) {
            const delta = Math.abs(item - value);
            if (delta <= threshold && delta < bestDelta) {
                best = item;
                bestDelta = delta;
            }
        }
        return best;
    }

    function showGuides(mode, x, y) {
        if (!previewEl) return;
        const pr = previewEl.getBoundingClientRect();
        if (mode === 'right' || mode === 'corner') {
            guides.vertical.style.display = 'block';
            guides.vertical.style.left = Math.round(x) + 'px';
            guides.vertical.style.top = pr.top + 'px';
            guides.vertical.style.height = pr.height + 'px';
        } else {
            guides.vertical.style.display = 'none';
        }
        if (mode === 'bottom' || mode === 'corner') {
            guides.horizontal.style.display = 'block';
            guides.horizontal.style.top = Math.round(y) + 'px';
            guides.horizontal.style.left = pr.left + 'px';
            guides.horizontal.style.width = pr.width + 'px';
        } else {
            guides.horizontal.style.display = 'none';
        }
    }

    function updateOverlay() {
        if (!currentImg || !currentImg.isConnected) {
            hide();
            return;
        }
        ensureElements();
        const r = currentImg.getBoundingClientRect();
        selection.style.display = 'block';
        selection.style.left = r.left + 'px';
        selection.style.top = r.top + 'px';
        selection.style.width = r.width + 'px';
        selection.style.height = r.height + 'px';
        handles.right.style.display = 'block';
        handles.right.style.left = (r.right - 5) + 'px';
        handles.right.style.top = (r.top + r.height / 2 - 5) + 'px';
        handles.bottom.style.display = 'block';
        handles.bottom.style.left = (r.left + r.width / 2 - 5) + 'px';
        handles.bottom.style.top = (r.bottom - 5) + 'px';
        handles.corner.style.display = 'block';
        handles.corner.style.left = (r.right - 5) + 'px';
        handles.corner.style.top = (r.bottom - 5) + 'px';
    }

    function show(img) {
        if (!img || !previewEl) return;
        if (img.closest && img.closest('[contenteditable="true"]')) return;
        hide();
        currentImg = img;
        ensureElements();
        updateOverlay();
        if (!outsideBound) {
            outsideBound = true;
            document.addEventListener('mousedown', onOutside, true);
            document.addEventListener('keydown', onKey, true);
            window.addEventListener('resize', updateOverlay);
            if (scrollEl) {
                scrollEl.addEventListener('scroll', function () {
                    updateOverlay();
                    positionToolbar();
                }, true);
            }
            window.addEventListener('scroll', function () {
                updateOverlay();
                positionToolbar();
            }, true);
        }
    }

    function hide() {
        if (currentImg) currentImg.classList.remove('preview-img-selected');
        currentImg = null;
        if (selection) selection.style.display = 'none';
        Object.keys(handles).forEach(function (k) {
            handles[k].style.display = 'none';
        });
        hideGuides();
        hideToolbar();
    }

    function onOutside(e) {
        if (!currentImg) return;
        if (toolbar && toolbar.contains(e.target)) return;
        if (selection && selection.contains(e.target)) return;
        if (handles && Object.keys(handles).some(function (k) {
            return handles[k].contains(e.target);
        })) return;
        if (e.target === currentImg) return;
        hide();
    }

    function onKey(e) {
        if (e.key === 'Escape') hide();
    }

    function startDrag(mode, e) {
        if (!currentImg) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = currentImg.getBoundingClientRect();
        drag = {
            mode: mode,
            startX: e.clientX,
            startY: e.clientY,
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            naturalAspect: (currentImg.naturalWidth && currentImg.naturalHeight)
                ? (currentImg.naturalWidth / currentImg.naturalHeight)
                : (rect.width / rect.height || 1),
            maxWidth: Math.max(24,
                previewContentMetrics().right - rect.left - 4),
            moved: false,
            img: currentImg,
        };
        currentImg.classList.add('preview-img-selected');
        document.addEventListener('mousemove', onDragMove, true);
        document.addEventListener('mouseup', onDragUp, true);
    }

    function onDragMove(e) {
        if (!drag) return;
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
        const minSize = 24;
        const maxSize = 10000;
        const edges = collectEdges();
        const pr = previewEl.getBoundingClientRect();
        const maxWidth = drag.maxWidth;
        let w = drag.width;
        let h = drag.height;
        let guideX = null;
        let guideY = null;

        if (drag.mode === 'right') {
            w = Math.max(minSize, Math.min(maxSize, drag.width + dx));
            h = drag.height;
            const right = drag.left + w;
            const snapX = nearest(right, edges.xs, 10);
            if (snapX !== null && snapX - drag.left >= minSize) {
                w = snapX - drag.left;
                guideX = snapX;
            } else {
                guideX = right;
            }
            showGuides('right', guideX, null);
        } else if (drag.mode === 'bottom') {
            w = drag.width;
            h = Math.max(minSize, Math.min(maxSize, drag.height + dy));
            const bottom = drag.top + h;
            const snapY = nearest(bottom, edges.ys, 10);
            if (snapY !== null && snapY - drag.top >= minSize) {
                h = snapY - drag.top;
                guideY = snapY;
            } else {
                guideY = bottom;
            }
            showGuides('bottom', null, guideY);
        } else {
            // 等比缩放：宽度不能超过预览容器；达到上限后高度也锁死。
            let rawScale = Math.max(
                (drag.width + dx) / drag.width,
                (drag.height + dy) / drag.height);
            rawScale = Math.max(0.05, rawScale);
            const maxScale = Math.max(1, maxWidth / drag.width);
            let scale = Math.min(rawScale, maxScale);

            let right = drag.left + drag.width * scale;
            let bottom = drag.top + drag.height * scale;
            const snapX = nearest(right, edges.xs, 10);
            const snapY = nearest(bottom, edges.ys, 10);
            if (snapX !== null || snapY !== null) {
                const scaleX = snapX !== null
                    ? (snapX - drag.left) / drag.width : Infinity;
                const scaleY = snapY !== null
                    ? (snapY - drag.top) / drag.height : Infinity;
                const useX = scaleX !== Infinity &&
                    (scaleY === Infinity ||
                     Math.abs(scaleX - scale) <= Math.abs(scaleY - scale));
                const chosen = useX ? scaleX : scaleY;
                if (Number.isFinite(chosen) && chosen > 0) {
                    scale = Math.min(chosen, maxScale);
                }
            }
            scale = Math.max(0.05, scale);
            w = drag.width * scale;
            h = drag.height * scale;
            guideX = drag.left + w;
            guideY = drag.top + h;
            showGuides('corner', guideX, guideY);
        }

        w = Math.max(minSize, Math.min(maxSize, w));
        h = Math.max(minSize, Math.min(maxSize, h));
        if (drag.mode === 'corner') {
            // 表格自动布局可能在拖动中改变列宽。先按目标宽度排版，
            // 再用实际渲染宽度反算高度，避免宽度被单元格挤压后高度
            // 仍使用目标值而导致比例失真。
            const ratio = drag.naturalAspect || 1;
            drag.img.style.width = Math.round(w) + 'px';
            drag.img.style.height = 'auto';
            let actual = drag.img.getBoundingClientRect();
            let corrected = Math.max(1, Math.round(actual.width / ratio));
            drag.img.style.height = corrected + 'px';
            actual = drag.img.getBoundingClientRect();
            if (actual.width > 0 && actual.height > 0 &&
                Math.abs(actual.width / actual.height - ratio) > 0.02) {
                drag.img.style.height = Math.max(
                    1, Math.round(actual.width / ratio)) + 'px';
            }
        } else {
            drag.img.style.width = Math.round(w) + 'px';
            drag.img.style.height = Math.round(h) + 'px';
        }
        const actual = drag.img.getBoundingClientRect();
        drag.currentW = Math.round(actual.width);
        drag.currentH = Math.round(actual.height);
        guideX = actual.right;
        guideY = actual.bottom;
        showGuides(drag.mode, guideX, guideY);
        updateOverlay();
    }

    function onDragUp() {
        if (!drag) return;
        document.removeEventListener('mousemove', onDragMove, true);
        document.removeEventListener('mouseup', onDragUp, true);
        const changed = drag.moved && drag.currentW && drag.currentH;
        const img = drag.img;
        const w = drag.currentW;
        const h = drag.currentH;
        const mode = drag.mode;
        drag = null;
        if (!changed) {
            hide();
            return;
        }
        const index = parseInt(img.getAttribute('data-md-image-index'), 10);
        if (!Number.isFinite(index)) {
            hide();
            return;
        }
        const tokens = scanImages(getContent());
        const token = tokens[index];
        if (!token) {
            hide();
            return;
        }
        const md = String(getContent() || '');
        const newMd = md.slice(0, token.start) + tokenToHtml(
            token, w, h, mode === 'corner') + md.slice(token.end);
        if (newMd !== md) {
            img.style.width = '';
            img.style.height = '';
            applyContent(newMd);
        }
        hide();
    }

    function tokenToMarkdown(token, title) {
        const alt = String(token.alt || '').replace(/\]/g, '\\]');
        const src = String(token.src || '');
        const t = title ? ' "' + String(title).replace(/"/g, '\\"') + '"' : '';
        return '![' + alt + '](' + src + t + ')';
    }

    function stripHtmlSize(token) {
        let tag = token.text || '';
        tag = tag.replace(/\s+width\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
        tag = tag.replace(/\s+height\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
        return tag;
    }

    function updateHtmlTitle(token, title) {
        let tag = token.text || '';
        tag = tag.replace(/\s+title\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
        const selfClose = /\/\s*>$/.test(tag);
        tag = tag.replace(/\s*\/?>$/, '');
        if (title) tag += ' title="' + escAttr(title) + '"';
        return tag + (selfClose ? ' />' : '>');
    }

    function imageByIndex(index) {
        if (!previewEl) return null;
        return previewEl.querySelector(
            'img[data-md-image-index="' + String(index) + '"]');
    }

    function tokenAtCursor() {
        if (!editorView) return null;
        const pos = editorView.state.selection.main.head;
        const tokens = scanImages(getContent());
        for (let i = 0; i < tokens.length; i++) {
            const t = tokens[i];
            if (pos >= t.start && pos <= t.end) {
                return { index: i, token: t };
            }
        }
        return null;
    }

    function previewContentMetrics() {
        if (!previewEl) {
            return { left: 0, right: 0, width: 10000 };
        }
        const rect = previewEl.getBoundingClientRect();
        const cs = window.getComputedStyle(previewEl);
        const pl = parseFloat(cs.paddingLeft) || 0;
        const pr = parseFloat(cs.paddingRight) || 0;
        let width = rect.width - pl - pr;
        if (width < 24) {
            width = previewEl.clientWidth || 0;
        }
        if (width < 24) {
            const container = document.getElementById('preview-container');
            width = (container && container.clientWidth) ||
                Math.min(980, Math.max(320, window.innerWidth - 120));
        }
        return {
            left: rect.left + pl,
            right: rect.left + pl + Math.max(24, width),
            width: Math.max(24, width),
        };
    }

    function maxImageWidth() {
        return Math.floor(previewContentMetrics().width);
    }

    function buildToolbar() {
        if (toolbar) return;
        toolbar = document.createElement('div');
        toolbar.className = 'image-toolbar';
        toolbar.style.display = 'none';
        toolbar.innerHTML = `
            <span class="it-label it-label-width"></span>
            <input class="it-width" type="number" min="1" step="1">
            <button class="it-link" type="button" aria-pressed="true">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none"
                     stroke="currentColor" stroke-width="1.5"
                     stroke-linecap="round" aria-hidden="true">
                    <path d="M6 10a3 3 0 0 1 0-4l2-2a3 3 0 0 1 4 4l-1 1"/>
                    <path d="M10 6a3 3 0 0 1 0 4l-2 2a3 3 0 0 1-4-4l1-1"/>
                </svg>
            </button>
            <span class="it-label it-label-height"></span>
            <input class="it-height" type="number" min="1" step="1">
            <button class="it-reset" type="button">↺</button>
            <input class="it-title" type="text">
            <button class="it-replace" type="button"></button>
        `;
        document.body.appendChild(toolbar);
        toolbar.querySelector('.it-label-width').textContent =
            T('image_toolbar_width', '宽');
        toolbar.querySelector('.it-label-height').textContent =
            T('image_toolbar_height', '高');
        const width = toolbar.querySelector('.it-width');
        const height = toolbar.querySelector('.it-height');
        const title = toolbar.querySelector('.it-title');
        const link = toolbar.querySelector('.it-link');
        const reset = toolbar.querySelector('.it-reset');
        const replace = toolbar.querySelector('.it-replace');
        width.placeholder = T('image_toolbar_width', '宽');
        height.placeholder = T('image_toolbar_height', '高');
        title.placeholder = T('image_toolbar_title_ph', '图片标题（可选）');
        link.title = T('image_toolbar_lock', '锁定宽高比');
        link.setAttribute('aria-label', T('image_toolbar_lock', '锁定宽高比'));
        reset.title = T('image_toolbar_reset', '重置图片大小');
        reset.setAttribute('aria-label', T('image_toolbar_reset', '重置图片大小'));
        replace.title = T('image_toolbar_replace', '替换图片');
        replace.setAttribute('aria-label', T('image_toolbar_replace', '替换图片'));
        replace.innerHTML = REPLACE_ICON;
        toolbar.addEventListener('mousedown', function (e) {
            e.stopPropagation();
        });
        width.addEventListener('input', function () {
            dirtyWidth = true;
            let w = parseInt(width.value, 10);
            if (!Number.isFinite(w) || w < 1) return;
            const max = maxImageWidth();
            if (w > max) {
                w = max;
                width.value = String(w);
            }
            if (linkActive) {
                height.value = String(Math.max(1, Math.round(w / toolbarAspect)));
            }
        });
        height.addEventListener('input', function () {
            dirtyHeight = true;
            let h = parseInt(height.value, 10);
            if (!Number.isFinite(h) || h < 1) return;
            if (linkActive) {
                let w = Math.round(h * toolbarAspect);
                const max = maxImageWidth();
                if (w > max) {
                    w = max;
                    h = Math.max(1, Math.round(w / toolbarAspect));
                    height.value = String(h);
                }
                width.value = String(w);
            }
        });
        title.addEventListener('input', function () {
            dirtyTitle = true;
        });
        width.addEventListener('change', applyToolbarDimensions);
        height.addEventListener('change', applyToolbarDimensions);
        title.addEventListener('change', applyToolbarTitle);
        link.addEventListener('click', function (e) {
            e.preventDefault();
            linkActive = !linkActive;
            link.classList.toggle('is-active', linkActive);
            link.setAttribute('aria-pressed', linkActive ? 'true' : 'false');
            link.title = linkActive
                ? T('image_toolbar_lock', '锁定宽高比')
                : T('image_toolbar_unlock', '解除宽高比');
        });
        reset.addEventListener('click', function (e) {
            e.preventDefault();
            applyToolbarReset();
        });
        replace.addEventListener('click', function (e) {
            e.preventDefault();
            replaceToolbarImage();
        });
    }

    function updateToolbarLabels() {
        if (!toolbar) return;
        toolbar.querySelector('.it-label-width').textContent =
            T('image_toolbar_width', '宽');
        toolbar.querySelector('.it-label-height').textContent =
            T('image_toolbar_height', '高');
        toolbar.querySelector('.it-width').placeholder =
            T('image_toolbar_width', '宽');
        toolbar.querySelector('.it-height').placeholder =
            T('image_toolbar_height', '高');
        toolbar.querySelector('.it-title').placeholder =
            T('image_toolbar_title_ph', '图片标题（可选）');
        const link = toolbar.querySelector('.it-link');
        link.title = linkActive
            ? T('image_toolbar_lock', '锁定宽高比')
            : T('image_toolbar_unlock', '解除宽高比');
        link.setAttribute('aria-label', link.title);
        const reset = toolbar.querySelector('.it-reset');
        reset.title = T('image_toolbar_reset', '重置图片大小');
        reset.setAttribute('aria-label', reset.title);
        const replace = toolbar.querySelector('.it-replace');
        replace.title = T('image_toolbar_replace', '替换图片');
        replace.setAttribute('aria-label', replace.title);
        replace.innerHTML = REPLACE_ICON;
    }

    function setToolbarValues(token, img) {
        const width = toolbar.querySelector('.it-width');
        const height = toolbar.querySelector('.it-height');
        const title = toolbar.querySelector('.it-title');
        const rect = img ? img.getBoundingClientRect() : null;
        const prevAspect = toolbarAspect > 0 ? toolbarAspect : 1;
        let w = token.width > 0 ? token.width
            : (rect ? Math.round(rect.width) : 0);
        let h = token.height > 0 ? token.height
            : (rect ? Math.round(rect.height) : 0);
        if (w && !h && (!rect || rect.height < 1)) {
            h = Math.max(1, Math.round(w / prevAspect));
        }
        if (!w || !h) {
            const nw = (img && img.naturalWidth) || w || 1;
            const nh = (img && img.naturalHeight) || h || 1;
            const max = maxImageWidth();
            w = Math.min(nw, max);
            h = Math.max(1, Math.round(w * nh / nw));
        }
        const maxWidth = maxImageWidth();
        if (w > maxWidth) {
            h = Math.max(1, Math.round(h * maxWidth / w));
            w = maxWidth;
        }
        width.value = String(Math.max(1, Math.round(w)));
        height.value = String(Math.max(1, Math.round(h)));
        title.value = token.title || '';
        toolbarAspect = (w > 0 && h > 0) ? (w / h) : 1;
        toolbar.querySelector('.it-link').classList.toggle(
            'is-active', linkActive);
        toolbar.querySelector('.it-link').setAttribute(
            'aria-pressed', linkActive ? 'true' : 'false');
    }

    function showToolbar(mode, index, token, img) {
        buildToolbar();
        if (toolbarMode !== mode || toolbarIndex !== index) {
            linkActive = true;
        }
        dirtyWidth = false;
        dirtyHeight = false;
        dirtyTitle = false;
        toolbarMode = mode;
        toolbarIndex = index;
        toolbarToken = token;
        toolbarImg = img;
        updateToolbarLabels();
        setToolbarValues(token, img);
        toolbar.style.display = 'flex';
        positionToolbar();
    }

    function hideToolbar() {
        if (keepToolbar) return;
        if (toolbar) toolbar.style.display = 'none';
        toolbarMode = '';
        toolbarToken = null;
        toolbarImg = null;
        toolbarIndex = -1;
    }

    function positionToolbar() {
        if (!toolbar || toolbar.style.display === 'none') return;
        let left = 8;
        let top = 8;
        if (toolbarMode === 'editor' && editorView && toolbarToken) {
            const coords = editorView.coordsAtPos(toolbarToken.start);
            if (!coords) {
                hideToolbar();
                return;
            }
            left = coords.left;
            top = coords.top - toolbar.offsetHeight - 8;
            if (top < 4) top = coords.bottom + 8;
        } else if (toolbarMode === 'preview' && toolbarImg &&
                   toolbarImg.isConnected) {
            const r = toolbarImg.getBoundingClientRect();
            left = r.left;
            top = r.top - toolbar.offsetHeight - 8;
            if (top < 4) top = r.bottom + 8;
        } else {
            hideToolbar();
            return;
        }
        const maxLeft = Math.max(4, window.innerWidth - toolbar.offsetWidth - 4);
        const maxTop = Math.max(4, window.innerHeight - toolbar.offsetHeight - 4);
        toolbar.style.left = Math.max(4, Math.min(left, maxLeft)) + 'px';
        toolbar.style.top = Math.max(4, Math.min(top, maxTop)) + 'px';
    }

    function refreshEditorToolbar() {
        if (!editorView || toolbarMode === 'preview') return;
        if (toolbar && toolbar.contains(document.activeElement)) return;
        const found = tokenAtCursor();
        if (!found) {
            hideToolbar();
            return;
        }
        const img = imageByIndex(found.index);
        showToolbar('editor', found.index, found.token, img);
    }

    function showPreviewToolbar(img) {
        if (!img) return;
        const index = parseInt(img.getAttribute('data-md-image-index'), 10);
        if (!Number.isFinite(index)) return;
        const tokens = scanImages(getContent());
        const token = tokens[index];
        if (!token) return;
        showToolbar('preview', index, token, img);
    }

    function replaceToolbarToken(token, text) {
        const md = String(getContent() || '');
        if (!token || token.start < 0 || token.end > md.length) return;
        const next = md.slice(0, token.start) + text + md.slice(token.end);
        if (next !== md) applyContent(next);
        hideToolbar();
    }

    function refreshToolbarAfterApply() {
        const index = toolbarIndex;
        const mode = toolbarMode;
        const tokens = scanImages(getContent());
        const token = tokens[index];
        if (!token) {
            hideToolbar();
            return;
        }
        const img = imageByIndex(index);
        toolbarToken = token;
        toolbarImg = img;
        setToolbarValues(token, img);
        toolbar.style.display = 'flex';
        if (mode === 'editor') toolbarMode = 'editor';
        positionToolbar();
    }

    function applyToolbarChanges(keepOpen) {
        if (!toolbarToken) return;
        const token = toolbarToken;
        const dimsDirty = dirtyWidth || dirtyHeight;
        const titleValue = toolbar.querySelector('.it-title').value.trim();
        const title = dirtyTitle ? titleValue : (token.title || '');
        let text = '';
        if (dimsDirty) {
            let w = parseInt(toolbar.querySelector('.it-width').value, 10);
            let h = parseInt(toolbar.querySelector('.it-height').value, 10);
            const max = maxImageWidth();
            if (!Number.isFinite(w) || w < 1) w = 1;
            if (!Number.isFinite(h) || h < 1) h = 1;
            if (w > max) {
                w = max;
                if (linkActive) h = Math.max(1, Math.round(w / toolbarAspect));
            }
            if (linkActive) {
                h = Math.max(1, Math.round(w / toolbarAspect));
            }
            toolbar.querySelector('.it-width').value = String(w);
            toolbar.querySelector('.it-height').value = String(h);
            text = tokenToHtml(Object.assign({}, token, { title: title }),
                w, h, linkActive);
        } else if (dirtyTitle) {
            text = token.kind === 'md'
                ? tokenToMarkdown(token, titleValue)
                : updateHtmlTitle(token, titleValue);
        }
        dirtyWidth = false;
        dirtyHeight = false;
        dirtyTitle = false;
        if (!text) return;
        const active = document.activeElement;
        keepToolbar = !!keepOpen;
        try {
            replaceToolbarToken(token, text);
        } finally {
            keepToolbar = false;
        }
        if (keepOpen) {
            refreshToolbarAfterApply();
            if (active && toolbar && toolbar.contains(active) &&
                typeof active.focus === 'function') {
                active.focus();
            }
        }
    }

    function applyToolbarDimensions() {
        dirtyWidth = true;
        dirtyHeight = true;
        applyToolbarChanges(true);
    }

    function applyToolbarTitle() {
        dirtyTitle = true;
        applyToolbarChanges(false);
    }

    function applyToolbarReset() {
        if (!toolbarToken) return;
        dirtyWidth = false;
        dirtyHeight = false;
        dirtyTitle = false;
        const text = toolbarToken.kind === 'md'
            ? tokenToMarkdown(toolbarToken, toolbarToken.title || '')
            : stripHtmlSize(toolbarToken);
        replaceToolbarToken(toolbarToken, text);
    }

    function replaceToolbarImage() {
        if (!toolbarToken || !window.pywebview || !window.pywebview.api) return;
        const oldToken = toolbarToken;
        const title = toolbar.querySelector('.it-title').value.trim();
        window.__mkReplaceImageCallback = function (payload) {
            window.__mkReplaceImageCallback = null;
            const mdText = typeof payload === 'string' ? payload : (payload && payload.md) || '';
            const picked = scanImages(mdText);
            if (!picked.length) return;
            const token = picked[0];
            const replacement = token.kind === 'md'
                ? tokenToMarkdown(token, title)
                : updateHtmlTitle(stripHtmlSize(token), title);
            const md = String(getContent() || '');
            if (oldToken.end > md.length) return;
            const next = md.slice(0, oldToken.start) + replacement +
                md.slice(oldToken.end);
            hideToolbar();
            if (next !== md) applyContent(next);
        };
        try {
            const r = window.pywebview.api.open_image_picker();
            if (r && typeof r.catch === 'function') {
                r.catch(function () {
                    window.__mkReplaceImageCallback = null;
                });
            }
        } catch (e) {
            window.__mkReplaceImageCallback = null;
        }
    }

    function hideToolbarOnOutside(e) {
        if (!toolbar || toolbar.style.display === 'none') return;
        if (toolbar.contains(e.target)) return;
        if (dirtyWidth || dirtyHeight || dirtyTitle) {
            applyToolbarChanges();
        }
        if (toolbarMode === 'preview' && e.target === toolbarImg) return;
        hideToolbar();
    }


    function init(options) {
        previewEl = options && options.previewEl;
        scrollEl = previewEl ? (previewEl.parentElement || previewEl) : null;
        getContent = options && options.getContent;
        applyContent = options && options.applyContent;
        editorView = options && options.editorView;
        if (!previewEl) return;
        buildToolbar();
        document.addEventListener('mousedown', hideToolbarOnOutside, true);
        if (editorView) {
            editorView.dom.addEventListener('mouseup', refreshEditorToolbar);
            editorView.dom.addEventListener('keyup', refreshEditorToolbar);
            editorView.dom.addEventListener('input', refreshEditorToolbar);
            editorView.dom.addEventListener('focus', refreshEditorToolbar);
            editorView.scrollDOM.addEventListener(
                'scroll', positionToolbar, true);
        }
        previewEl.addEventListener('click', function (e) {
            const img = e.target && e.target.closest
                ? e.target.closest('img') : null;
            if (!img || !previewEl.contains(img)) return;
            if (img.closest('[contenteditable="true"]')) return;
            e.preventDefault();
            e.stopPropagation();
            show(img);
            showPreviewToolbar(img);
        }, true);
    }

    window.PreviewImageResize = {
        init: init,
        hide: hide,
    };
})();
