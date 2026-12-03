'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const DEFAULT_HOST_GONE_GRACE_MS = 30000;
const DEFAULT_HTTP_PROBE_INTERVAL_MS = 15000;
const DEFAULT_INSPECT_BACKOFF_MS = 5000;
const MAX_INSPECT_BACKOFF_MS = 15000;
const BRIDGE_BINDING = '__agyProfileMemoryBridge';

function getJson(port, route, timeout = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    const req = http.get({ hostname: '127.0.0.1', port, path: route }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        done(null);
        return;
      }
      let body = '';
      res.on('error', () => done(null));
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 2 * 1024 * 1024) {
          req.destroy();
          done(null);
        }
      });
      res.on('end', () => {
        try { done(JSON.parse(body)); } catch { done(null); }
      });
    });
    req.on('error', () => done(null));
    const timer = setTimeout(() => { req.destroy(); done(null); }, timeout);
    req.on('close', () => clearTimeout(timer));
  });
}

function readDevToolsActivePort() {
  const appData = process.env.APPDATA || '';
  if (!appData) return null;
  const filePath = path.join(appData, 'Antigravity', 'DevToolsActivePort');
  try {
    if (!fs.existsSync(filePath)) return null;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const port = Number(lines[0]);
    if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
  } catch {}
  return null;
}

async function inspectAntigravity(run = execFileAsync) {
  const directPort = readDevToolsActivePort();
  if (directPort) {
    const versionInfo = await getJson(directPort, '/json/version', 1000);
    if (versionInfo && versionInfo.webSocketDebuggerUrl) {
      return { running: true, ports: [directPort] };
    }
  }
  if (process.platform !== 'win32' && run === execFileAsync) {
    return { running: false, ports: [] };
  }
  const command = `$ErrorActionPreference='Stop'; $env:PSModulePath=(Join-Path $PSHOME 'Modules')+[IO.Path]::PathSeparator+$env:PSModulePath; $apps=@(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" -ErrorAction SilentlyContinue | Where-Object { $cmd=[string]$_.CommandLine; $cmd -notmatch '--type=|sidecar|register_loader|--import=|mcp_entry|--inspect-port=|--agy-node-runtime|(?:^|[\\s"''\\\\/])plugins[\\\\/]' }); $ids=@($apps | ForEach-Object { [int]$_.ProcessId }); $ports=@(); if($ids.Count -gt 0){ $activeFile = Join-Path $env:APPDATA 'Antigravity\\DevToolsActivePort'; if(Test-Path $activeFile){ $firstLine = (Get-Content $activeFile -TotalCount 1 -ErrorAction SilentlyContinue); if($firstLine -match '^\\d+$'){ $ports += [int]$firstLine } }; $netPorts = @(Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.LocalAddress -eq '127.0.0.1' -and ($_.State -eq 'Listen' -or $_.RemoteAddress -eq '0.0.0.0' -or $_.RemotePort -eq 0 -or -not $_.State) } | Select-Object -ExpandProperty LocalPort -Unique); $ports = @($ports + $netPorts | Select-Object -Unique) }; @{running=($ids.Count -gt 0);ports=$ports} | ConvertTo-Json -Compress`;
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true,
      timeout: 6000,
      maxBuffer: 1024 * 1024,
    });
    const result = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
    const rawPorts = Array.isArray(result.ports) ? result.ports : [result.ports];
    return {
      running: result.running === true,
      ports: rawPorts.map(Number).filter((p) => Number.isInteger(p) && p > 0 && p <= 65535),
    };
  } catch {
    return null;
  }
}

function validDebuggerUrl(value, port) {
  try {
    const url = new URL(value);
    return url.protocol === 'ws:' && ['127.0.0.1', 'localhost'].includes(url.hostname) && Number(url.port) === port;
  } catch {
    return false;
  }
}

