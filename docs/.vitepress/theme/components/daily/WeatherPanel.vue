<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useData } from 'vitepress'
import {
  Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSun, Droplets,
  Loader2, Snowflake, SunMedium, Thermometer, Umbrella, Wind,
} from '@lucide/vue'
import { useDailyLocation } from '../../lib/use-daily-location'
import LocationControls from './LocationControls.vue'

const { localeIndex } = useData()
const { place, ensureAutoLocation } = useDailyLocation()

const copy = computed(() => ({
  root: {
    title: 'Cuaca Hari Ini', sub: 'Akurat untuk desa Anda', feels: 'Terasa', humidity: 'Kelembapan',
    wind: 'Angin', rain: 'Peluang hujan', range: 'Suhu', loading: 'Memuat cuaca…',
    failed: 'Cuaca belum dapat dimuat. Coba lagi.', note: 'Sumber: Open-Meteo, resolusi sekitar 1 km (setingkat desa/kelurahan).',
  },
  en: {
    title: "Today's weather", sub: 'Accurate for your village', feels: 'Feels like', humidity: 'Humidity',
    wind: 'Wind', rain: 'Rain chance', range: 'Temperature', loading: 'Loading weather…',
    failed: 'Weather could not be loaded. Try again.', note: 'Source: Open-Meteo, ~1 km resolution (village level).',
  },
  zh: {
    title: '今日天气', sub: '精确到当前村庄', feels: '体感', humidity: '湿度',
    wind: '风速', rain: '降雨概率', range: '气温', loading: '加载天气…',
    failed: '天气加载失败，请重试。', note: '来源：Open-Meteo，约 1 公里分辨率（村级精度）。',
  },
}[localeIndex.value] || {
  title: "Today's weather", sub: 'Accurate for your village', feels: 'Feels like', humidity: 'Humidity',
  wind: 'Wind', rain: 'Rain chance', range: 'Temperature', loading: 'Loading weather…',
  failed: 'Weather could not be loaded. Try again.', note: 'Source: Open-Meteo, ~1 km resolution (village level).',
}))

type WeatherState = {
  temperature: number
  apparent: number
  humidity: number
  wind: number
  precipitation: number
  rainChance: number
  max: number
  min: number
  code: number
}

const weather = ref<WeatherState | null>(null)
const failed = ref(false)

const wmoInfo = (code: number) => {
  if (code === 0) return { icon: SunMedium, label: { root: 'Cerah', en: 'Clear', zh: '晴' } }
  if (code <= 2) return { icon: CloudSun, label: { root: 'Cerah berawan', en: 'Partly cloudy', zh: '局部多云' } }
  if (code === 3) return { icon: Cloud, label: { root: 'Berawan', en: 'Overcast', zh: '多云' } }
  if (code === 45 || code === 48) return { icon: CloudFog, label: { root: 'Berkabut', en: 'Fog', zh: '有雾' } }
  if (code >= 51 && code <= 57) return { icon: CloudDrizzle, label: { root: 'Gerimis', en: 'Drizzle', zh: '毛毛雨' } }
  if (code >= 61 && code <= 67) return { icon: CloudRain, label: { root: 'Hujan', en: 'Rain', zh: '下雨' } }
  if (code >= 71 && code <= 77) return { icon: Snowflake, label: { root: 'Salju', en: 'Snow', zh: '雪' } }
  if (code >= 80 && code <= 82) return { icon: Umbrella, label: { root: 'Hujan lebat', en: 'Heavy rain', zh: '大雨' } }
  if (code === 85 || code === 86) return { icon: Snowflake, label: { root: 'Hujan salju', en: 'Snow showers', zh: '阵雪' } }
  return { icon: CloudLightning, label: { root: 'Badai petir', en: 'Thunderstorm', zh: '雷暴' } }
}

const current = computed(() => (weather.value ? wmoInfo(weather.value.code) : null))
const conditionText = computed(() => (current.value ? current.value.label[localeIndex.value === 'root' ? 'root' : localeIndex.value] || current.value.label.en : ''))

const load = async () => {
  failed.value = false
  weather.value = null
  const { latitude, longitude } = place.value
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=1`
  try {
    const res = await fetch(url)
    const data = await res.json()
    if (!res.ok || !data.current) {
      throw new Error(`open-meteo ${res.status}`)
    }
    weather.value = {
      temperature: Math.round(data.current.temperature_2m),
      apparent: Math.round(data.current.apparent_temperature),
      humidity: Math.round(data.current.relative_humidity_2m),
      wind: Math.round(data.current.wind_speed_10m),
      precipitation: data.current.precipitation ?? 0,
      rainChance: data.daily?.precipitation_probability_max?.[0] ?? 0,
      max: Math.round(data.daily?.temperature_2m_max?.[0] ?? data.current.temperature_2m),
      min: Math.round(data.daily?.temperature_2m_min?.[0] ?? data.current.temperature_2m),
      code: data.current.weather_code ?? 3,
    }
  } catch {
    failed.value = true
  }
}

watch(() => [place.value.latitude, place.value.longitude], () => {
  void load()
})

onMounted(() => {
  ensureAutoLocation()
  void load()
})
</script>

<template>
  <section class="ww-panel" data-panel="weather">
    <header class="ww-panel-head">
      <span class="ww-card-icon"><CloudSun :size="18" /></span>
      <span class="ww-panel-heading">
        <strong class="ww-panel-title">{{ copy.title }}</strong>
        <span class="ww-panel-sub">{{ copy.sub }}</span>
      </span>
    </header>
    <div class="ww-panel-body">
      <LocationControls />
      <p v-if="failed" class="ww-panel-note">{{ copy.failed }}</p>
      <p v-else-if="!weather" class="ww-panel-note"><Loader2 :size="12" class="ww-spin" /> {{ copy.loading }}</p>
      <template v-else-if="current">
        <div class="ww-weather-now">
          <component :is="current.icon" :size="40" class="ww-weather-icon" />
          <div>
            <p class="ww-daily-big">{{ weather.temperature }}°C</p>
            <p class="ww-weather-cond">{{ conditionText }}</p>
          </div>
        </div>
        <ul class="ww-chip-row">
          <li class="ww-chip"><Thermometer :size="12" /> {{ copy.feels }} {{ weather.apparent }}°</li>
          <li class="ww-chip"><Droplets :size="12" /> {{ copy.humidity }} {{ weather.humidity }}%</li>
          <li class="ww-chip"><Wind :size="12" /> {{ copy.wind }} {{ weather.wind }} km/j</li>
          <li class="ww-chip"><Umbrella :size="12" /> {{ copy.rain }} {{ weather.rainChance }}%</li>
          <li class="ww-chip">{{ copy.range }} {{ weather.min }}° – {{ weather.max }}°</li>
        </ul>
        <p class="ww-panel-note">{{ copy.note }}</p>
      </template>
    </div>
  </section>
</template>
