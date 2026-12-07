const LOCAL_BASE = 'http://localhost:3780';

const statusBox = document.getElementById('statusBox');
const syncBtn = document.getElementById('syncBtn');
const openSunoBtn = document.getElementById('openSunoBtn');
const openAppBtn = document.getElementById('openAppBtn');

let foundCredentials = null;

function setStatus(text, cls = '') {
  statusBox.className = `status ${cls}`;
  statusBox.textContent = text;
}

async function readSunoCookies() {
  const [clerkCookies, sunoCookies] = await Promise.all([
    chrome.cookies.getAll({ url: 'https://clerk.suno.com' }),
    chrome.cookies.getAll({ url: 'https://suno.com' }),
  ]);

  const clientCookie =
    clerkCookies.find((c) => c.name === '__client') ||
    sunoCookies.find((c) => c.name === '__client');

  const sessionCookie =
    sunoCookies.find((c) => c.name === '__session') ||
    clerkCookies.find((c) => c.name === '__session');

  if (!clientCookie && !sessionCookie) {
    return null;
  }

  return {
    sunoCookie: clientCookie ? `__client=${clientCookie.value}` : '',
    sunoToken: sessionCookie ? sessionCookie.value : '',
  };
}

async function init() {
  try {
    foundCredentials = await readSunoCookies();
    if (!foundCredentials) {
      setStatus('Chưa thấy phiên đăng nhập Suno. Hãy bấm "Mở suno.com để đăng nhập" trước.', 'warn');
      syncBtn.disabled = true;
      return;
    }

    setStatus('Đã phát hiện tài khoản Suno đang đăng nhập! Bấm nút bên dưới để liên kết.', 'ok');
    syncBtn.disabled = false;
  } catch (err) {
    setStatus(`Không đọc được cookie Suno: ${err.message}`, 'err');
  }
}

syncBtn.addEventListener('click', async () => {
  if (!foundCredentials) return;
  syncBtn.disabled = true;
  setStatus('Đang liên kết với SunoFlow Studio (localhost:3780)...');

  try {
    const res = await fetch(`${LOCAL_BASE}/api/suno/connect-extension`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(foundCredentials),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.message || `HTTP ${res.status}`);
    }

    const who = data.username || data.email || 'Tài khoản Suno';
    const credits = data.creditsLeft !== null && data.creditsLeft !== undefined ? ` (${data.creditsLeft} credits)` : '';
    setStatus(`Liên kết thành công: ${who}${credits}! Bạn có thể quay lại SunoFlow Studio.`, 'ok');
  } catch (err) {
    const msg =
      err.message.includes('Failed to fetch')
        ? 'Không kết nối được localhost:3780. Hãy chắc chắn bạn đã chạy npm start.'
        : err.message;
    setStatus(`Lỗi: ${msg}`, 'err');
  } finally {
    syncBtn.disabled = false;
  }
});

openSunoBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://suno.com' });
});

openAppBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: LOCAL_BASE });
});

init();
