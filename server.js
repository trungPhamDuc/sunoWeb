const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const {
  PORT,
  UPLOADS_DIR,
  PROCESSED_DIR,
  EXPORTS_DIR,
  ALLOWED_AUDIO_EXTS,
  PROCESSING_PRESETS,
  FALLBACK_ORDER,
} = require('./src/config');
const store = require('./src/store');
const audioEngine = require('./src/audioEngine');
const lyricsCipher = require('./src/lyricsCipher');
const sunoClient = require('./src/sunoClient');
const browserAuth = require('./src/browserAuth');

const app = express();
app.use(express.json({ limit: '5mb' }));

// Chỉ cho phép CORS từ Extension cục bộ (Chrome/Edge) hoặc chính localhost
app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  if (
    origin.startsWith('chrome-extension://') ||
    origin.startsWith('edge-extension://') ||
    origin === `http://localhost:${PORT}` ||
    origin === `http://127.0.0.1:${PORT}`
  ) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});

// Cấu hình Multer upload (không giới hạn số lần / credit)
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.mp3';
    const base = path
      .basename(file.originalname || 'track', ext)
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .slice(0, 60);
    cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${base}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 }, // 200 MB / file
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_AUDIO_EXTS.has(ext)) {
      return cb(new Error(`Định dạng không hỗ trợ (${ext}). Chỉ nhận: ${[...ALLOWED_AUDIO_EXTS].join(', ')}`));
    }
    return cb(null, true);
  },
});

function maskSecret(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  if (s.length <= 12) return '••••••••';
  return `${s.slice(0, 6)}••••••${s.slice(-6)}`;
}

function sanitizeSettingsForClient(settings) {
  return {
    sunoMode: settings.sunoMode,
    hasSunoToken: Boolean(settings.sunoToken),
    sunoTokenPreview: maskSecret(settings.sunoToken),
    hasSunoCookie: Boolean(settings.sunoCookie),
    sunoCookiePreview: maskSecret(settings.sunoCookie),
    customApiBaseUrl: settings.customApiBaseUrl || '',
    hasCustomApiKey: Boolean(settings.customApiKey),
    customApiKeyPreview: maskSecret(settings.customApiKey),
    customUploadPath: settings.customUploadPath || '/api/uploads/audio',
    customGeneratePath: settings.customGeneratePath || '/api/generate/upload-cover',
    defaultModelVersion: settings.defaultModelVersion || 'chirp-v4',
    defaultPushAction: settings.defaultPushAction || 'upload_cover',
    autoFallbackOnCopyright: settings.autoFallbackOnCopyright !== false,
    lastVerifiedAccount: settings.lastVerifiedAccount || null,
    extensionPath: path.resolve(__dirname, 'extension'),
  };
}

function serializeTrack(track) {
  if (!track) return null;
  return {
    ...track,
    originalUrl: track.originalFilename ? `/media/uploads/${encodeURIComponent(track.originalFilename)}` : null,
    processedUrl: track.processedFilename ? `/media/processed/${encodeURIComponent(track.processedFilename)}` : null,
  };
}

// Serve static files & media with range support
app.use(express.static(path.join(__dirname, 'public')));
app.use('/media/uploads', express.static(UPLOADS_DIR));
app.use('/media/processed', express.static(PROCESSED_DIR));
app.use('/media/exports', express.static(EXPORTS_DIR));

app.get('/api/health', (_req, res) => {
  const settings = store.getSettings();
  res.json({
    ok: true,
    unlimitedCredits: true,
    presets: PROCESSING_PRESETS,
    fallbackOrder: FALLBACK_ORDER,
    settings: sanitizeSettingsForClient(settings),
  });
});

app.get('/api/presets', (_req, res) => {
  res.json({ presets: PROCESSING_PRESETS, fallbackOrder: FALLBACK_ORDER });
});

app.get('/api/settings', (_req, res) => {
  res.json({ settings: sanitizeSettingsForClient(store.getSettings()) });
});

