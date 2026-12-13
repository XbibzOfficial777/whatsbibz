# Daily Information

Today's date (Gregorian + Hijri), the imsak and prayer schedule, and today's weather for **your current village** — three separate panels that use your device location (with a Surabaya fallback and manual location search).

<div class="ww-daily-grid">
<DatePanel />
<ImsakPanel />
<WeatherPanel />
</div>

| Panel | Data | Source |
| --- | --- | --- |
| Date | Gregorian, Hijri, countdown to 1 Ramadan / 1 Syawal (Eid al-Fitr) | Built-in browser calendar (`Intl`, `islamic-umalqura`) |
| Imsak schedule | Imsak, Fajr, Sunrise, Dhuhr, Asr, Maghrib (iftar), Isha | [Aladhan](https://aladhan.com), Indonesian **Kemenag** method (Fajr 20°, Isha 18°) |
| Today's weather | Temperature, condition, humidity, wind, rain chance | [Open-Meteo](https://open-meteo.com) at ~1 km resolution + village name via reverse geocoding |

> Allow location access when prompted so the imsak schedule and weather follow **the village you are in right now**. If permission is denied, the data falls back to Surabaya — use "Use device location" or search for a location manually to change it.
