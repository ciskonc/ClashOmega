# 更新日志

本文件记录 ClashOmega 各版本变更，遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范。

---

## v1.4.12 — 2026-12-02

**质量修复**：E2E 全量测试（58 控件、四档断言、二段式验证）发现的三处缺陷修复；本版本起 CI 门禁与 E2E 基础设施随仓库分发。

### Critical

- **修复语言切换完全失效**：popup 中切换语言必抛 `ReferenceError: updateSettings is not defined`——`updateSettings` 只存在于后台 Service Worker 上下文（proxy-manager.js 仅被 background.js 加载），v1.4.9 的原子写入修复在 popup 路径是断线的，语言选择永不保存。现 popup 改走后台消息原子写入（与保存设置同一条写入链，只覆盖 language 字段，不覆盖其他设置）
- **修复 Clash API 地址校验未接线**：v1.4.9 为防凭据外泄引入的 `validateApiUrl` 定义后全项目零调用——填入非法/外部 URL 时仍会连同 Secret 一并入库。现在保存设置前强制校验：仅允许 http/https、合法主机名与端口、不含内嵌凭据（user:pass@），非法输入拒绝保存并提示（新增三语文案）

### Major

- **修复「关闭端口错误自动探测」开关不生效**：`disableFallback` 此前只在设置界面保存，数据类请求（规则/连接列表等）在用户配置的地址不可达时仍会向 9090/9097/9098/9091/8080 逐个探测。现 clashGet / clashPost 均尊重该开关，关闭后不再发起任何探测请求

### Added

- **E2E 测试与 CI/CD 门禁基础设施**：ci/ 七个门禁脚本（L0 静态检查 / L2 Native Host 协议实测 / L4 打包校验）+ GitHub Actions 双工作流（ci.yml：push 与 PR；release.yml：tag 触发 + 人工批准发布）+ 58 控件机读映射表（docs/e2e-control-map.json）+ 冒烟与全量 UI e2e 脚本，本版本 58 控件全量通过

### 注意事项

- 无 Native Host 协议与安装行为变更，升级无需重新运行 install.ps1

---

## v1.4.11 — 2026-11-21

**紧急修复**：v1.4.9 起的 Native Host 安装流程存在回归，导致部分电脑安装后扩展仍显示「Native Host 未安装」。

### Critical

- **修复 `clash_rules_manager.ps1` 丢失 UTF-8 BOM**：Windows PowerShell 5.1 会按系统 ANSI（中文系统为 GBK）读取无 BOM 的 UTF-8 文件，中文注释被读成乱码，其中的字节被解析成语法符号，脚本直接报 24 处语法错误并立即退出 → Chrome 无法启动宿主 → 扩展永远显示「Native Host 未安装」。v1.4.8 及之前该文件带 BOM，本次发布的所有 PS1 均已确认带 BOM
- **修复安装器重复执行整段安装逻辑**：install.ps1 中「生成清单 + 注册注册表 + 输出成功提示」整块代码重复了一份，交互模式下会中途多停一次回车、重复写注册表
- **修复扩展 ID 硬校验导致安装中断**：v1.4.9 新增的 32 位 a-p 正则校验在 ID 带空格/大写/换行时直接 `exit 1` 且不注册（旧版本能注册）。现改为清理空白并转小写，格式非标准只告警不终止；清单的 `allowed_origins` 同时写入「默认固定 ID」与「用户输入 ID」，避免扩展 ID 不一致时 Chrome 报 forbidden

### Added

- **新增 `native-host/diagnose.ps1` 端到端诊断脚本**：安装后仍显示「未安装」时运行一次，即可定位卡在注册表 / 清单 / 宿主启动 / 握手 / BOM / 行尾中的哪一环
- **扩展区分 Native Host 失败原因**：popup 不再把所有失败一律显示为「未安装」，而是分别提示「已注册但扩展 ID 不匹配」「已注册但宿主启动失败」「启动后异常退出」「通信超时」，并给出对应处置建议

### Changed

- Native Host 通信失败时输出分类后的原因到 Service Worker Console，便于远程排障

### 注意事项

- **本版本必须重新下载 zip 并重装 Native Host**：v1.4.9 / v1.4.10 的 zip 内 `clash_rules_manager.ps1` 缺少 BOM，在 Windows PowerShell 5.1 下无法运行。覆盖安装后请重新运行 `native-host\install.ps1`，并在浏览器中重载扩展
- 升级后如仍显示「未安装」，运行 `native-host\diagnose.ps1` 并把输出发回，可对号入座定位


---

## v1.4.10 — 2026-11-20

界面修复：popup 内容超高出现滚动条时，滚动条遮挡右侧「重启 Clash」等按钮。

### Fixed

- **滚动条遮挡右侧按钮**：body 固定 470px 宽，内容超高时根滚动条占据视口右侧，把「重启 Clash」等右缘按钮盖住。现预留 10px 常驻滚动条宽度（可视内容 460px + 滚动条 10px = 总宽不变），按钮永不进入滚动条区域；根滚动条改为常驻 10px 细样式（跟随主题配色），布局不再随内容高度跳动

### 变更文件

extension/popup/popup.css


---

## v1.4.9 — 2026-11-20

安全加固与稳定性修复。本版本修复了凭据外泄、规则注入、配置文件损坏三类安全问题，以及多处影响可靠性的缺陷；Native Host 与安装器有行为变更，建议所有用户升级。

### Security

- **Clash API 地址输入校验**：此前 API 地址零校验，填错主机名会把存储的 API 密钥作为 Bearer token 发往该主机。现仅允许 http/https 协议、合法主机名与端口，拒绝含凭据的 URL；端口回退探测改为继承用户配置的协议，https 场景不再降级为 http 明文发送密钥
- **规则添加双重防护**：扩展侧新增域名白名单校验（拒绝引号/逗号/反斜杠/换行/控制字符等）；Native Host 侧写 YAML 前转义单引号、写 Script.js 前转义反斜杠/双引号/换行。此前含特殊字符的输入可损坏订阅脚本文件
- **控制台面板不再外泄密钥**：打开网页控制台时 API 密钥不再拼入第三方域名 URL（原实现会随 URL 进入浏览器历史与第三方日志）

### Fixed

**配置文件安全**

