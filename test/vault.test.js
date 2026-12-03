'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ProfileVaultService, importAgv2Bytes } = require('../lib/vault');
const { createZipBuffer } = require('../lib/zip');
const { generateTotp, verifyTotp } = require('../lib/totp');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pm-vault-'));
}

function makeFakeAgv2Buffer(masterPwd, recoveryKey, profileObj, mdText) {
  const payloadKey = crypto.randomBytes(32);
  const saltMaster = crypto.randomBytes(32);
  const nonceMaster = crypto.randomBytes(12);
  const km = crypto.pbkdf2Sync(masterPwd, saltMaster, 600000, 32, 'sha256');
  const cm = crypto.createCipheriv('aes-256-gcm', km, nonceMaster);
  const encKeyM = Buffer.concat([cm.update(payloadKey), cm.final(), cm.getAuthTag()]);

  const saltRec = crypto.randomBytes(32);
  const nonceRec = crypto.randomBytes(12);
  const kr = crypto.pbkdf2Sync(recoveryKey.replace(/-/g, '').toUpperCase(), saltRec, 600000, 32, 'sha256');
  const cr = crypto.createCipheriv('aes-256-gcm', kr, nonceRec);
  const encKeyR = Buffer.concat([cr.update(payloadKey), cr.final(), cr.getAuthTag()]);

  const zipBuf = createZipBuffer([
    { name: 'profile.json', data: Buffer.from(JSON.stringify(profileObj), 'utf8') },
    { name: 'profile.md', data: Buffer.from(mdText, 'utf8') },
    { name: 'photo.jpg', data: Buffer.from('FAKEJPEGDATA') },
  ]);

  const noncePayload = crypto.randomBytes(12);
  const cp = crypto.createCipheriv('aes-256-gcm', payloadKey, noncePayload);
  const encPayload = Buffer.concat([cp.update(zipBuf), cp.final(), cp.getAuthTag()]);

  return Buffer.concat([
    Buffer.from('AGV2', 'ascii'),
    saltMaster, nonceMaster, encKeyM,
    saltRec, nonceRec, encKeyR,
    noncePayload, encPayload,
  ]);
}

