# SunoFlow Studio

Web app tự host không giới hạn credit để xử lý âm thanh bằng **FFmpeg (Rubberband)**, mã hoá lời bài hát và đẩy bài hát lên **tài khoản Suno cá nhân**.

## Yêu cầu môi trường
- **Node.js** >= 18 (đã test trên v26)
- **FFmpeg & FFprobe** (có sẵn `rubberband`, `extrastereo`, `acrossfade`, `stereotools`)

## Chạy ứng dụng
```bash
npm install
npm start
```
Mở trình duyệt tại: `http://localhost:3780`

## Tính năng chính
1. **4 kiểu biến âm FFmpeg + Tuỳ chỉnh Pro DSP**
   - `Nguyên bản` (`model8`): Giữ đúng tông & tốc độ gốc, xoá metadata cũ và chuẩn hoá MP3.
   - `Cân bằng` (`model2`): Dịch cao độ nhẹ (`+0.35` nửa cung), chỉnh tốc độ (`0.9965x`), mở nhẹ stereo & lọc biên tần số.
   - `Nhanh` (`model6`): Biến âm trung bình (`-0.75` nửa cung, `1.004x` tốc độ).
   - `Nhanh nhất` (`model7`): Biến âm mạnh (`+1.25` nửa cung, `1.012x` tốc độ, dịch formant).
   - `Tuỳ chỉnh Pro`: Chỉnh tay semitone, tempo, highpass/lowpass, stereo width, formant preserve, loudness (`-14 LUFS`) và bitrate.
2. **Tự động thử kiểu biến âm mạnh hơn khi Suno báo trùng bản quyền** (`Nguyên bản → Cân bằng → Nhanh → Nhanh nhất`).
3. **Nghe so sánh A/B & phổ tần số trực tiếp** trước khi đẩy lên Suno hoặc tải file MP3 đã xử lý về máy.
4. **Mã hoá lời (`Model 1` Zero-Width & `Model 2` Hybrid Homoglyph)**: Giữ nguyên mặt chữ, dấu tiếng Việt, thẻ `[Verse]/[Chorus]` và ngắt dòng.
5. **Audio Studio**: Cắt đoạn (Trim), Ghép nhiều bài (Merge + Crossfade), Tách beat/giọng center (Stereo Filter).
6. **Kết nối tài khoản Suno cá nhân**: Hỗ trợ Clerk `__client` cookie, Bearer JWT từ phiên `suno.com` của bạn, hoặc Custom Suno API Gateway.
