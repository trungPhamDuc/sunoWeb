const state = {
  presets: {},
  fallbackOrder: [],
  selectedMode: 'balanced',
  tracks: [],
  selectedTrackId: null,
  abSlot: 'original',
  settings: null,
  audioCtx: null,
  analyser: null,
  sourceNode: null,
  animFrame: null,
};

const $ = (id) => document.getElementById(id);

function showToast(msg, type = 'info') {
  const box = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function fmtTime(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function fmtBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

/* ---------------- THEME & TABS ---------------- */
function initNavigation() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  $('themeToggleBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    localStorage.setItem('sunoflow_theme', next);
  });

  const savedTheme = localStorage.getItem('sunoflow_theme');
  if (savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
}

/* ---------------- PRESETS & CUSTOM DSP ---------------- */
function renderPresets() {
  const grid = $('presetGrid');
  grid.innerHTML = '';

  const items = [
    ...Object.values(state.presets),
    {
      key: 'custom',
      name: 'Tuỳ chỉnh Pro',
      badge: 'Thủ công',
      description: 'Tự chỉnh semitone, tempo, dải lọc EQ, độ rộng stereo & bitrate.',
      params: null,
    },
  ];

  items.forEach((p) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `preset-card ${state.selectedMode === p.key ? 'selected' : ''}`;
    const metaText = p.params
      ? `Pitch ${p.params.pitchSemitones >= 0 ? '+' : ''}${p.params.pitchSemitones} st • ${p.params.tempo}x`
      : 'Sliders tự do';

    card.innerHTML = `
      <div class="preset-top">
        <span class="preset-name">${p.name}</span>
        <span class="preset-badge">${p.badge}</span>
      </div>
      <div class="preset-meta">${metaText}</div>
      <div class="preset-desc">${p.description}</div>
    `;

    card.addEventListener('click', () => {
      state.selectedMode = p.key;
      $('customDspPanel').classList.toggle('hidden', p.key !== 'custom');
      renderPresets();
    });

    grid.appendChild(card);
  });
}

function getSelectedCustomParams() {
  if (state.selectedMode !== 'custom') return null;
  const antiFp = $('dspAntiFingerprint').checked;
  return {
    pitchSemitones: Number($('dspPitch').value),
    tempo: Number($('dspTempo').value),
    highpassHz: Number($('dspHighpass').value),
    lowpassHz: Number($('dspLowpass').value),
    stereoWidth: Number($('dspStereo').value),
    bitrate: $('dspBitrate').value,
    formantPreserve: $('dspFormant').checked,
    normalizeLoudness: $('dspLoudnorm').checked,
    eqShift: antiFp,
    microHaasMs: antiFp ? 10 : 0,
    microRoom: antiFp,
    leadTrimSec: antiFp ? 0.2 : 0,
    leadSilenceMs: $('dspLeadSilence').checked ? 1200 : 0,
  };
}

function initDspSliders() {
  const bind = (id, labelId, fmt) => {
    $(id).addEventListener('input', () => {
      $(labelId).textContent = fmt($(id).value);
    });
  };
  bind('dspPitch', 'valPitch', (v) => `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(2)}`);
  bind('dspTempo', 'valTempo', (v) => `${Number(v).toFixed(3)}x`);
  bind('dspHighpass', 'valHighpass', (v) => `${v} Hz`);
  bind('dspLowpass', 'valLowpass', (v) => `${v} Hz`);
  bind('dspStereo', 'valStereo', (v) => Number(v).toFixed(2));
}

/* ---------------- UPLOAD & TRACK LIST ---------------- */
async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const form = new FormData();
  files.forEach((f) => form.append('files', f));
  form.append('mode', state.selectedMode);

  try {
    showToast(`Đang tải lên ${files.length} file...`);
    const data = await api('/api/tracks/upload', { method: 'POST', body: form });
    await refreshTracks();
    if (data.tracks?.[0]) {
      selectTrack(data.tracks[0].id);
    }
    showToast(`Đã thêm ${data.tracks.length} bài vào hàng đợi.`, 'ok');
  } catch (err) {
    showToast(err.message, 'err');
  }
}