- 修复 `rules: []` 行内格式下添加规则产出非法 YAML 并写坏配置文件的问题（同根因覆盖 `append: []`、`- []` 空 profile 形态与快照同步路径；无法安全改写时如实报错，不再假成功）
- 配置写盘改为原子替换（临时文件 + File.Replace），异常中断不再产生半截文件
- MATCH 兜底定位正则兼容小写 `match` 配置，新规则不再插入兜底之后成为死规则

**Native Host 通信**

- 修复两处调用绕过安全封装（无超时/无队列）的问题：PowerShell 卡死时状态轮询整链永久挂起
- 修复 `getSnapshotPath` action 未注册导致热重载路径从未生效的问题（每次「重启 Clash」都会中断代理数秒，现已走 PUT /configs 无中断热重载）
- 修复冷却期状态存于内存、SW 重启后 30 秒保护窗失效的问题（现持久化到 storage.session）
- 修复消息长度前缀 4 字节不循环读取、超过 1MB 静默退出的缺陷（现循环读满；超限回复明确错误并继续服务）

**MV3 生命周期**

- 页面域名采集结果持久化到 storage.session：Service Worker 空闲终止后不再丢失（此前页面停留超 30 秒后打开扩展，域名列表即清空）
- 初始化增加会话哨兵：每次浏览器会话仅执行一次完整探测，不再随 Service Worker 唤醒反复重跑（消除日常探测风暴与设置并发竞态窗口）
- manifest 新增 `minimum_chrome_version: 102`（storage.session 特性线），popup 侧 session 调用全部收敛到安全封装

**扩展界面**

- `sendToBackground` 传输失败不再伪装成空成功响应，错误提示真实生效
- 设置保存增加防抖锁与失败提示；「自动检测」按钮异常时不再永久停在加载态
- 5 秒轮询不再重建状态卡，「更正端口 / 忽略」按钮不再被轮询换掉导致点击落空
- 域名检测重试增加轮次令牌，陈旧结果不再覆盖新渲染
- `refreshAllI18n` 覆盖全部 `data-i18n` 标签（此前 25 处文案不随语言切换翻译）
- `t()` 占位符全局替换且不受特殊字符影响；语言包加载失败保留旧包并告警
- 设置缺失字段时补默认值（老用户升级后状态区不再空白）；设置写入原子化，不再互相覆盖
- 修复 POST 串行探测最坏阻塞 15 秒的问题（改并行探测，降至 3 秒内）；IPv6 字面量主机不再混入域名建议；域名采集达 500 上限时如实提示截断
- `getElementById` 判空补齐（读 21 处/赋值 3 处/绑定 15 处）；9 个表单 label 关联输入框；修复切换语言后标签页布局编辑器重复绑定

**安装器（Native Host）**

- 安装脚本支持多浏览器：`-Browser chrome|edge|brave|chromium|all`（默认自动检测已装浏览器逐个注册）。此前只写 Chrome 注册表键，Edge 用户照指引安装后永远显示「未安装」
- 仓库与发布包中的 `com.clash.omega.json` 改为 `com.clash.omega.template.json` 模板（原文件内嵌开发机绝对路径，直接解压使用必现启动失败；正式清单由 install 脚本生成）
- 扩展 ID 增加 32 位格式校验（输错生成 origin 不匹配的清单，报错与「未安装」难以区分）
- `install.bat` 行尾修正为 CRLF；补齐缺失的 `uninstall.bat`（受限执行策略用户此前无法卸载）

### Changed

- 设置读写统一走 `updateSettings` 原子更新，多入口并发写不再互相覆盖
- 默认设置收敛为单一常量源（`DEFAULT_SETTINGS`）

### 变更文件

extension/（background.js、lib 五模块、popup、locales 三语）、native-host/（主脚本、安装/卸载脚本、模板清单）、CHANGELOG.md、README.md、README_EN.md

### 注意事项

- 本版含 Native Host 行为变更（新增 action、安装器多浏览器注册），升级扩展后请**重新运行 `native-host/install.ps1`**（直接回车使用默认扩展 ID 即可）
- 从 1.4.8 及以下升级：扩展 ID 已固定无需改动；旧版生成的 `com.clash.omega.json` 会在安装时被正确覆盖


---

## v1.4.8 — 2026-07-23

Native Host 错误日志盲区修复。v1.4.7 队列模式修复后，部分用户反馈 popup 仍显示"未安装"，但 Service Worker Console 无任何 Native Host 错误日志，无法定位根因。

### Fixed

- **`sendToNativeSafe` 非超时错误无日志输出**：v1.4.6/v1.4.7 的 catch 块仅在 `native_host_timeout` 分支输出 `console.warn`，其他错误（"Native host has exited" / "Specified native messaging host not found" / "Access to the specified native messaging host is forbidden"）静默返回 `{success:false, error}`，导致：
  - popup 走场景 C/F 显示"未安装"或"重新安装"指引
  - Service Worker Console 无任何 Native Host 错误日志，排查盲区
  - 用户无法区分"Native Host 真未安装" vs "allowed_origins 不匹配" vs "进程立即退出"
  修复：catch 块新增 else 分支，所有非超时错误也输出 `console.warn('ClashOmega: Native Host error:', e.message, '(action:', message.action + ')')`，与超时日志保持同等可见性

### Changed

- **`sendToNativeSafe` catch 块日志增强**：新增 else 分支输出非超时错误日志，包含错误消息 + 触发 action，便于定位是哪个请求失败

### Technical Notes

- **排查方法论**：本次问题排查使用"直接测试 Native Host"方案（绕过 Chrome，通过 PowerShell 直接调用 .bat 并发送 Native Messaging 协议消息），快速区分"Native Host 本身问题" vs "Chrome 扩展端问题"。测试脚本 `test-native-host.ps1` 已保留在 native-host/ 目录，供后续排查复用
- **日志盲区根因**：v1.4.6 引入 C2 冷却期机制时，catch 块只关注超时错误（需要触发冷却期），忽略了其他错误也需要日志输出。这是"修复引入新风险"的典型案例——修复一个问题（进程泄漏）时引入了另一个问题（日志盲区）

---

## v1.4.7 — 2026-07-23

修复 v1.4.6 C2 并发限制引入的回归 bug。v1.4.6 的 `_sendToNativeInFlight` 并发拒绝模式误伤了 popup 打开时的正常并行请求。

### Critical

