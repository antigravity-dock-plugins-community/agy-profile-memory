'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CORE_FILES = ['memory_summary.md', 'MEMORY.md', 'raw_memories.md'];

const DEFAULT_MEMORY_SUMMARY = `# Memory Summary

> 本文件模仿 Codex 记忆结构，每次开启新对话时会自动注入核心上下文。你可以在 AGY Dock 插件设置页随时编辑、精简或补充。

## User Profile & Habits
- (暂未记录长期偏好。AI 会在你表达偏好或完成重要任务后自动沉淀，或由你在设置页直接编写。)

## Reusable Knowledge
- (暂无)
`;

const DEFAULT_MEMORY_INDEX = `v1

## User Profile

- (在此记录长期稳定的身份背景、常用设备环境与工作习惯；敏感隐私证件信息请存入“加密个人档案”。)

## User preferences

- (例如：回复语言风格、文件默认输出路径、代码与界面审美要求等。)

## General Tips

- (跨会话复用的排错经验与操作规范。)

## What's in Memory

- (按项目或日期索引已归档的会话记忆文件。)
`;

const DEFAULT_RAW_MEMORIES = `# Raw Memories

Merged stage-1 raw memories (chronological archive):

`;

function writeAtomicUtf8(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, String(content ?? ''), 'utf8');
    fs.renameSync(tmp, filePath);
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function sanitizeSlug(raw, fallback = 'note') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/\.+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

class MemoryStore {
  constructor({ dataDir } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.rootDir = path.join(this.dataDir, 'memories');
    this.rolloutDir = path.join(this.rootDir, 'rollout_summaries');
    this.notesDir = path.join(this.rootDir, 'notes');
  }

  ensureInitialized() {
    fs.mkdirSync(this.rootDir, { recursive: true });
    fs.mkdirSync(this.rolloutDir, { recursive: true });
    fs.mkdirSync(this.notesDir, { recursive: true });

    const defaults = {
      'memory_summary.md': DEFAULT_MEMORY_SUMMARY,
      'MEMORY.md': DEFAULT_MEMORY_INDEX,
      'raw_memories.md': DEFAULT_RAW_MEMORIES,
    };
    for (const [name, template] of Object.entries(defaults)) {
      const target = path.join(this.rootDir, name);
      if (!fs.existsSync(target)) {
        writeAtomicUtf8(target, template);
      }
    }
  }

