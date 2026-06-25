// Claude Code 双模型 API 代理网关 - 管理面板
// 提供可视化界面管理路由配置

import 'dotenv/config';
import fetch from 'node-fetch';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '50mb' }));

// ============ 配置持久化 ============
const CONFIG_FILE = path.join(__dirname, 'routes.json');

// 默认路由配置
const DEFAULT_ROUTES = {
  'opus': {
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding',
    apiKey: process.env.OPUS_API_KEY || '',
    forwardModel: 'glm-latest',
    label: '火山引擎-GLM',
  },
  'sonnet': {
    baseUrl: 'https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic',
    apiKey: process.env.SONNET_API_KEY || '',
    forwardModel: 'xopglm51',
    label: '讯飞-GLM5.1',
  },
  'fable': {
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding',
    apiKey: process.env.OPUS_API_KEY || '',
    forwardModel: 'glm-latest',
    label: '火山引擎-GLM',
  },
  'haiku': {
    baseUrl: 'https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic',
    apiKey: process.env.SONNET_API_KEY || '',
    forwardModel: 'xopglm51',
    label: '讯飞-GLM5.1',
  },
};

// 加载路由配置（优先从文件，否则用默认值）
function loadRoutes() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      // 合并环境变量中的 key（环境变量优先级更高）
      for (const [, config] of Object.entries(data)) {
        if (process.env.OPUS_API_KEY && config.label?.includes('火山')) {
          config.apiKey = process.env.OPUS_API_KEY;
        }
        if (process.env.SONNET_API_KEY && config.label?.includes('讯飞')) {
          config.apiKey = process.env.SONNET_API_KEY;
        }
      }
      return data;
    }
  } catch (e) {
    console.error('[配置] 读取 routes.json 失败:', e.message);
  }
  return { ...DEFAULT_ROUTES };
}

function saveRoutes(routes) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(routes, null, 2), 'utf-8');
}

let ROUTES = loadRoutes();
const DEFAULT_ROUTE_KEY = 'sonnet';
const PORT = process.env.PROXY_PORT || 8080;
const REQUEST_TIMEOUT = parseInt(process.env.REQUEST_TIMEOUT || '120000', 10);

// ============ 请求统计 ============
const stats = {
  total: 0,
  byRoute: {},
  errors: 0,
  startTime: Date.now(),
};

function recordRequest(label, success) {
  stats.total++;
  stats.byRoute[label] = stats.byRoute[label] || { total: 0, errors: 0 };
  stats.byRoute[label].total++;
  if (!success) {
    stats.errors++;
    stats.byRoute[label].errors++;
  }
}

// ============ 工具函数 ============

function getRoute(model) {
  if (!model) return ROUTES[DEFAULT_ROUTE_KEY];
  const lower = model.toLowerCase();
  for (const [keyword, config] of Object.entries(ROUTES)) {
    if (lower.includes(keyword)) return config;
  }
  console.log(`[路由] 未知模型 "${model}"，使用默认路由`);
  return ROUTES[DEFAULT_ROUTE_KEY];
}

function rewriteModelInSSE(text, fromModel, toModel) {
  if (!toModel || fromModel === toModel) return text;
  return text
    .replaceAll(`"model":"${fromModel}"`, `"model":"${toModel}"`)
    .replaceAll(`"model": "${fromModel}"`, `"model": "${toModel}"`);
}

function rewriteModelInJSON(body, fromModel, toModel) {
  if (!toModel || fromModel === toModel) return body;
  return body
    .replaceAll(`"model":"${fromModel}"`, `"model":"${toModel}"`)
    .replaceAll(`"model": "${fromModel}"`, `"model": "${toModel}"`);
}

// ============ API 代理 ============