- **C2 并发限制回归修复**：v1.4.6 的 `_sendToNativeInFlight` 标志同时只允许 1 个 `sendToNativeSafe` 在途，第二个请求立即返回 `{error:'native_host_busy'}`。popup 打开时 `detectClient`（客户端类型检测）和 `getScriptRules`（获取脚本规则）并行发起，必然有一个被拒绝：
  - `getScriptRules` 被拒绝 → 走场景 F 显示"重新安装"指引（用户误判为"Native Host 未安装"）
  - `detectClient` 被拒绝 → `clientType=unknown`，5s 轮询恢复后又变 `clash-verge-rev`，Console 反复输出 `client type changed`，UI 反复切换
  - 如果第一个请求超时（PowerShell 启动慢），进入 30s 冷却期，所有后续请求返回 `native_host_cooldown`，加剧问题

  修复：改为**队列模式**（`_nativeHostQueue`），新请求排队等待前一个完成而非立即拒绝。仍只允许 1 个 Native Host 进程在途，保留进程泄漏防护。冷却期检查保留（入队前快速拒绝 + 出队后再次检查，防止队列等待期间进入冷却期的请求执行）

### Changed

- **`sendToNativeSafe` 队列模式**（C2 回归修复）：移除 `_sendToNativeInFlight` 布尔标志，改用 `_nativeHostQueue = Promise.resolve()` 队列链。每个请求 `await previousQueue` 后再执行 `sendToNative`，完成后 `releaseQueue()` 释放下一个
- **冷却期双重检查**：入队前检查（快速拒绝，不排队）+ 出队后检查（队列等待期间可能进入冷却期）

### Technical Notes

- **回归根因**：v1.4.6 C2 修复关注"Native Host 卡死时进程泄漏"场景，未考虑 popup 打开时的正常并发请求场景。`detectClient` 和 `getScriptRules` 在 popup 打开时必然并行发起，并发拒绝模式导致其中一个必然失败
- **队列模式 vs 并发拒绝模式**：并发拒绝模式优先保护系统（拒绝新请求防止进程累积），但误伤正常并发；队列模式优先保证功能完整（排队等待不丢失请求），同时仍串行执行只允许 1 个进程在途，兼顾两者

---

## v1.4.6 — 2026-07-20

对抗审查第三轮修复。v1.4.5 修复完成后再次发起 3 subagent 并行对抗审查（按维度切分：C1/C2/C3 逻辑正确性 / M1-M8+Minor / 版本号+i18n+git 完整性），发现 v1.4.5 修复存在的严重残留问题，本次全部修复。

### Critical

- **C1+C3 防抖锁未统一应用**：v1.4.5 的 C1/C3 修复仅在 `setModuleDisabled` 中检查 `dataset.lockedByDebounce`，未在 `loadScriptRules` 成功路径（L1757）和 `renderScriptRuleFailure`（L1916）中检查。5s 轮询触发 `loadScriptRules`（nativeHostInstalled 跳变 / clientType 变化）时，成功路径直接 `addBtn.disabled=false` 绕过防抖锁，导致并发 addRule 可损坏 Script.js。修复：抽取 `setElementDisabled(el, disabled, force=false)` 辅助函数，所有修改 `.disabled` 的入口统一调用，函数内部检查 `lockedByDebounce`（`force=true` 时跳过检查，用于 finally 块强制恢复）
- **C2 冷却期机制**：v1.4.5 的全局并发限制仅减少进程累积速率（从 360 降到 180），未完全消除泄漏。根因：超时后原 `sendToNative` Promise 永久 pending，PowerShell 进程不退出，新请求仍会启动新进程。修复：新增 `_nativeHostCooldownUntil` 时间戳 + `NATIVE_HOST_COOLDOWN_MS=30000`，超时后进入 30s 冷却期，期间所有新请求返回 `{error:'native_host_cooldown'}`，30 分钟最多累积 6 个新进程（v1.4.5 是 180 个），用户看到连续失败会主动重启 Chrome

### Major

- **M2 渲染时序绕过**：v1.4.5 的 M2 修复在 `renderScriptRuleFailure` 中 `document.querySelectorAll('.rule-delete-btn').forEach(btn => btn.disabled = isBlocking)`，但禁用的是即将被 `renderScriptRules` 重建的旧按钮。`renderScriptRules`（L1781 调用）内部 L1468 `listEl.innerHTML = ''` 清空列表 + L1507 `getRuleDisplaySettings().then(...)` 异步重建，新按钮通过 `createScriptRuleItem` 创建时 `disabled` 默认为 false，M2 禁用被绕过。修复：新增全局 `_scriptRuleBlocking` flag，`renderScriptRuleFailure` 设置 `isBlocking`，`loadScriptRules` 成功路径清除为 false，`createScriptRuleItem` 创建按钮时读取此 flag 设置初始 `disabled`
- **M5 finally 兜底**：v1.4.5 的 M5 修复在 finally 中根据 `btn.disabled` 当前状态决定是否恢复，但 `loadScriptRules` 返回 null（序号过期）或抛错时 `renderScriptRuleFailure` 不会被调用，`btn.disabled` 保持 try 开头设置的 true，finally 中 `!btn.disabled` 为 false 不恢复，按钮永久禁用。修复：finally 失败路径改用 `setElementDisabled(btn, _scriptRuleBlocking, true)` force 设置，根据全局 blocking flag 决定（场景 B/C/D/F 保持禁用，场景 A/E 或异常恢复允许重试）
- **M8 撤销**：v1.4.5 的 M8 修复移除 `bindDomainCheckDeleteEvents` 的 `item.remove()`，基于"loadScriptRules 会重建整个列表"的假设。但实际 `bindDomainCheckDeleteEvents` 处理 `#domain-check-matched` 列表（域名检测匹配结果），`loadScriptRules` 只刷新 `#script-rule-list`，不刷新 `#domain-check-matched`。移除 `item.remove()` 后 domain-check-matched 列表中的删除项不被移除，UI 不一致。修复：恢复 `item.remove()`，保留 `loadScriptRules()` 用于刷新 script-rule-list

### Minor

- **loadScriptRules return null 调用方未检查**：`loadScriptRules` 序号过期返回 null，调用方 `scriptRulesPromise.then(({ clashRules, proxies }) => {...})` 解构 null 抛 `TypeError: Cannot destructure property 'clashRules' of 'null'`，成为未处理 Promise rejection。修复：改为 `.then(result => { if (!result) return; const { clashRules, proxies } = result; ... })`

### Changed

