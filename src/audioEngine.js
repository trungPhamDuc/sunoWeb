const { execFile } = require('child_process');
const { promisify } = require('util');
const fs = require('fs');
const { PROCESSING_PRESETS } = require('./config');

const execFileAsync = promisify(execFile);

function clamp(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

async function probeAudio(filePath) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ], { maxBuffer: 4 * 1024 * 1024 });

  const info = JSON.parse(stdout || '{}');
  const audioStream = (info.streams || []).find((s) => s.codec_type === 'audio') || {};
  const format = info.format || {};

  return {
    duration: Number(format.duration || audioStream.duration || 0),
    bitrate: Number(format.bit_rate || audioStream.bit_rate || 0),
    sampleRate: Number(audioStream.sample_rate || 44100),
    channels: Number(audioStream.channels || 2),
    codec: audioStream.codec_name || 'unknown',
    formatName: format.format_name || 'unknown',
    size: Number(format.size || fs.statSync(filePath).size || 0),
    tags: format.tags || {},
  };
}

/**
 * Chuẩn hoá tham số biến âm & chống nhận diện bản quyền (anti-fingerprint)
 */
function normalizeParams(rawParams = {}) {
  return {
    pitchSemitones: clamp(rawParams.pitchSemitones, -12, 12, 0),
    tempo: clamp(rawParams.tempo, 0.5, 2.0, 1.0),
    highpassHz: clamp(rawParams.highpassHz, 0, 1000, 0),
    lowpassHz: clamp(rawParams.lowpassHz, 0, 22000, 0),
    stereoWidth: clamp(rawParams.stereoWidth, 0.5, 2.0, 1.0),
    formantPreserve: rawParams.formantPreserve !== false,
    normalizeLoudness: Boolean(rawParams.normalizeLoudness),
    eqShift: Boolean(rawParams.eqShift),
    microHaasMs: clamp(rawParams.microHaasMs, 0, 30, 0),
    microRoom: Boolean(rawParams.microRoom),
    microVibrato: Boolean(rawParams.microVibrato),
    leadTrimSec: clamp(rawParams.leadTrimSec, 0, 5, 0),
    leadSilenceMs: clamp(rawParams.leadSilenceMs, 0, 5000, 0),
    bitrate: ['128k', '192k', '256k', '320k'].includes(rawParams.bitrate) ? rawParams.bitrate : '192k',
  };
}

function buildAudioFilterChain(params) {
  const filters = [];

  // 1. Dịch thời gian khởi đầu nhẹ nếu cần (phá khung đối chiếu thời gian của fingerprint)
  if (params.leadTrimSec > 0) {
    filters.push(`atrim=start=${params.leadTrimSec.toFixed(2)},asetpts=PTS-STARTPTS`);
  }

  // 2. Dịch cao độ (semitones) & tốc độ (tempo) bằng Rubberband
  const needsPitch = Math.abs(params.pitchSemitones) > 0.001;
  const needsTempo = Math.abs(params.tempo - 1.0) > 0.0005;

  if (needsPitch || needsTempo) {
    const pitchScale = Math.pow(2, params.pitchSemitones / 12);
    const formantFlag = params.formantPreserve ? 'preserved' : 'shifted';
    filters.push(
      `rubberband=pitch=${pitchScale.toFixed(6)}:tempo=${params.tempo.toFixed(6)}:formant=${formantFlag}`
    );
  }

  // 3. Lọc dải biên tần số
  if (params.highpassHz > 0) {
    filters.push(`highpass=f=${Math.round(params.highpassHz)}`);
  }

  if (params.lowpassHz > 0 && params.lowpassHz < 21000) {
    filters.push(`lowpass=f=${Math.round(params.lowpassHz)}`);
  }

  // 4. Dịch chuyển phân bố đỉnh phổ trung âm (thay đổi thứ tự peak của AudibleMagic/ACRCloud)
  if (params.eqShift) {
    filters.push(
      'equalizer=f=280:width_type=o:width=1.2:g=2.2',
      'equalizer=f=1150:width_type=o:width=1.1:g=-2.6',
      'equalizer=f=3400:width_type=o:width=1.2:g=2.4',
      'equalizer=f=6800:width_type=o:width=1.1:g=-2.2'
    );
  }

  // 5. Micro-vibrato rất chậm (khó nghe bằng tai nhưng lệch đỉnh harmonic liên tục)
  if (params.microVibrato) {
    filters.push('vibrato=f=0.3:d=0.012');
  }

  // 6. Không gian phòng siêu ngắn (thêm phản xạ 11ms rất nhẹ làm lệch mốc phổ)
  if (params.microRoom) {
    filters.push('aecho=0.88:0.9:11:0.07');
  }

  // 7. Mở rộng Stereo + Lệch pha kênh L/R (Haas) + Đệm im lặng đầu bài nếu bật
  if (Math.abs(params.stereoWidth - 1.0) > 0.01) {
    const m = clamp(params.stereoWidth, 0.5, 2.0, 1.0);
    filters.push(`extrastereo=m=${m.toFixed(2)}:c=1`);
  }

  const delayL = Math.round(params.leadSilenceMs + params.microHaasMs);
  const delayR = Math.round(params.leadSilenceMs);
  if (delayL > 0 || delayR > 0) {
    filters.push(`adelay=delays=${delayL}|${delayR}:all=1`);
  }

  if (params.normalizeLoudness) {
    filters.push('loudnorm=I=-14:TP=-1.5:LRA=11');
  }

  return filters;
}

