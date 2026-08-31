'use strict';

const fs = require('fs');
const path = require('path');

class AsyncMutex {
  constructor() {
    this._queue = [];
    this._locked = false;
  }

  acquire() {
    return new Promise((resolve) => {
      if (!this._locked) {
        this._locked = true;
        resolve();
      } else {
        this._queue.push(resolve);
      }
    });
  }

  release() {
    if (this._queue.length > 0) {
      this._queue.shift()();
    } else {
      this._locked = false;
    }
  }
}

const projectLocks = new Map();

function getLock(projectDir) {
  const key = path.resolve(projectDir);
  if (!projectLocks.has(key)) {
    projectLocks.set(key, new AsyncMutex());
  }
  return projectLocks.get(key);
}

// ---------------------------------------------------------------------------
// 跨进程文件锁
//
// 背景：HTTP serve 进程与 stdio MCP 进程会同时读写同一项目的 board.json，
// 进程内 mutex 无法互斥。这里用 O_EXCL 锁文件实现跨进程互斥：
//   - 获取：fs.openSync(lockFile, 'wx') 成功即持有；EEXIST 则退避重试
//   -  stale：持有者崩溃会残留锁文件，mtime 超过 STALE_MS 视为死锁并强制清除
//   - 释放：unlink 锁文件（仅在持有时调用）
// ---------------------------------------------------------------------------

const LOCK_STALE_MS = 30 * 1000;
// 获取超时必须大于 stale 阈值：否则持有者崩溃后，当批等待者会在
// stale 清理生效前先超时失败，需等下一轮调用才能恢复
const LOCK_ACQUIRE_TIMEOUT_MS = 35 * 1000;
const LOCK_RETRY_BASE_MS = 15;

function lockFilePath(projectDir) {
  return path.join(projectDir, '.solomap', '.lock');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireFileLock(projectDir) {
  const lockFile = lockFilePath(projectDir);
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const deadline = Date.now() + LOCK_ACQUIRE_TIMEOUT_MS;
  let attempt = 0;
  for (;;) {
    let fd = null;
    try {
      fd = fs.openSync(lockFile, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }));
      return lockFile;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch (e) { /* ignore */ }
      }
    }

    // stale 检测：持有者崩溃残留的锁文件，超时后强制清除
    try {
      const stat = fs.statSync(lockFile);
      if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
        try { fs.unlinkSync(lockFile); } catch (e) { /* 可能已被其他进程清除 */ }
        continue;
      }
    } catch (e) { /* 锁文件刚好被释放，直接重试 */ }

    if (Date.now() > deadline) {
      throw new Error(`获取项目写锁超时（${LOCK_ACQUIRE_TIMEOUT_MS}ms）: ${projectDir}`);
    }
    attempt += 1;
    const backoff = Math.min(LOCK_RETRY_BASE_MS * attempt, 200);
    await sleep(backoff + Math.floor(Math.random() * 20));
  }
}

function releaseFileLock(lockFile) {
  try { fs.unlinkSync(lockFile); } catch (e) { /* 已被 stale 清理 */ }
}

/**
 * 以进程内 mutex + 跨进程文件锁双重保护执行 fn。
 * 注意必须 await fn()：否则 fn 返回 Promise 时 finally 会提前释放锁。
 */
async function withLock(projectDir, fn) {
  const mutex = getLock(projectDir);
  await mutex.acquire();
  let lockFile = null;
  try {
    lockFile = await acquireFileLock(projectDir);
    return await fn();
  } finally {
    if (lockFile) releaseFileLock(lockFile);
    mutex.release();
  }
}

module.exports = { withLock, AsyncMutex };
