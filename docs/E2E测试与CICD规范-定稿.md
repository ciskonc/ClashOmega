# ClashOmega E2E 测试与 CI/CD 规范（定稿）

> 定稿日期：2026-11-30 ｜ 版本：v1.0
> 审查流程：草案 → 4 名 minimax agent 四维对抗审查（76 条问题）→ 逐条合并 → 定稿
> 适用范围：ClashOmega Chrome 扩展（extension/）+ Native Host（native-host/）
> 状态：**本文件取代草案，是最终版规范**。四份审查分册在配套文件夹内供追溯。

---

## 一、五层测试体系

| 层 | 名称 | 测什么 | 判定标准 | CI job |
|---|---|---|---|---|
| L0 | 静态门禁 | 语法 / 编码 / 行尾 / 版本一致性 / 扩展身份 / 控件映射表 | 任一不符 → 失败 | static |
| L1 | 纯函数单测 | 不触碰文件/注册表/网络/进程的函数 | 输入→输出精确匹配 | units |
| L2a | 宿主协议实测 | Native Host stdio 协议（ping/getRules/addRule 等 13 个 action） | 管道握手成功 + 响应 JSON 字段 | native |
| L2b | Clash API 契约 | 真实 mihomo REST API 交互（GET /rules / PUT /configs?force=true 等） | HTTP 200 + 关键字段存在 | nightly（需真内核） |
| L3 | 交互效果断言 | 点击控件后系统状态确实改变 | 四档断言（见 §三） | e2e |
| L4 | 发布产物校验 | zip 内逐文件 BOM/CRLF/版本/排除项 | 解压后逐文件校验通过 | build |

### L1/L2 判据（唯一标准：是否触碰外部状态）

- **L1** = 不触碰文件系统/注册表/网络/进程，只做「输入→输出」
  - PS1 侧：Add-Rule、Remove-Rule、ConvertTo-YamlScalar、ConvertTo-JsScalar、Parse-Rules、Sync-SnapshotRules
  - JS 侧：parseApiBase、validateRulesAgainstGroups、isValidRuleDomain、escapeHtml、compareSemver、filterRulesBySearchTerm、smartGroupDomains
- **L2** = 进程边界或网络边界，断言对象是边界另一侧的真实响应
  - Write-Config（含文件 IO）→ **L2a 文件层**，不是 L1
  - 一切 Get-ConfigPath / Detect-Client / Get-ScriptPath（读注册表与固定目录）→ **L2**

### L2a 与 L2b 拆分（CI 可行性关键）

- **L2a 宿主协议测试**：**不需要 Clash**。用 `CLASH_CONFIG_PATH` 指向临时 YAML，断言文件内容变化。可在任意 Windows runner 跑，**必过门禁**。
- **L2b Clash API 契约**：**需要真 mihomo**。打 `@clash` tag，只在装有 mihomo 的 runner 跑，**不进 PR 必过门禁**。

### 宿主侧 E2E 可达性（待定位，不是「测不了」）

Playwright 的 Chromium 环境实测无法启动 Native Host（原因未定位，三个候选：①Chromium 品牌注册表键不存在 ②宿主 .bat 可执行性 ③allowed_origins 与扩展 ID 不匹配）。在根因定位前，L2 用「真实进程握手 + 管道协议」覆盖协议层，另设独立门禁「宿主启动失败诊断」记录 stdout/stderr/exit code/注册表快照。

---

## 二、L0 静态门禁清单（全部已落地并实测）

