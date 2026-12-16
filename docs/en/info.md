---
title: Daily Information
description: Today's Gregorian and Hijri dates, the Ramadan countdown, and village-accurate weather — on one page.
---

<div class="ww-ld-stage">
<h1 class="ww-ld-title">Daily Information</h1>
<p class="ww-ld-lead">Today's date with the Ramadan countdown, plus weather accurate to your current village.</p>
<div class="ww-ld-grid">
<DatePanel />
<WeatherPanel />
</div>
<h2 class="ww-ld-h2">Data sources</h2>
<table class="ww-ld-table">
<thead><tr><th>Panel</th><th>Source</th><th>Notes</th></tr></thead>
<tbody>
<tr><td>Date</td><td><a href="https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl">Browser calendar (Intl)</a></td><td>Gregorian &amp; Hijri; Hijri may differ ±1 day from the official announcement</td></tr>
<tr><td>Weather</td><td><a href="https://open-meteo.com/">Open-Meteo</a></td><td>About 1 km resolution (village level)</td></tr>
</tbody>
</table>
<p class="ww-ld-note">Data refreshes every time the page opens. Weather uses your device's location automatically; when unavailable, it falls back to Surabaya.</p>
</div>