function waitForAntigravityPage({ timeoutMs = 4200 } = {}) {
  function status() {
    if (window !== window.top) return 'unsupported';
    const { protocol, hostname, pathname } = location;
    const host = hostname.toLowerCase();
    if (protocol !== 'https:' || (host !== '127.0.0.1' && host !== 'localhost')) {
      return 'unsupported';
    }
    if (
      pathname.startsWith('/c/') ||
      Boolean(
        document.querySelector(
          '[data-testid="model-selector-trigger"],[data-main-content-header="true"],[data-testid="agent-input-box"],[data-testid="home-greeting"],[data-testid="conversation-view"]'
        )
      )
    ) {
      return 'ready';
    }
    return 'pending';
  }
  const initial = status();
  if (initial !== 'pending') return initial;
  return new Promise((resolve) => {
    let settled = false;
    const observer = new MutationObserver(check);
    const timer = setTimeout(() => finish(status()), timeoutMs);
    function finish(val) {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(val);
    }
    function check() {
      const val = status();
      if (val !== 'pending') finish(val);
    }
    observer.observe(document, { childList: true, subtree: true, attributes: true });
    check();
  });
}

const TARGET_CHECK_EXPR = `(${waitForAntigravityPage.toString()})({ timeoutMs: 4200 })`;

class CdpController {
  constructor({
    buildScript,
    getStatePayload = () => ({}),
    onBridgeMessage = async () => {},
    inspect = inspectAntigravity,
    json = getJson,
    WebSocketImpl = globalThis.WebSocket,
    log = console.log,
    onHostGone = () => {},
    requestedPort = null,
  } = {}) {
    this.buildScript = buildScript;
    this.getStatePayload = getStatePayload;
    this.onBridgeMessage = onBridgeMessage;
    this.inspect = inspect;
    this.json = json;
    this.WebSocketImpl = WebSocketImpl;
    this.log = log;
    this.onHostGone = onHostGone;
    this.requestedPort = requestedPort;

    this.connections = new Map();
    this.ignoredTargets = new Map();
    this.port = null;
    this.lastLiveAt = Date.now();
    this.lastInspectAt = 0;
    this.inspectBackoff = DEFAULT_INSPECT_BACKOFF_MS;
    this.polling = false;
    this.stopped = false;
  }

  get attachedPages() {
    let count = 0;
    for (const c of this.connections.values()) {
      if (c.ready) count += 1;
    }
    return count;
  }

  async resolvePort() {
    if (this.requestedPort) {
      const info = await this.json(this.requestedPort, '/json/version', 1200);
      if (info) return this.requestedPort;
    }
    if (this.port) {
      const info = await this.json(this.port, '/json/version', 1200);
      if (info) return this.port;
    }
    const now = Date.now();
    if (now - this.lastInspectAt < this.inspectBackoff) return null;
    this.lastInspectAt = now;
    const res = await this.inspect();
    if (!res || !res.running) {
      this.inspectBackoff = Math.min(MAX_INSPECT_BACKOFF_MS, this.inspectBackoff + 2000);
      return null;
    }
    for (const p of res.ports || []) {
      const info = await this.json(p, '/json/version', 1200);
      if (info) {
        this.inspectBackoff = DEFAULT_INSPECT_BACKOFF_MS;
        return p;
      }
    }
    return null;
  }

