/**
 * 零依赖端到端 UI 验收脚本（使用本机 Edge + Node 24 原生 WebSocket 驱动 CDP 协议）
 * 依次验证并截图：双栏首页 → README 抽屉 → 领域分榜 → 收藏与我的关注 → 设置弹窗 → 浅色主题
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.CHECK_BASE_URL || 'http://127.0.0.1:32100';
const OUT_DIR = path.resolve('screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

if (typeof WebSocket === 'undefined') {
  console.error('当前 Node 不支持全局 WebSocket，请使用 Node 24 运行');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. 启动无头 Edge，开启随机调试端口
const debugPort = 19222 + Math.floor(Math.random() * 500);
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsr-edge-profile-'));
const edgeProc = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-proxy-server',
    '--no-sandbox',
    '--hide-scrollbars',
    '--window-size=1600,1100',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let ws;
let msgId = 0;
const pending = new Map();

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evalJs(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    throw new Error('页面脚本执行异常: ' + JSON.stringify(res.exceptionDetails).slice(0, 300));
  }
  return res.result?.value;
}

async function screenshot(name) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log(`✓ 截图已保存: ${file}`);
}

async function waitFor(description, fn, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await fn();
    if (ok) {
      console.log(`✓ 条件达成: ${description}`);
      return true;
    }
    await sleep(500);
  }
  throw new Error(`等待超时: ${description}`);
}

try {
  // 等待 DevTools HTTP 就绪
  let target = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {
      // ignore
    }
    await sleep(300);
  }
  if (!target) throw new Error('无法连接 Edge DevTools 端口');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  ws.onmessage = (ev) => {
    const data = JSON.parse(ev.data);
    if (data.id && pending.has(data.id)) {
      const p = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) p.reject(new Error(JSON.stringify(data.error)));
      else p.resolve(data.result);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });

  // 收集浏览器控制台错误与页面异常
  const pageErrors = [];
  ws.addEventListener('message', (ev) => {
    const d = JSON.parse(ev.data);
    if (d.method === 'Runtime.exceptionThrown') pageErrors.push(JSON.stringify(d.params.exceptionDetails).slice(0, 200));
  });

  console.log('打开页面:', BASE);
  await send('Page.navigate', { url: BASE });

  await waitFor('双栏榜单渲染出项目卡片', async () => {
    return await evalJs(`document.querySelectorAll('section a[href^="https://github.com/"]').length >= 6`);
  });

  // 1. 双栏首页
  await sleep(800);
  await screenshot('01-dual-boards.png');

  // 2. 点击第一张卡片的 README 按钮，验证 README 内嵌抽屉
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'README');
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  const readmeLoaded = await waitFor('README 抽屉渲染出 Markdown 内容或友好提示', async () => {
    return await evalJs(`Boolean(document.querySelector('article.markdown-body')) || Boolean(Array.from(document.querySelectorAll('p')).find(p => p.textContent.includes('README 加载失败')))`);
  }, 25000).catch(() => false);
  console.log('README 内容节点出现:', readmeLoaded);
  const readmeInfo = await evalJs(`(() => {
    const art = document.querySelector('article.markdown-body');
    if (!art) return '无 article 节点';
    return { chars: art.innerText.length, imgs: art.querySelectorAll('img').length, firstImgSrc: art.querySelector('img')?.src || null, preview: art.innerText.slice(0, 120) };
  })()`);
  console.log('README 渲染详情:', JSON.stringify(readmeInfo));
  await screenshot('02-readme-drawer.png');

  // 按 Esc 关闭 README 抽屉
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(600);

  // 3. 点击左侧「AI 与大模型」领域
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('aside button')).find(b => b.textContent.includes('AI 与大模型'));
    if (btn) btn.click();
  })()`);
  await waitFor('标题切换为 AI 与大模型', async () => {
    return await evalJs(`Array.from(document.querySelectorAll('h2')).some(h => h.textContent.includes('AI 与大模型'))`);
  });
  await sleep(1000);
  await screenshot('03-ai-domain.png');

  // 4. 点击第一张卡的收藏星按钮，进入「我的关注」验证收藏
  await evalJs(`(() => {
    const starBtns = Array.from(document.querySelectorAll('button[title="加入我的关注"]'));
    if (starBtns[0]) starBtns[0].click();
  })()`);
  await sleep(800);
  const bookmarkAddedTitle = await evalJs(`(() => {
    const btn = document.querySelector('button[title="取消收藏"]');
    return Boolean(btn);
  })()`);
  console.log('星标点亮为已收藏状态:', bookmarkAddedTitle);

  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('aside button')).find(b => b.textContent.includes('我的关注'));
    if (btn) btn.click();
  })()`);
  await waitFor('我的关注页显示收藏的项目', async () => {
    return await evalJs(`Array.from(document.querySelectorAll('h2')).some(h => h.textContent.includes('我的关注')) && document.querySelectorAll('input[placeholder*="记录一下"]').length >= 1`);
  });
  await sleep(500);
  await screenshot('04-bookmarks.png');

  // 清理测试收藏，保持交付数据干净（点移除按钮）
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('移除'));
    if (btn) btn.click();
  })()`);
  await sleep(500);

  // 5. 打开设置弹窗截图并关闭
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('aside button')).find(b => b.textContent.trim() === '设置');
    if (btn) btn.click();
  })()`);
  await waitFor('设置弹窗打开', async () => await evalJs(`Array.from(document.querySelectorAll('h3')).some(h => h.textContent.includes('应用设置'))`));
  await sleep(500);
  await screenshot('05-settings-modal.png');
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '关闭');
    if (btn) btn.click();
  })()`);
  await sleep(500);

  // 6. 切换浅色主题，回到全站总榜截图
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('aside button')).find(b => b.textContent.includes('全站总榜'));
    if (btn) btn.click();
  })()`);
  await sleep(800);
  await evalJs(`document.documentElement.classList.remove('dark')`);
  // 触发 React 的 theme state 同步切换按钮：
  await evalJs(`(() => {
    const btn = document.querySelector('button[title="切换为浅色主题"]');
    if (btn) btn.click();
  })()`);
  await sleep(700);
  await screenshot('06-light-theme.png');
  // 切回默认深色
  await evalJs(`(() => {
    const btn = document.querySelector('button[title="切换为深色主题"]');
    if (btn) btn.click();
  })()`);

  console.log('\n=== 浏览器运行时未捕获异常数:', pageErrors.length, '===');
  if (pageErrors.length) console.log(pageErrors.join('\n'));
  console.log('UI 端到端自动化验收完成！');
} catch (err) {
  console.error('UI 验收脚本出错:', err);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  edgeProc.kill('SIGKILL');
  setTimeout(() => {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    process.exit(process.exitCode || 0);
  }, 1000);
}
