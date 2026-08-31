#!/usr/bin/env node
/**
 * docs 层机械校验（来源：docs/research/2026-08-16-dsh-sdd-practices-investigation.md §5.2 B 组）
 *
 *   B1 ADR 一致性     —— docs/adr/INDEX.md 三张表 ↔ docs/adr/0*.md 状态行 ↔ Supersedes 引用闭合
 *   B2 术语禁用词扫描 —— 解析 docs/glossary.md「禁用同义词」列，扫描 server/ src/ skills/ docs/
 *   B3 Spec 引用闭合  —— .solomap/specs/*.md 中的 ADR-XXXX 引用须存在且不在 INDEX「已废弃」表
 *
 * 试点期约定（warning 模式，误报率未经验证）：
 *   - B2 命中一律按 warning 输出，带 文件:行号，误报案例留待复盘调优豁免清单；
 *   - 退出码恒 0，不阻断 CI；传入 --strict 时若存在 error 则退出码为 1。
 *   转正条件：误报调优完成、当前库 0 error 稳定后，CI 挂载改为 --strict。
 *
 * 硬约束：ADR-0001 零第三方依赖，仅用 node: 内置模块。
 * 入口与库分离：check* / verifyDocs 可被 server/test/ 的负样本用例 import。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ADR_REF_RE = /ADR-\d{4}/;
const ADR_FILE_RE = /^\d{4}.*\.md$/;

// INDEX 三张表 ↔ ADR 状态行措辞分类的对应关系（以现存 9 份 ADR 实际措辞为准）
const SECTION_DEFS = [
  { key: 'active', header: '## 当前生效', expect: 'active', label: '当前生效' },
  { key: 'proposed', header: '## 已提议', expect: 'proposed', label: '已提议' },
  { key: 'deprecated', header: '## 已废弃', expect: 'deprecated', label: '已废弃' },
];

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// 解析：INDEX 三张表 / ADR 状态行 / glossary 禁用同义词列
// ---------------------------------------------------------------------------

function parseIndex(content) {
  const result = { active: [], proposed: [], deprecated: [] };
  let current = null;
  for (const line of content.split('\n')) {
    if (line.startsWith('## ')) {
      current = SECTION_DEFS.find((s) => line.startsWith(s.header))?.key ?? null;
      continue;
    }
    if (current && line.trimStart().startsWith('|')) {
      const m = line.match(ADR_REF_RE);
      if (m) result[current].push(m[0]);
    }
  }
  return result;
}

function classifyStatus(statusText) {
  if (statusText.includes('取代') || statusText.includes('废弃')) return 'deprecated';
  if (statusText.includes('生效')) return 'active';
  if (statusText.includes('提议')) return 'proposed';
  return 'unknown';
}

function parseAdr(content) {
  const lines = content.split('\n');
  const statusLineIdx = lines.findIndex((l) => /^-\s*状态[:：]/.test(l));
  const statusText = statusLineIdx >= 0
    ? lines[statusLineIdx].replace(/^-\s*状态[:：]\s*/, '').trim()
    : '';
  const supersedes = [...content.matchAll(/Supersedes\s+(ADR-\d{4})/g)].map((m) => m[1]);
  return {
    statusText,
    statusClass: statusText ? classifyStatus(statusText) : 'unknown',
    statusLine: statusLineIdx + 1,
    supersedes,
  };
}

function parseBannedTerms(glossaryContent) {
  const terms = [];
  let inBannedTable = false;
  for (const line of glossaryContent.split('\n')) {
    if (!line.trimStart().startsWith('|')) {
      inBannedTable = false;
      continue;
    }
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.includes('禁用同义词')) {
      inBannedTable = true;
      continue;
    }
    if (!inBannedTable) continue;
    if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue; // 表头分隔行
    for (let term of (cells[3] ?? '').split(/[,，]/)) {
      // 剥离括号注释（如「dashboard（dashboard 专指多项目仪表盘）」的说明部分）
      term = term.replace(/（[^（）]*）|\([^()]*\)/g, '').trim();
      if (term) terms.push(term);
    }
  }
  return [...new Set(terms)];
}

