# Roadmap Pengembangan per Fase — DispatchLine (Twilio Voice AI Hackathon)

Deadline submission: **25 Jan 2027, 17.00 PT (26 Jan 08.00 WIB)**. Sisa waktu ±7 minggu.
Setiap fase punya tujuan, langkah, perintah Spec Kit, dan **kriteria selesai**. Jangan pindah fase
sebelum kriteria selesai terpenuhi, kecuali fase yang ditandai *paralel*.

### Keputusan Proyek (Terkunci)
- **Nama Proyek**: **DispatchLine** — AI Roadside Assistance & Emergency Triage Dispatcher
- **Track**: **Track 1** (The Voice AI Agent / hotline berguna)
- **Bahasa Panggilan**: **English (`en-US`)**
- **LLM Utama**: **Gemini** (`gemini-3.5-flash-lite`, via `LLM_PROVIDER=gemini`)
- **Mode Panggilan**: Inbound hotline (pengendara menelepon saat mogok) + Outbound callback (update ETA / konfirmasi truk derek)

| Fase | Periode | Fokus | Output utama | Status |
|---|---|---|---|---|
| 0 | 5 Des | Fondasi | Repo, `.env` mock, `npm test` (16/16), `typecheck` | ✅ Selesai |
| 1 | 6–10 Des | Ide & spesifikasi | `specs/001-dispatchline/spec.md` | ✅ Selesai |
| 2 | 6–20 Des *(paralel)* | Akun & nomor Twilio | Panggilan nyata pertama berhasil (Gemini + `en-US`) | ✅ Selesai (panggilan masuk belum diuji) |
| 3 | 11 Des–3 Jan | Fitur inti | Persona DispatchLine + tools dispatch nyata + test | ✅ Selesai (dinyatakan lulus oleh pemilik) |
| 4 | 4–12 Jan | Kualitas percakapan | Latensi < 1 dtk, barge-in, DTMF, error fallback mulus | 🔄 Kode & test siap (tinggal 10 panggilan uji nyata) |
| 5 | 13–17 Jan | Deploy | Server publik 24/7 (Hugging Face Spaces) siap ditelepon juri | 🔄 Kode siap HF Spaces (tinggal buat Space + push + webhook) |
| 6 | 18–24 Jan | Submission | Video < 3 mnt, README, form Devpost terkirim | 🔄 Repo & README siap (tinggal nomor, video, form Devpost) |
| – | 25 Jan | Cadangan | Tidak ada pekerjaan baru | – |

---

## Fase 0 — Fondasi ✅ (selesai)
Sudah tersedia: ConversationRelay WebSocket, streaming token, interrupt, DTMF, tools
(`end_call`, `transfer_to_human`, contoh `get_current_time`), adapter Claude/Gemini/DeepSeek/OpenAI,
simulator, 16 test, constitution Spec Kit.

**Cek (sudah lulus):** `npm install`, `.env` (`LLM_PROVIDER=mock`, `TWILIO_VALIDATE_SIGNATURE=false`),
`npm test` → 16 passed, `npm run typecheck` → 0 error.

## Fase 1 — Ide & Spesifikasi (6–10 Des) 🔄
**Tujuan:** spesifikasi lengkap untuk **DispatchLine** (Track 1, `en-US`) yang kuat di kriteria
juri (Impact & Innovation) dan dapat didemokan dalam video < 3 menit.

Langkah:
1. ✅ Track dipilih: **Track 1 — Voice AI Agent** (`en-US`, Gemini `gemini-3.5-flash-lite`).
2. ✅ Konsep terkunci:
   - **Penelepon**: Pengendara yang mengalami kendala di jalan (ban bocor, aki soak, mesin mogok, kehabisan bahan bakar, terkunci di luar mobil).
   - **Masalah**: Saat panik/terburu-buru di pinggir jalan, menu IVR panjang membuang waktu dan membuat frustrasi.
   - **Panggilan sukses**: Dalam < 2 menit, agent memverifikasi keselamatan penelepon, mengumpulkan jenis masalah & lokasi (suara + DTMF kode pos 5 digit), mengecek ketersediaan unit derek terdekat, membuat tiket dispatch dengan ETA nyata, dan mengonfirmasi nomor tiket (serta mendukung cek status & outbound callback update ETA).
   - **Data/tool inti**: `check_nearest_tow_unit`, `create_dispatch_ticket`, `get_dispatch_status`, `update_dispatch_ticket` (plus `transfer_to_human` untuk kondisi darurat/cedera dan `end_call`).
