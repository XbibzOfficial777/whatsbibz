---
title: Prompt untuk AI agent
description: Prompt siap salin untuk membuat, menguji, dan melakukan debugging aplikasi WhatsBibz secara aman.
---

# Prompt siap salin untuk AI agent

Gunakan tombol **copy** di pojok kanan atas blok untuk menyalin prompt. Tempel ke AI agent Anda, lalu isi bagian dalam `<...>` dengan kebutuhan sendiri. Agent harus memiliki akses ke repository atau dokumentasi yang dimaksud; prompt tidak otomatis memberi akses. Jangan tempel kode pairing, QR, token, file sesi, isi chat pribadi, nomor orang lain, atau data sensitif ke agent.

::: warning Status 2.1.2
API baru memerlukan versi **2.1.2** atau checkout lokal yang sesuai. Paket npm 2.1.1 yang terbit belum memiliki semua API yang dijelaskan di sini. Minta agent memeriksa versi dan ekspor yang benar, bukan mengarang API atau mengasumsikan versi mana pun sudah terpasang.
:::

## 1. Buat bot pertama

```text
Bantu saya membuat bot Node.js ESM dengan @xbibzlibrary/whatsbibz.
Kebutuhan: <jelaskan fitur, misalnya perintah .ping pada satu chat yang diizinkan>.
Lingkungan: <OS, versi Node, lokasi repository atau versi paket>.

Baca package.json, panduan getting-started, bot-toolkit dan contoh yang relevan sebelum menulis kode. Verifikasi API dan versi yang benar; jangan mengarang ekspor. Jika memakai npm 2.1.1, jangan gunakan API yang hanya ada di checkout 2.1.2. Jelaskan instalasi, struktur file, environment variable, cara menjalankan, dan cara menghentikan bot. Buat contoh minimal dengan allow-list chat dan pemilik, hindari membalas pesan sendiri, dan uji handler menggunakan mock tanpa menghubungi WhatsApp.

Beritahu saya bahwa auto-follow channel aktif secara default dan gunakan autoFollowChannel: false jika saya tidak memintanya. Jaga sesi, QR, pairing code dan token tetap privat. Jangan login, pairing, mengirim pesan, menelepon, mengubah akun, commit, push atau publish tanpa izin eksplisit saya. Laporkan pengujian dan keterbatasannya.
```

## 2. Tambahkan stiker dan reaksi

```text
Di proyek WhatsBibz saya, implementasikan <konversi stiker / balasan quoted / reaksi stiker>.
Periksa versi library, signatures TypeScript, docs/guide/bot-toolkit.md dan contoh yang relevan. Jelaskan input, kebutuhan FFmpeg, batas media, serta perbedaan balasan quoted dengan kandidat reaksi tipe 11. Gunakan data lokal tepercaya dan batasi ukuran; hindari URL atau executable dari pesan pengguna. Tambahkan tes mock untuk sukses dan input tidak valid. Hasil satu uji reaksi chat pribadi tidak menjamin grup, self-chat, atau semua versi WhatsApp. Jangan mengirim apa pun ke akun nyata tanpa izin saya.
```

## 3. Panggilan MP3 opt-in

```text
Bantu saya menambahkan perintah opt-in .callmp3 ke bot WhatsBibz saya.
Baca docs/guide/voip.md dan example/callmp3-command.js. Periksa versi dan API aktual sebelum implementasi. Hanya owner dan chat yang dikonfigurasi boleh menjalankan perintah; nomor penerima dan URL lagu harus dipilih dari alias yang dikonfigurasi operator, bukan input bebas chat. Pastikan persetujuan penerima dan hak audio, batas ukuran/waktu, exact HTTPS host allow-list, cleanup, serta tes offline dengan mock. Jangan menelepon, pairing, mengirim pesan, atau mencoba ulang ke perangkat nyata tanpa izin eksplisit saya.

Jelaskan dependensi @roamhq/wrtc, FFmpeg/FFprobe, prasyarat socket siap, fungsi relayReconnectAttempts default 4, dan bahwa status Active atau packet counter tidak membuktikan audio terdengar. Satu uji langsung dengan default retry dikonfirmasi terdengar, tetapi bukan jaminan semua jaringan. Jangan menampilkan token, sesi, SDP, IP relay atau log mentah dalam jawaban.
```

## 4. Debug tanpa membocorkan sesi

```text
Selidiki masalah WhatsBibz berikut: <gejala dan pesan error yang sudah disanitasi>.
Pertama baca kode dan dokumentasi yang benar, jelaskan hipotesis beserta tingkat kepastian, dan buat reproduksi serta tes lokal/mock. Jangan menyimpulkan penyebab dari ACK, ringing, ICE_FAILED atau counter relay saja. Jangan membaca/menampilkan kredensial sesi, kode pairing, QR, token, isi chat, atau nomor. Sebelum tindakan live apa pun, jelaskan sasaran dan jumlah tindakan lalu minta izin eksplisit saya. Tunjukkan perubahan, perintah tes, hasil, dan batas verifikasinya.
```

## Lanjut membaca

- [Mulai cepat](/guide/getting-started) untuk instalasi dan pairing.
- [Toolkit bot dan stiker](/guide/bot-toolkit) untuk router, keamanan dan contoh stiker.
- [Panggilan MP3](/guide/voip) untuk contoh fungsi dan troubleshooting.
- [Keamanan](/security) untuk perlindungan sesi dan penggunaan bertanggung jawab.