// ---------------------------------------------------------------------------
// B1 ADR 一致性
// ---------------------------------------------------------------------------

export function checkAdrConsistency(rootDir) {
  const errors = [];
  const warnings = [];
  const adrDir = join(rootDir, 'docs', 'adr');
  const indexPath = join(adrDir, 'INDEX.md');
  if (!existsSync(indexPath)) {
    errors.push('[B1] docs/adr/INDEX.md 不存在');
    return { errors, warnings };
  }
  const index = parseIndex(readFileSync(indexPath, 'utf-8'));
  const fileNums = new Map();
  for (const f of readdirSync(adrDir).filter((x) => ADR_FILE_RE.test(x))) {
    fileNums.set(`ADR-${f.slice(0, 4)}`, f);
  }
  const parsedCache = new Map();
  const getParsed = (num) => {
    if (!parsedCache.has(num)) {
      parsedCache.set(num, parseAdr(readFileSync(join(adrDir, fileNums.get(num)), 'utf-8')));
    }
    return parsedCache.get(num);
  };

  // INDEX 编号 → 文件必须存在
  for (const s of SECTION_DEFS) {
    for (const num of index[s.key]) {
      if (!fileNums.has(num)) {
        errors.push(`[B1] docs/adr/INDEX.md: 「${s.label}」表列出 ${num}，但 docs/adr/ 下无对应文件`);
      }
    }
  }

  // 文件 → 必须且只能登记在一张表
  for (const [num, file] of fileNums) {
    const inSections = SECTION_DEFS.filter((s) => index[s.key].includes(num));
    if (inSections.length === 0) {
      errors.push(`[B1] docs/adr/${file}: 文件未在 INDEX 任何表中登记`);
    } else if (inSections.length > 1) {
      errors.push(`[B1] docs/adr/${file}: 在 INDEX 多张表中重复登记（${inSections.map((s) => s.label).join(' / ')}）`);
    }
  }

  // 状态行 ↔ 所在表格一致
  for (const s of SECTION_DEFS) {
    for (const num of index[s.key]) {
      if (!fileNums.has(num)) continue;
      const p = getParsed(num);
      if (p.statusClass === 'unknown') {
        errors.push(`[B1] docs/adr/${fileNums.get(num)}: 状态行缺失或措辞无法识别（所在表「${s.label}」）`);
      } else if (p.statusClass !== s.expect) {
        errors.push(`[B1] docs/adr/${fileNums.get(num)}:${p.statusLine} 状态行「${p.statusText}」与 INDEX「${s.label}」表不一致`);
      }
    }
  }

  // Supersedes 引用闭合
  for (const [num, file] of fileNums) {
    for (const target of getParsed(num).supersedes) {
      if (!fileNums.has(target)) {
        errors.push(`[B1] docs/adr/${file}: 声明 Supersedes ${target}，但被取代文件不存在`);
        continue;
      }
      if (getParsed(target).statusClass !== 'deprecated') {
        errors.push(`[B1] docs/adr/${file}: 声明 Supersedes ${target}，但 docs/adr/${fileNums.get(target)} 状态行未改为被取代类措辞`);
      }
      if (!index.deprecated.includes(target)) {
        errors.push(`[B1] docs/adr/${file}: 声明 Supersedes ${target}，但 ${target} 未列入 INDEX「已废弃」表`);
      }
    }
  }

  return { errors, warnings };
}

// ---------------------------------------------------------------------------
// B2 术语禁用词扫描
// ---------------------------------------------------------------------------

const B2_SCAN_DIRS = ['server', 'src', 'skills', 'docs'];
const B2_EXTS = new Set(['.md', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.yml', '.yaml', '.json']);
const B2_SKIP_DIRS = new Set(['node_modules', 'dist']);

function* walkFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!B2_SKIP_DIRS.has(entry.name)) yield* walkFiles(p);
    } else if (entry.isFile() && B2_EXTS.has(extname(entry.name))) {
      yield p;
    }
  }
}

