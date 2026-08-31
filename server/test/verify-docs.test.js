'use strict';

/**
 * verify-docs.mjs 负样本证明（prove-it-rejects）：
 * 在临时目录构造非法输入，断言 B1（ADR 一致性）/ B2（术语禁用词）/ B3（Spec 引用闭合）
 * 三条校验都能检出问题；另附正样本断言合法组合不误报 error。
 */

const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

let verifyDocs;
before(async () => {
  ({ verifyDocs } = await import(pathToFileURL(path.join(__dirname, '../../scripts/verify-docs.mjs')).href));
});

const tmpDirs = [];
function makeTmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solomap-verify-docs-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
});

function writeFile(root, rel, content) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, 'utf-8');
}

const INDEX_OK = `# ADR 索引（唯一事实源）

## 当前生效

| 编号 | 决策 | 备注 |
| --- | --- | --- |
| ADR-0001 | 零依赖 | |

## 已提议（未实施）

| 编号 | 决策 | 备注 |
| --- | --- | --- |

## 已废弃

（暂无）
`;

const ADR_ACTIVE = `# ADR-0001 零依赖

- 状态：生效中
- 日期：2026-01-01
`;

const GLOSSARY = `# 术语表

| 中文名 | 英文名（唯一） | 定义 | 禁用同义词 |
| --- | --- | --- | --- |
| 卡片 | Card | 看板上的最小工作单元 | task, ticket |
`;

function makeValidRepo() {
  const root = makeTmpDir();
  writeFile(root, 'docs/adr/INDEX.md', INDEX_OK);
  writeFile(root, 'docs/adr/0001-zero-dependency.md', ADR_ACTIVE);
  writeFile(root, 'docs/glossary.md', GLOSSARY);
  writeFile(root, '.solomap/specs/card_x.md', '# Spec\n\n依据 ADR-0001 执行。\n');
  return root;
}

describe('verify-docs 正样本', () => {
  it('合法组合 0 error 0 warning', () => {
    const { errors, warnings } = verifyDocs(makeValidRepo());
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });
});

describe('verify-docs B1 ADR 一致性负样本', () => {
  it('状态行与 INDEX 所在表不一致 → 检出', () => {
    const root = makeValidRepo();
    writeFile(root, 'docs/adr/0001-zero-dependency.md', ADR_ACTIVE.replace('生效中', '已提议'));
    const { errors } = verifyDocs(root);
    assert.ok(errors.some((e) => e.includes('[B1]') && e.includes('0001') && e.includes('不一致')),
      `应检出状态行漂移，实际 errors: ${JSON.stringify(errors)}`);
  });

  it('INDEX 列出编号但文件缺失 → 检出', () => {
    const root = makeValidRepo();
    writeFile(root, 'docs/adr/INDEX.md', INDEX_OK.replace(
      '| ADR-0001 | 零依赖 | |',
      '| ADR-0001 | 零依赖 | |\n| ADR-0002 | 状态机 | |',
    ));
    const { errors } = verifyDocs(root);
    assert.ok(errors.some((e) => e.includes('[B1]') && e.includes('ADR-0002') && e.includes('无对应文件')),
      `应检出文件缺失，实际 errors: ${JSON.stringify(errors)}`);
  });

  it('文件未在 INDEX 登记 → 检出', () => {
    const root = makeValidRepo();
    writeFile(root, 'docs/adr/0002-state-machine.md', ADR_ACTIVE.replace('ADR-0001', 'ADR-0002'));
    const { errors } = verifyDocs(root);
    assert.ok(errors.some((e) => e.includes('[B1]') && e.includes('0002') && e.includes('未在 INDEX')),
      `应检出未登记文件，实际 errors: ${JSON.stringify(errors)}`);
  });

  it('Supersedes 不闭合（旧文件未废弃）→ 检出', () => {
    const root = makeValidRepo();
    writeFile(root, 'docs/adr/INDEX.md', INDEX_OK.replace(
      '| ADR-0001 | 零依赖 | |',
      '| ADR-0001 | 零依赖 | |\n| ADR-0002 | 新零依赖 | |',
    ));
    writeFile(root, 'docs/adr/0002-zero-dependency-v2.md',
      '# ADR-0002 新零依赖\n\n- 状态：生效中\n\nSupersedes ADR-0001\n');
    const { errors } = verifyDocs(root);
    const supersedesErrors = errors.filter((e) => e.includes('Supersedes'));
    assert.ok(supersedesErrors.some((e) => e.includes('未改为被取代类措辞')),
      `应检出旧文件状态未改，实际 errors: ${JSON.stringify(errors)}`);
    assert.ok(supersedesErrors.some((e) => e.includes('未列入 INDEX「已废弃」表')),
      `应检出旧文件未入已废弃表，实际 errors: ${JSON.stringify(errors)}`);
  });
});

