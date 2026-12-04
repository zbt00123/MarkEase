// ============================================================
//  浮动按钮的气泡提示：统一显示在鼠标/按钮上方
//  覆盖图片工具栏、表格浮动按钮、图片缩放锚点等。
// ============================================================
(function () {
    'use strict';

    const SELECTOR = '.image-toolbar button,' +
        '.cm-list-auto-float,' +
        '.preview-table-tool-float,' +
        '.preview-img-handle';
    let tip = null;
    let current = null;

    function ensureTip() {
        if (tip && tip.parentNode) return tip;
        tip = document.createElement('div');
        tip.className = 'floating-tip';
        tip.style.display = 'none';
        document.body.appendChild(tip);
        return tip;
    }

    function textOf(el) {
        return el.getAttribute('title') ||
            el.getAttribute('data-floating-title') || '';
    }

    function show(el, text) {
        if (!text) return;
        const box = ensureTip();
        box.textContent = text;
        box.style.visibility = 'hidden';
        box.style.display = 'block';
        box.style.left = '0px';
        box.style.top = '0px';
        const r = el.getBoundingClientRect();
        const br = box.getBoundingClientRect();
        let left = r.left + r.width / 2 - br.width / 2;
        let top = r.top - br.height - 8;
        if (top < 4) top = 4;
        const maxLeft = Math.max(4, window.innerWidth - br.width - 4);
        left = Math.max(4, Math.min(left, maxLeft));
        box.style.left = left + 'px';
        box.style.top = top + 'px';
        box.style.visibility = 'visible';
    }

    function hide() {
        if (tip) tip.style.display = 'none';
        if (current) {
            const text = current.getAttribute('data-floating-title');
            if (text && !current.getAttribute('title')) {
                current.setAttribute('title', text);
            }
        }
        current = null;
    }

    document.addEventListener('mouseover', function (e) {
        const el = e.target && e.target.closest
            ? e.target.closest(SELECTOR) : null;
        if (!el) {
            hide();
            return;
        }
        if (el === current) return;
        hide();
        current = el;
        const text = textOf(el);
        if (!text) return;
        el.setAttribute('data-floating-title', text);
        el.removeAttribute('title');
        show(el, text);
    });

    document.addEventListener('mouseout', function (e) {
        if (!current || e.target !== current) return;
        if (e.relatedTarget && current.contains(e.relatedTarget)) return;
        hide();
    });

    document.addEventListener('mousedown', hide, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
})();
