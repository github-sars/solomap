'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');
const { loadBoard } = require('./storage');
const { listTools, callTool, isWriteTool, API_ROUTE_MAP } = require('./mcp-tools');
const { resolveProjectDir } = require('./project-resolver');
const { pushToSseBuffer, getSseBufferedEvents } = require('./sse-hub');
const { withLock } = require('./lock');

const SSE_CLIENTS = new Map();
const MAX_BODY_SIZE = 2 * 1024 * 1024; // 2MB

/**
 * 可选访问令牌：设置环境变量 SOLOMAP_TOKEN 后，/api 与 /sse/message
 * 写读请求必须携带 `Authorization: Bearer <token>` 或 `?token=`。
 * 同源 Web 前端通过注入 index.html 的 window.__SOLOMAP_TOKEN__ 自动携带。
 */
const AUTH_TOKEN = process.env.SOLOMAP_TOKEN || null;

function getAuthToken() {
  return AUTH_TOKEN;
}

function checkAuth(req, url) {
  if (!AUTH_TOKEN) return true;
  const header = req.headers.authorization || '';
  if (header === `Bearer ${AUTH_TOKEN}`) return true;
  if (url.searchParams.get('token') === AUTH_TOKEN) return true;
  return false;
}

/**
 * 反 CSRF：浏览器跨站 POST 会携带 Origin；仅允许 Origin 与 Host 一致
 * （同源）或缺失 Origin（curl / node 进程等非浏览器客户端）的请求。
 */
function isSameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.host || '');
  } catch (e) {
    return false;
  }
}

function corsHeaders(req) {
  // 不再回显 *：仅当 Origin 与 Host 同源时反射 Origin，跨域浏览器请求将被拦截
  const origin = req.headers.origin;
  const headers = {
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type,authorization',
  };
  if (origin && isSameOriginRequest(req)) {
    headers['access-control-allow-origin'] = origin;
    headers['vary'] = 'Origin';
  }
  return headers;
}

function sendJson(req, res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    ...corsHeaders(req),
  });
  res.end(JSON.stringify(body));
}

function broadcastBoardUpdate(ctx, projectDir) {
  try {
    const board = loadBoard(projectDir);
    const payload = JSON.stringify({ type: 'board.updated', projectPath: projectDir, board });
    const sseId = pushToSseBuffer(payload, projectDir);
    for (const { res } of SSE_CLIENTS.values()) {
      try {
        res.write(`id: ${sseId}\n`);
        res.write(`event: board\n`);
        res.write(`data: ${payload}\n\n`);
      } catch (e) { /* client disconnected */ }
    }
  } catch (e) {
    // 广播失败不影响已成功的写操作结果
    console.error(`[solomap] SSE 广播失败: ${e.message}`);
  }
}

function serveStaticFile(req, res, file, contentType) {
  if (!fs.existsSync(file)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  res.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-cache' });
  const stream = fs.createReadStream(file);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

function jsonRpcResult(req, result) {
  return { jsonrpc: '2.0', id: req.id, result };
}

function jsonRpcError(req, code, message) {
  return { jsonrpc: '2.0', id: req.id, error: { code, message } };
}

/**
 * 唯一的 MCP JSON-RPC 处理器（异步，写操作经跨进程文件锁串行化）。
 * notification（无 id 的通知类方法）返回 null，调用方不应输出响应。
 */
async function handleMcpJsonRpc(ctx, body) {
  const req = JSON.parse(body);
  if (req.method && req.method.startsWith('notifications/')) {
    return null;
  }
  try {
    if (req.method === 'initialize') {
      return jsonRpcResult(req, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'solomap-board', version: '2.0.0' },
      });
    }
    if (req.method === 'tools/list') {
      return jsonRpcResult(req, { tools: listTools() });
    }
    if (req.method === 'tools/call') {
      const { name, arguments: args } = req.params || {};
      let data;
      if (isWriteTool(name)) {
        // register_project 作用于根目录注册表，锁键用 rootDir
        const dir = name === 'solomap.register_project'
          ? ctx.rootDir
          : resolveProjectDir(ctx, args || {});
        data = await withLock(dir, () => callTool(ctx, name, args || {}));
        if (name !== 'solomap.register_project') broadcastBoardUpdate(ctx, dir);
      } else {
        data = callTool(ctx, name, args || {});
      }
      return jsonRpcResult(req, {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        structuredContent: data,
      });
    }
    return jsonRpcError(req, -32601, `Method not found: ${req.method}`);
  } catch (e) {
    console.error(`[solomap] MCP 错误 [${req.method}${req.params?.name ? ':' + req.params.name : ''}]: ${e.message}`);
    return jsonRpcError(req, -32000, e.message);
  }
}