| # | 门禁 | 脚本 | 为什么必须 |
|---|---|---|---|
| 1 | JS 语法（node --check，7 个文件） | gate-static.mjs | 语法错 = 扩展崩 |
| 2 | **PS1 UTF-8 BOM**（字节级断言，EF BB BF 开头 + 正文无残留 U+FEFF） | 同上 | **v1.4.9 事故直接防线**：PS5.1 按 ANSI 读无 BOM UTF-8 → 中文乱码 → 24 处语法错误 → 宿主无法启动 |
| 3 | **PS 5.1 语法解析**（powershell.exe，不是 pwsh） | 同上 | pwsh 7.x 不会检出 5.1 专属的编码解析差异（实测：CP1252 模拟下 0 errors vs 本机 CP936 下 24 errors） |
| 4 | .bat CRLF（字节级） | 同上 | cmd 解析 goto/label 依赖 CRLF |
| 5 | JSON 语法（5 个文件） | 同上 | |
| 6 | 版本四处一致（manifest == README == README_EN == docs/index.html == CHANGELOG） | 同上 | docs/index.html 曾两次漏更 |
| 7 | locales 三语 key 集合完全对齐 + 无空值 | 同上 | |
| 8 | **扩展身份三方一致**（manifest key 推导 == install.ps1 $defaultExtId == diagnose.ps1 $defaultId） | gate-extension-id.mjs | ID 不一致 → Chrome 报 forbidden → 与「未安装」难以区分。推导算法：base64 解码 key → **SHA-256** 取前 16 字节 → nibble 映射 a..p（**不是 SHA-1**） |
| 9 | **控件映射表一致性**（popup.html 静态控件集合 == docs/e2e-control-map.json） | gate-controls.mjs | 防止「新增控件却没有任何效果断言」→ 静默失效回归 |

**v1.4.9 事故的教训（为什么这些门禁是硬性的）**：当时 PS1 丢 BOM 的原因是批量替换脚本用 ReadAllText 自动剥离了 BOM，而 `[int][char]$raw[0] -eq 0xFEFF` 判断**永远为 false** → 每次替换都把 BOM 写没了。发布流程没有任何一道门禁能拦住它。

---

## 三、L3 交互效果断言（四档体系）

### 3.1 档位定义（判据：断言对象与被测代码的**独立性**）

独立观察者 > 被测代码自身写入的内部状态。Chrome 官方原文：「base your tests on what is visible to the user」「avoid accessing internal state in an integration test」。

| 档 | 断言对象 | 本项目取证方式 | 可信度 |
|---|---|---|---|
| **L3-d 外部效果事实** | ① Native Host 写入的文件真实内容（Script.js customRules / YAML rules）② mihomo 内核运行时（GET /configs、GET /rules）③ Windows 注册表 | ① 直接读文件（Node fs）② Clash REST API ③ reg query | **最高** |
| **L3-b 后端真实响应** | Native Host 返回的 success/error/added 数；Clash API 返回值 | 扩展内 sendToBackground 响应 + 管道直驱 | 高 |
| **L3-c 可见 UI 状态变化** | 状态点 class、按钮 disabled、列表项集合、toast 的 **类型 class**（非文本） | DOM 断言 | 中低（**必须配一条 L3-d/L3-b**） |
| **L3-a 扩展内部持久化** | chrome.storage.local | storage.local.get | **低（自证，只能作辅助）** |

### 3.2 事实源仲裁表

| 事实域 | 最终仲裁者 | 次级证据 | 不得作为断言依据 |
|---|---|---|---|
| 规则是否生效 | mihomo 运行态（GET /rules） | Script.js / YAML 文件内容 | 扩展 storage、toast |
| 规则是否落盘 | 文件内容 | 宿主回执 success | 扩展 storage |
| 扩展设置（主题/语言/缩放/布局） | chrome.storage.local | 重开 popup 后的 DOM | 内存态 |
| Clash 配置路径 / 客户端类型 | 宿主（注册表 + profiles.yaml） | 扩展 storage（可能过期） | 扩展 storage 单独 |
| 浏览器/系统代理实际状态 | 内核 mode（GET /configs.mode）+ Windows 注册表 ProxyEnable | 扩展 UI 状态点 | 扩展 storage |

冲突时处理规则：**若仲裁者与次级证据不一致 → 判定为缺陷**，测试应失败并报出两侧值。

