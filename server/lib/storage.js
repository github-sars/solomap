'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BOARD_DIR, BOARD_FILE } = require('./constants');

function nowIso() {
  return new Date().toISOString();
}

function genId(prefix = 'card') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function safeId(id) {
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('ID 不合法: 必须为非空字符串');
  }
  if (/^[a-z]+_[a-f0-9]{12}$/.test(id)) return id;
  if (/^[a-zA-Z0-9_-]+$/.test(id)) return id;
  throw new Error(`ID 不合法: ${id}`);
}

function safeFilename(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('文件名不合法: 必须为非空字符串');
  }
  const stripped = name.replace(/[\\/]/g, '');
  if (stripped.length === 0 || stripped === '.' || stripped === '..') {
    throw new Error(`文件名不合法: ${name}`);
  }
  return stripped;
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (e) {
    console.error(`[solomap] WARNING: JSON 解析失败 ${file}: ${e.message}`);
    const bakFile = file + '.bak';
    if (fs.existsSync(bakFile)) {
      try {
        console.error(`[solomap] 尝试从备份文件恢复: ${bakFile}`);
        return JSON.parse(fs.readFileSync(bakFile, 'utf-8'));
      } catch (e2) {
        console.error(`[solomap] 备份文件也无法解析: ${e2.message}`);
      }
    }
    return fallback;
  }
}

/**
 * 严格读取 JSON：文件存在但无法解析（且备份也不可用）时抛错，
 * 而不是静默回退到 fallback —— 防止后续 save 把空数据覆盖写回，
 * 造成不可逆的数据丢失。仅文件不存在时才返回 fallback。
 */
function readJsonStrict(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (e) {
    const bakFile = file + '.bak';
    if (fs.existsSync(bakFile)) {
      try {
        const recovered = JSON.parse(fs.readFileSync(bakFile, 'utf-8'));
        console.error(`[solomap] WARNING: ${file} 解析失败，已从备份恢复: ${e.message}`);
        return recovered;
      } catch (e2) { /* fall through to throw */ }
    }
    throw new Error(
      `数据文件损坏且无法从备份恢复: ${file}（${e.message}）。` +
      '请人工修复或从版本控制恢复后重试，已阻止覆盖写入以保护数据。'
    );
  }
}

function writeJson(file, data) {
  ensureDir(path.dirname(file));
  const tmpFile = file + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, file);
}

function boardPath(projectDir) {
  return path.join(projectDir, BOARD_DIR);
}

function loadBoard(projectDir) {
  const file = path.join(boardPath(projectDir), BOARD_FILE);
  // 严格模式：board.json 损坏时抛错，避免空看板覆盖真实数据
  return readJsonStrict(file, {
    projectName: path.basename(projectDir),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    cards: [],
  });
}

function validateBoardSchema(board) {
  if (!board || typeof board !== 'object') {
    throw new Error('Board 数据无效: 必须为对象');
  }
  if (!Array.isArray(board.cards)) {
    throw new Error('Board 数据无效: cards 必须为数组');
  }
  if (typeof board.projectName !== 'string' || board.projectName.length === 0) {
    throw new Error('Board 数据无效: projectName 必须为非空字符串');
  }
}

function saveBoard(projectDir, board) {
  validateBoardSchema(board);
  const file = path.join(boardPath(projectDir), BOARD_FILE);
  if (fs.existsSync(file)) {
    try {
      fs.copyFileSync(file, file + '.bak');
    } catch (e) {
      console.error(`[solomap] WARNING: 备份 board.json 失败: ${e.message}`);
    }
  }
  board.updatedAt = nowIso();
  writeJson(file, board);
}

function initProject(projectDir) {
  ensureDir(boardPath(projectDir));
  ['runs', 'evidence', 'reviews', 'digests', 'specs', 'snapshots', 'handoffs', 'issues', 'spec-changes'].forEach((sub) => {
    ensureDir(path.join(boardPath(projectDir), sub));
  });
  const file = path.join(boardPath(projectDir), BOARD_FILE);
  if (!fs.existsSync(file)) {
    const initial = {
      projectName: path.basename(projectDir),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      cards: [],
    };
    writeJson(file, initial);
  }
  return loadBoard(projectDir);
}

function findCard(board, cardId) {
  return board.cards.find((c) => c.id === cardId);
}

function specFilePath(projectDir, cardId) {
  return path.join(boardPath(projectDir), 'specs', `${cardId}.md`);
}

module.exports = {
  nowIso, genId, ensureDir, readJson, readJsonStrict, writeJson,
  boardPath, loadBoard, saveBoard, initProject, findCard, specFilePath,
  safeId, safeFilename, validateBoardSchema,
};
