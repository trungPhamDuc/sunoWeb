const fs = require('fs');
const path = require('path');

const SUNO_API_BASE = 'https://studio-api.prod.suno.com';
const CLERK_API_BASE = 'https://clerk.suno.com';
const CLERK_JS_VERSION = '5.35.0';

const COPYRIGHT_KEYWORDS = [
  'copyright',
  'artist',
  'matched',
  'match',
  'flagged',
  'blocked',
  'protected',
  'moderation',
  'trademark',
];

class SunoPushError extends Error {
  constructor(message, { code = 'SUNO_ERROR', status = 500, details = null } = {}) {
    super(message);
    this.name = 'SunoPushError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function isCopyrightMessage(text) {
  const lower = String(text || '').toLowerCase();
  return COPYRIGHT_KEYWORDS.some((kw) => lower.includes(kw));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function commonSunoHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    Origin: 'https://suno.com',
    Referer: 'https://suno.com/',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
}

/**
 * Đổi Clerk Cookie (__client) lấy session JWT ngắn hạn từ clerk.suno.com
 */
async function exchangeClerkCookieForJwt(rawCookie) {
  const cookieHeader = rawCookie.includes('=')
    ? rawCookie.trim()
    : `__client=${rawCookie.trim()}`;

  const clientRes = await fetch(
    `${CLERK_API_BASE}/v1/client?_clerk_js_version=${CLERK_JS_VERSION}`,
    {
      method: 'GET',
      headers: {
        Cookie: cookieHeader,
        Origin: 'https://suno.com',
        Referer: 'https://suno.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    }
  );

  const clientJson = await clientRes.json().catch(() => ({}));
  if (!clientRes.ok) {
    throw new SunoPushError(
      `Không thể xác thực Clerk cookie (HTTP ${clientRes.status}). Hãy đăng nhập lại suno.com và cập nhật cookie/token.`,
      { code: 'AUTH_FAILED', status: clientRes.status, details: clientJson }
    );
  }

  const sessions = clientJson?.response?.sessions || [];
  const activeSession =
    sessions.find((s) => s.id === clientJson?.response?.last_active_session_id) ||
    sessions.find((s) => s.status === 'active') ||
    sessions[0];

  if (!activeSession?.id) {
    throw new SunoPushError(
      'Cookie Suno không có phiên đăng nhập hoạt động. Hãy mở suno.com, đăng nhập rồi copy lại __client cookie hoặc Bearer token.',
      { code: 'NO_ACTIVE_SESSION', status: 401, details: clientJson }
    );
  }

  const tokenRes = await fetch(
    `${CLERK_API_BASE}/v1/client/sessions/${activeSession.id}/tokens?_clerk_js_version=${CLERK_JS_VERSION}`,
    {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        Origin: 'https://suno.com',
        Referer: 'https://suno.com/',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    }
  );

  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson?.jwt) {
    throw new SunoPushError(
      `Không lấy được JWT phiên Suno (HTTP ${tokenRes.status}).`,
      { code: 'TOKEN_EXCHANGE_FAILED', status: tokenRes.status, details: tokenJson }
    );
  }

  return {
    jwt: tokenJson.jwt,
    sessionId: activeSession.id,
    user: activeSession.user || null,
  };
}

async function resolveSunoToken(settings) {
  if (settings.sunoCookie && settings.sunoCookie.trim()) {
    try {
      const exchanged = await exchangeClerkCookieForJwt(settings.sunoCookie);
      return exchanged;
    } catch (err) {
      if (settings.sunoToken && settings.sunoToken.trim()) {
        return {
          jwt: settings.sunoToken.replace(/^Bearer\s+/i, '').trim(),
          sessionId: null,
          user: null,
          fallbackUsed: true,
        };
      }
      throw err;
    }
  }

  if (settings.sunoToken && settings.sunoToken.trim()) {
    return {
      jwt: settings.sunoToken.replace(/^Bearer\s+/i, '').trim(),
      sessionId: null,
      user: null,
    };
  }

  throw new SunoPushError(
    'Chưa cấu hình tài khoản Suno (Cookie hoặc Bearer Token). Hãy vào "Kết nối Suno" để đăng nhập.',
    { code: 'NOT_CONNECTED', status: 401 }
  );
}

async function verifyConnection(settings) {
  if (settings.sunoMode === 'local_only') {
    return {
      connected: false,
      mode: 'local_only',
      message: 'Đang chạy ở chế độ xử lý cục bộ (Offline).',
    };
  }

  if (settings.sunoMode === 'custom_api') {
    if (!settings.customApiBaseUrl) {
      throw new SunoPushError('Chưa nhập Custom API Base URL.', { code: 'MISSING_CONFIG', status: 400 });
    }
    return {
      connected: true,
      mode: 'custom_api',
      baseUrl: settings.customApiBaseUrl,
      message: 'Đã cấu hình Custom Suno API Gateway.',
    };
  }

  const { jwt, user } = await resolveSunoToken(settings);
  const res = await fetch(`${SUNO_API_BASE}/api/billing/info/`, {
    method: 'GET',
    headers: commonSunoHeaders(jwt),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new SunoPushError(
      `Suno từ chối xác thực (HTTP ${res.status}). Token/Cookie có thể đã hết hạn hoặc bị chặn.`,
      { code: 'AUTH_FAILED', status: res.status, details: data }
    );
  }

  return {
    connected: true,
    mode: 'suno_session',
    creditsLeft: data.total_credits_left ?? data.credits ?? null,
    plan: data.plan?.name || (data.is_active ? 'Pro/Active' : 'Free'),
    email: user?.email_addresses?.[0]?.email_address || null,
    username: user?.username || user?.first_name || null,
    raw: data,
  };
}

async function pushViaSunoSession(filePath, meta, settings) {
  const { jwt } = await resolveSunoToken(settings);
  const ext = path.extname(filePath).replace('.', '') || 'mp3';
  const filename = path.basename(filePath);

  // Bước 1: Xin presigned upload URL từ Suno
  const initRes = await fetch(`${SUNO_API_BASE}/api/uploads/audio/`, {
    method: 'POST',
    headers: {
      ...commonSunoHeaders(jwt),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ extension: ext }),
  });

  const initJson = await initRes.json().catch(() => ({}));
  if (!initRes.ok || !initJson?.url || !initJson?.id) {
    const msg = initJson?.detail || initJson?.error || `HTTP ${initRes.status}`;
    if (isCopyrightMessage(msg)) {
      throw new SunoPushError('Bài trùng bản quyền trên Suno.', {
        code: 'COPYRIGHT_MATCH',
        status: initRes.status,
        details: initJson,
      });
    }
    throw new SunoPushError(`Khởi tạo upload Suno thất bại: ${msg}`, {
      code: initRes.status === 401 || initRes.status === 403 ? 'AUTH_FAILED' : 'UPLOAD_INIT_FAILED',
      status: initRes.status,
      details: initJson,
    });
  }

  // Bước 2: Upload binary MP3 lên S3/GCS presigned URL
  const fileBuffer = fs.readFileSync(filePath);
  const form = new FormData();
  if (initJson.fields && typeof initJson.fields === 'object') {
    for (const [k, v] of Object.entries(initJson.fields)) {
      form.append(k, String(v));
    }
  }
  form.append('file', new Blob([fileBuffer], { type: 'audio/mpeg' }), filename);

  const storageRes = await fetch(initJson.url, {
    method: 'POST',
    body: form,
  });

  if (!storageRes.ok) {
    const text = await storageRes.text().catch(() => '');
    throw new SunoPushError(`Upload file lên storage Suno thất bại (HTTP ${storageRes.status}).`, {
      code: 'STORAGE_UPLOAD_FAILED',
      status: storageRes.status,
      details: text,
    });
  }

  // Bước 3: Báo Suno hoàn tất upload để phân tích audio
  const finishRes = await fetch(`${SUNO_API_BASE}/api/uploads/audio/${initJson.id}/upload-finish`, {
    method: 'POST',
    headers: {
      ...commonSunoHeaders(jwt),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      upload_type: 'file_upload',
      upload_filename: filename,
    }),
  });

  const finishJson = await finishRes.json().catch(() => ({}));
  if (!finishRes.ok) {
    const msg = finishJson?.detail || finishJson?.error || `HTTP ${finishRes.status}`;
    if (isCopyrightMessage(msg)) {
      throw new SunoPushError('Bài trùng bản quyền. Hãy thử kiểu xử lý biến âm mạnh hơn.', {
        code: 'COPYRIGHT_MATCH',
        status: finishRes.status,
        details: finishJson,
      });
    }
    throw new SunoPushError(`Xác nhận upload Suno thất bại: ${msg}`, {
      code: 'UPLOAD_FINISH_FAILED',
      status: finishRes.status,
      details: finishJson,
    });
  }

  // Bước 4: Poll trạng thái kiểm duyệt audio upload của Suno
  let uploadStatus = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await sleep(2000);
    const pollRes = await fetch(`${SUNO_API_BASE}/api/uploads/audio/${initJson.id}/`, {
      method: 'GET',
      headers: commonSunoHeaders(jwt),
    });
    const pollJson = await pollRes.json().catch(() => ({}));

    const errText = pollJson?.error_message || pollJson?.detail || pollJson?.error || '';
    if (pollJson?.status === 'error' || errText) {
      if (isCopyrightMessage(errText)) {
        throw new SunoPushError(`Suno phát hiện trùng bản quyền: ${errText}`, {
          code: 'COPYRIGHT_MATCH',
          status: 422,
          details: pollJson,
        });
      }
      throw new SunoPushError(`Suno từ chối file upload: ${errText || 'unknown error'}`, {
        code: 'UPLOAD_REJECTED',
        status: 422,
        details: pollJson,
      });
    }

    if (pollJson?.status === 'complete') {
      uploadStatus = pollJson;
      break;
    }
  }

