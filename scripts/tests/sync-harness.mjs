// MarkEase UI 回归测试：分屏同步滚动 / Ctrl+B 目录开关
//
// 用无头 Edge + CDP 打开 web/index.html（stub 掉 pywebview 后端），
// 在多种缩放比例、多个滚动位置下测量“编辑区顶部行号”与
// “预览区顶部源码行号”的偏差，并验证快捷键行为。
//
// 用法：
//   pwsh -File scripts/tests/run-sync-test.ps1
//   pwsh -File scripts/tests/run-sync-test.ps1 --shots
//   pwsh -File scripts/tests/run-sync-test.ps1 --debug
//
// 说明：只依赖 Node 22+（内置 WebSocket）与本机 Edge，不装第三方包。
// 浏览器由 run-sync-test.ps1 拉起，本脚本通过 CDP 连接。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WEB = path.join(ROOT, 'web');
const DOCS = path.join(ROOT, 'docs');
const README = process.env.MK_DOC ? path.resolve(process.env.MK_DOC) : path.join(DOCS, 'README_ZH.md');
const SHOTS = process.argv.includes('--shots');
const OUT_DIR = path.join(HERE, 'out');

// 说明：DSH 沙箱阻止 Node 子进程拉起 Edge（命名管道被拒），
// 因此浏览器需由外部（run-sync-test.ps1）先行启动，本脚本只通过 CDP 连接。
const debugPort = parseInt(process.env.MK_EDGE_PORT || '0', 10);
if (!debugPort) {
  console.error('缺少 MK_EDGE_PORT；请用 scripts/tests/run-sync-test.ps1 运行');
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function safeResolve(base, urlPath) {
  const p = path.resolve(base, '.' + decodeURIComponent(urlPath));
  return p.startsWith(base) ? p : null;
}

function startServer() {
  const server = http.createServer((req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      let pathname = u.pathname;
      if (pathname === '/') {
        res.writeHead(302, { Location: '/web/index.html' });
        res.end();
        return;
      }
      let file = null;
      if (pathname.startsWith('/web/')) {
        file = safeResolve(WEB, pathname.slice('/web'.length));
      } else if (pathname.startsWith('/docs/')) {
        file = safeResolve(DOCS, pathname.slice('/docs'.length));
      } else if (pathname.startsWith('/fs/')) {
        file = decodeURIComponent(pathname.slice('/fs/'.length)).replace(/\\/g, '/');
        if (!fs.existsSync(file)) file = null;
      } else {
        res.writeHead(404); res.end('not found'); return;
      }
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      res.writeHead(500); res.end(String(e));
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.pending = new Map();
    this.nextId = 1;
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (e) => reject(e));
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function fetchJson(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  return r.json();
}

async function waitForPort(port, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const list = await fetchJson(`http://127.0.0.1:${port}/json/list`);
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch (e) { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Edge 调试端口未就绪');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 页面里调用的辅助函数（注入后常驻）
const PAGE_HELPERS = String.raw`
window.__t = {
  rect(sel) {
    const el = document.querySelector(sel);
    return el ? el.getBoundingClientRect() : null;
  },
  scale() {
    const el = document.getElementById('editor-container');
    const m = getComputedStyle(el).transform;
    if (!m || m === 'none') return 1;
    const nums = m.match(/matrix\(([^)]+)\)/);
    if (nums) return parseFloat(nums[1].split(',')[0]) || 1;
    return 1;
  },
  editorTopLine() {
    const sc = document.querySelector('#editor .cm-scroller');
    if (!sc) return null;
    const top = sc.getBoundingClientRect().top;
    const gutter = document.querySelector('#editor .cm-lineNumbers');
    if (!gutter) return null;
    const els = [...gutter.querySelectorAll('.cm-gutterElement')];
    let best = null;
    let below = null;
    for (const el of els) {
      const n = parseInt(el.textContent, 10);
      if (!Number.isFinite(n)) continue;
      const r = el.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (r.top <= top + 0.5 && r.bottom > top + 0.5) {
        if (!best || r.top > best.r.top) best = { n, r };
      } else if (r.top > top + 0.5) {
        if (!below || r.top < below.r.top) below = { n, r };
      }
    }
    if (!best) best = below;
    if (!best) return null;
    const frac = Math.max(0, Math.min(1, (top - best.r.top) / best.r.height));
    return best.n + frac;
  },
  editorTopLineInt() {
    const v = this.editorTopLine();
    return v == null ? null : Math.floor(v + 0.001);
  },
  editorGutterFor(line) {
    const gutter = document.querySelector('#editor .cm-lineNumbers');
    if (!gutter) return null;
    for (const el of gutter.querySelectorAll('.cm-gutterElement')) {
      if (parseInt(el.textContent, 10) === line) {
        const r = el.getBoundingClientRect();
        return { top: r.top, height: r.height };
      }
    }
    return null;
  },
  async scrollEditorToLine(line) {
    const sc = document.querySelector('#editor .cm-scroller');
    const scale = this.scale();
    const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (let i = 0; i < 8; i++) {
      const cur = this.editorTopLine();
      if (cur == null) break;
      const info = this.editorGutterFor(Math.floor(cur + 0.01));
      const lh = info ? info.height / scale : 24;
      const deltaLines = line - cur;
      if (Math.abs(deltaLines) < 0.05) break;
      sc.scrollTop = Math.max(0, sc.scrollTop + deltaLines * lh);
      // 等程序化滚动标记（_progScroll）清掉后再派发，避免被同步逻辑忽略
      await raf2();
      sc.dispatchEvent(new Event('scroll'));
      await raf2();
    }
    return this.editorTopLine();
  },
  sourceLineOfBlock(el) {
    const s = parseInt(el.getAttribute('data-md-start'), 10);
    return this.sourceLineOfStart(s);
  },
  sourceLineOfStart(s) {
    if (!Number.isFinite(s)) return null;
    const text = document.getElementById('__src').textContent;
    let line = 1;
    for (let i = 0; i < s && i < text.length; i++) if (text[i] === '\n') line++;
    return line;
  },
  previewTopLine() {
    const box = document.getElementById('preview');
    const cont = box.parentElement;
    const top = cont.getBoundingClientRect().top;
    const blocks = [...box.querySelectorAll('[data-md-start], [data-md-row-line]')]
      .filter(el => el.getAttribute('data-md-synthetic') !== '1');
    let best = null;
    let below = null;
    let last = null;
    for (const el of blocks) {
      const r = el.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (r.top <= top + 0.5 && r.bottom > top + 0.5) {
        if (!best || r.top > best.r.top) best = { el, r };
      } else if (r.top > top + 0.5) {
        if (!below || r.top < below.r.top) below = { el, r };
      }
      if (!last || r.bottom > last.r.bottom) last = { el, r };
    }
    if (!best) best = below || last;
    if (!best) return null;
    const rowLine = parseInt(best.el.getAttribute('data-md-row-line'), 10);
    let l1, l2;
    if (Number.isFinite(rowLine)) {
      l1 = rowLine + 1;
      l2 = l1;
    } else {
      l1 = this.sourceLineOfBlock(best.el);
      const e = parseInt(best.el.getAttribute('data-md-end'), 10);
      l2 = l1;
      if (Number.isFinite(e) && e > 0) {
        const text = document.getElementById('__src').textContent;
        let line = 1;
        for (let i = 0; i < e && i < text.length; i++) if (text[i] === '\n') line++;
        l2 = line;
      }
    }
    const frac = Math.max(0, Math.min(1, (top - best.r.top) / best.r.height));
    return l1 + frac * Math.max(0, l2 - l1 + 1);
  },
  previewMetrics() {
    const cont = document.getElementById('preview').parentElement;
    return {
      scrollTop: cont.scrollTop,
      scrollHeight: cont.scrollHeight,
      clientHeight: cont.clientHeight,
      topLine: this.previewTopLine(),
    };
  },
  editorMetrics() {
    const sc = document.querySelector('#editor .cm-scroller');
    return {
      scrollTop: sc.scrollTop,
      scrollHeight: sc.scrollHeight,
      clientHeight: sc.clientHeight,
      topLine: this.editorTopLine(),
    };
  },
  tocHidden() {
    const toc = document.getElementById('toc');
    return !toc || toc.classList.contains('hidden');
  },
};
true;
`;

async function evaluate(cdp, expression, awaitPromise = true) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
    timeout: 20000,
  });
  if (r.exceptionDetails) {
    throw new Error('页面异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  }
  return r.result.value;
}

async function main() {
  // 后端 read_text 使用 Python 文本模式，会把 CRLF 统一成 LF 再交给前端；
  // 这里必须保持一致，否则 data-md-start 的字符偏移会整体错位。
  const md = fs.readFileSync(README, 'utf8').replace(/\r\n?/g, '\n');
  const { server, port } = await startServer();

  let cdp;
  const cleanup = () => {
    try { cdp && cdp.close(); } catch (e) { /* ignore */ }
    try { server.close(); } catch (e) { /* ignore */ }
  };
  process.on('exit', cleanup);

  try {
    const page = await waitForPort(debugPort);
    cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const startup = {
      ok: true,
      path: README,
      doc_dir: path.dirname(README),
      content: md,
      encoding: 'utf-8',
    };
    const stub = `
      (() => {
        const startup = ${JSON.stringify(startup)};
        const base = {
          get_asset_base_url: async () => ({ ok: true, url: location.origin }),
          get_settings: async () => ({ theme: 'light', language: 'zh_CN' }),
          get_startup_file: async () => startup,
          take_recovery_state: async () => ({ ok: false }),
          maybe_check_update: async () => ({ skipped: true }),
          get_recent_files: async () => ({ ok: true, items: [] }),
          open_logs_dir: async () => ({ ok: true }),
          read_clipboard_text: async () => ({ ok: false }),
          frontend_ready: async () => ({ ok: true }),
        };
        window.pywebview = {
          api: new Proxy(base, {
            get(t, p) {
              if (typeof p !== 'string') return undefined;
              // 必须让 api 不是 thenable，否则 i18n.js 里的 await ensureApi()
              // 会把 api 当成 Promise 永远等待。
              if (p === 'then') return undefined;
              if (p in t) return t[p];
              return async () => ({ ok: true });
            },
          }),
        };
      })();
    `;
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: stub });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/web/index.html` });

    // 等初始化完成
    const ready = await evaluate(cdp, `(async () => {
      const end = Date.now() + 20000;
      while (Date.now() < end) {
        if (window.__mkInitStage === 'done') return true;
        if (window.__mkInitStage === 'failed') return 'failed: ' + JSON.stringify(window.__mkInitError || {});
        await new Promise(r => setTimeout(r, 100));
      }
      const tr = await Promise.race([
        window.pywebview.api.get_translations('zh_CN').then(r => 'api-ok:' + JSON.stringify(r)).catch(e => 'api-err:' + e),
        new Promise(r => setTimeout(() => r('api-timeout'), 2000)),
      ]);
      return 'timeout: ' + JSON.stringify({
        stage: window.__mkInitStage,
        initError: window.__mkInitError || null,
        hasPywebview: !!(window.pywebview && window.pywebview.api),
        hasI18N: !!window.I18N,
        i18nReady: window.I18N ? window.I18N.isReady() : null,
        translations: tr,
        readyState: document.readyState,
        errors: (window.__mkEarlyErrors || []).slice(-4),
      });
    })()`);
    if (ready !== true) throw new Error('应用未初始化: ' + ready);

    // 等图片/字体
    await evaluate(cdp, `(async () => {
      const imgs = [...document.querySelectorAll('#preview img')];
      await Promise.all(imgs.map(img => img.complete ? null : new Promise(r => {
        img.addEventListener('load', r, { once: true });
        img.addEventListener('error', r, { once: true });
        setTimeout(r, 3000);
      })));
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      await new Promise(r => setTimeout(r, 300));
      return true;
    })()`);
    await evaluate(cdp, PAGE_HELPERS);

    // 源文本放在 DOM 里，方便把 data-md-start 偏移换算成行号
    await evaluate(cdp, `(() => {
      const pre = document.createElement('pre');
      pre.id = '__src';
      pre.style.display = 'none';
      pre.textContent = ${JSON.stringify(md)};
      document.body.appendChild(pre);
      return true;
    })()`);

    const mode = await evaluate(cdp, `window.MKMenuAction ? window.MKMenuAction('mode_split') : 'no hook'`);
    await sleep(300);

    if (process.argv.includes('--debug')) {
      const dbgZoom = parseInt(process.env.MK_DEBUG_ZOOM || '100', 10);
      const dbgLine = parseInt(process.env.MK_DEBUG_LINE || '120', 10);
      const dbg = await evaluate(cdp, `(async () => {
        window.ZoomBar.setValue(${dbgZoom});
        await new Promise(r => setTimeout(r, 400));
        for (const l of [1, 30, 46, 70, 95]) {
          await window.__t.scrollEditorToLine(l);
          await new Promise(r => setTimeout(r, 420));
        }
        await window.__t.scrollEditorToLine(${dbgLine});
        await new Promise(r => setTimeout(r, 420));
        const probe = window.__mkSyncProbe();
        const anchorsAll = probe.all || [];
        probe.mid = anchorsAll.filter(a => a.line >= 108 && a.line <= 130);
        delete probe.all;
        const cont = document.getElementById('preview').parentElement;
        const scale = window.__t.scale();
        const blocks = [...document.querySelectorAll('#preview [data-md-start]')].slice(0, 16).map(el => ({
          start: el.getAttribute('data-md-start'),
          end: el.getAttribute('data-md-end'),
          synthetic: el.getAttribute('data-md-synthetic') === '1',
          top: cont.scrollTop + (el.getBoundingClientRect().top - cont.getBoundingClientRect().top) / scale,
          h: el.offsetHeight,
          tag: el.tagName,
          text: (el.textContent || '').trim().slice(0, 24),
        }));
        const allBlocks = [...document.querySelectorAll('#preview [data-md-start]')]
          .filter(el => el.getAttribute('data-md-synthetic') !== '1' && el.offsetHeight > 0)
          .map(el => ({
            start: parseInt(el.getAttribute('data-md-start'), 10),
            end: parseInt(el.getAttribute('data-md-end'), 10),
            top: cont.scrollTop + (el.getBoundingClientRect().top - cont.getBoundingClientRect().top) / scale,
            h: el.offsetHeight,
            tag: el.tagName,
            text: (el.textContent || '').trim().slice(0, 18),
          }));
        const A = anchorsAll;
        const interp = (line) => {
          if (!A.length) return null;
          if (line <= A[0].line) return A[0].top;
          if (line >= A[A.length - 1].line) return A[A.length - 1].top;
          let lo = 0, hi = A.length - 1;
          while (lo + 1 < hi) { const m = (lo + hi) >> 1; if (A[m].line <= line) lo = m; else hi = m; }
          const a = A[lo], b = A[hi];
          return b.line === a.line ? b.top : a.top + (b.top - a.top) * (line - a.line) / (b.line - a.line);
        };
        const mismatches = allBlocks
          .map(b => {
            const line = window.__t.sourceLineOfStart(b.start);
            return { ...b, line, predicted: interp(line) };
          })
          .map(b => ({ ...b, err: b.predicted - b.top }))
          .filter(b => Math.abs(b.err) > 8)
          .slice(0, 20);
        return {
          probe,
          metrics: { editor: window.__t.editorTopLine(), preview: window.__t.previewTopLine() },
          reverse010: await (async () => {
            const cont = document.getElementById('preview').parentElement;
            cont.scrollTop = (cont.scrollHeight - cont.clientHeight) * 0.10;
            cont.dispatchEvent(new Event('scroll'));
            await new Promise(r => setTimeout(r, 400));
            return {
              probe: window.__mkSyncProbe(),
              metrics: { editor: window.__t.editorTopLine(), preview: window.__t.previewTopLine() },
            };
          })(),
          blocks,
          blockCount: allBlocks.length,
          mismatches,
          srcCheck: {
            len: document.getElementById('__src').textContent.length,
            line1491: window.__t.sourceLineOfStart(1491),
            slice: document.getElementById('__src').textContent.slice(1470, 1510),
            img: await (async () => {
              const im = [...document.querySelectorAll('#preview img')][10];
              if (!im) return null;
              const orig = im.getAttribute('data-md-src') ||
                im.getAttribute('data-mef-original') || '';
              let fetchInfo = null;
              try {
                const sep = String.fromCharCode(92);
                let dir = String(window.__currentDocDir || '').split(sep).join('/');
                while (dir.endsWith('/')) dir = dir.slice(0, -1);
                const u = (window.__assetBaseUrl || location.origin) + '/fs/' +
                  encodeURIComponent(dir + '/' + orig);
                const resp = await fetch(u);
                fetchInfo = { url: u, status: resp.status, type: resp.headers.get('content-type') };
              } catch (e) { fetchInfo = { error: String(e), orig }; }
              return {
                orig,
                base: window.__assetBaseUrl,
                docDir: window.__currentDocDir,
                fetch: fetchInfo,
              };
            })(),
          },
        };
      })()`);
      console.log('\n=== DEBUG ===');
      if (dbg && dbg.probe) dbg.probe.all = '(omitted)';
      console.log(JSON.stringify(dbg, null, 2));
      if (!process.argv.includes('--debug-full')) return;
    }

    if (process.argv.includes('--shots-only')) {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      for (const zoom of [50, 100, 150, 200]) {
        for (const line of [46, 70, 120]) {
          await evaluate(cdp, `(async () => {
            window.ZoomBar.setValue(${zoom});
            await new Promise(r => setTimeout(r, 400));
            await window.__t.scrollEditorToLine(${line});
            await new Promise(r => setTimeout(r, 450));
            return true;
          })()`);
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(OUT_DIR, `sync-z${zoom}-l${line}.png`), Buffer.from(shot.data, 'base64'));
        }
      }
      console.log('截图目录: ' + OUT_DIR);
      return;
    }

    const results = [];
    const zooms = process.env.MK_ONLY_ZOOM
      ? [parseInt(process.env.MK_ONLY_ZOOM, 10)]
      : [50, 60, 75, 100, 125, 150, 200, 300];
    const lines = [1, 30, 46, 70, 95, 120, 150, 180, 205, 223];

    for (const zoom of zooms) {
      await evaluate(cdp, `(async () => { window.ZoomBar.setValue(${zoom}); await new Promise(r => setTimeout(r, 400)); return true; })()`);
      await sleep(250);
      for (const target of lines) {
        const got = await evaluate(cdp, `(async () => {
          const line = await window.__t.scrollEditorToLine(${target});
          await new Promise(r => setTimeout(r, 420));
          const probe = window.__mkSyncProbe();
          const detail = (${target} === 120) ? {
            lineFloat: probe.lineFloat,
            target: probe.target,
            previewLine: probe.previewLine,
            previewToEditorTarget: probe.previewToEditorTarget,
            anchor120: (probe.all || []).filter(a => a.line >= 118 && a.line <= 122),
            editorScrollTop: probe.editorScrollTop,
            previewScrollTop: probe.previewScrollTop,
          } : null;
          return {
            want: ${target},
            editor: window.__t.editorTopLine(),
            preview: window.__t.previewTopLine(),
            reached: Math.abs(window.__t.editorTopLine() - ${target}) <= 1.5,
            targetPos: probe ? probe.target : null,
            previewMax: probe ? probe.previewMax : null,
            detail,
            boundary: !!(probe && probe.target != null && probe.previewMax != null &&
              probe.target > probe.previewMax - 1),
          };
        })()`);
        results.push({ zoom, target, ...got });
      }
      if (SHOTS) {
        fs.mkdirSync(OUT_DIR, { recursive: true });
        await evaluate(cdp, `(async () => { await window.__t.scrollEditorToLine(70); await new Promise(r => setTimeout(r, 350)); return true; })()`);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(OUT_DIR, `sync-${zoom}.png`), Buffer.from(shot.data, 'base64'));
      }
    }

    // 反向：滚动预览，看编辑区是否跟随
    await evaluate(cdp, `(async () => { window.ZoomBar.setValue(100); await new Promise(r => setTimeout(r, 400)); return true; })()`);
    const back = [];
    for (const frac of [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.97]) {
      const got = await evaluate(cdp, `(async () => {
        const cont = document.getElementById('preview').parentElement;
        cont.scrollTop = (cont.scrollHeight - cont.clientHeight) * ${frac};
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        cont.dispatchEvent(new Event('scroll'));
        await new Promise(r => setTimeout(r, 400));
        return { editor: window.__t.editorTopLine(), preview: window.__t.previewTopLine() };
      })()`);
      back.push({ frac, ...got });
    }

    // Ctrl+B：编辑区聚焦时也应切换目录
    const toc = await evaluate(cdp, `(async () => {
      const before = window.__t.tocHidden();
      document.querySelector('#editor .cm-content').focus();
      const ev = new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', ctrlKey: true, bubbles: true, cancelable: true });
      document.querySelector('#editor .cm-content').dispatchEvent(ev);
      await new Promise(r => setTimeout(r, 100));
      const after = window.__t.tocHidden();
      document.querySelector('#editor .cm-content').dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', ctrlKey: true, bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 100));
      const restored = window.__t.tocHidden();
      return { before, after, restored };
    })()`);

    // 汇总
    const bad = results.filter((r) => r.reached && !r.boundary &&
      (r.editor == null || r.preview == null || Math.abs(r.editor - r.preview) > 1.6));
    console.log('\n=== 编辑区 → 预览 同步偏差（行） ===');
    for (const zoom of zooms) {
      const rows = results.filter((r) => r.zoom === zoom);
      const deltas = rows.map((r) => (r.editor == null || r.preview == null) ? NaN : (r.preview - r.editor));
      const max = Math.max(0, ...rows.filter((r) => r.reached && !r.boundary)
        .map((r) => Math.abs((r.editor == null || r.preview == null) ? 0 : r.preview - r.editor)));
      const skipped = rows.filter((r) => r.boundary).length;
      const missed = rows.filter((r) => !r.reached).length;
      console.log(`zoom ${String(zoom).padStart(3)}% | max ${isNaN(max) ? '0.00' : max.toFixed(2).padStart(6)} | 边界跳过 ${skipped} | 定位失败 ${missed} | ` +
        rows.map((r, i) => `${r.target}:${isNaN(deltas[i]) ? '?' : deltas[i].toFixed(1)}`).join(' '));
    }
    if (process.argv.includes('--debug')) {
      for (const r of results.filter((x) => x.target === 120)) {
        console.log(`detail zoom ${r.zoom}% line120: editor=${r.editor} preview=${r.preview} ` +
          JSON.stringify(r.detail));
      }
    }
    console.log('\n=== 预览 → 编辑 同步偏差（行） ===');
    for (const r of back) {
      const d = r.preview == null || r.editor == null ? NaN : r.preview - r.editor;
      console.log(`frac ${r.frac.toFixed(2)} | editor ${r.editor?.toFixed(1)} | preview ${r.preview?.toFixed(1)} | delta ${isNaN(d) ? '?' : d.toFixed(2)}`);
    }
    console.log('\n=== Ctrl+B ===');
    console.log(JSON.stringify(toc));
    console.log(`\n超出容差的采样: ${bad.length} / ${results.length}`);
    if (SHOTS) console.log('截图目录: ' + OUT_DIR);

    const okAll = bad.length === 0 && toc.before !== toc.after && toc.before === toc.restored;
    process.exitCode = okAll ? 0 : 1;
  } finally {
    cleanup();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
