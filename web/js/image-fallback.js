// MarkEase 图片加载失败处理
// 规则：
//   1) 网络图直连失败 → 自动改走 /proxy（解决防盗链 / 证书 / AVIF）
//   2) 代理也失败 → 显示占位符，点击可反复重试（每次都用代理 + 绕过缓存）
//   3) 任何一次加载成功 → 恢复原始 title，清掉失败状态
(function () {
    'use strict';

    function _t(key, fallback) {
        try {
            if (window.I18N && typeof window.I18N.t === 'function') {
                return window.I18N.t(key);
            }
        } catch (e) { /* ignore */ }
        return fallback || key;
    }

    function _fallbackSvg() {
        return 'data:image/svg+xml;utf8,' + encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="80" viewBox="0 0 140 80">' +
            '<rect x="0.5" y="0.5" width="139" height="79" fill="#f6f6f6" stroke="#d0d0d0" stroke-dasharray="4 3" rx="4"/>' +
            '<text x="70" y="38" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#888">' +
            _t('image_load_failed', '图片加载失败').replace(/[<>&]/g, '') +
            '</text>' +
            '<text x="70" y="56" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#aaa">' +
            _t('click_retry', '点击重试').replace(/[<>&]/g, '') +
            '</text>' +
            '</svg>'
        );
    }

    function _isRemote(url) {
        return /^https?:\/\//i.test(url || '');
    }

    function _isProxyUrl(url) {
        return typeof url === 'string' && url.indexOf('/proxy?url=') !== -1;
    }

    function _proxyUrl(original) {
        if (!window.__assetBaseUrl || !_isRemote(original)) return '';
        const sep = original.indexOf('?') === -1 ? '?' : '&';
        return window.__assetBaseUrl + '/proxy?url=' +
            encodeURIComponent(original) + '&_r=' + Date.now();
    }

    function _setTitle(img) {
        if (img.dataset.mefTitle !== undefined) {
            img.title = img.dataset.mefTitle;
        }
    }

    function _bindClickOnce(img) {
        if (img.dataset.mefClickBound === '1') return;
        img.dataset.mefClickBound = '1';
        img.addEventListener('click', (e) => {
            if (img.dataset.mefFallback !== '1') return;
            e.preventDefault();
            e.stopPropagation();
            _retryViaProxy(img);
        }, true);
    }

    function _markFailed(img) {
        const original = img.dataset.mefOriginal || img.src;
        if (!original || original.indexOf('data:image/svg+xml') === 0) return;
        if (!img.dataset.mefOriginal) img.dataset.mefOriginal = original;
        if (img.dataset.mefTitle === undefined && img.title) {
            img.dataset.mefTitle = img.title;
        }
        img.dataset.mefFallback = '1';
        img.dataset.mefStage = 'failed';
        img.src = _fallbackSvg();
        img.style.cursor = 'pointer';
        img.title = _t('image_load_failed_title',
            '图片加载失败：{url}（点击重试）').replace('{url}', original);
        _bindClickOnce(img);
    }

    function _retryViaProxy(img) {
        const original = img.dataset.mefOriginal;
        if (!original) return;
        delete img.dataset.mefFallback;
        _setTitle(img);
        const proxy = _proxyUrl(original);
        img.dataset.mefStage = 'proxy';
        if (proxy) {
            img.src = proxy;
            return;
        }
        const sep = original.indexOf('?') === -1 ? '?' : '&';
        img.src = original + sep + '_r=' + Date.now();
    }

    function _onImgError(e) {
        const img = e.target;
        if (!img || img.tagName !== 'IMG') return;
        const src = img.currentSrc || img.src || '';
        if (src.startsWith('data:image/svg+xml')) return;

        const original = img.dataset.mefOriginal || src;
        const stage = img.dataset.mefStage || 'direct';
        img.dataset.mefOriginal = original;

        // 直连失败且是网络图 → 自动改走代理（不显示占位符）
        if (stage !== 'proxy' && _isRemote(original) && !_isProxyUrl(src)) {
            const proxy = _proxyUrl(original);
            if (proxy) {
                img.dataset.mefStage = 'proxy';
                img.src = proxy;
                return;
            }
        }
        _markFailed(img);
    }

    function _onImgLoad(e) {
        const img = e.target;
        if (!img || img.tagName !== 'IMG') return;
        const src = img.currentSrc || img.src || '';
        if (src.startsWith('data:image/svg+xml')) return;
        delete img.dataset.mefFallback;
        img.dataset.mefStage = 'ok';
        _setTitle(img);
        img.style.cursor = '';
    }

    function _setup() {
        document.addEventListener('error', _onImgError, true);
        document.addEventListener('load', _onImgLoad, true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', _setup);
    } else {
        _setup();
    }

    window.ImageFallback = {
        retryAll: function () {
            document.querySelectorAll('img[data-mef-fallback="1"]')
                .forEach(_retryViaProxy);
        },
        failedCount: function () {
            return document.querySelectorAll('img[data-mef-fallback="1"]').length;
        },
    };
})();