app.post('/v1/messages', async (req, res) => {
  const originalModel = req.body?.model || '';
  const route = getRoute(originalModel);
  const isStream = req.body?.stream === true;

  if (!route?.apiKey) {
    console.error(`[错误] 路由未配置 API Key`);
    res.status(503).json({
      type: 'error',
      error: { type: 'configuration_error', message: 'API Key 未配置，请在管理面板中配置' },
    });
    return;
  }

  const forwardBody = { ...req.body, model: route.forwardModel };
  console.log(`[请求] model=${originalModel} → ${route.forwardModel} | 路由→${route.label} | 流式=${isStream}`);

  const targetUrl = `${route.baseUrl}/v1/messages`;
  const forwardHeaders = {
    'Content-Type': 'application/json',
    'x-api-key': route.apiKey,
    'anthropic-version': req.headers['anthropic-version'] || '2023-06-01',
    'anthropic-beta': req.headers['anthropic-beta'] || '',
    'accept': isStream ? 'text/event-stream' : 'application/json',
  };

  try {
    const startTime = Date.now();

    const resp = await fetch(targetUrl, {
      method: 'POST',
      headers: forwardHeaders,
      body: JSON.stringify(forwardBody),
      timeout: REQUEST_TIMEOUT,
    });

    const elapsed = Date.now() - startTime;
    console.log(`[响应] 状态=${resp.status} | 耗时=${elapsed}ms`);

    if (!resp.ok) {
      const errorBody = await resp.text();
      console.error(`[错误] ${resp.status}: ${errorBody.substring(0, 500)}`);
      recordRequest(route.label, false);
      res.status(resp.status);
      res.setHeader('Content-Type', 'application/json');
      res.send(errorBody);
      return;
    }

    if (isStream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      // node-fetch 返回 Node Stream，使用 .on() 模式
      resp.body.on('data', (chunk) => {
        const text = chunk.toString('utf-8');
        const rewritten = rewriteModelInSSE(text, route.forwardModel, originalModel);
        res.write(rewritten);
      });

      resp.body.on('end', () => {
        res.end();
        recordRequest(route.label, true);
        console.log(`[流式] 传输完成 | 耗时=${Date.now() - startTime}ms`);
      });

      resp.body.on('error', (err) => {
        console.error(`[流式] 读取错误:`, err.message);
        res.end();
        recordRequest(route.label, false);
      });

      req.on('close', () => {
        resp.body.destroy();
      });
    } else {
      const body = await resp.text();
      const rewritten = rewriteModelInJSON(body, route.forwardModel, originalModel);
      res.status(resp.status);
      res.setHeader('Content-Type', 'application/json');
      res.send(rewritten);
      recordRequest(route.label, true);
    }
  } catch (err) {
    recordRequest(route.label, false);
    if (err.name === 'AbortError') {
      res.status(504).json({ type: 'error', error: { type: 'timeout_error', message: `请求超时 (${REQUEST_TIMEOUT}ms)` } });
    } else {
      console.error(`[代理错误]`, err.message);
      res.status(502).json({ type: 'error', error: { type: 'api_error', message: `代理转发失败: ${err.message}` } });
    }
  }
});

// ============ 管理面板 API ============

// 获取所有路由
app.get('/api/routes', (req, res) => {
  const routes = Object.entries(ROUTES).map(([keyword, config]) => ({
    keyword,
    label: config.label,
    baseUrl: config.baseUrl,
    forwardModel: config.forwardModel,
    hasKey: !!config.apiKey,
    // 脱敏显示 key：只显示前8位和后4位
    keyHint: config.apiKey
      ? config.apiKey.substring(0, 8) + '***' + config.apiKey.substring(config.apiKey.length - 4)
      : '',
    requests: stats.byRoute[config.label]?.total || 0,
    errors: stats.byRoute[config.label]?.errors || 0,
  }));
  res.json(routes);
});

// 添加/更新路由
app.put('/api/routes/:keyword', (req, res) => {
  const { keyword } = req.params;
  const { label, baseUrl, apiKey, forwardModel } = req.body;

  if (!keyword || !baseUrl || !forwardModel) {
    return res.status(400).json({ error: 'keyword, baseUrl, forwardModel 为必填项' });
  }

  ROUTES[keyword] = {
    baseUrl,
    apiKey: apiKey || ROUTES[keyword]?.apiKey || '',
    forwardModel,
    label: label || keyword,
  };

  saveRoutes(ROUTES);
  console.log(`[配置] 路由已更新: ${keyword} → ${forwardModel} @ ${baseUrl}`);
  res.json({ success: true, route: ROUTES[keyword] });
});

