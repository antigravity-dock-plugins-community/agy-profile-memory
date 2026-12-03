'use strict';

function buildInjectedCardScript(initialState = {}) {
  const css = `
    :host {
      all: initial;
      display: block;
      font-family: "Microsoft YaHei UI", "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    .agy-pm-wrap {
      width: 100%;
      box-sizing: border-box;
      margin: 10px 0 6px;
      color: var(--pm-fg);
      font-size: 13px;
      line-height: 1.5;
    }
    .agy-pm-wrap.is-floating {
      position: fixed;
      right: 24px;
      bottom: 24px;
      width: min(440px, calc(100vw - 48px));
      z-index: 99999;
      margin: 0;
    }
    .agy-pm-card {
      background: var(--pm-bg);
      border: 1px solid var(--pm-border);
      border-radius: 14px;
      padding: 14px 16px;
      box-shadow: var(--pm-shadow);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      display: flex;
      flex-direction: column;
      gap: 10px;
      animation: pmSlideIn 180ms ease-out;
    }
    .agy-pm-pill-bar {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 6px 12px;
      border-radius: 999px;
      background: var(--pm-bg);
      border: 1px solid var(--pm-border);
      box-shadow: var(--pm-shadow);
      font-size: 12px;
      color: var(--pm-fg);
      backdrop-filter: blur(10px);
    }
    .agy-pm-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }
    .agy-pm-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 600;
      font-size: 13.5px;
    }
    .agy-pm-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--pm-accent-soft);
      color: var(--pm-accent);
    }
    .agy-pm-badge.ok {
      background: rgba(16, 185, 129, 0.14);
      color: #10b981;
    }
    .agy-pm-desc {
      color: var(--pm-muted);
      font-size: 12.5px;
      margin: 0;
    }
    .agy-pm-summary-box {
      background: var(--pm-soft);
      border: 1px solid var(--pm-border);
      border-radius: 10px;
      padding: 8px 10px;
      font-size: 12px;
      color: var(--pm-muted);
      max-height: 96px;
      overflow-y: auto;
      white-space: pre-wrap;
    }
    .agy-pm-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .agy-pm-input-wrap {
      position: relative;
      flex: 1 1 200px;
      display: flex;
      align-items: center;
    }
    .agy-pm-input {
      width: 100%;
      box-sizing: border-box;
      padding: 8px 34px 8px 11px;
      border-radius: 9px;
      border: 1px solid var(--pm-border);
      background: var(--pm-input-bg);
      color: var(--pm-fg);
      font-family: inherit;
      font-size: 13px;
      outline: none;
      transition: border-color 140ms ease;
    }
    .agy-pm-input:focus {
      border-color: var(--pm-accent);
    }
    .agy-pm-eye {
      position: absolute;
      right: 6px;
      background: transparent;
      border: none;
      color: var(--pm-muted);
      cursor: pointer;
      padding: 4px;
      font-size: 12px;
      line-height: 1;
    }
    .agy-pm-dur-wrap {
      position: relative;
      display: inline-flex;
    }
    .agy-pm-select {
      padding: 8px 11px;
      border-radius: 9px;
      border: 1px solid var(--pm-border);
      background: var(--pm-input-bg);
      color: var(--pm-fg);
      font-family: inherit;
      font-size: 12px;
      outline: none;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .agy-pm-select:hover { border-color: var(--pm-accent); }
    .agy-pm-dur-menu {
      position: absolute;
      bottom: calc(100% + 6px);
      right: 0;
      min-width: 112px;
      padding: 4px;
      border-radius: 10px;
      background: var(--pm-bg);
      border: 1px solid var(--pm-border);
      box-shadow: var(--pm-shadow);
      z-index: 100;
      display: none;
      flex-direction: column;
      gap: 2px;
      backdrop-filter: blur(12px);
    }
    .agy-pm-dur-menu.open { display: flex; }
    .agy-pm-dur-opt {
      appearance: none;
      border: none;
      background: transparent;
      color: var(--pm-fg);
      font-family: inherit;
      font-size: 12px;
      text-align: left;
      padding: 6px 10px;
      border-radius: 7px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .agy-pm-dur-opt:hover { background: var(--pm-soft); }
    .agy-pm-dur-opt.active {
      background: var(--pm-accent-soft);
      color: var(--pm-accent);
      font-weight: 600;
    }
    .agy-pm-btn {
      appearance: none;
      border: 1px solid var(--pm-border);
      background: var(--pm-soft);
      color: var(--pm-fg);
      border-radius: 9px;
      padding: 7px 13px;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: opacity 140ms ease, background 140ms ease;
      white-space: nowrap;
    }
    .agy-pm-btn:hover { opacity: 0.9; }
    .agy-pm-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .agy-pm-btn.primary {
      background: var(--pm-accent);
      color: #ffffff;
      border-color: transparent;
    }
    .agy-pm-btn.danger {
      background: rgba(239, 68, 68, 0.14);
      color: #ef4444;
      border-color: transparent;
    }
    .agy-pm-btn.ghost {
      background: transparent;
      border-color: transparent;
      color: var(--pm-muted);
      padding: 4px 8px;
      font-size: 12px;
    }
    .agy-pm-error {
      color: #ef4444;
      font-size: 12px;
      margin: 0;
    }
    .agy-pm-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 11.5px;
      color: var(--pm-muted);
    }
    .agy-pm-recovery-box {
      background: rgba(16, 185, 129, 0.12);
      border: 1px dashed rgba(16, 185, 129, 0.45);
      border-radius: 9px;
      padding: 8px 10px;
      font-family: Consolas, monospace;
      font-size: 12.5px;
      word-break: break-all;
    }
    @keyframes pmSlideIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
  `;

  function clientRuntime(cssText, initState) {
    if (typeof window.__agyProfileMemoryDispose === 'function') {
      window.__agyProfileMemoryDispose();
    }

    let state = initState || {};
    let host = null;
    let shadow = null;
    let observer = null;
    let mountTimer = null;
    let countdownTimer = null;
    let showPwd = false;
    let busy = false;
    let errorMsg = '';
    let createdRecoveryKey = '';
    let lastMountedMode = '';
    let scrolledRequestId = '';
    let selectedDuration = Number(initState?.unlockMinutes || 15);
    let durationMenuOpen = false;

    function isDarkTheme() {
      const cs = getComputedStyle(document.documentElement);
      if (cs.colorScheme && cs.colorScheme.includes('dark')) return true;
      const bg = cs.getPropertyValue('--background').trim();
      const hex = /^#([0-9a-f]{6})$/i.exec(bg);
      if (hex) {
        const n = parseInt(hex[1], 16);
        const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
        return lum < 130;
      }
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    }

    function applyThemeVars() {
      if (!host) return;
      const dark = isDarkTheme();
      host.style.setProperty('--pm-bg', dark ? 'rgba(28, 31, 38, 0.94)' : 'rgba(255, 255, 255, 0.96)');
      host.style.setProperty('--pm-soft', dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.04)');
      host.style.setProperty('--pm-input-bg', dark ? 'rgba(15, 17, 22, 0.72)' : '#ffffff');
      host.style.setProperty('--pm-fg', dark ? '#f1f5f9' : '#0f172a');
      host.style.setProperty('--pm-muted', dark ? '#94a3b8' : '#64748b');
      host.style.setProperty('--pm-border', dark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(15, 23, 42, 0.13)');
      host.style.setProperty('--pm-accent', dark ? '#3b82f6' : '#2563eb');
      host.style.setProperty('--pm-accent-soft', dark ? 'rgba(59, 130, 246, 0.16)' : 'rgba(37, 99, 235, 0.10)');
      host.style.setProperty('--pm-shadow', dark ? '0 10px 28px rgba(0, 0, 0, 0.42)' : '0 8px 24px rgba(15, 23, 42, 0.10)');
    }

    function sendBridge(payload) {
      try {
        if (typeof window.__agyProfileMemoryBridge === 'function') {
          window.__agyProfileMemoryBridge(JSON.stringify(payload));
        }
      } catch {}
    }

    function shouldShowCard() {
      if (state.pendingRequest) return true;
      if (createdRecoveryKey) return true;
      if (state.vaultUnlocked) return true;
      if (!state.vaultInitialized && state.showOnboarding && !state.onboardingDismissed) return true;
      return false;
    }

    function findMountAnchor() {
      const pref = state.cardPlacement || 'chat-below';
      const cv = document.querySelector('[data-testid="conversation-view"]');
      if (cv && pref !== 'floating') {
        if (pref === 'chat-below') {
          const responses = cv.querySelectorAll('[data-testid="agent-response"]');
          if (responses.length > 0) {
            const last = responses[responses.length - 1];
            const turnWrap = last.closest('.flex.flex-col.gap-y-3 > div') || last.parentElement?.parentElement || last.parentElement;
            if (turnWrap && turnWrap.parentElement) {
              return { mode: 'inline-chat', anchor: turnWrap, position: 'after' };
            }
          }
        }
        const inputBox = cv.querySelector('[data-testid="agent-input-box"]');
        if (inputBox && inputBox.parentElement) {
          return { mode: 'above-input', anchor: inputBox, position: 'before' };
        }
      }
      return { mode: 'floating', anchor: document.body, position: 'append' };
    }

    function ensureHost() {
      if (!shouldShowCard()) {
        if (host && host.isConnected) host.remove();
        return null;
      }
      const target = findMountAnchor();
      if (!target.anchor) return null;

      if (!host) {
        host = document.createElement('div');
        host.className = 'no-focus-agent-input';
        host.setAttribute('data-agy-profile-memory-card', '1');
        host.setAttribute('data-no-focus-agent-input', 'true');
        for (const evtName of [
          'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick',
          'touchstart', 'touchend', 'keydown', 'keyup', 'keypress',
          'focusin', 'focusout', 'input', 'change', 'contextmenu',
        ]) {
          host.addEventListener(evtName, (e) => e.stopPropagation());
        }
        shadow = host.attachShadow({ mode: 'open' });
        const styleEl = document.createElement('style');
        styleEl.textContent = cssText;
        const rootEl = document.createElement('div');
        rootEl.className = 'agy-pm-wrap';
        shadow.append(styleEl, rootEl);
      }

      applyThemeVars();
      const wrap = shadow.querySelector('.agy-pm-wrap');
      if (wrap) {
        wrap.classList.toggle('is-floating', target.mode === 'floating');
      }

      const needsMove = !host.isConnected || lastMountedMode !== target.mode || (
        target.position === 'after' ? target.anchor.nextElementSibling !== host
        : target.position === 'before' ? target.anchor.previousElementSibling !== host
        : host.parentElement !== target.anchor
      );

      if (needsMove) {
        if (target.position === 'after') target.anchor.after(host);
        else if (target.position === 'before') target.anchor.before(host);
        else target.anchor.appendChild(host);
        lastMountedMode = target.mode;
      }
      return shadow.querySelector('.agy-pm-wrap');
    }

    function esc(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function formatRem(sec) {
      const s = Math.max(0, Number(sec || 0));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${m}:${String(r).padStart(2, '0')}`;
    }

    function fillPromptInChat(text) {
      const box = document.querySelector('[data-testid="agent-input-box"] [contenteditable="true"], [data-testid="agent-input-box"] textarea');
      if (box) {
        box.focus();
        try {
          if (box.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(box, text);
            else box.value = text;
            box.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            document.execCommand('selectAll', false);
            document.execCommand('insertText', false, text);
          }
          return true;
        } catch {}
      }
      try { navigator.clipboard?.writeText(text); } catch {}
      return false;
    }

    function render() {
      const prevPwdVal = shadow?.querySelector('[data-role="pwd"]')?.value ?? '';
      const prevPwd2Val = shadow?.querySelector('[data-role="pwd2"]')?.value ?? '';
      const wrap = ensureHost();
      if (!wrap) return;

      // Case 1: Newly created vault recovery key display
      if (createdRecoveryKey) {
        wrap.innerHTML = `
          <div class="agy-pm-card">
            <div class="agy-pm-head">
              <div class="agy-pm-title-row">🔐 个人档案已加密保存 <span class="agy-pm-badge ok">成功</span></div>
              <button class="agy-pm-btn ghost" data-act="close-rec">完成</button>
            </div>
            <p class="agy-pm-desc">请务必复制并妥善保存下方一次性恢复密钥（忘记密码时可用于找回档案；也可去 AGY Dock 设置页绑定微软/谷歌等手机身份验证器）：</p>
            <div class="agy-pm-recovery-box">${esc(createdRecoveryKey)}</div>
            <div class="agy-pm-row">
              <button class="agy-pm-btn primary" data-act="copy-rec">复制恢复密钥</button>
              <button class="agy-pm-btn" data-act="close-rec">我已记下</button>
            </div>
          </div>`;
        bindActions(wrap);
        return;
      }

      // Case 2: Pending unlock or save-draft request
      const req = state.pendingRequest;
      if (req) {
        const isSetup = req.mode === 'setup';
        const isConfirmUnlocked = req.mode === 'confirm-unlocked';
        const title = isSetup
          ? '首次建立加密个人档案'
          : isConfirmUnlocked
            ? '确认保存个人档案更新'
            : '需要解锁个人档案';
        const badge = isSetup ? '设密建档' : '仅内存解密';

        wrap.innerHTML = `
          <div class="agy-pm-card">
            <div class="agy-pm-head">
              <div class="agy-pm-title-row">🛡️ ${esc(title)} <span class="agy-pm-badge">${esc(badge)}</span></div>
              <button class="agy-pm-btn ghost" data-act="cancel">暂不处理</button>
            </div>
            <p class="agy-pm-desc">${esc(req.reason || 'AI 请求安全读取或写入您的个人档案，密码全程仅在本地插件内存中校验。')}</p>
            ${req.previewText ? `<div class="agy-pm-summary-box">${esc(req.previewText)}</div>` : ''}
            ${isConfirmUnlocked ? `
              <div class="agy-pm-row">
                <button class="agy-pm-btn primary" data-act="confirm-save" ${busy ? 'disabled' : ''}>${busy ? '保存中...' : '确认加密保存'}</button>
                <button class="agy-pm-btn" data-act="cancel">取消</button>
              </div>
            ` : `
              <div class="agy-pm-row">
                <div class="agy-pm-input-wrap">
                  <input class="agy-pm-input" data-role="pwd" type="${showPwd ? 'text' : 'password'}" placeholder="${isSetup ? '请设置金库密码（至少 4 位）' : '输入个人档案密码或恢复密钥'}" autocomplete="off" />
                  <button class="agy-pm-eye" data-act="toggle-eye" type="button" title="显示/隐藏">${showPwd ? '🙈' : '👁️'}</button>
                </div>
                ${isSetup ? `
                  <div class="agy-pm-input-wrap">
                    <input class="agy-pm-input" data-role="pwd2" type="${showPwd ? 'text' : 'password'}" placeholder="再次确认密码" autocomplete="off" />
                  </div>
                ` : `
                  <div class="agy-pm-dur-wrap">
                    <button class="agy-pm-select" type="button" data-act="toggle-dur" title="解锁有效时长">
                      <span data-role="dur-label">${selectedDuration} 分钟</span>
                      <span>⌄</span>
                    </button>
                    <div class="agy-pm-dur-menu ${durationMenuOpen ? 'open' : ''}" data-role="dur-menu">
                      ${[5, 15, 30, 60].map((m) => `
                        <button type="button" class="agy-pm-dur-opt ${selectedDuration === m ? 'active' : ''}" data-dur-val="${m}">
                          <span>${m} 分钟</span>
                          ${selectedDuration === m ? '<span>✓</span>' : ''}
                        </button>`).join('')}
                    </div>
                  </div>
                `}
                <button class="agy-pm-btn primary" data-act="submit-pwd" ${busy ? 'disabled' : ''}>${busy ? '校验中...' : (isSetup ? '加密建档' : '解锁并继续')}</button>
              </div>
            `}
            ${errorMsg ? `<p class="agy-pm-error">⚠️ ${esc(errorMsg)}</p>` : ''}
            <div class="agy-pm-foot">
              <span>零明文落盘 · 密码不会发送给 AI</span>
              <span>忘记密码？可在 AGY Dock 插件设置页通过验证器/恢复密钥找回</span>
            </div>
          </div>`;

        bindActions(wrap);
        const restoredPwd = shadow.querySelector('[data-role="pwd"]');
        const restoredPwd2 = shadow.querySelector('[data-role="pwd2"]');
        if (restoredPwd && prevPwdVal && !restoredPwd.value) restoredPwd.value = prevPwdVal;
        if (restoredPwd2 && prevPwd2Val && !restoredPwd2.value) restoredPwd2.value = prevPwd2Val;
        if (scrolledRequestId !== req.requestId) {
          scrolledRequestId = req.requestId;
          try { host.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch {}
          setTimeout(() => {
            try { shadow.querySelector('[data-role="pwd"]')?.focus(); } catch {}
          }, 50);
        }
        return;
      }

      // Case 3: Vault currently unlocked -> sleek compact pill
      if (state.vaultUnlocked) {
        const rem = Math.max(0, Math.ceil(((state.expiresAt || 0) - Date.now()) / 1000));
        wrap.innerHTML = `
          <div class="agy-pm-pill-bar">
            <span>🟢 个人档案已在内存中解锁 · 剩余 <strong>${formatRem(rem)}</strong></span>
            <button class="agy-pm-btn danger" style="padding:3px 10px;font-size:11.5px;" data-act="lock-now">🔒 立即锁定</button>
          </div>`;
        bindActions(wrap);
        return;
      }

      // Case 4: First-install onboarding banner
      if (!state.vaultInitialized && state.showOnboarding && !state.onboardingDismissed) {
        wrap.innerHTML = `
          <div class="agy-pm-card">
            <div class="agy-pm-head">
              <div class="agy-pm-title-row">👋 欢迎使用个人档案与记忆库 <span class="agy-pm-badge">首次引导</span></div>
              <button class="agy-pm-btn ghost" data-act="dismiss-onboarding">不再提示</button>
            </div>
            <p class="agy-pm-desc">检测到您尚未建立个人档案。您可以直接把简历、成绩单、报名表等文件发给 AI 帮您自动整理并加密保存，或前往 AGY Dock「我的插件 → 管理 → 插件设置」导入旧版档案（vault.enc）。</p>
            <div class="agy-pm-row">
              <button class="agy-pm-btn primary" data-act="ask-ai-onboard">让 AI 帮我建档</button>
              <button class="agy-pm-btn" data-act="dismiss-onboarding">稍后再说</button>
            </div>
          </div>`;
        bindActions(wrap);
      }
    }

    function bindActions(wrap) {
      wrap.querySelectorAll('[data-act]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = btn.getAttribute('data-act');
          if (act === 'toggle-eye') {
            showPwd = !showPwd;
            const p1 = shadow.querySelector('[data-role="pwd"]');
            const p2 = shadow.querySelector('[data-role="pwd2"]');
            if (p1) p1.type = showPwd ? 'text' : 'password';
            if (p2) p2.type = showPwd ? 'text' : 'password';
            btn.textContent = showPwd ? '🙈' : '👁️';
            p1?.focus();
          } else if (act === 'toggle-dur') {
            durationMenuOpen = !durationMenuOpen;
            const menu = shadow.querySelector('[data-role="dur-menu"]');
            if (menu) menu.classList.toggle('open', durationMenuOpen);
          } else if (act === 'cancel') {
            durationMenuOpen = false;
            errorMsg = '';
            busy = false;
            sendBridge({ action: 'cancel', requestId: state.pendingRequest?.requestId });
          } else if (act === 'submit-pwd') {
            durationMenuOpen = false;
            const pwdEl = shadow.querySelector('[data-role="pwd"]');
            const pwd2El = shadow.querySelector('[data-role="pwd2"]');
            const pwd = pwdEl ? pwdEl.value : '';
            if (!pwd) {
              errorMsg = '请输入密码';
              render();
              return;
            }
            if (pwd2El && pwd !== pwd2El.value) {
              errorMsg = '两次输入的密码不一致';
              render();
              return;
            }
            errorMsg = '';
            busy = true;
            render();
            sendBridge({
              action: 'submit',
              requestId: state.pendingRequest?.requestId,
              password: pwd,
              durationMinutes: selectedDuration || Number(state.unlockMinutes || 15),
            });
          } else if (act === 'confirm-save') {
            errorMsg = '';
            busy = true;
            render();
            sendBridge({ action: 'confirm-save', requestId: state.pendingRequest?.requestId });
          } else if (act === 'lock-now') {
            sendBridge({ action: 'lock' });
          } else if (act === 'dismiss-onboarding') {
            sendBridge({ action: 'dismiss-onboarding' });
          } else if (act === 'ask-ai-onboard') {
            const ok = fillPromptInChat('请帮我建立加密个人档案，我将把个人资料文件发给你提取整理。');
            if (!ok) {
              errorMsg = '已复制引导语到剪贴板，请直接粘贴发送给 AI 并附带您的个人文件。';
              render();
            }
          } else if (act === 'copy-rec') {
            try { navigator.clipboard?.writeText(createdRecoveryKey); } catch {}
            btn.textContent = '已复制 ✓';
          } else if (act === 'close-rec') {
            createdRecoveryKey = '';
            render();
          }
        });
      });

      wrap.querySelectorAll('[data-dur-val]').forEach((optBtn) => {
        optBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectedDuration = Number(optBtn.getAttribute('data-dur-val')) || 15;
          durationMenuOpen = false;
          const lbl = shadow.querySelector('[data-role="dur-label"]');
          if (lbl) lbl.textContent = `${selectedDuration} 分钟`;
          const menu = shadow.querySelector('[data-role="dur-menu"]');
          if (menu) menu.classList.remove('open');
          wrap.querySelectorAll('[data-dur-val]').forEach((b) => {
            const active = Number(b.getAttribute('data-dur-val')) === selectedDuration;
            b.classList.toggle('active', active);
            b.innerHTML = `<span>${b.getAttribute('data-dur-val')} 分钟</span>${active ? '<span>✓</span>' : ''}`;
          });
        });
      });

      const cardBox = shadow.querySelector('.agy-pm-card');
      if (cardBox) {
        cardBox.addEventListener('click', () => {
          if (durationMenuOpen) {
            durationMenuOpen = false;
            shadow.querySelector('[data-role="dur-menu"]')?.classList.remove('open');
          }
        });
      }

      const pwdInput = shadow.querySelector('[data-role="pwd"]');
      if (pwdInput) {
        pwdInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            shadow.querySelector('[data-act="submit-pwd"]')?.click();
          }
        });
      }
    }

    window.__agyProfileMemoryUpdate = (nextState) => {
      const prevReqId = state.pendingRequest?.requestId;
      state = nextState || {};
      if (state.lastError && state.lastErrorFor === prevReqId) {
        errorMsg = state.lastError;
        busy = false;
      } else if (!state.pendingRequest || state.pendingRequest.requestId !== prevReqId) {
        errorMsg = '';
        busy = false;
      }
      if (state.createdRecoveryKey) {
        createdRecoveryKey = state.createdRecoveryKey;
      }
      render();
    };

    window.__agyProfileMemoryDispose = () => {
      if (observer) observer.disconnect();
      if (mountTimer) clearTimeout(mountTimer);
      if (countdownTimer) clearInterval(countdownTimer);
      if (host && host.isConnected) host.remove();
      host = null;
      shadow = null;
      delete window.__agyProfileMemoryUpdate;
      delete window.__agyProfileMemoryDispose;
    };

    observer = new MutationObserver(() => {
      if (!shouldShowCard()) return;
      if (mountTimer) return;
      mountTimer = setTimeout(() => {
        mountTimer = null;
        if (!host || !host.isConnected) render();
      }, 220);
    });
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

    countdownTimer = setInterval(() => {
      if (state.vaultUnlocked && !state.pendingRequest && !createdRecoveryKey) {
        if (Date.now() >= (state.expiresAt || 0)) {
          state.vaultUnlocked = false;
          render();
        } else {
          const pill = shadow?.querySelector('.agy-pm-pill-bar strong');
          if (pill) {
            pill.textContent = formatRem(Math.ceil((state.expiresAt - Date.now()) / 1000));
          }
        }
      }
    }, 1000);

    render();
  }

  return `(() => {\n"use strict";\n(${clientRuntime.toString()})(${JSON.stringify(css)}, ${JSON.stringify(initialState)});\n})();`;
}

module.exports = { buildInjectedCardScript };
