const path = require('path');
const fs = require('fs');

const ROOT_DIR = path.resolve(__dirname, '..');
const STORAGE_DIR = path.join(ROOT_DIR, 'storage');
const UPLOADS_DIR = path.join(STORAGE_DIR, 'uploads');
const PROCESSED_DIR = path.join(STORAGE_DIR, 'processed');
const EXPORTS_DIR = path.join(STORAGE_DIR, 'exports');
const DATA_DIR = path.join(ROOT_DIR, 'data');

for (const dir of [STORAGE_DIR, UPLOADS_DIR, PROCESSED_DIR, EXPORTS_DIR, DATA_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const PORT = Number(process.env.PORT) || 3780;

const ALLOWED_AUDIO_EXTS = new Set([
  '.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wma',
]);

/**
 * 4 kiểu xử lý âm thanh từ giữ nguyên bản đến phá dấu vân tay bản quyền đa lớp
 * (Pitch + Tempo 2.2%–6% + EQ dịch đỉnh phổ + Lệch pha Haas + Micro-room).
 */
const PROCESSING_PRESETS = {
  original: {
    key: 'original',
    legacyId: 'model8',
    name: 'Nguyên bản',
    badge: 'Giữ nguyên tông',
    qualityLabel: 'Chất lượng cao',
    description: 'Giữ đúng tông và nhịp bản gốc, chỉ xoá tag cũ và chuẩn hoá MP3 sạch (phù hợp nhạc tự sáng tác).',
    params: {
      pitchSemitones: 0,
      tempo: 1.0,
      highpassHz: 0,
      lowpassHz: 0,
      stereoWidth: 1.0,
      formantPreserve: true,
      normalizeLoudness: false,
      eqShift: false,
      microHaasMs: 0,
      microRoom: false,
      microVibrato: false,
      leadTrimSec: 0,
      leadSilenceMs: 0,
      bitrate: '192k',
    },
  },
  balanced: {
    key: 'balanced',
    legacyId: 'model2',
    name: 'Cân bằng',
    badge: 'Né bản quyền nhẹ',
    qualityLabel: 'Chất lượng khá',
    description: 'Dịch +0.50 nửa cung, tăng nhẹ nhịp +2.2%, dịch nhẹ đỉnh EQ & lệch pha stereo 6ms để giữ nhạc tính tự nhiên.',
    params: {
      pitchSemitones: 0.5,
      tempo: 1.022,
      highpassHz: 45,
      lowpassHz: 17000,
      stereoWidth: 1.08,
      formantPreserve: true,
      normalizeLoudness: false,
      eqShift: true,
      microHaasMs: 6,
      microRoom: false,
      microVibrato: false,
      leadTrimSec: 0.15,
      leadSilenceMs: 0,
      bitrate: '192k',
    },
  },
  fast: {
    key: 'fast',
    legacyId: 'model6',
    name: 'Nhanh',
    badge: 'Né bản quyền vừa',
    qualityLabel: 'Khuyên dùng cho Cover',
    description: 'Dịch -1.35 nửa cung, +4.5% tốc độ, cắt 0.25s đầu, dịch đỉnh phổ EQ + Haas 10ms + không gian phòng siêu nhẹ.',
    params: {
      pitchSemitones: -1.35,
      tempo: 1.045,
      highpassHz: 60,
      lowpassHz: 16200,
      stereoWidth: 1.15,
      formantPreserve: true,
      normalizeLoudness: false,
      eqShift: true,
      microHaasMs: 10,
      microRoom: true,
      microVibrato: false,
      leadTrimSec: 0.25,
      leadSilenceMs: 0,
      bitrate: '192k',
    },
  },
  fastest: {
    key: 'fastest',
    legacyId: 'model7',
    name: 'Nhanh nhất',
    badge: 'Né bản quyền tối đa',
    qualityLabel: 'Phá fingerprint mạnh',
    description: 'Dịch +2.15 nửa cung, +6.0% tốc độ, chèn 1.2s đệm đầu, dịch formant + EQ + Haas 14ms + micro-vibrato để vượt lọc bản quyền gắt.',
    params: {
      pitchSemitones: 2.15,
      tempo: 1.06,
      highpassHz: 75,
      lowpassHz: 15200,
      stereoWidth: 1.25,
      formantPreserve: false,
      normalizeLoudness: false,
      eqShift: true,
      microHaasMs: 14,
      microRoom: true,
      microVibrato: true,
      leadTrimSec: 0.35,
      leadSilenceMs: 1200,
      bitrate: '192k',
    },
  },
};

const FALLBACK_ORDER = ['original', 'balanced', 'fast', 'fastest'];

module.exports = {
  ROOT_DIR,
  STORAGE_DIR,
  UPLOADS_DIR,
  PROCESSED_DIR,
  EXPORTS_DIR,
  DATA_DIR,
  PORT,
  ALLOWED_AUDIO_EXTS,
  PROCESSING_PRESETS,
  FALLBACK_ORDER,
};
