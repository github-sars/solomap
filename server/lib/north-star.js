'use strict';

/**
 * 北极星冲突检测：创建卡片时的机器层兜底校验。
 *
 * 定位（ADR-0006/0008）：语义对齐由 plan Skill 中的 Agent 完成（主力），
 * 本模块只做朴素关键词重叠检测（安全网）——会误报也会漏报。
 * 命中嫌疑时拒绝创建，要求调用方显式传 northStarOverride 越过，
 * 把"是否真冲突"的判定留给人类并在决策与事件日志中留痕。
 */

const fs = require('fs');
const path = require('path');

const NORTH_STAR_CANDIDATES = [
  path.join('docs', 'north-star.md'),
  path.join('.solomap', 'north-star.md'),
];

// 高频通用词：参与匹配只会制造噪音，从双侧剔除
const STOP_TERMS = new Set([
  '项目', '开发', '功能', '需要', '进行', '使用', '支持', '实现', '系统', '工具', '相关',
]);

/** 按约定顺序查找北极星文件，找不到返回 null（此时跳过检查，零侵入）。 */
function findNorthStarFile(projectDir) {
  for (const rel of NORTH_STAR_CANDIDATES) {
    const file = path.join(projectDir, rel);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/** 提取关键词：英文单词（≥3 字符，小写）+ 中文二字滑窗（剔除通用词）。 */
function extractTerms(text) {
  const terms = new Set();
  if (!text) return terms;
  for (const m of String(text).toLowerCase().matchAll(/[a-z][a-z0-9_-]{2,}/g)) {
    terms.add(m[0]);
  }
  for (const m of String(text).matchAll(/[一-鿿]{2,}/g)) {
    const run = m[0];
    for (let i = 0; i < run.length - 1; i++) {
      const bigram = run.slice(i, i + 2);
      if (!STOP_TERMS.has(bigram)) terms.add(bigram);
    }
  }
  return terms;
}

/**
 * 解析北极星文档，提取"非目标"与"项目目标"小节的列表项。
 * 规则宽松：小节标题含"非目标/排除"视为非目标；含"目标"（且不含"非目标"）视为目标。
 * 列表项支持 "- "/"* "/❌/数字编号 四种前缀。
 */
function parseNorthStar(content) {
  const nonGoals = [];
  const goals = [];
  let section = null;
  for (const rawLine of String(content).split('\n')) {
    const line = rawLine.trim();
    const heading = line.match(/^#{1,6}\s*(.+)$/);
    if (heading) {
      const h = heading[1];
      if (/非目标|排除/.test(h)) section = 'nonGoal';
      else if (/目标/.test(h)) section = 'goal';
      else section = null;
      continue;
    }
    if (!section) continue;
    let m = line.match(/^[-*]\s+(?:❌\s*)?(.+)$/);
    if (!m) m = line.match(/^\d+[.、)]\s*(.+)$/);
    if (!m) continue;
    const item = m[1].trim();
    if (!item) continue;
    if (section === 'nonGoal') nonGoals.push(item);
    else goals.push(item);
  }
  return { nonGoals, goals };
}

/**
 * 检测卡片文本与北极星的疑似冲突。
 * cardText 建议为 "标题\n描述"。返回：
 * - status 'skipped'：无北极星文件或无可解析小节（零侵入）
 * - status 'ok'：无冲突且与至少一条项目目标有关联（或无目标小节）
 * - status 'warning'：命中非目标关键词（conflicts）或与全部目标无关（goalAlignment.aligned=false）
 */
function checkCardAgainstNorthStar(projectDir, cardText) {
  const file = findNorthStarFile(projectDir);
  if (!file) return { status: 'skipped', reason: 'north_star_not_found' };
  let content;
  try {
    content = fs.readFileSync(file, 'utf-8');
  } catch {
    return { status: 'skipped', reason: 'north_star_unreadable', file: path.relative(projectDir, file) };
  }
  const { nonGoals, goals } = parseNorthStar(content);
  const rel = path.relative(projectDir, file);
  if (nonGoals.length === 0 && goals.length === 0) {
    return { status: 'skipped', reason: 'sections_empty', file: rel };
  }
  const cardTerms = extractTerms(cardText);
  const conflicts = [];
  for (const nonGoal of nonGoals) {
    const matched = [...extractTerms(nonGoal)].filter((t) => cardTerms.has(t));
    if (matched.length > 0) {
      conflicts.push({ nonGoal, matchedKeywords: matched.slice(0, 8) });
    }
  }
  const matchedGoals = goals.filter((g) => [...extractTerms(g)].some((t) => cardTerms.has(t)));
  const aligned = goals.length === 0 || matchedGoals.length > 0;
  const warning = conflicts.length > 0 || !aligned;
  return {
    status: warning ? 'warning' : 'ok',
    file: rel,
    conflicts,
    goalAlignment: { aligned, matchedGoals: matchedGoals.slice(0, 3), totalGoals: goals.length },
  };
}

module.exports = { findNorthStarFile, extractTerms, parseNorthStar, checkCardAgainstNorthStar };