async function processAudio(inputPath, outputPath, { mode = 'balanced', customParams = null } = {}) {
  const preset = PROCESSING_PRESETS[mode];
  const mergedParams = normalizeParams(
    mode === 'custom'
      ? (customParams || {})
      : { ...(preset ? preset.params : PROCESSING_PRESETS.balanced.params), ...(customParams || {}) }
  );

  const filterChain = buildAudioFilterChain(mergedParams);
  const args = ['-y', '-i', inputPath, '-vn'];

  if (filterChain.length > 0) {
    args.push('-af', filterChain.join(','));
  }

  args.push(
    '-ar', '44100',
    '-ac', '2',
    '-c:a', 'libmp3lame',
    '-b:a', mergedParams.bitrate,
    '-map_metadata', '-1',
    outputPath
  );

  const startedAt = Date.now();
  await execFileAsync('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 });
  const elapsedMs = Date.now() - startedAt;
  const probe = await probeAudio(outputPath);

  return {
    outputPath,
    mode,
    params: mergedParams,
    filterChain: filterChain.join(',') || 'clean_reencode',
    elapsedMs,
    probe,
  };
}

async function trimAudio(inputPath, outputPath, { startSec = 0, endSec = null, bitrate = '192k' } = {}) {
  const args = ['-y'];
  const start = Math.max(0, Number(startSec) || 0);
  if (start > 0) {
    args.push('-ss', String(start));
  }
  args.push('-i', inputPath, '-vn');
  if (endSec !== null && endSec !== '' && Number(endSec) > start) {
    args.push('-to', String(Number(endSec) - start));
  }
  args.push('-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', bitrate, '-map_metadata', '-1', outputPath);

  await execFileAsync('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 });
  return probeAudio(outputPath);
}

async function mergeAudios(inputPaths, outputPath, { crossfadeSec = 0, bitrate = '192k' } = {}) {
  if (!Array.isArray(inputPaths) || inputPaths.length < 2) {
    throw new Error('Cần ít nhất 2 file audio để ghép.');
  }

  const args = ['-y'];
  for (const p of inputPaths) {
    args.push('-i', p);
  }

  const n = inputPaths.length;
  const cf = clamp(crossfadeSec, 0, 10, 0);

  const prepFilters = inputPaths.map(
    (_, idx) => `[${idx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${idx}]`
  );

  let finalLabel = '';
  if (cf > 0) {
    let prev = '[a0]';
    for (let i = 1; i < n; i += 1) {
      const out = i === n - 1 ? '[aout]' : `[m${i}]`;
      prepFilters.push(`${prev}[a${i}]acrossfade=d=${cf.toFixed(2)}:c1=tri:c2=tri${out}`);
      prev = out;
    }
    finalLabel = '[aout]';
  } else {
    const inputs = inputPaths.map((_, idx) => `[a${idx}]`).join('');
    prepFilters.push(`${inputs}concat=n=${n}:v=0:a=1[aout]`);
    finalLabel = '[aout]';
  }

  args.push(
    '-filter_complex', prepFilters.join(';'),
    '-map', finalLabel,
    '-c:a', 'libmp3lame',
    '-b:a', bitrate,
    '-map_metadata', '-1',
    outputPath
  );

  await execFileAsync('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 });
  return probeAudio(outputPath);
}

async function extractStem(inputPath, outputPath, { stemMode = 'karaoke', bitrate = '192k' } = {}) {
  const filter =
    stemMode === 'vocal_center'
      ? 'stereotools=mlev=1.0:slev=0.05:mode=ms>lr,highpass=f=120,lowpass=f=9500'
      : 'pan=stereo|c0=c0-c1|c1=c1-c0';

  const args = [
    '-y',
    '-i', inputPath,
    '-vn',
    '-af', filter,
    '-ar', '44100',
    '-ac', '2',
    '-c:a', 'libmp3lame',
    '-b:a', bitrate,
    '-map_metadata', '-1',
    outputPath,
  ];

  await execFileAsync('ffmpeg', args, { maxBuffer: 16 * 1024 * 1024 });
  return probeAudio(outputPath);
}

module.exports = {
  probeAudio,
  processAudio,
  trimAudio,
  mergeAudios,
  extractStem,
  normalizeParams,
  buildAudioFilterChain,
};
