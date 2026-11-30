#!/usr/bin/env node
/**
 * tag 版本号必须等于 manifest 版本号
 * 借鉴 dsh-context release.yml 的「Verify version matches the tag」
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[3] || process.cwd();
const tag = process.argv[2];
if (!tag) { console.error('[FAIL] 缺少 tag 参数'); process.exit(1); }

const manifest = JSON.parse(await readFile(join(root, 'extension/manifest.json'), 'utf8'));
const m = tag.match(/^v?(\d+\.\d+\.\d+)$/);
if (!m) { console.error('[FAIL] tag 格式非法: ' + tag); process.exit(1); }
if (m[1] !== manifest.version) {
  console.error('[FAIL] tag ' + tag + ' 与 manifest.version ' + manifest.version + ' 不一致');
  process.exit(1);
}
console.log('[OK] tag ' + tag + ' == manifest.version ' + manifest.version);
