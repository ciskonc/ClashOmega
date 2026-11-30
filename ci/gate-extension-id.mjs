#!/usr/bin/env node
/**
 * 扩展身份一致性门禁（L0 的一部分）
 *
 * 目的：防止「扩展 ID 变了但宿主清单没变」这类事故。
 *   历史：v1.3.7 扩展 ID 固定后，若 manifest 的 key 被误改，
 *         侧载/开发模式下扩展 ID 会变 → 宿主清单的 allowed_origins 不匹配
 *         → Chrome 拒绝启动宿主 → 扩展永远显示「Native Host 未安装」。
 *
 * 校验三方一致：
 *   1. extension/manifest.json 的 key 推导出的扩展 ID
 *   2. native-host/install.ps1 的 $defaultExtId
 *   3. native-host/diagnose.ps1 的 $defaultId
 *
 * ID 推导算法（经本机 Playwright 实测校验）：
 *   base64 解码 key → SHA-256 → 取前 16 字节 → 每字节拆两个 nibble → 映射到 a..p
 *   注意：不是 SHA-1（用 SHA-1 会算出错误的 ID —— 已有审查员因此误报过一次）
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2] || process.cwd();
const failures = [];

function computeExtensionId(keyB64) {
  const hash = createHash('sha256').update(Buffer.from(keyB64, 'base64')).digest();
  let id = '';
  for (let i = 0; i < 16; i++) {
    id += String.fromCharCode(97 + (hash[i] >> 4));
    id += String.fromCharCode(97 + (hash[i] & 0x0f));
  }
  return id;
}

const manifestPath = join(root, 'extension/manifest.json');
let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
} catch (e) {
  console.error('[FAIL] 读取 manifest.json 失败: ' + e.message);
  process.exit(1);
}

if (!manifest.key) {
  failures.push('extension/manifest.json 缺少 "key" 字段 → 侧载/开发模式下扩展 ID 会变 → 宿主 allowed_origins 必然不匹配');
} else {
  const derived = computeExtensionId(manifest.key);
  console.log('[INFO] manifest key 推导扩展 ID = ' + derived);

  const readVar = async (rel, name) => {
    try {
      const t = await readFile(join(root, rel), 'utf8');
      const m = t.match(new RegExp('\\$' + name + "\\s*=\\s*'([^']+)'"));
      return m ? m[1] : null;
    } catch { return null; }
  };

  const inst = await readVar('native-host/install.ps1', 'defaultExtId');
  const diag = await readVar('native-host/diagnose.ps1', 'defaultId');
  console.log('[INFO] install.ps1  $defaultExtId = ' + (inst || '(未找到)'));
  console.log('[INFO] diagnose.ps1 $defaultId    = ' + (diag || '(未找到)'));

  if (inst && inst !== derived) {
    failures.push('install.ps1 的 $defaultExtId(' + inst + ') != manifest 推导 ID(' + derived + ')');
  }
  if (diag && diag !== derived) {
    failures.push('diagnose.ps1 的 $defaultId(' + diag + ') != manifest 推导 ID(' + derived + ')');
  }
  if (!inst) failures.push('install.ps1 中找不到 $defaultExtId');
  if (!diag) failures.push('diagnose.ps1 中找不到 $defaultId');
}

if (failures.length) {
  console.error('');
  for (const f of failures) console.error('[FAIL] ' + f);
  console.error('');
  console.error('扩展身份门禁失败 ' + failures.length + ' 项');
  process.exit(1);
}
console.log('[OK] 扩展身份三方一致');
