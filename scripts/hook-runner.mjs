#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MEMORY_WRITE_TOOL_RE = /(?:memory_record_rollout|memory_save_note|memory_update_summary|memory_write)/i;

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { raw += chunk; });
    process.stdin.on('end', () => resolve(raw));
    setTimeout(() => resolve(raw), 1500).unref();
  });
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, obj) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(obj), 'utf8');
  } catch {}
}

function resolvePaths() {
  const nativeRoot = path.resolve(__dirname, '..');
  const runtimePaths = readJsonSafe(path.join(nativeRoot, 'runtime-paths.json'), {});
  const pluginRoot = process.env.AGY_PROFILE_MEMORY_ROOT || runtimePaths.pluginRoot || nativeRoot;
  const dataDir = process.env.AGY_PROFILE_MEMORY_DATA_DIR || runtimePaths.dataDir || path.join(pluginRoot, 'data');
  const settingsPath = process.env.AGY_PROFILE_MEMORY_SETTINGS_PATH || path.join(pluginRoot, 'settings.json');
  return { pluginRoot, dataDir, settingsPath };
}

function getHookStatePath(dataDir, conversationId) {
  const safeId = String(conversationId || 'default').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'default';
  return path.join(dataDir, 'hook-state', `${safeId}.json`);
}

function pruneStaleHookStates(dataDir) {
  try {
    const dir = path.join(dataDir, 'hook-state');
    if (!fs.existsSync(dir)) return;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
      } catch {}
    }
  } catch {}
}

function isMemoryWriteToolCall(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return false;
  const toolName = String(toolCall.name || '');
  if (MEMORY_WRITE_TOOL_RE.test(toolName)) return true;
  if (/call_mcp_tool/i.test(toolName)) {
    const innerName = String(toolCall.args?.ToolName || toolCall.args?.toolName || '');
    if (MEMORY_WRITE_TOOL_RE.test(innerName)) return true;
  }
  return false;
}

function getEmptyTurnState(lastUserInput = '') {
  return {
    stepsCount: 0,
    memorySavedInTurn: false,
    reminderInjectedInTurn: false,
    lastUserInput: String(lastUserInput || '').slice(0, 300),
    updatedAt: Date.now(),
  };
}

function readTurnState(statePath, payload) {
  const cur = readJsonSafe(statePath, null);
  const nextInput = String(payload?.lastUserInput || '').slice(0, 300);
  if (!cur || typeof cur !== 'object') {
    return getEmptyTurnState(nextInput);
  }
  const staleMs = Date.now() - Number(cur.updatedAt || 0);
  if (staleMs > 6 * 60 * 60 * 1000) {
    return getEmptyTurnState(nextInput);
  }
  if (nextInput && cur.lastUserInput && cur.lastUserInput !== nextInput) {
    return getEmptyTurnState(nextInput);
  }
  return {
    stepsCount: Number(cur.stepsCount || 0),
    memorySavedInTurn: Boolean(cur.memorySavedInTurn),
    reminderInjectedInTurn: Boolean(cur.reminderInjectedInTurn),
    lastUserInput: nextInput || String(cur.lastUserInput || ''),
    updatedAt: Date.now(),
  };
}

