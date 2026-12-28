# Naskah Video Demo DispatchLine (target 2:40, batas 3:00)

Syarat Devpost: < 3 menit, publik di YouTube, memperlihatkan proyek berjalan, **tanpa musik berhak
cipta**. Semua dialog dalam bahasa Inggris (`en-US`).

DispatchLine yang menelepon HP Anda, jadi tidak perlu pulsa; biayanya dari saldo Twilio. Panggilan
direkam di Twilio (suara Anda dan agent di kanal terpisah), jadi suaranya bersih tanpa mikrofon.

## Susunan video

| Waktu | Gambar | Suara |
|---|---|---|
| 0:00–0:06 | `docs/video/title.png` | – |
| 0:06–1:36 | Video HP saat panggilan 1 + subtitle | **Panggilan 1**: ban kempes, keypad, barge-in, tiket |
| 1:36–2:01 | Video HP berdering + subtitle | **Panggilan 2**: callback ETA untuk tiket yang sama |
| 2:01–2:21 | Subtitle | **Panggilan 3**: darurat, saran 911, transfer |
| 2:21–2:34 | `docs/video/architecture.png`, lalu log `time to first token` | – |
| 2:34–2:40 | `docs/video/end.png` | – |

Tidak perlu narasi: teks di layar sudah cukup. Beri label singkat saat fiturnya terjadi:
`Keypad ZIP entry`, `Interrupted mid-sentence`, `Ticket saved`, `911 advice, then a human`.

## Sebelum merekam

1. Pastikan Gemini sedang cepat: lakukan satu panggilan latihan. Kalau jawaban terasa > 2 detik, coba lagi nanti.
2. Ruangan sepi, HP tidak memakai speaker. HP kedua atau webcam merekam layar HP Anda.
3. Tutupi nomor pribadi di layar HP dan jangan tampilkan `.env` atau kode akses.
4. Maksimal 10 panggilan keluar per jam dan 240 menit per bulan (dipakai bersama juri).

## Panggilan 1: ban kempes (±90 detik)

```
npm run demo:record -- +62XXXXXXXXXXX
```

| Agent (kira-kira) | Anda |
|---|---|
| "…are you and everyone with you in a safe spot away from traffic?" | **"Yes, we're safe on the shoulder. I have a flat tire."** |
| Menanyakan mobil | **"A blue Toyota Camry."** |
| Menanyakan lokasi / ZIP | **"I-95, near exit forty-two."** Saat ZIP diminta, ketik **`94107`** di keypad |
| "I have a roadside service van… near exit 42…" | Potong di tengah kalimat: **"Sorry, it's exit forty-four."** |
| Menawarkan unit lagi | **"Yes, please send them."** |
| Membacakan nomor tiket | Catat nomornya. **"Thank you, that's all. Goodbye."** |

## Panggilan 2: callback ETA (±25 detik)

```
npm run demo:record -- +62XXXXXXXXXXX DL-XXXX
```

Pakai nomor tiket dari panggilan 1. Setelah agent menyebut ETA: **"Yes, I'm still in the same spot. Thank
you, goodbye."**

## Panggilan 3: darurat (±20 detik)

Perintah sama dengan panggilan 1. Saat agent menanyakan keselamatan: **"No, we crashed and my passenger is hurt."**

Agent memberi saran 911, lalu Twilio **benar-benar menelepon `HUMAN_FALLBACK_NUMBER`**. Beri tahu pemilik nomor
itu dulu. Tutup telepon setelah terdengar "Connecting you to a person now."

## Setelah merekam

- Hasil WAV ada di folder `demo/` (tidak ikut masuk git). Salinannya tetap ada di Twilio Console sampai dihapus.
- Potong jeda panjang hanya di antara panggilan, bukan jeda sebelum agent menjawab: latensi ikut dinilai, jadi tampilkan apa adanya.
- Periksa durasi < 3:00, unggah ke YouTube sebagai **Public**, lalu isi link di `docs/devpost-submission.md`.
