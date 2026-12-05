# Panduan Mulai — Fondasi Twilio Voice AI Hackathon

Fondasi ini sudah berisi server voice agent yang jalan (ConversationRelay + Claude/Gemini/DeepSeek),
16 test yang lulus, dan Spec Kit yang terpasang untuk **Claude Code** (`.claude/skills`) dan
**Antigravity** (`.agents/skills`). Tinggal tentukan ide, lalu kembangkan lewat alur Spec Kit.

## 1. Prasyarat di laptop
- **Node.js 22+**: `node -v`
- **Git** (di Windows pakai Git for Windows, karena script Spec Kit memakai bash/Git Bash)
- **uv** + Spec Kit CLI (opsional, untuk upgrade Spec Kit nanti):
  ```bash
  uv tool install specify-cli --from git+https://github.com/github/spec-kit.git
  ```
- **ngrok** (atau Cloudflare Tunnel) supaya Twilio bisa menjangkau server lokal.

## 2. Jalankan pertama kali (tanpa API key)
```bash
npm install
cp .env.example .env     # Windows PowerShell: Copy-Item .env.example .env
```
Di `.env` ubah: `LLM_PROVIDER=mock` dan `TWILIO_VALIDATE_SIGNATURE=false`.
```bash
npm run dev              # terminal 1
npm run simulate         # terminal 2 — ketik sebagai penelepon; /int = memotong, /dtmf 1, /quit
npm test                 # harus 16 passed
```

## 3. Pakai LLM sungguhan
Isi salah satu, lalu set `LLM_PROVIDER`:
| Provider | Variabel | Model default |
|---|---|---|
| Claude | `ANTHROPIC_API_KEY`, `LLM_PROVIDER=anthropic` | `claude-haiku-5-5` |
| Gemini | `GEMINI_API_KEY`, `LLM_PROVIDER=gemini` | `gemini-3.5-flash-lite` |
| DeepSeek | `DEEPSEEK_API_KEY`, `LLM_PROVIDER=deepseek` | `deepseek-flash` |

Model bisa diganti lewat `LLM_MODEL`. Model cepat lebih baik untuk telepon (latensi rendah).

## 4. Sambungkan ke nomor Twilio
1. Daftar Twilio, **minta promo code $25** lewat form hackathon
   (https://forms.gle/ovVrkQKSnznaJCSC8, paling lambat 22 Jan 2027; tidak diproses 23 Des–4 Jan).
   ConversationRelay **tidak tersedia di akun trial**, jadi akun harus di-upgrade lalu redeem
   promo code di Billing → Add Funds → Promo Code.
2. Beli nomor yang mendukung voice (nomor AS paling mudah).
3. `ngrok http 8080` → salin URL https ke `PUBLIC_BASE_URL` di `.env`.
4. Twilio Console → Phone Numbers → nomor Anda → *A call comes in* → Webhook
   `POST https://<PUBLIC_BASE_URL>/voice`.
5. Isi `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, set
   `TWILIO_VALIDATE_SIGNATURE=true`, jalankan `npm run dev`, lalu telepon nomornya.

Juri wajib bisa menelepon nomor Anda **atau** memicu panggilan keluar. Keduanya sudah ada:
isi `OUTBOUND_CALL_TOKEN`, lalu `npm run call:outbound -- +62812xxxxxxx`.

## 5. Kembangkan dengan Spec Kit

**Rencana per fase (jadwal, langkah, prompt Spec Kit, dan kriteria selesai) ada di
`docs/ROADMAP.md`.** Ringkasan alurnya:
Buka folder ini di VS Code (Claude Code) atau Antigravity, lalu jalankan berurutan:
1. `/speckit-constitution` — prinsip proyek **sudah diisi**; jalankan hanya kalau mau mengubah.
2. `/speckit-specify <ide Anda>` — contoh prompt ada di `docs/hackathon-brief.md`.
3. `/speckit-clarify` (opsional) → `/speckit-plan` → `/speckit-tasks` → `/speckit-analyze` (opsional)
4. `/speckit-implement`

Konteks untuk agent ada di `CLAUDE.md` (Claude Code) dan `AGENTS.md` (Antigravity) — isinya sama.

> Catatan: Spec Kit menandai kombinasi Claude + Antigravity sebagai "not multi-install safe"
> (`specify integration status` menampilkan ERROR). Itu hanya peringatan formal; kedua set skill
> identik dan bisa dipakai. Default integration = `claude`.

## 6. Yang perlu diganti sebelum submit
- Persona & greeting di `src/agent/personas.ts` (Track 1 = `default`, Track 2 = `npc`)
- Tool contoh `get_current_time` di `src/agent/tools.ts` → ganti dengan integrasi nyata
- Nomor telepon & deskripsi di `README.md`
- Repo **public** di GitHub dengan `LICENSE` MIT (sudah ada), video demo YouTube < 3 menit

## 7. Deploy agar juri bisa menelepon kapan saja
Contoh Cloud Run ada di README (`--min-instances 1 --timeout 3600`). Setelah deploy, ganti
`PUBLIC_BASE_URL` dan webhook nomor Twilio ke URL Cloud Run.

## Struktur penting
```
src/server.ts          rute HTTP + WebSocket
src/relay/session.ts   logika satu panggilan (streaming, interrupt, tools, handoff)
src/llm/               adapter Claude / Gemini / DeepSeek / OpenAI / mock
src/agent/             persona dan tools
tests/                 test Vitest (offline)
scripts/               simulator panggilan & pemicu panggilan keluar
.specify/              Spec Kit (template, script, constitution)
.claude/skills         perintah /speckit-* untuk Claude Code
.agents/skills         perintah /speckit-* untuk Antigravity
docs/hackathon-brief.md ringkasan rules, checklist submission, kriteria juri
docs/ROADMAP.md        rencana pengembangan per fase (Fase 0–6)
```