### 3.3 二段式断言（写入型操作的 P0 用例硬规则）

任何「写入型」操作（保存设置 / 加规则 / 切模式 / 初始化脚本）的 P0 用例必须同时具备：
1. **写入段**：断言写入落点的事实（storage / 文件）；
2. **生效段**：断言该写入在下游真的产生了效果（内核状态 / 宿主返回值 / 下游 UI 反映）。
缺第 2 段的用例一律判为弱断言，CI 失败。

> 为什么：项目里保存流程是先写 storage → 再 setConfigPath → 再做连通性检测 → 失败只弹 toast、**不还原 storage**。所以「storage 断言」在 API 完全不可达时照样绿 → 漏报。

### 3.4 必测的 5 类交互断言

| 类型 | 用例 | 断言对象 |
|---|---|---|
| 并发 | 连点「添加」2 次（Promise.all 双击） | 文件内 customRules **只增加 1 条**；宿主被调用次数 == 1 |
| 幂等 | 同一规则连加 2 次 | 文件内该规则**只出现 1 次**；第二次回执 added == 0 |
| 失败路径 | 断开宿主后点「添加」 | 回执 success=false 且 error 命中 native 类；**文件内规则数不变**（差分）；toast class == toast--error |
| 回滚 | 保存设置中途抛错 | storage **不残留半写状态**（若当前实现不满足 → 先修代码再上断言） |
| 降级展示 | 制造宿主冷却（触发 10s 超时） | UI 显示「暂不可用/超时」，**不得**显示「宿主未安装」；回执 error == native_host_cooldown |

### 3.5 反模式（一律禁止）

```
反模式 1：只断言元素存在 → await expect(page.locator("#btn")).toBeVisible() 什么都没证明
反模式 2：只断言点击不报错 → await btn.click() 业务逻辑可能静默失败
反模式 3：把 toast 当独立效果证据。toast 由被测代码生成，可能与事实不符。
   正确用法：toast 只作伴随证据，且断言其**类型 class**（toast--success / toast--error）而非文本
   （toast DOM 无 i18n key → 文本随语言变；默认 2.5s 自动移除，新 toast 移除旧 toast）
反模式 4：用 sleep 等异步 → page.waitForTimeout(2000) 竞态。改用 expect.poll / expect.toPass
反模式 5：把条件可见/禁用控件硬点成「通过」。条件不满足时 test.skip() 并记录原因。
```

### 3.6 断言写法约定

1. 禁用 `expect(value).toBe(...)` 直接比对异步结果 → 一律用 `expect.poll(fn, {timeout: 5000})` 或 `expect.toPass()`（Playwright 官方：「non-retrying assertions can lead to a flaky test」）；
2. 搜索/过滤类断言必须走 `expect.poll`（源控件有 200ms 防抖）；
3. 宿主调用类断言给 ≥35s 超时（native-bridge 有 30s 冷却）或先重置冷却；
4. 断言必须指向**状态**（storage 值 / 文件字节 / API 响应体 / DOM class），不指向「元素存在」；
5. 默认断言**期望值**或**集合差分**，禁止只断言「变了」——数量类断言 `after.length === before.length ± 期望增量` 并用唯一标记保证差分归属；
6. 选择器纪律：popup 内同名 class 多元素，禁止只用 class 定位；必须 `#id` 或 `[data-sub-tab="connection"]` 组合。

### 3.7 控件映射表

**总量：64 个可交互单元 = 静态 58 + 动态 6 类。** 分类判据：

- **S 类**（有副作用语义控件）：至少 1 条 L3-a 或 L3-b1 断言（**P0 单元必须 100%**）；
- **D 类**（纯展示/导航）：至少 1 条 L3-c；
- **E 类**（条件可见/禁用）：必须写明前置条件与跳过规则；
- **X 类**（依赖不可控外部环境）：默认不进 PR 必过门禁，只做静态快照。