// 删除路由
app.delete('/api/routes/:keyword', (req, res) => {
  const { keyword } = req.params;
  if (!ROUTES[keyword]) {
    return res.status(404).json({ error: '路由不存在' });
  }
  delete ROUTES[keyword];
  saveRoutes(ROUTES);
  console.log(`[配置] 路由已删除: ${keyword}`);
  res.json({ success: true });
});

// 测试路由连通性
app.post('/api/routes/:keyword/test', async (req, res) => {
  const { keyword } = req.params;
  const route = ROUTES[keyword];
  if (!route) return res.status(404).json({ error: '路由不存在' });
  if (!route.apiKey) return res.status(400).json({ error: 'API Key 未配置' });

  try {
    const startTime = Date.now();
    const resp = await fetch(`${route.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': route.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: route.forwardModel,
        max_tokens: 20,
        stream: false,
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    });
    const elapsed = Date.now() - startTime;
    const body = await resp.text();

    res.json({
      success: resp.ok,
      status: resp.status,
      latency_ms: elapsed,
      response: resp.ok ? body.substring(0, 200) : body.substring(0, 500),
    });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// 获取统计信息
app.get('/api/stats', (req, res) => {
  res.json({
    uptime_seconds: Math.round((Date.now() - stats.startTime) / 1000),
    total_requests: stats.total,
    total_errors: stats.errors,
    byRoute: stats.byRoute,
  });
});

// 健康检查（必须在 / 之前注册，否则会被管理面板覆盖）
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime_seconds: Math.round((Date.now() - stats.startTime) / 1000),
    total_requests: stats.total,
    total_errors: stats.errors,
    routes: Object.fromEntries(
      Object.entries(ROUTES).map(([k, v]) => [k, {
        label: v.label,
        baseUrl: v.baseUrl,
        forwardModel: v.forwardModel,
        hasKey: !!v.apiKey,
      }])
    ),
  });
});

// ============ 管理面板前端 ============

app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(MANAGEMENT_HTML);
});

const MANAGEMENT_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Claude Code API 代理网关</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f0f0f; color: #e0e0e0; min-height: 100vh; }

  .header { background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%); padding: 24px 32px; border-bottom: 1px solid #2a2a4a; }
  .header h1 { font-size: 22px; font-weight: 600; color: #fff; }
  .header p { font-size: 13px; color: #888; margin-top: 4px; }
  .header .status { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #4caf50; margin-right: 6px; animation: pulse 2s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }

  .container { max-width: 960px; margin: 0 auto; padding: 24px; }

  .stats-bar { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
  .stat-card { background: #1a1a2e; border: 1px solid #2a2a4a; border-radius: 8px; padding: 16px; text-align: center; }
  .stat-card .value { font-size: 28px; font-weight: 700; color: #7c8dff; }
  .stat-card .label { font-size: 12px; color: #888; margin-top: 4px; }

  .section { background: #1a1a2e; border: 1px solid #2a2a4a; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
  .section-title { font-size: 16px; font-weight: 600; color: #fff; margin-bottom: 16px; display: flex; align-items: center; justify-content: space-between; }
  .section-title button { font-size: 13px; padding: 6px 14px; border-radius: 6px; border: none; cursor: pointer; background: #7c8dff; color: #fff; font-weight: 500; }
  .section-title button:hover { background: #6a7aee; }

  .route-list { display: flex; flex-direction: column; gap: 12px; }
  .route-card { background: #0f0f1a; border: 1px solid #2a2a4a; border-radius: 8px; padding: 16px; transition: border-color 0.2s; }
  .route-card:hover { border-color: #7c8dff; }
  .route-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .route-keyword { font-size: 15px; font-weight: 600; color: #7c8dff; }
  .route-label { font-size: 12px; color: #888; background: #2a2a4a; padding: 2px 8px; border-radius: 4px; }
  .route-actions { display: flex; gap: 8px; }
  .route-actions button { font-size: 12px; padding: 4px 10px; border-radius: 4px; border: 1px solid #3a3a5a; background: transparent; color: #ccc; cursor: pointer; }
  .route-actions button:hover { border-color: #7c8dff; color: #7c8dff; }
  .route-actions button.danger:hover { border-color: #ff5555; color: #ff5555; }
  .route-actions button.test:hover { border-color: #4caf50; color: #4caf50; }

  .route-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .field { display: flex; flex-direction: column; gap: 2px; }
  .field label { font-size: 11px; color: #888; text-transform: uppercase; letter-spacing: 0.5px; }
  .field input { background: #1a1a2e; border: 1px solid #2a2a4a; border-radius: 4px; padding: 6px 10px; color: #e0e0e0; font-size: 13px; font-family: monospace; }
  .field input:focus { outline: none; border-color: #7c8dff; }
  .field input:read-only { opacity: 0.6; }

  .modal-overlay { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.7); z-index: 100; justify-content: center; align-items: center; }
  .modal-overlay.active { display: flex; }
  .modal { background: #1a1a2e; border: 1px solid #2a2a4a; border-radius: 12px; padding: 24px; width: 480px; max-width: 90vw; }
  .modal h2 { font-size: 18px; color: #fff; margin-bottom: 16px; }
  .modal .field { margin-bottom: 12px; }
  .modal .field input { width: 100%; }
  .modal-buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
  .modal-buttons button { padding: 8px 20px; border-radius: 6px; border: none; cursor: pointer; font-size: 14px; font-weight: 500; }
  .btn-primary { background: #7c8dff; color: #fff; }
  .btn-primary:hover { background: #6a7aee; }
  .btn-secondary { background: #2a2a4a; color: #ccc; }
  .btn-secondary:hover { background: #3a3a5a; }

  .test-result { margin-top: 8px; padding: 8px 12px; border-radius: 4px; font-size: 12px; font-family: monospace; display: none; }
  .test-result.success { display: block; background: rgba(76,175,80,0.1); border: 1px solid #4caf50; color: #4caf50; }
  .test-result.fail { display: block; background: rgba(255,85,85,0.1); border: 1px solid #ff5555; color: #ff5555; }

  .toast { position: fixed; top: 20px; right: 20px; padding: 12px 20px; border-radius: 8px; font-size: 14px; z-index: 200; opacity: 0; transition: opacity 0.3s; }
  .toast.show { opacity: 1; }
  .toast.success { background: #4caf50; color: #fff; }
  .toast.error { background: #ff5555; color: #fff; }

  .usage-hint { background: #0f0f1a; border: 1px solid #2a2a4a; border-radius: 8px; padding: 16px; margin-bottom: 20px; }
  .usage-hint h3 { font-size: 14px; color: #7c8dff; margin-bottom: 8px; }
  .usage-hint code { display: block; background: #0a0a15; padding: 8px 12px; border-radius: 4px; font-size: 13px; color: #aaa; margin-top: 4px; }
</style>
</head>
<body>

<div class="header">
  <h1><span class="status"></span>Claude Code API 代理网关</h1>
  <p>双模型路由 · 模型名自动重写 · 可视化管理</p>
</div>

<div class="container">
  <div class="stats-bar">
    <div class="stat-card"><div class="value" id="stat-uptime">0s</div><div class="label">运行时间</div></div>
    <div class="stat-card"><div class="value" id="stat-total">0</div><div class="label">总请求数</div></div>
    <div class="stat-card"><div class="value" id="stat-errors">0</div><div class="label">错误数</div></div>
    <div class="stat-card"><div class="value" id="stat-routes">0</div><div class="label">路由数</div></div>
  </div>

  <div class="usage-hint">
    <h3>启动 Claude Code</h3>
    <code>export ANTHROPIC_BASE_URL=http://localhost:${PORT}</code>
    <code>export ANTHROPIC_API_KEY=any</code>
    <code>claude</code>
  </div>

  <div class="section">
    <div class="section-title">
      <span>路由配置</span>
      <button onclick="openAddModal()">+ 添加路由</button>
    </div>
    <div class="route-list" id="route-list"></div>
  </div>
</div>

<div class="modal-overlay" id="modal">
  <div class="modal">
    <h2 id="modal-title">添加路由</h2>
    <div class="field">
      <label>关键词（Claude Code 模型名匹配）</label>
      <input id="f-keyword" placeholder="如 opus, sonnet, deepseek">
    </div>
    <div class="field">
      <label>显示名称</label>
      <input id="f-label" placeholder="如 火山引擎-GLM">
    </div>
    <div class="field">
      <label>API 地址 (Base URL)</label>
      <input id="f-baseurl" placeholder="https://api.example.com/anthropic">
    </div>
    <div class="field">
      <label>API Key</label>
      <input id="f-apikey" type="password" placeholder="sk-xxx...">
    </div>
    <div class="field">
      <label>转发模型名（上游实际模型名）</label>
      <input id="f-model" placeholder="如 glm-latest, gpt-4o">
    </div>
    <div class="modal-buttons">
      <button class="btn-secondary" onclick="closeModal()">取消</button>
      <button class="btn-primary" onclick="saveRoute()">保存</button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
let editingKeyword = null;

function formatUptime(seconds) {
  if (seconds < 60) return seconds + 's';
  if (seconds < 3600) return Math.floor(seconds/60) + 'm ' + (seconds%60) + 's';
  const h = Math.floor(seconds/3600);
  const m = Math.floor((seconds%3600)/60);
  return h + 'h ' + m + 'm';
}

async function loadStats() {
  try {
    const resp = await fetch('/api/stats');
    const data = await resp.json();
    document.getElementById('stat-uptime').textContent = formatUptime(data.uptime_seconds);
    document.getElementById('stat-total').textContent = data.total_requests;
    document.getElementById('stat-errors').textContent = data.total_errors;
  } catch (e) {}
}

async function loadRoutes() {
  try {
    const resp = await fetch('/api/routes');
    const routes = await resp.json();
    document.getElementById('stat-routes').textContent = routes.length;

    const list = document.getElementById('route-list');
    list.innerHTML = routes.map(r => \`
      <div class="route-card" id="route-\${r.keyword}">
        <div class="route-header">
          <div>
            <span class="route-keyword">\${r.keyword}</span>
            <span class="route-label">\${r.label}</span>
          </div>
          <div class="route-actions">
            <button class="test" onclick="testRoute('\${r.keyword}')">测试</button>
            <button onclick="editRoute('\${r.keyword}')">编辑</button>
            <button class="danger" onclick="deleteRoute('\${r.keyword}')">删除</button>
          </div>
        </div>
        <div class="route-fields">
          <div class="field"><label>API 地址</label><input value="\${r.baseUrl}" readonly></div>
          <div class="field"><label>转发模型</label><input value="\${r.forwardModel}" readonly></div>
          <div class="field"><label>API Key</label><input value="\${r.keyHint || '未配置'}" readonly></div>
          <div class="field"><label>请求/错误</label><input value="\${r.requests} / \${r.errors}" readonly></div>
        </div>
        <div class="test-result" id="test-\${r.keyword}"></div>
      </div>
    \`).join('');
  } catch (e) {}
}

function openAddModal() {
  editingKeyword = null;
  document.getElementById('modal-title').textContent = '添加路由';
  document.getElementById('f-keyword').value = '';
  document.getElementById('f-keyword').readOnly = false;
  document.getElementById('f-label').value = '';
  document.getElementById('f-baseurl').value = '';
  document.getElementById('f-apikey').value = '';
  document.getElementById('f-model').value = '';
  document.getElementById('modal').classList.add('active');
}

async function editRoute(keyword) {
  const resp = await fetch('/api/routes');
  const routes = await resp.json();
  const route = routes.find(r => r.keyword === keyword);
  if (!route) return;

  editingKeyword = keyword;
  document.getElementById('modal-title').textContent = '编辑路由: ' + keyword;
  document.getElementById('f-keyword').value = keyword;
  document.getElementById('f-keyword').readOnly = true;
  document.getElementById('f-label').value = route.label;
  document.getElementById('f-baseurl').value = route.baseUrl;
  document.getElementById('f-apikey').value = '';
  document.getElementById('f-apikey').placeholder = route.hasKey ? '已配置，留空保持不变' : '未配置';
  document.getElementById('f-model').value = route.forwardModel;
  document.getElementById('modal').classList.add('active');
}

function closeModal() {
  document.getElementById('modal').classList.remove('active');
}

async function saveRoute() {
  const keyword = editingKeyword || document.getElementById('f-keyword').value.trim();
  const label = document.getElementById('f-label').value.trim();
  const baseUrl = document.getElementById('f-baseurl').value.trim();
  const apiKey = document.getElementById('f-apikey').value;
  const forwardModel = document.getElementById('f-model').value.trim();

  if (!keyword || !baseUrl || !forwardModel) {
    showToast('关键词、API 地址、转发模型名为必填', 'error');
    return;
  }

  try {
    const resp = await fetch('/api/routes/' + keyword, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, baseUrl, apiKey, forwardModel }),
    });
    const data = await resp.json();
    if (data.success) {
      showToast(editingKeyword ? '路由已更新' : '路由已添加', 'success');
      closeModal();
      loadRoutes();
    } else {
      showToast(data.error || '保存失败', 'error');
    }
  } catch (e) {
    showToast('保存失败: ' + e.message, 'error');
  }
}

async function deleteRoute(keyword) {
  if (!confirm('确定删除路由 "' + keyword + '"？')) return;
  try {
    const resp = await fetch('/api/routes/' + keyword, { method: 'DELETE' });
    const data = await resp.json();
    if (data.success) {
      showToast('路由已删除', 'success');
      loadRoutes();
    }
  } catch (e) {
    showToast('删除失败', 'error');
  }
}

async function testRoute(keyword) {
  const el = document.getElementById('test-' + keyword);
  el.className = 'test-result';
  el.style.display = 'block';
  el.textContent = '测试中...';
  el.style.color = '#888';

  try {
    const resp = await fetch('/api/routes/' + keyword + '/test', { method: 'POST' });
    const data = await resp.json();
    if (data.success) {
      el.className = 'test-result success';
      el.textContent = '✅ 连通 | 状态=' + data.status + ' | 延迟=' + data.latency_ms + 'ms';
    } else {
      el.className = 'test-result fail';
      el.textContent = '❌ 失败 | ' + (data.response || data.error || '未知错误');
    }
  } catch (e) {
    el.className = 'test-result fail';
    el.textContent = '❌ 请求失败: ' + e.message;
  }
}

function showToast(msg, type) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast ' + type + ' show';
  setTimeout(() => el.classList.remove('show'), 3000);
}

// 初始化
loadRoutes();
loadStats();
setInterval(loadStats, 5000);
</script>
</body>
</html>`;

// ============ 启动 ============
app.listen(PORT, () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════════════╗');
  console.log('║   Claude Code 双模型 API 代理网关                   ║');
  console.log('╠══════════════════════════════════════════════════════╣');
  console.log(`║   代理端口: http://localhost:${PORT}                    ║`);
  console.log(`║   管理面板: http://localhost:${PORT}                    ║`);
  console.log(`║   请求超时: ${REQUEST_TIMEOUT}ms                       ║`);
  console.log('╠══════════════════════════════════════════════════════╣');
  console.log('║   路由表:                                            ║');
  console.log('║   Claude Code 模型名  →  实际模型名  →  服务商       ║');
  console.log('║   ─────────────────────────────────────────────────  ║');
  for (const [keyword, config] of Object.entries(ROUTES)) {
    const keyStatus = config.apiKey ? '✅' : '❌';
    const line = `║   ${keyword.padEnd(6)} → ${config.forwardModel.padEnd(12)} → ${config.label} ${keyStatus}`;
    console.log(line.padEnd(55) + '║');
  }
  console.log('╠══════════════════════════════════════════════════════╣');
  console.log('║   启动 Claude Code:                                  ║');
  console.log(`║   ANTHROPIC_BASE_URL=http://localhost:${PORT}          ║`);
  console.log('║   ANTHROPIC_API_KEY=any                              ║');
  console.log('╚══════════════════════════════════════════════════════╝');
  console.log('');
});
