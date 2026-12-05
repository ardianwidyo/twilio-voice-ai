# Roadmap Pengembangan per Fase — Twilio Voice AI Hackathon

Deadline submission: **25 Jan 2027, 17.00 PT (26 Jan 08.00 WIB)**. Sisa waktu ±7 minggu.
Setiap fase punya tujuan, langkah, perintah Spec Kit, dan **kriteria selesai**. Jangan pindah fase
sebelum kriteria selesai terpenuhi, kecuali fase yang ditandai *paralel*.

| Fase | Periode | Fokus | Output utama |
|---|---|---|---|
| 0 | 5 Des | Fondasi | Repo ini (server, LLM adapter, test, Spec Kit) ✅ |
| 1 | 6–10 Des | Ide & spesifikasi | `specs/001-<fitur>/spec.md` |
| 2 | 6–20 Des *(paralel)* | Akun & nomor Twilio | Panggilan nyata pertama berhasil |
| 3 | 11 Des–3 Jan | Fitur inti | Agent menyelesaikan use case utama |
| 4 | 4–12 Jan | Kualitas percakapan | Latensi rendah, interrupt & error mulus |
| 5 | 13–17 Jan | Deploy | Nomor bisa ditelepon juri 24/7 |
| 6 | 18–24 Jan | Submission | Video, README, form Devpost terkirim |
| – | 25 Jan | Cadangan | Tidak ada pekerjaan baru |

---

## Fase 0 — Fondasi ✅ (selesai)
Sudah tersedia: ConversationRelay WebSocket, streaming token, interrupt, DTMF, tools
(`end_call`, `transfer_to_human`, contoh `get_current_time`), adapter Claude/Gemini/DeepSeek/OpenAI,
simulator, 16 test, constitution Spec Kit.

**Cek:** `npm install && npm test` → 16 passed; `npm run dev` + `npm run simulate` jalan dengan
`LLM_PROVIDER=mock`.

## Fase 1 — Ide & Spesifikasi (6–10 Des)
**Tujuan:** satu ide yang jelas, cocok dengan kriteria juri (Impact & Innovation), dan bisa
didemokan dalam video < 3 menit.

Langkah:
1. Pilih track: **Track 1** (hotline/agent berguna) atau **Track 2** (NPC/persona).
2. Tentukan: siapa penelepon, masalah apa, seperti apa panggilan yang sukses, data/tool apa yang
   dibutuhkan.
3. Jalankan:
   ```
   /speckit-specify <ide>. Penelepon: <siapa>. Masalah: <apa>. Panggilan sukses: <hasil>.
   Wajib menangani: interupsi, ucapan tidak jelas, input keypad, alih ke manusia, penutupan yang rapi.
   Track: <1/2>. Bahasa panggilan: <en-US / id-ID>.
   ```
4. `/speckit-clarify` sampai tidak ada pertanyaan terbuka penting.

**Kriteria selesai:** `spec.md` berisi user story dengan prioritas (P1 = alur demo utama),
acceptance scenario per story, dan skenario panggilan demo (naskah kasar 3 menit).

## Fase 2 — Akun & Nomor Twilio (6–20 Des, paralel dengan Fase 1–3)
**Tujuan:** bisa menelepon agent dari HP sungguhan. Harus selesai sebelum libur form promo
(23 Des–4 Jan tidak diproses).

