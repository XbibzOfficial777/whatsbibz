---
title: Informasi Harian
description: Tanggal Masehi dan Hijriah, hitung mundur Ramadan, dan cuaca akurat untuk desa Anda — di satu halaman.
head:
  - - link
    - rel: preconnect
      href: https://fonts.googleapis.com
  - - link
    - rel: preconnect
      href: https://fonts.gstatic.com
      crossorigin: ''
  - - link
    - rel: stylesheet
      href: https://fonts.googleapis.com/css2?family=Inter:wght@400..600&display=swap
---

<div class="ww-ld-stage">
<h1 class="ww-ld-title">Informasi Harian</h1>
<p class="ww-ld-lead">Tanggal hari ini lengkap dengan hitung mundur Ramadan, plus cuaca untuk desa Anda saat ini.</p>
<div class="ww-ld-grid">
<DatePanel />
<WeatherPanel />
</div>
<h2 class="ww-ld-h2">Sumber data</h2>
<table class="ww-ld-table">
<thead><tr><th>Panel</th><th>Sumber</th><th>Catatan</th></tr></thead>
<tbody>
<tr><td>Tanggal</td><td><a href="https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl">Kalender browser (Intl)</a></td><td>Masehi &amp; Hijriah; Hijriah bisa ±1 hari dari penetapan resmi Kemenag</td></tr>
<tr><td>Cuaca</td><td><a href="https://open-meteo.com/">Open-Meteo</a></td><td>Resolusi sekitar 1 km (setingkat desa/kelurahan)</td></tr>
</tbody>
</table>
<p class="ww-ld-note">Data diperbarui setiap kali halaman dibuka. Cuaca memakai lokasi perangkat Anda secara otomatis; jika tidak tersedia, data memakai lokasi Surabaya.</p>
</div>