统计：S 类 27、D 类 29、E 类 1、X 类 1。

**P0 判定规则（满足任一条即 P0）**：
- P0-a 写用户持久数据（storage / YAML / Script.js）；
- P0-b 跨安全边界（secret / 凭据 / 外网 URL / 宿主进程 / 注册表）；
- P0-c 静默失效（失败时无 toast / 无报错 / 用户看不出已坏）；
- P0-d 幂等与迁移（安装 / 升级 / 重装 / 注册表写入）。

**门禁**：`node ci/gate-controls.mjs` 统计配额，P0 覆盖率 100%，缺一即 CI 失败。

### 3.8 落盘时机三类（映射表必填列）

| 时机 | 含义 | 断言写法 |
|---|---|---|
| **即时** | change 事件直接写 storage | change 后**立即**断言 storage |
| **保存时** | 只改 UI，点保存才写 | 先点保存按钮再断言 |
| **不落盘** | 只改输入框/DOM | 断言 DOM 状态 + **额外反向断言 storage 未变**（抓「本不该落盘的却落盘了」回归） |

---

## 四、CI/CD 规范

### 4.1 已落地的 .github/workflows

**ci.yml**（PR + push 到 master）：
- job `static`：L0 门禁（gate-static.mjs + gate-extension-id.mjs），windows-latest，timeout 15m
- job `native`：L2 协议级实测（gate-native.mjs + git diff --exit-code），needs: static，windows-latest

**release.yml**（tag `v*` + workflow_dispatch）：
- job `build`：tag 版本校验 + 打包 + gate-package.mjs + upload-artifact，permissions: contents: read
- job `publish`：`environment: release` + `permissions: contents: write`，gh release create + upload + 验证。**environment: release 是「用户明确要求才发布」的机器化表达——仓库 Settings → Environments → Required reviewers 勾选后，人工批准 == 用户授权。**

### 4.2 机械判断清单（从 4 个真实 DSH 插件 workflow 提取）

| # | 机械判断 | 来源 | 状态 |
|---|---|---|---|
| 1 | node --check 全 JS | dsh-plugin-aside | ✅ 已落地 |
| 2 | node --test 纯函数单测 | aside / plugins | 待实施 |
| 3 | 覆盖率门槛（分阶段棘轮，非 85/80 一刀切） | hotplug-hub | 待实施 |
| 4 | **git diff --exit-code -- 受管目录**（不用 git status --porcelain，本仓库假报 3 个） | hotplug-hub | ✅ 已落地 |
| 5 | **action 锁 commit SHA**（不用浮动 tag） | dsh-plugins | ✅ 已落地 |
| 6 | permissions: contents: read（最小权限） | dsh-plugins | ✅ 已落地 |
| 7 | timeout-minutes: 15（job）/ 20（release） | dsh-plugins | ✅ 已落地 |
| 8 | Windows runner（不用 ubuntu：PS5.1 与 native host 在 Linux 跑不了） | 本项目 | ✅ 已落地 |
| 9 | **打包产物校验**（zip 内 BOM/CRLF/版本） | 本项目自创 | ✅ 已落地 |
| 10 | **PS 5.1 语法校验**（用 powershell.exe 不用 pwsh） | 本项目自创 | ✅ 已落地 |
| 11 | **tag 版本号必须等于 manifest 版本** | dsh-context | ✅ 已落地 |
| 12 | **并发取消**（concurrency: group ci-<ref> + cancel-in-progress: true） | 业界 | ✅ 已落地 |

### 4.3 PS 5.1 门禁的真相（v1.4.9 事故的完整分析）

Windows PowerShell 5.1 读**无 BOM** 文件时按**系统 ANSI 代码页**解码：
- **中文 Windows（CP936/GBK）**：双字节编码按 2 字节切 UTF-8 的 3 字节汉字 → 吞掉后面的引号/括号 → **24 处语法错误**（实测复现，与 CHANGELOG 记载完全一致）
- **GitHub windows-latest（en-US, ACP=1252）**：单字节 1:1 映射 → 只显示乱码、语法结构完好 → **解析通过（假绿）**
- pwsh 7.7.0：0 errors（证实「不能用 pwsh 代替」）