function buildTermMatcher(term) {
  // 纯 ASCII 词按词边界匹配（避免 item 命中 items.length 之类的子串），其余按子串匹配
  if (/^[\x20-\x7E]+$/.test(term)) {
    const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i');
    return (line) => re.test(line);
  }
  return (line) => line.includes(term);
}

export function checkGlossaryTerms(rootDir) {
  const errors = [];
  const warnings = [];
  const glossaryPath = join(rootDir, 'docs', 'glossary.md');
  if (!existsSync(glossaryPath)) return { errors, warnings };
  const matchers = parseBannedTerms(readFileSync(glossaryPath, 'utf-8'))
    .map((term) => ({ term, test: buildTermMatcher(term) }));

  for (const dir of B2_SCAN_DIRS) {
    const absDir = join(rootDir, dir);
    if (!existsSync(absDir)) continue;
    for (const file of walkFiles(absDir)) {
      const norm = relative(rootDir, file).split(sep).join('/');
      // 豁免：glossary 自身（禁用词的定义处）、docs/research/（历史调研文档）
      if (norm === 'docs/glossary.md' || norm.startsWith('docs/research/')) continue;
      const lines = readFileSync(file, 'utf-8').split('\n');
      lines.forEach((line, i) => {
        for (const { term, test } of matchers) {
          if (test(line)) warnings.push(`[B2] ${norm}:${i + 1} 命中禁用词「${term}」`);
        }
      });
    }
  }
  return { errors, warnings };
}

// ---------------------------------------------------------------------------
// B3 Spec 引用闭合
// ---------------------------------------------------------------------------

export function checkSpecAdrRefs(rootDir) {
  const errors = [];
  const warnings = [];
  const specsDir = join(rootDir, '.solomap', 'specs');
  if (!existsSync(specsDir)) return { errors, warnings }; // 无 specs 目录时跳过不报错
  const adrDir = join(rootDir, 'docs', 'adr');
  const existing = new Set(
    readdirSync(adrDir).filter((f) => ADR_FILE_RE.test(f)).map((f) => `ADR-${f.slice(0, 4)}`),
  );
  const deprecated = new Set(parseIndex(readFileSync(join(adrDir, 'INDEX.md'), 'utf-8')).deprecated);

  for (const f of readdirSync(specsDir).filter((x) => x.endsWith('.md'))) {
    const content = readFileSync(join(specsDir, f), 'utf-8');
    const refs = [...new Set([...content.matchAll(/ADR-\d{4}/g)].map((m) => m[0]))];
    for (const ref of refs) {
      if (!existing.has(ref)) {
        errors.push(`[B3] .solomap/specs/${f}: 引用 ${ref}，但 docs/adr/ 下不存在该 ADR`);
      } else if (deprecated.has(ref)) {
        errors.push(`[B3] .solomap/specs/${f}: 引用 ${ref}，该 ADR 已列入 INDEX「已废弃」表`);
      }
    }
  }
  return { errors, warnings };
}

// ---------------------------------------------------------------------------
// 汇总入口
// ---------------------------------------------------------------------------

export function verifyDocs(rootDir) {
  const errors = [];
  const warnings = [];
  for (const check of [checkAdrConsistency, checkGlossaryTerms, checkSpecAdrRefs]) {
    const r = check(rootDir);
    errors.push(...r.errors);
    warnings.push(...r.warnings);
  }
  return { errors, warnings };
}

const invokedAsScript = process.argv[1]
  && fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (invokedAsScript) {
  const rootDir = resolve(fileURLToPath(import.meta.url), '../..');
  const strict = process.argv.includes('--strict');
  const { errors, warnings } = verifyDocs(rootDir);
  for (const w of warnings) console.log(`warning ${w}`);
  for (const e of errors) console.error(`error   ${e}`);
  console.log(`[verify-docs] 完成：${errors.length} error, ${warnings.length} warning（试点期 warning 模式，退出码恒 0；--strict 时 error 致非零）`);
  if (strict && errors.length > 0) process.exitCode = 1;
}
