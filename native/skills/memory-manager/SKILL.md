---
name: memory-manager
description: >-
  管理模仿 Codex 实现的跨会话分层长期记忆库（memory_summary.md、MEMORY.md、raw_memories.md、rollout_summaries、notes）。当需要检索用户过往偏好、历史项目经验、避坑教训，或用户要求记住某件事、表达了明确的新偏好、完成重要任务需要沉淀总结时使用本技能。
---

# Memory Manager（跨会话长期记忆技能）

本技能管理插件自带的分层长期记忆库（模仿 Codex `memories/` 结构）：
- `memory_summary.md`：精炼核心摘要，每次新会话启动时会自动注入。
- `MEMORY.md`：结构化长期索引（User Profile / User preferences / General Tips / What's in Memory）。
- `raw_memories.md`：按时间顺序追加的原始任务记忆流水。
- `rollout_summaries/*.md`：每次重要任务或会话的详细归档文件。
- `notes/*.md`：用户手写或指定的备忘笔记。

## 何时读取 / 检索记忆
1. 当用户问“你记得……吗”、“按我之前的习惯……”或当前任务涉及历史项目时，先调用 `memory_search` 检索关键词，再按需调用 `memory_read` 读取匹配的 `rollout_summaries/*.md` 或 `MEMORY.md`。
2. `memory_summary.md` 已在会话开场注入，无需重复完整读取，除非你怀疑有最新更新。

## 何时写入 / 更新记忆
1. **用户明确要求记住**（例如“以后输出都放桌面”、“记住我偏好……”）或**纠正你的行为习惯**：
   - 调用 `memory_save_note` 或读取 `MEMORY.md` / `memory_summary.md` 后调用 `memory_update_summary` / `memory_write` 同步更新，确保下次新对话自动生效。
2. **完成重要多步骤任务并产生可复用经验或避坑教训**：
   - 调用 `memory_record_rollout` 生成一条 `rollout_summaries/` 归档并追加到 `raw_memories.md`；若其中包含通用长期规律，顺手精炼同步到 `memory_summary.md`（保持摘要简洁，不超过 3500 字）。
3. **隐私边界**：个人身份证件、银行卡、密码、API Key 等高度隐私信息**严禁**写入明文记忆库！个人档案请走 `profile-vault` 加密金库。