→ **结论：字节级 BOM 断言是硬门禁（locale 无关、唯一可靠）；PS 5.1 解析 = 诊断（仅 BOM 缺失时用强制 CP936 解码复现中文用户故障，不依赖 runner locale）**。

### 4.4 L2 协议实测的三个关键发现

1. **文件重定向不可用**：`cmd /c "bat < in.bin > out.bin"` 因 bat 内 `chcp 65001` 与 cmd 文件重定向冲突，产出 0 字节且 exit 0（**假绿**）。**必须用管道方式** spawn cmd.exe /d /c bat（Chrome 真实方式），实测 47 字节正常响应。
2. **宿主是 while(true) 循环**：处理完一条消息继续等下一条 → close 事件永不触发。必须**流式解析**：读到完整一帧（4 字节前缀 + 消息体）立即 resolve，不等进程退出。
3. **PS1 宿主不访问 Clash REST API**（实测 CLASH_API / Invoke-RestMethod / fetch 命中全为 0，只读 CLASH_CONFIG_PATH 等本地环境变量）→ Clash API 契约归属扩展侧 clash-api.js，在 L3（Playwright）测，不挂在宿主侧 L2。

### 4.5 隔离配方表

| 资源 | 隔离手段 | 备注 |
|---|---|---|
| chrome.storage.local/session | 每个 worker 用独立 launchPersistentContext(临时 userDataDir) | 天然隔离 |
| 目标 YAML | CLASH_CONFIG_PATH=<tmp>/config.yaml | 已有注入点 |
| Script.js / snapshot | 需新增 CLASH_SCRIPT_PATH / CLASH_SNAPSHOT_PATH 环境变量（PS1 侧各加 1 行） | 不改造则 L3-b1 只能串行 |
| 宿主注册表 | L2 协议级实测不写注册表（管道方式模拟 stdio）| GitHub runner 临时 VM，HKCU 随销毁 |
| Clash 内核规则 | 一个 runner 只跑一个 mihomo；@clash 串行 | 物理隔离不可行 |
| native-bridge 冷却 | 每条用例前 chrome.storage.session.clear()；建议暴露 __resetCooldown() 测试钩子 | 冷却跨 SW 重启存活 |
| popup 5s 轮询 | 读流量无害，但会拖慢 CI | 可接受 |
| 用户真实配置 | **绝不使用** 01_PROJECTS 下真实 YAML；一律 tests/tmp/<uuid>/ | 测试结束删除 |

### 4.6 失败诊断与产物留存（强制）

Playwright 配置：`use: { trace: "retain-on-failure", screenshot: "only-on-failure", video: "retain-on-failure" }`

CI 必须上传（仅失败时）：
- playwright-report/ + test-results/（retention-days: 30）
- native-host-logs/（宿主 stdout / stderr / exit code / 存活时长 / 注册表快照 / 扩展侧 console + lastError）

判读规则：宿主秒退 + stderr 有编码乱码 → BOM/编码事故；秒退 + 无输出 → 路径/注册表/可执行性；存活但无响应帧 → 协议/超时。

### 4.7 工程基线（业界标配，须补齐）