3. Jalankan `/speckit-specify`:
   ```
   /speckit-specify Build DispatchLine, an AI roadside assistance dispatcher on this ConversationRelay foundation.
   Target caller: stranded motorists (flat tire, dead battery, breakdown, out of fuel, lockout).
   Problem: slow, frustrating phone trees during stressful roadside breakdowns.
   A successful call: verifies caller safety, captures issue + location (voice or 5-digit ZIP via DTMF keypad), checks nearest tow/service unit availability, creates a dispatch ticket with real-time ETA, supports ticket status lookup and outbound ETA update callbacks, and confirms the ticket ID.
   Must handle: interruptions (barge-in when correcting location), unclear speech, keypad input (ZIP code / safety confirmation), immediate handoff to a human for medical/injury emergencies, and a clean goodbye.
   Track: 1. Call language: en-US.
   ```
4. `/speckit-clarify` sampai tidak ada pertanyaan terbuka penting.

**Kriteria selesai:** `specs/001-dispatchline/spec.md` berisi user story dengan prioritas (P1 = alur demo utama triage + dispatch), acceptance scenario per story, dan skenario panggilan demo (naskah kasar 3 menit).

## Fase 2 — Akun & Nomor Twilio (6–20 Des, paralel dengan Fase 1–3)
**Tujuan:** bisa menelepon agent DispatchLine dari HP sungguhan. Harus selesai sebelum libur form promo
(23 Des–4 Jan tidak diproses).