  resolveSafeRelPath(relPath) {
    const posix = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!posix || posix.split('/').includes('..') || /^[a-zA-Z]:/.test(posix)) {
      throw new Error(`非法的记忆文件路径: ${relPath}`);
    }
    const isCore = CORE_FILES.includes(posix);
    const isRollout = /^rollout_summaries\/[^/]+\.md$/i.test(posix);
    const isNote = /^notes\/[^/]+\.md$/i.test(posix);
    if (!isCore && !isRollout && !isNote) {
      throw new Error(`不允许访问该路径: ${relPath}`);
    }
    const resolved = path.resolve(this.rootDir, posix);
    if (!resolved.startsWith(this.rootDir + path.sep) && resolved !== this.rootDir) {
      throw new Error('路径越界');
    }
    return { relPath: posix, fullPath: resolved, isCore };
  }

  listFiles() {
    this.ensureInitialized();
    const result = [];
    const pushEntry = (relPath, category, editable = true, deletable = false) => {
      const full = path.join(this.rootDir, relPath);
      if (!fs.existsSync(full)) return;
      const st = fs.statSync(full);
      result.push({
        relPath,
        name: path.basename(relPath),
        category,
        sizeBytes: st.size,
        updatedAt: st.mtime.toISOString(),
        editable,
        deletable,
      });
    };

    pushEntry('memory_summary.md', 'summary', true, false);
    pushEntry('MEMORY.md', 'index', true, false);
    pushEntry('raw_memories.md', 'raw', true, false);

    const readSubdir = (dir, prefix, category) => {
      if (!fs.existsSync(dir)) return;
      const names = fs.readdirSync(dir)
        .filter((n) => n.toLowerCase().endsWith('.md'))
        .sort()
        .reverse();
      for (const n of names) {
        pushEntry(`${prefix}/${n}`, category, true, true);
      }
    };

    readSubdir(this.notesDir, 'notes', 'note');
    readSubdir(this.rolloutDir, 'rollout_summaries', 'rollout');
    return result;
  }

  readFile(relPath) {
    this.ensureInitialized();
    const { relPath: clean, fullPath } = this.resolveSafeRelPath(relPath);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`记忆文件不存在: ${clean}`);
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    const st = fs.statSync(fullPath);
    return {
      relPath: clean,
      content,
      sizeBytes: st.size,
      updatedAt: st.mtime.toISOString(),
    };
  }

  writeFile(relPath, content) {
    this.ensureInitialized();
    const { relPath: clean, fullPath } = this.resolveSafeRelPath(relPath);
    writeAtomicUtf8(fullPath, String(content ?? ''));
    const st = fs.statSync(fullPath);
    return {
      ok: true,
      relPath: clean,
      sizeBytes: st.size,
      updatedAt: st.mtime.toISOString(),
    };
  }

  deleteFile(relPath) {
    this.ensureInitialized();
    const { relPath: clean, fullPath, isCore } = this.resolveSafeRelPath(relPath);
    if (isCore) {
      throw new Error('核心记忆文件不允许直接删除，可清空或编辑内容');
    }
    if (!fs.existsSync(fullPath)) {
      throw new Error(`文件不存在: ${clean}`);
    }
    fs.unlinkSync(fullPath);
    return { ok: true, relPath: clean };
  }

  createNote({ title, content = '' }) {
    this.ensureInitialized();
    const datePrefix = new Date().toISOString().slice(0, 10);
    const slug = sanitizeSlug(title, 'note');
    const fileName = slug.endsWith('.md') ? slug : `${datePrefix}-${slug}.md`;
    const relPath = `notes/${fileName}`;
    const body = content && content.trim()
      ? content
      : `# ${String(title || '新记忆笔记').trim()}\n\n创建时间：${new Date().toLocaleString('zh-CN', { hour12: false })}\n\n- `;
    return this.writeFile(relPath, body);
  }

  recordRollout({
    threadId = '',
    cwd = '',
    title,
    taskGroup = 'general',
    outcome = 'success',
    keywords = [],
    preferenceSignals = [],
    reusableKnowledge = [],
    failuresAndLessons = [],
    summaryMarkdown = '',
    appendToRaw = true,
  }) {
    this.ensureInitialized();
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const slug = sanitizeSlug(title || taskGroup, 'session');
    const fileName = `${stamp}-${slug}.md`;
    const relPath = `rollout_summaries/${fileName}`;

    const kwList = Array.isArray(keywords) ? keywords : String(keywords || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    const prefList = Array.isArray(preferenceSignals) ? preferenceSignals : [preferenceSignals].filter(Boolean);
    const knowList = Array.isArray(reusableKnowledge) ? reusableKnowledge : [reusableKnowledge].filter(Boolean);
    const failList = Array.isArray(failuresAndLessons) ? failuresAndLessons : [failuresAndLessons].filter(Boolean);

    const lines = [
      `thread_id: ${threadId || 'manual'}`,
      `updated_at: ${now.toISOString()}`,
      `cwd: ${cwd || ''}`,
      `outcome: ${outcome}`,
      '',
      `# ${String(title || '会话记忆归档').trim()}`,
      '',
      kwList.length ? `keywords: ${kwList.join(', ')}` : '',
      '',
    ];

    if (summaryMarkdown && summaryMarkdown.trim()) {
      lines.push(summaryMarkdown.trim(), '');
    }
    if (prefList.length) {
      lines.push('## User Preferences', '');
      for (const p of prefList) lines.push(`- ${p}`);
      lines.push('');
    }
    if (knowList.length) {
      lines.push('## Reusable Knowledge', '');
      for (const k of knowList) lines.push(`- ${k}`);
      lines.push('');
    }
    if (failList.length) {
      lines.push('## Failures & Lessons', '');
      for (const f of failList) lines.push(`- ${f}`);
      lines.push('');
    }

    const content = lines.filter((l, idx, arr) => !(l === '' && arr[idx - 1] === '')).join('\n') + '\n';
    this.writeFile(relPath, content);

    if (appendToRaw) {
      const rawPath = path.join(this.rootDir, 'raw_memories.md');
      const prevRaw = fs.existsSync(rawPath) ? fs.readFileSync(rawPath, 'utf8') : DEFAULT_RAW_MEMORIES;
      const entry = [
        `## Thread \`${threadId || stamp}\``,
        `updated_at: ${now.toISOString()}`,
        cwd ? `cwd: ${cwd}` : null,
        `rollout_summary_file: ${relPath}`,
        '',
        `### ${String(title || '会话记录').trim()} (${outcome})`,
        ...prefList.map((p) => `- [偏好] ${p}`),
        ...knowList.map((k) => `- [经验] ${k}`),
        ...failList.map((f) => `- [教训] ${f}`),
        '',
      ].filter((x) => x !== null).join('\n');
      writeAtomicUtf8(rawPath, `${prevRaw.trimEnd()}\n\n${entry}\n`);
    }

    return { ok: true, relPath };
  }

  search(query, { limit = 20 } = {}) {
    this.ensureInitialized();
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const terms = q.split(/\s+/).filter(Boolean);
    const files = this.listFiles();
    const hits = [];

    for (const f of files) {
      const { content } = this.readFile(f.relPath);
      const lines = content.split(/\r?\n/);
      const matchedLines = [];
      let score = 0;

      if (f.relPath.toLowerCase().includes(q)) score += 3;
      for (let i = 0; i < lines.length; i += 1) {
        const lower = lines[i].toLowerCase();
        const lineMatches = terms.filter((t) => lower.includes(t)).length;
        if (lineMatches > 0) {
          score += lineMatches;
          if (matchedLines.length < 5) {
            matchedLines.push({ line: i + 1, text: lines[i].trim().slice(0, 220) });
          }
        }
      }
      if (score > 0) {
        hits.push({
          relPath: f.relPath,
          category: f.category,
          updatedAt: f.updatedAt,
          score,
          matches: matchedLines,
        });
      }
    }

    hits.sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt));
    return hits.slice(0, limit);
  }

  getSummaryForInjection(maxChars = 4000) {
    this.ensureInitialized();
    const summaryPath = path.join(this.rootDir, 'memory_summary.md');
    const raw = fs.existsSync(summaryPath) ? fs.readFileSync(summaryPath, 'utf8').trim() : '';
    if (!raw) return '';
    const cap = Math.max(400, Math.min(20000, Number(maxChars || 4000)));
    if (raw.length <= cap) return raw;
    return `${raw.slice(0, cap)}\n\n... (记忆摘要已截断，完整内容请用 memory_search / memory_read 按需检索)`;
  }

  getStats() {
    const files = this.listFiles();
    let totalBytes = 0;
    let rollouts = 0;
    let notes = 0;
    for (const f of files) {
      totalBytes += f.sizeBytes;
      if (f.category === 'rollout') rollouts += 1;
      if (f.category === 'note') notes += 1;
    }
    return {
      rootDir: this.rootDir,
      totalFiles: files.length,
      rolloutCount: rollouts,
      noteCount: notes,
      totalBytes,
    };
  }
}

module.exports = {
  MemoryStore,
  CORE_FILES,
  DEFAULT_MEMORY_SUMMARY,
  DEFAULT_MEMORY_INDEX,
  DEFAULT_RAW_MEMORIES,
  sanitizeSlug,
};
