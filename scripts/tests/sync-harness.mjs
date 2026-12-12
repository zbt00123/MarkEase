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

async function mouseClickAt(cdp, x, y, clickCount = 1) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x, y, button: 'left', clickCount,
  });
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x, y, button: 'left', clickCount,
  });
}

async function mouseDblClickAt(cdp, x, y) {
  await mouseClickAt(cdp, x, y, 1);
  await sleep(80);
  await mouseClickAt(cdp, x, y, 2);
  await sleep(120);
}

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
          update_content: async (c) => {
            window.__lastContent = String(c);
            return { ok: true };
          },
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
        window.__lastContent = startup.content;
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

    if (process.argv.includes('--table-tools')) {
      const log = (...a) => console.log(...a);
      const tableInfo = await evaluate(cdp, `(() => {
        const tables = [...document.querySelectorAll('#preview table[data-md-table-index]')];
        const t = tables.find(el => !el.querySelector('img') &&
          el.querySelector('td[data-md-editable="1"]'));
        if (!t) return { error: 'no editable table' };
        t.scrollIntoView({ block: 'center' });
        return { index: t.getAttribute('data-md-table-index') };
      })()`);
      if (tableInfo.error) throw new Error(tableInfo.error);
      await sleep(500);

      async function cellPoint(desc) {
        const p = await evaluate(cdp, `(() => {
          const t = document.querySelector('#preview table[data-md-table-index="${tableInfo.index}"]');
          if (!t) return { error: 'table gone' };
          const cell = t.querySelector('tbody tr td[data-md-editable="1"]');
          if (!cell) return { error: 'no body cell' };
          const r = cell.getBoundingClientRect();
          const btn = (cls) => {
            const el = document.querySelector('.preview-table-tool-float.' + cls);
            if (!el || el.style.display === 'none') return null;
            const b = el.getBoundingClientRect();
            return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
          };
          return {
            x: r.left + Math.min(30, r.width / 2),
            y: r.top + r.height / 2,
            row: cell.getAttribute('data-md-row'),
            col: cell.getAttribute('data-md-col'),
            align: btn('cm-table-align-float'),
            insert: btn('cm-table-insert-float'),
          };
        })()`);
        if (p.error) throw new Error(desc + ': ' + p.error);
        return p;
      }

      async function menuItemPoint(text) {
        const p = await evaluate(cdp, `(() => {
          const el = [...document.querySelectorAll('.list-auto-menu-item')]
            .find(x => x.textContent.trim() === ${JSON.stringify(text)});
          if (!el) return { error: 'menu item not found: ' + ${JSON.stringify(text)} };
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (p.error) throw new Error(p.error);
        return p;
      }

      async function enterCell() {
        await evaluate(cdp, `(() => {
          const t = document.querySelector('#preview table[data-md-table-index="${tableInfo.index}"]');
          if (t) t.scrollIntoView({ block: 'center' });
          return true;
        })()`);
        await sleep(350);
        const p = await cellPoint('enter cell');
        await mouseDblClickAt(cdp, p.x, p.y);
        await sleep(350);
        const st = await evaluate(cdp, `(() => {
          const want = ${JSON.stringify({ row: p.row, col: p.col })};
          const cell = document.activeElement;
          const align = document.querySelector('.preview-table-tool-float.cm-table-align-float');
          const insert = document.querySelector('.preview-table-tool-float.cm-table-insert-float');
          const rect = (el) => { const r = el && el.getBoundingClientRect();
            return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; };
          return {
            editable: !!(cell && cell.getAttribute &&
              cell.getAttribute('contenteditable') === 'true'),
            row: want.row,
            col: want.col,
            align: align && align.style.display !== 'none' ? rect(align) : null,
            insert: insert && insert.style.display !== 'none' ? rect(insert) : null,
          };
        })()`);
        if (!st.editable) throw new Error('double-click did not enter cell edit');
        if (!st.align || !st.insert) throw new Error('floating table tools not visible');
        return st;
      }

      function parseTable(md) {
        const lines = String(md || '').split('\n');
        const headerIdx = lines.findIndex((l, i) =>
          /^\s*\|/.test(l) && l.includes('平台') &&
          /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] || ''));
        if (headerIdx < 0) return null;
        let end = headerIdx + 1;
        while (end < lines.length && lines[end].trim() !== '') end++;
        const rows = lines.slice(headerIdx, end);
        const cells = (line) => line.replace(/^\s*\|/, '').replace(/\|\s*$/, '')
          .split('|').map(s => s.trim());
        const delimIdx = 1;
        return { rows, header: cells(rows[0]), delim: cells(rows[delimIdx]) };
      }

      async function doMenu(which, text) {
        const st = await enterCell();
        await mouseClickAt(cdp, st[which].x, st[which].y);
        await sleep(250);
        const item = await menuItemPoint(text);
        await mouseClickAt(cdp, item.x, item.y);
        await sleep(650);
      }

      async function delimCells() {
        return evaluate(cdp, `(() => {
          const lines = (window.__lastContent || '').split('\\n');
          const hi = lines.findIndex((l, i) => /^\\s*\\|/.test(l) && l.includes('平台') &&
            /^\\s*\\|?[\\s:|-]+\\|?\\s*$/.test(lines[i + 1] || ''));
          const cells = (line) => line.replace(/^\\s*\\|/, '').replace(/\\|\\s*$/, '')
            .split('|').map(s => s.trim());
          return hi >= 0 ? cells(lines[hi + 1]) : null;
        })()`);
      }

      async function tableNow() {
        const md = await evaluate(cdp, `window.__lastContent || ''`);
        const t = parseTable(md);
        if (!t) {
          const lines = String(md).split('\n');
          const hi = lines.findIndex(l => /\|\s*平台\s*\|/.test(l));
          log('parseTable null, header candidate:', hi, JSON.stringify(lines.slice(hi, hi + 2)));
        }
        return t;
      }

      // 1) 对齐：居中 / 左对齐 / 右对齐
      const st1 = await enterCell();
      const col = parseInt(st1.col, 10);
      const alignCases = [
        ['居中', ':---:'],
        ['左对齐', ':---'],
        ['右对齐', '---:'],
      ];
      for (const [label, expected] of alignCases) {
        if (label === '居中') {
          await mouseClickAt(cdp, st1.align.x, st1.align.y);
          await sleep(250);
          const item = await menuItemPoint(label);
          await mouseClickAt(cdp, item.x, item.y);
          await sleep(650);
        } else {
          await doMenu('align', label);
        }
        const cells = await delimCells();
        const ok = !!(cells && cells[col] === expected);
        log(`align ${label}: col=${col} delim=${JSON.stringify(cells)} ok=${ok}`);
        if (!ok) throw new Error('alignment not applied: ' + label);
      }

      // 2) 插入行：下一行后 / 上一行前
      let table = await tableNow();
      const rows0 = table.rows.length;
      await doMenu('insert', '在下一行后插入');
      table = await tableNow();
      log('insert row after: before=', rows0, 'after=', table.rows.length,
        'ok=', table.rows.length === rows0 + 1);
      if (table.rows.length !== rows0 + 1) throw new Error('row-after insertion failed');

      const rows1 = table.rows.length;
      await doMenu('insert', '在上一行前插入');
      table = await tableNow();
      log('insert row before: before=', rows1, 'after=', table.rows.length,
        'ok=', table.rows.length === rows1 + 1);
      if (table.rows.length !== rows1 + 1) throw new Error('row-before insertion failed');

      // 3) 插入列：右侧 / 左侧
      const cols0 = table.header.length;
      await doMenu('insert', '在右侧插入列');
      table = await tableNow();
      log('insert column after: before=', cols0, 'after=', table.header.length,
        'ok=', table.header.length === cols0 + 1);
      if (table.header.length !== cols0 + 1) throw new Error('column-after insertion failed');

      const cols1 = table.header.length;
      await doMenu('insert', '在左侧插入列');
      table = await tableNow();
      log('insert column before: before=', cols1, 'after=', table.header.length,
        'ok=', table.header.length === cols1 + 1);
      if (table.header.length !== cols1 + 1) throw new Error('column-before insertion failed');

      console.log('\nTABLE TOOLS OK');
      return;
    }

    if (process.argv.includes('--help-toc-test')) {
      const helpStub = `
        (() => {
          const md = [
            '# 一级标题',
            '',
            '## 二级标题',
            '',
            '### 三级标题',
            '',
            '#### 四级标题',
            '',
            '正文内容。',
          ].join('\\n');
          const base = {
            get_settings: async () => ({ theme: 'light', language: 'zh_CN' }),
            get_help_doc: async () => ({
              ok: true, lang: 'zh_CN', base_url: '', markdown: md,
            }),
            get_icon_url: async () => ({ ok: false }),
            set_window_title: async () => ({ ok: true }),
          };
          window.pywebview = {
            api: new Proxy(base, {
              get(t, p) {
                if (p === 'then') return undefined;
                if (p in t) return t[p];
                return async () => ({ ok: true });
              },
            }),
          };
        })();
      `;
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: helpStub });
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/web/help.html` });
      const out = await evaluate(cdp, `(async () => {
        const end = Date.now() + 10000;
        while (Date.now() < end) {
          const links = document.querySelectorAll('#help-toc a.help-toc-link');
          if (links.length > 0) {
            return [...links].map((a) => ({
              text: a.textContent,
              cls: a.className,
              level: (a.className.match(/level-(\\d+)/) || [])[1],
            }));
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        return { error: 'help toc did not render', html: document.body.innerHTML.slice(0, 200) };
      })()`);
      console.log('\n=== HELP TOC TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const ok = Array.isArray(out) &&
        out.length === 3 &&
        out.some((x) => x.level === '4' && x.text.includes('四级标题'));
      console.log('help outline includes h4: ' + (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--help-shortcuts-layout')) {
      const helpMd = fs.readFileSync(
        path.join(ROOT, 'docs', 'help', 'zh_CN.md'), 'utf8');
      const helpStub = `
        (() => {
          const md = ${JSON.stringify(helpMd)};
          const base = {
            get_settings: async () => ({ theme: 'light', language: 'zh_CN' }),
            get_help_doc: async () => ({
              ok: true, lang: 'zh_CN', base_url: '', markdown: md,
            }),
            get_icon_url: async () => ({ ok: false }),
            set_window_title: async () => ({ ok: true }),
          };
          window.pywebview = {
            api: new Proxy(base, {
              get(t, p) {
                if (p === 'then') return undefined;
                if (p in t) return t[p];
                return async () => ({ ok: true });
              },
            }),
          };
        })();
      `;
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: helpStub });
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/web/help.html` });
      const out = await evaluate(cdp, `(async () => {
        const end = Date.now() + 10000;
        let table = null;
        while (Date.now() < end) {
          table = [...document.querySelectorAll('#help-content table')]
            .find((t) => t.textContent.includes('⌘') &&
              t.textContent.includes('Ctrl+Shift+X'));
          if (table) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        if (!table) {
          return {
            error: 'shortcuts table not found',
            tables: document.querySelectorAll('#help-content table').length,
            text: (document.querySelector('#help-content') || {}).textContent?.slice(0, 160) || '',
            body: document.body.innerText.slice(0, 160),
          };
        }
        // 等待字体 / 布局稳定
        await new Promise((r) => setTimeout(r, 300));
        const codes = [...table.querySelectorAll('code')];
        const split = codes
          .filter((c) => c.getClientRects().length > 1)
          .map((c) => c.textContent);
        const badSpacing = codes
          .map((c) => c.textContent)
          .filter((t) => /[⌘⇧⌥](?=[^ ])/.test(t));
        const rows = [...table.querySelectorAll('tr')];
        const modeRow = rows.find((tr) => (tr.textContent || '').includes('编辑 / 分屏 / 预览模式'));
        const modeMac = modeRow && modeRow.children[2]
          ? modeRow.children[2].textContent : '';
        // 强制把表格压窄，模拟窗口较小时的换行：单个快捷键仍不能被拆开
        table.style.width = '720px';
        await new Promise((r) => setTimeout(r, 150));
        const splitNarrow = codes
          .filter((c) => c.getClientRects().length > 1)
          .map((c) => c.textContent);
        table.style.width = '';
        table.scrollIntoView({ block: 'center' });
        await new Promise((r) => setTimeout(r, 250));
        // 快捷键符号现在包在 .help-key-sym 里，检查符号字体已生效
        const symFont = (() => {
          const sym = modeRow.children[2].querySelector('.help-key-sym');
          return sym ? getComputedStyle(sym).fontFamily : '';
        })();
        return {
          split: split,
          splitNarrow: splitNarrow,
          badSpacing: badSpacing,
          modeMac: modeMac,
          symCount: modeRow.children[2].querySelectorAll('.help-key-sym').length,
          symFont: symFont,
          scrollWidth: table.scrollWidth,
          clientWidth: table.clientWidth,
        };
      })()`);
      console.log('\n=== HELP SHORTCUTS LAYOUT TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const ok = !out.error &&
        Array.isArray(out.split) && out.split.length === 0 &&
        Array.isArray(out.splitNarrow) && out.splitNarrow.length === 0 &&
        Array.isArray(out.badSpacing) && out.badSpacing.length === 0 &&
        out.symCount >= 6 &&
        /Segoe UI|Apple Symbols|Noto Sans Symbols/.test(out.symFont || '') &&
        (out.modeMac || '').includes('⌘ ⇧ 1') &&
        (out.modeMac || '').includes('⌘ ⇧ 2') &&
        (out.modeMac || '').includes('⌘ ⇧ 3') &&
        out.scrollWidth <= out.clientWidth + 1;
      console.log('help shortcuts spacing + no token split: ' +
        (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--undo-test')) {
      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        window.ZoomBar.setValue(100);
        await sleep(300);
        window.MKMenuAction('mode_split');
        await sleep(300);
        const content = document.querySelector('#editor .cm-content');
        content.focus();
        content.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Home', code: 'Home', ctrlKey: true, bubbles: true, cancelable: true,
        }));
        await sleep(100);
        await window.__t.scrollEditorToLine(120);
        await sleep(500);
        const before = {
          editor: window.__t.editorTopLine(),
          preview: window.__t.previewTopLine(),
        };
        const cont = document.getElementById('preview').parentElement;
        const cr = cont.getBoundingClientRect();
        const blocks = [...document.querySelectorAll('#preview [data-md-editable="1"]')];
        let target = null;
        for (const el of blocks) {
          const r = el.getBoundingClientRect();
          if (r.height > 0 && r.top > cr.top + 60 && r.bottom < cr.bottom - 60) {
            target = el;
            break;
          }
        }
        if (!target) return { error: 'no editable block in current preview viewport' };
        const r = target.getBoundingClientRect();
        target.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(40, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(250);
        if (target.getAttribute('contenteditable') !== 'true') {
          return { error: 'double-click did not enter preview editing' };
        }
        target.textContent = (target.textContent || '') + ' MKUNDO';
        target.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        window.MKPreviewEdit.commit();
        await sleep(350);
        const afterEdit = {
          editor: window.__t.editorTopLine(),
          preview: window.__t.previewTopLine(),
          len: (window.__lastContent || '').length,
        };
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true,
        }));
        await sleep(600);
        await raf2();
        await sleep(250);
        const afterUndo = {
          editor: window.__t.editorTopLine(),
          preview: window.__t.previewTopLine(),
          len: (window.__lastContent || '').length,
        };
        return { before, afterEdit, afterUndo };
      })()`);
      console.log('\n=== UNDO SCROLL TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const ok = !out.error &&
        out.before.editor > 80 &&
        out.afterEdit.editor > 80 &&
        out.afterUndo.editor > 80 &&
        out.afterUndo.preview > 80;
      console.log('undo keeps split-view scroll: ' + (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--bold-test')) {
      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const keyB = (target) => target.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'b', code: 'KeyB', ctrlKey: true, bubbles: true, cancelable: true,
        }));
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(250);

        // 1) 无选区：Ctrl+B 开关目录
        const cm = document.querySelector('#editor .cm-content');
        cm.focus();
        await sleep(80);
        const tocBefore = window.__t.tocHidden();
        keyB(cm);
        await sleep(150);
        const tocAfter = window.__t.tocHidden();
        keyB(cm);
        await sleep(150);
        const tocRestored = window.__t.tocHidden();

        // 2) 预览编辑态有选区：Ctrl+B 加粗，不切换目录
        //    只挑有实际文字的块（README 里有纯空白段落，选中它无法验证加粗）
        const blocks = [...document.querySelectorAll('#preview [data-md-editable="1"]')]
          .filter((el) => el.getBoundingClientRect().height > 0 &&
            (el.textContent || '').trim().length > 4 &&
            !el.querySelector('img'));
        if (!blocks.length) return { error: 'no editable block in preview' };
        const target = blocks[Math.min(2, blocks.length - 1)];
        target.scrollIntoView({ block: 'center' });
        await sleep(450);
        const r = target.getBoundingClientRect();
        target.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(30, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(250);
        if (target.getAttribute('contenteditable') !== 'true') {
          return { error: 'double-click did not enter preview editing' };
        }
        const range = document.createRange();
        range.selectNodeContents(target);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        const tocBeforePreview = window.__t.tocHidden();
        keyB(target);
        await sleep(350);
        const html = target.innerHTML || '';
        const previewBold = /<(b|strong)\\b|font-weight/i.test(html);
        const tocAfterPreview = window.__t.tocHidden();
        window.MKPreviewEdit.commit();
        await sleep(250);

        // 3) 编辑区有选区：Ctrl+B 加粗，不切换目录（放在最后，整篇加粗会破坏预览语法）
        window.MKMenuAction('select_all');
        await sleep(150);
        const activeBeforeB = document.activeElement;
        keyB(document.querySelector('#editor .cm-content'));
        await sleep(500);
        const md = window.__lastContent || '';
        const editorBold = md.startsWith('**') && md.endsWith('**');
        const tocAfterBold = window.__t.tocHidden();

        return {
          toc: { tocBefore, tocAfter, tocRestored },
          preview: { previewBold, tocBeforePreview, tocAfterPreview, html: html.slice(0, 80) },
          editor: {
            editorBold, tocAfterBold, mdHead: md.slice(0, 20),
            toggleApi: !!(window.Toolbar && window.Toolbar.toggleBold),
            activeClass: activeBeforeB ? activeBeforeB.className : null,
            cmFocused: document.querySelector('#editor .cm-content')
              .classList.contains('cm-focused'),
          },
        };
      })()`);
      console.log('\n=== CTRL+B TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const ok = !out.error &&
        out.toc.tocBefore !== out.toc.tocAfter &&
        out.toc.tocBefore === out.toc.tocRestored &&
        out.editor.editorBold &&
        out.editor.tocAfterBold === out.toc.tocRestored &&
        out.preview.previewBold &&
        out.preview.tocBeforePreview === out.preview.tocAfterPreview;
      console.log('Ctrl+B selection bold + empty TOC toggle: ' + (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--shortcuts')) {
      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const lines = () => String(window.__lastContent || '').split('\\n');
        const mode = () => {
          const el = document.getElementById('main');
          return el ? el.getAttribute('data-mode') : null;
        };
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(300);
        const cm = document.querySelector('#editor .cm-content');
        cm.focus();
        await sleep(100);

        const goLine = async (n) => {
          key(cm, 'Home', 'Home', { ctrlKey: true });
          await sleep(50);
          for (let i = 1; i < n; i++) {
            key(cm, 'ArrowDown', 'ArrowDown');
            await sleep(30);
          }
          await sleep(80);
        };
        const selectLine = async () => {
          key(cm, 'End', 'End');
          key(cm, 'Home', 'Home', { shiftKey: true });
          await sleep(100);
        };
        const undo = async () => {
          key(cm, 'z', 'KeyZ', { ctrlKey: true });
          await sleep(220);
        };

        const results = {};

        // 1) 行内格式（选中整行后逐个测试，再撤销）
        await goLine(3);
        await selectLine();
        key(cm, 'i', 'KeyI', { ctrlKey: true });
        await sleep(220);
        results.italic = lines()[2];
        await undo();

        await goLine(3);
        await selectLine();
        key(cm, 'x', 'KeyX', { ctrlKey: true, shiftKey: true });
        await sleep(220);
        results.strike = lines()[2];
        await undo();

        await goLine(3);
        await selectLine();
        key(cm, 'e', 'KeyE', { ctrlKey: true });
        await sleep(220);
        results.inlineCode = lines()[2];
        await undo();

        await goLine(3);
        await selectLine();
        key(cm, 'u', 'KeyU', { ctrlKey: true });
        await sleep(220);
        results.underline = lines()[2];
        await undo();

        await goLine(3);
        await selectLine();
        key(cm, 'b', 'KeyB', { ctrlKey: true });
        await sleep(220);
        results.bold = lines()[2];
        await undo();

        // 2) 行内格式无选区不生效（Ctrl+I 不再触发 CodeMirror 选择节点）
        await goLine(3);
        key(cm, 'Home', 'Home');
        key(cm, 'i', 'KeyI', { ctrlKey: true });
        await sleep(220);
        results.italicNoSelection = lines()[2];

        // 3) 段落格式：标题 / 正文
        await goLine(3);
        key(cm, '1', 'Digit1', { ctrlKey: true });
        await sleep(200);
        results.heading1 = lines()[2];
        key(cm, '0', 'Digit0', { ctrlKey: true });
        await sleep(200);
        results.paragraph = lines()[2];

        // 4) 标题级别升降
        key(cm, '2', 'Digit2', { ctrlKey: true });
        await sleep(150);
        key(cm, ']', 'BracketRight', { ctrlKey: true, shiftKey: true });
        await sleep(200);
        results.levelPromote = lines()[2];
        key(cm, '[', 'BracketLeft', { ctrlKey: true, shiftKey: true });
        await sleep(200);
        results.levelDemote = lines()[2];
        key(cm, '0', 'Digit0', { ctrlKey: true });
        await sleep(150);

        // 5) 列表三连：无序 / 有序 / 任务
        key(cm, '8', 'Digit8', { ctrlKey: true, shiftKey: true });
        await sleep(200);
        results.ul = lines()[2];
        key(cm, '7', 'Digit7', { ctrlKey: true, shiftKey: true });
        await sleep(200);
        results.ol = lines()[2];
        key(cm, 'c', 'KeyC', { altKey: true });
        await sleep(200);
        results.task = lines()[2];
        key(cm, 'c', 'KeyC', { altKey: true });
        await sleep(200);
        results.taskOff = lines()[2];

        // 6) Ctrl+K：有选区时打开链接弹窗
        await selectLine();
        key(cm, 'k', 'KeyK', { ctrlKey: true });
        await sleep(250);
        const modal = document.getElementById('tb-link-modal');
        results.linkModal = !!(modal && !modal.classList.contains('hidden'));
        if (modal) {
          modal.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
          }));
          await sleep(150);
        }

        // 7) 视图模式快捷键：Ctrl+Shift+1 / 2
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true,
          bubbles: true, cancelable: true,
        }));
        await sleep(250);
        results.modeEdit = mode();
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: '2', code: 'Digit2', ctrlKey: true, shiftKey: true,
          bubbles: true, cancelable: true,
        }));
        await sleep(250);
        results.modeSplit = mode();

        return { results, md: lines().slice(0, 5).join('\\n') };
      })()`);
      console.log('\n=== SHORTCUTS TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const r = out.results || {};
      const ok = r.italic === '*普通段落文字。*' &&
        r.strike === '~~普通段落文字。~~' &&
        r.inlineCode === '`普通段落文字。`' &&
        r.underline === '<ins>普通段落文字。</ins>' &&
        r.bold === '**普通段落文字。**' &&
        r.italicNoSelection === '普通段落文字。' &&
        r.heading1 === '# 普通段落文字。' &&
        r.paragraph === '普通段落文字。' &&
        r.levelPromote === '# 普通段落文字。' &&
        r.levelDemote === '## 普通段落文字。' &&
        r.ul === '- 普通段落文字。' &&
        r.ol === '1. 普通段落文字。' &&
        r.task === '- [ ] 普通段落文字。' &&
        r.taskOff === '普通段落文字。' &&
        r.linkModal === true &&
        r.modeEdit === 'edit' &&
        r.modeSplit === 'split';
      console.log('format shortcuts: ' + (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--preview-blocks')) {
      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const md = () => String(window.__lastContent || '');
        const lines = () => md().split('\\n');
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(350);

        const results = {};
        const editable = () => [...document.querySelectorAll(
          '#preview [data-md-editable="1"]')].find((el) =>
          el.textContent.includes('普通段落文字'));
        let target = editable();
        if (!target) return { error: 'paragraph block not found' };
        target.scrollIntoView({ block: 'center' });
        await sleep(400);
        let r = target.getBoundingClientRect();
        target.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(30, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(250);
        results.entered = document.activeElement === target &&
          target.getAttribute('contenteditable') === 'true';
        if (!results.entered) return { error: 'double-click did not enter edit', results };

        key(target, '1', 'Digit1', { ctrlKey: true });
        await sleep(450);
        results.heading1 = lines()[2];
        results.editableAfterHeading = !!document.querySelector(
          '#preview h1[data-md-editable="1"][contenteditable="true"]');

        const active1 = document.activeElement;
        key(active1, '0', 'Digit0', { ctrlKey: true });
        await sleep(450);
        results.paragraph = lines()[2];

        const active2 = document.activeElement;
        key(active2, '8', 'Digit8', { ctrlKey: true, shiftKey: true });
        await sleep(450);
        results.ul = lines()[2];

        const active3 = document.activeElement;
        key(active3, 'c', 'KeyC', { altKey: true });
        await sleep(450);
        results.task = lines()[2];

        const active4 = document.activeElement;
        key(active4, '7', 'Digit7', { ctrlKey: true, shiftKey: true });
        await sleep(450);
        results.ol = lines()[2];

        const active5 = document.activeElement;
        key(active5, '0', 'Digit0', { ctrlKey: true });
        await sleep(450);
        results.final = lines()[2];

        return { results, exitEdit: (() => {
          window.MKPreviewEdit.commit();
          return true;
        })() };
      })()`);
      console.log('\n=== PREVIEW BLOCK FORMAT TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const r = out.results || {};
      const ok = !out.error &&
        r.entered === true &&
        r.heading1 === '# 普通段落文字。' &&
        r.editableAfterHeading === true &&
        r.paragraph === '普通段落文字。' &&
        r.ul === '- 普通段落文字。' &&
        r.task === '- [ ] 普通段落文字。' &&
        r.ol === '1. 普通段落文字。' &&
        r.final === '普通段落文字。';
      console.log('preview block format: ' + (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--table-number')) {
      // 1) 光标进入 P0 单元格后应出现 ⚡ 序号按钮
      const before = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(300);
        const cm = document.querySelector('#editor .cm-content');
        cm.focus();
        await sleep(60);
        key(cm, 'Home', 'Home', { ctrlKey: true });
        key(cm, 'ArrowDown', 'ArrowDown');
        key(cm, 'ArrowDown', 'ArrowDown');
        key(cm, 'Home', 'Home');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight');
        await sleep(350);
        const floats = [...document.querySelectorAll('.cm-table-number-float')];
        const visible = floats.some((el) => el.style.display !== 'none');
        return { visible, text: String(window.__lastContent || '').split('\\n')[2] };
      })()`);
      console.log('\n=== TABLE NUMBER TEST ===');
      console.log('P0 cell float button: ' + JSON.stringify(before));

      // 2) 把 P0 改成 P1，后续行应自动续号为 P2 / P3 / P4
      await evaluate(cdp, `(async () => {
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const cm = document.querySelector('#editor .cm-content');
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        await new Promise((r) => setTimeout(r, 120));
        return true;
      })()`);
      await sleep(150);
      await cdp.send('Input.insertText', { text: 'P1' });
      await sleep(500);
      const after = await evaluate(cdp, `(async () => {
        const lines = String(window.__lastContent || '').split('\\n');
        return { lines: lines.slice(2, 7), floats: [...document.querySelectorAll('.cm-table-number-float')]
          .some((el) => el.style.display !== 'none') };
      })()`);
      console.log('after edit P0->P1: ' + JSON.stringify(after));
      const ok = before.visible === true &&
        /^\|\s*P1\s*\|/.test(after.lines[0] || '') &&
        /^\|\s*P2\s*\|/.test(after.lines[1] || '') &&
        /^\|\s*P3\s*\|/.test(after.lines[2] || '') &&
        /^\|\s*P4\s*\|/.test(after.lines[3] || '');

      // 3) 把首行改成更大的 P6，后续行应从 P7 继续（不能因为“数值变小”而停止续号）
      await evaluate(cdp, `(async () => {
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const cm = document.querySelector('#editor .cm-content');
        key(cm, 'Home', 'Home');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        await new Promise((r) => setTimeout(r, 120));
        return true;
      })()`);
      await sleep(150);
      await cdp.send('Input.insertText', { text: 'P6' });
      await sleep(500);
      const jumped = await evaluate(cdp, `(async () => {
        const lines = String(window.__lastContent || '').split('\\n');
        return { lines: lines.slice(2, 6) };
      })()`);
      console.log('after edit P0->P6: ' + JSON.stringify(jumped));
      const okJumped = /^\|\s*P6\s*\|/.test(jumped.lines[0] || '') &&
        /^\|\s*P7\s*\|/.test(jumped.lines[1] || '') &&
        /^\|\s*P8\s*\|/.test(jumped.lines[2] || '') &&
        /^\|\s*P9\s*\|/.test(jumped.lines[3] || '');
      console.log('renumber from new start (P6): ' +
        (okJumped ? 'PASS' : 'FAIL'));
      if (!okJumped) {
        process.exitCode = 1;
        return;
      }

      const okFinal = ok;
      console.log('prefixed table auto-number: ' + (okFinal ? 'PASS' : 'FAIL'));
      process.exitCode = okFinal ? 0 : 1;
      return;
    }

    if (process.argv.includes('--table-number-preview')) {
      // 预览内编辑表格序号：P0 -> P6 后，后续行应从 P7 继续
      const info = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(400);
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        if (!cell) return { error: 'cell not found' };
        cell.scrollIntoView({ block: 'center' });
        await sleep(450);
        const r = cell.getBoundingClientRect();
        return {
          x: r.left + Math.min(24, r.width / 2),
          y: r.top + r.height / 2,
          text: (cell.textContent || '').trim(),
        };
      })()`);
      if (info.error) throw new Error(info.error);
      console.log('\n=== PREVIEW TABLE NUMBER TEST ===');
      console.log('before: ' + JSON.stringify(info));
      await mouseDblClickAt(cdp, info.x, info.y);
      await sleep(400);
      const entered = await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        if (!cell) return { error: 'cell gone' };
        return {
          editable: cell.getAttribute('contenteditable') === 'true',
          text: (cell.textContent || '').trim(),
        };
      })()`);
      if (!entered.editable) throw new Error('double-click did not enter cell edit');

      await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        const range = document.createRange();
        range.selectNodeContents(cell);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      })()`);
      await cdp.send('Input.insertText', { text: 'P6' });
      await sleep(300);
      await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        cell.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        return true;
      })()`);
      await sleep(900);
      const after = await evaluate(cdp, `(() => {
        const lines = String(window.__lastContent || '').split('\\n');
        return lines.slice(2, 6);
      })()`);
      console.log('after edit P0->P6: ' + JSON.stringify(after));
      const okPreview = /^\|\s*P6\s*\|/.test(after[0] || '') &&
        /^\|\s*P7\s*\|/.test(after[1] || '') &&
        /^\|\s*P8\s*\|/.test(after[2] || '') &&
        /^\|\s*P9\s*\|/.test(after[3] || '');
      console.log('preview cell renumber from new start: ' +
        (okPreview ? 'PASS' : 'FAIL'));
      process.exitCode = okPreview ? 0 : 1;
      return;
    }

    if (process.argv.includes('--table-number-manual')) {
      // 手动编号：把首行 P0 改成 P2（不自动续号），再选“自动编号”
      // 期望：P2、P3、P4、P5…
      const setup = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(350);
        const cm = document.querySelector('#editor .cm-content');
        cm.focus();
        await sleep(80);
        key(cm, 'Home', 'Home', { ctrlKey: true });
        key(cm, 'ArrowDown', 'ArrowDown');
        key(cm, 'ArrowDown', 'ArrowDown');
        key(cm, 'Home', 'Home');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight');
        await sleep(400);
        return {
          lines: String(window.__lastContent || '').split('\\n').slice(2, 6),
        };
      })()`);

      async function floatPoint() {
        const p = await evaluate(cdp, `(() => {
          const el = [...document.querySelectorAll('.cm-table-number-float')]
            .find((e) => e.style.display !== 'none');
          if (!el) return { error: 'number float button not visible' };
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (p.error) throw new Error(p.error);
        return p;
      }

      async function menuPoint(text) {
        const p = await evaluate(cdp, `(() => {
          const el = [...document.querySelectorAll('.list-auto-menu-item')]
            .find((e) => e.textContent.trim() === ${JSON.stringify(text)});
          if (!el) return { error: 'menu item not found: ' + ${JSON.stringify(text)} };
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (p.error) throw new Error(p.error);
        return p;
      }

      console.log('\n=== TABLE NUMBER MANUAL -> AUTO TEST ===');
      console.log('initial: ' + JSON.stringify(setup));

      let p = await floatPoint();
      await mouseClickAt(cdp, p.x, p.y);
      await sleep(250);
      let item = await menuPoint('手动编号');
      await mouseClickAt(cdp, item.x, item.y);
      await sleep(250);

      // 重新聚焦编辑区，把首行 P0 改成 P2（手动模式不应续号）
      await evaluate(cdp, `(() => {
        const cm = document.querySelector('#editor .cm-content');
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        cm.focus();
        key(cm, 'Home', 'Home');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        return true;
      })()`);
      await sleep(200);
      await cdp.send('Input.insertText', { text: 'P2' });
      await sleep(500);
      const manual = await evaluate(cdp, `(() => {
        const lines = String(window.__lastContent || '').split('\\n');
        return lines.slice(2, 6);
      })()`);
      console.log('after manual edit: ' + JSON.stringify(manual));

      // 选“自动编号”：期望从 P2 开始重排
      p = await floatPoint();
      await mouseClickAt(cdp, p.x, p.y);
      await sleep(250);
      item = await menuPoint('自动编号');
      await mouseClickAt(cdp, item.x, item.y);
      await sleep(600);
      const auto = await evaluate(cdp, `(() => {
        const lines = String(window.__lastContent || '').split('\\n');
        return lines.slice(2, 6);
      })()`);
      console.log('after auto restore: ' + JSON.stringify(auto));

      const manualOk = /^\|\s*P2\s*\|/.test(manual[0] || '') &&
        /^\|\s*P1\s*\|/.test(manual[1] || '');
      const autoOk = /^\|\s*P2\s*\|/.test(auto[0] || '') &&
        /^\|\s*P3\s*\|/.test(auto[1] || '') &&
        /^\|\s*P4\s*\|/.test(auto[2] || '') &&
        /^\|\s*P5\s*\|/.test(auto[3] || '');
      console.log('manual keeps values: ' + (manualOk ? 'PASS' : 'FAIL'));
      console.log('auto renumbers from P2: ' + (autoOk ? 'PASS' : 'FAIL'));
      process.exitCode = manualOk && autoOk ? 0 : 1;
      return;
    }

    if (process.argv.includes('--table-number-manual-preview')) {
      // 预览单元格：手动编号改 P0→P2，再选“自动编号”应从 P2 重排
      const info = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(400);
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        if (!cell) return { error: 'cell not found' };
        cell.scrollIntoView({ block: 'center' });
        await sleep(450);
        const r = cell.getBoundingClientRect();
        return {
          x: r.left + Math.min(24, r.width / 2),
          y: r.top + r.height / 2,
          text: (cell.textContent || '').trim(),
        };
      })()`);
      if (info.error) throw new Error(info.error);

      async function numFloatPoint() {
        const p = await evaluate(cdp, `(() => {
          const el = document.querySelector(
            '.preview-table-tool-float.cm-table-number-float');
          if (!el || el.style.display === 'none') {
            return { error: 'preview number float not visible' };
          }
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (p.error) throw new Error(p.error);
        return p;
      }

      async function numberMenuItem(text) {
        const p = await evaluate(cdp, `(() => {
          const el = [...document.querySelectorAll('.list-auto-menu-item')]
            .find((e) => e.textContent.trim() === ${JSON.stringify(text)});
          if (!el) return { error: 'menu item not found: ' + ${JSON.stringify(text)} };
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (p.error) throw new Error(p.error);
        return p;
      }

      console.log('\n=== PREVIEW TABLE MANUAL -> AUTO TEST ===');
      console.log('initial: ' + JSON.stringify(info));
      await mouseDblClickAt(cdp, info.x, info.y);
      await sleep(400);
      let p = await numFloatPoint();
      await mouseClickAt(cdp, p.x, p.y);
      await sleep(250);
      let item = await numberMenuItem('手动编号');
      await mouseClickAt(cdp, item.x, item.y);
      await sleep(350);

      // 菜单操作会提交并退出单元格编辑，需要重新双击进入编辑
      const cellPos = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        if (!cell) return { error: 'cell gone' };
        cell.scrollIntoView({ block: 'center' });
        await sleep(350);
        const r = cell.getBoundingClientRect();
        return { x: r.left + Math.min(24, r.width / 2), y: r.top + r.height / 2 };
      })()`);
      if (cellPos.error) throw new Error(cellPos.error);
      await mouseDblClickAt(cdp, cellPos.x, cellPos.y);
      await sleep(400);
      const reentered = await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        return !!(cell && cell.getAttribute('contenteditable') === 'true');
      })()`);
      if (!reentered) throw new Error('could not re-enter cell edit');

      await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        const range = document.createRange();
        range.selectNodeContents(cell);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      })()`);
      await cdp.send('Input.insertText', { text: 'P2' });
      await sleep(300);
      // 先退出单元格编辑提交修改：手动模式下不应自动续号
      await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        cell.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        return true;
      })()`);
      await sleep(700);
      const manual = await evaluate(cdp, `(() => {
        return String(window.__lastContent || '').split('\\n').slice(2, 6);
      })()`);
      console.log('after manual edit: ' + JSON.stringify(manual));

      // 重新双击单元格，点 ⚡ → 自动编号
      const cellAgain = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        if (!cell) return { error: 'cell gone' };
        cell.scrollIntoView({ block: 'center' });
        await sleep(350);
        const r = cell.getBoundingClientRect();
        return { x: r.left + Math.min(24, r.width / 2), y: r.top + r.height / 2 };
      })()`);
      if (cellAgain.error) throw new Error(cellAgain.error);
      await mouseDblClickAt(cdp, cellAgain.x, cellAgain.y);
      await sleep(400);
      p = await numFloatPoint();
      await mouseClickAt(cdp, p.x, p.y);
      await sleep(250);
      item = await numberMenuItem('自动编号');
      await mouseClickAt(cdp, item.x, item.y);
      await sleep(800);
      const auto = await evaluate(cdp, `(() => {
        return String(window.__lastContent || '').split('\\n').slice(2, 6);
      })()`);
      console.log('after auto restore: ' + JSON.stringify(auto));

      const manualOk = /^\|\s*P2\s*\|/.test(manual[0] || '') &&
        /^\|\s*P1\s*\|/.test(manual[1] || '');
      const autoOk = /^\|\s*P2\s*\|/.test(auto[0] || '') &&
        /^\|\s*P3\s*\|/.test(auto[1] || '') &&
        /^\|\s*P4\s*\|/.test(auto[2] || '') &&
        /^\|\s*P5\s*\|/.test(auto[3] || '');
      console.log('manual keeps values: ' + (manualOk ? 'PASS' : 'FAIL'));
      console.log('preview manual -> auto renumbers from P2: ' +
        (autoOk ? 'PASS' : 'FAIL'));
      process.exitCode = manualOk && autoOk ? 0 : 1;
      return;
    }

    if (process.argv.includes('--number-mode-table')) {
      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const lines = () => String(window.__lastContent || '').split('\\n');
        const items = () => [...document.querySelectorAll('.list-auto-menu-item')];
        const item = (text) => items().find((e) => e.textContent.trim() === text);
        const activeOf = (text) => {
          const e = item(text);
          return !!(e && e.classList.contains('is-active'));
        };
        const clickEl = (el) => { if (el) el.click(); };
        const editorCell = async () => {
          const cm = document.querySelector('#editor .cm-content');
          cm.focus();
          await sleep(60);
          key(cm, 'Home', 'Home', { ctrlKey: true });
          for (let i = 0; i < 4; i++) key(cm, 'ArrowDown', 'ArrowDown');
          key(cm, 'Home', 'Home');
          key(cm, 'ArrowRight', 'ArrowRight');
          key(cm, 'ArrowRight', 'ArrowRight');
          await sleep(380);
          return [...document.querySelectorAll('.cm-table-number-float')]
            .find((e) => e.style.display !== 'none');
        };

        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(400);
        const results = {};

        // 1) 编辑区设为手动
        clickEl(await editorCell());
        await sleep(250);
        results.editorBefore = { auto: activeOf('自动编号'), manual: activeOf('手动编号') };
        clickEl(item('手动编号'));
        await sleep(350);

        // 2) 预览单元格菜单应显示“手动编号”为当前模式
        let cell = document.querySelector('#preview td[data-md-row="1"][data-md-col="0"]');
        cell.scrollIntoView({ block: 'center' });
        await sleep(400);
        let r = cell.getBoundingClientRect();
        cell.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(20, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(350);
        clickEl(document.querySelector(
          '.preview-table-tool-float.cm-table-number-float'));
        await sleep(250);
        results.previewManual = {
          auto: activeOf('自动编号'), manual: activeOf('手动编号'),
        };
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        await sleep(150);

        // 3) 手动模式下改预览单元格 P0 -> P1：不应自动续号
        const range = document.createRange();
        range.selectNodeContents(cell);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('insertText', false, 'P1');
        await sleep(200);
        cell.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        await sleep(800);
        results.manualLines = lines().slice(4, 7);

        // 4) 预览里切回自动：应从当前值重排
        cell = document.querySelector('#preview td[data-md-row="1"][data-md-col="0"]');
        cell.scrollIntoView({ block: 'center' });
        await sleep(400);
        r = cell.getBoundingClientRect();
        cell.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(20, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(350);
        clickEl(document.querySelector(
          '.preview-table-tool-float.cm-table-number-float'));
        await sleep(250);
        results.previewAfterEdit = {
          auto: activeOf('自动编号'), manual: activeOf('手动编号'),
        };
        clickEl(item('自动编号'));
        await sleep(900);
        results.autoLines = lines().slice(4, 7);

        // 5) 编辑区菜单应同步显示自动
        clickEl(await editorCell());
        await sleep(250);
        results.editorAfter = {
          auto: activeOf('自动编号'), manual: activeOf('手动编号'),
        };
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        return results;
      })()`);
      console.log('\n=== TABLE NUMBER MODE SHARING TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const r = out;
      const manualLinesOk = /^\|\s*P1\s*\|/.test(r.manualLines[0] || '') &&
        /^\|\s*P1\s*\|/.test(r.manualLines[1] || '') &&
        /^\|\s*P2\s*\|/.test(r.manualLines[2] || '');
      const autoLinesOk = /^\|\s*P1\s*\|/.test(r.autoLines[0] || '') &&
        /^\|\s*P2\s*\|/.test(r.autoLines[1] || '') &&
        /^\|\s*P3\s*\|/.test(r.autoLines[2] || '');
      const ok = r.editorBefore.auto === true &&
        r.editorBefore.manual === false &&
        r.previewManual.manual === true &&
        r.previewManual.auto === false &&
        manualLinesOk &&
        r.previewAfterEdit.manual === true &&
        r.previewAfterEdit.auto === false &&
        autoLinesOk &&
        r.editorAfter.auto === true &&
        r.editorAfter.manual === false;
      console.log('table auto/manual shared across windows: ' +
        (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--number-mode-list')) {
      const setup = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const items = () => [...document.querySelectorAll('.list-auto-menu-item')];
        const item = (text) => items().find((e) => e.textContent.trim() === text);
        const activeOf = (text) => {
          const e = item(text);
          return !!(e && e.classList.contains('is-active'));
        };
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(400);
        const cm = document.querySelector('#editor .cm-content');
        cm.focus();
        await sleep(80);
        key(cm, 'Home', 'Home', { ctrlKey: true });
        for (let i = 0; i < 8; i++) key(cm, 'ArrowDown', 'ArrowDown');
        await sleep(400);
        const float = [...document.querySelectorAll('.cm-list-auto-float')]
          .find((e) => !e.classList.contains('cm-table-number-float') &&
            e.style.display !== 'none');
        if (!float) return { error: 'list float not visible' };
        float.click();
        await sleep(250);
        const before = { auto: activeOf('自动编号'), manual: activeOf('手动编号') };
        item('手动编号').click();
        await sleep(300);

        // 选中第二项的序号 “2”
        cm.focus();
        await sleep(80);
        key(cm, 'ArrowDown', 'ArrowDown');
        key(cm, 'Home', 'Home');
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        await sleep(150);
        return { before };
      })()`);
      if (setup.error) throw new Error(setup.error);
      await cdp.send('Input.insertText', { text: '5' });
      await sleep(500);

      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const lines = () => String(window.__lastContent || '').split('\\n');
        const items = () => [...document.querySelectorAll('.list-auto-menu-item')];
        const item = (text) => items().find((e) => e.textContent.trim() === text);
        const activeOf = (text) => {
          const e = item(text);
          return !!(e && e.classList.contains('is-active'));
        };
        const results = {};
        results.afterManualEdit = lines().slice(8, 11);

        // 预览：双击第一个列表项 → ⚡ 菜单应显示手动
        const li = document.querySelector('#preview ol li');
        if (!li) return { error: 'preview list item not found' };
        li.scrollIntoView({ block: 'center' });
        await sleep(400);
        const r = li.getBoundingClientRect();
        li.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(20, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(400);
        const float = document.querySelector('.preview-list-number-float');
        results.floatVisible = !!(float && float.style.display !== 'none');
        if (float) float.click();
        await sleep(250);
        results.previewMenu = {
          auto: activeOf('自动编号'), manual: activeOf('手动编号'),
        };
        item('自动编号').click();
        await sleep(900);
        results.afterAuto = lines().slice(8, 11);

        // 编辑区菜单应显示自动
        const cm = document.querySelector('#editor .cm-content');
        cm.focus();
        await sleep(80);
        key(cm, 'Home', 'Home', { ctrlKey: true });
        for (let i = 0; i < 8; i++) key(cm, 'ArrowDown', 'ArrowDown');
        await sleep(400);
        const efloat = [...document.querySelectorAll('.cm-list-auto-float')]
          .find((e) => !e.classList.contains('cm-table-number-float') &&
            e.style.display !== 'none');
        if (efloat) efloat.click();
        await sleep(250);
        results.editorAfter = {
          auto: activeOf('自动编号'), manual: activeOf('手动编号'),
        };
        document.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        return results;
      })()`);
      console.log('\n=== LIST NUMBER MODE SHARING TEST ===');
      console.log(JSON.stringify({ setup, out }, null, 2));
      const r = out;
      const manualKept = /^5\. 第二项/.test(r.afterManualEdit[1] || '');
      const autoRenumbered =
        /^1\. 第一项/.test(r.afterAuto[0] || '') &&
        /^2\. 第二项/.test(r.afterAuto[1] || '') &&
        /^3\. 第三项/.test(r.afterAuto[2] || '');
      const ok = setup.before.auto === true &&
        setup.before.manual === false &&
        manualKept &&
        r.floatVisible === true &&
        r.previewMenu.manual === true &&
        r.previewMenu.auto === false &&
        autoRenumbered &&
        r.editorAfter.auto === true &&
        r.editorAfter.manual === false;
      console.log('list auto/manual shared across windows: ' +
        (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--table-number-width')) {
      // P0 -> P10 -> P0：第二次改回单位数时不能续成 P01
      const setup = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(350);
        const cm = document.querySelector('#editor .cm-content');
        cm.focus();
        await sleep(80);
        key(cm, 'Home', 'Home', { ctrlKey: true });
        key(cm, 'ArrowDown', 'ArrowDown');
        key(cm, 'ArrowDown', 'ArrowDown');
        key(cm, 'Home', 'Home');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        await sleep(150);
        return String(window.__lastContent || '').split('\\n').slice(2, 6);
      })()`);
      console.log('\n=== TABLE NUMBER WIDTH TEST ===');
      console.log('initial: ' + JSON.stringify(setup));

      await cdp.send('Input.insertText', { text: 'P10' });
      await sleep(500);
      const after10 = await evaluate(cdp, `(() => {
        return String(window.__lastContent || '').split('\\n').slice(2, 6);
      })()`);
      console.log('editor P0->P10: ' + JSON.stringify(after10));

      await evaluate(cdp, `(() => {
        const cm = document.querySelector('#editor .cm-content');
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        key(cm, 'Home', 'Home');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight');
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        key(cm, 'ArrowRight', 'ArrowRight', { shiftKey: true });
        return true;
      })()`);
      await sleep(150);
      await cdp.send('Input.insertText', { text: 'P0' });
      await sleep(500);
      const after0 = await evaluate(cdp, `(() => {
        return String(window.__lastContent || '').split('\\n').slice(2, 6);
      })()`);
      console.log('editor P10->P0: ' + JSON.stringify(after0));

      // 预览路径同样测试
      const p1 = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        cell.scrollIntoView({ block: 'center' });
        await sleep(400);
        const r = cell.getBoundingClientRect();
        cell.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(20, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(350);
        const range = document.createRange();
        range.selectNodeContents(cell);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return !!(cell.getAttribute('contenteditable') === 'true');
      })()`);
      if (!p1) throw new Error('preview cell edit failed');
      await cdp.send('Input.insertText', { text: 'P10' });
      await sleep(250);
      await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        cell.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        return true;
      })()`);
      await sleep(800);
      const pAfter10 = await evaluate(cdp, `(() => {
        return String(window.__lastContent || '').split('\\n').slice(2, 6);
      })()`);
      console.log('preview P0->P10: ' + JSON.stringify(pAfter10));

      await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        cell.scrollIntoView({ block: 'center' });
        await sleep(350);
        const r = cell.getBoundingClientRect();
        cell.dispatchEvent(new MouseEvent('dblclick', {
          bubbles: true, cancelable: true,
          clientX: r.left + Math.min(20, r.width / 2),
          clientY: r.top + r.height / 2,
        }));
        await sleep(350);
        const range = document.createRange();
        range.selectNodeContents(cell);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      })()`);
      await cdp.send('Input.insertText', { text: 'P0' });
      await sleep(250);
      await evaluate(cdp, `(() => {
        const cell = document.querySelector(
          '#preview table td[data-md-row="1"][data-md-col="0"]');
        cell.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
        }));
        return true;
      })()`);
      await sleep(800);
      const pAfter0 = await evaluate(cdp, `(() => {
        return String(window.__lastContent || '').split('\\n').slice(2, 6);
      })()`);
      console.log('preview P10->P0: ' + JSON.stringify(pAfter0));

      const ok10 = /^\|\s*P10\s*\|/.test(after10[0] || '') &&
        /^\|\s*P11\s*\|/.test(after10[1] || '') &&
        /^\|\s*P12\s*\|/.test(after10[2] || '');
      const ok0 = /^\|\s*P0\s*\|/.test(after0[0] || '') &&
        /^\|\s*P1\s*\|/.test(after0[1] || '') &&
        /^\|\s*P2\s*\|/.test(after0[2] || '') &&
        /^\|\s*P3\s*\|/.test(after0[3] || '');
      const pOk10 = /^\|\s*P10\s*\|/.test(pAfter10[0] || '') &&
        /^\|\s*P11\s*\|/.test(pAfter10[1] || '');
      const pOk0 = /^\|\s*P0\s*\|/.test(pAfter0[0] || '') &&
        /^\|\s*P1\s*\|/.test(pAfter0[1] || '') &&
        /^\|\s*P2\s*\|/.test(pAfter0[2] || '') &&
        /^\|\s*P3\s*\|/.test(pAfter0[3] || '');
      const ok = ok10 && ok0 && pOk10 && pOk0;
      console.log('table number width after raising/lowering: ' +
        (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--dialog-guard')) {
      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const calls = [];
        window.pywebview.api.open_file_dialog = async () => {
          calls.push(performance.now());
          await sleep(250);
          return { ok: false, cancelled: true };
        };
        const t0 = performance.now();
        const key = {
          key: 'o', code: 'KeyO', ctrlKey: true,
          bubbles: true, cancelable: true,
        };
        document.dispatchEvent(new KeyboardEvent('keydown', key));
        document.dispatchEvent(new KeyboardEvent('keydown', key));
        await sleep(1000);
        return {
          calls: calls.length,
          firstDelay: calls.length ? Math.round(calls[0] - t0) : null,
          status: (document.getElementById('status') || {}).textContent || '',
        };
      })()`);
      console.log('\n=== NATIVE DIALOG GUARD TEST ===');
      console.log(JSON.stringify(out));
      const ok = out.calls === 1 && out.firstDelay >= 40;
      console.log('single native dialog + deferred invoke: ' +
        (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
    }

    if (process.argv.includes('--preview-inline')) {
      const out = await evaluate(cdp, `(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const key = (el, key, code, opts) => el.dispatchEvent(new KeyboardEvent(
          'keydown', Object.assign({ key, code, bubbles: true, cancelable: true }, opts || {})));
        const lines = () => String(window.__lastContent || '').split('\\n');
        window.ZoomBar.setValue(100);
        await sleep(250);
        window.MKMenuAction('mode_split');
        await sleep(350);

        const results = {};
        const findBlock = (text) => [...document.querySelectorAll(
          '#preview [data-md-editable="1"]')].find((el) =>
          (el.textContent || '').includes(text));
        const enter = async (text) => {
          const el = findBlock(text);
          if (!el) return null;
          el.scrollIntoView({ block: 'center' });
          await sleep(350);
          const r = el.getBoundingClientRect();
          el.dispatchEvent(new MouseEvent('dblclick', {
            bubbles: true, cancelable: true,
            clientX: r.left + Math.min(30, r.width / 2),
            clientY: r.top + r.height / 2,
          }));
          await sleep(250);
          return el.getAttribute('contenteditable') === 'true' ? el : null;
        };
        const selectAll = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        };

        // 1) 预览编辑态：Ctrl+E 行内代码
        let el = await enter('普通段落文字');
        if (!el) return { error: 'paragraph not found' };
        selectAll(el);
        key(el, 'e', 'KeyE', { ctrlKey: true });
        await sleep(300);
        results.codeDom = !!document.querySelector(
          '#preview code, #preview [data-md-editable="1"] code');
        window.MKPreviewEdit.commit();
        await sleep(350);
        results.inlineCode = lines()[2];

        // 2) 预览编辑态：Ctrl+K 链接（保持编辑态 + 弹窗）
        el = await enter('第二段文字');
        if (!el) return { error: 'second paragraph not found' };
        selectAll(el);
        key(el, 'k', 'KeyK', { ctrlKey: true });
        await sleep(300);
        const modal = document.getElementById('tb-link-modal');
        results.modalOpen = !!(modal && !modal.classList.contains('hidden'));
        results.stillEditing = !!(window.MKPreviewEdit &&
          window.MKPreviewEdit.isActive());
        if (modal) {
          modal.querySelector('.tb-link-url').value = 'example.com';
          modal.querySelector('.tb-link-confirm').click();
          await sleep(400);
        }
        results.linkDom = !!document.querySelector(
          '#preview a[href="https://example.com"]');
        results.modalClosed = !(modal && !modal.classList.contains('hidden'));
        window.MKPreviewEdit.commit();
        await sleep(350);
        results.linkLine = lines()[4];
        return { results, md: lines().slice(0, 5).join('\\n') };
      })()`);
      console.log('\n=== PREVIEW INLINE FORMAT TEST ===');
      console.log(JSON.stringify(out, null, 2));
      const r = out.results || {};
      const ok = !out.error &&
        r.codeDom === true &&
        r.inlineCode === '`普通段落文字。`' &&
        r.modalOpen === true &&
        r.stillEditing === true &&
        r.linkDom === true &&
        r.linkLine === '[第二段文字。](https://example.com)' &&
        r.modalClosed === true;
      console.log('preview inline code + link: ' + (ok ? 'PASS' : 'FAIL'));
      process.exitCode = ok ? 0 : 1;
      return;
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
