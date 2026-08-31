'use strict';

/**
 * MCP 工具分发层（薄）：所有工具的 schema / handler / 路由 在
 * tool-definitions.js 中单表定义，这里只做查找与派生映射。
 * HTTP apiMap 与 mcp-proxy TOOL_ROUTE_MAP 均由此生成，无需手工同步。
 */

const { TOOLS, TOOLS_BY_NAME } = require('./tool-definitions');

function listTools() {
  return TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

function callTool(ctx, name, params = {}) {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) throw new Error(`未知工具: ${name}`);
  return tool.handler(ctx, params);
}

function isWriteTool(name) {
  const tool = TOOLS_BY_NAME.get(name);
  return !!tool && tool.write === true;
}

/** REST route -> 工具名（http-server 使用） */
const API_ROUTE_MAP = Object.fromEntries(TOOLS.map((t) => [t.route, t.name]));

/** 工具名 -> REST route（mcp-proxy 使用） */
const TOOL_ROUTE_MAP = Object.fromEntries(TOOLS.map((t) => [t.name, t.route]));

module.exports = { listTools, callTool, isWriteTool, API_ROUTE_MAP, TOOL_ROUTE_MAP };
