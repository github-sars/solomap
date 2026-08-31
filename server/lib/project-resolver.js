'use strict';

const fs = require('fs');
const path = require('path');
const { BOARD_DIR, REGISTRY_FILE } = require('./constants');
const { readJson, writeJson, loadBoard, nowIso } = require('./storage');

function registryPath(rootDir) {
  return path.join(rootDir, REGISTRY_FILE);
}

function loadRegistry(rootDir) {
  return readJson(registryPath(rootDir), { projects: [] });
}

function saveRegistry(rootDir, registry) {
  writeJson(registryPath(rootDir), registry);
}

function autoDiscoverProjects(rootDir) {
  const registry = loadRegistry(rootDir);
  const discovered = new Set(registry.projects.map((p) => p.path));
  try {
    const entries = fs.readdirSync(rootDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(rootDir, entry.name);
      const boardFile = path.join(sub, BOARD_DIR, 'board.json');
      if (fs.existsSync(boardFile) && !discovered.has(sub)) {
        registry.projects.push({ name: entry.name, path: sub, registeredAt: nowIso() });
        discovered.add(sub);
      }
    }
  } catch (e) { /* silent */ }
  saveRegistry(rootDir, registry);
  return registry;
}

function resolveProjectDir(ctx, params) {
  if (ctx.mode === 'single') return ctx.projectDir;
  const wanted = params && params.project;
  if (!wanted) {
    const registry = loadRegistry(ctx.rootDir);
    if (registry.projects.length > 0) return registry.projects[0].path;
    return ctx.rootDir;
  }
  if (path.isAbsolute(wanted) && fs.existsSync(wanted)) {
    // 授权边界：绝对路径必须在根目录内，或已在注册表中登记，
    // 防止网络暴露时通过 project 参数读写主机上任意项目
    const resolvedWanted = path.resolve(wanted);
    const resolvedRoot = path.resolve(ctx.rootDir);
    const inRoot = resolvedWanted === resolvedRoot || resolvedWanted.startsWith(resolvedRoot + path.sep);
    const registry = loadRegistry(ctx.rootDir);
    const registered = registry.projects.some((p) => path.resolve(p.path) === resolvedWanted);
    if (!inRoot && !registered) {
      throw new Error(`绝对路径未注册且不在根目录范围内: ${wanted}`);
    }
    const solomapDir = path.join(wanted, BOARD_DIR);
    if (!fs.existsSync(solomapDir)) {
      throw new Error(`目标路径不包含 .solomap 目录: ${wanted}`);
    }
    return wanted;
  }
  const registry = loadRegistry(ctx.rootDir);
  const byPath = registry.projects.find((p) => p.path === wanted);
  if (byPath) return byPath.path;
  for (const p of registry.projects) {
    try {
      const b = loadBoard(p.path);
      if (b.projectName === wanted || p.name === wanted) return p.path;
    } catch (e) { /* skip */ }
  }
  const candidate = path.join(ctx.rootDir, wanted);
  const resolvedCandidate = path.resolve(candidate);
  const resolvedRoot = path.resolve(ctx.rootDir);
  if (!resolvedCandidate.startsWith(resolvedRoot + path.sep) && resolvedCandidate !== resolvedRoot) {
    throw new Error(`路径超出根目录范围: ${wanted}`);
  }
  if (fs.existsSync(candidate)) return candidate;
  throw new Error(`未找到项目: ${wanted}`);
}

module.exports = {
  registryPath, loadRegistry, saveRegistry, autoDiscoverProjects,
  resolveProjectDir,
};
