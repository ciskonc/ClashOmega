#!/usr/bin/env node
/**
 * 控件映射表一致性门禁
 *
 * 校验 popup.html 的静态控件集合与 docs/e2e-control-map.json 完全一致：
 *   1. 多一个 / 少一个都 FAIL（新增控件必须同 PR 登记断言）
 *   2. 每个 S 类（副作用语义控件）必须有 tier=a 或 tier=b1 的断言
 *   3. 每个 D 类必须有 tier=c 的断言
 *   4. 每个 E 类必须有 pre 前置条件
 *   5. 输出分类与档位统计
 *
 * 这道门禁的价值：防止「新增控件却没有任何效果断言」——
 * 那种控件会在回归时静默失效，而 CI 全绿。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2] || process.cwd();
const failures = [];

const html = await readFile(join(root, 'extension/popup/popup.html'), 'utf8');

// 从 DOM 机械提取控件定位符
const found = [];
for (const m of html.matchAll(/<(button|input|select|a)\b([^>]*)>/g)) {
  const tag = m[1], attrs = m[2];
  const id = attrs.match(/\bid="([^"]+)"/)?.[1];
  const dm = attrs.match(/\bdata-mode="([^"]+)"/)?.[1];
  const cm = attrs.match(/\bdata-clash-mode="([^"]+)"/)?.[1];
  const st = attrs.match(/\bdata-sub-tab="([^"]+)"/)?.[1];
  const cls = attrs.match(/\bclass="([^"]+)"/)?.[1] || '';
  const href = attrs.match(/\bhref="([^"]+)"/)?.[1];
  if (id) found.push('#' + id);
  else if (dm) found.push('[data-mode="' + dm + '"]');
  else if (cm) found.push('[data-clash-mode="' + cm + '"]');
  else if (st && cls.includes('settings-sub-tab-save')) found.push('.settings-sub-tab-save[data-sub-tab="' + st + '"]');
  else if (st && cls.includes('settings-sub-tab')) found.push('.settings-sub-tab[data-sub-tab="' + st + '"]');
  else if (href) found.push('a[href="' + href + '"]');
}

let map;
try {
  map = JSON.parse(await readFile(join(root, 'docs/e2e-control-map.json'), 'utf8'));
} catch (e) {
  console.error('[FAIL] 读取 docs/e2e-control-map.json 失败: ' + e.message);
  process.exit(1);
}

const registered = map.controls.map(c => c.key);
const missing = found.filter(f => !registered.includes(f));
const orphan = registered.filter(r => !found.includes(r));

for (const m of missing) failures.push('popup.html 中的控件未登记到映射表: ' + m);
for (const o of orphan) failures.push('映射表中的控件在 popup.html 已不存在: ' + o);

// 分类与断言要求
const byKind = { S: 0, D: 0, E: 0, X: 0 };
const byTier = {};
const byLane = {};
for (const c of map.controls) {
  byKind[c.kind] = (byKind[c.kind] || 0) + 1;
  byTier[c.tier] = (byTier[c.tier] || 0) + 1;
  byLane[c.lane || 'pr'] = (byLane[c.lane || 'pr'] || 0) + 1;
  if (c.kind === 'S' && c.tier === 'c') {
    failures.push('S 类控件缺少非 c 档断言（须有 a/b1/b2/d 之一）: ' + c.key);
  }
  // 进 PR 必过门禁的 S 类必须有 a 或 b1 档（b2 依赖真内核、d 依赖真实环境，不进 PR lane）
  if (c.kind === 'S' && c.lane === 'pr' && !['a', 'b1'].includes(c.tier)) {
    failures.push('S 类控件在 PR lane 但只有 ' + c.tier + ' 档断言（须 a 或 b1）: ' + c.key);
  }
  if (c.kind === 'D' && c.tier !== 'c') {
    failures.push('D 类控件缺少 c 档断言: ' + c.key);
  }
  if (c.kind === 'E' && !c.pre) {
    failures.push('E 类控件缺少 pre 前置条件: ' + c.key);
  }
  if (!c.assert) failures.push('缺少 assert 描述: ' + c.key);
}

console.log('=== 控件映射表门禁 ===');
console.log('popup.html 静态控件: ' + found.length + ' 个');
console.log('映射表登记: ' + registered.length + ' 个');
console.log('分类: ' + JSON.stringify(byKind));
console.log('断言档位: ' + JSON.stringify(byTier));
console.log('lane 分布: ' + JSON.stringify(byLane));

if (failures.length) {
  console.error('');
  for (const f of failures) console.error('[FAIL] ' + f);
  console.error('');
  console.error('控件映射表门禁失败 ' + failures.length + ' 项');
  process.exit(1);
}
console.log('[OK] 控件映射表与 popup.html 一致（' + found.length + ' 个控件，S 类断言要求已满足）');
