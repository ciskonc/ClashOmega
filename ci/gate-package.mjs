#!/usr/bin/env node
/**
 * 发布产物门禁：解压 zip 后逐文件校验
 * 这是 AGENTS.md「打包后必须逐文件校验」的机械化 —— v1.4.9/v1.4.10 的 BOM 事故
 * 就是因为打包后没有这道校验而流到用户手里的。
 */
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const zip = process.argv[2];
if (!zip) { console.error('[FAIL] 缺少 zip 路径参数'); process.exit(1); }

const tmp = await mkdtemp(join(tmpdir(), 'clashomega-pkg-'));
const failures = [];

try {
  // 解压（PowerShell 的 Expand-Archive 在 windows runner 上可用）
  execFileSync('powershell.exe', ['-NoProfile', '-Command',
    "Expand-Archive -LiteralPath '" + zip + "' -DestinationPath '" + tmp + "' -Force"],
    { stdio: 'pipe' });
} catch (e) {
  console.error('[FAIL] 解压失败: ' + String(e.message).slice(0, 200));
  process.exit(1);
}

// 复用 gate-static 的检查逻辑（对解压目录跑）
try {
  execFileSync(process.execPath, [join(process.cwd(), 'ci', 'gate-static.mjs'), tmp], { stdio: 'inherit' });
} catch (e) {
  failures.push('解压后的目录未通过 L0 静态门禁');
}

// 额外：不得包含生成物与历史产物
for (const bad of ['native-host/com.clash.omega.json', 'extension/extension.7z']) {
  try {
    await readFile(join(tmp, bad));
    failures.push('zip 内不该包含: ' + bad);
  } catch { /* 不存在，正确 */ }
}

// 必须包含模板与新增脚本
for (const need of ['native-host/com.clash.omega.template.json', 'native-host/diagnose.ps1', 'native-host/uninstall.bat']) {
  try {
    await readFile(join(tmp, need));
  } catch {
    failures.push('zip 内缺少: ' + need);
  }
}

await rm(tmp, { recursive: true, force: true }).catch(() => {});

if (failures.length) {
  console.error('');
  for (const f of failures) console.error('[FAIL] ' + f);
  console.error('');
  console.error('发布产物门禁失败 ' + failures.length + ' 项');
  process.exit(1);
}
console.log('[OK] 发布产物校验通过');
