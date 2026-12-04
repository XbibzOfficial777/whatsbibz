---
title: Panggilan suara eksperimental
description: Batas pengujian, prasyarat, dan contoh satu panggilan keluar dengan izin.
---

# Panggilan suara eksperimental

::: warning Eksperimental: hasil dapat berbeda
VoIP memakai protokol WhatsApp Web tidak resmi dan bisa berhenti pada **Connecting**. Pada uji MP3 langsung sebelumnya yang diizinkan, penerima melaporkan panggilan terangkat tetapi tidak mendengar lagu; log menunjukkan `ICE_FAILED`, tidak ada kanal relay terbuka atau paket relay terkirim/diterima, dan feeder hanya mengirim diam lokal. State WASM `Active` tidak teramati. Uji ini sengaja menonaktifkan percobaan ulang relay dan tidak mencoba port alternatif. Penyebab pastinya belum diketahui. Pada uji berikutnya dengan `relayReconnectAttempts: 4` (default), penerima mengonfirmasi lagu terdengar; log menunjukkan `Active`, kanal relay terbuka dan paket dua arah. Ini bukti satu panggilan, bukan jaminan semua jaringan atau bukti penyebab kegagalan sebelumnya. Jangan menganggap `ready`, `ringing`, atau status `connected` sebagai bukti penerima mendengar suara.
:::

## Alur singkat untuk pemula