describe('verify-docs B2 术语禁用词负样本', () => {
  it('扫描范围内出现禁用词 → 检出（warning 级）', () => {
    const root = makeValidRepo();
    writeFile(root, 'server/app.js', 'function run(task) { return task; }\n');
    const { errors, warnings } = verifyDocs(root);
    assert.deepEqual(errors, []);
    assert.ok(warnings.some((w) => w.includes('[B2]') && w.includes('server/app.js:1') && w.includes('task')),
      `应检出禁用词 task，实际 warnings: ${JSON.stringify(warnings)}`);
  });

  it('豁免区（docs/research/）命中禁用词 → 不检出', () => {
    const root = makeValidRepo();
    writeFile(root, 'docs/research/old-report.md', '历史文档里的 task 与 ticket 讨论。\n');
    const { warnings } = verifyDocs(root);
    assert.deepEqual(warnings, []);
  });
});

describe('verify-docs B3 Spec 引用闭合负样本', () => {
  it('Spec 引用不存在的 ADR → 检出', () => {
    const root = makeValidRepo();
    writeFile(root, '.solomap/specs/card_x.md', '# Spec\n\n依据 ADR-0999 执行。\n');
    const { errors } = verifyDocs(root);
    assert.ok(errors.some((e) => e.includes('[B3]') && e.includes('ADR-0999') && e.includes('不存在')),
      `应检出引用不存在的 ADR，实际 errors: ${JSON.stringify(errors)}`);
  });

  it('Spec 引用已废弃 ADR → 检出', () => {
    const root = makeValidRepo();
    writeFile(root, 'docs/adr/INDEX.md', INDEX_OK
      .replace('| ADR-0001 | 零依赖 | |\n\n## 已提议', '\n## 已提议')
      .replace('## 已废弃\n\n（暂无）', '## 已废弃\n\n| 编号 | 决策 | 备注 |\n| --- | --- | --- |\n| ADR-0001 | 零依赖 | |'));
    writeFile(root, 'docs/adr/0001-zero-dependency.md', ADR_ACTIVE.replace('生效中', '已被 ADR-0002 取代'));
    const { errors } = verifyDocs(root);
    assert.ok(errors.some((e) => e.includes('[B3]') && e.includes('ADR-0001') && e.includes('已废弃')),
      `应检出引用已废弃 ADR，实际 errors: ${JSON.stringify(errors)}`);
    // 同 fixture 下 B1 应保持 0 error（已废弃表 ↔ 被取代状态行是一致的组合）
    assert.ok(!errors.some((e) => e.includes('[B1]')),
      `已废弃组合不应触发 B1 误报，实际 errors: ${JSON.stringify(errors)}`);
  });

  it('.solomap/specs/ 不存在 → 跳过不报错', () => {
    const root = makeTmpDir();
    writeFile(root, 'docs/adr/INDEX.md', INDEX_OK);
    writeFile(root, 'docs/adr/0001-zero-dependency.md', ADR_ACTIVE);
    const { errors } = verifyDocs(root);
    assert.deepEqual(errors, []);
  });
});
