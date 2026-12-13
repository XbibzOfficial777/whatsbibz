#!/usr/bin/env node
// Reformats the VitePress-generated sitemap into the exact Cloudflare layout
// used by https://www.cloudflare.com/sitemap.xml: a pretty-printed <urlset>
// where every <url> carries <loc>, <lastmod>, <changefreq> and <priority>,
// followed by an xhtml:link hreflang block with x-default first and then the
// short locale codes shared with the HTML <head> annotations (id, en, zh-Hans).
// Runs as a post-build step after "vitepress build docs".
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/.vitepress/dist')
const sitemapPath = path.join(distDir, 'sitemap.xml')

if (!fs.existsSync(sitemapPath)) {
  console.error(`format-sitemap: missing ${sitemapPath} — run "vitepress build docs" first`)
  process.exit(1)
}

const xml = fs.readFileSync(sitemapPath, 'utf8')

// VitePress derives hreflang values from locale.lang (id-ID, en-US, zh-CN) but
// the site emits short codes in <head> (id, en, zh-Hans). Normalise to the
// short set so the sitemap and the HTML annotations agree, matching the
// hreflang="x-default"/"en"/"es"-style codes Cloudflare uses.
const HREFLANG = { 'id-ID': 'id', id: 'id', 'en-US': 'en', en: 'en', 'zh-CN': 'zh-Hans', 'zh-Hans': 'zh-Hans' }
const LOCALE_ORDER = ['id', 'en', 'zh-Hans']

const parseAttrs = (tag) => {
  const attrs = {}
  for (const match of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) {
    attrs[match[1]] = match[2]
  }
  return attrs
}

const entries = []
for (const blockMatch of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
  const block = blockMatch[1]
  const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]
  if (!loc) {
    continue
  }
  const lastmod = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1] ?? ''
  const links = []
  for (const linkMatch of block.matchAll(/<xhtml:link\s+([^>]*?)\/>/g)) {
    const attrs = parseAttrs(linkMatch[1])
    if (attrs.hreflang && attrs.href) {
      links.push({ hreflang: HREFLANG[attrs.hreflang] ?? attrs.hreflang, href: attrs.href })
    }
  }
  entries.push({ loc, lastmod, links })
}

if (entries.length === 0) {
  console.error('format-sitemap: no <url> entries found — refusing to rewrite the sitemap')
  process.exit(1)
}

// Cloudflare-style changefreq/priority tiers, keyed by the page's path with any
// locale mirror prefix (/en, /zh) removed: home first, then utility pages, then
// the core docs sections, mirroring how cloudflare.com tiers its own pages.
const pageMeta = (loc) => {
  const pathname = new URL(loc).pathname
  const rest = pathname.replace(/^\/(?:en|zh)(?=\/|$)/, '').replace(/\/+$/, '') || '/'
  if (rest === '/') {
    return { changefreq: 'daily', priority: '1.0' }
  }
  if (rest === '/examples' || rest === '/faq') {
    return { changefreq: 'weekly', priority: '0.7' }
  }
  if (rest === '/contact' || rest === '/security') {
    return { changefreq: 'monthly', priority: '0.5' }
  }
  if (rest.startsWith('/guide/') || rest.startsWith('/reference/')) {
    return { changefreq: 'weekly', priority: '0.8' }
  }
  return { changefreq: 'weekly', priority: '0.6' }
}

// Readable ordering like the Cloudflare sitemap: locale roots and their top-level
// pages first, guides next, references last — id (root) block, then en, then zh.
const sectionRank = (rest) => {
  if (rest === '/') {
    return [0, '']
  }
  const ranks = { '/examples': 1, '/faq': 2, '/contact': 3, '/security': 4 }
  if (rest in ranks) {
    return [ranks[rest], rest]
  }
  if (rest.startsWith('/guide/')) {
    return [5, rest]
  }
  if (rest.startsWith('/reference/')) {
    return [6, rest]
  }
  return [7, rest]
}

const orderKey = (loc) => {
  const pathname = new URL(loc).pathname
  const localeRank = pathname.startsWith('/en') ? 1 : pathname.startsWith('/zh') ? 2 : 0
  const rest = pathname.replace(/^\/(?:en|zh)(?=\/|$)/, '').replace(/\/+$/, '') || '/'
  const [rank, tiebreak] = sectionRank(rest)
  return [localeRank, rank, tiebreak]
}

entries.sort((a, b) => {
  const keyA = orderKey(a.loc)
  const keyB = orderKey(b.loc)
  return keyA[0] - keyB[0] || keyA[1] - keyB[1] || keyA[2].localeCompare(keyB[2])
})

const lines = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="https://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="https://www.w3.org/1999/xhtml">',
]
for (const entry of entries) {
  const { changefreq, priority } = pageMeta(entry.loc)
  const orderedLinks = [...entry.links].sort((a, b) => {
    const rankA = LOCALE_ORDER.indexOf(a.hreflang)
    const rankB = LOCALE_ORDER.indexOf(b.hreflang)
    return (rankA === -1 ? 99 : rankA) - (rankB === -1 ? 99 : rankB)
  })
  const idLink = entry.links.find((link) => link.hreflang === 'id')
  const defaultHref = idLink ? idLink.href : entry.loc
  lines.push('  <url>')
  lines.push(`    <loc>${entry.loc}</loc>`)
  if (entry.lastmod) {
    lines.push(`    <lastmod>${entry.lastmod.slice(0, 10)}</lastmod>`)
  }
  lines.push(`    <changefreq>${changefreq}</changefreq>`)
  lines.push(`    <priority>${priority}</priority>`)
  lines.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${defaultHref}" />`)
  for (const link of orderedLinks) {
    lines.push(`    <xhtml:link rel="alternate" hreflang="${link.hreflang}" href="${link.href}" />`)
  }
  lines.push('  </url>')
}
lines.push('</urlset>')

fs.writeFileSync(sitemapPath, `${lines.join('\n')}\n`)
console.log(`format-sitemap: wrote ${entries.length} URLs to ${sitemapPath}`)