1. Siapkan Node.js dan aplikasi yang sudah dapat login lewat [mulai cepat](/guide/getting-started). Pastikan socket sudah `open`; jangan memakai dua proses untuk satu direktori sesi.
2. Pasang peer WebRTC, FFmpeg, dan FFprobe seperti di bawah. Siapkan file atau URL MP3 yang Anda berhak putar.
3. Minta persetujuan penerima. Siapkan nomor hanya dalam konfigurasi operator, bukan dari chat publik.
4. Panggil fungsi `putarSekali` pada contoh di bawah **sekali** dari aplikasi Anda; contoh ini mendefinisikan fungsi, bukan program lengkap dan tidak otomatis melakukan panggilan.
5. Tunggu akhir panggilan dan tanya penerima apakah audio terdengar. Bersihkan bridge; jika gagal, baca [diagnostik](#diagnostik-dan-sesi) sebelum mencoba lagi.

| Yang terlihat | Artinya | Bukan bukti |
|---|---|---|
| `ready` | bridge terhubung ke socket | panggilan/media tersambung |
| `ringing` | state berdering diterima | panggilan dijawab atau audio terdengar |
| `Active` | WASM masuk state aktif | lagu terdengar di HP |
| `audio_finished` | sumber lokal selesai dan jeda akhir berlalu | semua sampel sudah diputar penerima |

Contoh `callMp3` dan `.callmp3` di bawah memerlukan 2.1.2 atau checkout yang sesuai; npm 2.1.1 belum menyertakan API tersebut. [Prompt untuk AI agent](/guide/ai-prompts) tersedia jika ingin meminta bantuan mengintegrasikan contoh.

## Prasyarat

- Panggil hanya penerima yang menyetujui, dari akun yang Anda kendalikan. Gunakan hanya audio yang Anda berhak putar.
- Pasang `@roamhq/wrtc` yang sesuai platform, misalnya `npm install @roamhq/wrtc@0.10.0`. Diperlukan binary native yang kompatibel dengan Node dan OS.
- Pasang FFmpeg di `PATH`. Audio yang diberikan kepada `audioSource` harus berasal dari sumber **tepercaya**; jangan meneruskan teks chat atau URL sewenang-wenang ke FFmpeg.
- Jalankan dengan sumber daya memadai dan akses jaringan ke relay WhatsApp. Respons STUN publik saja tidak membuktikan relay tersebut dapat dicapai. WASM memakai dua kumpulan worker; default 20 per kumpulan dan bisa memakai banyak memori. `workerPoolSize` dapat diatur 4–20, tetapi nilai di bawah 20 masih eksperimental dan bisa menyebabkan deadlock.
- Hubungkan `VoipClient` ke socket yang sudah login dan `open`. Satu bridge per socket, satu panggilan keluar sekaligus. Jangan memakai dua proses untuk direktori sesi yang sama.

## Contoh panggilan yang dipicu secara eksplisit

Fungsi ini **tidak** dijalankan otomatis pada setiap reconnect. Panggil hanya setelah aplikasi menerima `ready`, mendapatkan persetujuan penerima, dan memverifikasi hak atas berkas audio.

```js
import { VoipClient } from '@xbibzlibrary/whatsbibz';

export async function callOnce(sock, phone, trustedAudioFile) {
  const voip = new VoipClient({
    onDiagnostic: ({ component, code }) => console.log('VoIP:', component, code),
  });
  try {
    await voip.connectWithSocket(sock);
    const call = await voip.call(phone, {
      audioSource: trustedAudioFile,
      connectTimeoutMs: 45_000,
      durationMs: 180_000, // dihitung sejak dial, termasuk waktu menunggu jawaban
      endOnAudioEnd: true,
    });
    call.on('ringing', () => console.log('Berdering'));
    call.on('connected', () => console.log('Status WASM aktif; audio belum terverifikasi'));
    const reason = await call.waitForEnd();
    return { reason, stats: voip.getStats() };
  } finally {
    voip.disconnect(); // tidak logout atau menghapus sesi WhatsApp
  }
}
```

Feeder mengirim diam sampai state WASM `Active`, lalu memulai sumber audio. Jika tidak pernah aktif, `connectTimeoutMs` mengakhiri panggilan; `durationMs` membatasi total waktu sejak dial. Nilai `0` menonaktifkan timer terkait. `endOnAudioEnd: true` menutup setelah audio selesai; default-nya `false` dan feeder melanjutkan diam. Penerima tetap perlu mengonfirmasi audio terdengar.

## `callMp3`: lagu pilihan dengan sumber terbatas

Fitur berikut masih **eksperimental dan belum dirilis di npm 2.1.1**. Contoh hanya mendefinisikan fungsi; jangan memanggilnya sebelum penerima menyetujui panggilan dan pemutaran lagu.

```js
import { VoipClient } from '@xbibzlibrary/whatsbibz';

export async function putarSekali(sock, nomorYangSudahSetuju) {
  const voip = new VoipClient({
    mp3AllowedHosts: ['u.pone.rs'], // ditetapkan operator, bukan dari pesan chat
    onDiagnostic: ({ component, code }) => console.log('VoIP:', component, code),
  });
  try {
    await voip.connectWithSocket(sock); // socket harus sudah login dan open
    const call = await voip.callMp3(nomorYangSudahSetuju, {
      url: 'https://u.pone.rs/axpaolfr.mp3',
      setupTimeoutMs: 30_000,
      connectTimeoutMs: 45_000,
      durationMs: 180_000, // dari dial, termasuk waktu berdering
      audioEndGraceMs: 1_000,
    });
    call.on('connected', () => console.log('State aktif; audio belum terbukti terdengar'));
    const reason = await call.waitForEnd();
    return { reason, stats: voip.getStats() };
  } finally {
    voip.disconnect(); // tidak logout atau menghapus sesi
  }
}
```

Alternatifnya berikan `{ data: mp3Bytes }`, dengan `mp3Bytes` berupa `Buffer` atau `Uint8Array` yang diperoleh secara tepercaya; **jangan** memberikan path lokal mentah dari chat. Pastikan pemuatan buffer sendiri juga dibatasi sebelum membaca file. Berikan tepat satu dari `url` atau `data`. `callMp3` menyalin buffer, memeriksa stream awal dengan FFprobe, dan memberi FFmpeg byte melalui pipe dengan protokol `pipe` saja. Preflight bukan pemeriksaan seluruh bitstream; error dekode selanjutnya dapat mengakhiri panggilan dengan `audio_error`.

- Untuk URL, hostname HTTPS harus cocok **persis** dengan `mp3AllowedHosts` yang dikonfigurasi operator, port 443; kredensial URL, IP literal, redirect dan alamat nonpublik ditolak. Semua jawaban DNS IPv4 diperiksa dan satu alamat yang lolos dipin untuk koneksi dengan verifikasi TLS hostname; host yang hanya memiliki IPv6 tidak didukung. Tidak ada cookie, redirect, atau kompresi HTTP yang diikuti. Gunakan firewall/egress policy juga; daftar host tepercaya dan filter ini bukan sandbox universal, dan jangan biarkan pengirim chat mengubah allow-list atau path executable.
- Batas default 20 MiB (`mp3MaxBytes` boleh diperkecil), timeout total DNS/unduh 15 detik, dan timeout FFprobe 10 detik; pemrosesan buffer membutuhkan memori tambahan. Tidak ada path lokal untuk sumber audio yang dibuka oleh `callMp3`. FFmpeg dan FFprobe harus tersedia; path executable hanyalah konfigurasi operator tepercaya.
- `setupTimeoutMs` default 30 detik untuk persiapan penerima, `connectTimeoutMs` 45 detik, dan `durationMs` 360 detik sejak dial. Ketiganya wajib terbatas untuk `callMp3`: 1–60 detik, 1–60 detik, dan 1–600 detik. Unduh dan probe berlangsung **sebelum** timer dial; operasi lookup jaringan yang sudah dimulai mungkin masih selesai setelah timeout, tetapi hasil terlambat tidak akan memulai panggilan. `disconnect()` membatalkan penyiapan dan membersihkan bridge. Batas ini tidak mencakup `connectWithSocket()` awal; terapkan timeout aplikasi dan panggil `disconnect()` jika inisialisasi bridge macet.
- Sebelum `Active`, feeder mengirim diam. Setelah `Active`, sumber dimulai sekali; stop/start capture dengan format sama dijeda/dilanjutkan tanpa memulai lagu ulang. Perubahan format PCM di tengah lagu berakhir `audio_error` dengan `CAPTURE_RECONFIGURED`, bukan memutar ulang diam-diam. Setelah audio habis, `callMp3` menunggu `audioEndGraceMs` (default 1 detik, maksimum 5 detik) lalu menutup; jeda ini bukan bukti sampel terakhir sampai ke penerima. `lastAudio` adalah counter lokal saja; `underflowChunks` mencatat kekurangan data sebelum EOF, sedangkan `postEofSilenceChunks` menghitung diam yang disengaja setelah EOF.
- Sampel URL di atas telah diunduh dengan kebijakan terbatas. File contoh 60,0555 detik juga diuji penuh melalui feeder, FFmpeg dan sink tiruan secara offline; PCM-nya cocok dengan dekode referensi. Ini **bukan** uji panggilan nyata atau bukti suara terdengar di HP.

## Contoh perintah bot opt-in

`example/callmp3-command.js` di checkout menyediakan `.callmp3 <alias-penerima> <alias-lagu>`; file contoh tidak masuk tarball npm. Pendaftaran harus dilakukan eksplisit setelah membuat router dengan `owners` dan `allowedChats` yang ketat. Penerima dan URL disimpan dalam konfigurasi operator, bukan diterima sebagai argumen bebas dari chat. Router default mengabaikan pesan `fromMe`; ubah pengaturan itu hanya jika Anda memahami konsekuensi otorisasinya.

```js
import { registerCallMp3 } from './example/callmp3-command.js';

// `router` adalah createCommandRouter yang sudah diberi owners dan allowedChats.
const mp3Command = registerCallMp3(router, {
  allowedHosts: ['u.pone.rs'],
  songs: { contoh: 'https://u.pone.rs/axpaolfr.mp3' },
  recipients: { teman: process.env.CONSENTING_RECIPIENT_PHONE },
});
// Owner pada chat yang diizinkan dapat mengetik: .callmp3 teman contoh
// Panggil mp3Command.stop() saat shutdown, sebelum router/client ditutup.
```

Satu upaya saja per perintah, tidak ada retry atau panggilan otomatis saat reconnect; inisialisasi bridge pada contoh dibatasi 60 detik dan bridge dilepas setelah panggilan selesai. Konfirmasi persetujuan penerima secara terpisah. `VoipClient.call(..., { audioSource })` yang lama tetap hanya untuk sumber tepercaya, tanpa pembatas URL `callMp3`.

## Diagnostik dan sesi

- `voip.getStats().connected` berarti bridge menempel pada socket, **bukan** panggilan atau media terhubung. Hitungan paket relay adalah counter aplikasi, bukan pengamatan paket ICE pada jaringan; nol tidak membuktikan tidak ada paket ICE. Counter juga tidak memastikan audio diputar di perangkat penerima.
- `ICE_FAILED` menandakan ICE relay gagal; `CONNECTION_TIMEOUT` berarti panggilan tidak mencapai state aktif sebelum batas waktu (misalnya tidak dijawab), bukan diagnosis penyebabnya. Secara default implementasi dapat mencoba port web dan kemudian port yang diumumkan untuk IP relay yang sama, tetapi tidak menjamin koneksi. `relayReconnectAttempts` menerima bilangan bulat 0–4 (default 4); nilai 0 menonaktifkan upaya ulang per relay dan idle ICE restart sampai panggilan dibersihkan, seperti pada uji di atas. Ini tidak membatasi retry yang dibuat aplikasi atau lapisan lain. Jangan spam percobaan; periksa izin, akses jaringan, versi aplikasi, dan lingkungan.
- `READY_TIMEOUT_ASSUMED` berarti callback siap WASM tidak terlihat dalam 15 detik dan kompatibilitas lama melanjutkan berdasarkan asumsi; itu **bukan** bukti stack siap atau panggilan berhasil.
- Hindari dump paket/SDP dan jangan bagikan nomor, token, kode pairing, atau file sesi. `CALL_DUMP_RELAY_PACKETS_PATH` membuat dump sensitif dan sebaiknya tidak diaktifkan pada produksi.
- Gunakan `preserveSession: true` dan `await client.close()` saat shutdown. Penulisan tiap berkas auth memakai rename satu direktori, tetapi bukan transaksi multi-berkas atau jaminan tahan mati listrik. Kesalahan simpan dilaporkan logger; server masih dapat menolak sesi. Cadangkan sesi secara privat.
