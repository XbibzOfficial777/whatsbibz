#!/usr/bin/env node
// Generates the AI-friendly content locations advertised in robots.txt, using
// the same conventions as https://www.cloudflare.com:
//   /llms.txt and /llms-full.txt (root Indonesian plus /en and /zh mirrors)
//   a markdown copy of every docs page at <route>.md ("append .md to any URL")
//   /.well-known/agents.json and /.well-known/agent.json discovery files
// Runs as the last post-build step after scripts/format-sitemap.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const docsDir = path.join(repoRoot, 'docs')
const distDir = path.join(docsDir, '.vitepress', 'dist')
const site = 'https://whatsbibz.xbibzclone.my.id'

if (!fs.existsSync(distDir)) {
  console.error('generate-ai-files: missing docs/.vitepress/dist — run "vitepress build docs" first')
  process.exit(1)
}

// Shared public project links, kept in sync with docs/.vitepress/theme/lib/project-links.ts.
const linksSource = fs.readFileSync(path.join(docsDir, '.vitepress/theme/lib/project-links.ts'), 'utf8')
const sharedLink = (name, fallback) => linksSource.match(new RegExp(`^\\s*${name}: '([^']+)'`, 'm'))?.[1] ?? fallback
const repository = sharedLink('repository', 'https://github.com/XbibzOfficial777/whatsbibz')
const npm = sharedLink('npm', 'https://www.npmjs.com/package/@xbibzlibrary/whatsbibz')
const telegram = sharedLink('telegram', 'https://t.me/xbibzofficial')
const contactEmail = sharedLink('email', 'xbibzofficial@protonmail.com')

// ---- page discovery -------------------------------------------------------
const walk = (dir, base = dir) => {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walk(abs, base))
    } else {
      out.push(path.relative(base, abs).split(path.sep).join('/'))
    }
  }
  return out
}

const pageFiles = walk(docsDir)
  .filter((rel) => rel.endsWith('.md') && !rel.startsWith('.vitepress') && !rel.startsWith('public/'))
  .sort()

const stripFrontmatter = (body) => body.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
const routeOf = (rel) => `/${rel.replace(/\.md$/, '').replace(/(^|\/)index$/, '$1')}`
const mdUrlOf = (rel) => `${site}/${rel}`
const htmlUrlOf = (rel) => `${site}${routeOf(rel)}`
const localeOf = (rel) => (rel.startsWith('en/') ? 'en' : rel.startsWith('zh/') ? 'zh' : 'id')
const stemOf = (rel) => rel.replace(/^(en|zh)\//, '').replace(/\.md$/, '').replace(/(^|\/)index$/, '$1').replace(/\/$/, '')

const pageTitle = (body, fallback) => body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? fallback

const stripInline = (text) => text
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/\*\*([^*]+)\*\*/g, '$1')
  .replace(/\*([^*]+)\*/g, '$1')

const pageDescription = (body) => {
  const lines = stripFrontmatter(body).split('\n')
  let inFence = false
  const buffer = []
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      continue
    }
    if (/^#{1,6}\s/.test(line) || /^\s*:::/.test(line) || /^\s*[-*|>]/.test(line) || /^\s*</.test(line)) {
      if (buffer.length) {
        break
      }
      continue
    }
    if (!line.trim()) {
      if (buffer.length) {
        break
      }
      continue
    }
    buffer.push(line.trim())
    if (buffer.join(' ').length > 180) {
      break
    }
  }
  const text = stripInline(buffer.join(' ')).replace(/\s+/g, ' ').trim()
  if (!text) {
    return ''
  }
  return text.length > 150 ? `${text.slice(0, 147).trimEnd()}…` : text
}

// ---- per-locale outlines --------------------------------------------------
const STARTERS = ['', 'guide/getting-started', 'guide/client-lifecycle', 'guide/configuration']