function initDropzone() {
  const dz = $('dropzone');
  const input = $('fileInput');

  $('browseFilesBtn').addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    uploadFiles(input.files);
    input.value = '';
  });

  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('dragover');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    uploadFiles(e.dataTransfer.files);
  });
}

function sunoBadge(track) {
  if (track.sunoStatus === 'success') {
    return `<a href="${track.sunoUrl}" target="_blank" rel="noopener noreferrer" class="pill success">Suno ↗</a>`;
  }
  if (track.sunoStatus === 'copyright_match') {
    return '<span class="pill warn">Trùng bản quyền</span>';
  }
  if (track.sunoStatus === 'error') {
    return '<span class="pill error">Lỗi đẩy Suno</span>';
  }
  if (track.processStatus === 'processed') {
    return '<span class="pill">Sẵn sàng đẩy</span>';
  }
  return '<span class="pill">Chưa biến âm</span>';
}

function renderTrackTable() {
  const tbody = $('trackTableBody');
  $('trackCount').textContent = state.tracks.length;

  if (!state.tracks.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="5">Chưa có bài hát nào. Kéo thả file MP3/WAV ở trên để bắt đầu.</td></tr>`;
    syncStudioSelectors();
    return;
  }

  tbody.innerHTML = '';
  state.tracks.forEach((t) => {
    const tr = document.createElement('tr');
    if (t.id === state.selectedTrackId) tr.classList.add('selected');

    const origDur = fmtTime(t.originalProbe?.duration);
    const procDur = t.processedProbe ? fmtTime(t.processedProbe.duration) : '—';
    const modeName = state.presets[t.mode]?.name || (t.mode === 'custom' ? 'Tuỳ chỉnh' : t.mode);

    tr.innerHTML = `
      <td>
        <div class="track-title-cell" title="${t.title}">${t.title}</div>
        <div class="track-sub-cell">${t.artist || t.originalName || ''}</div>
      </td>
      <td class="hint-mono">${origDur} → ${procDur}</td>
      <td><span class="pill">${modeName}</span></td>
      <td>${sunoBadge(t)}</td>
      <td>
        <div class="btn-group">
          <button class="btn btn-xs btn-secondary row-process-btn" type="button">Biến âm</button>
          <button class="btn btn-xs btn-accent row-push-btn" type="button">Đẩy Suno</button>
        </div>
      </td>
    `;

    tr.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('a')) return;
      selectTrack(t.id);
    });

    tr.querySelector('.row-process-btn').addEventListener('click', () => processTrack(t.id));
    tr.querySelector('.row-push-btn').addEventListener('click', () => pushTrack(t.id));
    tbody.appendChild(tr);
  });

  syncStudioSelectors();
}

async function refreshTracks() {
  const data = await api('/api/tracks');
  state.tracks = data.tracks || [];
  renderTrackTable();
  if (state.selectedTrackId) {
    const found = state.tracks.find((t) => t.id === state.selectedTrackId);
    if (found) renderInspector(found);
    else clearInspector();
  }
}

/* ---------------- INSPECTOR & A/B SPECTRUM PLAYER ---------------- */
function clearInspector() {
  state.selectedTrackId = null;
  $('inspectorEmpty').classList.remove('hidden');
  $('inspectorContent').classList.add('hidden');
}

function selectTrack(id) {
  state.selectedTrackId = id;
  const track = state.tracks.find((t) => t.id === id);
  renderTrackTable();
  if (track) renderInspector(track);
}

function updateInspectorLyricsCounter() {
  const len = Array.from($('inspLyrics').value || '').length;
  $('inspLyricsCounter').textContent = len > 3500 ? `${len} ký tự (vượt mốc 3.500 của Suno)` : `${len} ký tự`;
}

function renderInspector(track) {
  $('inspectorEmpty').classList.add('hidden');
  $('inspectorContent').classList.remove('hidden');

  $('inspHeading').textContent = track.title || 'Chi tiết bài hát';
  $('inspTitle').value = track.title || '';
  $('inspTags').value = track.tags || '';
  $('inspLyrics').value = track.encodedLyrics || track.lyrics || '';
  updateInspectorLyricsCounter();

  $('inspStatusPill').textContent =
    track.processStatus === 'processed' ? 'Đã biến âm' : 'Bản gốc';

  // A/B Buttons
  const hasProcessed = Boolean(track.processedUrl);
  $('playProcessedBtn').disabled = !hasProcessed;
  if (!hasProcessed && state.abSlot === 'processed') {
    state.abSlot = 'original';
  }
  loadAbSource(track, state.abSlot);

  // Meta grid
  const o = track.originalProbe || {};
  const p = track.processedProbe || null;
  $('dspMetaInfo').innerHTML = `
    <div class="meta-item">Gốc: ${fmtTime(o.duration)} • ${fmtBytes(o.size)}</div>
    <div class="meta-item">Mới: ${p ? `${fmtTime(p.duration)} • ${fmtBytes(p.size)}` : 'Chưa chạy'}</div>
    <div class="meta-item">Tần số gốc: ${o.sampleRate || '?'} Hz</div>
    <div class="meta-item">Bitrate gốc: ${o.bitrate ? Math.round(o.bitrate / 1000) + ' kbps' : '?'}</div>
    <div class="meta-item full">Filter: ${track.filterChain || 'Chưa áp dụng'}</div>
  `;

  if (hasProcessed) {
    $('downloadProcessedWrap').classList.remove('hidden');
    $('downloadProcessedLink').href = track.processedUrl;
    $('downloadProcessedLink').download = `${track.title || 'track'}_${track.mode}.mp3`;
  } else {
    $('downloadProcessedWrap').classList.add('hidden');
  }

  // Suno result box
  const box = $('sunoResultBox');
  if (track.sunoStatus === 'success' && track.sunoUrl) {
    box.className = 'suno-result ok';
    const linksHtml = (track.sunoLinks || [track.sunoUrl])
      .map((u) => `<div><a href="${u}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);font-weight:600">${u} ↗</a></div>`)
      .join('');
    box.innerHTML = `<strong>Đã đẩy lên Suno thành công:</strong>${linksHtml}`;
  } else if (track.sunoError) {
    box.className = 'suno-result err';
    const attHtml = (track.attempts || [])
      .map((a) => `<li><code>${a.mode}</code>: ${a.ok ? 'OK' : a.message}</li>`)
      .join('');
    box.innerHTML = `<strong>Trạng thái đẩy Suno:</strong><div>${track.sunoError}</div>${attHtml ? `<ul style="margin:6px 0 0 18px;padding:0">${attHtml}</ul>` : ''}`;
  } else {
    box.className = 'suno-result hidden';
    box.innerHTML = '';
  }
}

function loadAbSource(track, slot) {
  state.abSlot = slot;
  $('playOriginalBtn').classList.toggle('active', slot === 'original');
  $('playProcessedBtn').classList.toggle('active', slot === 'processed');
  const audio = $('abAudio');
  const url = slot === 'processed' && track.processedUrl ? track.processedUrl : track.originalUrl;
  if (url && audio.getAttribute('data-src') !== url) {
    const wasPlaying = !audio.paused;
    const curTime = audio.currentTime || 0;
    audio.setAttribute('data-src', url);
    audio.src = url;
    audio.onloadedmetadata = () => {
      if (curTime > 0 && curTime < audio.duration) audio.currentTime = curTime;
      if (wasPlaying) audio.play().catch(() => {});
    };
  }
}

function initSpectrumVisualizer() {
  const audio = $('abAudio');
  const canvas = $('spectrumCanvas');
  const ctx = canvas.getContext('2d');

  const drawIdle = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
    for (let i = 0; i < 48; i += 1) {
      ctx.fillRect(i * 8 + 2, canvas.height - 6, 5, 4);
    }
  };
  drawIdle();

  audio.addEventListener('play', () => {
    if (!state.audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      state.audioCtx = new AC();
      state.analyser = state.audioCtx.createAnalyser();
      state.analyser.fftSize = 128;
      state.sourceNode = state.audioCtx.createMediaElementSource(audio);
      state.sourceNode.connect(state.analyser);
      state.analyser.connect(state.audioCtx.destination);
    }
    if (state.audioCtx.state === 'suspended') state.audioCtx.resume();

    const buf = new Uint8Array(state.analyser.frequencyBinCount);
    const render = () => {
      if (audio.paused) return;
      state.analyser.getByteFrequencyData(buf);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const bars = 48;
      for (let i = 0; i < bars; i += 1) {
        const val = buf[i] || 0;
        const h = Math.max(4, (val / 255) * (canvas.height - 8));
        ctx.fillStyle = state.abSlot === 'processed' ? '#10b981' : '#06b6d4';
        ctx.fillRect(i * 8 + 2, canvas.height - h, 5, h);
      }
      state.animFrame = requestAnimationFrame(render);
    };
    cancelAnimationFrame(state.animFrame);
    render();
  });

  audio.addEventListener('pause', () => cancelAnimationFrame(state.animFrame));
}

/* ---------------- PROCESS & PUSH ACTIONS ---------------- */
async function saveCurrentTrackMeta(silent = false) {
  if (!state.selectedTrackId) return;
  const lyricsVal = $('inspLyrics').value;
  await api(`/api/tracks/${state.selectedTrackId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: $('inspTitle').value,
      tags: $('inspTags').value,
      lyrics: lyricsVal,
      encodedLyrics: lyricsVal,
      mode: state.selectedMode,
      customParams: getSelectedCustomParams(),
    }),
  });
  if (!silent) showToast('Đã lưu thông tin bài hát.', 'ok');
  await refreshTracks();
}

