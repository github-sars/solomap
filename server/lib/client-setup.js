'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { URL } = require('url');

/** 默认远端服务器地址（可用 SOLOMAP_REMOTE 环境变量覆盖，--remote 优先级最高） */
const DEFAULT_REMOTE = process.env.SOLOMAP_REMOTE || 'http://localhost:4321';

/**
 * 客户端配置映射表
 * 定义了每种 AI Client 的 Skill 目录和 MCP 配置格式
 */
const CLIENT_MAP = {
  qoder: {
    label: 'Qoder',
    skillDir: '.qoder/skills',
    mcpConfig: {
      file: '.qoder/mcp.json',
      format: 'json',
      template: (mcpCmd, projectDir, remote) => ({
        mcpServers: {
          'solomap-board': {
            command: mcpCmd.command,
            args: [...mcpCmd.extraArgs, 'mcp', '--project', projectDir, '--remote', remote],
          },
        },
      }),
    },
  },
  cc: {
    label: 'Claude Code',
    skillDir: '.claude/commands',
    mcpConfig: {
      file: '.mcp.json',
      format: 'json',
      template: (mcpCmd, projectDir, remote) => ({
        mcpServers: {
          'solomap-board': {
            command: mcpCmd.command,
            args: [...mcpCmd.extraArgs, 'mcp', '--project', projectDir, '--remote', remote],
          },
        },
      }),
    },
  },
  cursor: {
    label: 'Cursor',
    skillDir: '.cursor/skills',
    mcpConfig: {
      file: '.cursor/mcp.json',
      format: 'json',
      template: (mcpCmd, projectDir, remote) => ({
        mcpServers: {
          'solomap-board': {
            command: mcpCmd.command,
            args: [...mcpCmd.extraArgs, 'mcp', '--project', projectDir, '--remote', remote],
          },
        },
      }),
    },
  },
  aone: {
    label: 'Aone Copilot',
    skillDir: '.aone_copilot/skills',
    mcpConfig: {
      file: '.aone_copilot/mcp.json',
      format: 'json',
      template: (mcpCmd, projectDir, remote) => ({
        mcpServers: {
          'solomap-board': {
            command: mcpCmd.command,
            args: [...mcpCmd.extraArgs, 'mcp', '--project', projectDir, '--remote', remote],
          },
        },
      }),
    },
  },
};

/**
 * 获取 SoloMap skills 源目录
 */
function getSkillsSourceDir() {
  return path.resolve(__dirname, '..', '..', 'skills');
}

/**
 * 获取 MCP Server 脚本路径（回退用）
 */
function getServerScriptPath() {
  return path.resolve(__dirname, '..', 'solomap-board-mcp.cjs');
}

/**
 * 获取 MCP Server 启动命令
 * 优先用全局命令 solomap，回退到脚本绝对路径
 */
function getMcpCommand() {
  try {
    const { execSync } = require('child_process');
    const bin = execSync('which solomap', { encoding: 'utf-8' }).trim();
    if (bin) return { command: 'solomap', extraArgs: [] };
  } catch (e) { /* not found */ }
  return { command: 'node', extraArgs: [getServerScriptPath()] };
}

/**
 * 递归复制目录
 */
function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * 安装 Skills 到指定客户端目录
 */
function installSkills(projectDir, clientName) {
  const client = CLIENT_MAP[clientName];
  if (!client) {
    const supported = Object.keys(CLIENT_MAP).join(', ');
    throw new Error(`不支持的客户端: ${clientName}。支持的值: ${supported}`);
  }

  const skillsSource = getSkillsSourceDir();
  const skillsDest = path.join(projectDir, client.skillDir);

  // 复制 Skills
  console.log(`[solomap] 安装 Skills 到 ${client.label} → ${skillsDest}`);

  // 复制每个 skill 子目录
  const entries = fs.readdirSync(skillsSource, { withFileTypes: true });
  let count = 0;
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.startsWith('solomap-kit-')) {
      const src = path.join(skillsSource, entry.name);
      const dest = path.join(skillsDest, entry.name);
      copyDirSync(src, dest);
      count++;
    }
  }
  // 也复制 README
  const readmeSrc = path.join(skillsSource, 'README.md');
  if (fs.existsSync(readmeSrc)) {
    fs.mkdirSync(skillsDest, { recursive: true });
    fs.copyFileSync(readmeSrc, path.join(skillsDest, 'solomap-README.md'));
  }

  console.log(`[solomap] ✓ 已安装 ${count} 个 Skills`);
  return { skillsDest, count };
}

