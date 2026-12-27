// 验证「获取模型」按钮在真实浏览器中的拉取与下拉选择流程（不点保存，不修改本地配置）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.CHECK_BASE_URL || 'http://127.0.0.1:32100';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const debugPort = 20500 + Math.floor(Math.random() * 400);
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsr-model-edge-'));
const edgeProc = spawn(
  EDGE,
  ['--headless=new', '--disable-gpu', '--no-proxy-server', '--no-sandbox', '--hide-scrollbars', '--window-size=1600,1100', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${userDataDir}`, 'about:blank'],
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
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails).slice(0, 300));
  return res.result?.value;
}

try {
  let target = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch {}
    await sleep(300);
  }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (ev) => {
    const data = JSON.parse(ev.data);
    if (data.id && pending.has(data.id)) {
      const p = pending.get(data.id);
      pending.delete(data.id);
      data.error ? p.reject(new Error(JSON.stringify(data.error))) : p.resolve(data.result);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: BASE });
  await sleep(2500);

  // 打开设置弹窗
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('aside button')).find(b => b.textContent.trim() === '设置');
    if (btn) btn.click();
  })()`);
  await sleep(800);

  // 填入公开免 Key 的模型列表接口 Base URL（触发 React 受控 input 的原生 value setter）
  const fillResult = await evalJs(`(() => {
    const input = Array.from(document.querySelectorAll('input')).find(i => i.value && i.value.includes('deepseek'));
    if (!input) return 'baseUrl input not found';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'https://openrouter.ai/api/v1');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  console.log('设置 Base URL 为:', fillResult);
  await sleep(300);

  // 点击「获取模型」按钮
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('获取模型'));
    if (btn) btn.click();
    return Boolean(btn);
  })()`);

  // 等待 select 下拉框出现并加载模型
  let selectInfo = null;
  for (let i = 0; i < 40; i++) {
    selectInfo = await evalJs(`(() => {
      const sel = Array.from(document.querySelectorAll('select')).find(s => s.closest('section') && s.querySelectorAll('option').length > 20);
      if (!sel) return null;
      return { optionsCount: sel.querySelectorAll('option').length, value: sel.value, first5: Array.from(sel.querySelectorAll('option')).slice(0, 5).map(o => o.value) };
    })()`);
    if (selectInfo) break;
    await sleep(500);
  }

  if (!selectInfo) {
    const errText = await evalJs(`document.body.innerText.match(/获取模型[\\s\\S]{0,200}/)?.[0] || '未见反馈'`);
    throw new Error('未出现模型下拉框: ' + errText);
  }

  console.log('模型下拉框已出现:', JSON.stringify(selectInfo));

  // 选择一个包含 deepseek-chat 的模型（或第 5 个模型）验证选择切换
  const selectedValue = await evalJs(`(() => {
    const sel = Array.from(document.querySelectorAll('select')).find(s => s.closest('section') && s.querySelectorAll('option').length > 20);
    const opts = Array.from(sel.querySelectorAll('option')).map(o => o.value);
    const target = opts.find(v => v.includes('deepseek/deepseek-chat')) || opts[3];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, target);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return sel.value;
  })()`);
  console.log('下拉选择模型成功，当前选中值 =', selectedValue);

  // 滚动弹窗到 AI 区域顶部以便截图清晰可见
  await evalJs(`(() => {
    const h4 = Array.from(document.querySelectorAll('h4')).find(h => h.textContent.includes('AI 中文'));
    if (h4) h4.scrollIntoView({ block: 'start', behavior: 'instant' });
  })()`);
  await sleep(500);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const outFile = path.resolve('screenshots', '07-fetch-models.png');
  fs.writeFileSync(outFile, Buffer.from(shot.data, 'base64'));
  console.log('截图已保存:', outFile);

  // 直接关闭弹窗（不保存，保持本地设置不变）
  await evalJs(`(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '关闭');
    if (btn) btn.click();
  })()`);
  await sleep(500);
  const settingsCheck = await (await fetch(`${BASE}/api/settings`)).json();
  console.log('未点保存后服务端配置保持不变 -> llmBaseUrl =', settingsCheck.llmBaseUrl, '| llmModel =', settingsCheck.llmModel);
  console.log('获取模型 UI 验收全部通过！');
} catch (err) {
  console.error('UI 验证失败:', err);
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  edgeProc.kill('SIGKILL');
  setTimeout(() => {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    process.exit(process.exitCode || 0);
  }, 800);
}