- **`setElementDisabled` 辅助函数**（C1+C3 修复）：新增统一防抖锁检查函数，所有修改 `.disabled` 的入口（`loadScriptRules` 成功路径 / `renderScriptRuleFailure` / `setModuleDisabled` / `bindQuickAddRuleEvents` finally）都调用此函数
- **`_scriptRuleBlocking` 全局 flag**（M2 修复）：新增全局变量，`renderScriptRuleFailure` 设置 + `loadScriptRules` 成功路径清除 + `createScriptRuleItem` 读取
- **`sendToNativeSafe` 冷却期**（C2 修复）：新增 `_nativeHostCooldownUntil` + `NATIVE_HOST_COOLDOWN_MS=30000`，超时后 30s 冷却期
- **`renderScriptRuleFailure` 场景 F 扩展**（C2 配套）：场景 F 匹配条件增加 `native_host_cooldown` 和 `native_host_busy`

### Technical Notes

- **对抗审查方法论**：本次审查使用 3 个 subagent 按维度切分（C1/C2/C3 逻辑正确性 / M1-M8+Minor / 版本号+i18n+git 完整性），每个 subagent 独立输出报告，最后由主 Agent 汇总。相比 v1.4.5 的 4 subagent 对抗审查，本次更聚焦于"修复是否真正消除原风险且不引入新风险"
- **交互循环规则遵守**：本次会话开头用户指出 v1.4.5 修复时未用 `AskUserQuestion` 弹窗确认对抗审查参数，违反交互循环规则。本次已记录到 user_profile.md 纠正记录表，后续所有对抗审查/复杂操作前必须先用弹窗确认参数

---

## v1.4.5 — 2026-07-20

对抗审查第二轮修复（3 Critical + 8 Major + ~15 Minor）。v1.4.4 发布后再次发起 3 subagent 并行对抗审查，发现 v1.4.4 修复引入的新风险（C1/C2/C3）+ 遗留问题（M1-M8）+ 代码质量问题（Minor 批量），本次全部修复。

### Critical

- **C1 addRule finally 覆盖场景禁用状态**：`bindQuickAddRule` finally 无条件恢复 `disabled=false`，覆盖场景 B/C/D/F 的 `disabled=true`。场景 F（Native Host 崩溃超时）下用户可连续点击触发多个 10s 超时累积。修复：finally 中根据 `addResult.success` 决定是否恢复，失败路径由 `loadScriptRules → renderScriptRuleFailure` 重新判定场景
- **C2 Native Host 进程泄漏**（全局并发限制方案）：`sendToNativeSafe` 10s 超时后原 Promise 永久 pending，卡死的 PowerShell/Python 进程不退出，30 分钟可累积 360 个进程。修复：`_sendToNativeInFlight` 全局标志，同时只允许 1 个 sendToNative 在途，超时期间拒绝新请求返回 `{error:'native_host_busy'}`；`clearTimeout` 清理 + 超时 `console.warn` 日志
- **C3 setModuleDisabled 覆盖防抖锁**：5s 轮询 `clientType` 变化时 `setModuleDisabled` 强制设置 `addBtn.disabled=false`，覆盖防抖锁，导致并发 addRule 可损坏 Script.js。修复：`setModuleDisabled` 检查 `dataset.lockedByDebounce === '1'`，跳过防抖锁元素；`bindQuickAddRuleEvents` 进入时设置标志，finally 清除

### Major

- **M1 jumpToSettings 硬编码 tab-3**：用户自定义布局改了 tab 顺序后跳转失效。修复：动态查找 `_currentTabLayout` 中包含 `settings` 模块的 tab，找不到才回退 `tab-3`
- **M2 rule-delete-btn 未禁用**：`renderScriptRuleFailure` 仅禁用 addRule 控件，用户仍可点击删除按钮触发 removeRule（场景 B/C/D/F 下必然失败）。修复：`isBlocking=true` 时禁用所有 `.rule-delete-btn`；`loadScriptRules` 成功路径恢复
- **M3 addRule 成功不刷新**：原实现手动 append div，可能与并发操作冲突导致列表状态不一致。修复：成功路径调用 `loadScriptRules()` 全量刷新
- **M4 bindQuickAddRule 重复绑定**：每次 `initPopup` 都 `addEventListener`，导致重复绑定（用户每切换 tab 回规则页一次，点击 addBtn 会触发 N 次重复 addRule 请求）。修复：拆分为 `bindQuickAddRule(domain)` 仅更新 input.value + `bindQuickAddRuleEvents()` 事件绑定由 DOMContentLoaded 调用一次，防御性检查 `dataset.bound`
- **M5 addRule 失败不刷新 UI**：原实现失败仅 showToast，不刷新 UI，场景判定状态可能过期。修复：失败路径调用 `loadScriptRules()` 让 `renderScriptRuleFailure` 处理场景判定
- **M6 5s 轮询无法检测 Native Host 升级**：原实现仅 `clientType` 变化时刷新，无法检测 Native Host 升级（clientType 不变）。修复：5s 轮询增加 `nativeHostInstalled` 跳变检测，从 false→true 时触发 `loadScriptRules`
- **M7 场景 D 文案错误**：场景 D（非 CVR 兼容性兜底）复用 `#script-rule-not-found`，文案"未找到扩展脚本文件"误导用户。修复：popup.html 新增 `#script-rule-unsupported-action` 专用元素，文案"当前客户端不支持文件操作（非 Clash Verge Rev 兼容性兜底）"，i18n 三语言同步
- **M8 removeRule 双重刷新**：`bindDomainCheckDeleteEvents` 同时执行 `item.remove()` + `loadScriptRules()`，双重刷新可能导致列表闪烁。修复：移除局部 DOM 删除，统一由 `loadScriptRules` 刷新；增加防抖锁

### Minor