function handleSessionStart(payload, { pluginRoot, dataDir, settings }) {
  if (payload.conversationId) {
    writeJsonSafe(getHookStatePath(dataDir, payload.conversationId), getEmptyTurnState(payload.lastUserInput));
  }
  pruneStaleHookStates(dataDir);

  if (settings.injectMemoryOnSessionStart === false) {
    return {};
  }

  const maxChars = Math.max(400, Math.min(20000, Number(settings.memoryInjectMaxChars || 4000)));
  let summaryText = '';
  try {
    const { MemoryStore } = require(path.join(pluginRoot, 'lib', 'memory-store.js'));
    const store = new MemoryStore({ dataDir });
    summaryText = store.getSummaryForInjection(maxChars);
  } catch {
    const summaryPath = path.join(dataDir, 'memories', 'memory_summary.md');
    if (fs.existsSync(summaryPath)) {
      summaryText = fs.readFileSync(summaryPath, 'utf8').trim().slice(0, maxChars);
    }
  }

  const vaultExists = fs.existsSync(path.join(dataDir, 'vault.agv3'));
  const blocks = [];
  if (summaryText) {
    blocks.push(`[agy-profile-memory: Codex-style Memory Summary]\n${summaryText}`);
  }
  if (!vaultExists) {
    blocks.push('[agy-profile-memory: First-Time Onboarding]\n用户的加密个人档案库尚未建立。如用户在对话中提及建档或个人资料，可提示用户直接把简历、成绩单、报名表等文件交给你整理建档（由用户在页面卡片上设密码加密存储），或去 AGY Dock 插件设置页导入旧版 vault.enc。');
  }

  if (!blocks.length) return {};
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: blocks.join('\n\n'),
        },
      },
    ],
  };
}

function handlePostToolUse(payload, { dataDir, settings }) {
  if (settings.autoConsolidateMemory === false) return {};
  const statePath = getHookStatePath(dataDir, payload.conversationId);
  const cur = readTurnState(statePath, payload);

  if (isMemoryWriteToolCall(payload.toolCall)) {
    cur.memorySavedInTurn = true;
  } else {
    cur.stepsCount = Number(cur.stepsCount || 0) + 1;
  }
  cur.updatedAt = Date.now();
  writeJsonSafe(statePath, cur);
  return {};
}

function handlePreInvocation(payload, { dataDir, settings }) {
  if (settings.autoConsolidateMemory === false) return {};
  const statePath = getHookStatePath(dataDir, payload.conversationId);
  const cur = readTurnState(statePath, payload);

  if (cur.memorySavedInTurn || cur.reminderInjectedInTurn) {
    writeJsonSafe(statePath, cur);
    return {};
  }

  const threshold = Math.max(2, Math.min(30, Number(settings.autoConsolidateThreshold || 5)));
  if (Number(cur.stepsCount || 0) < threshold) {
    writeJsonSafe(statePath, cur);
    return {};
  }

  cur.reminderInjectedInTurn = true;
  cur.updatedAt = Date.now();
  writeJsonSafe(statePath, cur);

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage:
            '[agy-profile-memory 自动记忆检查] 当前任务已执行较多步骤且尚未保存长期记忆。请在输出最终正式答复给用户**之前**快速评估：过程中是否产生了值得跨会话复用的新信息（例如用户明确表达的偏好习惯、重要项目结论或踩坑避坑经验）？若有，请**先调用** `memory_record_rollout`（若属长期通用规律可顺手调用 `memory_update_summary`）保存，然后再写出完整的最终答复；若无需沉淀则跳过，直接给出正常完整答复即可（切勿在调用记忆工具之前先写完正式答复）。',
        },
      },
    ],
  };
}

function handleStop(payload, { dataDir }) {
  const statePath = getHookStatePath(dataDir, payload.conversationId);
  // Reset turn state cleanly so the next user turn starts fresh; never block Stop
  // so Antigravity never collapses the main final answer behind a post-reply tail.
  writeJsonSafe(statePath, getEmptyTurnState(''));
  return {};
}

async function main() {
  const rawInput = await readStdin();
  let payload = {};
  try {
    if (rawInput && rawInput.trim()) payload = JSON.parse(rawInput);
  } catch {}

  const ctx = resolvePaths();
  const settings = readJsonSafe(ctx.settingsPath, {}) || {};
  const evt = String(payload.hookEventName || 'SessionStart');

  let out = {};
  if (evt === 'PostToolUse') {
    out = handlePostToolUse(payload, { ...ctx, settings });
  } else if (evt === 'PreInvocation') {
    out = handlePreInvocation(payload, { ...ctx, settings });
  } else if (evt === 'Stop') {
    out = handleStop(payload, ctx);
  } else {
    out = handleSessionStart(payload, { ...ctx, settings });
  }

  process.stdout.write(JSON.stringify(out) + '\n');
}

main().catch(() => {
  process.stdout.write('{}\n');
});
