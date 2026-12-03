'use strict';

const os = require('node:os');
const path = require('node:path');

const PLUGIN_ID = 'haoan33.agy-profile-memory';

function resolveDataDir(pluginRoot = path.resolve(__dirname, '..')) {
  if (process.env.AGY_PROFILE_MEMORY_DATA_DIR && process.env.AGY_PROFILE_MEMORY_DATA_DIR.trim()) {
    return path.resolve(process.env.AGY_PROFILE_MEMORY_DATA_DIR.trim());
  }
  const parentName = path.basename(path.dirname(pluginRoot)).toLowerCase();
  const baseName = path.basename(pluginRoot);
  // Under AGY Dock: AGY-Launcher/plugins/<id> -> persist data in AGY-Launcher/plugin-data/<id>
  // so plugin updates (which replace plugins/<id>/) never erase vault.agv3 or memories/.
  if (parentName === 'plugins') {
    return path.join(path.dirname(path.dirname(pluginRoot)), 'plugin-data', baseName);
  }
  return path.join(pluginRoot, 'data');
}

function resolveNativePluginDir() {
  if (process.env.AGY_PROFILE_MEMORY_NATIVE_DIR && process.env.AGY_PROFILE_MEMORY_NATIVE_DIR.trim()) {
    return path.resolve(process.env.AGY_PROFILE_MEMORY_NATIVE_DIR.trim());
  }
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-profile-memory');
}

module.exports = {
  PLUGIN_ID,
  resolveDataDir,
  resolveNativePluginDir,
};