- **switchTab loadScriptRules 缺少 .catch**：`_pendingScriptRulesRefresh` 触发的 `loadScriptRules()` 未捕获异常，可能阻塞 tab 切换。修复：添加 `.catch(e => console.warn(...))`
- **loadScriptRules 序号过期返回值**：原返回 `{clashRules, proxies}` 对象可能让调用方误以为刷新成功。修复：改为 `return null` 明确表示"已丢弃"
- **loadScriptRules 变量遮蔽**：`needInitEl` / `notFoundEl` 在外层和 else 分支重复声明（var 提升）。修复：外层声明一次，else 分支直接复用
- **loadScriptRules 重复调用 renderScriptRuleFailure**：失败分支 L1730 已调用，L1767 再次调用，重复执行。修复：移除第二次调用
- **showNativeError toLowerCase 不一致**：`err.includes('native messaging host')` 大小写敏感，Chromium 不同版本可能抛出大小写变体。修复：统一 `String(result.error).toLowerCase()`，与 `renderScriptRuleFailure` 保持一致
- **bindScriptInitButton 缺少 try/finally**：`btn.disabled=true` 后 await，若 `sendToBackground` 抛错则 disabled 永不恢复。修复：try/finally + 防抖锁
- **bindDomainDetection detectBtn 缺少 try/finally**：同上问题。修复：try/finally + 防抖锁 + result null 检查
- **batchAddRules batchBtn 缺少 try/finally**：同上问题。修复：try/finally + 防抖锁
- **bindRuleListDeleteEvents 缺少 try/finally**：同上问题。修复：try/finally + 防抖锁
- **sendToNativeSafe clearTimeout 清理**：`setTimeout` 在 sendToNative 先完成时不清理，短期资源泄漏。修复：finally 中 `clearTimeout(timeoutId)`
- **sendToNativeSafe 超时日志**：超时时无日志，难以排查 Native Host 卡死问题。修复：`console.warn('ClashOmega: Native Host timeout (process may be stuck):', message.action)`

### Added

- **popup.html 新增 `#script-rule-unsupported-action`**（M7 修复）：场景 D 专用 UI 元素，原复用 `#script-rule-not-found` 文案误导用户
- **i18n 新增 1 个键**：`script_rules_unsupported_action`（zh_CN / en / ja 三语言）
- **`bindQuickAddRuleEvents` 函数**（M4 修复）：事件绑定独立函数，由 DOMContentLoaded 调用一次，替代原 `bindQuickAddRule` 内的 `addEventListener`

### Changed

- **`bindQuickAddRule` 拆分**（M4 修复）：原函数拆分为 `bindQuickAddRule(domain)` 仅更新 input.value + `bindQuickAddRuleEvents()` 事件绑定
- **`sendToNativeSafe` 重写**（C2 修复）：增加 `_sendToNativeInFlight` 全局并发限制 + `clearTimeout` 清理 + 超时 `console.warn` 日志
- **`setModuleDisabled` 增加 `lockedByDebounce` 检查**（C3 修复）：跳过防抖锁元素，避免 5s 轮询覆盖防抖锁状态
- **`renderScriptRuleFailure` 禁用 `.rule-delete-btn`**（M2 修复）：`isBlocking=true` 时禁用所有删除按钮，`loadScriptRules` 成功路径恢复
- **`loadScriptRules` 成功路径恢复 `.rule-delete-btn`**（M2 配套）：原失败场景禁用的删除按钮在成功时恢复
- **`jumpToSettings` 动态查找 settings tab**（M1 修复）：从 `_currentTabLayout` 查找包含 `settings` 模块的 tab
- **`bindDomainCheckDeleteEvents` 移除 `item.remove()`**（M8 修复）：统一由 `loadScriptRules` 刷新
- **5s 轮询增加 Native Host 可用性检测**（M6 修复）：维护 `_lastNativeHostInstalled`，从 false→true 跳变时触发 `loadScriptRules`
- **多处 btn.disabled 恢复移到 finally**（Minor 修复）：`bindScriptInitButton` / `bindDomainDetection` / `batchAddRules` / `bindRuleListDeleteEvents` / `bindDomainCheckDeleteEvents` 统一 try/finally 模式
- **spec.md 升级为 v4**：同步对抗审查第二轮修复（C1/C2/C3 + M1-M8 + Minor 批量）

### Technical Notes

- **对抗审查流程**：v1.4.4 发布后再次发起 3 subagent 并行对抗审查（技术正确性 / 用户真实场景 / 对抗性设计），发现 3 Critical + 8 Major + ~15 Minor 问题。本次修复全部 Critical + Major + Minor
- **关键审查发现**：v1.4.4 引入的"addRule 防抖锁 + 10s 超时"机制本身存在缺陷——finally 无条件恢复 disabled 覆盖场景禁用状态（C1），超时机制引入进程泄漏（C2），5s 轮询覆盖防抖锁（C3）。这是"修复引入新风险"的典型案例
- **交互循环规则纠正**：本次对抗审查发起前先用 AskUserQuestion 弹窗确认审查范围/维度/执行顺序，修正了上次会话中"已有计划即跳过弹窗"的违规行为。教训已记录到 `user_profile.md` 纠正记录表
- **C2 缓解方案选择**：用户在"超时后强制 kill Native Host 进程" vs "全局并发限制"之间选择后者。全局并发限制更简单且不依赖进程管理 API，代价是超时期间所有 Native Host 请求被拒绝（返回 `native_host_busy`），由 `renderScriptRuleFailure` 场景 F 处理

---

## v1.4.4 — 2026-07-20

Native Host 版本不匹配前置门控 + 对抗审查修复（3 Critical + 6 Major）。

### Added

- **前置版本门控**：`loadScriptRules` 失败分支细分 6 种场景，分别显示不同 UI（场景 A needInit / B 版本过旧 / C 未安装 / D 非 CVR 兼容性兜底 / E 未知 / F 进程崩溃超时）。场景 B/C/D/F 禁用 addRule 控件（`#quick-add-btn` + `#quick-add-domain` + `#quick-add-rule-type` + `#quick-add-policy`），从源头阻止用户在版本不匹配场景下操作
- **popup.html 新增失败场景 UI 元素**：`#script-rule-need-reinstall`（Native Host 版本过旧提示 + 查看安装指引按钮）+ `#script-rule-native-host-missing`（Native Host 未安装提示 + 查看安装指引按钮）
- **addRule 防抖锁机制**（C1 修复）：`bindQuickAddRule` 事件处理器开头检查 `btn.disabled`，设置 `disabled=true` + 文本变 `...`，finally 恢复。防止用户快速点击触发多个 PowerShell 进程并发读写 .js 文件导致损坏
- **loadScriptRules 竞态保护**（M4 修复）：引入序号机制 `_loadScriptRulesSeq`，await 后检查序号是否过期，过期则丢弃响应。防止 6 处调用点（initPopup / 5s 轮询 / addRule / removeRule / batchAdd / initScriptFile）的响应交错覆盖新数据
- **sendToNativeSafe 10s 超时**（M3 修复）：`native-bridge.js` `sendToNativeSafe` 增加 `Promise.race` + 10s 超时，超时返回 `{success:false, error:'native_host_timeout'}`。防止 Native Host 卡死导致 popup 永久阻塞
- **UI 自动刷新**（M5 修复）：`jumpToSettings` 设置 `_pendingScriptRulesRefresh = true`；`switchTab` 切换到包含 `#module-script-rules` 的 tab 时触发 `loadScriptRules()`。用户重新安装 Native Host 后切回规则页无需手动关闭 popup
- **i18n 新增 4 个键**：`script_rules_need_reinstall` / `script_rules_native_host_missing` / `script_rules_view_install_guide` / `error_rule_add_failed`（zh_CN / en / ja 三语言）

