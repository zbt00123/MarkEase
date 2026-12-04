// ============================================================
//  MarkEase 预览图片缩放（v2.2.0）
//  单击图片显示右 / 下 / 右下三个锚点，拖动后写回 Markdown。
// ============================================================
(function () {
    'use strict';

    let previewEl = null;
    let getContent = null;
    let applyContent = null;
    let currentImg = null;
    let selection = null;
    let handles = {};
    let drag = null;
    let outsideBound = false;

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
                });
            }
            const htmlRe = /<img\b[^>]*>/gi;
            while ((m = htmlRe.exec(line)) !== null) {
                found.push({
                    start: offset + m.index,
                    end: offset + m.index + m[0].length,
                    kind: 'html',
                    text: original.slice(m.index, m.index + m[0].length),
                });
            }
            found.sort(function (a, b) { return a.start - b.start; });
            tokens.push.apply(tokens, found);
            offset += original.length + 1;
        }
        return tokens;
    }

    function tokenToHtml(token, width, height) {
        if (token.kind === 'html') {
            let tag = token.text;
            tag = tag.replace(/\s+width\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
            tag = tag.replace(/\s+height\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
            const selfClose = /\/\s*>$/.test(tag);
            tag = tag.replace(/\s*\/?>$/, '');
            return tag + ' width="' + width + '" height="' + height + '"' +
                (selfClose ? ' />' : '>');
        }
        let out = '<img src="' + escAttr(token.src) +
            '" alt="' + escAttr(token.alt) +
            '" width="' + width + '" height="' + height + '"';
        if (token.title) out += ' title="' + escAttr(token.title) + '"';
        return out + '>';
    }

    function ensureElements() {
        if (selection) return;
        selection = document.createElement('div');
        selection.className = 'preview-img-selection';
        document.body.appendChild(selection);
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
            if (previewEl) {
                previewEl.addEventListener('scroll', updateOverlay, true);
            }
        }
    }

    function hide() {
        if (currentImg) currentImg.classList.remove('preview-img-selected');
        currentImg = null;
        if (selection) selection.style.display = 'none';
        Object.keys(handles).forEach(function (k) {
            handles[k].style.display = 'none';
        });
    }

    function onOutside(e) {
        if (!currentImg) return;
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
            width: rect.width,
            height: rect.height,
            moved: false,
            img: currentImg,
        };
        currentImg.classList.add('preview-img-selected');
        document.addEventListener('mousemove', onDragMove, true);
        document.addEventListener('mouseup', onDragUp, true);
    }

    function onDragMove(e) {
        if (!drag) return;
        let dx = e.clientX - drag.startX;
        let dy = e.clientY - drag.startY;
        if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
        let w = drag.width;
        let h = drag.height;
        const minSize = 24;
        if (drag.mode === 'right') {
            w = drag.width + dx;
            h = drag.height;
        } else if (drag.mode === 'bottom') {
            w = drag.width;
            h = drag.height + dy;
        } else {
            const sx = (drag.width + dx) / drag.width;
            const sy = (drag.height + dy) / drag.height;
            const scale = Math.max(0.05, Math.max(sx, sy));
            w = drag.width * scale;
            h = drag.height * scale;
        }
        w = Math.max(minSize, Math.min(10000, w));
        h = Math.max(minSize, Math.min(10000, h));
        drag.currentW = Math.round(w);
        drag.currentH = Math.round(h);
        drag.img.style.width = drag.currentW + 'px';
        drag.img.style.height = drag.currentH + 'px';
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
        drag = null;
        if (!changed) return;
        const index = parseInt(img.getAttribute('data-md-image-index'), 10);
        if (!Number.isFinite(index)) return;
        const tokens = scanImages(getContent());
        const token = tokens[index];
        if (!token) return;
        const md = String(getContent() || '');
        const newMd = md.slice(0, token.start) + tokenToHtml(token, w, h) +
            md.slice(token.end);
        if (newMd !== md) {
            img.style.width = '';
            img.style.height = '';
            applyContent(newMd);
        }
        hide();
    }

    function init(options) {
        previewEl = options && options.previewEl;
        getContent = options && options.getContent;
        applyContent = options && options.applyContent;
        if (!previewEl) return;
        previewEl.addEventListener('click', function (e) {
            const img = e.target && e.target.closest
                ? e.target.closest('img') : null;
            if (!img || !previewEl.contains(img)) return;
            if (img.closest('[contenteditable="true"]')) return;
            e.preventDefault();
            e.stopPropagation();
            show(img);
        }, true);
    }

    window.PreviewImageResize = {
        init: init,
        hide: hide,
    };
})();
