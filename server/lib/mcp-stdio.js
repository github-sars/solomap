'use strict';

const { handleMcpJsonRpc } = require('./http-server');

function startStdioMcp(ctx) {
  let buffer = '';
  // 串行处理队列：避免多个 data 事件交错导致响应乱序/写操作并发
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
        const resp = await handleMcpJsonRpc(ctx, line);
        // notification 返回 null，按 JSON-RPC 规范不输出响应
        if (resp) process.stdout.write(JSON.stringify(resp) + '\n');
      }).catch((e) => {
        process.stderr.write(`[solomap] stdio 处理错误: ${e.message}\n`);
      });
    }
  });
  process.stderr.write(`[solomap] stdio MCP started for ${ctx.projectDir || ctx.rootDir}\n`);
}

module.exports = { startStdioMcp };
