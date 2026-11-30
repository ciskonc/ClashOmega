#!/usr/bin/env node
/**
 * L2 协议级实测门禁（Native Host + mock Clash）
 *
 * 两个关键设计（来自对抗审查维度 B 的实测结论）：
 *
 * 1. 握手必须用【管道】，不能用文件重定向。
 *    实测：cmd /c "bat < in.bin > out.bin" 因 bat 内 chcp 65001 与 cmd 文件重定向
 *    组合冲突，产出 0 字节输出且退出码为 0 → 门禁假绿。
 *    Chrome 真实用的是管道，管道方式实测正常。
 *
 * 2. Clash 侧用【mock HTTP server】，不依赖真实内核。
 *    GitHub runner 上没有 mihomo/Clash Verge Rev，真内核契约测试改为本地/夜间任务。
 *
 * 断言对象是边界另一侧的真实响应，不是「进程没报错」。
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = process.argv[2] || process.cwd();
const failures = [];
const notes = [];

// ─── 1. 启动 mock Clash 内核 ───
const mockState = { rules: [], configs: { mode: 'rule', 'mixed-port': 7890 } };
const mock = createServer((req, res) => {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'unauthorized' }));
    return;
  }
  const path = req.url.split('?')[0];
  const send = (obj, code = 200) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (path === '/version') return send({ version: 'mock-1.0', meta: true });
  if (path === '/rules') return send({ rules: mockState.rules });
  if (path === '/proxies') return send({ proxies: { GLOBAL: { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT'] } } });
  if (path === '/configs') return send(mockState.configs);
  if (path === '/connections') return send({ connections: [] });
  if (path === '/providers/rules') return send({ providers: {} });
  res.writeHead(404); res.end('{}');
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockPort = mock.address().port;
const mockUrl = 'http://127.0.0.1:' + mockPort;
notes.push('mock Clash 内核已启动: ' + mockUrl);

// ─── 2. 准备临时配置与宿主副本 ───
const tmp = await mkdtemp(join(tmpdir(), 'clashomega-l2-'));
const cfgPath = join(tmp, 'config.yaml');
await writeFile(cfgPath, 'rules:\n  - \'DOMAIN,existing.com,DIRECT\'\n', 'utf8');

// 宿主副本（避免测试污染仓库文件）
const hostDir = join(tmp, 'host');
await import('node:fs/promises').then((m) => m.mkdir(hostDir, { recursive: true }));
for (const f of ['clash_rules_manager.ps1', 'clash_rules_manager.bat']) {
  await copyFileSafe(join(root, 'native-host', f), join(hostDir, f));
}
async function copyFileSafe(src, dst) {
  await writeFile(dst, await readFile(src));
}

// ─── 3. 管道方式握手（模拟 Chrome 的 stdio 协议）───
function nativeCall(action, extra = {}, timeoutMs = 20000) {
  return new Promise((resolvePromise) => {
    const ps = spawn('cmd.exe', ['/d', '/c', join(hostDir, 'clash_rules_manager.bat')], {
      cwd: hostDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, CLASH_CONFIG_PATH: cfgPath, CLASH_API_URL: mockUrl, CLASH_API_SECRET: 'mock-secret' },
    });
    let buf = Buffer.alloc(0);
    let err = '';
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ps.kill(); } catch {}
      resolvePromise(result);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, error: 'timeout_' + timeoutMs + 'ms', stderr: err.slice(0, 400) });
    }, timeoutMs);

    ps.stderr.on('data', (d) => { err += d.toString(); });

    // 宿主是 while(true) 循环：处理完一条消息后会继续等下一条 → 进程不会退出，
    // 因此不能等 'close' 事件，必须在读到「完整一帧」后立即 resolve。
    ps.stdout.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length < 4) return;
      const msgLen = buf.readInt32LE(0);
      if (msgLen <= 0) { finish({ ok: false, error: 'bad_length(' + msgLen + ')', stderr: err.slice(0, 400) }); return; }
      if (buf.length < 4 + msgLen) return;   // 还没读满，继续等
      const body = buf.subarray(4, 4 + msgLen).toString('utf8');
      let json = null;
      try { json = JSON.parse(body); } catch {}
      finish({ ok: !!json, json, raw: body, stderr: err.slice(0, 400) });
    });

    ps.on('error', (e) => finish({ ok: false, error: 'spawn_error: ' + e.message, stderr: err.slice(0, 400) }));

    // 先写 4 字节小端长度前缀 + UTF-8 JSON
    const payload = Buffer.from(JSON.stringify({ action, ...extra }), 'utf8');
    const len = Buffer.alloc(4);
    len.writeInt32LE(payload.length, 0);
    try {
      ps.stdin.write(len);
      ps.stdin.write(payload);
    } catch (e) {
      finish({ ok: false, error: 'write_failed: ' + e.message, stderr: err.slice(0, 400) });
    }
  });
}
// ─── 4. 断言 ───
const ping = await nativeCall('ping');
if (!ping.ok) {
  failures.push('ping 握手失败: ' + ping.error + (ping.stderr ? ' | stderr: ' + ping.stderr : ''));
} else if (ping.json.success !== true) {
  failures.push('ping 响应 success != true: ' + ping.raw);
} else {
  notes.push('ping 握手成功: ' + ping.raw);
}

// ping 的 configPath 应指向我们注入的临时文件
if (ping.ok && ping.json.configPath && !String(ping.json.configPath).includes(cfgPath.replace(/\\/g, '\\\\')) && !String(ping.json.configPath).includes('clashomega-l2-')) {
  notes.push('ping.configPath = ' + ping.json.configPath + '（未指向注入的临时文件，仅记录）');
}

// getRules 应能读到我们写的临时 YAML
const getRules = await nativeCall('getRules');
if (!getRules.ok) {
  failures.push('getRules 失败: ' + getRules.error);
} else if (!Array.isArray(getRules.json.rules) || getRules.json.rules.length === 0) {
  failures.push('getRules 返回空规则数组，注入的 CLASH_CONFIG_PATH 未被读取');
} else {
  notes.push('getRules 读到 ' + getRules.json.rules.length + ' 条规则（临时 YAML 注入生效）');
}

// ─── 5. 清理 ───
mock.close();
await rm(tmp, { recursive: true, force: true }).catch(() => {});

// ─── 输出 ───
console.log('=== L2 协议级实测门禁 ===');
for (const n of notes) console.log('  [INFO] ' + n);
if (failures.length) {
  console.log('');
  for (const f of failures) console.log('  [FAIL] ' + f);
  console.log('');
  console.log('L2 门禁失败 ' + failures.length + ' 项');
  process.exit(1);
}
console.log('');
console.log('L2 门禁通过');
