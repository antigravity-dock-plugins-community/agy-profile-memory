#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = process.env.AGY_PROFILE_MEMORY_ROOT || path.resolve(__dirname, '..');
const { resolveDataDir } = require(path.join(PLUGIN_ROOT, 'lib', 'data-paths.js'));
const { MemoryStore } = require(path.join(PLUGIN_ROOT, 'lib', 'memory-store.js'));

const DATA_DIR = resolveDataDir(PLUGIN_ROOT);
const RUNTIME_DAEMON_FILE = path.join(DATA_DIR, 'runtime-daemon.json');

function readRuntimeDaemon() {
  try {
    if (!fs.existsSync(RUNTIME_DAEMON_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(RUNTIME_DAEMON_FILE, 'utf8'));
    if (raw && Number.isInteger(raw.port) && raw.internalToken) return raw;
  } catch {}
  return null;
}

async function callDaemon(endpoint, body = null, { timeoutMs = 60000 } = {}) {
  const info = readRuntimeDaemon();
  if (!info) {
    throw new Error('AGY 个人档案与记忆库插件后台尚未运行，请在 AGY Dock 中启动该插件。');
  }
  const res = await fetch(`http://127.0.0.1:${info.port}${endpoint}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${info.internalToken}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { ok: false, error: text }; }
  if (!res.ok || json.ok === false) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return json;
}

const TOOLS = [
  {
    name: 'vault_status',
    description: '检查加密个人档案金库的初始化状态、是否已在内存中解锁、是否绑定手机动态验证器以及是否存在旧版 vault.enc 可供导入。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'vault_get_profile',
    description: '从内存中读取已解密的个人档案（profile JSON、markdown 和可用附件名）。若金库处于锁定状态，会自动在 Antigravity 聊天消息下方弹出密码输入卡片并等待用户解锁；绝不在对话中询问密码。',
    inputSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '向用户卡片展示的解锁用途说明，例如“填写国家奖学金申请表”' },
        conversationId: { type: 'string', description: '当前对话 ID（可选，用于精准定位聊天窗口）' },
        waitSeconds: { type: 'number', description: '等待用户在卡片输入密码的最大秒数（默认 45）' },
      },
    },
  },
  {
    name: 'vault_upsert_profile',
    description: '创建或补充更新加密个人档案（纯内存加密保存为 vault.agv3）。当用户发来简历、成绩单、报名表等文件由 AI 提取整理后调用；若金库尚未建档或当前锁定，会在聊天页面弹出确认与设密/解锁卡片让用户确认写入。',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'object', description: '结构化档案对象，含 basic, contact, education, experience, awards, custom, bio' },
        markdown: { type: 'string', description: '可读的 Markdown 档案正文（可选，不填则自动生成）' },
        merge: { type: 'boolean', description: 'true 表示与现有档案合并补充，false 表示覆盖保存' },
        reason: { type: 'string', description: '给用户确认卡片展示的操作说明' },
        conversationId: { type: 'string', description: '当前对话 ID（可选）' },
        waitSeconds: { type: 'number', description: '等待用户确认的最大秒数（默认 60）' },
      },
      required: ['profile'],
    },
  },
  {
    name: 'vault_export_asset',
    description: '当向 Word/PDF 申请表插入证件照或电子签名时，将金库中的指定附件（如 photo.jpg、signature.jpg）导出到指定文件路径。金库必须处于解锁状态。',
    inputSchema: {
      type: 'object',
      properties: {
        assetName: { type: 'string', description: '附件文件名，例如 photo.jpg 或 signature.jpg' },
        targetPath: { type: 'string', description: '目标导出文件的绝对路径' },
      },
      required: ['assetName', 'targetPath'],
    },
  },
  {
    name: 'vault_lock',
    description: '立即清空内存中的解密密钥并恢复个人档案金库为锁定状态。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'memory_read',
    description: '读取指定长期记忆文件（memory_summary.md、MEMORY.md、raw_memories.md、rollout_summaries/*.md 或 notes/*.md），不传 relPath 时列出全部记忆文件索引。',
    inputSchema: {
      type: 'object',
      properties: {
        relPath: { type: 'string', description: '相对路径，例如 MEMORY.md 或 rollout_summaries/xxx.md；省略则列出全部文件列表' },
      },
    },
  },
  {
    name: 'memory_search',
    description: '全文检索插件长期记忆库中的偏好、历史项目经验与避坑记录。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词（支持空格分隔多词）' },
        limit: { type: 'number', description: '最多返回条数，默认 10' },
      },
      required: ['query'],
    },
  },
  {
    name: 'memory_save_note',
    description: '新建一条用户偏好或备忘笔记到 memories/notes/，也可直接更新 MEMORY.md 或 memory_summary.md。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '笔记标题（新建 notes/*.md 时使用）' },
        content: { type: 'string', description: 'Markdown 内容' },
        relPath: { type: 'string', description: '可选：直接覆盖写入指定记忆文件（如 MEMORY.md 或 memory_summary.md）' },
      },
      required: ['content'],
    },
  },
  {
    name: 'memory_record_rollout',
    description: '按 Codex 记忆格式归档一次任务或对话总结到 rollout_summaries/ 并追加至 raw_memories.md。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '任务标题' },
        taskGroup: { type: 'string', description: '任务分组标识' },
        outcome: { type: 'string', description: 'success | partial | uncertain | failed' },
        keywords: { type: 'array', items: { type: 'string' }, description: '关键词数组' },
        preferenceSignals: { type: 'array', items: { type: 'string' }, description: '捕捉到的用户偏好信号' },
        reusableKnowledge: { type: 'array', items: { type: 'string' }, description: '可复用的技术/业务知识' },
        failuresAndLessons: { type: 'array', items: { type: 'string' }, description: '踩坑与避坑教训' },
        summaryMarkdown: { type: 'string', description: '详细任务摘要 Markdown' },
        cwd: { type: 'string', description: '当前工作区路径' },
        threadId: { type: 'string', description: '会话 ID' },
      },
      required: ['title'],
    },
  },
  {
    name: 'memory_update_summary',
    description: '更新核心记忆摘要 memory_summary.md（每次新会话开场会自动注入该文件内容）。',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: '完整的 memory_summary.md 新内容' },
      },
      required: ['content'],
    },
  },
];

async function handleToolCall(name, args = {}) {
  const store = new MemoryStore({ dataDir: DATA_DIR });

  if (name === 'vault_status') {
    const res = await callDaemon('/api/internal/vault/status');
    return res.status;
  }
  if (name === 'vault_get_profile') {
    const waitSec = Number(args.waitSeconds ?? 45);
    const timeoutMs = Math.max(10000, (waitSec + 10) * 1000);
    return await callDaemon('/api/internal/vault/get-or-prompt', {
      reason: args.reason || '读取个人档案以完成当前任务',
      conversationId: args.conversationId || '',
      waitSeconds: waitSec,
    }, { timeoutMs });
  }
  if (name === 'vault_upsert_profile') {
    const waitSec = Number(args.waitSeconds ?? 60);
    const timeoutMs = Math.max(15000, (waitSec + 10) * 1000);
    return await callDaemon('/api/internal/vault/upsert-or-prompt', {
      profile: args.profile || {},
      markdown: args.markdown || '',
      merge: args.merge !== false,
      reason: args.reason || '保存 AI 整理的个人档案到加密金库',
      conversationId: args.conversationId || '',
      waitSeconds: waitSec,
    }, { timeoutMs });
  }
  if (name === 'vault_export_asset') {
    return await callDaemon('/api/internal/vault/export-asset', {
      assetName: args.assetName,
      targetPath: args.targetPath,
    });
  }
  if (name === 'vault_lock') {
    return await callDaemon('/api/internal/vault/lock', {});
  }

  // Memory tools work via daemon if running, or directly via MemoryStore if daemon is offline
  if (name === 'memory_read') {
    if (!args.relPath) {
      return { stats: store.getStats(), files: store.listFiles() };
    }
    return store.readFile(args.relPath);
  }
  if (name === 'memory_search') {
    return {
      query: args.query,
      hits: store.search(args.query, { limit: Number(args.limit || 10) }),
    };
  }
  if (name === 'memory_save_note') {
    if (args.relPath) {
      return store.writeFile(args.relPath, args.content);
    }
    return store.createNote({ title: args.title || '记忆笔记', content: args.content });
  }
  if (name === 'memory_record_rollout') {
    return store.recordRollout(args);
  }
  if (name === 'memory_update_summary') {
    return store.writeFile('memory_summary.md', args.content);
  }

  throw new Error(`Unknown tool: ${name}`);
}

let useContentLength = false;
function sendRpc(obj) {
  const payload = JSON.stringify(obj);
  if (useContentLength) {
    const bytes = Buffer.from(payload, 'utf8');
    process.stdout.write(`Content-Length: ${bytes.length}\r\n\r\n`);
    process.stdout.write(bytes);
  } else {
    process.stdout.write(payload + '\n');
  }
}

async function processMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  if (id === undefined || id === null) {
    // Notification (e.g. notifications/initialized)
    return;
  }

  try {
    if (method === 'initialize') {
      sendRpc({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'agy-profile-memory', version: '1.0.7' },
        },
      });
      return;
    }
    if (method === 'ping') {
      sendRpc({ jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (method === 'tools/list') {
      sendRpc({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const result = await handleToolCall(toolName, toolArgs);
        sendRpc({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        });
      } catch (err) {
        sendRpc({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: err?.message || String(err) }],
          },
        });
      }
      return;
    }
    sendRpc({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    sendRpc({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || String(err) },
    });
  }
}

let buffer = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')]);
  while (buffer.length > 0) {
    const strPreview = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8');
    if (/^Content-Length:\s*\d+/i.test(strPreview)) {
      useContentLength = true;
      const sepIdx = buffer.indexOf('\r\n\r\n');
      if (sepIdx < 0) break;
      const header = buffer.subarray(0, sepIdx).toString('utf8');
      const m = /Content-Length:\s*(\d+)/i.exec(header);
      if (!m) break;
      const len = Number(m[1]);
      if (buffer.length < sepIdx + 4 + len) break;
      const body = buffer.subarray(sepIdx + 4, sepIdx + 4 + len).toString('utf8');
      buffer = buffer.subarray(sepIdx + 4 + len);
      try { void processMessage(JSON.parse(body)); } catch {}
    } else {
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx < 0) break;
      const line = buffer.subarray(0, nlIdx).toString('utf8').trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (!line) continue;
      try { void processMessage(JSON.parse(line)); } catch {}
    }
  }
});
