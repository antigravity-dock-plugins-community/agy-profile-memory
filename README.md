# AGY 个人档案与记忆库 (`haoan33.agy-profile-memory`)

> **作者 / Author**：**HaoAn** ([@haoan33](https://github.com/haoan33))  
> **开源协议 / License**：**GPL-3.0** ([LICENSE](./LICENSE))  
> **开源仓库 / Repository**：https://github.com/antigravity-dock-plugins-community/agy-profile-memory  
> **适用平台**：AGY Dock & Google Antigravity

为 AGY Dock 与 Google Antigravity 打造的**加密个人档案库 + 类 Codex 长期记忆管理插件**。

---

## 核心功能

1. **个人档案加密金库（AGV3）**：
   - 使用 `Argon2id`（64 MiB 抗暴力破解）+ `AES-256-GCM`（含完整头认证 AAD）加密保存，硬盘上绝不落盘明文。
   - 解锁后的解密密钥仅存放在插件守护进程的内存中，自动过期或手动一键锁定后随机覆写清零。
   - 支持一键导入旧版 `user-profile` 技能的 `vault.enc`（AGV2）。
2. **聊天窗口内原生解锁卡片（CDP 注入）**：
   - 当 AI 在对话中需要读取或保存个人档案时，自动在当前**聊天消息下方**（或页面空白处）弹出密码输入卡片，不再需要切回桌面双击脚本。
   - 密码通过本地 CDP 通道直达插件内存，AI 全程零接触密码。
3. **密码管理与手机动态验证器找回**：
   - 在 AGY Dock 插件设置页支持设置、修改、重置主密码，可生成本地离线二维码绑定任意支持 6 位动态口令的验证器软件（如 Microsoft Authenticator 微软验证器、Google Authenticator、苹果「密码」、1Password、Bitwarden、Authy、2FAS、KeePass 等）。
   - 忘记密码时支持通过「恢复密钥 + 验证器」或「仅验证器动态码（可选开启）」安全重设密码并保留全部档案。
4. **类 Codex 分层长期记忆库**：
   - 内置 `memory_summary.md`、`MEMORY.md`、`raw_memories.md`、`rollout_summaries/` 与 `notes/`。
   - 新会话启动自动注入精炼核心摘要，支持多步骤复杂任务结束时自动提醒 AI 沉淀记忆，并在 AGY Dock 设置页提供可视化搜索、浏览、新建与编辑。
5. **首次安装建档引导 & 配套 AI 技能**：
   - 自带 `profile-vault` 与 `memory-manager` 两个技能与配套 MCP 工具，支持把简历、成绩单、报名表等文件直接发给 AI 自动整理并加密建档。

---

## 版权与开源协议声明 (Copyright & License)

- Copyright © 2026 **HaoAn** (`haoan33`). All rights reserved under **GNU General Public License v3.0 (GPL-3.0)**.
- 本项目为 **HaoAn** 原创开发，依据 **GPL-3.0** 协议开源发布，详见根目录 [LICENSE](./LICENSE)。转载、二开或衍生分发请完整保留原作者署名与 GPL-3.0 协议。
