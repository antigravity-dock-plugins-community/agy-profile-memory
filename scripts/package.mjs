import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const { createZipBuffer } = require(path.join(ROOT, 'lib', 'zip.js'));

const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'agy-plugin.json'), 'utf8'));
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_ZIP = path.join(DIST_DIR, `${MANIFEST.id}-v${MANIFEST.version}.zip`);

const INCLUDE_FILES = [
  'agy-plugin.json',
  'package.json',
  'LICENSE',
  'index.js',
  'settings.html',
  'README.md',
  'MAINTENANCE_LOG.md',
];

const INCLUDE_DIRS = [
  'lib',
  'native',
  'scripts',
];

const EXCLUDED_BASENAMES = new Set(['package.mjs', 'Thumbs.db', '.DS_Store']);

function collectFiles(relDir, out) {
  const fullDir = path.join(ROOT, relDir);
  if (!fs.existsSync(fullDir)) return;
  const entries = fs.readdirSync(fullDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (EXCLUDED_BASENAMES.has(entry.name)) continue;
    const rel = path.posix.join(relDir.replace(/\\/g, '/'), entry.name);
    if (entry.isDirectory()) {
      collectFiles(rel, out);
    } else if (entry.isFile()) {
      out.push({ name: rel, data: fs.readFileSync(path.join(ROOT, rel)) });
    }
  }
}

export function buildArchive() {
  const files = [];
  for (const f of INCLUDE_FILES) {
    const full = path.join(ROOT, f);
    if (fs.existsSync(full)) {
      files.push({ name: f, data: fs.readFileSync(full) });
    }
  }
  for (const d of INCLUDE_DIRS) {
    collectFiles(d, files);
  }

  fs.mkdirSync(DIST_DIR, { recursive: true });
  const zipBuf = createZipBuffer(files);
  fs.writeFileSync(OUT_ZIP, zipBuf);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  console.log(`Built: ${OUT_ZIP}`);
  console.log(`Files: ${files.length}, Size: ${zipBuf.length} bytes, SHA-256: ${sha256}`);
  return { outZip: OUT_ZIP, count: files.length, size: zipBuf.length, sha256 };
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase()) {
  buildArchive();
}