  async poll() {
    if (this.stopped || this.polling) return;
    this.polling = true;
    try {
      const port = await this.resolvePort();
      if (!port) {
        if (Date.now() - this.lastLiveAt > DEFAULT_HOST_GONE_GRACE_MS && this.connections.size === 0) {
          const check = await this.inspect();
          if (check && check.running === false) {
            this.log('Antigravity host exited; triggering plugin shutdown.');
            this.onHostGone();
          }
        }
        return;
      }
      this.port = port;
      this.lastLiveAt = Date.now();

      const targets = await this.json(port, '/json/list', 1500);
      if (!Array.isArray(targets)) return;

      const activeIds = new Set();
      for (const target of targets) {
        if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) continue;
        if (!validDebuggerUrl(target.webSocketDebuggerUrl, port)) continue;
        const urlStr = String(target.url || '');
        if (!urlStr.startsWith('https://127.0.0.1') && !urlStr.startsWith('https://localhost')) continue;
        activeIds.add(target.id);
        if (this.ignoredTargets.has(target.id)) continue;
        if (!this.connections.has(target.id)) {
          void this.attachTarget(target);
        } else {
          const conn = this.connections.get(target.id);
          conn.url = urlStr;
        }
      }

      for (const [id, conn] of this.connections.entries()) {
        if (!activeIds.has(id)) {
          this.closeConn(conn);
          this.connections.delete(id);
        }
      }
    } finally {
      this.polling = false;
    }
  }

  sendCommand(conn, method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!conn || !conn.ws || conn.ws.readyState !== 1) {
        reject(new Error('CDP socket not open'));
        return;
      }
      const id = ++conn.seq;
      const timer = setTimeout(() => {
        conn.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 6000);
      conn.pending.set(id, { resolve, reject, timer });
      conn.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  closeConn(conn) {
    if (!conn) return;
    for (const p of conn.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Connection closed'));
    }
    conn.pending.clear();
    try { conn.ws?.close(); } catch {}
  }

  async attachTarget(target) {
    if (this.stopped || typeof this.WebSocketImpl !== 'function') return;
    const conn = {
      id: target.id,
      url: target.url,
      ws: new this.WebSocketImpl(target.webSocketDebuggerUrl),
      seq: 0,
      pending: new Map(),
      ready: false,
    };
    this.connections.set(target.id, conn);

    conn.ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(String(event.data || '')); } catch { return; }
      if (msg.id && conn.pending.has(msg.id)) {
        const entry = conn.pending.get(msg.id);
        conn.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
        else entry.resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === BRIDGE_BINDING) {
        let payload = null;
        try { payload = JSON.parse(String(msg.params.payload || '{}')); } catch {}
        if (payload) {
          Promise.resolve(this.onBridgeMessage(payload, conn)).catch(() => {});
        }
      }
    });

    conn.ws.addEventListener('close', () => {
      this.closeConn(conn);
      if (this.connections.get(target.id) === conn) {
        this.connections.delete(target.id);
      }
    });
    conn.ws.addEventListener('error', () => {
      this.closeConn(conn);
      if (this.connections.get(target.id) === conn) {
        this.connections.delete(target.id);
      }
    });

    try {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('WS open timeout')), 4000);
        conn.ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
        conn.ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('WS open error')); }, { once: true });
      });

      await this.sendCommand(conn, 'Runtime.enable');
      await this.sendCommand(conn, 'Page.enable').catch(() => {});
      await this.sendCommand(conn, 'Runtime.addBinding', { name: BRIDGE_BINDING });

      const readiness = await this.sendCommand(conn, 'Runtime.evaluate', {
        expression: TARGET_CHECK_EXPR,
        awaitPromise: true,
        returnByValue: true,
      });
      if (readiness?.result?.value !== 'ready') {
        this.ignoredTargets.set(target.id, Date.now());
        this.closeConn(conn);
        this.connections.delete(target.id);
        return;
      }

      const script = this.buildScript(this.getStatePayload());
      await this.sendCommand(conn, 'Runtime.evaluate', {
        expression: script,
        returnByValue: true,
      });
      conn.ready = true;
      this.log(`Attached CDP target ${target.id} (${target.url})`);
    } catch {
      this.closeConn(conn);
      if (this.connections.get(target.id) === conn) {
        this.connections.delete(target.id);
      }
    }
  }

  async pushState(statePayload, targetConversationId = '') {
    const jsonArg = JSON.stringify(statePayload);
    const expr = `window.__agyProfileMemoryUpdate && window.__agyProfileMemoryUpdate(${jsonArg});`;
    const conns = Array.from(this.connections.values()).filter((c) => c.ready);
    if (!conns.length) return 0;

    let matching = conns;
    if (targetConversationId) {
      const hit = conns.filter((c) => String(c.url || '').includes(targetConversationId));
      if (hit.length) matching = hit;
    }

    let delivered = 0;
    for (const conn of matching) {
      try {
        await this.sendCommand(conn, 'Runtime.evaluate', { expression: expr, returnByValue: true });
        delivered += 1;
      } catch {}
    }
    return delivered;
  }

  async reinjectAll() {
    const script = this.buildScript(this.getStatePayload());
    for (const conn of this.connections.values()) {
      if (!conn.ready) continue;
      try {
        await this.sendCommand(conn, 'Runtime.evaluate', { expression: script, returnByValue: true });
      } catch {}
    }
  }

  async shutdown() {
    this.stopped = true;
    const disposeExpr = 'window.__agyProfileMemoryDispose && window.__agyProfileMemoryDispose();';
    for (const conn of this.connections.values()) {
      if (conn.ready) {
        await this.sendCommand(conn, 'Runtime.evaluate', { expression: disposeExpr, returnByValue: true }).catch(() => {});
      }
      this.closeConn(conn);
    }
    this.connections.clear();
  }
}

module.exports = {
  CdpController,
  getJson,
  inspectAntigravity,
  readDevToolsActivePort,
  BRIDGE_BINDING,
};
