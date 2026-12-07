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
 * 4 kiểu xử lý tương đương logic trên thkhstudio (không giới hạn credit)
 * kèm chế độ tuỳ chỉnh Pro DSP.
 */
const PROCESSING_PRESETS = {
  original: {
    key: 'original',
    legacyId: 'model8',
    name: 'Nguyên bản',
    badge: 'Giữ nguyên tông',
    qualityLabel: 'Chất lượng cao',
    description: 'Giữ đúng tông và nhịp bản gốc, chỉ chuẩn hoá lại định dạng MP3 sạch để đẩy lên Suno.',
    params: {
      pitchSemitones: 0,
      tempo: 1.0,
      highpassHz: 0,
      lowpassHz: 0,
      stereoWidth: 1.0,
      formantPreserve: true,
      normalizeLoudness: false,
      bitrate: '192k',
    },
  },
  balanced: {
    key: 'balanced',
    legacyId: 'model2',
    name: 'Cân bằng',
    badge: 'Biến âm nhẹ',
    qualityLabel: 'Chất lượng khá',
    description: 'Dịch cao độ rất nhẹ (+0.35 nửa cung), tinh chỉnh nhịp (-0.35%) và dải tần biên để giữ nhạc tính tự nhiên.',
    params: {
      pitchSemitones: 0.35,
      tempo: 0.9965,
      highpassHz: 35,
      lowpassHz: 17500,
      stereoWidth: 1.05,
      formantPreserve: true,
      normalizeLoudness: false,
      bitrate: '192k',
    },
  },
  fast: {
    key: 'fast',
    legacyId: 'model6',
    name: 'Nhanh',
    badge: 'Biến âm vừa',
    qualityLabel: 'Cân bằng né bản quyền',
    description: 'Dịch tông (-0.75 nửa cung), tăng tốc nhẹ (+0.4%) và định hình EQ nhằm giảm khớp fingerprint âm thanh.',
    params: {
      pitchSemitones: -0.75,
      tempo: 1.004,
      highpassHz: 45,
      lowpassHz: 16800,
      stereoWidth: 1.12,
      formantPreserve: true,
      normalizeLoudness: false,
      bitrate: '192k',
    },
  },
  fastest: {
    key: 'fastest',
    legacyId: 'model7',
    name: 'Nhanh nhất',
    badge: 'Biến âm mạnh',
    qualityLabel: 'Ưu tiên né fingerprint',
    description: 'Biến âm mạnh (+1.25 nửa cung, +1.2% tốc độ, đổi nhẹ formant & EQ) để ưu tiên vượt kiểm tra trùng lặp.',
    params: {
      pitchSemitones: 1.25,
      tempo: 1.012,
      highpassHz: 55,
      lowpassHz: 16000,
      stereoWidth: 1.18,
      formantPreserve: false,
      normalizeLoudness: false,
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
