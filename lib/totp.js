'use strict';

const crypto = require('node:crypto');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/=+$/g, '').replace(/[\s-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) throw new Error('Invalid Base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpSecret(byteLength = 20) {
  return base32Encode(crypto.randomBytes(byteLength));
}

function hotp(secretBase32, counter, digits = 6) {
  const key = base32Decode(secretBase32);
  const msg = Buffer.alloc(8);
  const big = BigInt(counter);
  msg.writeBigUInt64BE(big, 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(code % mod).padStart(digits, '0');
}

function generateTotp(secretBase32, { timestampMs = Date.now(), stepSeconds = 30, digits = 6 } = {}) {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  return hotp(secretBase32, counter, digits);
}

function verifyTotp(secretBase32, token, { timestampMs = Date.now(), stepSeconds = 30, digits = 6, window = 1 } = {}) {
  const clean = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6,8}$/.test(clean) || clean.length !== digits) return false;
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const target = Buffer.from(clean, 'utf8');
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = Buffer.from(hotp(secretBase32, counter + offset, digits), 'utf8');
    if (expected.length === target.length && crypto.timingSafeEqual(expected, target)) {
      return true;
    }
  }
  return false;
}

function buildOtpAuthUri({ secretBase32, accountName = 'MyProfile', issuer = 'AGY-Profile-Vault' }) {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

module.exports = {
  base32Encode,
  base32Decode,
  generateTotpSecret,
  generateTotp,
  verifyTotp,
  buildOtpAuthUri,
};
