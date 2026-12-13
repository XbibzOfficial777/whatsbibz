// Shared location state for the daily info panels (jadwal imsak + cuaca).
// One geolocation prompt, one "desa saat ini" label, reused by both panels.
// Falls back to Surabaya when permission is denied; callers can set a manual
// place from the Open-Meteo geocoding search.
import { ref } from 'vue'

export type DailyPlace = {
  latitude: number
  longitude: number
  label: string
  detail: string
  source: 'device' | 'manual' | 'fallback'
}

export const FALLBACK_PLACE: DailyPlace = {
  latitude: -7.2575,
  longitude: 112.7521,
  label: 'Surabaya',
  detail: 'Jawa Timur',
  source: 'fallback',
}

// Module-level singleton: ImsakPanel and WeatherPanel must show the same place.
const place = ref<DailyPlace>({ ...FALLBACK_PLACE })
const status = ref<'idle' | 'locating' | 'ready' | 'denied'>('idle')
let autoRequested = false

const nameCache = new Map<string, { label: string; detail: string }>()

export async function reversePlaceName(latitude: number, longitude: number): Promise<{ label: string; detail: string }> {
  const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}`
  const cached = nameCache.get(key)
  if (cached) {
    return cached
  }
  try {
    const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=id`)
    if (!res.ok) {
      throw new Error(`reverse geocode ${res.status}`)
    }
    const data = await res.json()
    // locality = desa/kelurahan level for Indonesia; city = kabupaten/kota.
    const label = data.locality || data.city || ''
    const detail = [data.city && data.city !== label ? data.city : '', data.principalSubdivision ?? '']
      .filter(Boolean)
      .join(', ')
    const result = { label: label || 'Lokasi Anda', detail }
    nameCache.set(key, result)
    return result
  } catch {
    return { label: 'Lokasi Anda', detail: `${latitude.toFixed(3)}, ${longitude.toFixed(3)}` }
  }
}

export function useDailyLocation() {
  async function applyDevicePlace(latitude: number, longitude: number) {
    const named = await reversePlaceName(latitude, longitude)
    place.value = { latitude, longitude, label: named.label, detail: named.detail, source: 'device' }
    status.value = 'ready'
  }

  function requestDeviceLocation() {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      place.value = { ...FALLBACK_PLACE }
      status.value = 'denied'
      return
    }
    status.value = 'locating'
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void applyDevicePlace(position.coords.latitude, position.coords.longitude)
      },
      () => {
        place.value = { ...FALLBACK_PLACE }
        status.value = 'denied'
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 600_000 },
    )
  }

  function setManualPlace(latitude: number, longitude: number, label: string, detail: string) {
    nameCache.set(`${latitude.toFixed(3)},${longitude.toFixed(3)}`, { label, detail })
    place.value = { latitude, longitude, label, detail, source: 'manual' }
    status.value = 'ready'
  }

  function ensureAutoLocation() {
    if (autoRequested) {
      return
    }
    autoRequested = true
    requestDeviceLocation()
  }

  return { place, status, ensureAutoLocation, requestDeviceLocation, setManualPlace }
}
