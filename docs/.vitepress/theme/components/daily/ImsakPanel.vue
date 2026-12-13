<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useData } from 'vitepress'
import { CloudSun, Loader2, Moon, MoonStar, Star, Sun, Sunrise, Sunset } from '@lucide/vue'
import { useDailyLocation } from '../../lib/use-daily-location'
import LocationControls from './LocationControls.vue'

const { localeIndex } = useData()
const { place, ensureAutoLocation } = useDailyLocation()

const copy = computed(() => ({
  root: {
    title: 'Jadwal Imsak', sub: 'Imsak, buka, dan sholat', imsak: 'Imsak', subuh: 'Subuh', terbit: 'Terbit',
    dzuhur: 'Dzuhur', ashar: 'Ashar', maghrib: 'Maghrib · berbuka', isya: 'Isya', next: 'Berikutnya',
    inLabel: 'lagi', loading: 'Memuat jadwal…', failed: 'Jadwal belum dapat dimuat. Coba lagi.',
    note: 'Sumber: Aladhan, metode Kemenag RI (Subuh 20°, Isya 18°). Imsak = 10 menit sebelum subuh.',
  },
  en: {
    title: 'Imsak schedule', sub: 'Imsak, iftar, and prayers', imsak: 'Imsak', subuh: 'Fajr', terbit: 'Sunrise',
    dzuhur: 'Dhuhr', ashar: 'Asr', maghrib: 'Maghrib · iftar', isya: 'Isha', next: 'Next',
    inLabel: 'left', loading: 'Loading schedule…', failed: 'Schedule could not be loaded. Try again.',
    note: 'Source: Aladhan, Indonesian Kemenag method (Fajr 20°, Isha 18°). Imsak = 10 minutes before Fajr.',
  },
  zh: {
    title: '开斋时间表', sub: '封斋、开斋与礼拜', imsak: '封斋 (Imsak)', subuh: '晨礼', terbit: '日出',
    dzuhur: '晌礼', ashar: '晡礼', maghrib: '昏礼 · 开斋', isya: '宵礼', next: '下一个',
    inLabel: '后', loading: '加载时间表…', failed: '时间表加载失败，请重试。',
    note: '来源：Aladhan，印尼宗教部方法（晨礼 20°，宵礼 18°）。封斋 = 晨礼前 10 分钟。',
  },
}[localeIndex.value] || {
  title: 'Imsak schedule', sub: 'Imsak, iftar, and prayers', imsak: 'Imsak', subuh: 'Fajr', terbit: 'Sunrise',
  dzuhur: 'Dhuhr', ashar: 'Asr', maghrib: 'Maghrib · iftar', isya: 'Isha', next: 'Next',
  inLabel: 'left', loading: 'Loading schedule…', failed: 'Schedule could not be loaded. Try again.',
  note: 'Source: Aladhan, Indonesian Kemenag method (Fajr 20°, Isha 18°). Imsak = 10 minutes before Fajr.',
}))

const timings = ref<Record<string, string> | null>(null)
const timezoneLabel = ref('')
const failed = ref(false)

const labelFor = (key: 'Imsak' | 'Fajr' | 'Sunrise' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha') => ({
  Imsak: copy.value.imsak,
  Fajr: copy.value.subuh,
  Sunrise: copy.value.terbit,
  Dhuhr: copy.value.dzuhur,
  Asr: copy.value.ashar,
  Maghrib: copy.value.maghrib,
  Isha: copy.value.isya,
}[key])

const rows = [
  { key: 'Imsak', icon: Moon, accent: true },
  { key: 'Fajr', icon: MoonStar, accent: true },
  { key: 'Sunrise', icon: Sunrise, muted: true },
  { key: 'Dhuhr', icon: Sun },
  { key: 'Asr', icon: CloudSun },
  { key: 'Maghrib', icon: Sunset, accent: true },
  { key: 'Isha', icon: Star },
] as const

const tzAbbrev = (timezone: string) => ({
  'Asia/Jakarta': 'WIB',
  'Asia/Pontianak': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
}[timezone] ?? timezone)

const timeOf = (raw: string) => raw.split(' ')[0].slice(0, 5)

const load = async () => {
  failed.value = false
  timings.value = null
  const now = new Date()
  const dd = String(now.getDate()).padStart(2, '0')
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const date = `${dd}-${mm}-${now.getFullYear()}`
  const url = `https://api.aladhan.com/v1/timings/${date}?latitude=${place.value.latitude}&longitude=${place.value.longitude}&method=20`
  try {
    const res = await fetch(url)
    const data = await res.json()
    if (!res.ok || data.code !== 200) {
      throw new Error(`aladhan ${res.status}`)
    }
    timings.value = data.data.timings
    timezoneLabel.value = tzAbbrev(data.data.meta?.timezone ?? '')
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

// "Next prayer" highlight + live countdown, refreshed every 30 seconds.
const nowMinutes = ref(new Date().getHours() * 60 + new Date().getMinutes())
let ticker = 0
onMounted(() => {
  ticker = window.setInterval(() => {
    nowMinutes.value = new Date().getHours() * 60 + new Date().getMinutes()
  }, 30_000)
})
onUnmounted(() => window.clearInterval(ticker))

const nextKey = computed(() => {
  if (!timings.value) {
    return null
  }
  for (const row of rows) {
    const raw = timings.value[row.key]
    if (!raw) {
      continue
    }
    const [hours, minutes] = timeOf(raw).split(':').map(Number)
    if (hours * 60 + minutes > nowMinutes.value) {
      return row.key
    }
  }
  return null
})

const nextInText = computed(() => {
  if (!timings.value || !nextKey.value) {
    return ''
  }
  const raw = timings.value[nextKey.value]
  const [hours, minutes] = timeOf(raw).split(':').map(Number)
  const diff = hours * 60 + minutes - nowMinutes.value
  const h = Math.floor(diff / 60)
  const m = diff % 60
  return `${h > 0 ? `${h}j ` : ''}${m}m`
})
</script>

<template>
  <section class="ww-panel" data-panel="imsak">
    <header class="ww-panel-head">
      <span class="ww-card-icon"><Moon :size="18" /></span>
      <span class="ww-panel-heading">
        <strong class="ww-panel-title">{{ copy.title }}</strong>
        <span class="ww-panel-sub">{{ copy.sub }}</span>
      </span>
    </header>
    <div class="ww-panel-body">
      <LocationControls />
      <p v-if="failed" class="ww-panel-note">{{ copy.failed }}</p>
      <p v-else-if="!timings" class="ww-panel-note"><Loader2 :size="12" class="ww-spin" /> {{ copy.loading }}</p>
      <template v-else>
        <ul class="ww-prayer-list">
          <li
            v-for="row in rows"
            :key="row.key"
            class="ww-prayer-row"
            :class="{ 'is-accent': row.accent, 'is-muted': row.muted, 'is-next': nextKey === row.key }"
          >
            <component :is="row.icon" :size="15" />
            <span class="ww-prayer-name">{{ labelFor(row.key) }}</span>
            <span v-if="nextKey === row.key" class="ww-prayer-badge">{{ copy.next }} · {{ nextInText }}</span>
            <strong class="ww-prayer-time">{{ timeOf(timings[row.key] || '') }}</strong>
          </li>
        </ul>
        <p class="ww-panel-note">{{ copy.note }}<template v-if="timezoneLabel"> · {{ timezoneLabel }}</template></p>
      </template>
    </div>
  </section>
</template>
