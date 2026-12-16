// Scroll reveal: fade + rise as content enters the viewport.
// Progressive enhancement — elements only get [data-reveal] via JS, so
// content stays visible without JavaScript. Honors prefers-reduced-motion.
const SELECTOR = '.VPFeature, .ww-card, .ww-step, .ww-note, .ww-ld-stage, .ww-ld-card, .vp-doc .custom-block, .vp-doc table'

let observer: IntersectionObserver | null = null

export function initReveal() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in')
          observer?.unobserve(entry.target)
        }
      }
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 })
  }

  const targets = Array.from(document.querySelectorAll<HTMLElement>(SELECTOR))
  for (const el of targets) {
    if (el.hasAttribute('data-reveal')) continue
    el.setAttribute('data-reveal', '')
    const parent = el.parentElement
    const siblings = parent
      ? Array.from(parent.children).filter((child) => child.matches(SELECTOR))
      : []
    const index = Math.max(0, siblings.indexOf(el))
    el.style.transitionDelay = `${Math.min(index * 80, 320)}ms`
    observer.observe(el)
  }
}