async function readRequestBody(req) {
  const chunks = [];
  let totalBytes = 0;
  for await (const c of req) {
    totalBytes += c.length;
    if (totalBytes > MAX_BODY_SIZE) {
      const err = new Error('请求体过大，超过 2MB 限制');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf-8');
}

function startHttpServer(ctx, port, host) {
  const staticRoot = path.resolve(__dirname, '..', '..', 'dist');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      try {
        if (!checkAuth(req, url)) {
          return sendJson(req, res, 401, { ok: false, error: '未授权：缺少或错误的访问令牌' });
        }
        const route = url.pathname.replace('/api/', '');
        const tool = API_ROUTE_MAP[route];
        if (!tool) return sendJson(req, res, 404, { ok: false, error: `未知 API: ${route}` });
        // 反 CSRF：写操作仅允许 POST（GET 可被 <img> 跨站触发），且所有方法都做 Origin 检查
        if (isWriteTool(tool) && req.method !== 'POST') {
          return sendJson(req, res, 405, { ok: false, error: '写操作仅支持 POST' });
        }
        if (isWriteTool(tool) && !isSameOriginRequest(req)) {
          return sendJson(req, res, 403, { ok: false, error: '拒绝跨站请求' });
        }
        let params = Object.fromEntries(url.searchParams.entries());
        params = Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'token'));
        if (req.method === 'POST') {
          const body = await readRequestBody(req);
          if (body) params = { ...params, ...JSON.parse(body) };
        }

        let data;
        if (isWriteTool(tool)) {
          const dir = tool === 'solomap.register_project'
            ? ctx.rootDir
            : resolveProjectDir(ctx, params);
          data = await withLock(dir, () => callTool(ctx, tool, params));
          if (tool !== 'solomap.register_project') broadcastBoardUpdate(ctx, dir);
        } else {
          data = callTool(ctx, tool, params);
        }
        return sendJson(req, res, 200, { ok: true, data });
      } catch (e) {
        return sendJson(req, res, e.statusCode || 400, { ok: false, error: e.message });
      }
    }

    if (url.pathname === '/sse' && req.method === 'GET') {
      if (!checkAuth(req, url)) {
        return sendJson(req, res, 401, { ok: false, error: '未授权' });
      }
      const sessionId = crypto.randomUUID();
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'connection': 'keep-alive',
        ...corsHeaders(req),
      });
      SSE_CLIENTS.set(sessionId, { res, ctx });

      const lastEventId = parseInt(req.headers['last-event-id'] || '0', 10);
      if (lastEventId > 0) {
        const missed = getSseBufferedEvents(lastEventId);
        for (const evt of missed) {
          res.write(`id: ${evt.id}\nevent: board\ndata: ${evt.data}\n\n`);
        }
      }

      res.write(`event: endpoint\n`);
      res.write(`data: /sse/message?sessionId=${sessionId}\n\n`);

      const ping = setInterval(() => {
        try { res.write(': ping\n\n'); } catch (e) { /* ignore */ }
      }, 15000);
      req.on('close', () => {
        clearInterval(ping);
        SSE_CLIENTS.delete(sessionId);
      });
      return;
    }

    if (url.pathname === '/sse/message' && req.method === 'POST') {
      if (!checkAuth(req, url)) {
        return sendJson(req, res, 401, { ok: false, error: '未授权' });
      }
      if (!isSameOriginRequest(req)) {
        return sendJson(req, res, 403, { ok: false, error: '拒绝跨站请求' });
      }
      const sessionId = url.searchParams.get('sessionId');
      const client = SSE_CLIENTS.get(sessionId);
      if (!client) return sendJson(req, res, 404, { error: 'session not found' });
      let body;
      try {
        body = await readRequestBody(req);
      } catch (e) {
        return sendJson(req, res, e.statusCode || 400, { ok: false, error: e.message });
      }
      const response = await handleMcpJsonRpc(ctx, body);
      if (response) {
        try {
          client.res.write(`event: message\n`);
          client.res.write(`data: ${JSON.stringify(response)}\n\n`);
        } catch (e) { /* ignore */ }
      }
      return sendJson(req, res, 202, { accepted: true });
    }

    let filePath = url.pathname === '/' ? '/index.html' : url.pathname;
    // 显式防路径穿越（WHATWG URL 已规范化，但做纵深防御）
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(filePath);
    } catch (e) {
      // 非法百分号编码：decodeURIComponent 会抛 URIError，必须拦截，否则未捕获异常会击溃进程
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    const fullPath = path.resolve(staticRoot, '.' + decodedPath);
    if (fullPath !== staticRoot && !fullPath.startsWith(staticRoot + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      const mime = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.ico': 'image/x-icon',
      }[ext] || 'application/octet-stream';
      return serveStaticFile(req, res, fullPath, mime);
    }
    const indexHtml = path.join(staticRoot, 'index.html');
    if (fs.existsSync(indexHtml)) {
      return serveStaticFile(req, res, indexHtml, 'text/html; charset=utf-8');
    }
    res.writeHead(404);
    res.end('Not Found - 前端未构建，请先运行 npm run build');
  });

  server.listen(port, host, () => {
    const modeDesc = ctx.mode === 'single' ? `项目: ${ctx.projectDir}` : `多项目根: ${ctx.rootDir}`;
    console.log(`[solomap] HTTP/SSE 服务已启动: http://${host}:${port}`);
    console.log(`[solomap] SSE MCP: http://${host}:${port}/sse`);
    console.log(`[solomap] ${modeDesc}`);
    if (AUTH_TOKEN) console.log('[solomap] 已启用 SOLOMAP_TOKEN 访问令牌校验');
  });
  return server;
}

module.exports = { startHttpServer, handleMcpJsonRpc, broadcastBoardUpdate, getAuthToken };