  if (!uploadStatus) {
    throw new SunoPushError('Hết thời gian chờ Suno xử lý file upload.', {
      code: 'UPLOAD_TIMEOUT',
      status: 504,
    });
  }

  const uploadedClipId = uploadStatus.clip_id || uploadStatus.id || initJson.id;
  const pushAction = meta.pushAction || settings.defaultPushAction || 'upload_cover';

  if (pushAction === 'upload_only') {
    return {
      ok: true,
      mode: 'suno_session',
      uploadId: initJson.id,
      clipId: uploadedClipId,
      sunoUrl: `https://suno.com/song/${uploadedClipId}`,
      links: [`https://suno.com/song/${uploadedClipId}`],
      status: 'uploaded',
    };
  }

  // Bước 5: Tạo bài Cover / Remix từ audio đã upload với lời đã mã hoá
  const genRes = await fetch(`${SUNO_API_BASE}/api/generate/v2/`, {
    method: 'POST',
    headers: {
      ...commonSunoHeaders(jwt),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt: meta.lyrics || '',
      tags: meta.tags || 'acoustic, ballad, vietnamese',
      title: meta.title || filename.replace(/\.[^.]+$/, ''),
      mv: meta.modelVersion || settings.defaultModelVersion || 'chirp-v4',
      cover_clip_id: uploadedClipId,
      task: 'upload_cover',
      make_instrumental: Boolean(meta.instrumental),
      generation_type: 'TEXT',
    }),
  });

  const genJson = await genRes.json().catch(() => ({}));
  if (!genRes.ok) {
    const msg = genJson?.detail || genJson?.error || `HTTP ${genRes.status}`;
    if (isCopyrightMessage(msg)) {
      throw new SunoPushError(`Suno báo trùng bản quyền khi tạo bài: ${msg}`, {
        code: 'COPYRIGHT_MATCH',
        status: genRes.status,
        details: genJson,
      });
    }
    throw new SunoPushError(`Tạo Cover trên Suno thất bại: ${msg}`, {
      code: 'GENERATE_FAILED',
      status: genRes.status,
      details: genJson,
    });
  }

  const clips = Array.isArray(genJson?.clips) ? genJson.clips : [];
  const links = clips.map((c) => `https://suno.com/s/${c.id}`);

  return {
    ok: true,
    mode: 'suno_session',
    uploadId: initJson.id,
    clipId: clips[0]?.id || uploadedClipId,
    sunoUrl: links[0] || `https://suno.com/song/${uploadedClipId}`,
    links,
    status: 'generated',
    raw: genJson,
  };
}

