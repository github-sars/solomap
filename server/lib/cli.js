'use strict';

const path = require('path');
const { initProject } = require('./storage');
const { autoDiscoverProjects } = require('./project-resolver');
const { callTool } = require('./mcp-tools');
const { computeProjectHealth } = require('./operations');
const { startHttpServer } = require('./http-server');
const { startStdioMcp } = require('./mcp-stdio');
const { startProxyMcp } = require('./mcp-proxy');
const { setupClient, listClients } = require('./client-setup');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else {
      out._.push(a);
    }
  }
  return out;
}

function makeContext(args) {
  if (args['projects-root']) {
    const rootDir = path.resolve(args['projects-root']);
    autoDiscoverProjects(rootDir);
    return { mode: 'multi', rootDir };
  }
  const projectDir = path.resolve(args.project || process.cwd());
  return { mode: 'single', projectDir, rootDir: path.dirname(projectDir) };
}

function printHelp() {
  const clients = listClients().map(c => c.key).join(' | ');
  console.log(`SoloMap Board MCP v2 - 模块化任务看板与 MCP 服务

用法:
  node server/lib/cli.js <command> [options]

命令:
  init        在目标项目创建 .solomap/ 目录并可选安装 AI Client Skills
  serve       启动 HTTP + SSE 服务（提供 Web 看板 / REST API / SSE MCP）
  mcp         启动 stdio MCP Server
  summary     输出项目摘要
  dashboard   输出多项目仪表盘
  register    在多项目模式注册项目

选项:
  --project <dir>          目标项目目录（单项目模式）
  --projects-root <dir>    多项目根目录（自动发现 .solomap/）
  --client <name>          init 时安装 Skills 到指定客户端 (${clients})
  --remote <url>           远端服务器地址（默认 http://localhost:4321，可用 SOLOMAP_REMOTE 环境变量覆盖）
  --token <t>              访问令牌（同 SOLOMAP_TOKEN 环境变量，proxy 模式连接启用令牌的服务时使用）
  --port <n>               serve 端口，默认 4321
  --host <h>               serve 监听地址，默认 127.0.0.1（对外暴露需显式指定 0.0.0.0，建议同时设置 SOLOMAP_TOKEN）
  --name <n>               register 项目名
  --path <p>               register 项目路径
`);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    printHelp();
    process.exit(0);
  }
  const cmd = argv[0];
  const args = parseArgs(argv.slice(1));
  // --token 与 SOLOMAP_TOKEN 环境变量等价，供 proxy/远端注册携带鉴权头
  if (args.token && !process.env.SOLOMAP_TOKEN) {
    process.env.SOLOMAP_TOKEN = args.token;
  }
  const ctx = makeContext(args);

  if (cmd === 'init') {
    const board = initProject(ctx.projectDir);
    console.log(`已初始化项目: ${ctx.projectDir}`);
    console.log(`卡片数量: ${board.cards.length}`);
    // 如果指定了 --client，安装 Skills + MCP 配置 + 注册远端
    if (args.client) {
      console.log('');
      const remote = args.remote
        ? (args.remote === 'localhost' ? 'http://localhost:4321' : args.remote.startsWith('http') ? args.remote : `http://${args.remote}`)
        : undefined; // undefined 会用 DEFAULT_REMOTE
      setupClient(ctx.projectDir, args.client, { remote });
    } else {
      console.log('');
      const clients = listClients().map(c => `${c.key} (${c.label})`).join(', ');
      console.log(`提示: 添加 --client <name> 可自动安装 Skills。支持: ${clients}`);
    }
    return;
  }

  if (cmd === 'summary') {
    const health = computeProjectHealth(ctx.projectDir);
    console.log(JSON.stringify(health, null, 2));
    return;
  }

  if (cmd === 'dashboard') {
    if (ctx.mode !== 'multi') {
      console.error('dashboard 命令需要 --projects-root');
      process.exit(1);
    }
    const data = callTool(ctx, 'solomap.get_dashboard', {});
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (cmd === 'register') {
    if (ctx.mode !== 'multi') {
      console.error('register 命令需要 --projects-root');
      process.exit(1);
    }
    const reg = callTool(ctx, 'solomap.register_project', { name: args.name, path: args.path });
    console.log(JSON.stringify(reg, null, 2));
    return;
  }

  if (cmd === 'serve') {
    const port = parseInt(args.port || process.env.PORT || '4321', 10);
    // 默认仅监听回环地址：API 无历史认证负担，绑 0.0.0.0 会把写接口暴露给局域网
    const host = args.host || process.env.HOST || '127.0.0.1';
    if (ctx.mode === 'single') initProject(ctx.projectDir);
    startHttpServer(ctx, port, host);
    return;
  }

  if (cmd === 'mcp') {
    if (ctx.mode === 'single') initProject(ctx.projectDir);
    if (!args.remote) {
      process.stderr.write(
        '[solomap] 提示：本地 stdio 模式直接写文件。若同时运行 serve，' +
        '写操作已通过跨进程文件锁互斥；也可用 --remote localhost 走代理模式由服务端统一串行化。\n'
      );
    }
    if (args.remote) {
      const remote = args.remote === 'localhost'
        ? 'http://localhost:4321'
        : args.remote.startsWith('http') ? args.remote : `http://${args.remote}`;
      startProxyMcp(ctx, remote);
    } else {
      startStdioMcp(ctx);
    }
    return;
  }

  console.error(`未知命令: ${cmd}`);
  printHelp();
  process.exit(1);
}

if (require.main === module) {
  main();
}

module.exports = { main, parseArgs, makeContext };