### Fixed

- **addRule 按钮未在版本不匹配场景下禁用**（M1 修复）：v2 spec 声明"版本过旧则禁用 addRule 按钮"，但 v2 实施时遗漏。本次在 `renderScriptRuleFailure` 中场景 B/C/D/F 设置 `isBlocking=true`，禁用 addRule 控件；`loadScriptRules` 成功路径恢复
- **场景 C 错误字符串匹配过严**（M2 修复）：v2 spec 写 `err.includes('native messaging host not installed')`，但 Chromium 实际抛出 `"Specified native messaging host not found."`，第一个 includes 永不匹配。改为 `err.includes('native messaging host') || err.includes('native host not installed')`，与 `showNativeError` L122 保持一致
- **Task 6 遗漏 AGENTS.md 版本号同步**（C2 修复）：v1.4.3 发布时漏更新 `AGENTS.md` L15 当前版本字段，本次一并补齐
- **Task 6 遗漏 04_MEMORY/INDEX.md 版本号同步**（C3 修复）：自 v1.4.1 起漏更新 `04_MEMORY/INDEX.md` L32 的项目描述版本号，本次一并补齐
- **proj_clash_omega.md 版本号同步遗漏**（M6 修复）：v1.4.3 发布时漏更新 `proj_clash_omega.md` L16 当前版本字段（停留在 v1.4.2），本次更新为 v1.4.4 并在变更注释中说明"v1.4.3 状态同步遗漏，本次一并补齐"

### Changed

- **addRule 失败 toast 增强**：失败时显示 `I18N.t('error_rule_add_failed') + ': ' + (result.hint || result.error)`，不再静默；errorMsg 为空时回退到 `showNativeError`
- **`renderScriptRuleFailure` 提取为公共函数**：`loadScriptRules` 两处失败分支（首次 + 二次渲染）统一调用，消除原 spec 提到的"两处逻辑不一致"问题
- **spec.md 升级为 v3**：同步对抗审查修复（场景 C 描述 + addRule 禁用要求 + 崩溃场景 F + 删除 'action not found' 字符串引用 + 标注场景 D 为兼容性兜底）

### Technical Notes

- **对抗审查流程**：v2 spec 实施完成后再次发起 4 个 subagent 并行对抗审查（技术正确性 / 用户真实场景 / 对抗性设计 / Tasks 任务分解），发现 3 Critical + 6 Major + 11 Minor 问题。本次修复所有 Critical + Major，11 个 Minor 问题记录在 spec.md 末尾待后续迭代
- **关键审查发现**：v2 spec 自身声明"版本过旧则禁用 addRule 按钮"，但代码只显示了升级指引未禁用按钮——这是 spec 设计与实现的脱节，由用户真实场景审查 subagent 发现
- **未修复的 Minor 问题**（11 个）：jumpToSettings 硬编码 tab-3 / 场景 D 是 dead code / addRule 成功路径未调 loadScriptRules 刷新 / 场景 B 计数与列表不一致 / addRule 失败时不刷新规则列表 / needInit 与 error 优先级 / Task 5 自检范围未含 .html 等

---

## v1.4.3 — 2026-07-19

Native Host Script.js 三个 action 缺失修复 + showNativeError 误判修复。

### Fixed

- **showNativeError 误判"Config file not found"为"Native Host 未安装"**（方案 2A）：`popup.js` L118 `showNativeError` 的错误匹配条件过宽（`err.includes('not found')`），把 Native Host 返回的"Config file not found. Please set CLASH_CONFIG_PATH or start Clash first."误判为"Native Host 未安装"，导致设置页显示"已安装"但删除规则提示"未安装"的矛盾。收紧匹配条件为 `err.includes('native messaging host') || err.includes('native host not installed')`，只匹配 Native Messaging 专有错误。通用"not found"错误现在直接显示原始错误文案
- **Native Host Script.js 三个 action 缺失**（方案 1A-1）：Native Host `clash_rules_manager.ps1` 的 switch 分支缺少 `getScriptPath` / `getScriptRules` / `initScriptFile` 三个 action 处理器，全部落到 default 分支返回 `Unknown action`。导致扩展"额外脚本规则"模块永远显示"未找到扩展脚本文件"，初始化按钮永远不显示。新增 6 个函数 + 3 个 switch case：
  - **Get-ScriptPath**：读 profiles.yaml current + option.script 拼路径，返回 `{scriptPath, exists, managed, scriptUid, currentUid}`
  - **Get-ScriptRules**：解析 .js 文件中 customRules 数组（兼容旧 EXT_RULES），返回 `{rules, scriptPath, needInit, arrayFormat, managed}`
  - **Init-ScriptFile**：备份原文件后写入标准 ClashOmega 模板（customRules 空数组 + main 函数）
  - **Add-ScriptRule / Remove-ScriptRule / BatchAdd-ScriptRules**：操作 customRules 数组，支持去重和批量添加
  - `addRule` / `removeRule` / `batchAddRules` switch case：根据 `msg.useScript` 分支，true 走 .js 文件，false/未设置走 YAML（保持原有行为）

### Changed

- **CVR 扩展脚本机制设计修正**：v1.2.x 扩展侧代码写死操作全局 `Script.js` 的设计本身就是错的。CVR 实际机制是"每个订阅有自己的 .js 文件"（通过 profiles.yaml 的 current + option.script 字段绑定）。方案 1A-1 让 Native Host 读 profiles.yaml current + option.script 拼路径，操作当前激活订阅绑定的 .js 文件。用户实际看到的 4 条规则（ip9.com.cn / cangku.moe / ts.tan0.me / sub.tan0.me）在 `s8XWAjDjLilq.js`（当前激活订阅 RHIBxScuGfpf 的扩展脚本），不在 `Script.js`

