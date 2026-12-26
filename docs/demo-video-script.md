# Naskah Video Demo DispatchLine (< 3 menit)

Syarat Devpost: < 3 menit, publik di YouTube, memperlihatkan proyek berjalan, **tanpa musik berhak
cipta**. Rekam layar (terminal log server + diagram) dan audio panggilan HP (speaker on / rekam
panggilan). Semua dialog di bawah dalam `en-US`.

| Waktu | Layar | Audio / narasi |
|---|---|---|
| 0:00–0:15 | Judul + diagram arsitektur README | "Stranded on the roadside, nobody wants a phone tree. DispatchLine is an AI roadside dispatcher on Twilio ConversationRelay and Gemini." |
| 0:15–1:20 | Log server (Neon Functions) di samping, HP menelepon nomor | **Panggilan inbound P1**: agent cek keselamatan → "I have a flat tire on my blue Camry near I-95 exit 42" → filler "One moment, let me check the nearest unit" → unit + ETA → konfirmasi → nomor tiket dibacakan. |
| (di tengah) | Sorot log `caller interrupted` | **Barge-in**: potong agent saat menyebut lokasi, "Sorry, it's exit 44" → agent langsung pakai koreksi. |
| (di tengah) | Sorot log `dtmf` | **DTMF**: ketik ZIP `94107` di keypad. |
| 1:20–1:50 | Terminal `npm run call:outbound -- +1… DL-1001` | **Outbound ETA callback**: HP berdering, agent menyebut tiket + ETA, "Are you still in the same spot?" |
| 1:50–2:20 | HP | **Eskalasi darurat**: "My passenger is hurt" → saran 911 + transfer ke manusia. |
| 2:20–2:45 | Log `time to first token` + `/health` | Teknis singkat: streaming token, latensi, filler, timeout fallback, reprompt hening, deploy Neon Functions. |
| 2:45–2:55 | Nomor telepon + URL repo | "Call it yourself: +1 915 350 6814. Code on GitHub, MIT licensed." |

## Tips rekaman
- Latih alur 2–3× dulu; gunakan ZIP dan lokasi yang sama tiap take agar ETA konsisten (fleet deterministik).
- Di Neon, nomor tiket naik terus dan tidak mulai lagi dari `DL-1001`; pakai nomor yang dibacakan agent untuk perintah outbound.
- Tampilkan subtitle dialog agar juri bisa mengikuti audio telepon.
