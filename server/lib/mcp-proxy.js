'use strict';

const path = require('path');
const http = require('http');
const { URL } = require('url');
const { listTools, isWriteTool, TOOL_ROUTE_MAP } = require('./mcp-tools');
const { initProject, writeJson } = require('./storage');

/**
 * MCP 代理模式：本地 stdio → 远端 HTTP API → 写回本地
 *
 * 架构：
 *   Qoder (stdio) → mcp-proxy → 远端 SOLOMAP_REMOTE/api/*
 *                                       ↓ (写操作成功后)
 *                              本地 .solomap/board.json (副本)
 */

/** 远端服务启用 SOLOMAP_TOKEN 时，代理需携带同一令牌（env 或 --token 传入） */
const AUTH_TOKEN = process.env.SOLOMAP_TOKEN || null;

function authHeaders() {
  return AUTH_TOKEN ? { Authorization: `Bearer ${AUTH_TOKEN}` } : {};
}

/**
 * 发送 HTTP 请求到远端 API
 */
function httpRequest(remoteUrl, route, params) {
  return new Promise((resolve, reject) => {
    const url = new URL(`/api/${route}`, remoteUrl);
    const body = JSON.stringify(params);
    const options = {
      hostname: url.hostname,
      port: url.port || 4321,
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        ...authHeaders(),
      },
      timeout: 15000,
    };

    const req = http.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf-8');
          resolve(JSON.parse(text));
        } catch (e) {
          reject(new Error(`远端响应解析失败: ${e.message}`));
        }
      });
    });

    req.on('error', (e) => reject(new Error(`远端连接失败 (${remoteUrl}): ${e.message}`)));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`远端请求超时 (${remoteUrl})`));
    });

    req.write(body);
    req.end();
  });
}

/**
 * HTTP GET 请求
 */
function httpGet(remoteUrl, route, params = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(`/api/${route}`, remoteUrl);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const options = {
      hostname: url.hostname,
      port: url.port || 4321,
      path: url.pathname + url.search,
      method: 'GET',
      headers: { ...authHeaders() },
      timeout: 10000,
    };

    const req = http.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf-8');
          resolve(JSON.parse(text));
        } catch (e) {
          reject(new Error(`远端响应解析失败: ${e.message}`));
        }
      });
    });

    req.on('error', (e) => reject(new Error(`远端连接失败: ${e.message}`)));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('远端请求超时'));
    });

    req.end();
  });
}

/**
 * 同步远端 board 数据到本地 .solomap/board.json
 * - 剔除传输层附加字段（_total/projectPath），避免污染本地 schema
 * - 使用 writeJson 原子写，防止进程中断留下半个 JSON 文件
 */
async function syncBoardToLocal(remoteUrl, projectName, localProjectDir) {
  try {
    const resp = await httpGet(remoteUrl, 'board', { project: projectName });
    if (resp.ok && resp.data) {
      const boardData = { ...resp.data };
      delete boardData._total;
      delete boardData.projectPath;
      writeJson(path.join(localProjectDir, '.solomap', 'board.json'), boardData);
    }
  } catch (e) {
    // 同步失败不影响主流程，仅输出警告
    process.stderr.write(`[solomap-proxy] 本地同步警告: ${e.message}\n`);
  }
}

/**
 * 处理 MCP JSON-RPC 请求（代理模式）
 */
async function handleProxyRequest(remoteUrl, projectName, localProjectDir, body) {
  const req = JSON.parse(body);
  let result;
  let error;

  try {
    if (req.method === 'initialize') {
      result = {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'solomap-board-proxy', version: '2.0.0' },
      };
    } else if (req.method === 'tools/list') {
      result = { tools: listTools() };
    } else if (req.method === 'tools/call') {
      const { name, arguments: args } = req.params || {};
      const route = TOOL_ROUTE_MAP[name];
      if (!route) {
        throw new Error(`未知工具: ${name}`);
      }

      // 注入项目名到参数中
      const params = { ...(args || {}), project: projectName };
      const resp = await httpRequest(remoteUrl, route, params);

      if (!resp.ok) {
        throw new Error(resp.error || '远端操作失败');
      }

      // 写操作成功后，同步 board 到本地
      if (isWriteTool(name)) {
        await syncBoardToLocal(remoteUrl, projectName, localProjectDir);
      }

      result = {
        content: [{ type: 'text', text: JSON.stringify(resp.data, null, 2) }],
        structuredContent: resp.data,
      };
    } else if (req.method === 'notifications/initialized') {
      // 客户端初始化通知，不需要响应
      return null;
    } else {
      error = { code: -32601, message: `Method not found: ${req.method}` };
    }
  } catch (e) {
    process.stderr.write(`[solomap-proxy] 错误 [${req.method}]: ${e.message}\n`);
    error = { code: -32000, message: e.message };
  }

  return { jsonrpc: '2.0', id: req.id, ...(error ? { error } : { result }) };
}

/**
 * 启动代理模式 MCP (stdio)
 */
function startProxyMcp(ctx, remoteUrl) {
  const localProjectDir = ctx.projectDir;
  const projectName = path.basename(localProjectDir);

  // 确保本地 .solomap 目录存在
  initProject(localProjectDir);

  // 启动时先同步一次远端数据到本地
  syncBoardToLocal(remoteUrl, projectName, localProjectDir).then(() => {
    process.stderr.write(`[solomap-proxy] 已同步远端 board 到本地\n`);
  }).catch(() => {});
  if (AUTH_TOKEN) {
    process.stderr.write('[solomap-proxy] 已启用 SOLOMAP_TOKEN 鉴权\n');
  }

  let buffer = '';
  // 串行处理队列：保证请求按到达顺序执行，响应按序输出
  let chain = Promise.resolve();
  process.stdin.setEncoding('utf-8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    const lines = [];
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) lines.push(line);
    }
    for (const line of lines) {
      chain = chain.then(async () => {
        const resp = await handleProxyRequest(remoteUrl, projectName, localProjectDir, line);
        if (resp) {
          process.stdout.write(JSON.stringify(resp) + '\n');
        }
      }).catch((e) => {
        process.stderr.write(`[solomap-proxy] 处理错误: ${e.message}\n`);
      });
    }
  });

  process.stderr.write(`[solomap-proxy] 代理模式启动\n`);
  process.stderr.write(`[solomap-proxy] 本地项目: ${localProjectDir}\n`);
  process.stderr.write(`[solomap-proxy] 远端服务: ${remoteUrl}\n`);
  process.stderr.write(`[solomap-proxy] 项目名称: ${projectName}\n`);
}

module.exports = { startProxyMcp, httpRequest, httpGet, syncBoardToLocal };