const sectionPlan = {
  id: {
    title: 'WhatsBibz',
    tagline: 'Panduan dan referensi WhatsBibz — pustaka WhatsApp Web multi-device untuk Node.js.',
    markdownNote: 'Semua halaman tersedia dalam format markdown dengan menambahkan .md pada URL. Ikhtisar lengkap seluruh halaman untuk konteks jendela besar: llms-full.txt.',
    sections: [
      { title: 'Mulai di sini', pick: 'starters' },
      { title: 'Panduan', pick: 'guide' },
      { title: 'Referensi', pick: 'reference' },
      { title: 'Lainnya', pick: 'rest' },
    ],
    otherLanguages: 'Bahasa lain',
    fullLabel: 'dokumentasi lengkap',
    sourceLabel: 'Sumber',
    languages: { id: 'Bahasa Indonesia', en: 'English', zh: '简体中文' },
  },
  en: {
    title: 'WhatsBibz',
    tagline: 'WhatsBibz guides and reference — the multi-device WhatsApp Web library for Node.js.',
    markdownNote: 'All pages are available in markdown format by appending .md to the URL. Full expanded content for larger context windows: llms-full.txt.',
    sections: [
      { title: 'Start here', pick: 'starters' },
      { title: 'Guides', pick: 'guide' },
      { title: 'Reference', pick: 'reference' },
      { title: 'More', pick: 'rest' },
    ],
    otherLanguages: 'Other languages',
    fullLabel: 'full documentation',
    sourceLabel: 'Source',
    languages: { id: 'Bahasa Indonesia', en: 'English', zh: '简体中文' },
  },
  zh: {
    title: 'WhatsBibz 文档',
    tagline: 'WhatsBibz 指南与参考 — 面向 Node.js 的多设备 WhatsApp Web 库。',
    markdownNote: '所有页面均可通过在 URL 后追加 .md 以 markdown 格式获取。更大上下文窗口的完整展开内容：llms-full.txt。',
    sections: [
      { title: '开始使用', pick: 'starters' },
      { title: '指南', pick: 'guide' },
      { title: '参考', pick: 'reference' },
      { title: '更多', pick: 'rest' },
    ],
    otherLanguages: '其他语言',
    fullLabel: '完整文档',
    sourceLabel: '来源',
    languages: { id: 'Bahasa Indonesia', en: 'English', zh: '简体中文' },
  },
}

const buildOutline = (localeId) => {
  const pages = pageFiles
    .filter((rel) => localeOf(rel) === localeId)
    .map((rel) => {
      const body = fs.readFileSync(path.join(docsDir, rel), 'utf8')
      const stem = stemOf(rel)
      return {
        rel,
        stem,
        title: pageTitle(stripFrontmatter(body), stem ? stem.split('/').pop() : sectionPlan[localeId].title),
        description: pageDescription(body),
        body: stripFrontmatter(body).trim(),
      }
    })
  const used = new Set()
  const sections = []
  for (const section of sectionPlan[localeId].sections) {
    let members
    if (section.pick === 'starters') {
      members = STARTERS.map((stem) => pages.find((page) => page.stem === stem && !used.has(page.rel))).filter(Boolean)
    } else if (section.pick === 'guide') {
      members = pages.filter((page) => page.stem.startsWith('guide/') && !used.has(page.rel))
    } else if (section.pick === 'reference') {
      members = pages.filter((page) => page.stem.startsWith('reference/') && !used.has(page.rel))
    } else {
      members = pages.filter((page) => !used.has(page.rel))
    }
    for (const page of members) {
      used.add(page.rel)
    }
    if (members.length) {
      sections.push({ title: section.title, members })
    }
  }
  return sections
}

const localePrefix = { id: '', en: 'en/', zh: 'zh/' }

