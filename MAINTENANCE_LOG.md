# Maintenance Log - `haoan33.agy-profile-memory`

## [v1.0.8] - 2026-12-14 14:48

### Summary
- 修复因新版 Antigravity 聊天界面地址改为 `http://127.0.0.1:<port>/...` 而非 `https://`，导致插件无法识别当前聊天窗口（`attachedPages: 0`）并报错找不到界面弹不出密码解锁卡片的问题。
- 增强连接自愈能力：当软件刚打开尚未连上、页面仍在加载中，或中间连接断开时，插件会在弹出卡片前自动触发一次窗口探测与连接等待，不再永久忽略仍在加载中的页面。

### Files Changed
- `lib/cdp.js` — 同时兼容 `http://` 与 `https://` 本地回环地址及 `ws://`/`wss://` 调试地址；优化 `ignoredTargets`（仅对明确不支持的同 URL 页面永久跳过，`pending` 页面超时后自动重试）；合并并发 `poll()`、跟踪 `attaching` 任务并在 `pushState()` 发送前自动重连探测与清理失效连接。
- `test/memory-and-mcp.test.js` — 新增 `CdpController` 兼容 `http://127.0.0.1`、`pushState` 自动拉起连接及 `ignoredTargets` 重试逻辑单元测试。
- `package.json`, `agy-plugin.json`, `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.8`。

### Verification
- `node --test test/*.test.js` -> 7/7 tests passed（含 `http/https` 页面识别、`pushState` 自动建连、守护进程生命周期与 MCP 服务测试）。
- `node scripts/package.mjs` -> 成功生成 `dist/haoan33.agy-profile-memory-v1.0.8.zip`。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.8.zip"` -> `[NONE]` 代码安全筛查通过，无风险项。

## [v1.0.7] - 2026-12-05 00:49

### Summary
- 修复多步骤任务自动记忆提醒在回复结束后通过 `Stop` 钩子强行续跑导致产生“小尾巴”并把正文折叠隐藏进「已工作 X 分钟」的问题。
- 改为通过 `PreInvocation` 钩子在 AI 输出正式答复**之前**悄悄注入记忆评估提醒；`Stop` 钩子仅负责清理本轮计数状态并直接放行结束，确保不再截断或遮挡主回复正文，同时跨轮次通过 `lastUserInput` 变化自动隔离计数。

### Files Changed
- `scripts/hook-runner.mjs` — 新增 `handlePreInvocation` 钩子（按步数阈值每轮仅提醒一次、支持新用户消息自动重置计数），移除 `Stop` 续跑阻断逻辑（始终返回 `{}`）。
- `lib/native-sync.js` — 在 `hooks.json` 中注册 `PostToolUse`、`PreInvocation` 与 `Stop` 钩子。
- `settings.html` — 更新对应设置项标题与通俗说明文字。
- `test/memory-and-mcp.test.js` — 更新测试以覆盖 `PreInvocation` 阈值触发、单轮去重、`lastUserInput` 换轮重置、`memory_*` 已写跳过及 `Stop` 永不阻断。
- `package.json`, `agy-plugin.json`, `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.7`。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed (涵盖新增的 `PreInvocation` 提醒、`Stop` 放行与 daemon 生命周期测试)。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.7.zip` (21 files, 87540 bytes, SHA-256 `9823b85db09ad8381beca1d89ca20d0c1d4ea95a128ecc76e321bf3287072227`)。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.7.zip"` -> `[NONE] 代码筛查通过，未发现敏感或高危行为 (已扫描 12 个代码文件)`。

## [v1.0.6] - 2026-12-03 23:40

