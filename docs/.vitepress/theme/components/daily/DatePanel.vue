<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useData } from 'vitepress'
import { CalendarDays, Moon, PartyPopper } from '@lucide/vue'

const { localeIndex } = useData()

const copy = computed(() => ({
  root: {
    title: 'Tanggal', sub: 'Hari ini', countdown: 'Hitung mundur', hijri: 'Hijriah',
    toRamadan: (days: number) => `${days} hari lagi menuju 1 Ramadan`,
    toSyawal: (days: number) => `${days} hari lagi menuju 1 Syawal`,
    lebaran: 'Selamat Hari Raya Idulfitri', ramadanDay: (n: number) => `Hari ke-${n} Ramadan`,
    note: 'Tanggal Hijriah memakai kalender bawaan browser (bisa ±1 hari dari penetapan resmi Kemenag).',
  },
  en: {
    title: 'Date', sub: 'Today', countdown: 'Countdown', hijri: 'Hijri',
    toRamadan: (days: number) => `${days} days until 1 Ramadan`,
    toSyawal: (days: number) => `${days} days until 1 Syawal`,
    lebaran: 'Happy Eid al-Fitr', ramadanDay: (n: number) => `Day ${n} of Ramadan`,
    note: 'Hijri dates use the browser calendar (may differ ±1 day from the official announcement).',
  },
  zh: {
    title: '日期', sub: '今天', countdown: '倒计时', hijri: '希吉来历',
    toRamadan: (days: number) => `距离斋月1日还有 ${days} 天`,
    toSyawal: (days: number) => `距离开斋节还有 ${days} 天`,
    lebaran: '开斋节快乐', ramadanDay: (n: number) => `斋月第 ${n} 天`,
    note: '希吉来历使用浏览器内置日历（可能与官方宣布相差 ±1 天）。',
  },
}[localeIndex.value] || {
  title: 'Date', sub: 'Today', countdown: 'Countdown', hijri: 'Hijri',
  toRamadan: (days: number) => `${days} days until 1 Ramadan`,
  toSyawal: (days: number) => `${days} days until 1 Syawal`,
  lebaran: 'Happy Eid al-Fitr', ramadanDay: (n: number) => `Day ${n} of Ramadan`,
  note: 'Hijri dates use the browser calendar (may differ ±1 day from the official announcement).',
}))

const ready = ref(false)
const masehiText = ref('')
const hijriText = ref('')
const phase = ref<'to-ramadan' | 'to-syawal' | 'lebaran'>('to-ramadan')
const daysLeft = ref(0)
const ramadanDay = ref(0)
const targetText = ref('')

const localeTag = computed(() => ({ root: 'id-ID', en: 'en-US', zh: 'zh-CN' }[localeIndex.value] || 'en-US'))

const hijriParts = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura', { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date)
  const num = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? NaN)
  return { year: num('year'), month: num('month'), day: num('day') }
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

const findHijriFirst = (from: Date, month: number) => {
  const cursor = startOfDay(from)
  for (let i = 0; i < 400; i += 1) {
    const hijri = hijriParts(cursor)
    if (hijri.month === month && hijri.day === 1) {
      return new Date(cursor)
    }
    cursor.setDate(cursor.getDate() + 1)
  }
  return null
}

const compute = () => {
  const now = new Date()
  masehiText.value = new Intl.DateTimeFormat(localeTag.value, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now)
  hijriText.value = new Intl.DateTimeFormat(`${localeTag.value}-u-ca-islamic-umalqura`, { day: 'numeric', month: 'long', year: 'numeric' }).format(now)
  const today = startOfDay(now)
  const hijri = hijriParts(now)
  if (hijri.month === 9) {
    const syawal = findHijriFirst(today, 10)
    if (syawal) {
      phase.value = 'to-syawal'
      daysLeft.value = Math.round((syawal.getTime() - today.getTime()) / 86400000)
      targetText.value = new Intl.DateTimeFormat(localeTag.value, { day: 'numeric', month: 'long', year: 'numeric' }).format(syawal)
      ramadanDay.value = hijri.day
    }
  } else if (hijri.month === 10 && hijri.day === 1) {
    phase.value = 'lebaran'
    daysLeft.value = 0
  } else {
    const ramadan = findHijriFirst(today, 9)
    if (ramadan) {
      phase.value = 'to-ramadan'
      daysLeft.value = Math.round((ramadan.getTime() - today.getTime()) / 86400000)
      targetText.value = new Intl.DateTimeFormat(localeTag.value, { day: 'numeric', month: 'long', year: 'numeric' }).format(ramadan)
    }
  }
  ready.value = true
}

let timer = 0
onMounted(() => {
  compute()
  timer = window.setInterval(compute, 60_000)
})
onUnmounted(() => window.clearInterval(timer))

const headline = computed(() => {
  if (!ready.value) {
    return ''
  }
  if (phase.value === 'lebaran') {
    return copy.value.lebaran
  }
  if (phase.value === 'to-syawal') {
    return copy.value.toSyawal(daysLeft.value)
  }
  return copy.value.toRamadan(daysLeft.value)
})
</script>

<template>
  <section class="ww-panel" data-panel="date">
    <header class="ww-panel-head">
      <span class="ww-card-icon"><CalendarDays :size="18" /></span>
      <span class="ww-panel-heading">
        <strong class="ww-panel-title">{{ copy.title }}</strong>
        <span class="ww-panel-sub">{{ copy.sub }}</span>
      </span>
    </header>
    <div class="ww-panel-body">
      <p class="ww-daily-big">{{ masehiText || '…' }}</p>
      <p class="ww-daily-hijri"><Moon :size="14" /> {{ hijriText || '…' }}</p>
      <div class="ww-daily-count" :class="{ 'is-lebaran': phase === 'lebaran' }">
        <span class="ww-daily-count-label"><PartyPopper v-if="phase === 'lebaran'" :size="14" /><template v-else>{{ copy.countdown }}</template></span>
        <strong>{{ headline || '…' }}</strong>
        <span v-if="phase === 'to-syawal' && ready" class="ww-daily-count-sub">
          {{ copy.ramadanDay(ramadanDay) }} · {{ targetText }}
        </span>
        <span v-else-if="phase === 'to-ramadan' && ready" class="ww-daily-count-sub">{{ targetText }}</span>
      </div>
      <p class="ww-panel-note">{{ copy.note }}</p>
    </div>
  </section>
</template>
