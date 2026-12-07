const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./config');

const TRACKS_FILE = path.join(DATA_DIR, 'tracks.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

const DEFAULT_SETTINGS = {
  sunoMode: 'suno_session', // 'suno_session' | 'custom_api' | 'local_only'
  sunoToken: '',
  sunoCookie: '',
  customApiBaseUrl: '',
  customApiKey: '',
  customUploadPath: '/api/uploads/audio',
  customGeneratePath: '/api/generate/upload-cover',
  defaultModelVersion: 'chirp-v4',
  defaultPushAction: 'upload_cover', // 'upload_only' | 'upload_cover'
  autoFallbackOnCopyright: true,
  lastVerifiedAccount: null,
};

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return structuredClone(fallback);
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return structuredClone(fallback);
  }
}

function writeJsonSafe(filePath, data) {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function getSettings() {
  const saved = readJsonSafe(SETTINGS_FILE, DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...saved };
}

function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  writeJsonSafe(SETTINGS_FILE, next);
  return next;
}

function getTracks() {
  const tracks = readJsonSafe(TRACKS_FILE, []);
  return Array.isArray(tracks) ? tracks : [];
}

function getTrackById(id) {
  return getTracks().find((t) => t.id === id) || null;
}

function upsertTrack(track) {
  const tracks = getTracks();
  const idx = tracks.findIndex((t) => t.id === track.id);
  if (idx >= 0) {
    tracks[idx] = { ...tracks[idx], ...track, updatedAt: new Date().toISOString() };
  } else {
    tracks.unshift({ ...track, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  }
  writeJsonSafe(TRACKS_FILE, tracks);
  return tracks.find((t) => t.id === track.id);
}

function deleteTrack(id) {
  const tracks = getTracks();
  const target = tracks.find((t) => t.id === id) || null;
  if (!target) return null;
  writeJsonSafe(TRACKS_FILE, tracks.filter((t) => t.id !== id));
  return target;
}

module.exports = {
  getSettings,
  saveSettings,
  getTracks,
  getTrackById,
  upsertTrack,
  deleteTrack,
};