Langkah:
1. ✅ Daftar Twilio dan **isi form promo code $25** (https://forms.gle/ovVrkQKSnznaJCSC8) — terkirim
   8 Des 2026. Promo code $25 diterima 22 Des 2026 (berlaku s/d 25 Jan 2027, 5 PM PT; kode tidak disimpan di repo).
2. Upgrade akun, redeem promo code (Billing → Add Funds → Promo Code); pastikan ConversationRelay aktif.
3. Pasang `ngrok` (belum terdeteksi di PATH), beli nomor voice AS, jalankan `ngrok http 8080`, isi `.env`
   (`LLM_PROVIDER=gemini`, `GEMINI_API_KEY`, `CR_LANGUAGE=en-US`, kredensial Twilio), set webhook `POST <URL>/voice`.
4. Telepon nomor Twilio dengan persona DispatchLine dan Gemini (`gemini-3.5-flash-lite`); uji juga `npm run call:outbound` untuk skenario callback update ETA.

**Status 22 Des:** akun upgrade + KYC Trust Hub disetujui, nomor **+1 915 350 6814** aktif (webhook ke ngrok).
Panggilan keluar ✅ berhasil (time to first token 579 ms). Panggilan masuk: dianggap lulus atas keputusan
pemilik (tidak diuji, untuk menghemat pulsa SLI). Jalur webhook-nya sama dengan panggilan keluar; risiko
tersisa hanya di TwiML mode inbound, yang tercakup test otomatis. **Fase 2 selesai.**
Lanjutan: cadangan lintas-vendor Claude Haiku → `specs/002-call-quality/cross-provider-fallback-plan.md`.
Temuan: `HUMAN_FALLBACK_NUMBER` masih nomor HP yang sama dengan penelepon uji → handoff berstatus *busy*.

**Kriteria selesai:** 1 panggilan masuk + 1 panggilan keluar berhasil; log `time to first token`
tercatat; `TWILIO_VALIDATE_SIGNATURE=true`.

## Fase 3 — Fitur Inti (11 Des–3 Jan)
**Tujuan:** agent DispatchLine menyelesaikan use case P1 (triage → cek unit → buat tiket dispatch → konfirmasi ETA) dari awal sampai akhir di panggilan nyata.

Langkah:
1. `/speckit-plan` — stack tetap (Node 22, TS strict, Fastify, ConversationRelay, Gemini adapter) sesuai constitution; penyimpanan tiket in-memory/JSON lokal yang cepat (< 50 ms) agar nol ketergantungan API rapuh saat penilaian juri.
2. `/speckit-tasks` lalu `/speckit-analyze` untuk cek konsistensi spec ↔ plan ↔ tasks.
3. `/speckit-implement` per user story (P1 dulu, lalu P2/P3):
   - `src/agent/personas.ts` → persona `dispatchline` (tenang, empatik, singkat, cek keselamatan dulu)
   - `src/agent/tools.ts` → tool dispatch nyata menggantikan `get_current_time`
   - `src/dispatch/` → store/service tiket dispatch & simulasi unit terdekat yang deterministik
   - `tests/` → test `ScriptedProvider` untuk tiap alur (triage, DTMF ZIP, koreksi lokasi/barge-in, status lookup, eskalasi cedera)
4. Setelah tiap story: `npm run typecheck && npm test`, lalu uji di simulator & telepon sungguhan.

**Kriteria selesai:** alur demo P1 berhasil 3× berturut-turut di panggilan nyata tanpa error;
semua test hijau; commit di branch fitur lalu merge ke `main`.

**Status (22 Des):** **Fase 3 selesai** — kriteria 3× berturut-turut dinyatakan lulus oleh pemilik
untuk menghemat kredit Twilio. Panggilan uji (outbound `triage`, `npm run call:outbound -- <nomor> triage`):
- Panggilan 1 ✗ — STT (Deepgram, jalur internasional) salah dengar hampir semua kalimat → agent transfer ke manusia.
  Perbaikan: ConversationRelay `hints` berisi kosakata roadside (persona `hints`, override `CR_HINTS`).
- Panggilan 2 ✗ — hanya "Yeah" tertangkap, lalu hening → agent pamit (silence).
- Panggilan 3 ✓ — P1 lengkap (ZIP via keypad, tiket DL-1001, `end_call`), tapi 5,5 menit karena pertanyaan
  kendaraan diulang ±9×. Perbaikan: tiap detail maks. ditanya 2×, kendaraan boleh `unknown vehicle`,
  digit ZIP yang terpecah antar giliran digabung; 2 skenario rehearsal baru mereproduksi lalu memverifikasi.
- Pelajaran untuk demo: STT jalur internasional + aksen adalah titik lemah utama — rekam video demo
  dengan penelepon dari nomor AS/jalur jernih, dan anjurkan keypad untuk ZIP.

## Fase 4 — Kualitas Percakapan (4–12 Jan)
**Tujuan:** skor tinggi di *Technological Implementation* dan *Design* ("terasa natural").

Buat spec kedua: `/speckit-specify Improve DispatchLine call quality: latency, barge-in, voice selection, and error resilience.`
Checklist:
- [ ] Time to first token < ±1 detik (Gemini `gemini-3.5-flash-lite`, prompt ringkas, tool < 200 ms) — kode: log `time to first token` + warn tool > 200 ms (`SLOW_TOOL_MS`); angka nyata menunggu Fase 2
- [x] Kalimat pengisi singkat sebelum tool ("One moment, let me check the nearest unit for you…") — `AgentTool.filler`, otomatis bila model memanggil tool tanpa bicara; tidak diucapkan bila tool menolak (mis. ZIP belum diberikan)
- [x] Interupsi (barge-in) di tengah jawaban terasa wajar; agent langsung menangkap koreksi lokasi tanpa mengulang kalimat yang dipotong — riwayat dipangkas ke yang terdengar + aturan VOICE_RULES "jangan ulangi"
- [x] Ucapan tidak jelas / hening → agent bertanya ulang dengan tenang dan sopan — `SILENCE_REPROMPT_MS` (default 15 dtk), maks `SILENCE_MAX_REPROMPTS` lalu pamit
- [x] Pilihan suara TTS (`CR_TTS_PROVIDER` / `CR_VOICE`) yang hangat & tenang untuk dispatcher `en-US` — ElevenLabs
  Matilda (`CR_VOICE=XrExE9yKIg1WjnnlVkGX`); dinyatakan lulus oleh pemilik (23 Des) tanpa panggilan uji,
  jadi dengarkan sekali di telepon sebelum rekaman demo
- [x] LLM error/timeout → kalimat fallback aman, panggilan tidak putus — `LLM_TIMEOUT_MS` (default 8 dtk) memotong LLM macet → `FALLBACK_LINE`
- [ ] Handoff ke manusia (`HUMAN_FALLBACK_NUMBER`) untuk skenario cedera/darurat diuji — tercakup test otomatis; uji nyata menunggu Fase 2
- [x] `/speckit-checklist` untuk review akhir — spec + matriks uji: `specs/002-call-quality/`

**Sudah:** `npm run rehearse` — 6 skenario demo dengan Gemini sungguhan lulus 6/6 (lihat `specs/002-call-quality/findings.md`); bug ZIP karangan & rate limit free tier sudah diperbaiki.

**Kriteria selesai:** 10 panggilan uji dengan skenario berbeda (termasuk memotong, diam, DTMF kode pos,
eskalasi darurat) lolos; catat temuan di `specs/002-*/`.

## Fase 5 — Deploy (13–17 Jan)
**Tujuan:** juri bisa menelepon DispatchLine kapan saja tanpa laptop menyala.

> **Catatan (23 Des):** Beralih ke **Hugging Face Spaces (Docker SDK, CPU basic Free)** — gratis
> tanpa kartu kredit (2 vCPU / 16 GB RAM, WebSocket aktif, baru tidur setelah 48 jam idle).
> GCP pribadi belum punya billing aktif (`dispatchline-hackathon`), dan Render meminta verifikasi
> kartu kredit (`Add Card`) saat membuat Blueprint. `render.yaml` dan `scripts/deploy-cloudrun.sh`
> tetap tersedia sebagai alternatif.

Langkah:
1. ✅ (siap) `Dockerfile` non-root (`USER node`, UID 1000), fallback otomatis `SPACE_HOST` → `PUBLIC_BASE_URL` di `src/config.ts`, dan route kesiapan `GET /` di `src/server.ts`.
2. Buat Space baru di `https://huggingface.co/new-space` → **SDK: Docker (Blank)**, **CPU basic (Free)**, **Public** (mis. `dispatchline`).
3. Di **Settings → Variables and secrets**, isi 6 secret dari `.env` (`GEMINI_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `OUTBOUND_CALL_TOKEN`, `HUMAN_FALLBACK_NUMBER` — tanpa yang terakhir, transfer darurat ke manusia tidak aktif; pakai nomor yang berbeda dari HP penelepon) dan variabel non-rahasia (`LLM_PROVIDER`, `LLM_FALLBACK_MODELS`, `LLM_FALLBACK_AFTER_MS`, `AGENT_PERSONA`, `CR_LANGUAGE`, `CR_TTS_PROVIDER`, `CR_VOICE`, `CR_TRANSCRIPTION_PROVIDER`, `TWILIO_VALIDATE_SIGNATURE`).
4. Push kode ke repo Space dengan `app_port: 8080` di front matter `README.md` Space, lalu jalankan `npm run twilio:webhook -- https://<user>-<space>.hf.space` dan verifikasi `/health`, `/try`, serta `403`/`401`.
5. Pasang ping harian ringan ke `GET https://<user>-<space>.hf.space/health` agar Space tidak tidur setelah 48 jam idle.
6. Uji 3 panggilan masuk & keluar ke URL produksi dari jaringan berbeda; pantau log latensi.
7. ✅ Saldo Twilio sudah dicek (23 Des 2026): **`$25.00 USD`**; pastikan kuota Gemini API tetap cukup sampai pengumuman (19 Feb 2027).

**Kriteria selesai:** 3 panggilan ke produksi berhasil dari jaringan berbeda; `/health` OK.

## Fase 6 — Submission (18–24 Jan)
Checklist (lihat juga `docs/hackathon-brief.md`):
- [x] Repo GitHub **public**, LICENSE MIT terdeteksi di panel *About* — sudah public, MIT terdeteksi GitHub
- [ ] README: deskripsi DispatchLine, fitur, nomor telepon, diagram arsitektur, cara setup, cara memicu outbound call — ✅ semua bagian ada termasuk "Try it (for judges)"; **tinggal isi nomor telepon & URL layanan**
- [x] Penjelasan apa yang dibangun selama periode lomba — README "Built during the submission period"
- [ ] Video demo < 3 menit di YouTube (public), memperlihatkan panggilan nyata DispatchLine (inbound + barge-in + DTMF + outbound callback), tanpa musik berhak cipta — naskah: `docs/demo-video-script.md`
- [ ] Form Devpost: deskripsi, link repo, link video, nomor telepon, Track 1 — draf teks siap di `docs/devpost-submission.md` (tinggal nomor & link video)
- [ ] Kirim paling lambat **24 Jan** (buffer 1 hari)

**Kriteria selesai:** status submission di Devpost "Submitted" dan nomor masih aktif.