/**
 * 生成并写入 MCP 配置
 */
function installMcpConfig(projectDir, clientName, options = {}) {
  const client = CLIENT_MAP[clientName];
  if (!client || !client.mcpConfig) return null;

  const mcpCmd = getMcpCommand();
  const remote = options.remote || DEFAULT_REMOTE;
  const mcpConfigPath = path.join(projectDir, client.mcpConfig.file);
  const config = client.mcpConfig.template(mcpCmd, projectDir, remote);

  // 如果已有配置文件，合并而非覆盖
  let existing = {};
  if (fs.existsSync(mcpConfigPath)) {
    try {
      existing = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf-8'));
    } catch (e) { /* 解析失败则覆盖 */ }
  }

  const merged = {
    ...existing,
    mcpServers: {
      ...(existing.mcpServers || {}),
      ...config.mcpServers,
    },
  };

  fs.mkdirSync(path.dirname(mcpConfigPath), { recursive: true });
  fs.writeFileSync(mcpConfigPath, JSON.stringify(merged, null, 2) + '\n');
  console.log(`[solomap] ✓ MCP 配置已写入 ${mcpConfigPath}`);
  return { mcpConfigPath, config: merged };
}

/**
 * 在远端服务器注册项目
 */
function registerRemoteProject(remoteUrl, projectName) {
  return new Promise((resolve) => {
    const url = new URL('/api/register', remoteUrl);
    const body = JSON.stringify({ name: projectName, path: `/workspace/${projectName}` });
    const authToken = process.env.SOLOMAP_TOKEN || null;
    const options = {
      hostname: url.hostname,
      port: url.port || 4321,
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      timeout: 10000,
    };
    const req = http.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const resp = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
          resolve(resp);
        } catch (e) { resolve({ ok: false, error: e.message }); }
      });
    });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: '连接超时' }); });
    req.write(body);
    req.end();
  });
}

/**
 * 完整的客户端设置流程
 */
function setupClient(projectDir, clientName, options = {}) {
  const result = { client: clientName };
  const remote = options.remote || DEFAULT_REMOTE;

  // 1. 安装 Skills
  result.skills = installSkills(projectDir, clientName);

  // 2. 安装 MCP 配置（带 --remote）
  result.mcp = installMcpConfig(projectDir, clientName, { remote });

  // 3. 注册远端项目
  const projectName = path.basename(projectDir);
  console.log(`[solomap] 注册项目到远端: ${remote} → ${projectName}`);
  registerRemoteProject(remote, projectName).then((resp) => {
    if (resp.ok) {
      console.log(`[solomap] ✓ 远端项目已注册: ${projectName}`);
    } else if (resp.error && resp.error.includes('已存在')) {
      console.log(`[solomap] ✓ 远端项目已存在: ${projectName}`);
    } else {
      console.log(`[solomap] ⚠ 远端注册失败 (不影响本地使用): ${resp.error || '未知错误'}`);
    }
  }).catch(() => {});

  // 4. 输出使用提示
  const client = CLIENT_MAP[clientName];
  console.log('');
  console.log(`[solomap] ✅ ${client.label} 接入完成！`);
  console.log(`[solomap] Skills 目录: ${result.skills.skillsDest}`);
  if (result.mcp) {
    console.log(`[solomap] MCP 配置: ${result.mcp.mcpConfigPath}`);
  }
  console.log(`[solomap] 远端看板: ${remote}`);
  console.log(`[solomap] MCP 模式: 代理模式（本地 stdio + 远端同步）`);
  console.log('');
  console.log('[solomap] 使用口令:');
  console.log('  "帮我规划一下 XXX"      → 触发 solomap-kit-plan');
  console.log('  "给这张卡写 spec"        → 触发 solomap-kit-spec');
  console.log('  "执行这张卡"             → 触发 solomap-kit-execute-card');
  console.log('  "下一步做什么"           → 触发 solomap-kit-next');
  console.log('  "自动执行整个项目"       → 触发 solomap-kit-main-loop');

  return result;
}

/**
 * 列出支持的客户端
 */
function listClients() {
  return Object.entries(CLIENT_MAP).map(([key, val]) => ({
    key,
    label: val.label,
    skillDir: val.skillDir,
  }));
}

module.exports = { setupClient, installSkills, installMcpConfig, listClients, CLIENT_MAP, DEFAULT_REMOTE, registerRemoteProject };