async function processTrack(id) {
  try {
    if (id === state.selectedTrackId) await saveCurrentTrackMeta(true);
    showToast('Đang biến âm bằng FFmpeg...');
    const data = await api(`/api/tracks/${id}/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: state.selectedMode,
        customParams: getSelectedCustomParams(),
      }),
    });
    await refreshTracks();
    if (id === state.selectedTrackId) {
      state.abSlot = 'processed';
      renderInspector(data.track);
    }
    showToast(`Biến âm xong (${data.track.processElapsedMs} ms).`, 'ok');
  } catch (err) {
    showToast(err.message, 'err');
  }
}

async function pushTrack(id) {
  try {
    if (id === state.selectedTrackId) await saveCurrentTrackMeta(true);
    showToast('Đang đẩy bài lên tài khoản Suno...');
    const data = await api(`/api/tracks/${id}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: state.selectedMode,
        autoFallback: $('autoFallbackToggle').checked,
        pushAction: $('inspPushAction').value,
        modelVersion: $('inspModelVersion').value,
      }),
    });
    await refreshTracks();
    showToast('Đẩy lên Suno thành công!', 'ok');
    return data;
  } catch (err) {
    await refreshTracks();
    showToast(err.message, 'err');
    return null;
  }
}

/* ---------------- LYRICS OBFUSCATOR ---------------- */
async function runEncodeLyrics() {
  const text = $('lyricsInput').value;
  const data = await api('/api/lyrics/encode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      model: $('cipherModel').value,
      density: $('cipherDensity').value,
      preserveTags: $('cipherPreserveTags').checked,
    }),
  });
  $('lyricsOutput').value = data.result;
  $('lyricsOrigLen').textContent = `${data.originalLength} ký tự`;
  $('lyricsEncodedLen').textContent = `${data.encodedLength} ký tự`;
  $('lyricsDiffBadge').textContent = `${data.originalLength} ký tự gốc → ${data.encodedLength} ký tự sau khi mã hoá (+${data.addedChars})`;
}

