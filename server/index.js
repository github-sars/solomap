'use strict';

/**
 * SoloMap 服务端公共入口。
 * 注意：根 package.json 声明了 "type": "module"，本目录依赖
 * server/package.json 的 "type": "commonjs" 覆盖才能使用 require。
 * 移动本目录文件时请保留该约定，或将文件改为 .cjs 后缀。
 *
 * 导出按模块命名空间组织，避免桶式展开导致的同名静默覆盖。
 */

module.exports = {
  constants: require('./lib/constants'),
  storage: require('./lib/storage'),
  operations: require('./lib/operations'),
  stateMachine: require('./lib/state-machine'),
  eventStore: require('./lib/event-store'),
  lock: require('./lib/lock'),
  mcpTools: require('./lib/mcp-tools'),
  projectResolver: require('./lib/project-resolver'),
  discovery: require('./lib/discovery'),
  sseHub: require('./lib/sse-hub'),
  startHttpServer: require('./lib/http-server').startHttpServer,
  startStdioMcp: require('./lib/mcp-stdio').startStdioMcp,
  main: require('./lib/cli').main,
};