test('AGV3 vault lifecycle: init, RAM unlock/lock, AAD tamper protection, merge & assets', () => {
  const tmp = makeTempDir();
  try {
    const svc = new ProfileVaultService({ dataDir: tmp, legacyVaultPath: path.join(tmp, 'none.enc') });
    assert.equal(svc.isInitialized(), false);
    assert.equal(svc.isUnlocked(), false);

    const init = svc.initializeVault({
      password: 'MyStrongPassword!2026',
      profile: { basic: { name: '张三', studentId: '2026001' }, contact: { phone: '13800138000' } },
    });
    assert.equal(init.ok, true);
    assert.ok(init.recoveryKey.startsWith('AGY3-'));
    assert.equal(svc.isUnlocked(), true);

    // No plaintext files on disk
    const diskFiles = fs.readdirSync(tmp);
    assert.deepEqual(diskFiles.sort(), ['vault.agv3']);

    // Read while unlocked
    const read1 = svc.readProfile();
    assert.equal(read1.profile.basic.name, '张三');

    // Merge update + binary asset
    svc.saveProfile({
      profile: { basic: { hometown: '合肥' } },
      assets: { 'photo.jpg': Buffer.from('IMG_BYTES').toString('base64') },
      merge: true,
    });
    const read2 = svc.readProfile();
    assert.equal(read2.profile.basic.name, '张三');
    assert.equal(read2.profile.basic.hometown, '合肥');
    assert.equal(svc.readAssetBuffer('photo.jpg').toString(), 'IMG_BYTES');

    // Lock clears RAM key
    svc.lock();
    assert.equal(svc.isUnlocked(), false);
    assert.throws(() => svc.readProfile(), /LOCKED/);

    // Wrong password fails
    assert.throws(() => svc.unlock('wrong-pass'), /密码或恢复密钥错误/);

    // Unlock with valid password
    svc.unlock('MyStrongPassword!2026');
    assert.equal(svc.isUnlocked(), true);

    // Tampering with AGV3 header AAD is rejected by AES-GCM
    const vaultBytes = fs.readFileSync(svc.vaultPath);
    const tampered = Buffer.from(vaultBytes);
    tampered[20] ^= 0x01; // flip 1 bit inside header JSON
    fs.writeFileSync(svc.vaultPath, tampered);
    svc.lock();
    assert.throws(() => svc.unlock('MyStrongPassword!2026'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('AGV3 TOTP 2FA binding, password change, and forgotten-password reset modes', () => {
  const tmp = makeTempDir();
  try {
    const svc = new ProfileVaultService({ dataDir: tmp, legacyVaultPath: path.join(tmp, 'none.enc') });
    const { recoveryKey } = svc.initializeVault({
      password: 'old-password',
      profile: { basic: { name: '李四' } },
    });

    // Begin TOTP setup
    const setup = svc.beginTotpSetup({ password: 'old-password', accountName: 'HaoAn' });
    assert.ok(setup.otpauthUri.startsWith('otpauth://totp/'));
    const validCode = generateTotp(setup.secret);
    assert.equal(verifyTotp(setup.secret, validCode), true);

    // Wrong password returns friendly Chinese error (not raw AES-GCM error)
    assert.throws(() => svc.beginTotpSetup({ password: 'wrong-password' }), /密码或密钥不正确/);
    svc.lock();
    assert.throws(() => svc.beginTotpSetup({ password: '' }), /请先输入当前主密码/);
    svc.unlock('old-password');
    // Unlocked session allows blank password for beginTotpSetup
    const unlockedSetup = svc.beginTotpSetup({ password: '' });
    assert.ok(unlockedSetup.otpauthUri.startsWith('otpauth://totp/'));

    // Confirm with standard high-security mode (allowTotpOnlyReset = false)
    svc.confirmTotpSetup({
      password: 'old-password',
      secret: setup.secret,
      totpCode: validCode,
      allowTotpOnlyReset: false,
    });

    // TOTP-only reset MUST fail when allowTotpOnlyReset is false
    assert.throws(() => {
      svc.resetPasswordWithRecovery({ totpCode: generateTotp(setup.secret), newPassword: 'new-password' });
    }, /请填写恢复密钥/);

    // Recovery key WITHOUT TOTP MUST fail when TOTP is bound
    assert.throws(() => {
      svc.resetPasswordWithRecovery({ recoveryKey, newPassword: 'new-password' });
    }, /动态码/);

    // Recovery key + TOTP succeeds
    const rst1 = svc.resetPasswordWithRecovery({
      recoveryKey,
      totpCode: generateTotp(setup.secret),
      newPassword: 'reset-password-1',
    });
    assert.equal(rst1.method, 'recovery-key');
    svc.lock();
    svc.unlock('reset-password-1');
    assert.equal(svc.readProfile().profile.basic.name, '李四');

    // Enable optional TOTP-only recovery mode
    svc.updateTotpResetPolicy({ password: 'reset-password-1', allowTotpOnlyReset: true });
    assert.equal(fs.existsSync(svc.quickResetPath), true);

    const rst2 = svc.resetPasswordWithRecovery({
      totpCode: generateTotp(setup.secret),
      newPassword: 'reset-password-2',
    });
    assert.equal(rst2.method, 'totp-only');
    svc.lock();
    svc.unlock('reset-password-2');
    assert.equal(svc.readProfile().profile.basic.name, '李四');

    // Password change requires valid TOTP when bound
    assert.throws(() => {
      svc.changePassword({ oldPassword: 'reset-password-2', newPassword: 'final-password', totpCode: '000000' });
    });
    svc.changePassword({
      oldPassword: 'reset-password-2',
      newPassword: 'final-password',
      totpCode: generateTotp(setup.secret),
    });
    svc.lock();
    svc.unlock('final-password');
    assert.equal(svc.readProfile().profile.basic.name, '李四');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Legacy AGV2 vault.enc import upgrades seamlessly to AGV3', () => {
  const tmp = makeTempDir();
  try {
    const legacyPath = path.join(tmp, 'vault.enc');
    const agv2Buf = makeFakeAgv2Buffer('legacy1234', 'AGV2-TEST-KEY', {
      basic: { name: '王五', major: '计算机科学' },
    }, '# 王五档案\n\n- 专业：计算机科学');
    fs.writeFileSync(legacyPath, agv2Buf);

    const parsed = importAgv2Bytes(agv2Buf, 'legacy1234');
    assert.equal(parsed.profile.basic.name, '王五');
    assert.equal(Buffer.from(parsed.assets['photo.jpg'], 'base64').toString(), 'FAKEJPEGDATA');

    const svc = new ProfileVaultService({ dataDir: path.join(tmp, 'data'), legacyVaultPath: legacyPath });
    assert.equal(svc.hasLegacyVault(), true);
    const res = svc.importLegacyVault({ legacyPassword: 'legacy1234', newPassword: 'upgraded-password' });
    assert.equal(res.ok, true);
    const loaded = svc.readProfile();
    assert.equal(loaded.profile.basic.major, '计算机科学');
    assert.equal(svc.readAssetBuffer('photo.jpg').toString(), 'FAKEJPEGDATA');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