/* ---------------- STUDIO TOOLS ---------------- */
function syncStudioSelectors() {
  const optionsHtml = state.tracks
    .map((t) => `<option value="${t.id}">${t.title} (${fmtTime(t.originalProbe?.duration)})</option>`)
    .join('');

  $('trimTrackSelect').innerHTML = optionsHtml || '<option value="">Chưa có bài</option>';
  $('stemTrackSelect').innerHTML = optionsHtml || '<option value="">Chưa có bài</option>';

  const mergeList = $('mergeTrackList');
  mergeList.innerHTML = state.tracks.length
    ? state.tracks
        .map(
          (t) => `
          <label class="toggle-inline">
            <input type="checkbox" class="merge-check" value="${t.id}" />
            <span>${t.title} (${fmtTime(t.originalProbe?.duration)})</span>
          </label>`
        )
        .join('')
    : '<span class="hint-mono">Tải lên ít nhất 2 bài để ghép.</span>';
}

/* ---------------- SUNO CONNECTION MODAL ---------------- */
function syncSunoModalFields() {
  const mode = $('cfgSunoMode').value;
  $('cfgSessionBox').classList.toggle('hidden', mode !== 'suno_session');
  $('cfgCustomApiBox').classList.toggle('hidden', mode !== 'custom_api');
}

