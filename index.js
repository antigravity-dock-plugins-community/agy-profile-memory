'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { PLUGIN_ID, resolveDataDir, resolveNativePluginDir } = require('./lib/data-paths');
const { ProfileVaultService, normalizeProfileObject, renderProfileMarkdown } = require('./lib/vault');
const { MemoryStore } = require('./lib/memory-store');
const { syncNativeAgyBundle, cleanupNativeAgyBundle } = require('./lib/native-sync');
const { CdpController, getJson } = require('./lib/cdp');
const { buildInjectedCardScript } = require('./lib/cdp-card');
const pkg = require('./package.json');

const VERSION = pkg.version || '1.0.0';
const DEFAULT_PORT = Number(process.env.AGY_PROFILE_MEMORY_PORT || 12525);
const PLUGIN_ROOT = __dirname;
const PID_FILE = path.join(PLUGIN_ROOT, 'plugin.pid.json');
const SETTINGS_FILE = process.env.AGY_PROFILE_MEMORY_SETTINGS_PATH || path.join(PLUGIN_ROOT, 'settings.json');

const DEFAULT_SETTINGS = {
  cardPlacement: 'chat-below',
  unlockMinutes: 15,
  waitUnlockSeconds: 45,
  injectMemoryOnSessionStart: true,
  memoryInjectMaxChars: 4000,
  autoConsolidateMemory: true,
  autoConsolidateThreshold: 5,
  showOnboarding: true,
  onboardingDismissed: false,
  localBridgeKey: '',
};

function log(level, msg) {
  const line = `${new Date().toISOString()} [${PLUGIN_ID}] [${level}] ${msg}`;
  if (level === 'ERROR') console.error(line);
  else console.log(line);
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function removeQuiet(filePath) {
  try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
}

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const placement = ['chat-below', 'above-input', 'floating'].includes(src.cardPlacement)
    ? src.cardPlacement
    : DEFAULT_SETTINGS.cardPlacement;
  const unlockMinutes = Math.max(1, Math.min(240, Number(src.unlockMinutes || DEFAULT_SETTINGS.unlockMinutes)));
  const waitUnlockSeconds = Math.max(10, Math.min(120, Number(src.waitUnlockSeconds || DEFAULT_SETTINGS.waitUnlockSeconds)));
  const memoryInjectMaxChars = Math.max(400, Math.min(20000, Number(src.memoryInjectMaxChars || DEFAULT_SETTINGS.memoryInjectMaxChars)));
  const autoConsolidateThreshold = Math.max(2, Math.min(30, Number(src.autoConsolidateThreshold || DEFAULT_SETTINGS.autoConsolidateThreshold)));
  return {
    ...src,
    cardPlacement: placement,
    unlockMinutes,
    waitUnlockSeconds,
    injectMemoryOnSessionStart: src.injectMemoryOnSessionStart !== false,
    memoryInjectMaxChars,
    autoConsolidateMemory: src.autoConsolidateMemory !== false,
    autoConsolidateThreshold,
    showOnboarding: src.showOnboarding !== false,
    onboardingDismissed: Boolean(src.onboardingDismissed),
    localBridgeKey: typeof src.localBridgeKey === 'string' ? src.localBridgeKey.trim() : '',
  };
}

function loadOrEnsureSettings(settingsPath = SETTINGS_FILE) {
  const existing = readJsonSafe(settingsPath, {});
  const norm = normalizeSettings(existing);
  if (!norm.localBridgeKey) {
    norm.localBridgeKey = crypto.randomBytes(24).toString('hex');
    writeJsonAtomic(settingsPath, norm);
  }
  return norm;
}

function parseCdpPortArg(argv = process.argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const a = String(argv[i] || '');
    if (a === '--cdp-port' && argv[i + 1]) {
      const n = Number(argv[i + 1]);
      if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
    } else if (a.startsWith('--cdp-port=')) {
      const n = Number(a.slice('--cdp-port='.length));
      if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
    }
  }
  return null;
}