app.post('/api/settings', (req, res) => {
  const body = req.body || {};
  const patch = {};

  if (['suno_session', 'custom_api', 'local_only'].includes(body.sunoMode)) {
    patch.sunoMode = body.sunoMode;
  }
  if (typeof body.sunoToken === 'string' && body.sunoToken.trim() && !body.sunoToken.includes('••••')) {
    patch.sunoToken = body.sunoToken.trim();
  }
  if (typeof body.sunoCookie === 'string' && body.sunoCookie.trim() && !body.sunoCookie.includes('••••')) {
    patch.sunoCookie = body.sunoCookie.trim();
  }
  if (body.clearAuth === true) {
    patch.sunoToken = '';
    patch.sunoCookie = '';
    patch.lastVerifiedAccount = null;
  }
  if (typeof body.customApiBaseUrl === 'string') {
    patch.customApiBaseUrl = body.customApiBaseUrl.trim();
  }
  if (typeof body.customApiKey === 'string' && body.customApiKey.trim() && !body.customApiKey.includes('••••')) {
    patch.customApiKey = body.customApiKey.trim();
  }
  if (typeof body.customUploadPath === 'string') {
    patch.customUploadPath = body.customUploadPath.trim() || '/api/uploads/audio';
  }
  if (typeof body.defaultModelVersion === 'string') {
    patch.defaultModelVersion = body.defaultModelVersion.trim() || 'chirp-v4';
  }
  if (['upload_only', 'upload_cover'].includes(body.defaultPushAction)) {
    patch.defaultPushAction = body.defaultPushAction;
  }
  if (typeof body.autoFallbackOnCopyright === 'boolean') {
    patch.autoFallbackOnCopyright = body.autoFallbackOnCopyright;
  }

  const saved = store.saveSettings(patch);
  res.json({ ok: true, settings: sanitizeSettingsForClient(saved) });
});

app.post('/api/suno/verify', async (_req, res) => {
  try {
    const result = await sunoClient.verifyConnection(store.getSettings());
    if (result.connected) {
      store.saveSettings({
        lastVerifiedAccount: {
          username: result.username || null,
          email: result.email || null,
          creditsLeft: result.creditsLeft ?? null,
          plan: result.plan || null,
          verifiedAt: new Date().toISOString(),
        },
      });
    }
    res.json({ ok: true, ...result, settings: sanitizeSettingsForClient(store.getSettings()) });
  } catch (err) {
    res.status(err.status || 500).json({
      ok: false,
      code: err.code || 'VERIFY_FAILED',
      message: err.message,
      details: err.details || null,
    });
  }
});

app.post('/api/suno/connect-extension', async (req, res) => {
  try {
    const body = req.body || {};
    const sunoCookie = typeof body.sunoCookie === 'string' ? body.sunoCookie.trim() : '';
    const sunoToken = typeof body.sunoToken === 'string' ? body.sunoToken.trim() : '';

    if (!sunoCookie && !sunoToken) {
      return res.status(400).json({
        ok: false,
        message: 'Không nhận được phiên đăng nhập Suno từ Extension.',
      });
    }

    const updated = store.saveSettings({
      sunoMode: 'suno_session',
      sunoCookie,
      sunoToken,
    });

    const verified = await sunoClient.verifyConnection(updated);
    store.saveSettings({
      lastVerifiedAccount: {
        username: verified.username || null,
        email: verified.email || null,
        creditsLeft: verified.creditsLeft ?? null,
        plan: verified.plan || null,
        verifiedAt: new Date().toISOString(),
      },
    });

    return res.json({
      ok: true,
      ...verified,
      settings: sanitizeSettingsForClient(store.getSettings()),
    });
  } catch (err) {
    return res.status(err.status || 500).json({
      ok: false,
      code: err.code || 'EXTENSION_CONNECT_FAILED',
      message: err.message,
    });
  }
});