### Technical Notes

- **关键 bug 修复**：Remove-ScriptRule 原用倒序扫描 + 状态机，倒序时 `]` 行不匹配 array start 正则（`^const\s+customRules\s*=\s*\[`），导致 `$inArray` 永远为 false，规则匹配失败。修复为顺序扫描 + 收集索引 + 倒序删除（与 Add-ScriptRule / Get-ScriptRules 一致）
- **扩展侧契约对齐**：`native-bridge.js` L207-L225 三个函数 + `background.js` L417-L441 三个 case 已存在（v1.2.x 遗留），本次只改 Native Host，扩展侧无需改动
- **兼容性**：旧版 `EXT_RULES = []` 格式可读取，但写入统一用 customRules 格式；非 CVR 客户端已有 `isFileOperationSupported` 检查
- **已知限制**：多订阅切换后扩展内缓存的规则列表不会自动刷新，需用户重新打开 popup

---

## v1.4.2 — 2026-07-16

主页加载性能优化（4-5 秒 → 2-3 秒）。

### Changed

- **getStatus 内部分组并行**（方案 A）：Clash API 探测与 Native Host 串行组（ping + getSystemProxy）并行执行。`detectClashClient` 仍串行（混合 Native Host + Clash API，且需等 Clash API 缓存建立后命中缓存避免重复请求）。Native Host 内部保持串行（PowerShell 单进程不支持并发，避免 native messaging 队列错位）
- **queryConnections 重试策略优化**（方案 B）：重试间隔 1500ms → 800ms，最多重试 2 次（总时长 1.6s）。原 1500ms 单次重试改为 800ms 多次重试，提高 Clash 内核建立连接后的命中率
- **DOMContentLoaded 初始化并行化**（方案 C）：`initTheme` 先执行（避免主题闪烁）→ `I18N.init` + `getZoomScale` + `getTabLayout` 三者并行。原 4 次 await 串行改为 2 次（initTheme + Promise.all）
- **loadSettingsForm 改非阻塞**（方案 D）：`statusPromise.then(loadSettingsForm)` 非阻塞，`initPopup` 不再 `await statusPromise`。主页域名检测提前启动，不再等 getStatus 返回（getStatus 是最慢步骤）
- **系统代理状态异步加载**（方案 I1）：`getSystemProxyStatus` 从 `getStatus` 内同步调用改为独立 action 异步调用。主页加载时立即显示"加载中..."，500-1000ms 后异步更新为真实 Windows 系统代理状态。撤销方案 G（曾尝试改用 `chrome.proxy.settings.get()` 读浏览器代理，但破坏"系统代理"栏显示 Windows 系统状态的 UI 语义）。`background.js` getStatus 串行组仅保留 `checkNativeHost`，新增独立 action `getSystemProxyStatus` 供 popup 异步调用。`popup.js` 新增 `loadSystemProxyStatus()` 函数，DOMContentLoaded 与 5 秒轮询时调用，`renderSystemProxyStatus` 新增 null 分支显示"加载中..."
- **加载状态视觉一致性**（方案 I1 视觉修复）：`renderClashStatus` 新增 null 分支显示橙色"加载中..."，与系统代理加载状态视觉一致；`renderSystemProxyStatus` null 分支颜色从 `status-dot--off`（红色 #F44336）改为 `status-dot--warn`（橙色 #FF9800），加载中属过渡状态而非错误状态；HTML 初始 `clash-status-dot` class 从 `status-dot--off` 改为 `status-dot--warn`，避免 popup 打开瞬间红色闪烁；`loadSystemProxyStatus` 引入 `_lastSysProxy` 全局变量，5 秒轮询时保留上次状态不显示"加载中..."，避免每 5 秒状态点闪烁
- **客户端类型检测异步化**（方案 J1）：`detectClashClient` 从 `getStatus` 内同步调用改为独立 action `detectClient` 异步调用。原实现 getStatus 串行调用 detectClashClient（含 1 次 Native Host + clashGet），导致 Clash 状态点比系统代理栏晚 500-1000ms 出现。优化后 getStatus 立即返回 `clientType=null`（未知），popup 收到 null 时不触发 UI 降级，`loadClientType()` 异步调用独立 action，返回后通过 `updateClientTypeUI` 应用 UI 降级。客户端类型变化的会话级 API URL 缓存清理逻辑保留在 detectClient action 内。`loadClientType` 引入 `_lastClientType` 全局变量，5 秒轮询时客户端类型未变则不重新渲染 UI 降级，避免重复触发规则重载

### Added

- zh_CN / en / ja 三语言新增 `system_proxy_loading` 翻译键（"加载中..." / "Loading..." / "読み込み中..."）
- zh_CN / en / ja 三语言新增 `clash_status_loading` 翻译键（"加载中..." / "Loading..." / "読み込み中..."）

### Performance

- 主页内容可见时间：4-5 秒 → 2-3 秒（预估）
- 系统代理状态渲染：原阻塞主页 500-1000ms → 主页秒开，"系统代理"栏异步加载
- 瓶颈分析：getStatus 串行调用（Clash API + 3 个 Native Host）+ queryConnections 1.5s 硬延迟 + DOMContentLoaded 串行 await + loadSettingsForm 阻塞 initPopup + getSystemProxyStatus 阻塞主页加载

---

## v1.4.1 — 2026-07-04

新增 Clash 远程管理模块 + mihomo 崩溃防护。

### Added

- 主页新增「Clash 远程管理」模块：三按钮切换 Clash 内核 mode（规则/全局/直连），通过 `PATCH /configs` 实时生效
- 默认隐藏，需在「设置 → 连接配置」中启用
- LAYOUT_VERSION 升级至 4，新模块自动加入默认布局
- zh_CN / en / ja 三语言新增 9 个翻译键

### Changed

- 「代理模式切换」改名「浏览器代理模式切换」，与 Clash 内核 mode 切换职责分层
- 切换 mode 后自动关闭所有活跃连接（`DELETE /connections`），避免 keep-alive 复用旧连接导致切换看似无效

### Fixed

