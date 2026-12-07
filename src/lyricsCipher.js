/**
 * Bộ mã hoá lời bài hát (Lyrics Obfuscator)
 * Mục tiêu: giữ nguyên mặt chữ, dấu tiếng Việt và ngắt dòng khi hiển thị,
 * nhưng thay đổi chuỗi byte/ký tự (tăng tổng số ký tự) để giảm khớp bộ lọc lyrics của Suno.
 */

const ZERO_WIDTH_CHARS = ['\u200B', '\u200C', '\u200D', '\u2060'];

// Các cặp ký tự đồng hình (homoglyph) an toàn, giữ nguyên hình dáng hiển thị trên font phổ biến
const SAFE_HOMOGLYPHS = {
  a: '\u0430', // Cyrillic small a
  e: '\u0435', // Cyrillic small ie
  o: '\u043E', // Cyrillic small o
  p: '\u0440', // Cyrillic small er
  c: '\u0441', // Cyrillic small es
  x: '\u0445', // Cyrillic small ha
  i: '\u0456', // Cyrillic small byelorussian-ukrainian i
  A: '\u0410', // Cyrillic capital A
  E: '\u0415', // Cyrillic capital Ie
  O: '\u041E', // Cyrillic capital O
  P: '\u0420', // Cyrillic capital Er
  C: '\u0421', // Cyrillic capital Es
  T: '\u0422', // Cyrillic capital Te
  H: '\u041D', // Cyrillic capital En
  M: '\u041C', // Cyrillic capital Em
};

const DENSITY_STEPS = {
  low: 4,
  medium: 2,
  high: 1,
};

/**
 * Tách dòng để giữ nguyên các thẻ cấu trúc kiểu [Verse], [Chorus], [Intro], [Bridge]...
 */
function encodeLine(line, { model, step, preserveTags }) {
  if (!line.trim()) return line;

  // Giữ nguyên các thẻ cấu trúc bài hát nếu người dùng bật preserveTags
  if (preserveTags && /^\s*\[[^\]]+\]\s*$/.test(line)) {
    return line;
  }

  const tokens = line.split(/(\[[^\]]+\]|\s+)/);
  let seed = 0;

  return tokens
    .map((token) => {
      if (!token) return token;
      if (/^\s+$/.test(token)) return token;
      if (preserveTags && /^\[[^\]]+\]$/.test(token)) return token;

      const chars = Array.from(token);
      const out = [];

      for (let i = 0; i < chars.length; i += 1) {
        let ch = chars[i];
        seed += 1;

        if (model === 'model2' && SAFE_HOMOGLYPHS[ch] && seed % 2 === 0) {
          ch = SAFE_HOMOGLYPHS[ch];
        }

        out.push(ch);

        // Chèn ký tự ẩn bên trong từ (không chèn ở ký tự cuối từ)
        if (i < chars.length - 1 && i % step === 0) {
          const zw = ZERO_WIDTH_CHARS[seed % ZERO_WIDTH_CHARS.length];
          out.push(zw);
        }
      }

      return out.join('');
    })
    .join('');
}

function obfuscateLyrics(text, options = {}) {
  const raw = String(text || '');
  const model = options.model === 'model2' ? 'model2' : 'model1';
  const density = DENSITY_STEPS[options.density] ? options.density : 'medium';
  const preserveTags = options.preserveTags !== false;
  const step = DENSITY_STEPS[density];

  const lines = raw.split(/\r?\n/);
  const encodedLines = lines.map((line) => encodeLine(line, { model, step, preserveTags }));
  const result = encodedLines.join('\n');

  const originalLength = Array.from(raw).length;
  const encodedLength = Array.from(result).length;
  const addedChars = encodedLength - originalLength;

  return {
    result,
    model,
    density,
    preserveTags,
    originalLength,
    encodedLength,
    addedChars,
    sunoWarning: encodedLength > 3500,
  };
}

/**
 * Khôi phục văn bản sạch (xoá ký tự ẩn và đảo ngược homoglyph)
 */
function cleanLyrics(text) {
  const reverseMap = Object.fromEntries(
    Object.entries(SAFE_HOMOGLYPHS).map(([k, v]) => [v, k])
  );
  const zwRegex = /[\u200B\u200C\u200D\u2060]/g;
  return Array.from(String(text || '').replace(zwRegex, ''))
    .map((ch) => reverseMap[ch] || ch)
    .join('');
}

module.exports = {
  obfuscateLyrics,
  cleanLyrics,
};
