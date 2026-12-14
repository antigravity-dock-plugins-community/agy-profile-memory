'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { MemoryStore } = require('../lib/memory-store');
const { syncNativeAgyBundle, cleanupNativeAgyBundle } = require('../lib/native-sync');
const { buildInjectedCardScript } = require('../lib/cdp-card');
const { CdpController, isSupportedPageUrl, validDebuggerUrl } = require('../lib/cdp');

const PLUGIN_ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix = 'agy-pm-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Codex-style MemoryStore CRUD, rollout archive, search & path-traversal protection', () => {
  const tmp = makeTempDir();
  try {
    const store = new MemoryStore({ dataDir: tmp });
    store.ensureInitialized();

    const files = store.listFiles();
    assert.ok(files.some((f) => f.relPath === 'memory_summary.md'));
    assert.ok(files.some((f) => f.relPath === 'MEMORY.md'));
    assert.ok(files.some((f) => f.relPath === 'raw_memories.md'));

    const note = store.createNote({ title: '桌面输出规范', content: '# 桌面输出规范\n\n默认导出到 D:\\Desktop' });
    assert.ok(note.relPath.startsWith('notes/'));

    const rollout = store.recordRollout({
      title: '完成个人档案插件测试',
      keywords: ['Argon2id', 'CDP', '记忆库'],
      preferenceSignals: ['不要使用专业术语'],
      reusableKnowledge: ['使用内存加密避免落盘'],
    });
    assert.ok(rollout.relPath.startsWith('rollout_summaries/'));

    const hits = store.search('桌面输出');
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].relPath, note.relPath);

    const raw = store.readFile('raw_memories.md');
    assert.ok(raw.content.includes('完成个人档案插件测试'));

    assert.throws(() => store.readFile('../vault.agv3'), /非法/);
    assert.throws(() => store.deleteFile('MEMORY.md'), /不允许直接删除/);

    store.deleteFile(note.relPath);
    assert.throws(() => store.readFile(note.relPath), /不存在/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Native AGY bundle sync, SessionStart hook, MCP stdio, and syntax validation', async () => {
  const tmp = makeTempDir();
  const dataDir = path.join(tmp, 'data');
  const nativeDir = path.join(tmp, 'native-plugin');
  try {
    const store = new MemoryStore({ dataDir });
    store.writeFile('memory_summary.md', '# Memory Summary\n\n- 用户偏好简洁白话回答。');

    syncNativeAgyBundle({ pluginRoot: PLUGIN_ROOT, nativeDir, dataDir, settings: { injectMemoryOnSessionStart: true } });
    assert.equal(fs.existsSync(path.join(nativeDir, 'plugin.json')), true);
    assert.equal(fs.existsSync(path.join(nativeDir, 'hooks.json')), true);
    assert.equal(fs.existsSync(path.join(nativeDir, 'mcp_config.json')), true);
    assert.equal(fs.existsSync(path.join(nativeDir, 'skills', 'profile-vault', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(nativeDir, 'skills', 'memory-manager', 'SKILL.md')), true);

    // Test hook-runner.mjs execution (SessionStart)
    const hookRes = spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-1', hookEventName: 'SessionStart' }),
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(hookRes.status, 0);
    const hookOut = JSON.parse(hookRes.stdout.trim());
    assert.ok(hookOut.injectSteps[0].systemMessage.systemMessage.includes('用户偏好简洁白话回答'));

    // Verify hooks.json includes PostToolUse, PreInvocation & Stop by default
    const hooksCfg = JSON.parse(fs.readFileSync(path.join(nativeDir, 'hooks.json'), 'utf8'));
    assert.ok(Array.isArray(hooksCfg['agy-profile-memory'].PostToolUse));
    assert.ok(Array.isArray(hooksCfg['agy-profile-memory'].PreInvocation));
    assert.ok(Array.isArray(hooksCfg['agy-profile-memory'].Stop));

    // Short task (< threshold 5) should NOT inject PreInvocation reminder and Stop never blocks
    for (let i = 0; i < 2; i += 1) {
      spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
        cwd: nativeDir,
        input: JSON.stringify({ conversationId: 'conv-short', hookEventName: 'PostToolUse', lastUserInput: 'hello', toolCall: { name: 'run_command' } }),
        encoding: 'utf8',
        timeout: 5000,
      });
    }
    const preShort = JSON.parse(spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-short', hookEventName: 'PreInvocation', lastUserInput: 'hello' }),
      encoding: 'utf8',
      timeout: 5000,
    }).stdout.trim());
    assert.equal(preShort.injectSteps, undefined);
    const stopShort = JSON.parse(spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-short', hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }),
      encoding: 'utf8',
      timeout: 5000,
    }).stdout.trim());
    assert.equal(stopShort.decision, undefined);

    // Multi-step task (>= 5 steps) SHOULD inject PreInvocation reminder once before final reply, then stay quiet on Stop
    for (let i = 0; i < 5; i += 1) {
      spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
        cwd: nativeDir,
        input: JSON.stringify({ conversationId: 'conv-long', hookEventName: 'PostToolUse', lastUserInput: 'task A', toolCall: { name: 'edit_file' } }),
        encoding: 'utf8',
        timeout: 5000,
      });
    }
    const preLong = JSON.parse(spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-long', hookEventName: 'PreInvocation', lastUserInput: 'task A' }),
      encoding: 'utf8',
      timeout: 5000,
    }).stdout.trim());
    assert.ok(Array.isArray(preLong.injectSteps));
    assert.ok(preLong.injectSteps[0].systemMessage.systemMessage.includes('memory_record_rollout'));

    // Second PreInvocation in same turn must not duplicate reminder
    const preSecond = JSON.parse(spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-long', hookEventName: 'PreInvocation', lastUserInput: 'task A' }),
      encoding: 'utf8',
      timeout: 5000,
    }).stdout.trim());
    assert.equal(preSecond.injectSteps, undefined);

    // Stop must NEVER block or force a post-reply continuation
    const stopLong = JSON.parse(spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-long', hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', continuationActive: false }),
      encoding: 'utf8',
      timeout: 5000,
    }).stdout.trim());
    assert.equal(stopLong.decision, undefined);

    // Multi-step task where AI already saved memory should NOT trigger PreInvocation reminder
    for (let i = 0; i < 5; i += 1) {
      spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
        cwd: nativeDir,
        input: JSON.stringify({ conversationId: 'conv-saved', hookEventName: 'PostToolUse', lastUserInput: 'task B', toolCall: { name: 'run_command' } }),
        encoding: 'utf8',
        timeout: 5000,
      });
    }
    spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-saved', hookEventName: 'PostToolUse', lastUserInput: 'task B', toolCall: { name: 'call_mcp_tool', args: { ToolName: 'memory_record_rollout' } } }),
      encoding: 'utf8',
      timeout: 5000,
    });
    const preSaved = JSON.parse(spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-saved', hookEventName: 'PreInvocation', lastUserInput: 'task B' }),
      encoding: 'utf8',
      timeout: 5000,
    }).stdout.trim());
    assert.equal(preSaved.injectSteps, undefined);

    // Changing lastUserInput starts a new turn counter even without Stop
    spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-saved', hookEventName: 'PostToolUse', lastUserInput: 'task C', toolCall: { name: 'run_command' } }),
      encoding: 'utf8',
      timeout: 5000,
    });
    const preNewTurn = JSON.parse(spawnSync(process.execPath, [path.join(nativeDir, 'scripts', 'hook-runner.mjs')], {
      cwd: nativeDir,
      input: JSON.stringify({ conversationId: 'conv-saved', hookEventName: 'PreInvocation', lastUserInput: 'task C' }),
      encoding: 'utf8',
      timeout: 5000,
    }).stdout.trim());
    assert.equal(preNewTurn.injectSteps, undefined);

    // Test MCP stdio server initialize + tools/list + memory_search
    const mcpProc = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'mcp-server.mjs')], {
      env: { ...process.env, AGY_PROFILE_MEMORY_ROOT: PLUGIN_ROOT, AGY_PROFILE_MEMORY_DATA_DIR: dataDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = [];
    await new Promise((resolve, reject) => {
      let buf = '';
      mcpProc.stdout.on('data', (d) => {
        buf += d.toString('utf8');
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const l of lines) {
          if (l.trim()) responses.push(JSON.parse(l));
        }
        if (responses.length >= 3) resolve();
      });
      mcpProc.on('error', reject);
      setTimeout(() => reject(new Error('MCP timeout')), 5000);

      mcpProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
      mcpProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
      mcpProc.stdin.write(JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'memory_search', arguments: { query: '简洁白话' } },
      }) + '\n');
    });
    mcpProc.kill();
    assert.equal(responses[0].result.serverInfo.name, 'agy-profile-memory');
    assert.ok(responses[1].result.tools.some((t) => t.name === 'vault_get_profile'));
    assert.ok(responses[2].result.content[0].text.includes('memory_summary.md'));

    // Validate injected CDP script & settings.html inline script syntax
    const cdpJs = buildInjectedCardScript({ vaultInitialized: false, vaultUnlocked: false });
    new vm.Script(cdpJs);
    assert.ok(cdpJs.includes('no-focus-agent-input'));
    assert.ok(cdpJs.includes('stopPropagation'));
    assert.ok(cdpJs.includes('agy-pm-dur-menu'));

    const html = fs.readFileSync(path.join(PLUGIN_ROOT, 'settings.html'), 'utf8');
    const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
    assert.ok(scriptMatch);
    new vm.Script(scriptMatch[1]);

    assert.equal(cleanupNativeAgyBundle({ nativeDir }), true);
    assert.equal(fs.existsSync(nativeDir), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Daemon lifecycle (--daemon, /health, UI API, --status, --stop)', async () => {
  const tmp = makeTempDir();
  const dataDir = path.join(tmp, 'data');
  const nativeDir = path.join(tmp, 'native');
  const settingsPath = path.join(tmp, 'settings.json');
  const testPort = 12599;

  const env = {
    ...process.env,
    AGY_PROFILE_MEMORY_PORT: String(testPort),
    AGY_PROFILE_MEMORY_DATA_DIR: dataDir,
    AGY_PROFILE_MEMORY_NATIVE_DIR: nativeDir,
    AGY_PROFILE_MEMORY_SETTINGS_PATH: settingsPath,
  };

  let daemonProc;
  try {
    daemonProc = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'index.js'), '--daemon'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    // Wait for /health
    let health = null;
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${testPort}/health`);
        if (res.ok) { health = await res.json(); break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(health && health.ok);
    assert.equal(health.service, 'haoan33.agy-profile-memory');

    // Read generated localBridgeKey from settings.json
    const savedSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.ok(savedSettings.localBridgeKey);

    // Unauthenticated UI request must fail with 403
    const unauth = await fetch(`http://127.0.0.1:${testPort}/api/ui/overview`);
    assert.equal(unauth.status, 403);

    // Authenticated UI init + profile read
    const initRes = await fetch(`http://127.0.0.1:${testPort}/api/ui/vault/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AGY-Bridge-Key': savedSettings.localBridgeKey },
      body: JSON.stringify({ password: 'test-password', profile: { basic: { name: '测试用户' } } }),
    });
    const initJson = await initRes.json();
    assert.equal(initJson.ok, true);

    const profRes = await fetch(`http://127.0.0.1:${testPort}/api/ui/vault/profile`, {
      headers: { 'X-AGY-Bridge-Key': savedSettings.localBridgeKey },
    });
    const profJson = await profRes.json();
    assert.equal(profJson.profile.basic.name, '测试用户');

    // Check --status CLI
    const statusRun = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'index.js'), '--status'], { env, encoding: 'utf8' });
    assert.equal(statusRun.status, 0);
    assert.ok(statusRun.stdout.includes('haoan33.agy-profile-memory'));

    // Check --stop CLI
    const stopRun = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'index.js'), '--stop'], { env, encoding: 'utf8' });
    assert.equal(stopRun.status, 0);

    await new Promise((r) => setTimeout(r, 400));
    assert.equal(fs.existsSync(nativeDir), false);
  } finally {
    try { daemonProc?.kill(); } catch {}
    try { fs.rmSync(path.join(PLUGIN_ROOT, 'plugin.pid.json'), { force: true }); } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CdpController supports http/https loopback URLs and auto-attaches on pushState', async () => {
  assert.equal(isSupportedPageUrl('http://127.0.0.1:3372/c/abc'), true);
  assert.equal(isSupportedPageUrl('https://127.0.0.1:3372/c/abc'), true);
  assert.equal(isSupportedPageUrl('http://localhost:3372/c/abc'), true);
  assert.equal(isSupportedPageUrl('data:text/html,hello'), false);
  assert.equal(isSupportedPageUrl('https://example.com/c/abc'), false);
  assert.equal(validDebuggerUrl('ws://127.0.0.1:1442/devtools/page/1', 1442), true);
  assert.equal(validDebuggerUrl('wss://localhost:1442/devtools/page/1', 1442), true);
  assert.equal(validDebuggerUrl('ws://127.0.0.1:9999/devtools/page/1', 1442), false);

  const evalCalls = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.listeners = new Map();
      queueMicrotask(() => {
        this.readyState = 1;
        this.emit('open', {});
      });
    }
    addEventListener(type, fn, opts) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push({ fn, once: Boolean(opts && opts.once) });
    }
    emit(type, evt) {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter((x) => !x.once));
      for (const item of list) item.fn(evt);
    }
    send(raw) {
      const msg = JSON.parse(raw);
      let value = null;
      if (msg.method === 'Runtime.evaluate') {
        evalCalls.push(msg.params.expression);
        if (String(msg.params.expression).includes('timeoutMs')) {
          value = 'ready';
        }
      }
      queueMicrotask(() => {
        this.emit('message', {
          data: JSON.stringify({ id: msg.id, result: { result: { value } } }),
        });
      });
    }
    close() {
      this.readyState = 3;
      this.emit('close', {});
    }
  }

  const controller = new CdpController({
    buildScript: (state) => `window.__init(${JSON.stringify(state)})`,
    getStatePayload: () => ({ vaultUnlocked: false }),
    inspect: async () => ({ running: true, ports: [1442] }),
    readPortFile: () => null,
    json: async (port, route) => {
      if (port !== 1442) return null;
      if (route === '/json/version') return { webSocketDebuggerUrl: 'ws://127.0.0.1:1442/devtools/browser/1' };
      if (route === '/json/list') {
        return [
          {
            id: 'page-http-1',
            type: 'page',
            url: 'http://127.0.0.1:3372/c/conv-xyz',
            webSocketDebuggerUrl: 'ws://127.0.0.1:1442/devtools/page/page-http-1',
          },
        ];
      }
      return null;
    },
    WebSocketImpl: FakeWebSocket,
    log: () => {},
  });

  // Even before poll() runs, pushState should poll, attach http://127.0.0.1 target, and deliver state
  const delivered = await controller.pushState({ pendingRequest: { requestId: 'r1', mode: 'unlock' } }, 'conv-xyz');
  assert.equal(delivered, 1);
  assert.equal(controller.attachedPages, 1);
  assert.ok(evalCalls.some((e) => e.includes('window.__agyProfileMemoryUpdate')));

  // Pending target should become eligible again after URL changes or cooldown
  controller.ignoredTargets.set('p-pending', { reason: 'pending', url: 'http://127.0.0.1:3372/', at: Date.now() - 7000 });
  assert.equal(controller.shouldSkipIgnoredTarget('p-pending', 'http://127.0.0.1:3372/'), false);
  controller.ignoredTargets.set('p-unsup', { reason: 'unsupported', url: 'http://127.0.0.1:3372/loading', at: Date.now() });
  assert.equal(controller.shouldSkipIgnoredTarget('p-unsup', 'http://127.0.0.1:3372/loading'), true);
  assert.equal(controller.shouldSkipIgnoredTarget('p-unsup', 'http://127.0.0.1:3372/c/new'), false);

  await controller.shutdown();
});