### Summary
- 将插件仓库正式迁移托管至社区组织 [`antigravity-dock-plugins-community/agy-profile-memory`](https://github.com/antigravity-dock-plugins-community/agy-profile-memory)，更新清单、文档与包配置中的仓库主页与源码地址。
- 修复 Release 说明正文转义问题并同步发布 `v1.0.6`。

### Files Changed
- `agy-plugin.json`, `package.json`, `README.md` — 更新 `homepage` 与 `repository.url` 至 `antigravity-dock-plugins-community/agy-profile-memory`。
- `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.6`。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.6.zip` (21 files, 86832 bytes, SHA-256 `58a7a827f7bc23a6591a9a846a63bb4a01f22d1c372b3a588b140bcf160a7984`)。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.6.zip"` -> `[NONE] 代码筛查通过，未发现敏感或高危行为 (已扫描 12 个代码文件)`。

## [v1.0.5] - 2026-12-03 23:27

### Summary
- 按开源发布规范补齐 `GPL-3.0` 开源协议（新增 `LICENSE` 并更新 `package.json` 协议与仓库地址），并在 `README.md` 显著位置标明原作者 `HaoAn`。
- 将 `LICENSE` 纳入发布打包清单并准备 GitHub Release 与 AGY Dock 官方插件市场提交。

### Files Changed
- `LICENSE` — 添加 GNU General Public License v3.0 协议全文。
- `package.json`, `README.md` — 声明 `GPL-3.0-only` 协议、GitHub 仓库地址与显著作者署名 `HaoAn`。
- `scripts/package.mjs` — 打包时包含 `LICENSE`。
- `agy-plugin.json`, `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.5`。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.5.zip`。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.5.zip"` -> `[NONE]` (0 findings)。

## [v1.0.4] - 2026-12-03 22:53

### Summary
- 新增“多步骤复杂任务结束自动提醒沉淀记忆”机制：无需依赖 AI 主动读取 `memory-manager` 技能，通过 `PostToolUse` 统计本轮工具执行次数并在 `Stop` 钩子中按阈值自动注入记忆评估提醒（同时防止重复循环与打扰短对话）。
- 在 `settings.html` 的「交互与偏好」新增「复杂任务结束时自动提醒 AI 沉淀记忆」开关与触发步数门槛（默认 `5` 步，支持热生效）。

### Files Changed
- `scripts/hook-runner.mjs` — 实现 `PostToolUse` 本轮步骤计数、`memory_*` 工具写入感知、24 小时过期状态清理及 `Stop` 条件触发逻辑。
- `lib/native-sync.js` — 在 `hooks.json` 中按配置注册 `PostToolUse` 与 `Stop` 生命周期钩子。
- `index.js`, `settings.html` — 新增 `autoConsolidateMemory` 与 `autoConsolidateThreshold` 配置项及界面控件。
- `test/memory-and-mcp.test.js` — 补充短任务跳过、多步骤触发、防循环与已写记忆抑制等自动化测试。
- `agy-plugin.json`, `package.json`, `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.4`。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.4.zip`。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.4.zip"` -> `[NONE]` (0 findings)。

## [v1.0.3] - 2026-12-03 22:37

### Summary
- 修复 Antigravity 聊天页面内弹出密码解锁卡片时，点击密码输入框或分钟选择会立刻失去焦点并收起的问题：
  - 为弹窗外层容器加上 Antigravity 识别的 `no-focus-agent-input` 标记，并拦截鼠标/键盘/焦点事件继续向聊天容器冒泡，阻止主聊天输入框抢回光标。
  - 将解锁有效时长的原生系统下拉框替换为卡片内自绘弹出菜单（`5 / 15 / 30 / 60 分钟`），彻底避免系统原生弹窗因宿主失焦而闪退收起。
  - 优化小眼睛明文/密文切换逻辑，原地切换显示状态而不重绘输入框，保留已输入的密码。

### Files Changed
- `lib/cdp-card.js` — 添加事件冒泡隔离、`no-focus-agent-input` 类、自定义时长下拉菜单及密码输入保留逻辑。
- `test/memory-and-mcp.test.js` — 补充注入脚本的事件隔离与自定义下拉结构校验。
- `agy-plugin.json`, `package.json`, `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.3`。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.3.zip`。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.3.zip"` -> `[NONE]` (0 findings)。

## [v1.0.2] - 2026-12-03 22:28

### Summary
- 将绑定二维码与动态码提示文案从写死「Google 身份验证器」改为通用「手机动态口令验证器」，并明确列出支持的常用软件（Microsoft Authenticator 微软验证器、Google Authenticator 谷歌验证器、苹果「密码」App / iCloud 钥匙串、1Password、Bitwarden、Authy、2FAS、KeePass 等）。

### Files Changed
- `settings.html`, `lib/vault.js`, `lib/cdp-card.js`, `scripts/mcp-server.mjs`, `README.md` — 统一更新验证器说明文案、提示与错误提示。
- `agy-plugin.json`, `package.json`, `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.2`。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.2.zip`。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.2.zip"` -> `[NONE]` (0 findings)。

## [v1.0.1] - 2026-12-03 22:23

### Summary
- 修复设置页「安全与密码」中点击「生成绑定二维码」等操作未填密码或密码错误时直接暴露底层 `Unsupported state or unable to authenticate data` 英文报错的问题。
- 新增已解锁状态支持：当个人档案已在内存中解锁时，绑定 Google 身份验证器、调整找回策略与重新生成恢复密钥允许留空直接授权；未解锁且未填密码或密码错误时给出清晰中文提示。

### Files Changed
- `lib/vault.js` — `unwrapDekSlot` 捕获 AES-GCM 校验异常并转换为中文错误提示；新增 `_resolveAuthorizedDek` 支持已解锁会话免重复输密并完善 `changePassword` 等异常提示。
- `settings.html` — 补充「生成绑定二维码」前置空值/未建档校验、按钮防连点，并根据当前锁定状态动态提示输入框占位文案。
- `agy-plugin.json`, `package.json`, `native/plugin.json`, `scripts/mcp-server.mjs` — 同步升级版本号至 `1.0.1`。
- `test/vault.test.js` — 补充空密码、错密码及已解锁状态生成 TOTP 二维码的单元测试。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.1.zip`。
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.1.zip"` -> `[NONE]` (0 findings)。

## [v1.0.0] - 2026-12-03 22:10

### Summary
- 将原 `user-profile` 个人档案技能与本地加密程序全面升级并封装为符合 AGY Dock 规范的 `node-cdp` 插件 `haoan33.agy-profile-memory`。
- 加密体系从 `AGV2`（PBKDF2 + 磁盘会话文件）升级为 `AGV3`（`Argon2id` 抗暴力破解密钥派生 + `AES-256-GCM` 含头校验 AAD + 纯内存会话密钥 + 锁定/退出随机覆写清零），并保留旧版 `vault.enc` 一键导入能力。
- 新增基于 CDP 注入的聊天界面内交互卡片（优先挂载在聊天消息下方，无对话时自动浮在页面空白处），替代原先手动双击桌面脚本；支持 AI 通过 MCP 工具按需唤起解锁、首次建档及文件提取建档确认。
- 新增模仿 Codex 的本地分层长期记忆库（`memory_summary.md`、`MEMORY.md`、`raw_memories.md`、`rollout_summaries/`、`notes/`），配套 `SessionStart` 摘要自动注入、`memory-manager` 技能与 `settings.html` 可视化检索编辑页。
- 在 `settings.html` 中新增密码设置/修改/忘记密码重置流程，内置纯本地离线二维码生成与 Google Authenticator（TOTP）绑定及恢复密钥找回机制。

### Files Changed
- `agy-plugin.json`, `package.json`, `.gitignore`, `README.md` — 插件清单、元数据、健康端点（`127.0.0.1:12525`）与生命周期配置。
- `index.js` — 后台守护进程、单实例锁、内存态密钥管理、MCP 内部安全通道、Settings UI 本地接口与热配置重载。
- `lib/vault.js`, `lib/totp.js`, `lib/zip.js`, `lib/data-paths.js` — AGV3 加密金库引擎、AGV2 导入器、TOTP 验证、纯 Node ZIP 编解码与升级可保留的数据目录解析。
- `lib/memory-store.js`, `lib/native-sync.js` — Codex 风格记忆存储管理与 Antigravity 原生技能/规则/Hook/MCP 动态同步。
- `lib/cdp.js`, `lib/cdp-card.js` — 低功耗 CDP 连接器、`Runtime.addBinding` 内存密码通道与 Shadow DOM 聊天下方交互卡片。
- `native/plugin.json`, `native/rules/AGENTS.md`, `native/skills/profile-vault/SKILL.md`, `native/skills/memory-manager/SKILL.md`, `scripts/hook-runner.mjs`, `scripts/mcp-server.mjs` — Antigravity 技能、规则、SessionStart Hook 与 stdio MCP 服务。
- `settings.html` — 自包含暗/亮自适应设置页（个人档案管理、记忆库编辑器、密码与 Google 验证器绑定、交互偏好与离线 SVG 二维码）。
- `scripts/package.mjs`, `test/vault.test.js`, `test/memory-and-mcp.test.js` — ZIP 打包脚本与本地自动化测试套件。

### Verification
- `node --test test/*.test.js` -> 6/6 tests passed (AGV3 加密与防篡改、TOTP 与找回、AGV2 导入、Codex 记忆库 CRUD、Hook 与 MCP、守护进程启停生命周期)。
- `node scripts/package.mjs` -> built `dist/haoan33.agy-profile-memory-v1.0.0.zip`.
- `node "D:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "dist\haoan33.agy-profile-memory-v1.0.0.zip"` -> `[NONE]` (0 high/low risk findings).