function updateSunoPill(settings, verifiedInfo = null) {
  const dot = $('sunoStatusDot');
  const label = $('sunoStatusLabel');
  const hasCreds = Boolean(settings?.hasSunoCookie || settings?.hasSunoToken);
  const info = verifiedInfo?.connected ? verifiedInfo : (hasCreds ? settings?.lastVerifiedAccount : null);

  if (info && (verifiedInfo?.connected || hasCreds)) {
    dot.classList.add('online');
    const cr = info.creditsLeft !== null && info.creditsLeft !== undefined
      ? ` • ${info.creditsLeft} cr`
      : '';
    const name = info.username || info.email;
    label.textContent = name ? `Suno: ${name}${cr}` : `Suno đã kết nối${cr}`;
    return;
  }

  if (settings?.sunoMode === 'suno_session' && hasCreds) {
    dot.classList.add('online');
    label.textContent = 'Suno: Đã lưu phiên';
  } else if (settings?.sunoMode === 'custom_api' && settings.customApiBaseUrl) {
    dot.classList.add('online');
    label.textContent = 'Custom Suno API';
  } else {
    dot.classList.remove('online');
    label.textContent = 'Kết nối Suno';
  }
}

async function saveSunoSettings() {
  const payload = {
    sunoMode: $('cfgSunoMode').value,
    sunoCookie: $('cfgSunoCookie').value,
    sunoToken: $('cfgSunoToken').value,
    customApiBaseUrl: $('cfgCustomBaseUrl').value,
    customUploadPath: $('cfgCustomUploadPath').value,
    customApiKey: $('cfgCustomApiKey').value,
    autoFallbackOnCopyright: $('autoFallbackToggle').checked,
  };
  const data = await api('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  state.settings = data.settings;
  updateSunoPill(state.settings);
  showToast('Đã lưu cấu hình kết nối Suno.', 'ok');
}

/* ---------------- INIT ---------------- */
async function bootstrap() {
  initNavigation();
  initDspSliders();
  initDropzone();
  initSpectrumVisualizer();

  const health = await api('/api/health');
  state.presets = health.presets;
  state.fallbackOrder = health.fallbackOrder;
  state.settings = health.settings;

  $('autoFallbackToggle').checked = state.settings.autoFallbackOnCopyright !== false;
  $('cfgSunoMode').value = state.settings.sunoMode || 'suno_session';
  $('cfgCustomBaseUrl').value = state.settings.customApiBaseUrl || '';
  $('cfgCustomUploadPath').value = state.settings.customUploadPath || '/api/uploads/audio';
  if (state.settings.sunoCookiePreview) $('cfgSunoCookie').placeholder = `Đã lưu: ${state.settings.sunoCookiePreview}`;
  if (state.settings.sunoTokenPreview) $('cfgSunoToken').placeholder = `Đã lưu: ${state.settings.sunoTokenPreview}`;
  syncSunoModalFields();
  updateSunoPill(state.settings);

  renderPresets();
  await refreshTracks();

  // Inspector bindings
  $('playOriginalBtn').addEventListener('click', () => {
    const t = state.tracks.find((x) => x.id === state.selectedTrackId);
    if (t) loadAbSource(t, 'original');
  });
  $('playProcessedBtn').addEventListener('click', () => {
    const t = state.tracks.find((x) => x.id === state.selectedTrackId);
    if (t && t.processedUrl) loadAbSource(t, 'processed');
  });
  $('inspLyrics').addEventListener('input', updateInspectorLyricsCounter);
  $('saveMetaBtn').addEventListener('click', () => saveCurrentTrackMeta(false));
  $('processOneBtn').addEventListener('click', () => state.selectedTrackId && processTrack(state.selectedTrackId));
  $('pushOneBtn').addEventListener('click', () => state.selectedTrackId && pushTrack(state.selectedTrackId));
  $('deleteTrackBtn').addEventListener('click', async () => {
    if (!state.selectedTrackId) return;
    await api(`/api/tracks/${state.selectedTrackId}`, { method: 'DELETE' });
    clearInspector();
    await refreshTracks();
    showToast('Đã xoá bài hát.');
  });

  $('quickEncodeLyricsBtn').addEventListener('click', async () => {
    const raw = $('inspLyrics').value;
    if (!raw.trim()) return showToast('Chưa có lời để mã hoá.', 'err');
    const data = await api('/api/lyrics/encode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: raw, model: 'model1', density: 'medium', preserveTags: true }),
    });
    $('inspLyrics').value = data.result;
    updateInspectorLyricsCounter();
    showToast(`Đã mã hoá: ${data.originalLength} → ${data.encodedLength} ký tự.`, 'ok');
  });

  // Batch controls
  $('processAllBtn').addEventListener('click', async () => {
    for (const t of state.tracks) {
      await processTrack(t.id);
    }
  });
  $('pushAllBtn').addEventListener('click', async () => {
    for (const t of state.tracks) {
      await pushTrack(t.id);
    }
  });
  $('copyTsvBtn').addEventListener('click', async () => {
    const rows = state.tracks.map((t) => `${t.title}\t${t.mode}\t${t.sunoStatus}\t${t.sunoUrl || ''}`);
    await navigator.clipboard.writeText(['Title\tMode\tStatus\tSunoLink', ...rows].join('\n'));
    showToast('Đã copy bảng TSV để dán thẳng vào Google Sheets.', 'ok');
  });
  $('exportCsvBtn').addEventListener('click', () => {
    const rows = state.tracks.map((t) =>
      [t.title, t.mode, t.sunoStatus, t.sunoUrl || ''].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')
    );
    const blob = new Blob([['Title,Mode,Status,SunoLink', ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sunoflow_export_${Date.now()}.csv`;
    a.click();
  });

  // Lyrics tab
  $('lyricsInput').addEventListener('input', () => {
    $('lyricsOrigLen').textContent = `${Array.from($('lyricsInput').value).length} ký tự`;
  });
  $('encodeLyricsBtn').addEventListener('click', runEncodeLyrics);
  $('cleanLyricsBtn').addEventListener('click', async () => {
    const data = await api('/api/lyrics/clean', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: $('lyricsOutput').value || $('lyricsInput').value }),
    });
    $('lyricsOutput').value = data.result;
    $('lyricsEncodedLen').textContent = `${Array.from(data.result).length} ký tự`;
  });
  $('copyEncodedLyricsBtn').addEventListener('click', async () => {
    if (!$('lyricsOutput').value) return;
    await navigator.clipboard.writeText($('lyricsOutput').value);
    showToast('Đã copy lời đã mã hoá.', 'ok');
  });
  $('applyLyricsToTrackBtn').addEventListener('click', async () => {
    if (!state.selectedTrackId) return showToast('Hãy chọn 1 bài ở tab Đẩy bài lên Suno trước.', 'err');
    const encoded = $('lyricsOutput').value || $('lyricsInput').value;
    $('inspLyrics').value = encoded;
    updateInspectorLyricsCounter();
    await saveCurrentTrackMeta(false);
  });

  // Studio tools
  $('runTrimBtn').addEventListener('click', async () => {
    const trackId = $('trimTrackSelect').value;
    if (!trackId) return;
    showToast('Đang cắt đoạn nhạc...');
    await api('/api/studio/trim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trackId,
        startSec: Number($('trimStart').value),
        endSec: Number($('trimEnd').value),
        title: $('trimTitle').value,
      }),
    });
    await refreshTracks();
    showToast('Đã tạo track cắt mới trong hàng đợi.', 'ok');
  });

  $('runMergeBtn').addEventListener('click', async () => {
    const ids = Array.from(document.querySelectorAll('.merge-check:checked')).map((c) => c.value);
    if (ids.length < 2) return showToast('Chọn ít nhất 2 bài để ghép.', 'err');
    showToast('Đang ghép nhạc bằng FFmpeg...');
    await api('/api/studio/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trackIds: ids,
        crossfadeSec: Number($('mergeCrossfade').value),
        title: $('mergeTitle').value,
      }),
    });
    await refreshTracks();
    showToast('Đã ghép xong và thêm vào hàng đợi.', 'ok');
  });

  $('runStemBtn').addEventListener('click', async () => {
    const trackId = $('stemTrackSelect').value;
    if (!trackId) return;
    showToast('Đang lọc kênh stereo...');
    await api('/api/studio/stem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackId, stemMode: $('stemMode').value }),
    });
    await refreshTracks();
    showToast('Đã tách và thêm track mới vào hàng đợi.', 'ok');
  });

  // Modal bindings & theo dõi cửa sổ đăng nhập Suno trực tiếp
  let loginPollTimer = null;
  const stopLoginPoll = () => {
    if (loginPollTimer) {
      clearInterval(loginPollTimer);
      loginPollTimer = null;
    }
  };

  const pollBrowserLoginStatus = async () => {
    try {
      const res = await api('/api/suno/browser-login/status');
      const statusEl = $('browserLoginStatus');
      const cancelBtn = $('cancelBrowserLoginBtn');
      const startBtn = $('browserLoginBtn');
      const banner = $('verifyBanner');

      if (res.status === 'waiting_for_login' || res.status === 'verifying') {
        statusEl.classList.remove('hidden');
        statusEl.textContent = res.message;
        cancelBtn.classList.remove('hidden');
        startBtn.disabled = true;
      } else {
        cancelBtn.classList.add('hidden');
        startBtn.disabled = false;
      }

      if (res.status === 'connected') {
        stopLoginPoll();
        state.settings = res.settings || state.settings;
        if (state.settings?.sunoCookiePreview) $('cfgSunoCookie').placeholder = `Đã lưu: ${state.settings.sunoCookiePreview}`;
        if (state.settings?.sunoTokenPreview) $('cfgSunoToken').placeholder = `Đã lưu: ${state.settings.sunoTokenPreview}`;
        updateSunoPill(state.settings);
        const acc = res.account || {};
        banner.className = 'verify-banner ok';
        banner.textContent = `Đăng nhập Suno thành công: ${acc.username || acc.email || 'Tài khoản Suno'}${acc.creditsLeft != null ? ` (${acc.creditsLeft} credits)` : ''}!`;
        statusEl.classList.add('hidden');
        showToast('Đã kết nối tài khoản Suno!', 'ok');
      } else if (res.status === 'canceled' || res.status === 'error') {
        stopLoginPoll();
        statusEl.classList.remove('hidden');
        statusEl.textContent = res.message;
      }
    } catch {}
  };

  $('openSunoModalBtn').addEventListener('click', () => {
    $('sunoModal').classList.remove('hidden');
    const banner = $('verifyBanner');
    const hasCreds = Boolean(state.settings?.hasSunoCookie || state.settings?.hasSunoToken);
    if (hasCreds && state.settings?.lastVerifiedAccount) {
      const acc = state.settings.lastVerifiedAccount;
      banner.className = 'verify-banner ok';
      banner.textContent = `Đang kết nối: ${acc.username || acc.email || 'Tài khoản Suno'}${acc.creditsLeft != null ? ` (${acc.creditsLeft} credits)` : ''}`;
    } else if (!hasCreds && state.settings?.sunoMode === 'suno_session') {
      banner.className = 'verify-banner err';
      banner.textContent = 'Chưa có Cookie/Token Suno được lưu. Hãy bấm "Mở trình duyệt đăng nhập Suno".';
    } else {
      banner.classList.add('hidden');
    }
  });

  $('closeSunoModalBtn').addEventListener('click', () => {
    stopLoginPoll();
    $('sunoModal').classList.add('hidden');
  });

  $('browserLoginBtn').addEventListener('click', async () => {
    const statusEl = $('browserLoginStatus');
    const banner = $('verifyBanner');
    banner.classList.add('hidden');
    try {
      const res = await api('/api/suno/browser-login/start', { method: 'POST' });
      statusEl.classList.remove('hidden');
      statusEl.textContent = res.message;
      $('cancelBrowserLoginBtn').classList.remove('hidden');
      $('browserLoginBtn').disabled = true;
      stopLoginPoll();
      loginPollTimer = setInterval(pollBrowserLoginStatus, 1500);
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('cancelBrowserLoginBtn').addEventListener('click', async () => {
    stopLoginPoll();
    await api('/api/suno/browser-login/cancel', { method: 'POST' });
    $('cancelBrowserLoginBtn').classList.add('hidden');
    $('browserLoginBtn').disabled = false;
    $('browserLoginStatus').textContent = 'Đã huỷ đăng nhập trình duyệt.';
  });

  $('cfgSunoMode').addEventListener('change', syncSunoModalFields);
  $('saveSettingsBtn').addEventListener('click', saveSunoSettings);

  $('clearAuthBtn').addEventListener('click', async () => {
    const data = await api('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearAuth: true }),
    });
    state.settings = data.settings;
    $('cfgSunoCookie').value = '';
    $('cfgSunoToken').value = '';
    $('cfgSunoCookie').placeholder = 'Dán giá trị __client cookie...';
    $('cfgSunoToken').placeholder = 'Dán eyJ... (Bearer JWT)';
    $('verifyBanner').classList.add('hidden');
    updateSunoPill(state.settings);
    showToast('Đã xoá thông tin đăng nhập Suno.');
  });

  $('verifySunoBtn').addEventListener('click', async () => {
    const banner = $('verifyBanner');
    try {
      await saveSunoSettings();
      banner.className = 'verify-banner';
      banner.textContent = 'Đang kiểm tra kết nối tới Suno...';
      const res = await api('/api/suno/verify', { method: 'POST' });
      banner.className = 'verify-banner ok';
      banner.textContent = `Kết nối thành công (${res.mode})${res.username ? ` — ${res.username}` : ''}${res.creditsLeft != null ? ` — Credits Suno: ${res.creditsLeft}` : ''}`;
      updateSunoPill(state.settings, res);
    } catch (err) {
      banner.className = 'verify-banner err';
      banner.textContent = err.message;
    }
  });
}

bootstrap().catch((err) => {
  console.error(err);
  showToast(`Lỗi khởi tạo: ${err.message}`, 'err');
});
