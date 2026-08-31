'use strict';

const fs = require('fs');
const path = require('path');
const { boardPath } = require('./storage');
const { EVENTS_FILE } = require('./constants');

// 单个事件文件超过该阈值即轮转归档，避免全量解析随项目生命周期无限变慢
const MAX_EVENTS_BYTES = 5 * 1024 * 1024;
// 读取文件尾部多少字节来恢复最后一条事件的 seq（跨进程单调性的关键）
const TAIL_READ_BYTES = 64 * 1024;

const seqCounters = new Map();

function eventsFilePath(projectDir) {
  return path.join(boardPath(projectDir), EVENTS_FILE);
}

function seqSidecarPath(projectDir) {
  return path.join(boardPath(projectDir), 'events.seq');
}

function readSeqSidecar(projectDir) {
  const file = seqSidecarPath(projectDir);
  if (!fs.existsSync(file)) return 0;
  const n = parseInt(fs.readFileSync(file, 'utf-8').trim(), 10);
  return Number.isNaN(n) ? 0 : n;
}

function writeSeqSidecar(projectDir, seq) {
  fs.writeFileSync(seqSidecarPath(projectDir), String(seq), 'utf-8');
}

function scanFileMaxSeq(file) {
  if (!fs.existsSync(file)) return 0;
  const lines = fs.readFileSync(file, 'utf-8').trim().split('\n').filter(Boolean);
  let maxSeq = 0;
  for (const line of lines) {
    try {
      const event = JSON.parse(line);
      if (event.seq > maxSeq) maxSeq = event.seq;
    } catch (e) { /* skip malformed lines */ }
  }
  return maxSeq;
}

/** 只读文件尾部，恢复最后一条事件的 seq；文件不存在/为空时回退到 sidecar */
function readLastSeqFromTail(projectDir) {
  const file = eventsFilePath(projectDir);
  if (!fs.existsSync(file)) return readSeqSidecar(projectDir);
  const size = fs.statSync(file).size;
  if (size === 0) return readSeqSidecar(projectDir);
  const fd = fs.openSync(file, 'r');
  try {
    const len = Math.min(TAIL_READ_BYTES, size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const tail = buf.toString('utf-8').trim().split('\n').filter(Boolean);
    for (let i = tail.length - 1; i >= 0; i--) {
      try {
        const event = JSON.parse(tail[i]);
        if (typeof event.seq === 'number') return Math.max(event.seq, readSeqSidecar(projectDir));
      } catch (e) { /* 上一行可能因截断不完整，继续向前找 */ }
    }
    return readSeqSidecar(projectDir);
  } finally {
    fs.closeSync(fd);
  }
}

function initSeqFromFile(projectDir) {
  const key = path.resolve(projectDir);
  const maxSeq = Math.max(scanFileMaxSeq(eventsFilePath(projectDir)), readSeqSidecar(projectDir));
  seqCounters.set(key, maxSeq);
  return maxSeq;
}

function getNextSeq(projectDir) {
  const key = path.resolve(projectDir);
  // 每次从文件尾部对齐：HTTP 与 stdio MCP 是两个进程，各自缓存的计数器
  // 互不感知；文件锁保证写串行，但 seq 必须以文件实际状态为准才能单调。
  const fileSeq = readLastSeqFromTail(projectDir);
  const cached = seqCounters.has(key) ? seqCounters.get(key) : initSeqFromFile(projectDir);
  const next = Math.max(fileSeq, cached) + 1;
  seqCounters.set(key, next);
  return next;
}

function getCurrentSeq(projectDir) {
  const key = path.resolve(projectDir);
  if (!seqCounters.has(key)) initSeqFromFile(projectDir);
  return seqCounters.get(key);
}

/** 超过大小阈值时把当前事件文件归档，seq 通过 sidecar 延续 */
function rotateEventsFileIfNeeded(projectDir) {
  const file = eventsFilePath(projectDir);
  if (!fs.existsSync(file)) return;
  if (fs.statSync(file).size < MAX_EVENTS_BYTES) return;
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const archive = file.replace(/\.jsonl$/, `.${ts}.jsonl`);
  writeSeqSidecar(projectDir, scanFileMaxSeq(file));
  fs.renameSync(file, archive);
}

function appendEvent(projectDir, event) {
  const { ensureDir } = require('./storage');
  const file = eventsFilePath(projectDir);
  ensureDir(path.dirname(file));
  rotateEventsFileIfNeeded(projectDir);
  const seq = getNextSeq(projectDir);
  const ts = new Date().toISOString();
  const record = { seq, ts, ...event };
  fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf-8');
  return record;
}

/** 是否存在已轮转归档的历史事件文件（readEvents 不覆盖它们） */
function hasArchivedEvents(projectDir) {
  const dir = boardPath(projectDir);
  if (!fs.existsSync(dir)) return false;
  const prefix = EVENTS_FILE.replace(/\.jsonl$/, '.');
  return fs.readdirSync(dir).some((f) => f.startsWith(prefix) && f.endsWith('.jsonl') && f !== EVENTS_FILE);
}

/** 读取当前事件文件（不含已轮转归档的历史文件） */
function readEvents(projectDir, opts = {}) {
  const file = eventsFilePath(projectDir);
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf-8').trim().split('\n').filter(Boolean);
  let events = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line));
    } catch (e) { /* skip */ }
  }
  if (opts.cardId) events = events.filter((e) => e.cardId === opts.cardId);
  if (opts.fromSeq) events = events.filter((e) => e.seq > opts.fromSeq);
  if (opts.type) events = events.filter((e) => e.type === opts.type);
  if (opts.limit) events = events.slice(-opts.limit);
  return events;
}

module.exports = {
  appendEvent, readEvents, hasArchivedEvents, getCurrentSeq, getNextSeq,
  eventsFilePath,
};