- **mihomo fatal 退出**：重启 Clash 时规则引用不存在的代理组导致启动失败。新增 `validateRulesAgainstGroups` 在写入快照前丢弃无效规则
- **mihomo 已死时插件死循环失败**：新增 `isMihomoAlive` 预检，已死时返回明确提示让用户去 Clash Verge Rev GUI 重启
- **「全局」按钮切了不生效**：订阅开头插入「剩余流量：xxx GB」伪节点（server 字段为空），mihomo 隐式 GLOBAL 组选中伪节点导致流量走伪节点。新增伪节点过滤 + 优先指向「节点选择」组
- **保存设置后主页不显示模块**：`buildTabLayout` 重建布局后立即重新应用 visibility
- **重启 Clash 后按钮不跳回「规则」**：`initPopup` 加载 settings 后主动刷新模块显隐 + 按钮选中态

---

## v1.4.0 — 2026-07-04

设置页新增控制台面板选择器。

### Added

- 「高级」子标签页新增 4 选 1 控制台面板：metacubexd（默认）/ Yacd Meta / Zashboard / 自定义
- 统一占位符机制：`%host` / `%port` / `%secret` 在运行时被 Clash API 实际值替换
- 自定义为空时回退到 metacubexd，避免打开空白页
- zh_CN / en / ja 三语言完整翻译

---

## v1.3.9 — 2026-07-04

新增控制台按钮 + 路径污染修复。

### Added

- 顶部操作栏新增「控制台」按钮：仅在 Clash 连接成功时显示，点击在新标签页打开 metacubexd 网页面板，自动填入 host/port/secret
- 新增 `install.bat` 双击安装封装，绕过 PowerShell 执行策略

### Fixed

- `com.clash.omega.json` 路径污染：本机绝对路径被错误写入仓库，恢复为 `REPLACED_BY_INSTALL_PS1` 占位符
- `.status-row` 换行问题：新增 `white-space: nowrap`
- popup 宽度 440px → 470px，容纳新增按钮

---

## v1.3.8 — 2026-06-28

设置页新增版本号显示与 GitHub 更新检测。

### Added

- 设置页「关于 ClashOmega」旁显示当前版本号
- GitHub Releases API 异步检测新版本：有新版时版本号变红 + 提示链接，已是最新时变绿
- 24 小时缓存避免触发 GitHub API 限速（60 次/小时/IP）
- 网络失败时静默降级，不影响 popup 主功能

---

## v1.3.7 — 2026-06-27

修复保存设置后状态不刷新 + 固定扩展 ID。

### Fixed

- 保存设置后 UI 不刷新：新增 `refreshPopupStatus()` 显式刷新所有状态指示器
- `initPopup()` 无参数调用崩溃
- 回退探测被会话缓存污染：探测排除项改用 `settings.clashApiUrl`
- 保存设置后重复调用 `getStatus` 导致状态错乱

### Changed

- 通过 `manifest.json` 的 `key` 字段固定扩展 ID 为 `llfbhodadhnfobbbkipelhknkjdflggm`
- `install.ps1` 默认 ExtId 设为固定 ID，用户直接回车即可安装

---

## v1.3.6 — 2026-06-26

端口不匹配状态指示器优化。

### Changed

- 端口不匹配状态从红色改为橙色，区分「配置有误但 Clash 可用」与「Clash 完全不可达」
- 新增「更正 / 忽略」双按钮：更正将 API 地址更新为探测到的实际端口，忽略本次会话不再提示
- 忽略标志存于 `chrome.storage.session`，浏览器关闭后自动失效

---

## v1.3.5 — 2026-06-26

弹窗加载性能优化 + 关键 bug 修复。

### Fixed

- `ReferenceError: statusPromise is not defined`：跨作用域访问导致弹窗初始化崩溃

### Changed

- 弹窗并行渐进式渲染：`settings` 与 `getStatus` 并行发起，先到先渲染，避免串行等待网络请求
- `initPopup` 参数化，避免内部重复 `getTabLayout()` 和 `storage.get()`

---

## v1.3.4 — 2026-06-26

命名语义重构 + 端口探测优化 + 保存反馈改进。

### Changed

- 14 项命名重构：`clashProxyHost` → `clashApiHost`、`useScriptRule` → `writeToYaml` 等，消除语义混淆
- 端口回退探测改用 `Promise.any` 并行竞速 5 个候选端口，最快响应立即返回
- 单端口探测超时 3s → 1s
- 会话级 URL 缓存避免重复探测
- 新增 `disableFallback` 开关：勾选后仅用配置端口，弹窗加载更快
- 保存配置两阶段反馈：半秒内快速检测 + 回退探测找到可用端口后弹「修正」按钮

### Fixed

- `getStatus` 返回 `clashApiUrl` 字段缺失
- `getSettings` 自动检测旧字段名并迁移
- `tabDomains` 每 tab 上限 500 条，防止内存泄漏

### Removed

- 删除 `hotReloadConfig` / `clashPut` / `reloadClashConfig` / `checkClashStatus` 等死代码

---

## v1.3.3 — 2026-06-24

### Added

- 彩色图标：黑/白/黄/红四色，按代理模式自动切换（黑=默认、白=直连、黄=系统代理、红=Clash代理）
- 扩展页面 Logo：chrome://extensions/ 显示黑色 Logo
- `manifest.icons` 字段独立于 `action.default_icon`

---

## v1.3.0 — 2026-06-22

Fork 后首次重大更新：安全加固、UI 重构、Bug 修复。

### Added

- 四标签页布局系统：代理 / 规则 / 域名 / 设置，支持拖拽排序 + 持久化
- 多主题系统：MD3 亮色 / MD3 暗色 / 自动跟随系统
- 设置页子标签页：连接 / 外观 / 布局 / 高级
- 全局字号缩放（70%-130%）
- 规则分页与显示模式（紧凑/标准/舒展，每页 10/20/50/100 条）
- CSP 内容安全策略
- `chrome.proxy.settings.get()` 系统代理检测兜底

### Changed

- 重构单页弹窗为模块化架构（`#modules-pool` + JS 动态分配）
- 13 项安全漏洞修复（XSS / 路径遍历 / 进程注入 / YAML 注入等）
- `install.ps1` 添加 UTF-8 BOM 修复中文乱码

### Fixed

- 搜索框失效：Native Host 失败分支未设置 `window._scriptRulesWithSource`
- `com.clash.omega.json` Native Host 未找到时报错：新增 `sendToNativeSafe` wrapper
- 额外脚本规则域名被挤压：`flex-wrap` + `word-break`
- `en.json` 尾逗号导致英文语言包无法加载

---

## v1.2.2 及更早版本

略。
