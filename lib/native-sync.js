'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { PLUGIN_ID, resolveNativePluginDir } = require('./data-paths');

const MANAGED_MARKER = '.agy-dock-managed.json';

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function copyDirClean(srcDir, dstDir) {
  fs.rmSync(dstDir, { recursive: true, force: true });
  fs.cpSync(srcDir, dstDir, { recursive: true });
}

function syncNativeAgyBundle({
  pluginRoot = path.resolve(__dirname, '..'),
  nativeDir = resolveNativePluginDir(),
  dataDir,
  settings = {},
  version = '1.0.0',
} = {}) {
  const nativeSourceDir = path.join(pluginRoot, 'native');
  const mcpScriptPath = path.join(pluginRoot, 'scripts', 'mcp-server.mjs');
  const hookScriptPath = path.join(pluginRoot, 'scripts', 'hook-runner.mjs');

  fs.mkdirSync(nativeDir, { recursive: true });

  // Copy static native plugin metadata, skills, and rules
  const pluginJsonSrc = path.join(nativeSourceDir, 'plugin.json');
  if (fs.existsSync(pluginJsonSrc)) {
    fs.copyFileSync(pluginJsonSrc, path.join(nativeDir, 'plugin.json'));
  }

  for (const sub of ['skills', 'rules']) {
    const src = path.join(nativeSourceDir, sub);
    if (fs.existsSync(src)) {
      copyDirClean(src, path.join(nativeDir, sub));
    }
  }

  // Copy hook-runner into nativeDir/scripts so hooks.json uses a clean relative path
  const hookDstDir = path.join(nativeDir, 'scripts');
  fs.mkdirSync(hookDstDir, { recursive: true });
  if (fs.existsSync(hookScriptPath)) {
    fs.copyFileSync(hookScriptPath, path.join(hookDstDir, 'hook-runner.mjs'));
  }

  writeJsonAtomic(path.join(nativeDir, 'runtime-paths.json'), {
    pluginRoot,
    dataDir,
    updatedAt: new Date().toISOString(),
  });

  // Generate dynamic mcp_config.json pointing to pluginRoot/scripts/mcp-server.mjs
  const nodeExec = process.execPath || 'node';
  const mcpConfig = {
    mcpServers: {
      'agy-profile-memory': {
        command: nodeExec,
        args: [mcpScriptPath],
        env: {
          AGY_PROFILE_MEMORY_ROOT: pluginRoot,
          AGY_PROFILE_MEMORY_DATA_DIR: dataDir,
        },
        toolCallTimeoutMs: 120000,
      },
    },
  };
  writeJsonAtomic(path.join(nativeDir, 'mcp_config.json'), mcpConfig);

  // Generate hooks.json referencing relative ./scripts/hook-runner.mjs
  const enableMemoryHook = settings.injectMemoryOnSessionStart !== false;
  const enableAutoConsolidate = settings.autoConsolidateMemory !== false;
  const hookEntries = {};
  if (enableMemoryHook) {
    hookEntries.SessionStart = [
      {
        type: 'command',
        command: 'node ./scripts/hook-runner.mjs',
        timeout: 10,
      },
    ];
  }
  if (enableAutoConsolidate) {
    hookEntries.PostToolUse = [
      {
        matcher: '*',
        hooks: [
          {
            type: 'command',
            command: 'node ./scripts/hook-runner.mjs',
            timeout: 5,
          },
        ],
      },
    ];
    hookEntries.PreInvocation = [
      {
        type: 'command',
        command: 'node ./scripts/hook-runner.mjs',
        timeout: 5,
      },
    ];
    hookEntries.Stop = [
      {
        type: 'command',
        command: 'node ./scripts/hook-runner.mjs',
        timeout: 5,
      },
    ];
  }
  const hooksConfig = { 'agy-profile-memory': hookEntries };

  writeJsonAtomic(path.join(nativeDir, 'hooks.json'), hooksConfig);

  writeJsonAtomic(path.join(nativeDir, MANAGED_MARKER), {
    managedBy: PLUGIN_ID,
    version,
    pluginRoot,
    dataDir,
    updatedAt: new Date().toISOString(),
  });

  return { synced: true, nativeDir };
}

function cleanupNativeAgyBundle({ nativeDir = resolveNativePluginDir() } = {}) {
  const marker = path.join(nativeDir, MANAGED_MARKER);
  if (!fs.existsSync(marker)) return false;
  fs.rmSync(nativeDir, { recursive: true, force: true });
  return true;
}

module.exports = {
  syncNativeAgyBundle,
  cleanupNativeAgyBundle,
  MANAGED_MARKER,
};