app.post('/api/suno/browser-login/start', async (_req, res) => {
  try {
    const status = await browserAuth.startBrowserLogin({ store, sunoClient });
    res.json({ ok: true, ...status });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.get('/api/suno/browser-login/status', (_req, res) => {
  const status = browserAuth.getBrowserLoginStatus();
  res.json({
    ok: true,
    ...status,
    settings: sanitizeSettingsForClient(store.getSettings()),
  });
});

app.post('/api/suno/browser-login/cancel', async (_req, res) => {
  const status = await browserAuth.cancelBrowserLogin();
  res.json({ ok: true, ...status });
});

app.get('/api/tracks', (_req, res) => {
  const tracks = store.getTracks().map(serializeTrack);
  res.json({ tracks });
});

app.post('/api/tracks/upload', upload.array('files', 50), async (req, res) => {
  try {
    const files = req.files || [];
    if (files.length === 0) {
      return res.status(400).json({ ok: false, message: 'Chưa chọn file audio nào.' });
    }

    const created = [];
    for (const file of files) {
      const probe = await audioEngine.probeAudio(file.path);
      const rawTitle =
        probe.tags?.title ||
        path.basename(file.originalname || file.filename, path.extname(file.originalname || file.filename));

      const track = store.upsertTrack({
        id: crypto.randomUUID(),
        title: String(rawTitle).slice(0, 120),
        artist: probe.tags?.artist || '',
        tags: 'acoustic, ballad, vietnamese',
        lyrics: '',
        encodedLyrics: '',
        originalName: file.originalname,
        originalFilename: file.filename,
        originalProbe: probe,
        mode: req.body?.mode || 'balanced',
        customParams: null,
        processedFilename: null,
        processedProbe: null,
        filterChain: null,
        processStatus: 'uploaded',
        sunoStatus: 'idle',
        sunoUrl: null,
        sunoLinks: [],
        sunoError: null,
        attempts: [],
      });

      created.push(serializeTrack(track));
    }

    res.json({ ok: true, tracks: created });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.patch('/api/tracks/:id', (req, res) => {
  const existing = store.getTrackById(req.params.id);
  if (!existing) {
    return res.status(404).json({ ok: false, message: 'Không tìm thấy bài hát.' });
  }

  const body = req.body || {};
  const updated = store.upsertTrack({
    id: existing.id,
    title: typeof body.title === 'string' ? body.title : existing.title,
    tags: typeof body.tags === 'string' ? body.tags : existing.tags,
    lyrics: typeof body.lyrics === 'string' ? body.lyrics : existing.lyrics,
    encodedLyrics: typeof body.encodedLyrics === 'string' ? body.encodedLyrics : existing.encodedLyrics,
    mode: typeof body.mode === 'string' ? body.mode : existing.mode,
    customParams: body.customParams !== undefined ? body.customParams : existing.customParams,
  });

  res.json({ ok: true, track: serializeTrack(updated) });
});

async function runProcessForTrack(track, mode, customParams) {
  const inputPath = path.join(UPLOADS_DIR, track.originalFilename);
  if (!fs.existsSync(inputPath)) {
    throw new Error('Không tìm thấy file gốc trên đĩa.');
  }

  const outFilename = `${track.id}_${mode}_${Date.now()}.mp3`;
  const outPath = path.join(PROCESSED_DIR, outFilename);

  // Xoá file processed cũ của track để giữ ổ đĩa sạch
  if (track.processedFilename) {
    const oldPath = path.join(PROCESSED_DIR, track.processedFilename);
    if (fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
  }

  const result = await audioEngine.processAudio(inputPath, outPath, { mode, customParams });

  return store.upsertTrack({
    id: track.id,
    mode,
    customParams: mode === 'custom' ? result.params : customParams || null,
    processedFilename: outFilename,
    processedProbe: result.probe,
    filterChain: result.filterChain,
    processElapsedMs: result.elapsedMs,
    processStatus: 'processed',
  });
}

app.post('/api/tracks/:id/process', async (req, res) => {
  try {
    const track = store.getTrackById(req.params.id);
    if (!track) {
      return res.status(404).json({ ok: false, message: 'Không tìm thấy bài hát.' });
    }

    const mode = req.body?.mode || track.mode || 'balanced';
    const customParams = req.body?.customParams || track.customParams || null;

    const updated = await runProcessForTrack(track, mode, customParams);
    res.json({ ok: true, track: serializeTrack(updated) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.post('/api/tracks/:id/push', async (req, res) => {
  const track = store.getTrackById(req.params.id);
  if (!track) {
    return res.status(404).json({ ok: false, message: 'Không tìm thấy bài hát.' });
  }

  const settings = store.getSettings();
  const autoFallback =
    typeof req.body?.autoFallback === 'boolean'
      ? req.body.autoFallback
      : settings.autoFallbackOnCopyright !== false;

  const requestedMode = req.body?.mode || track.mode || 'balanced';
  const startIdx = FALLBACK_ORDER.indexOf(requestedMode);
  const candidateModes =
    autoFallback && startIdx >= 0
      ? FALLBACK_ORDER.slice(startIdx)
      : [requestedMode];

  let currentTrack = track;
  const attempts = [];

  for (let i = 0; i < candidateModes.length; i += 1) {
    const modeToTry = candidateModes[i];
    try {
      // Nếu chưa xử lý hoặc đang thử fallback sang mode tiếp theo -> chạy FFmpeg xử lý
      if (!currentTrack.processedFilename || currentTrack.mode !== modeToTry || i > 0) {
        currentTrack = await runProcessForTrack(currentTrack, modeToTry, currentTrack.customParams);
      }

      const processedPath = path.join(PROCESSED_DIR, currentTrack.processedFilename);
      const lyricsToSend = currentTrack.encodedLyrics || currentTrack.lyrics || '';

      const pushResult = await sunoClient.pushAudioToSuno(
        processedPath,
        {
          title: currentTrack.title,
          tags: currentTrack.tags,
          lyrics: lyricsToSend,
          pushAction: req.body?.pushAction || settings.defaultPushAction,
          modelVersion: req.body?.modelVersion || settings.defaultModelVersion,
          instrumental: Boolean(req.body?.instrumental),
        },
        settings
      );

      attempts.push({ mode: modeToTry, ok: true, sunoUrl: pushResult.sunoUrl });
      currentTrack = store.upsertTrack({
        id: currentTrack.id,
        sunoStatus: 'success',
        sunoUrl: pushResult.sunoUrl,
        sunoLinks: pushResult.links || [pushResult.sunoUrl].filter(Boolean),
        sunoError: null,
        attempts,
      });

      return res.json({ ok: true, track: serializeTrack(currentTrack), pushResult });
    } catch (err) {
      attempts.push({
        mode: modeToTry,
        ok: false,
        code: err.code || 'PUSH_FAILED',
        message: err.message,
      });

      if (err.code === 'COPYRIGHT_MATCH' && i < candidateModes.length - 1) {
        // Tự động chuyển sang kiểu biến âm mạnh hơn
        continue;
      }

      currentTrack = store.upsertTrack({
        id: currentTrack.id,
        sunoStatus: err.code === 'COPYRIGHT_MATCH' ? 'copyright_match' : 'error',
        sunoError: err.message,
        attempts,
      });

      return res.status(err.status || 500).json({
        ok: false,
        code: err.code || 'PUSH_FAILED',
        message: err.message,
        track: serializeTrack(currentTrack),
        attempts,
      });
    }
  }
});

app.delete('/api/tracks/:id', (req, res) => {
  const removed = store.deleteTrack(req.params.id);
  if (!removed) {
    return res.status(404).json({ ok: false, message: 'Không tìm thấy bài hát.' });
  }
  for (const [dir, file] of [
    [UPLOADS_DIR, removed.originalFilename],
    [PROCESSED_DIR, removed.processedFilename],
  ]) {
    if (file) {
      const full = path.join(dir, file);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    }
  }
  res.json({ ok: true });
});

// Bộ mã hoá lời
app.post('/api/lyrics/encode', (req, res) => {
  const { text, model, density, preserveTags } = req.body || {};
  const result = lyricsCipher.obfuscateLyrics(text, { model, density, preserveTags });
  res.json({ ok: true, ...result });
});

app.post('/api/lyrics/clean', (req, res) => {
  const { text } = req.body || {};
  res.json({ ok: true, result: lyricsCipher.cleanLyrics(text) });
});

// Công cụ Studio: Cắt đoạn, Ghép nhiều bài, Tách beat/giọng
app.post('/api/studio/trim', async (req, res) => {
  try {
    const { trackId, startSec, endSec, title } = req.body || {};
    const source = store.getTrackById(trackId);
    if (!source) return res.status(404).json({ ok: false, message: 'Không tìm thấy bài nguồn.' });

    const srcFile = source.processedFilename
      ? path.join(PROCESSED_DIR, source.processedFilename)
      : path.join(UPLOADS_DIR, source.originalFilename);

    const outFilename = `trim_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp3`;
    const outPath = path.join(UPLOADS_DIR, outFilename);
    const probe = await audioEngine.trimAudio(srcFile, outPath, { startSec, endSec });

    const created = store.upsertTrack({
      id: crypto.randomUUID(),
      title: title || `${source.title} (Cắt ${startSec || 0}s-${endSec || 'hết'})`,
      artist: source.artist || '',
      tags: source.tags,
      lyrics: source.lyrics,
      encodedLyrics: source.encodedLyrics,
      originalName: outFilename,
      originalFilename: outFilename,
      originalProbe: probe,
      mode: 'original',
      processStatus: 'uploaded',
      sunoStatus: 'idle',
      sunoLinks: [],
      attempts: [],
    });

    res.json({ ok: true, track: serializeTrack(created) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.post('/api/studio/merge', async (req, res) => {
  try {
    const { trackIds, crossfadeSec, title } = req.body || {};
    if (!Array.isArray(trackIds) || trackIds.length < 2) {
      return res.status(400).json({ ok: false, message: 'Chọn ít nhất 2 bài để ghép.' });
    }

    const inputPaths = [];
    for (const id of trackIds) {
      const t = store.getTrackById(id);
      if (!t) return res.status(404).json({ ok: false, message: `Không tìm thấy bài ${id}` });
      const file = t.processedFilename
        ? path.join(PROCESSED_DIR, t.processedFilename)
        : path.join(UPLOADS_DIR, t.originalFilename);
      inputPaths.push(file);
    }

    const outFilename = `merge_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp3`;
    const outPath = path.join(UPLOADS_DIR, outFilename);
    const probe = await audioEngine.mergeAudios(inputPaths, outPath, { crossfadeSec });

    const created = store.upsertTrack({
      id: crypto.randomUUID(),
      title: title || `Bản ghép ${trackIds.length} bài`,
      artist: '',
      tags: 'mashup, remix, vietnamese',
      lyrics: '',
      encodedLyrics: '',
      originalName: outFilename,
      originalFilename: outFilename,
      originalProbe: probe,
      mode: 'original',
      processStatus: 'uploaded',
      sunoStatus: 'idle',
      sunoLinks: [],
      attempts: [],
    });

    res.json({ ok: true, track: serializeTrack(created) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.post('/api/studio/stem', async (req, res) => {
  try {
    const { trackId, stemMode } = req.body || {};
    const source = store.getTrackById(trackId);
    if (!source) return res.status(404).json({ ok: false, message: 'Không tìm thấy bài nguồn.' });

    const srcFile = path.join(UPLOADS_DIR, source.originalFilename);
    const outFilename = `stem_${stemMode || 'karaoke'}_${Date.now()}.mp3`;
    const outPath = path.join(UPLOADS_DIR, outFilename);
    const probe = await audioEngine.extractStem(srcFile, outPath, { stemMode });

    const label = stemMode === 'vocal_center' ? 'Tách giọng Center' : 'Tách beat / Karaoke';
    const created = store.upsertTrack({
      id: crypto.randomUUID(),
      title: `${source.title} (${label})`,
      artist: source.artist || '',
      tags: source.tags,
      lyrics: source.lyrics,
      encodedLyrics: source.encodedLyrics,
      originalName: outFilename,
      originalFilename: outFilename,
      originalProbe: probe,
      mode: 'original',
      processStatus: 'uploaded',
      sunoStatus: 'idle',
      sunoLinks: [],
      attempts: [],
    });

    res.json({ ok: true, track: serializeTrack(created) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// Error handler cho multer & routes
app.use((err, _req, res, _next) => {
  res.status(400).json({ ok: false, message: err.message || 'Lỗi xử lý yêu cầu.' });
});

app.listen(PORT, () => {
  console.log(`SunoFlow Studio running at http://localhost:${PORT}`);
});