Langkah:
1. Daftar Twilio dan **isi form promo code $25** (https://forms.gle/ovVrkQKSnznaJCSC8) — target
   ≤ 15 Des.
2. Upgrade akun, redeem promo code (Billing → Add Funds → Promo Code); pastikan ConversationRelay aktif.
3. Beli nomor voice, jalankan `ngrok http 8080`, isi `.env`, set webhook `POST <URL>/voice`.
4. Telepon dengan persona `default` dan LLM pilihan Anda; coba juga `npm run call:outbound`.
5. Jika bahasa Indonesia: uji kombinasi `CR_LANGUAGE`, `CR_TTS_PROVIDER`, `CR_VOICE`,
   `CR_TRANSCRIPTION_PROVIDER` yang didukung.

**Kriteria selesai:** 1 panggilan masuk + 1 panggilan keluar berhasil; log `time to first token`
tercatat; `TWILIO_VALIDATE_SIGNATURE=true`.

## Fase 3 — Fitur Inti (11 Des–3 Jan)
**Tujuan:** agent menyelesaikan use case P1 dari awal sampai akhir di panggilan nyata.

Langkah:
1. `/speckit-plan` — sebutkan stack tetap (Node 22, TS, Fastify, ConversationRelay) dan aturan
   constitution; data source/integrasi yang dipakai.
2. `/speckit-tasks` lalu `/speckit-analyze` untuk cek konsistensi spec ↔ plan ↔ tasks.
3. `/speckit-implement` per user story (P1 dulu, lalu P2). Biasanya menyentuh:
   - `src/agent/personas.ts` → persona & greeting baru
   - `src/agent/tools.ts` → tool nyata (booking, database, API) menggantikan `get_current_time`
   - `tests/` → test ScriptedProvider untuk tiap alur
4. Setelah tiap story: `npm run typecheck && npm test`, lalu uji telepon sungguhan.

**Kriteria selesai:** alur demo P1 berhasil 3× berturut-turut di panggilan nyata tanpa error;
semua test hijau; commit di branch fitur lalu merge ke `main`.

## Fase 4 — Kualitas Percakapan (4–12 Jan)
**Tujuan:** skor tinggi di *Technological Implementation* dan *Design* ("terasa natural").

Buat spec kedua: `/speckit-specify Tingkatkan kualitas panggilan: latensi, interupsi, suara, error.`
Checklist:
- [ ] Time to first token < ±1 detik (pilih model cepat, prompt ringkas, tool cepat)
- [ ] Kalimat pengisi singkat sebelum tool yang lambat ("Sebentar, saya cek dulu…")
- [ ] Interupsi di tengah jawaban terasa wajar; agent tidak mengulang kalimat yang dipotong
- [ ] Ucapan tidak jelas / hening → agent bertanya ulang dengan sopan
- [ ] Pilihan suara TTS yang cocok dengan persona
- [ ] LLM error/timeout → kalimat fallback, panggilan tidak putus
- [ ] Handoff ke manusia (`HUMAN_FALLBACK_NUMBER`) diuji
- [ ] `/speckit-checklist` untuk review akhir

**Kriteria selesai:** 10 panggilan uji dengan skenario berbeda (termasuk memotong, diam, keypad,
minta manusia) lolos; catat temuan di `specs/002-*/`.

## Fase 5 — Deploy (13–17 Jan)
**Tujuan:** juri bisa menelepon kapan saja tanpa laptop Anda menyala.

Langkah:
1. Simpan secret di Secret Manager; deploy Cloud Run (perintah ada di README) dengan
   `--min-instances 1 --timeout 3600`.
2. Ganti `PUBLIC_BASE_URL` dan webhook nomor Twilio ke URL Cloud Run.
3. Uji panggilan masuk & keluar ke URL produksi; pantau log.
4. Pastikan saldo Twilio & kuota API LLM cukup sampai pengumuman (19 Feb 2027).

**Kriteria selesai:** 3 panggilan ke produksi berhasil dari jaringan berbeda; `/health` OK.

## Fase 6 — Submission (18–24 Jan)
Checklist (lihat juga `docs/hackathon-brief.md`):
- [ ] Repo GitHub **public**, LICENSE MIT terdeteksi di panel *About*
- [ ] README: deskripsi, fitur, nomor telepon, diagram arsitektur, cara setup, cara memicu outbound call
- [ ] Penjelasan apa yang dibangun selama periode lomba
- [ ] Video demo < 3 menit di YouTube (public), memperlihatkan panggilan nyata, tanpa musik berhak cipta
- [ ] Form Devpost: deskripsi, link repo, link video, nomor telepon, track
- [ ] Kirim paling lambat **24 Jan** (buffer 1 hari)

**Kriteria selesai:** status submission di Devpost "Submitted" dan nomor masih aktif.
