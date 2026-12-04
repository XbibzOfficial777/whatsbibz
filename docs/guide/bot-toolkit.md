---
title: Toolkit bot dan stiker (2.1.2)
description: Command, antrean, deduplikasi, diagnostik, dan reaksi stiker eksperimental.
---

# Toolkit bot, stiker, dan diagnostik — 2.1.2

> **Persyaratan versi:** fitur di halaman ini belum tersedia di npm 2.1.1. Gunakan versi 2.1.2 setelah tersedia di npm atau checkout lokal yang sesuai. Contoh repository tidak selalu termasuk tarball npm.

Router, penyimpanan, antrean, dan diagnostik dipakai secara eksplisit; **log aktivitas ringkas** pada wrapper aktif secara bawaan dalam checkout ini. Default auto-follow library tetap **aktif** ke `120363333911663927@newsletter` setelah koneksi terautentikasi; beritahukan pemilik akun. Untuk mematikannya gunakan `socketConfig: { autoFollowChannel: false }` saat membuat wrapper. Mematikan fitur tidak meng-unfollow akun. Contoh starter di bawah secara sengaja memilih opt-out, kecuali operator mengaktifkannya secara eksplisit.

## Pilih jalur yang tepat

| Tujuan | Mulai dari | Yang perlu disiapkan |
|---|---|---|
| Bot pertama | [Mulai cepat](/guide/getting-started), lalu starter di bawah | Node, akun sendiri, sesi privat dan chat yang diizinkan |
| Perintah `.ping` / `.health` | [Starter bot](#starter-bot) dan [command dan plugin](#command-dan-plugin) | Allow-list chat dan owner |
| Stiker atau reaksi | [Stiker dan reaksi stiker](#stiker-dan-reaksi-stiker) | Buffer media tepercaya, FFmpeg bila konversi diperlukan, pesan target |
| Panggilan berisi lagu | [Panduan VoIP](/guide/voip) | Penerima setuju, socket siap, FFmpeg/FFprobe dan peer WebRTC |
| Dibantu AI agent | [Prompt siap salin](/guide/ai-prompts) | Kebutuhan yang jelas tanpa kredensial |

**Urutan pemula:** jalankan starter, tautkan akun secara privat, kirim `.ping` di chat yang diizinkan, lalu aktifkan fitur lain satu per satu. Uji dengan mock dahulu; pairing, pengiriman dan panggilan live hanya dilakukan dengan izin. `ACK` hanya berarti server mengakui stanza, bukan jaminan konten terlihat atau terdengar.

## Starter bot

File [`example/starter-bot.js`](../../example/starter-bot.js) ada di repository, **bukan** pada tarball npm. Jalankan dari akar checkout dan Node yang dipatch. Siapkan direktori sesi yang privat dan persisten. Contoh membutuhkan setidaknya satu chat dalam allow-list sebelum membuat koneksi:

```bash
export WHATSBIBZ_ALLOWED_CHATS='1234567890@s.whatsapp.net,12345-67890@g.us'
export WHATSBIBZ_OWNER_JIDS='1234567890@s.whatsapp.net'
export WHATSBIBZ_AUTH_DIR="$HOME/.whatsbibz/starter-session"
export WHATSBIBZ_DEDUP_FILE="$HOME/.whatsbibz/starter-state/messages.json"
# Opsional untuk pairing dengan nomor; tanpa nomor gunakan QR.
export WHATSBIBZ_PHONE='628xxxxxxxxxx'
node example/starter-bot.js
```

Ganti contoh JID dengan chat dan owner yang benar. `.ping` membalas di chat yang diizinkan; `.health` hanya bagi owner yang cocok. Starter tidak mengizinkan pesan sendiri secara default. Starter memilih `autoFollowChannel: false`; `WHATSBIBZ_AUTO_FOLLOW=1` secara eksplisit mengaktifkan auto-follow untuk contoh ini. Ini tidak mengubah default library. Jaga kode pairing, QR, file sesi, dan file deduplikasi tetap privat; gunakan satu proses per sesi dan per file penyimpanan.

## Command dan plugin

```js
// Dari aplikasi yang memakai build 2.1.2 checkout:
import { createCommandRouter } from '@xbibzlibrary/whatsbibz';

const router = createCommandRouter({
  client,
  prefix: '.',
  allowedChats: ['1234567890@s.whatsapp.net'],
  owners: ['1234567890@s.whatsapp.net'],
  onError: () => console.error('Perintah gagal'),
});

router.command('ping', async (ctx) => ctx.reply('pong'), { aliases: ['p'] });
router.command('secret', async (ctx) => ctx.reply('owner'), { permission: 'owner' });
router.command('admin', async (ctx) => ctx.reply('admin grup'), { permission: 'admin' });
router.use((r) => { r.command('hello', (ctx) => ctx.reply('Halo!')); });
// Saat mematikan aplikasi: router.stop();
```

Registrasi plugin adalah fungsi sinkron yang dipilih operator; tidak ada pemuatan otomatis atau sandbox untuk kode pihak ketiga. Hanya `messages.upsert` bertipe `notify` dan pesan teks yang diproses, pesan sendiri diabaikan kecuali `allowOwn: true`. Tanpa `allowedChats`, perintah yang didaftarkan berlaku di semua chat yang diterima; batasi chat dan akses sesuai kebutuhan. Router berpindah ke socket baru saat reconnect, bahkan bila `readyOnEveryConnect: false`.

Owner dicocokkan berdasarkan JID dan domain yang dinormalisasi; PN dan LID **tidak** dianggap sama hanya karena angkanya mirip. Daftarkan identitas yang sesuai. Untuk `permission: 'admin'`, router mengambil metadata grup dan memeriksa peserta `admin`/`superadmin`; tanpa metadata yang cocok, akses ditolak. Perubahan hak akses bersamaan dan perbedaan identitas tetap dapat terjadi. `authorize(ctx, spec)` adalah kebijakan tambahan yang dapat **memperketat**, bukan mengesampingkan pemeriksaan owner/admin. Handler dan plugin adalah kode tepercaya; sanitasi argumen dan lakukan otorisasi lagi untuk tindakan sensitif.

## Banner dan log aktivitas otomatis

Banner versi otomatis ditulis sekali per proses ke stderr. Pada terminal interaktif berwarna, kilau bergeser selama sekitar 210 ms dalam tiga baris pendek yang hanya ditambahkan; tidak ada penghapusan baris log. Tidak ada animasi pada non-TTY, `TERM=dumb`, `CI`, `NO_COLOR`, `NO_MOTION`, terminal sangat sempit, atau setelah backpressure. `FORCE_COLOR` dapat mewarnai banner non-TTY tetapi tidak memulai animasi. `WHATSBIBZ_BANNER_ANIMATE=0` mematikan gerakan saja; `banner: false` atau `WHATSBIBZ_BANNER=0` mematikan banner (opsi `banner: true` mengabaikan variabel terakhir). Timer tidak menahan proses sehingga kilau bisa berhenti lebih cepat jika proses keluar.

`createBibzWhats()` di checkout ini mengaktifkan log aktivitas agregat secara bawaan. Log menghitung `messages.upsert` bertipe `notify` (tidak termasuk pesan sendiri kecuali `includeOwn: true`), command berprefiks yang mencapai router, dan panggilan warning/error dari wrapper serta logger socket bawaannya. Hitungan command adalah **kiriman yang terdeteksi**, termasuk command yang tidak dikenal atau ditolak setelah pemeriksaan awal, bukan jumlah handler yang berhasil. Pesan yang diduplikasi dapat terhitung lagi. Error handler router ikut dihitung; exception aplikasi di luar library tidak otomatis tertangkap. Contoh baris: `[WhatsBibz] message=3 command=1 warning=1 error=1`.

Secara bawaan ringkasan dikumpulkan selama satu detik, hanya ada satu timer ketika ada aktivitas, tidak ada file log dan tidak ada output saat idle. `intervalMs` menerima 50–60000; saat stream penuh, hitungan digabung sampai `drain`, bukan menumpuk baris. `client.close()` mencoba mencetak sisa hitungan; proses mendadak mati, stream rusak/penuh, atau sink kustom dapat kehilangan output. Ini bukan audit log yang tahan crash atau jaminan semua kejadian unik. `activityLog: false` mematikan fitur; `client.activityLog?.getSnapshot()` menyediakan hitungan dalam memori.

```js
// Konfigurasi untuk createBibzWhats(options); pemanggilan client akan terhubung.
const options = {
  activityLog: { intervalMs: 1000, includeOwn: false, stream: process.stderr },
  socketConfig: { autoFollowChannel: false },
};
// const client = await createBibzWhats(options);
// console.log(client.activityLog?.getSnapshot());
// await client.close();
```

Ringkasan ini tidak menyimpan isi pesan, nama/argumen command, nomor, ID, media, payload, atau rincian error. Namun **log lain tidak otomatis disanitasi**: logger wrapper lama masih dapat mencetak nomor/rincian error, logger kustom dan dependensi dapat mencetak data sensitif, dan kode pairing/QR harus tetap privat. Jika `logger` aplikasi diberikan, ringkasan menggunakan `logger.info` kecuali `activityLog.stream` ditetapkan. `socketConfig.logger` kustom menggantikan logger socket bawaan, sehingga warning/error-nya tidak otomatis masuk hitungan ringkas; atur sendiri. Starter memakai logger wrapper senyap dan stream ringkasan eksplisit, tetapi tetap menampilkan pairing/QR secara privat bila diperlukan.

## Deduplikasi dan antrean

```js
import { createFileMessageDeduper, createSendQueue } from '@xbibzlibrary/whatsbibz';
const deduper = await createFileMessageDeduper({ filePath: 'private-state/seen.json', ttlMs: 86_400_000 });
const queue = createSendQueue({ getSocket: () => client.sock, maxPending: 100, intervalMs: 500, perChatIntervalMs: 1000 });
// Berikan deduper pada createCommandRouter({ client, deduper, ... }).
// Dalam handler: await queue.send(ctx.chatId, { text: 'pong' }, { quoted: ctx.message });
// Saat shutdown: await queue.close(); await deduper.close();
```

Deduplikator menyimpan hash identitas pesan dan waktu kedaluwarsa, bukan isi pesan. File diganti secara atomik dalam direktori yang sama, dengan mode file 600/direktori baru 700 di POSIX; atur ACL sendiri pada platform lain. Hash bukan enkripsi. File rusak ditolak, bukan di-reset diam-diam. **Satu instance/proses per file:** tidak ada penguncian antarproses, transaksi dengan WhatsApp, atau jaminan exactly-once. Pesan ditandai sebelum handler berjalan, sehingga crash atau handler gagal bisa membuatnya tidak diproses lagi sampai TTL habis. Entri yang kedaluwarsa atau terbuang karena kapasitas dapat diproses kembali.

Antrean bersifat FIFO dalam memori dengan satu pengiriman aktif, batas kapasitas dan jeda global/per-chat. Hanya respons `429` yang dicoba lagi dengan jeda terbatas; status yang rusak atau saling bertentangan tidak dicoba ulang. Dari `retryAfterMs` dan header `Retry-After`, jeda terpanjang yang tersedia dihormati; jeda yang melebihi batas menyebabkan kegagalan, tidak diabaikan. Metadata jeda yang rusak atau tidak dapat diakses juga menghentikan retry otomatis; untuk tanggal, hanya bentuk HTTP kanonis (IMF-fixdate) yang diterima. Error transport yang hasilnya tidak pasti **tidak** otomatis dicoba lagi. Antrean tidak bertahan setelah proses berhenti, tidak menjamin exactly-once atau bebas pemblokiran. `close()` menolak pekerjaan yang belum dimulai dan menunggu yang sedang berjalan; ia tidak dapat membatalkan kiriman yang sudah dikirim.

## Stiker dan reaksi stiker

`convertToSticker` menerima buffer PNG, JPEG, GIF, atau MP4/MOV dengan signature `ftyp` lokal hingga 20 MiB; keluaran 512×512 dibatasi 500 KiB, konversi animasi dibatasi hingga sekitar lima detik, dan opsi `pack`/`author` menambahkan metadata EXIF. FFmpeg dan FFprobe dengan `libwebp`/`libwebp_anim` diperlukan untuk konversi. WebP 512×512 yang sudah siap dapat dipakai tanpa FFmpeg dan tidak diubah kecuali metadata diminta; `maxSeconds` tidak memotong atau memvalidasi durasi WebP siap pakai. `inspectStickerWebp` hanya memeriksa sebagian struktur dan header, bukan mendekode seluruh bitstream atau menjamin media akan tampil di WhatsApp. Tidak ada pengambilan URL oleh helper ini. Gunakan executable FFmpeg tepercaya dan yang diperbarui; jangan beri path executable dari pesan chat. Pemrosesan media tidak tepercaya masih memiliki risiko keamanan/resource, sehingga isolasi proses direkomendasikan.

```js
import { readFile } from 'node:fs/promises';
import { convertToSticker, sendStickerReaction, sendStickerReply, getStickerReaction } from '@xbibzlibrary/whatsbibz';

const { data } = await convertToSticker(await readFile('./gambar.png'), { pack: 'Paketku', author: 'Aku' });
const jid = message.key.remoteJid;

// Pilih salah satu sesuai kebutuhan; keduanya mengirim pesan ke WhatsApp.
// await sendStickerReaction(sock, jid, message.key, data); // kandidat tipe 11; kompatibilitas masih eksperimental
// await sendStickerReply(sock, jid, message, data);     // balasan stiker biasa/quoted

// Dari event pesan masuk yang sudah diterima:
const annotation = getStickerReaction(message); // null jika bukan anotasi tipe 11
```

`sendStickerReaction` membuat **kandidat eksperimental** memakai `MessageAssociation.STICKER_ANNOTATION` (nilai 11), satu upload dan satu relay per panggilan. Dalam satu uji langsung berizin ke **chat pribadi lain**, pengguna melaporkan stiker tersebut terlihat sebagai reaksi pada pesan teks di HP penerima. Ini adalah konfirmasi tampilan dari pengguna, bukan dari ACK server; versi aplikasi, grup, jenis pesan lain, dan kompatibilitas umum belum diuji. Nama enum serta tes tiruan saja tidak menetapkan spesifikasi protokol.

Pada satu uji live berizin ke chat sendiri yang dilihat di Android, server memberikan ACK tetapi pengguna melaporkan reaksi stiker merah tidak muncul. Pengguna mengonfirmasi bahwa tombol reaksi stiker tersedia di perangkat tersebut; keberadaan tombol tidak membuktikan payload ini kompatibel. **Penyebabnya belum diketahui**; ACK bukan bukti bahwa aplikasi menampilkan pesan. Pada uji yang sama, pengguna mengonfirmasi animasi dan suara stiker audio singkat, metadata pembuat bawaan `Created By Lib WhatsBibz Dev`, serta balasan stiker biru berkutip. Ini hanya pengamatan satu perangkat/akun, bukan jaminan kompatibilitas atau bukti pemutaran audio 600 detik.

Satu pengamatan lanjutan yang diizinkan untuk reaksi stiker manual berakhir ketika koneksi pengamat terputus; tidak ada struktur yang tertangkap. Dalam dua sesi gabungan berikutnya yang masing-masing diizinkan, koneksi tertutup dengan kode 408 sebelum alat mencatat upaya reaksi emoji dan sebelum tahap pengamatan stiker dimulai. Tidak ada pengiriman ulang atau koneksi ulang otomatis. Hasil ini tidak menetapkan format reaksi maupun penyebab kegagalan kandidat.

Pada sesi berikutnya yang diizinkan, satu reaksi 👍 pada pesan uji di chat sendiri dicoba dan mendapat ACK server; tampilannya di ponsel belum dikonfirmasi. Pada tahap pengamatan reaksi stiker manual, alat merekam nama field termasuk `deviceSentMessage`, `associatedChildMessage`, `audioStickerMessage`, `stickerMessage`, dan `messageAssociation`, tetapi tidak merekam nilai tipe asosiasi atau rincian parent. Bentuk tersebut saja tidak memastikan bahwa event itu reaksi native. Sesi ini tidak mengirim kandidat reaksi stiker.

`getStickerReaction` hanya mengenali bentuk field anotasi tipe 11, bukan bukti bahwa pesan itu reaksi chat. Pemeriksaan jalur dibatasi, mengutamakan asosiasi paling dekat ke stiker, menolak cabang ambigu dan parent yang tidak lengkap. Untuk envelope pesan, chat parent harus cocok persis dengan chat envelope; bila PN/LID memang diketahui sebagai alias chat yang sama, operator dapat memberikan kedua alamat tepercaya melalui `{ chatAliases: [...] }`, bukan mengambilnya dari pesan. Alias tidak menyamakan grup dengan chat langsung atau grup berbeda. Objek protobuf mentah tidak memiliki konteks envelope; pemanggil perlu memverifikasi chat dan key sebelum menggunakannya.

Audit offline menunjukkan kandidat stiker diklasifikasikan lokal sebagai `type=media`/`mediatype=sticker`; `reactionMessage` dan `encReactionMessage` diklasifikasikan sebagai `type=reaction`. Event `messages.reaction` dipancarkan untuk `reactionMessage` dengan target valid, bukan untuk kandidat stiker; belum ada handler dekode/event khusus untuk `encReactionMessage`. Key reaksi yang rusak diabaikan. Ini menjelaskan jalur lokal, bukan spesifikasi protokol atau bukti tampilan native.

Eksperimen decoder mempertahankan asosiasi luar tipe 11 hanya untuk satu payload terenkripsi pada envelope chat sendiri dengan pengirim, tujuan, chat, dan parent yang cocok dengan alamat akun, key parent yang lengkap, serta satu jalur stiker tanpa asosiasi dalam. Ia tidak menyalin secret atau metadata luar lainnya dan tidak mempromosikan kasus yang ambigu, plaintext, atau chat lain. Pemeriksaan decoder ini memakai data sintetis; pada pengamatan manual self-chat tersebut, tipe 11 **tidak tercatat sebagai nilai hasil pengamatan**. Keberhasilan tampilan di chat pribadi lain tidak memverifikasi decoder ini untuk pesan masuk nyata.

Tidak ada fallback atau pengiriman ulang otomatis; gunakan `sendStickerReply` secara eksplisit jika memang ingin balasan stiker biasa. Balasan quoted berbeda dari reaksi.

## Diagnostik bot dan panggilan

```js
import { createBotDiagnostics, createCallDiagnostics, VoipClient } from '@xbibzlibrary/whatsbibz';
const health = createBotDiagnostics({ client, queue });
console.log(health.getSnapshot()); // status, penghitung, kode status; bukan sesi atau isi chat

const calls = createCallDiagnostics();
const voip = new VoipClient({ onDiagnostic: calls.record });
calls.setClient(voip);
// Setelah socket terautentikasi dan penerima menyetujui panggilan:
// await voip.connectWithSocket(client.sock);
// const call = await voip.call(phoneNumber);
// calls.observeCall(call);
// console.log(calls.getSnapshot());
// Saat shutdown: calls.stop(); voip.disconnect(); health.stop();
```

Tidak ada server HTTP atau dashboard yang dibuka. Ringkasan hanya menyalin penghitung dan kode kategori yang diizinkan; jangan masukkan objek sesi, nomor telepon, payload audio, token, IP, SDP, atau log mentah ke laporan. `engineConnected` bukan bukti panggilan/media terhubung. Petunjuk `ICE_FAILED` hanya diagnosis awal, bukan kepastian akar masalah atau perbaikan. VoIP tetap eksperimental; satu uji berikutnya dengan retry relay default terkonfirmasi terdengar oleh penerima. Ini bukan jaminan setiap jaringan berhasil.
