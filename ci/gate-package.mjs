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
  // 关键：剥离继承的 PSModulePath 再调 powershell.exe（5.1）。
  // 本门禁常从 pwsh 7 会话启动（本地终端 / CI 的 shell: pwsh），pwsh 7 会把自己的
  // 模块目录注入 PSModulePath；5.1 继承后优先加载 pwsh 7.7 版 Microsoft.PowerShell.Archive，
  // 其 psm1 调用 ExtractToDirectory 的 3 参重载在 5.1 的 .NET Framework 上不存在，
  // Expand-Archive 报非终止错误却 exit 0 —— 解压产物为空目录，L4 全部误报「文件缺失」。
  // 剥离后 5.1 使用自身默认模块路径。
  const env51 = { ...process.env };
  delete env51.PSModulePath;
  execFileSync('powershell.exe', ['-NoProfile', '-Command',
    "Expand-Archive -LiteralPath '" + zip + "' -DestinationPath '" + tmp + "' -Force"],
    { stdio: 'pipe', env: env51 });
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
