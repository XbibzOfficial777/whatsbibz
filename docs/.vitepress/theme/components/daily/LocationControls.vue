<script setup lang="ts">
import { computed, ref } from 'vue'
import { useData } from 'vitepress'
import { Loader2, MapPin, Navigation, Search } from '@lucide/vue'
import { useDailyLocation } from '../../lib/use-daily-location'
import { Button } from '../ui/button'

const { localeIndex } = useData()
const { place, status, requestDeviceLocation, setManualPlace } = useDailyLocation()

const copy = computed(() => ({
  root: {
    useDevice: 'Pakai lokasi perangkat', search: 'Cari lokasi', placeholder: 'Cari desa / kota…',
    searching: 'Mencari…', empty: 'Tidak ada hasil', fallback: 'Lokasi bawaan', device: 'Dari perangkat',
    manual: 'Dipilih manual', locating: 'Menentukan lokasi…', denied: 'Izin lokasi ditolak — memakai lokasi bawaan',
  },
  en: {
    useDevice: 'Use device location', search: 'Search location', placeholder: 'Search village / city…',
    searching: 'Searching…', empty: 'No results', fallback: 'Default location', device: 'From device',
    manual: 'Manually selected', locating: 'Detecting location…', denied: 'Location denied — using default location',
  },
  zh: {
    useDevice: '使用设备定位', search: '搜索位置', placeholder: '搜索村庄 / 城市…',
    searching: '搜索中…', empty: '无结果', fallback: '默认位置', device: '来自设备',
    manual: '手动选择', locating: '正在定位…', denied: '定位被拒绝 — 使用默认位置',
  },
}[localeIndex.value] || {
  useDevice: 'Use device location', search: 'Search location', placeholder: 'Search village / city…',
  searching: 'Searching…', empty: 'No results', fallback: 'Default location', device: 'From device',
  manual: 'Manually selected', locating: 'Detecting location…', denied: 'Location denied — using default location',
}))

type GeoResult = { id: number; name: string; admin2?: string; admin1?: string; latitude: number; longitude: number }

const searchOpen = ref(false)
const query = ref('')
const results = ref<GeoResult[]>([])
const searching = ref(false)
let searchTimer: number | undefined

function onQuery() {
  window.clearTimeout(searchTimer)
  const value = query.value.trim()
  if (value.length < 2) {
    results.value = []
    return
  }
  searchTimer = window.setTimeout(async () => {
    searching.value = true
    try {
      const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(value)}&count=5&language=id&format=json`)
      const data = await res.json()
      results.value = (data.results ?? []) as GeoResult[]
    } catch {
      results.value = []
    } finally {
      searching.value = false
    }
  }, 350)
}

function pick(result: GeoResult) {
  const detail = [result.admin2, result.admin1].filter(Boolean).join(', ')
  setManualPlace(result.latitude, result.longitude, result.name, detail)
  searchOpen.value = false
  query.value = ''
  results.value = []
}

const sourceLabel = computed(() => ({
  device: copy.value.device,
  manual: copy.value.manual,
  fallback: copy.value.fallback,
}[place.value.source]))
</script>

<template>
  <div class="ww-loc">
    <div class="ww-loc-line">
      <MapPin :size="14" class="ww-loc-pin" />
      <span class="ww-loc-name">{{ place.label }}<template v-if="place.detail">, {{ place.detail }}</template></span>
      <span class="ww-loc-source">{{ sourceLabel }}</span>
    </div>
    <p v-if="status === 'locating'" class="ww-loc-note">{{ copy.locating }}</p>
    <p v-else-if="status === 'denied'" class="ww-loc-note">{{ copy.denied }}</p>
    <div class="ww-loc-actions">
      <Button variant="outline" size="sm" class="ww-loc-btn" @click="requestDeviceLocation">
        <Navigation :size="13" />
        {{ copy.useDevice }}
      </Button>
      <Button variant="ghost" size="sm" class="ww-loc-btn" @click="searchOpen = !searchOpen">
        <Search :size="13" />
        {{ copy.search }}
      </Button>
    </div>
    <div v-if="searchOpen" class="ww-loc-search">
      <input
        v-model="query"
        class="ww-loc-input"
        type="search"
        :placeholder="copy.placeholder"
        @input="onQuery"
      />
      <p v-if="searching" class="ww-loc-note"><Loader2 :size="12" class="ww-spin" /> {{ copy.searching }}</p>
      <p v-else-if="query.trim().length >= 2 && !results.length" class="ww-loc-note">{{ copy.empty }}</p>
      <ul v-if="results.length" class="ww-loc-results">
        <li v-for="result in results" :key="result.id">
          <button type="button" class="ww-loc-result" @click="pick(result)">
            <span>{{ result.name }}</span>
            <small>{{ [result.admin2, result.admin1].filter(Boolean).join(', ') }}</small>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