async function pushViaCustomApi(filePath, meta, settings) {
  const base = String(settings.customApiBaseUrl || '').replace(/\/+$/, '');
  const endpoint = `${base}${settings.customUploadPath || '/api/uploads/audio'}`;
  if (!base) {
    throw new SunoPushError('Chưa cấu hình Custom API Base URL.', {
      code: 'MISSING_CONFIG',
      status: 400,
    });
  }

  const fileBuffer = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('file', new Blob([fileBuffer], { type: 'audio/mpeg' }), path.basename(filePath));
  form.append('title', meta.title || '');
  form.append('tags', meta.tags || '');
  form.append('lyrics', meta.lyrics || '');
  form.append('model_version', meta.modelVersion || settings.defaultModelVersion || 'chirp-v4');

  const headers = {};
  if (settings.customApiKey) {
    headers.Authorization = `Bearer ${settings.customApiKey}`;
  }

  const res = await fetch(endpoint, { method: 'POST', headers, body: form });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const msg = data?.error || data?.message || data?.detail || `HTTP ${res.status}`;
    if (isCopyrightMessage(msg)) {
      throw new SunoPushError(`Custom API báo trùng bản quyền: ${msg}`, {
        code: 'COPYRIGHT_MATCH',
        status: res.status,
        details: data,
      });
    }
    throw new SunoPushError(`Custom API lỗi: ${msg}`, {
      code: 'CUSTOM_API_ERROR',
      status: res.status,
      details: data,
    });
  }

  const clipId = data.clipId || data.id || data?.clips?.[0]?.id || '';
  const sunoUrl = data.sunoUrl || data.url || (clipId ? `https://suno.com/s/${clipId}` : '');

  return {
    ok: true,
    mode: 'custom_api',
    clipId,
    sunoUrl,
    links: sunoUrl ? [sunoUrl] : [],
    status: 'generated',
    raw: data,
  };
}

async function pushAudioToSuno(filePath, meta, settings) {
  if (settings.sunoMode === 'local_only') {
    throw new SunoPushError(
      'Đang ở chế độ Offline. Hãy kết nối tài khoản Suno hoặc tải file đã biến âm về để upload thủ công.',
      { code: 'LOCAL_ONLY', status: 400 }
    );
  }
  if (settings.sunoMode === 'custom_api') {
    return pushViaCustomApi(filePath, meta, settings);
  }
  return pushViaSunoSession(filePath, meta, settings);
}

module.exports = {
  SunoPushError,
  verifyConnection,
  pushAudioToSuno,
};