function readBodyJson(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('请求体过大'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) { resolve({}); return; }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function formatDraftPreview(profile) {
  const p = normalizeProfileObject(profile);
  const parts = [];
  const basicKeys = Object.entries(p.basic).filter(([, v]) => String(v || '').trim()).map(([k, v]) => `${k}: ${v}`);
  if (basicKeys.length) parts.push(`基础信息：${basicKeys.slice(0, 6).join(' · ')}`);
  const contactKeys = Object.entries(p.contact).filter(([, v]) => String(v || '').trim()).map(([k, v]) => `${k}: ${v}`);
  if (contactKeys.length) parts.push(`联系方式：${contactKeys.slice(0, 4).join(' · ')}`);
  if (p.education.length) parts.push(`教育背景：${p.education.length} 条`);
  if (p.experience.length) parts.push(`经历与项目：${p.experience.length} 条`);
  if (p.awards.length) parts.push(`荣誉奖项：${p.awards.length} 条`);
  if (p.bio.trim()) parts.push(`个人简介：${p.bio.trim().slice(0, 80)}${p.bio.trim().length > 80 ? '...' : ''}`);
  return parts.join('\n') || '结构化个人档案草稿';
}

function sendJson(res, status, data, extraHeaders = {}) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

async function handleStatusCommand() {
  const pidInfo = readJsonSafe(PID_FILE);
  const port = Number(pidInfo?.port || DEFAULT_PORT);
  const health = await getJson(port, '/health', 1200);
  if (!health || health.service !== PLUGIN_ID) {
    console.error(`[${PLUGIN_ID}] Service is not running`);
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(health));
}

async function handleStopCommand() {
  const pidInfo = readJsonSafe(PID_FILE);
  const port = Number(pidInfo?.port || DEFAULT_PORT);
  const token = String(pidInfo?.internalToken || '');
  const pid = Number(pidInfo?.pid || 0);

  if (token) {
    try {
      await fetch(`http://127.0.0.1:${port}/api/shutdown`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(4000),
      });
    } catch {}
    if (pid > 0) {
      for (let i = 0; i < 25; i += 1) {
        if (!isPidAlive(pid)) break;
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  }
  if (!pid || !isPidAlive(pid)) {
    removeQuiet(PID_FILE);
  }
  try { cleanupNativeAgyBundle(); } catch {}
}

async function startDaemon() {
  const dataDir = resolveDataDir(PLUGIN_ROOT);
  const nativeDir = resolveNativePluginDir();
  const runtimeDaemonFile = path.join(dataDir, 'runtime-daemon.json');

  // Idempotent singleton guard
  const existingPidInfo = readJsonSafe(PID_FILE);
  if (existingPidInfo && isPidAlive(existingPidInfo.pid)) {
    const existingHealth = await getJson(Number(existingPidInfo.port || DEFAULT_PORT), '/health', 1000);
    if (existingHealth && existingHealth.service === PLUGIN_ID) {
      log('INFO', `Already running (pid=${existingPidInfo.pid}, port=${existingPidInfo.port}); exiting cleanly.`);
      return;
    }
  }

  let settings = loadOrEnsureSettings(SETTINGS_FILE);
  const vault = new ProfileVaultService({
    dataDir,
    defaultUnlockMinutes: settings.unlockMinutes,
  });
  const memoryStore = new MemoryStore({ dataDir });
  memoryStore.ensureInitialized();

  const internalToken = crypto.randomBytes(24).toString('hex');
  let activePort = DEFAULT_PORT;

  // Pending interactive CDP card state
  let pendingRequest = null; // { requestId, mode, reason, previewText, draft, conversationId, resolveWaiters: [] }
  let lastCardError = '';
  let lastCardErrorFor = '';
  let createdRecoveryKey = '';
  let cdpController = null;
  let lastSettingsSig = '';

  function getSettingsSig() {
    try {
      const st = fs.statSync(SETTINGS_FILE);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return 'missing';
    }
  }

  function getCdpStatePayload(extra = {}) {
    const vStatus = vault.getStatus();
    return {
      vaultInitialized: vStatus.initialized,
      vaultUnlocked: vStatus.unlocked,
      expiresAt: vStatus.expiresAt,
      unlockMinutes: settings.unlockMinutes,
      cardPlacement: settings.cardPlacement,
      showOnboarding: settings.showOnboarding,
      onboardingDismissed: settings.onboardingDismissed,
      pendingRequest: pendingRequest
        ? {
            requestId: pendingRequest.requestId,
            mode: pendingRequest.mode,
            reason: pendingRequest.reason,
            previewText: pendingRequest.previewText,
          }
        : null,
      lastError: lastCardError,
      lastErrorFor: lastCardErrorFor,
      createdRecoveryKey: extra.createdRecoveryKey || '',
    };
  }

  function resolvePendingWaiters(result) {
    if (!pendingRequest) return;
    const waiters = pendingRequest.waiters || [];
    pendingRequest = null;
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(result);
    }
  }

  async function pushCdpState(conversationId = '', extra = {}) {
    if (!cdpController) return 0;
    return cdpController.pushState(getCdpStatePayload(extra), conversationId);
  }

  async function onBridgeMessage(payload) {
    if (!payload || typeof payload !== 'object') return;
    const { action, requestId, password, durationMinutes } = payload;

    if (action === 'lock') {
      vault.lock();
      lastCardError = '';
      await pushCdpState();
      return;
    }

    if (action === 'dismiss-onboarding') {
      settings.onboardingDismissed = true;
      writeJsonAtomic(SETTINGS_FILE, settings);
      lastSettingsSig = getSettingsSig();
      await pushCdpState();
      return;
    }

    if (action === 'cancel') {
      if (pendingRequest && (!requestId || pendingRequest.requestId === requestId)) {
        lastCardError = '';
        lastCardErrorFor = '';
        const convId = pendingRequest.conversationId;
        resolvePendingWaiters({ ok: true, unlocked: false, cancelled: true, message: '用户取消了本次解密或保存确认' });
        await pushCdpState(convId);
      }
      return;
    }

    if (action === 'submit' || action === 'confirm-save') {
      if (!pendingRequest || (requestId && pendingRequest.requestId !== requestId)) return;
      const reqItem = pendingRequest;
      try {
        if (reqItem.mode === 'setup') {
          const initRes = vault.initializeVault({
            password,
            profile: reqItem.draft?.profile || {},
            markdown: reqItem.draft?.markdown || '',
            unlockMinutes: settings.unlockMinutes,
          });
          createdRecoveryKey = initRes.recoveryKey;
          lastCardError = '';
          lastCardErrorFor = '';
          const profileData = vault.readProfile();
          resolvePendingWaiters({
            ok: true,
            unlocked: true,
            initialized: true,
            saved: true,
            recoveryKeyShownToUser: true,
            ...profileData,
          });
          await pushCdpState(reqItem.conversationId, { createdRecoveryKey });
          createdRecoveryKey = '';
          return;
        }

        if (reqItem.mode === 'unlock') {
          vault.unlock(password, { durationMinutes: durationMinutes || settings.unlockMinutes });
        }

        // If this request also carried a draft to save after unlock/confirm:
        if (reqItem.draft) {
          const saved = vault.saveProfile({
            profile: reqItem.draft.profile,
            markdown: reqItem.draft.markdown,
            merge: reqItem.draft.merge !== false,
          });
          lastCardError = '';
          lastCardErrorFor = '';
          resolvePendingWaiters({ ok: true, unlocked: true, saved: true, ...saved });
          await pushCdpState(reqItem.conversationId);
          return;
        }

        lastCardError = '';
        lastCardErrorFor = '';
        const profileData = vault.readProfile();
        resolvePendingWaiters({ ok: true, unlocked: true, ...profileData });
        await pushCdpState(reqItem.conversationId);
      } catch (err) {
        lastCardError = err?.message || String(err);
        lastCardErrorFor = reqItem.requestId;
        await pushCdpState(reqItem.conversationId);
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${activePort}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    const uiCorsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-AGY-Bridge-Key, Authorization',
      'Access-Control-Allow-Private-Network': 'true',
    };

    if (req.method === 'OPTIONS' && pathname.startsWith('/api/ui/')) {
      res.writeHead(204, uiCorsHeaders);
      res.end();
      return;
    }

    try {
      if (pathname === '/health' && req.method === 'GET') {
        const vStatus = vault.getStatus();
        const memStats = memoryStore.getStats();
        sendJson(res, 200, {
          ok: true,
          service: PLUGIN_ID,
          version: VERSION,
          cdpPort: cdpController?.port || null,
          attachedPages: cdpController?.attachedPages || 0,
          vaultInitialized: vStatus.initialized,
          vaultUnlocked: vStatus.unlocked,
          memoryFiles: memStats.totalFiles,
        });
        return;
      }

      if (pathname === '/api/shutdown' && req.method === 'POST') {
        if (!safeEqual(req.headers.authorization, `Bearer ${internalToken}`)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }
        sendJson(res, 200, { ok: true });
        setImmediate(() => void shutdown());
        return;
      }

      // --- Internal MCP endpoints ---
      if (pathname.startsWith('/api/internal/')) {
        if (!safeEqual(req.headers.authorization, `Bearer ${internalToken}`)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }

        if (pathname === '/api/internal/vault/status' && req.method === 'GET') {
          sendJson(res, 200, { ok: true, status: vault.getStatus() });
          return;
        }

        if (pathname === '/api/internal/vault/lock' && req.method === 'POST') {
          vault.lock();
          await pushCdpState();
          sendJson(res, 200, { ok: true, status: vault.getStatus() });
          return;
        }

        if (pathname === '/api/internal/vault/export-asset' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const buf = vault.readAssetBuffer(body.assetName);
          const targetPath = path.resolve(String(body.targetPath || ''));
          if (!targetPath) throw new Error('targetPath 不能为空');
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, buf);
          sendJson(res, 200, { ok: true, exported: targetPath, sizeBytes: buf.length });
          return;
        }

        if (pathname === '/api/internal/vault/get-or-prompt' && req.method === 'POST') {
          const body = await readBodyJson(req);
          if (!vault.isInitialized()) {
            sendJson(res, 200, {
              ok: true,
              initialized: false,
              unlocked: false,
              hasLegacyVault: vault.hasLegacyVault(),
              message: '个人档案库尚未建档，请引导用户发来包含个人信息的文档，或去 AGY Dock 设置页导入旧版 vault.enc。',
            });
            return;
          }
          if (vault.isUnlocked()) {
            sendJson(res, 200, { ok: true, initialized: true, unlocked: true, ...vault.readProfile() });
            return;
          }

          const waitMs = Math.max(5000, Math.min(120000, Number(body.waitSeconds ?? settings.waitUnlockSeconds ?? 45) * 1000));
          const requestId = crypto.randomBytes(8).toString('hex');
          pendingRequest = {
            requestId,
            mode: 'unlock',
            reason: String(body.reason || 'AI 需要读取您的个人档案以完成当前任务'),
            previewText: '',
            draft: null,
            conversationId: String(body.conversationId || ''),
            waiters: [],
          };
          lastCardError = '';
          lastCardErrorFor = '';
          const delivered = await pushCdpState(pendingRequest.conversationId);
          if (delivered === 0) {
            pendingRequest = null;
            sendJson(res, 200, {
              ok: true,
              initialized: true,
              unlocked: false,
              cdpAttached: false,
              message: 'LOCKED: 个人档案当前已锁定，且未检测到活跃 Antigravity 界面窗口。请用户在 AGY Dock 插件设置页解锁后再试。',
            });
            return;
          }

          const outcome = await new Promise((resolve) => {
            const timer = setTimeout(() => {
              resolve({
                ok: true,
                initialized: true,
                unlocked: false,
                timedOut: true,
                message: 'LOCKED: 已在聊天界面下方弹出密码解锁卡片，请提示用户在卡片中输入密码解锁后再继续。',
              });
            }, waitMs);
            pendingRequest.waiters.push({ resolve, timer });
          });
          sendJson(res, 200, outcome);
          return;
        }

        if (pathname === '/api/internal/vault/upsert-or-prompt' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const draft = {
            profile: body.profile || {},
            markdown: body.markdown || '',
            merge: body.merge !== false,
          };

          if (vault.isInitialized() && vault.isUnlocked()) {
            const saved = vault.saveProfile(draft);
            sendJson(res, 200, { ok: true, initialized: true, unlocked: true, saved: true, ...saved });
            return;
          }

          const waitMs = Math.max(5000, Math.min(120000, Number(body.waitSeconds ?? 60) * 1000));
          const requestId = crypto.randomBytes(8).toString('hex');
          pendingRequest = {
            requestId,
            mode: vault.isInitialized() ? 'unlock' : 'setup',
            reason: String(body.reason || (vault.isInitialized() ? '解锁金库以保存 AI 整理的个人档案更新' : '设置金库密码并将 AI 整理的个人档案加密保存')),
            previewText: formatDraftPreview(draft.profile),
            draft,
            conversationId: String(body.conversationId || ''),
            waiters: [],
          };
          lastCardError = '';
          lastCardErrorFor = '';
          const delivered = await pushCdpState(pendingRequest.conversationId);
          if (delivered === 0) {
            pendingRequest = null;
            sendJson(res, 200, {
              ok: true,
              unlocked: false,
              saved: false,
              message: '未检测到活跃 Antigravity 窗口，请让用户在 AGY Dock 插件设置页创建或解锁档案后再保存。',
            });
            return;
          }

          const outcome = await new Promise((resolve) => {
            const timer = setTimeout(() => {
              resolve({
                ok: true,
                unlocked: false,
                saved: false,
                timedOut: true,
                message: '已在聊天界面弹出密码/设密确认卡片，请提示用户在卡片中完成输入与确认。',
              });
            }, waitMs);
            pendingRequest.waiters.push({ resolve, timer });
          });
          sendJson(res, 200, outcome);
          return;
        }

        sendJson(res, 404, { ok: false, error: 'Unknown internal endpoint' });
        return;
      }

      // --- Settings UI endpoints ---
      if (pathname.startsWith('/api/ui/')) {
        if (!safeEqual(req.headers['x-agy-bridge-key'], settings.localBridgeKey)) {
          sendJson(res, 403, { ok: false, error: '本地连接密钥校验失败，请刷新插件设置页' }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/overview' && req.method === 'GET') {
          sendJson(res, 200, {
            ok: true,
            version: VERSION,
            dataDir,
            nativeDir,
            cdpPort: cdpController?.port || null,
            attachedPages: cdpController?.attachedPages || 0,
            vault: vault.getStatus(),
            memoryStats: memoryStore.getStats(),
          }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/init' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const result = vault.initializeVault({
            password: body.password,
            profile: body.profile || {},
            markdown: body.markdown || '',
            unlockMinutes: settings.unlockMinutes,
          });
          await pushCdpState();
          sendJson(res, 200, result, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/import-legacy' && req.method === 'POST') {
          const body = await readBodyJson(req);
          let result;
          if (body.fileBase64) {
            const tmpPath = path.join(dataDir, `legacy-import-${process.pid}.enc`);
            fs.mkdirSync(dataDir, { recursive: true });
            fs.writeFileSync(tmpPath, Buffer.from(body.fileBase64, 'base64'));
            try {
              result = vault.importLegacyVault({
                legacyPath: tmpPath,
                legacyPassword: body.legacyPassword,
                newPassword: body.newPassword,
                unlockMinutes: settings.unlockMinutes,
              });
            } finally {
              removeQuiet(tmpPath);
            }
          } else {
            result = vault.importLegacyVault({
              legacyPassword: body.legacyPassword,
              newPassword: body.newPassword,
              unlockMinutes: settings.unlockMinutes,
            });
          }
          await pushCdpState();
          sendJson(res, 200, result, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/unlock' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const status = vault.unlock(body.password, { durationMinutes: body.durationMinutes || settings.unlockMinutes });
          await pushCdpState();
          sendJson(res, 200, { ok: true, status }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/lock' && req.method === 'POST') {
          vault.lock();
          await pushCdpState();
          sendJson(res, 200, { ok: true, status: vault.getStatus() }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/profile' && req.method === 'GET') {
          sendJson(res, 200, { ok: true, ...vault.readProfile() }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/profile' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const updated = vault.saveProfile({
            profile: body.profile || {},
            markdown: body.markdown || '',
            merge: Boolean(body.merge),
          });
          sendJson(res, 200, { ok: true, ...updated }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/asset' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const cleanName = path.basename(String(body.name || 'asset.bin'));
          const b64 = String(body.base64 || '').replace(/^data:[^;]+;base64,/, '');
          const updated = vault.saveProfile({
            profile: vault.readProfile().profile,
            assets: { [cleanName]: b64 },
            merge: true,
          });
          sendJson(res, 200, { ok: true, ...updated }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/asset/delete' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const updated = vault.deleteAsset(body.name);
          sendJson(res, 200, { ok: true, ...updated }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/password/change' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.changePassword(body);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/recovery/regenerate' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.regenerateRecoveryKey(body);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/totp/begin' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.beginTotpSetup(body);
          sendJson(res, 200, { ok: true, ...out }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/totp/confirm' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.confirmTotpSetup(body);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/totp/policy' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.updateTotpResetPolicy(body);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/totp/disable' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.disableTotp(body);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/reset-with-recovery' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.resetPasswordWithRecovery(body);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/destroy-reset' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = vault.destroyAndResetVault(body);
          await pushCdpState();
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/vault/export-encrypted' && req.method === 'GET') {
          const base64 = vault.exportEncryptedBackupBase64();
          sendJson(res, 200, { ok: true, filename: 'vault.agv3', base64 }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/cdp/preview-card' && req.method === 'POST') {
          if (!vault.isInitialized()) {
            throw new Error('请先在设置页或通过 AI 创建个人档案后，再测试弹窗解锁');
          }
          if (vault.isUnlocked()) vault.lock();
          pendingRequest = {
            requestId: crypto.randomBytes(8).toString('hex'),
            mode: 'unlock',
            reason: '预览测试：在聊天消息下方输入密码，体验纯内存解锁流程',
            previewText: '',
            draft: null,
            conversationId: '',
            waiters: [],
          };
          lastCardError = '';
          const delivered = await pushCdpState();
          sendJson(res, 200, { ok: true, delivered }, uiCorsHeaders);
          return;
        }

        // --- Memories UI endpoints ---
        if (pathname === '/api/ui/memories/list' && req.method === 'GET') {
          sendJson(res, 200, { ok: true, stats: memoryStore.getStats(), files: memoryStore.listFiles() }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/memories/search' && req.method === 'GET') {
          const q = reqUrl.searchParams.get('q') || '';
          sendJson(res, 200, { ok: true, hits: memoryStore.search(q, { limit: 30 }) }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/memories/read' && req.method === 'GET') {
          const relPath = reqUrl.searchParams.get('path') || '';
          sendJson(res, 200, { ok: true, file: memoryStore.readFile(relPath) }, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/memories/write' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = memoryStore.writeFile(body.relPath, body.content);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/memories/note' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = memoryStore.createNote({ title: body.title, content: body.content });
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        if (pathname === '/api/ui/memories/delete' && req.method === 'POST') {
          const body = await readBodyJson(req);
          const out = memoryStore.deleteFile(body.relPath);
          sendJson(res, 200, out, uiCorsHeaders);
          return;
        }

        sendJson(res, 404, { ok: false, error: 'Unknown UI endpoint' }, uiCorsHeaders);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const headers = pathname.startsWith('/api/ui/') ? uiCorsHeaders : {};
      sendJson(res, 400, { ok: false, error: err?.message || String(err) }, headers);
    }
  });

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(activePort, '127.0.0.1', resolve);
    });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      const existing = await getJson(activePort, '/health', 1000);
      if (existing && existing.service === PLUGIN_ID) {
        log('INFO', `Service already listening on 127.0.0.1:${activePort}; exiting cleanly.`);
        return;
      }
    }
    throw err;
  }

  let stopping = false;
  let pollTimer = null;
  let settingsTimer = null;

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(pollTimer);
    clearInterval(settingsTimer);
    resolvePendingWaiters({ ok: false, unlocked: false, error: '插件已停止' });
    vault.lock();
    if (cdpController) await cdpController.shutdown();
    try { cleanupNativeAgyBundle({ nativeDir }); } catch {}
    removeQuiet(PID_FILE);
    removeQuiet(runtimeDaemonFile);
    try { server.close(); server.closeAllConnections(); } catch {}
    log('INFO', 'Stopped cleanly.');
  }

  writeJsonAtomic(PID_FILE, { pid: process.pid, port: activePort, internalToken });
  writeJsonAtomic(runtimeDaemonFile, { pid: process.pid, port: activePort, internalToken });
  syncNativeAgyBundle({ pluginRoot: PLUGIN_ROOT, nativeDir, dataDir, settings, version: VERSION });
  lastSettingsSig = getSettingsSig();

  cdpController = new CdpController({
    buildScript: (state) => buildInjectedCardScript(state),
    getStatePayload: () => getCdpStatePayload(),
    onBridgeMessage,
    log: (msg) => log('INFO', msg),
    onHostGone: () => void shutdown(),
    requestedPort: parseCdpPortArg(),
  });

  pollTimer = setInterval(() => void cdpController.poll(), 5000);
  void cdpController.poll();

  settingsTimer = setInterval(() => {
    const curSig = getSettingsSig();
    if (curSig !== lastSettingsSig) {
      lastSettingsSig = curSig;
      settings = loadOrEnsureSettings(SETTINGS_FILE);
      vault.defaultUnlockMinutes = settings.unlockMinutes;
      syncNativeAgyBundle({ pluginRoot: PLUGIN_ROOT, nativeDir, dataDir, settings, version: VERSION });
      void pushCdpState();
      log('INFO', 'Hot-reloaded settings.json');
    } else if (vault._dek && !vault.isUnlocked()) {
      // Auto-expiry cleanup -> notify CDP pill to disappear
      void pushCdpState();
    }
  }, 2000);

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
  log('INFO', `Listening on 127.0.0.1:${activePort} (dataDir=${dataDir})`);
}

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--stop')) {
      await handleStopCommand();
    } else if (process.argv.includes('--status')) {
      await handleStatusCommand();
    } else {
      await startDaemon();
    }
  })().catch((err) => {
    log('ERROR', err?.message || String(err));
    process.exitCode = 1;
  });
}

module.exports = {
  loadOrEnsureSettings,
  normalizeSettings,
  formatDraftPreview,
  DEFAULT_SETTINGS,
};