const writeLlmsTxt = (localeId) => {
  const plan = sectionPlan[localeId]
  const outline = buildOutline(localeId)
  const lines = [`# ${plan.title}`, '', `> ${plan.tagline}`, '', plan.markdownNote, '']
  for (const section of outline) {
    lines.push('---', '', `## ${section.title}`, '')
    for (const page of section.members) {
      const description = page.description ? `: ${page.description}` : ''
      lines.push(`- [${page.title}](${mdUrlOf(page.rel)})${description}`)
    }
    lines.push('')
  }
  lines.push('---', '', `## ${plan.otherLanguages}`, '')
  for (const [id, label] of Object.entries(plan.languages)) {
    const suffix = localePrefix[id]
    lines.push(`- [llms.txt (${label})](${site}/${suffix}llms.txt)`)
  }
  const out = path.join(distDir, localePrefix[localeId], 'llms.txt')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`)
  return out
}

const writeLlmsFullTxt = (localeId) => {
  const plan = sectionPlan[localeId]
  const outline = buildOutline(localeId)
  const lines = [`# ${plan.title} — ${plan.fullLabel}`, '', `> ${plan.tagline}`, '', plan.markdownNote, '']
  for (const section of outline) {
    for (const page of section.members) {
      lines.push('---', '', `## ${page.title}`, '', `${plan.sourceLabel}: ${htmlUrlOf(page.rel)}`, '', page.body, '')
    }
  }
  const out = path.join(distDir, localePrefix[localeId], 'llms-full.txt')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`)
  return out
}

// ---- markdown page copies -------------------------------------------------
let copied = 0
for (const rel of pageFiles) {
  const out = path.join(distDir, rel)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.copyFileSync(path.join(docsDir, rel), out)
  copied += 1
}

// ---- agent discovery files ------------------------------------------------
const agentsJson = {
  $schema: 'https://agentprotocol.ai/schemas/agents.json',
  version: '1.0.0',
  siteInfo: {
    name: 'WhatsBibz',
    description: 'Dokumentasi WhatsBibz — pustaka WhatsApp Web multi-device untuk Node.js: panduan, referensi API, contoh kode, dan operasional produksi.',
    logoUrl: `${site}/whatsbibz-mark.png`,
    primaryUrl: site,
  },
  aiContent: {
    llmsTxt: `${site}/llms.txt`,
    llmsFullTxt: `${site}/llms-full.txt`,
    markdownPages: {
      description: 'All pages are available in markdown format by appending .md to the URL',
      examples: [
        `${site}/index.md`,
        `${site}/guide/getting-started.md`,
        `${site}/reference/client-api.md`,
        `${site}/guide/voip.md`,
        `${site}/en/index.md`,
        `${site}/zh/index.md`,
      ],
    },
  },
  capabilities: [
    {
      name: 'GetLLMContext',
      description: 'Returns curated overview of the WhatsBibz documentation for AI/LLM consumption',
      endpoint: `${site}/llms.txt`,
      method: 'GET',
      contentType: 'text/markdown',
    },
    {
      name: 'GetFullContext',
      description: 'Returns expanded content with all documentation pages inline for larger context windows',
      endpoint: `${site}/llms-full.txt`,
      method: 'GET',
      contentType: 'text/markdown',
    },
    {
      name: 'GetPageAsMarkdown',
      description: 'Returns any documentation page in markdown format for citation-ready context',
      endpoint: `${site}/{path}.md`,
      method: 'GET',
      contentType: 'text/markdown',
      parameters: {
        path: {
          type: 'string',
          description: 'Page path without the .md suffix (e.g., guide/getting-started, reference/client-api, en/guide/messages)',
        },
      },
    },
    {
      name: 'SearchDocumentation',
      description: 'Search relevant documentation content with keywords or natural-language queries instead of crawling individual pages; results are returned in Markdown',
      endpoint: `${site}/.well-known/search?q={query}`,
      method: 'GET',
      contentType: 'text/markdown',
      parameters: {
        query: {
          type: 'string',
          description: 'Keywords or a natural-language question about WhatsBibz',
        },
      },
    },
  ],
  externalResources: {
    npm,
    github: repository,
    changelog: `${repository}/blob/main/CHANGELOG.md`,
    telegram,
  },
  policy: {
    termsOfServiceUrl: `${repository}/blob/main/LICENSE`,
    privacyPolicyUrl: `${site}/security`,
    contactEmail,
  },
  agents: [
    {
      name: 'WhatsBibz Docs Agent',
      description: 'Machine-readable context and endpoints for AI assistants consuming WhatsBibz documentation.',
      url: `${site}/.well-known/agent.json`,
      protocol: 'a2a',
    },
  ],
}

const agentJson = {
  name: 'WhatsBibz Docs Agent',
  description: 'Provides machine-readable context and endpoints for AI assistants to understand WhatsBibz documentation.',
  url: `${site}/.well-known/agent.json`,
  capabilities: {
    streaming: false,
    pushNotifications: false,
    stateTransitionHistory: false,
  },
  skills: [
    {
      id: 'site-context',
      name: 'Site Context',
      description: 'Returns curated, markdown-first documentation context.',
      endpoint: `${site}/llms.txt`,
    },
    {
      id: 'full-context',
      name: 'Full Context',
      description: 'Returns all documentation pages inline for larger context windows.',
      endpoint: `${site}/llms-full.txt`,
    },
    {
      id: 'page-markdown',
      name: 'Page Markdown',
      description: 'Fetches markdown snapshots of documentation pages for citation-ready context.',
      endpoint: `${site}/{path}.md`,
    },
    {
      id: 'docs-search',
      name: 'Documentation Search',
      description: 'Searches documentation with keywords or natural-language queries; results are returned in Markdown.',
      endpoint: `${site}/.well-known/search?q={query}`,
    },
  ],
}

const wellKnownDir = path.join(distDir, '.well-known')
fs.mkdirSync(wellKnownDir, { recursive: true })
fs.writeFileSync(path.join(wellKnownDir, 'agents.json'), `${JSON.stringify(agentsJson, null, 2)}\n`)
fs.writeFileSync(path.join(wellKnownDir, 'agent.json'), `${JSON.stringify(agentJson, null, 2)}\n`)

const llmsFiles = ['id', 'en', 'zh'].map((localeId) => writeLlmsTxt(localeId))
const fullFiles = ['id', 'en', 'zh'].map((localeId) => writeLlmsFullTxt(localeId))
console.log(`generate-ai-files: wrote ${llmsFiles.length} llms.txt, ${fullFiles.length} llms-full.txt, ${copied} markdown pages, agents.json + agent.json`)
