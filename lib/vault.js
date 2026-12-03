'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { readZipBuffer } = require('./zip');
const { generateTotpSecret, verifyTotp, buildOtpAuthUri } = require('./totp');

const MAGIC_AGV3 = Buffer.from('AGV3', 'ascii');
const MAGIC_AGV2 = Buffer.from('AGV2', 'ascii');
const AGV2_PBKDF2_ITERATIONS = 600000;
const DEFAULT_UNLOCK_MINUTES = 15;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;

function zeroize(buf) {
  if (!buf) return;
  if (Buffer.isBuffer(buf) || buf instanceof Uint8Array) {
    try { crypto.randomFillSync(buf); } catch {}
    buf.fill(0);
  }
}

function writeAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function defaultKdfSpec() {
  if (typeof crypto.argon2Sync === 'function') {
    return { alg: 'argon2id', memory: 65536, passes: 3, parallelism: 1 };
  }
  return { alg: 'scrypt', N: 65536, r: 8, p: 1 };
}

function deriveKeyWithSpec(secretStr, saltBuf, spec) {
  const secretBuf = Buffer.from(String(secretStr || ''), 'utf8');
  try {
    if (spec.alg === 'argon2id') {
      if (typeof crypto.argon2Sync !== 'function') {
        throw new Error('Current Node.js runtime lacks Argon2id support');
      }
      return crypto.argon2Sync('argon2id', {
        message: secretBuf,
        nonce: saltBuf,
        memory: Number(spec.memory || 65536),
        passes: Number(spec.passes || 3),
        parallelism: Number(spec.parallelism || 1),
        tagLength: 32,
      });
    }
    if (spec.alg === 'scrypt') {
      return crypto.scryptSync(secretBuf, saltBuf, 32, {
        N: Number(spec.N || 65536),
        r: Number(spec.r || 8),
        p: Number(spec.p || 1),
        maxmem: 128 * 1024 * 1024,
      });
    }
    throw new Error(`Unsupported KDF algorithm: ${spec.alg}`);
  } finally {
    zeroize(secretBuf);
  }
}

function gcmEncrypt(key, plaintextBuf, aadBuf = null) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aadBuf) cipher.setAAD(aadBuf);
  const enc = Buffer.concat([cipher.update(plaintextBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv, enc, tag };
}

function gcmDecrypt(key, ivBuf, encBuf, tagBuf, aadBuf = null) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, ivBuf);
  if (aadBuf) decipher.setAAD(aadBuf);
  decipher.setAuthTag(tagBuf);
  return Buffer.concat([decipher.update(encBuf), decipher.final()]);
}

function formatRecoveryKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(24);
  let out = 'AGY3';
  for (let i = 0; i < 24; i += 1) {
    if (i % 4 === 0) out += '-';
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function normalizeRecoveryKey(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeProfileObject(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const basic = src.basic && typeof src.basic === 'object' ? { ...src.basic } : {};
  const contact = src.contact && typeof src.contact === 'object' ? { ...src.contact } : {};
  const education = Array.isArray(src.education) ? src.education : [];
  const experience = Array.isArray(src.experience) ? src.experience : [];
  const awards = Array.isArray(src.awards) ? src.awards : [];
  const custom = src.custom && typeof src.custom === 'object' ? { ...src.custom } : {};
  return {
    ...src,
    basic,
    contact,
    education,
    experience,
    awards,
    custom,
    bio: typeof src.bio === 'string' ? src.bio : '',
  };
}

function renderProfileMarkdown(profile) {
  const p = normalizeProfileObject(profile);
  const lines = ['# 个人档案', ''];
  const appendSection = (title, obj) => {
    const entries = Object.entries(obj || {}).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
    if (!entries.length) return;
    lines.push(`## ${title}`, '');
    for (const [k, v] of entries) {
      lines.push(`- **${k}**：${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
    }
    lines.push('');
  };
  appendSection('基础信息', p.basic);
  appendSection('联系方式', p.contact);
  if (p.education.length) {
    lines.push('## 教育背景', '');
    for (const item of p.education) {
      if (typeof item === 'string') lines.push(`- ${item}`);
      else lines.push(`- ${[item.period, item.school, item.major, item.degree, item.gpa ? `GPA ${item.gpa}` : ''].filter(Boolean).join(' · ')}`);
    }
    lines.push('');
  }
  if (p.experience.length) {
    lines.push('## 经历与项目', '');
    for (const item of p.experience) {
      if (typeof item === 'string') lines.push(`- ${item}`);
      else lines.push(`- ${[item.period, item.org, item.role, item.summary].filter(Boolean).join(' · ')}`);
    }
    lines.push('');
  }
  if (p.awards.length) {
    lines.push('## 荣誉与奖项', '');
    for (const item of p.awards) {
      if (typeof item === 'string') lines.push(`- ${item}`);
      else lines.push(`- ${[item.date, item.title, item.issuer].filter(Boolean).join(' · ')}`);
    }
    lines.push('');
  }
  appendSection('补充字段', p.custom);
  if (p.bio.trim()) {
    lines.push('## 个人简介与备注', '', p.bio.trim(), '');
  }
  return lines.join('\n');
}

function wrapDekSlot(secretStr, dek) {
  const kdf = defaultKdfSpec();
  const salt = crypto.randomBytes(16);
  const kek = deriveKeyWithSpec(secretStr, salt, kdf);
  try {
    const { iv, enc, tag } = gcmEncrypt(kek, dek);
    return {
      kdf,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      wrappedDek: enc.toString('base64'),
      tag: tag.toString('base64'),
    };
  } finally {
    zeroize(kek);
  }
}

function unwrapDekSlot(secretStr, slot) {
  if (!slot || !slot.kdf || !slot.salt || !slot.iv || !slot.wrappedDek || !slot.tag) {
    throw new Error('密钥槽位信息缺失，无法校验');
  }
  const salt = Buffer.from(slot.salt, 'base64');
  const iv = Buffer.from(slot.iv, 'base64');
  const wrappedDek = Buffer.from(slot.wrappedDek, 'base64');
  const tag = Buffer.from(slot.tag, 'base64');
  const kek = deriveKeyWithSpec(secretStr, salt, slot.kdf);
  try {
    return gcmDecrypt(kek, iv, wrappedDek, tag);
  } catch {
    throw new Error('密码或密钥不正确，校验未通过');
  } finally {
    zeroize(kek);
  }
}

function packAgv3(headerObj, dek, payloadObj) {
  const bodyJson = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const compressed = zlib.gzipSync(bodyJson, { level: 6 });
  zeroize(bodyJson);
  try {
    // Build header without payload iv/tag first? No: encrypt compressed first, put iv/tag in header, THEN serialize header?
    // Wait: we want header AS AAD! So we pre-generate payloadIv, serialize header with payloadIv (and without tag, or put tag in separate 16B trailer!).
    // Keeping tag in a fixed 16-byte trailer right after header lets headerBytes serve as strict AAD!
    const payloadIv = crypto.randomBytes(12);
    const finalHeader = {
      ...headerObj,
      payloadIv: payloadIv.toString('base64'),
    };
    const headerBuf = Buffer.from(JSON.stringify(finalHeader), 'utf8');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(headerBuf.length, 0);

    const cipher = crypto.createCipheriv('aes-256-gcm', dek, payloadIv);
    cipher.setAAD(headerBuf);
    const encPayload = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const tagBuf = cipher.getAuthTag(); // 16 bytes
    return Buffer.concat([MAGIC_AGV3, lenBuf, headerBuf, tagBuf, encPayload]);
  } finally {
    zeroize(compressed);
  }
}

function parseAgv3(vaultBytes) {
  if (!Buffer.isBuffer(vaultBytes) || vaultBytes.length < 28 || !vaultBytes.subarray(0, 4).equals(MAGIC_AGV3)) {
    throw new Error('无效的 AGV3 个人档案密文格式');
  }
  const headerLen = vaultBytes.readUInt32BE(4);
  if (headerLen < 2 || 8 + headerLen + 16 > vaultBytes.length) {
    throw new Error('AGV3 头部长度异常');
  }
  const headerBuf = vaultBytes.subarray(8, 8 + headerLen);
  const header = JSON.parse(headerBuf.toString('utf8'));
  const tagBuf = vaultBytes.subarray(8 + headerLen, 8 + headerLen + 16);
  const encPayload = vaultBytes.subarray(8 + headerLen + 16);
  return { header, headerBuf, tagBuf, encPayload };
}

function decryptAgv3Payload(vaultBytes, dek) {
  const { header, headerBuf, tagBuf, encPayload } = parseAgv3(vaultBytes);
  const payloadIv = Buffer.from(header.payloadIv, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', dek, payloadIv);
  decipher.setAAD(headerBuf);
  decipher.setAuthTag(tagBuf);
  const compressed = Buffer.concat([decipher.update(encPayload), decipher.final()]);
  try {
    const jsonBuf = zlib.gunzipSync(compressed);
    try {
      return JSON.parse(jsonBuf.toString('utf8'));
    } finally {
      zeroize(jsonBuf);
    }
  } finally {
    zeroize(compressed);
  }
}

/**
 * Decrypt legacy AGV2 vault.enc (PBKDF2-HMAC-SHA256 600k + AES-256-GCM + inner ZIP).
 */
function importAgv2Bytes(vaultBytes, secret) {
  if (!Buffer.isBuffer(vaultBytes) || vaultBytes.length < 220 || !vaultBytes.subarray(0, 4).equals(MAGIC_AGV2)) {
    throw new Error('不是有效的旧版 AGV2 (vault.enc) 文件');
  }
  const saltMaster = vaultBytes.subarray(4, 36);
  const nonceMaster = vaultBytes.subarray(36, 48);
  const encKeyMaster = vaultBytes.subarray(48, 96); // 32 + 16
  const saltRec = vaultBytes.subarray(96, 128);
  const nonceRec = vaultBytes.subarray(128, 140);
  const encKeyRec = vaultBytes.subarray(140, 188);
  const noncePayload = vaultBytes.subarray(188, 200);
  const encPayload = vaultBytes.subarray(200);

  let payloadKey = null;
  try {
    const km = crypto.pbkdf2Sync(String(secret), saltMaster, AGV2_PBKDF2_ITERATIONS, 32, 'sha256');
    try {
      payloadKey = gcmDecrypt(km, nonceMaster, encKeyMaster.subarray(0, 32), encKeyMaster.subarray(32));
    } finally {
      zeroize(km);
    }
  } catch {}

  if (!payloadKey) {
    try {
      const cleanRec = String(secret || '').replace(/-/g, '').trim().toUpperCase();
      const kr = crypto.pbkdf2Sync(cleanRec, saltRec, AGV2_PBKDF2_ITERATIONS, 32, 'sha256');
      try {
        payloadKey = gcmDecrypt(kr, nonceRec, encKeyRec.subarray(0, 32), encKeyRec.subarray(32));
      } finally {
        zeroize(kr);
      }
    } catch {}
  }

  if (!payloadKey) {
    throw new Error('旧版档案密码或恢复密钥不正确');
  }

  let zipBytes;
  try {
    zipBytes = gcmDecrypt(
      payloadKey,
      noncePayload,
      encPayload.subarray(0, encPayload.length - 16),
      encPayload.subarray(encPayload.length - 16),
    );
  } finally {
    zeroize(payloadKey);
  }

  const entries = readZipBuffer(zipBytes);
  zeroize(zipBytes);

  let profileJson = {};
  if (entries.has('profile.json')) {
    try {
      profileJson = JSON.parse(entries.get('profile.json').toString('utf8'));
    } catch {}
  }
  const profileMd = entries.has('profile.md')
    ? entries.get('profile.md').toString('utf8')
    : renderProfileMarkdown(profileJson);

  const assets = {};
  for (const [name, buf] of entries.entries()) {
    if (name === 'profile.json' || name === 'profile.md') continue;
    assets[name] = buf.toString('base64');
    zeroize(buf);
  }

  return {
    profile: normalizeProfileObject(profileJson),
    markdown: profileMd,
    assets,
  };
}

class ProfileVaultService {
  constructor({ dataDir, legacyVaultPath = null, defaultUnlockMinutes = DEFAULT_UNLOCK_MINUTES } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.vaultPath = path.join(this.dataDir, 'vault.agv3');
    this.quickResetPath = path.join(this.dataDir, 'totp-recovery.dat');
    this.deviceAnchorPath = path.join(this.dataDir, 'device-anchor.key');
    this.legacyVaultPath = legacyVaultPath || path.join(os.homedir(), '.gemini', 'config', 'skills', 'user-profile', 'references', 'vault.enc');
    this.defaultUnlockMinutes = defaultUnlockMinutes;

    // Pure-RAM session state (zero disk session!)
    this._dek = null;
    this._unlockedAt = 0;
    this._expiresAt = 0;
    this._failedAttempts = 0;
    this._cooldownUntil = 0;
    this._totpFailedAttempts = 0;
    this._totpCooldownUntil = 0;
  }

  isInitialized() {
    return fs.existsSync(this.vaultPath);
  }

  hasLegacyVault() {
    return Boolean(this.legacyVaultPath && fs.existsSync(this.legacyVaultPath));
  }

  readHeaderMeta() {
    if (!this.isInitialized()) return null;
    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    return header;
  }

  isUnlocked() {
    if (!this._dek) return false;
    if (this._expiresAt > 0 && Date.now() >= this._expiresAt) {
      this.lock();
      return false;
    }
    return true;
  }

  getStatus() {
    const initialized = this.isInitialized();
    const unlocked = this.isUnlocked();
    let header = null;
    if (initialized) {
      try { header = this.readHeaderMeta(); } catch {}
    }
    const now = Date.now();
    return {
      format: 'AGV3',
      kdf: header?.slots?.password?.kdf?.alg || (typeof crypto.argon2Sync === 'function' ? 'argon2id' : 'scrypt'),
      cipher: 'AES-256-GCM',
      initialized,
      unlocked,
      hasTotp: Boolean(header?.hasTotp),
      allowTotpOnlyReset: Boolean(header?.allowTotpOnlyReset),
      hasLegacyVault: this.hasLegacyVault(),
      legacyVaultPath: this.hasLegacyVault() ? this.legacyVaultPath : null,
      unlockedAt: unlocked ? this._unlockedAt : 0,
      expiresAt: unlocked ? this._expiresAt : 0,
      remainingSeconds: unlocked ? Math.max(0, Math.ceil((this._expiresAt - now) / 1000)) : 0,
      cooldownSeconds: now < this._cooldownUntil ? Math.ceil((this._cooldownUntil - now) / 1000) : 0,
      vaultPath: this.vaultPath,
    };
  }

  lock() {
    if (this._dek) {
      zeroize(this._dek);
      this._dek = null;
    }
    this._unlockedAt = 0;
    this._expiresAt = 0;
  }

  _checkCooldown() {
    const now = Date.now();
    if (now < this._cooldownUntil) {
      const sec = Math.ceil((this._cooldownUntil - now) / 1000);
      throw new Error(`尝试次数过多，请 ${sec} 秒后再试`);
    }
  }

  _recordFailure() {
    this._failedAttempts += 1;
    if (this._failedAttempts >= MAX_FAILED_ATTEMPTS) {
      this._cooldownUntil = Date.now() + LOCKOUT_MS;
      this._failedAttempts = 0;
    }
  }

  _resetFailures() {
    this._failedAttempts = 0;
    this._cooldownUntil = 0;
  }

  _getDeviceAnchorKey() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    let machineSalt;
    if (fs.existsSync(this.deviceAnchorPath)) {
      machineSalt = fs.readFileSync(this.deviceAnchorPath);
    } else {
      machineSalt = crypto.randomBytes(32);
      writeAtomic(this.deviceAnchorPath, machineSalt);
    }
    const info = Buffer.from(`${os.hostname()}|${os.userInfo().username}|agy-profile-v3`, 'utf8');
    return Buffer.from(crypto.hkdfSync('sha256', machineSalt, Buffer.from('AGY_TOTP_ANCHOR'), info, 32));
  }

  _writeQuickResetEnvelope(dek, totpSecret) {
    const anchor = this._getDeviceAnchorKey();
    try {
      const kdf = defaultKdfSpec();
      const salt = crypto.randomBytes(16);
      const totpKek = deriveKeyWithSpec(`${totpSecret}:${anchor.toString('hex')}`, salt, kdf);
      try {
        const dekWrap = gcmEncrypt(totpKek, dek);
        const secretWrap = gcmEncrypt(anchor, Buffer.from(totpSecret, 'utf8'));
        const blob = {
          version: 1,
          kdf,
          salt: salt.toString('base64'),
          secretIv: secretWrap.iv.toString('base64'),
          secretEnc: secretWrap.enc.toString('base64'),
          secretTag: secretWrap.tag.toString('base64'),
          dekIv: dekWrap.iv.toString('base64'),
          dekEnc: dekWrap.enc.toString('base64'),
          dekTag: dekWrap.tag.toString('base64'),
        };
        writeAtomic(this.quickResetPath, Buffer.from(JSON.stringify(blob, null, 2), 'utf8'));
      } finally {
        zeroize(totpKek);
      }
    } finally {
      zeroize(anchor);
    }
  }

  _removeQuickResetEnvelope() {
    try {
      if (fs.existsSync(this.quickResetPath)) {
        const len = fs.statSync(this.quickResetPath).size;
        if (len > 0) fs.writeFileSync(this.quickResetPath, crypto.randomBytes(len));
        fs.unlinkSync(this.quickResetPath);
      }
    } catch {}
  }

  _saveWithDek(dek, payload, existingHeader = null, { passwordSlot = null, recoverySlot = null, hasTotp, allowTotpOnlyReset } = {}) {
    const nowIso = new Date().toISOString();
    const header = {
      version: 3,
      cipher: 'aes-256-gcm',
      createdAt: existingHeader?.createdAt || nowIso,
      updatedAt: nowIso,
      hasTotp: hasTotp !== undefined ? Boolean(hasTotp) : Boolean(payload.totpSecret),
      allowTotpOnlyReset: allowTotpOnlyReset !== undefined ? Boolean(allowTotpOnlyReset) : Boolean(existingHeader?.allowTotpOnlyReset),
      slots: {
        password: passwordSlot || existingHeader?.slots?.password,
        recovery: recoverySlot || existingHeader?.slots?.recovery,
      },
    };
    const fileBuf = packAgv3(header, dek, payload);
    writeAtomic(this.vaultPath, fileBuf);
    if (header.hasTotp && header.allowTotpOnlyReset && payload.totpSecret) {
      this._writeQuickResetEnvelope(dek, payload.totpSecret);
    } else {
      this._removeQuickResetEnvelope();
    }
  }

  /**
   * Initialize a brand-new AGV3 vault. Keeps DEK unlocked in RAM for convenience.
   */
  initializeVault({ password, profile = {}, markdown = '', assets = {}, unlockMinutes = this.defaultUnlockMinutes }) {
    if (this.isInitialized()) throw new Error('个人档案金库已存在，请直接解锁或重置');
    const pwd = String(password || '');
    if (pwd.length < 4) throw new Error('密码长度至少需要 4 位');

    const recoveryKey = formatRecoveryKey();
    const dek = crypto.randomBytes(32);
    const normalizedProfile = normalizeProfileObject(profile);
    const finalMd = markdown && markdown.trim() ? markdown : renderProfileMarkdown(normalizedProfile);

    const payload = {
      profile: normalizedProfile,
      markdown: finalMd,
      assets: assets && typeof assets === 'object' ? assets : {},
      totpSecret: null,
    };

    const passwordSlot = wrapDekSlot(pwd, dek);
    const recoverySlot = wrapDekSlot(normalizeRecoveryKey(recoveryKey), dek);
    this._saveWithDek(dek, payload, null, {
      passwordSlot,
      recoverySlot,
      hasTotp: false,
      allowTotpOnlyReset: false,
    });

    this.lock();
    this._dek = dek;
    this._unlockedAt = Date.now();
    this._expiresAt = this._unlockedAt + Math.max(1, Number(unlockMinutes || this.defaultUnlockMinutes)) * 60 * 1000;
    return { ok: true, recoveryKey, status: this.getStatus() };
  }

  importLegacyVault({ legacyPath = this.legacyVaultPath, legacyPassword, newPassword = '', unlockMinutes = this.defaultUnlockMinutes }) {
    if (!legacyPath || !fs.existsSync(legacyPath)) {
      throw new Error('未找到旧版个人档案文件 (vault.enc)');
    }
    const rawBytes = fs.readFileSync(legacyPath);
    const imported = importAgv2Bytes(rawBytes, legacyPassword);
    const finalPwd = String(newPassword || legacyPassword || '');
    if (finalPwd.length < 4) throw new Error('密码长度至少需要 4 位');

    if (this.isInitialized()) {
      throw new Error('当前插件内已存在新版档案库，请先解锁后合并，或在安全设置中重置后再导入');
    }
    return this.initializeVault({
      password: finalPwd,
      profile: imported.profile,
      markdown: imported.markdown,
      assets: imported.assets,
      unlockMinutes,
    });
  }

  unlock(secret, { durationMinutes = this.defaultUnlockMinutes } = {}) {
    if (!this.isInitialized()) throw new Error('尚未创建个人档案金库');
    this._checkCooldown();

    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const pwd = String(secret || '');
    let dek = null;

    try {
      dek = unwrapDekSlot(pwd, header.slots.password);
    } catch {}

    if (!dek) {
      try {
        dek = unwrapDekSlot(normalizeRecoveryKey(pwd), header.slots.recovery);
      } catch {}
    }

    if (!dek) {
      this._recordFailure();
      throw new Error('密码或恢复密钥错误');
    }

    // Verify payload tag integrity before activating session
    try {
      const payload = decryptAgv3Payload(raw, dek);
      zeroize(Buffer.from(JSON.stringify(payload)));
    } catch {
      zeroize(dek);
      this._recordFailure();
      throw new Error('档案校验失败，密钥不匹配');
    }

    this._resetFailures();
    this.lock();
    this._dek = dek;
    this._unlockedAt = Date.now();
    this._expiresAt = this._unlockedAt + Math.max(1, Number(durationMinutes || this.defaultUnlockMinutes)) * 60 * 1000;
    return this.getStatus();
  }

  _requireUnlockedPayload() {
    if (!this.isUnlocked()) throw new Error('LOCKED: 个人档案处于加密锁定状态，请先输入密码解锁');
    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const payload = decryptAgv3Payload(raw, this._dek);
    return { header, payload };
  }

  readProfile({ includeAssetsMeta = true } = {}) {
    const { payload } = this._requireUnlockedPayload();
    const assetsMeta = {};
    if (includeAssetsMeta && payload.assets && typeof payload.assets === 'object') {
      for (const [k, v] of Object.entries(payload.assets)) {
        assetsMeta[k] = { sizeBytes: Buffer.from(String(v || ''), 'base64').length };
      }
    }
    return {
      profile: normalizeProfileObject(payload.profile),
      markdown: payload.markdown || renderProfileMarkdown(payload.profile),
      assets: Object.keys(assetsMeta),
      assetsMeta,
    };
  }

  readAssetBuffer(assetName) {
    const { payload } = this._requireUnlockedPayload();
    const clean = path.basename(String(assetName || ''));
    const b64 = payload.assets?.[clean];
    if (!b64) throw new Error(`档案中不存在附件：${clean}`);
    return Buffer.from(b64, 'base64');
  }

  saveProfile({ profile, markdown, assets, merge = false }) {
    const { header, payload } = this._requireUnlockedPayload();
    let nextProfile;
    if (merge) {
      const cur = normalizeProfileObject(payload.profile);
      const inc = normalizeProfileObject(profile);
      nextProfile = {
        ...cur,
        ...inc,
        basic: { ...cur.basic, ...inc.basic },
        contact: { ...cur.contact, ...inc.contact },
        custom: { ...cur.custom, ...inc.custom },
        education: inc.education.length ? inc.education : cur.education,
        experience: inc.experience.length ? inc.experience : cur.experience,
        awards: inc.awards.length ? inc.awards : cur.awards,
        bio: inc.bio || cur.bio,
      };
    } else {
      nextProfile = normalizeProfileObject(profile);
    }

    const nextPayload = {
      ...payload,
      profile: nextProfile,
      markdown: typeof markdown === 'string' && markdown.trim() ? markdown : renderProfileMarkdown(nextProfile),
      assets: assets && typeof assets === 'object' ? { ...(payload.assets || {}), ...assets } : (payload.assets || {}),
    };

    this._saveWithDek(this._dek, nextPayload, header);
    return this.readProfile();
  }

  deleteAsset(assetName) {
    const { header, payload } = this._requireUnlockedPayload();
    const clean = path.basename(String(assetName || ''));
    const nextAssets = { ...(payload.assets || {}) };
    delete nextAssets[clean];
    this._saveWithDek(this._dek, { ...payload, assets: nextAssets }, header);
    return this.readProfile();
  }

  _resolveAuthorizedDek(password, header) {
    const pwd = String(password || '');
    if (pwd) {
      return unwrapDekSlot(pwd, header.slots.password);
    }
    if (this.isUnlocked() && this._dek) {
      return Buffer.from(this._dek);
    }
    throw new Error('请先输入当前主密码（或先在个人档案页解锁）');
  }

  changePassword({ oldPassword, newPassword, totpCode = '' }) {
    if (!this.isInitialized()) throw new Error('尚未创建个人档案');
    this._checkCooldown();
    const oldPwd = String(oldPassword || '');
    if (!oldPwd) throw new Error('请输入当前原密码');
    const newPwd = String(newPassword || '');
    if (newPwd.length < 4) throw new Error('新密码长度至少需要 4 位');

    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    let dek;
    try {
      dek = unwrapDekSlot(oldPwd, header.slots.password);
    } catch (err) {
      this._recordFailure();
      throw new Error('原密码不正确，请检查后重试');
    }
    try {
      const payload = decryptAgv3Payload(raw, dek);
      if (header.hasTotp && payload.totpSecret) {
        if (!verifyTotp(payload.totpSecret, totpCode)) {
          throw new Error('手机验证器 6 位动态码错误');
        }
      }
      const nextPasswordSlot = wrapDekSlot(newPwd, dek);
      this._saveWithDek(dek, payload, header, { passwordSlot: nextPasswordSlot });
      this._resetFailures();
      return { ok: true };
    } catch (err) {
      this._recordFailure();
      throw err;
    } finally {
      zeroize(dek);
    }
  }

  regenerateRecoveryKey({ password = '' }) {
    if (!this.isInitialized()) throw new Error('尚未创建个人档案');
    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const dek = this._resolveAuthorizedDek(password, header);
    try {
      const payload = decryptAgv3Payload(raw, dek);
      const newRecovery = formatRecoveryKey();
      const recoverySlot = wrapDekSlot(normalizeRecoveryKey(newRecovery), dek);
      this._saveWithDek(dek, payload, header, { recoverySlot });
      return { ok: true, recoveryKey: newRecovery };
    } finally {
      zeroize(dek);
    }
  }

  beginTotpSetup({ password = '', accountName = 'HaoAn' }) {
    if (!this.isInitialized()) throw new Error('请先创建并设置个人档案主密码');
    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const dek = this._resolveAuthorizedDek(password, header);
    zeroize(dek);
    const secret = generateTotpSecret(20);
    return {
      secret,
      otpauthUri: buildOtpAuthUri({ secretBase32: secret, accountName, issuer: 'AGY-Profile-Vault' }),
    };
  }

  confirmTotpSetup({ password = '', secret, totpCode, allowTotpOnlyReset = false }) {
    if (!verifyTotp(secret, totpCode)) {
      throw new Error('验证码不匹配，请确认手机时间准确并重新输入 6 位动态码');
    }
    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const dek = this._resolveAuthorizedDek(password, header);
    try {
      const payload = decryptAgv3Payload(raw, dek);
      payload.totpSecret = secret;
      this._saveWithDek(dek, payload, header, {
        hasTotp: true,
        allowTotpOnlyReset: Boolean(allowTotpOnlyReset),
      });
      return { ok: true, status: this.getStatus() };
    } finally {
      zeroize(dek);
    }
  }

  updateTotpResetPolicy({ password = '', allowTotpOnlyReset }) {
    if (!this.isInitialized()) throw new Error('尚未创建个人档案');
    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const dek = this._resolveAuthorizedDek(password, header);
    try {
      const payload = decryptAgv3Payload(raw, dek);
      if (!payload.totpSecret) throw new Error('请先绑定手机身份验证器');
      this._saveWithDek(dek, payload, header, {
        hasTotp: true,
        allowTotpOnlyReset: Boolean(allowTotpOnlyReset),
      });
      return { ok: true, status: this.getStatus() };
    } finally {
      zeroize(dek);
    }
  }

  disableTotp({ password = '', totpCode }) {
    if (!this.isInitialized()) throw new Error('尚未创建个人档案');
    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const dek = this._resolveAuthorizedDek(password, header);
    try {
      const payload = decryptAgv3Payload(raw, dek);
      if (payload.totpSecret && !verifyTotp(payload.totpSecret, totpCode)) {
        throw new Error('手机验证器动态码错误');
      }
      payload.totpSecret = null;
      this._saveWithDek(dek, payload, header, {
        hasTotp: false,
        allowTotpOnlyReset: false,
      });
      return { ok: true, status: this.getStatus() };
    } finally {
      zeroize(dek);
    }
  }

  /**
   * Reset forgotten password:
   * - Method 1: Recovery Key (+ TOTP if bound)
   * - Method 2: TOTP-only recovery (when allowTotpOnlyReset was enabled)
   */
  resetPasswordWithRecovery({ recoveryKey = '', totpCode = '', newPassword }) {
    if (!this.isInitialized()) throw new Error('尚未创建个人档案');
    const newPwd = String(newPassword || '');
    if (newPwd.length < 4) throw new Error('新密码长度至少需要 4 位');

    const now = Date.now();
    if (now < this._totpCooldownUntil) {
      throw new Error(`找回尝试过于频繁，请 ${Math.ceil((this._totpCooldownUntil - now) / 1000)} 秒后再试`);
    }

    const raw = fs.readFileSync(this.vaultPath);
    const { header } = parseAgv3(raw);
    const cleanRec = normalizeRecoveryKey(recoveryKey);

    if (cleanRec) {
      let dek;
      try {
        dek = unwrapDekSlot(cleanRec, header.slots.recovery);
      } catch {
        this._totpFailedAttempts += 1;
        if (this._totpFailedAttempts >= MAX_FAILED_ATTEMPTS) {
          this._totpCooldownUntil = Date.now() + LOCKOUT_MS;
          this._totpFailedAttempts = 0;
        }
        throw new Error('恢复密钥不正确');
      }
      try {
        const payload = decryptAgv3Payload(raw, dek);
        if (header.hasTotp && payload.totpSecret && !verifyTotp(payload.totpSecret, totpCode)) {
          throw new Error('该金库已绑定手机身份验证器，请同时填写正确的 6 位动态码');
        }
        const nextPwdSlot = wrapDekSlot(newPwd, dek);
        this._saveWithDek(dek, payload, header, { passwordSlot: nextPwdSlot });
        this._totpFailedAttempts = 0;
        return { ok: true, method: 'recovery-key' };
      } finally {
        zeroize(dek);
      }
    }

    // Method 2: TOTP-only quick recovery if explicitly enabled
    if (!header.allowTotpOnlyReset || !fs.existsSync(this.quickResetPath)) {
      throw new Error('请填写恢复密钥；如需仅用验证器找回，需事先在设置页开启“允许仅凭验证器找回”');
    }
    const blob = readJsonSafe(this.quickResetPath);
    if (!blob) throw new Error('验证器找回凭证已损坏，请使用恢复密钥');

    const anchor = this._getDeviceAnchorKey();
    let totpSecretBuf = null;
    try {
      totpSecretBuf = gcmDecrypt(
        anchor,
        Buffer.from(blob.secretIv, 'base64'),
        Buffer.from(blob.secretEnc, 'base64'),
        Buffer.from(blob.secretTag, 'base64'),
      );
      const totpSecret = totpSecretBuf.toString('utf8');
      if (!verifyTotp(totpSecret, totpCode)) {
        this._totpFailedAttempts += 1;
        if (this._totpFailedAttempts >= MAX_FAILED_ATTEMPTS) {
          this._totpCooldownUntil = Date.now() + LOCKOUT_MS;
          this._totpFailedAttempts = 0;
        }
        throw new Error('手机验证器 6 位动态码错误');
      }
      const totpKek = deriveKeyWithSpec(`${totpSecret}:${anchor.toString('hex')}`, Buffer.from(blob.salt, 'base64'), blob.kdf);
      let dek = null;
      try {
        dek = gcmDecrypt(
          totpKek,
          Buffer.from(blob.dekIv, 'base64'),
          Buffer.from(blob.dekEnc, 'base64'),
          Buffer.from(blob.dekTag, 'base64'),
        );
        const payload = decryptAgv3Payload(raw, dek);
        const nextPwdSlot = wrapDekSlot(newPwd, dek);
        this._saveWithDek(dek, payload, header, { passwordSlot: nextPwdSlot });
        this._totpFailedAttempts = 0;
        return { ok: true, method: 'totp-only' };
      } finally {
        zeroize(totpKek);
        zeroize(dek);
      }
    } finally {
      zeroize(anchor);
      zeroize(totpSecretBuf);
    }
  }

  destroyAndResetVault({ confirmText }) {
    if (String(confirmText || '').trim() !== '确认清空旧档案') {
      throw new Error('请输入“确认清空旧档案”以确认销毁原有加密数据');
    }
    this.lock();
    this._removeQuickResetEnvelope();
    try {
      if (fs.existsSync(this.vaultPath)) {
        const len = fs.statSync(this.vaultPath).size;
        if (len > 0) fs.writeFileSync(this.vaultPath, crypto.randomBytes(len));
        fs.unlinkSync(this.vaultPath);
      }
    } catch {}
    return { ok: true, status: this.getStatus() };
  }

  exportEncryptedBackupBase64() {
    if (!this.isInitialized()) throw new Error('尚未创建个人档案');
    return fs.readFileSync(this.vaultPath).toString('base64');
  }
}

module.exports = {
  ProfileVaultService,
  importAgv2Bytes,
  normalizeProfileObject,
  renderProfileMarkdown,
  formatRecoveryKey,
  normalizeRecoveryKey,
  zeroize,
};
