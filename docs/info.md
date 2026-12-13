# Informasi Harian

Tanggal (Masehi + Hijriah), jadwal imsak dan sholat, serta cuaca hari ini untuk **desa/kelurahan Anda saat ini** — tiga panel terpisah yang memakai lokasi perangkat Anda (dengan fallback Surabaya dan pencarian lokasi manual).

<div class="ww-daily-grid">
<DatePanel />
<ImsakPanel />
<WeatherPanel />
</div>

| Panel | Data | Sumber |
| --- | --- | --- |
| Tanggal | Masehi, Hijriah, hitung mundur 1 Ramadan / 1 Syawal (Idulfitri) | Kalender bawaan browser (`Intl`, `islamic-umalqura`) |
| Jadwal Imsak | Imsak, Subuh, Terbit, Dzuhur, Ashar, Maghrib (berbuka), Isya | [Aladhan](https://aladhan.com) metode **Kemenag RI** (Subuh 20°, Isya 18°) |
| Cuaca Hari Ini | Suhu, kondisi, kelembapan, angin, peluang hujan | [Open-Meteo](https://open-meteo.com) resolusi ~1 km + nama desa via reverse-geocoding |

> Izinkan akses lokasi saat diminta agar jadwal imsak dan cuaca mengikuti **desa/kelurahan tempat Anda berada sekarang**. Jika izin ditolak, data memakai lokasi bawaan Surabaya — gunakan tombol "Pakai lokasi perangkat" atau cari lokasi secara manual untuk menggantinya.
