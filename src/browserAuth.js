const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const { DATA_DIR } = require('./config');

const PROFILE_DIR = path.join(DATA_DIR, 'suno-browser-profile');

let activeSession = {
  status: 'idle', // 'idle' | 'waiting_for_login' | 'verifying' | 'connected' | 'error' | 'canceled'
  message: '',
  browserName: null,
  account: null,
  proc: null,
  timer: null,
  port: null,
};

function findBrowserExecutable() {
  const candidates = [
    { name: 'Google Chrome', path: path.join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe') },
    { name: 'Google Chrome', path: path.join(process.env['ProgramFiles(x86)'] || '', 'Google/Chrome/Application/chrome.exe') },
    { name: 'Google Chrome', path: path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe') },
    { name: 'Microsoft Edge', path: path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe') },
    { name: 'Microsoft Edge', path: path.join(process.env.ProgramFiles || '', 'Microsoft/Edge/Application/msedge.exe') },
  ];

  for (const item of candidates) {
    if (item.path && fs.existsSync(item.path)) {
      return item;
    }
  }
  return null;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function cdpCommand(wsUrl, method, params = {}, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = Math.floor(Math.random() * 1e9);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error(`CDP timeout: ${method}`));
    }, timeoutMs);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id, method, params }));
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.id === id) {
          clearTimeout(timer);
          try { ws.close(); } catch {}
          if (msg.error) {
            reject(new Error(msg.error.message || 'CDP error'));
          } else {
            resolve(msg.result || {});
          }
        }
      } catch {}
    });

    ws.addEventListener('error', (err) => {
      clearTimeout(timer);
      reject(new Error(err?.message || 'CDP WebSocket error'));
    });
  });
}

async function getBrowserWsUrl(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.webSocketDebuggerUrl) throw new Error('Missing webSocketDebuggerUrl');
  return data.webSocketDebuggerUrl;
}

function extractSunoAuthFromCookies(cookies) {
  const sunoCookies = (cookies || []).filter((c) => {
    const d = String(c.domain || '').toLowerCase();
    return d.includes('suno.com') || d.includes('suno.ai');
  });

  const clientCookie =
    sunoCookies.find((c) => c.name === '__client' && String(c.domain).includes('clerk.suno')) ||
    sunoCookies.find((c) => c.name === '__client');

  const sessionCookie =
    sunoCookies.find((c) => c.name === '__session' && String(c.domain).includes('suno.com')) ||
    sunoCookies.find((c) => c.name === '__session');

  return {
    sunoCookie: clientCookie?.value ? `__client=${clientCookie.value}` : '',
    sunoToken: sessionCookie?.value || '',
    hasSession: Boolean(sessionCookie?.value),
    signature: `${clientCookie?.value || ''}|${sessionCookie?.value || ''}`,
  };
}

function cleanupSessionTimers() {
  if (activeSession.timer) {
    clearInterval(activeSession.timer);
    activeSession.timer = null;
  }
}

async function closeBrowserInstance() {
  cleanupSessionTimers();
  if (activeSession.port) {
    try {
      const wsUrl = await getBrowserWsUrl(activeSession.port);
      await cdpCommand(wsUrl, 'Browser.close', {}, 1500);
    } catch {}
  }
  if (activeSession.proc && !activeSession.proc.killed) {
    try { activeSession.proc.kill(); } catch {}
  }
  activeSession.proc = null;
  activeSession.port = null;
}

async function startBrowserLogin({ store, sunoClient }) {
  const browser = findBrowserExecutable();
  if (!browser) {
    throw new Error('Không tìm thấy Google Chrome hoặc Microsoft Edge trên máy.');
  }

  await closeBrowserInstance();
  fs.mkdirSync(PROFILE_DIR, { recursive: true });

  const port = await findFreePort();
  const args = [
    `--user-data-dir=${PROFILE_DIR}`,
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1100,780',
    'https://suno.com/sign-in',
  ];

  const proc = spawn(browser.path, args, {
    detached: false,
    stdio: 'ignore',
  });

  activeSession = {
    status: 'waiting_for_login',
    message: `Đã mở ${browser.name}. Hãy đăng nhập Google / Suno trong cửa sổ vừa hiện ra...`,
    browserName: browser.name,
    account: null,
    proc,
    timer: null,
    port,
  };

  let lastCheckedSig = '';
  let busyChecking = false;

  proc.on('exit', () => {
    cleanupSessionTimers();
    activeSession.proc = null;
    activeSession.port = null;
    if (activeSession.status === 'waiting_for_login' || activeSession.status === 'verifying') {
      activeSession.status = 'canceled';
      activeSession.message = 'Cửa sổ đăng nhập đã đóng trước khi hoàn tất.';
    }
  });

  activeSession.timer = setInterval(async () => {
    if (busyChecking || activeSession.status !== 'waiting_for_login') return;
    busyChecking = true;
    try {
      const wsUrl = await getBrowserWsUrl(port);
      const res = await cdpCommand(wsUrl, 'Storage.getCookies', {});
      const extracted = extractSunoAuthFromCookies(res.cookies);

      // Chỉ thử verify khi có __session hoặc cookie __client vừa thay đổi sau khi login
      if ((!extracted.sunoCookie && !extracted.sunoToken) || extracted.signature === lastCheckedSig) {
        return;
      }
      if (!extracted.hasSession && !extracted.sunoCookie) {
        return;
      }

      lastCheckedSig = extracted.signature;
      activeSession.status = 'verifying';
      activeSession.message = 'Phát hiện phiên Suno mới, đang xác thực tài khoản...';

      const candidateSettings = {
        ...store.getSettings(),
        sunoMode: 'suno_session',
        sunoCookie: extracted.sunoCookie,
        sunoToken: extracted.sunoToken,
      };

      try {
        const verified = await sunoClient.verifyConnection(candidateSettings);
        if (verified.connected) {
          const account = {
            username: verified.username || null,
            email: verified.email || null,
            creditsLeft: verified.creditsLeft ?? null,
            plan: verified.plan || null,
            verifiedAt: new Date().toISOString(),
          };

          store.saveSettings({
            sunoMode: 'suno_session',
            sunoCookie: extracted.sunoCookie,
            sunoToken: extracted.sunoToken,
            lastVerifiedAccount: account,
          });

          activeSession.status = 'connected';
          activeSession.account = account;
          activeSession.message = `Đăng nhập thành công${account.username ? `: ${account.username}` : ''}!`;
          await closeBrowserInstance();
          return;
        }
      } catch {
        // Chưa đăng nhập xong (ví dụ cookie __client chưa có session hoạt động) -> tiếp tục chờ
        activeSession.status = 'waiting_for_login';
        activeSession.message = `Đang chờ bạn hoàn tất đăng nhập trên ${browser.name}...`;
      }
    } catch {
      // CDP chưa sẵn sàng ở 1-2 giây đầu -> bỏ qua
    } finally {
      busyChecking = false;
    }
  }, 1500);

  return getBrowserLoginStatus();
}

async function cancelBrowserLogin() {
  activeSession.status = 'canceled';
  activeSession.message = 'Đã huỷ phiên đăng nhập trình duyệt.';
  await closeBrowserInstance();
  return getBrowserLoginStatus();
}

function getBrowserLoginStatus() {
  return {
    status: activeSession.status,
    message: activeSession.message,
    browserName: activeSession.browserName,
    account: activeSession.account,
  };
}

module.exports = {
  startBrowserLogin,
  cancelBrowserLogin,
  getBrowserLoginStatus,
};
