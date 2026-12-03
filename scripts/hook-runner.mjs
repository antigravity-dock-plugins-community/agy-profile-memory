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

function handleSessionStart(payload, { pluginRoot, dataDir, settings }) {
  if (payload.conversationId) {
    writeJsonSafe(getHookStatePath(dataDir, payload.conversationId), {
      stepsCount: 0,
      memorySavedInTurn: false,
      updatedAt: Date.now(),
    });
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
  const cur = readJsonSafe(statePath, { stepsCount: 0, memorySavedInTurn: false }) || { stepsCount: 0, memorySavedInTurn: false };

  if (isMemoryWriteToolCall(payload.toolCall)) {
    cur.memorySavedInTurn = true;
  } else {
    cur.stepsCount = Number(cur.stepsCount || 0) + 1;
  }
  cur.updatedAt = Date.now();
  writeJsonSafe(statePath, cur);
  return {};
}

function handleStop(payload, { dataDir, settings }) {
  const statePath = getHookStatePath(dataDir, payload.conversationId);
  const cur = readJsonSafe(statePath, { stepsCount: 0, memorySavedInTurn: false }) || { stepsCount: 0, memorySavedInTurn: false };

  // Reset turn state immediately so the next user turn always starts clean
  writeJsonSafe(statePath, {
    stepsCount: 0,
    memorySavedInTurn: false,
    updatedAt: Date.now(),
  });

  if (settings.autoConsolidateMemory === false) return {};
  if (payload.continuationActive === true) return {};
  if (payload.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') return {};
  if (cur.memorySavedInTurn) return {};

  const threshold = Math.max(2, Math.min(30, Number(settings.autoConsolidateThreshold || 5)));
  if (Number(cur.stepsCount || 0) < threshold) {
    return {};
  }

  return {
    decision: 'continue',
    reason: '[agy-profile-memory 自动记忆检查] 检测到本轮完成了多步骤任务。请快速评估过程中是否产生了值得以后跨会话复用的新信息（例如：用户明确偏好的工作习惯、重要项目事实结论或踩坑避坑经验）。若有，请立即调用 memory_record_rollout（若属于长期通用规律，顺手同步更新 memory_update_summary）写入长期记忆；若只是一次性普通操作、无需沉淀，则不必写入，直接简短收尾即可。',
  };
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
  } else if (evt === 'Stop') {
    out = handleStop(payload, { ...ctx, settings });
  } else {
    out = handleSessionStart(payload, { ...ctx, settings });
  }

  process.stdout.write(JSON.stringify(out) + '\n');
}

main().catch(() => {
  process.stdout.write('{}\n');
});
