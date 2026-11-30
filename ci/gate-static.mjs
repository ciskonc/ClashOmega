#!/usr/bin/env node
/**
 * ClashOmega L0 静态门禁（stage 0）
 *
 * 机械可判定的检查，任何一项不符即退出码 1，阻断 CI。
 * 存在原因：v1.4.9/v1.4.10 把「.ps1 丢 UTF-8 BOM」的致命回归发到了用户手里，
 *          而当时发布流程里没有任何一道门禁能拦住它。
 *
 * 用法：
 *   node tools/gate-static.mjs            # 检查项目自身
 *   node tools/gate-static.mjs <dir>      # 检查指定目录（如解压后的 zip）
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative, extname, basename } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.argv[2] || process.cwd();
const failures = [];
const notes = [];

const fail = (gate, detail) => failures.push({ gate, detail });
const note = (gate, detail) => notes.push({ gate, detail });

// ── 1. 编码与行尾（字节级）──
async function walk(dir, out = []) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (['node_modules', '.git', 'extension.7z'].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = await walk(root);
const ps1Files = files.filter(f => extname(f) === '.ps1');
const batFiles = files.filter(f => extname(f) === '.bat');

for (const f of ps1Files) {
  const buf = await readFile(f);
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  if (!hasBom) {
    fail('ps1-bom', relative(root, f) + ' 缺少 UTF-8 BOM（PS 5.1 会按 ANSI 读取 → 中文乱码 → 语法错误 → 宿主无法启动）');
  }
  // 正文里的 U+FEFF（读时未剥 BOM 又写回会累积）
  const body = buf.subarray(buf.length >= 3 && buf[0] === 0xef ? 3 : 0).toString('utf8');
  const stray = (body.match(/\uFEFF/g) || []).length;
  if (stray > 0) fail('ps1-stray-bom', relative(root, f) + ' 正文含 ' + stray + ' 个残留 BOM 字符（U+FEFF）');
}

for (const f of batFiles) {
  const buf = await readFile(f);
  let lfOnly = 0, crlf = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a) {
      if (i > 0 && buf[i - 1] === 0x0d) crlf++;
      else lfOnly++;
    }
  }
  if (lfOnly > 0) {
    fail('bat-crlf', relative(root, f) + ' 含 ' + lfOnly + ' 个 LF-only 换行（.bat 必须 CRLF）');
  }
}

// ── 2. JS 语法 ──
const jsFiles = files.filter(f => extname(f) === '.js');
for (const f of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    fail('js-syntax', relative(root, f) + ' → ' + String(e.stderr || e.message).split('\n').slice(0, 3).join(' '));
  }
}

// ── 3. JSON 语法 ──
const jsonFiles = files.filter(f => extname(f) === '.json');
for (const f of jsonFiles) {
  try { JSON.parse(await readFile(f, 'utf8')); }
  catch (e) { fail('json-syntax', relative(root, f) + ' → ' + e.message.split('\n')[0]); }
}

// ── 4. 版本号一致性 ──
async function readTextOr(p) { try { return await readFile(p, 'utf8'); } catch { return null; } }
const manifestText = await readTextOr(join(root, 'extension/manifest.json'));
if (manifestText) {
  const manifest = JSON.parse(manifestText);
  const v = manifest.version;
  note('version', 'manifest.version = ' + v);
  const checks = [
    ['README.md', /version-(\d+\.\d+\.\d+)/],
    ['README_EN.md', /version-(\d+\.\d+\.\d+)/],
    ['docs/index.html', /(\d+\.\d+\.\d+)/],
  ];
  for (const [rel, re] of checks) {
    const t = await readTextOr(join(root, rel));
    if (t === null) { note('version-skip', rel + ' 不存在，跳过'); continue; }
    const m = t.match(re);
    if (!m) fail('version-missing', rel + ' 找不到版本串');
    else if (m[1] !== v) fail('version-mismatch', rel + ' = ' + m[1] + '，manifest = ' + v);
  }
  const cl = await readTextOr(join(root, 'CHANGELOG.md'));
  if (cl) {
    const top = cl.match(/^## v(\d+\.\d+\.\d+)/m);
    if (!top) fail('version-changelog', 'CHANGELOG.md 顶部没有 ## vX.Y.Z 条目');
    else if (top[1] !== v) fail('version-changelog', 'CHANGELOG 顶部 = ' + top[1] + '，manifest = ' + v);
  }
}

// ── 5. locales 三语 key 对齐 + 无空值 ──
const langFiles = ['zh_CN', 'en', 'ja'].map(l => join(root, 'extension/locales', l + '.json'));
if (langFiles.every(f => { try { statSyncSafe(f); return true; } catch { return false; } })) {
  const sets = [];
  for (const f of langFiles) {
    const j = JSON.parse(await readFile(f, 'utf8'));
    const keys = Object.keys(j);
    sets.push({ lang: basename(f, '.json'), keys });
    const empties = Object.entries(j).filter(([, v]) => v === '').map(([k]) => k);
    if (empties.length) fail('i18n-empty', basename(f, '.json') + ' 空值 key: ' + empties.join(', '));
  }
  const base = sets[0];
  for (const s of sets.slice(1)) {
    const missing = base.keys.filter(k => !s.keys.includes(k));
    const extra = s.keys.filter(k => !base.keys.includes(k));
    if (missing.length) fail('i18n-align', s.lang + ' 缺少: ' + missing.join(', '));
    if (extra.length) fail('i18n-align', s.lang + ' 多出: ' + extra.join(', '));
  }
  if (!failures.some(f => f.gate.startsWith('i18n'))) {
    note('i18n', '三语 key 对齐：' + base.keys.length + ' 个');
  }
}

function statSyncSafe(p) { try { return stat(p); } catch { throw new Error('missing'); } }

// ── 6. PS 5.1 语法（Windows 才有 powershell.exe）──
if (process.platform === 'win32') {
  for (const f of ps1Files) {
    const cmd = "$e=$null;$t=$null;[System.Management.Automation.Language.Parser]::ParseFile('" +
      f.replace(/'/g, "''") + "',[ref]$t,[ref]$e)|Out-Null; if($e.Count -eq 0){'OK'}else{($e|%{$_.ToString()}) -join ' | '}";
    try {
      const out = execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command', cmd], { encoding: 'utf8', stdio: 'pipe' }).trim();
      if (out !== 'OK') fail('ps51-syntax', relative(root, f) + ' → ' + out.slice(0, 300));
    } catch (e) {
      fail('ps51-syntax', relative(root, f) + ' → ' + String(e.stdout || e.message).slice(0, 200));
    }
  }
  if (ps1Files.length) note('ps51', 'Windows PowerShell 5.1 语法校验通过：' + ps1Files.length + ' 个文件');
} else {
  note('ps51-skip', '非 Windows，跳过 PS 5.1 语法校验（该门禁只能在 windows runner 上跑）');
}

// ── 输出 ──
console.log('=== ClashOmega L0 静态门禁 ===');
console.log('目标目录: ' + root);
console.log('');
for (const n of notes) console.log('  [INFO] ' + n.gate + ': ' + n.detail);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log('  [FAIL] ' + f.gate + ': ' + f.detail);
  console.log('');
  console.log('门禁失败 ' + failures.length + ' 项');
  process.exit(1);
}
console.log('');
console.log('门禁通过');
