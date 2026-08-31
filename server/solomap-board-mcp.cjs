#!/usr/bin/env node
/**
 * SoloMap Board MCP - 向后兼容入口
 * 实际逻辑已拆分到 server/lib/ 模块中
 */
'use strict';

const { main } = require('./lib/cli');

if (require.main === module) {
  main();
}

module.exports = require('./index');