| 项 | 现状 | 补法 |
|---|---|---|
| package.json + package-lock.json | 仓库没有 | 新建并提交，CI 用 npm ci |
| actions/cache（Playwright 浏览器 ~450MB） | 无 | actions/cache + hashFiles(package-lock.json) |
| .gitattributes 补全 | 只有 *.bat 一条 | 加 *.ps1 text eol=crlf、*.js/*.json/*.md text eol=lf、*.png binary、*.7z binary |
| git add --renormalize . | 未执行 | 使 checkout 结果确定化 |
| actions 锁 SHA | 已锁 | checkout@fbc6f399 / setup-node@a0853c24 / upload-artifact@ea165f8d / download-artifact@d3f86a10 / cache@0057852b |
| permissions 分级 | 已实现（ci.yml: read / release.yml: publish=write） | 保持 |
| Dependabot | 无 | .github/dependabot.yml（npm, weekly） |
| dependency-review-action | 无 | PR 阶段启用 |
| 分支保护 + 必需状态检查 | 无 | job name 必须全局唯一，否则状态检查歧义阻止合并 |
| SBOM | 无 | cyclonedx-npm 或 npm sbom，release 资产 |
| 代码签名 | Windows 侧不可签（.bat+.ps1 无法 Authenticode） | 写清理由，不要写待办 |
| 自动更新通道 | 无（manifest 无 update_url，未上架 CWS） | 可选 P2：manifest 增 update_url + GitHub Pages update.xml |

---

## 五、Clash API 契约（以代码为准，2026-11 核对）

| 方法 | 端点 | 用途 |
|---|---|---|
| GET | /rules | 读规则 |
| GET | /connections | 读连接 |
| DELETE | /connections | 断连 |
| GET | /configs | 读配置（仅 general 段） |
| PUT | /configs?force=true | 重载配置（热重载路径） |
| PATCH | /configs | 局部改配置（模式切换用，与 PUT 语义不同） |
| POST | /restart | 重启内核（失败兜底） |
| GET | /proxies | 读代理组 |
| PUT | /proxies/{name} | 切换代理 |

**产品不使用的端点**：/version、/providers/rules（不进契约断言，mock 里保留亦可）。

**契约漂移门禁**：`node ci/gate-clash-api.mjs` 静态扫描 clash-api.js 的 fetch 路径，断言 ⊆ 契约清单。在 clash-api.js 加一个 fetch("/version") → 门禁必须红。

---

## 六、三层 action 契约门禁

v1.4.9 的「background 调 getSnapshotPath 而宿主未实现」正是这一类事故。实测三层 action 集合：

- background.js：24 个 case
- PS1 宿主：13 个 action
- native-bridge.js：12 个 action

**门禁**：`node ci/gate-actions.mjs`
1. 断言 JS 侧调用的 action ⊆ PS1 实现集合（超出 = 阻断）；
2. 断言 PS1 实现集合 ⊆ JS 侧调用集合（多余 = 死代码告警，不阻断）。

---

## 七、E2E 正式测试代码

### 7.1 目录约定

```
ci/e2e/
  playwright.config.ts   # trace/screenshot/video retain-on-failure；workers: 1
  fixtures.ts            # launchPersistentContext + channel:"chromium" + 独立 userDataDir
  helpers.ts             # storageValue / expectStorageMatch / clashGet / toastAssert
  controls.spec.ts       # 58 控件效果断言（按 e2e-control-map.json 生成）
tests/unit/
  loader.mjs             # node:vm 沙箱加载经典脚本（popup.js/lib/*.js 无 ESM 导出）
  clash-api.test.mjs     # parseApiBase 等纯函数
  popup-core.test.mjs    # isValidRuleDomain / compareSemver 等
  rules.test.mjs         # PS1 Add-Rule / Remove-Rule（需先加入口守卫）
```

### 7.2 可测性改造前置（必须先落地再写用例）

1. **PS1 入口守卫**：clash_rules_manager.ps1:1630 顶层无条件调用 `Main`（while(true) 读 stdin）→ dot-source 会阻塞。改为 `if ($MyInvocation.InvocationName -ne ".") { Main }` 或拆出 .psm1 模块。
2. **JS 模块导出**：lib/*.js 是经典脚本/IIFE，node --test 无法 import。三选一：node:vm 沙箱加载（零侵入）/ 加 CommonJS 导出尾 / 抽 popup-core.js（大改，不采用）。
3. **提取 popup.js 中的 isValidRuleDomain 到 lib/**（40 行独立小重构，同时是覆盖率起步的前提）。

---

## 八、与 AGENTS.md / AOS 的关系

- **打包清单单一事实源**：AGENTS.md 打包排除清单与 ci/package.ps1 硬编码**两份定义会漂移** → 改为 AGENTS.md 指向 ci/release-manifest.json（尚未创建，待实施）
- **AOS 体系关系（已决）**：aos_check.py 检查对象是 AOS 根目录结构，不检查 01_PROJECTS 内部 → ClashOmega 的 CI 门禁**不接入** aos_check.py。新增 .github/、ci/、e2e/ 属 AOS 结构变更，须按 aos-consistency.md §2→§3→§4 执行。
- **本规范不定义 AOS 派单与评审流程**；AOS 流程以 AOS 根 AGENTS.md 为准。

---

## 九、修订记录

| 版本 | 日期 | 变更 |
|---|---|---|
| 草案 v0.1 | 2026-11-30 | 初始草案（41 控件 / 三档断言 / tools/ 目录） |
| 定稿 v1.0 | 2026-11-30 | 合并 76 条审查意见：控件 41→58→64、三档→四档（L3-d 外部事实最高 / L3-a 自证降辅助）、tools/→ci/、git status→git diff、PS5.1 门禁降诊断升 BOM 为硬、补 §2.5 失败诊断与 §2.6 降级矩阵、§1.4 拆 L2a/L2b、Clash API 契约以代码为准、toast 只断言 class 不断言文本、二段式断言 + 5 类交互断言 + 事实源仲裁表 |

---

## 十、待实施清单（按优先级）

| # | 事项 | 状态 |
|---|---|---|
| 1 | tools/gate-controls.mjs + docs/e2e-control-map.json | ✅ 已落地 |
| 2 | tools/gate-extension-id.mjs | ✅ 已落地 |
| 3 | tools/gate-static.mjs + gate-native.mjs + gate-package.mjs + check-tag-version.mjs + package.ps1 | ✅ 已落地 |
| 4 | .github/workflows/ci.yml + release.yml | ✅ 已落地并推送 |
| 5 | PS1 入口守卫（dot-source 阻塞） | ⏳ 待实施 |
 | 6 | lib/*.js 加 CommonJS 导出尾 | ⏳ 待实施 |
| 7 | isValidRuleDomain 从 popup.js 抽到 lib/ | ⏳ 待实施 |
| 8 | tests/unit/ 纯函数单测 | ⏳ 待实施 |
| 9 | ci/e2e/ Playwright 用例 | ⏳ 待实施 |
| 10 | ci/gate-actions.mjs + ci/gate-clash-api.mjs | ⏳ 待实施 |
| 11 | ci/release-manifest.json（打包单一事实源） | ⏳ 待实施 |
| 12 | .gitattributes 补全 + git add --renormalize | ⏳ 待实施 |
| 13 | AGENTS.md 发布流程章节同步 environment: release 模型 | ⏳ 待实施 |
| 14 | package.json + package-lock.json + Dependabot + dependency-review | ⏳ 待实施 |

---

## 十一、配套文件

同名文件夹 ClashOmega-E2E测试与CICD规范-定稿/ 内：

| 文件 | 内容 |
|---|---|
| 审查分册1-断言方法论.md | 维度 A：16 条（C4/M8/m4）|
| 审查分册2-CI门禁可实现性.md | 维度 B：22 条（C4/M10/m8）|
| 审查分册3-分层与覆盖度.md | 维度 C：18 条（C5/M8/m5）|
| 审查分册4-遗漏与冲突.md | 维度 D：30 条（C8/M14/m8）|
| 草案原件（已定稿替换）.md | 被审查的原稿（追溯用）|
| gate-*.mjs / package.ps1 / check-tag-version.mjs | 门禁脚本副本（可复跑）|
