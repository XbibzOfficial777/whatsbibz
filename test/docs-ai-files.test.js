import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = 'https://whatsbibz.xbibzclone.my.id';
const skip = process.env.REQUIRE_DOCS_BUILD !== '1' ? 'set REQUIRE_DOCS_BUILD=1' : false;

test('sitemap matches the Cloudflare-style layout with x-default hreflang blocks', { skip }, async () => {
  const sitemap = await readFile('docs/.vitepress/dist/sitemap.xml', 'utf8');
  assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="https://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="https://www.w3.org/1999/xhtml">'), 'sitemap namespaces');
  assert.ok(sitemap.includes('<changefreq>daily</changefreq>'), 'home changefreq');
  assert.ok(sitemap.includes('<priority>1.0</priority>'), 'home priority');
  assert.ok(sitemap.includes('<changefreq>weekly</changefreq>'), 'section changefreq');
  const homeBlock = sitemap.match(/<url>\s*<loc>https:\/\/whatsbibz\.xbibzclone\.my\.id\/<\/loc>[\s\S]*?<\/url>/)?.[0];
  assert.ok(homeBlock, 'home url block');
  assert.ok(homeBlock.includes(`<xhtml:link rel="alternate" hreflang="x-default" href="${base}/" />`), 'x-default first alternate');
  for (const [lang, localePath] of [['id', '/'], ['en', '/en/'], ['zh-Hans', '/zh/']]) {
    assert.ok(homeBlock.includes(`<xhtml:link rel="alternate" hreflang="${lang}" href="${base}${localePath}" />`), lang);
  }
  const ordered = [...homeBlock.matchAll(/hreflang="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ordered, ['x-default', 'id', 'en', 'zh-Hans'], 'Cloudflare-style alternate ordering');
});

test('rendered pages advertise x-default alongside the locale alternates', { skip }, async () => {
  const html = await readFile('docs/.vitepress/dist/guide/voip.html', 'utf8');
  assert.ok(html.includes(`<link rel="alternate" hreflang="x-default" href="${base}/guide/voip">`));
});

test('AI-friendly content locations from robots.txt all exist in the build', { skip }, async () => {
  for (const file of [
    'llms.txt', 'llms-full.txt', 'en/llms.txt', 'en/llms-full.txt', 'zh/llms.txt', 'zh/llms-full.txt',
    '.well-known/agents.json', '.well-known/agent.json',
    'index.md', 'guide/getting-started.md', 'en/index.md', 'zh/guide/messages.md',
  ]) {
    await readFile(`docs/.vitepress/dist/${file}`);
  }
  const llms = await readFile('docs/.vitepress/dist/llms.txt', 'utf8');
  assert.ok(llms.startsWith('# WhatsBibz\n'));
  assert.ok(llms.includes(`${base}/llms-full.txt`) || llms.includes('llms-full.txt'), 'llms.txt points at llms-full.txt');
  for (const route of ['index.md', 'guide/getting-started.md', 'reference/client-api.md']) {
    assert.ok(llms.includes(`${base}/${route}`), `llms.txt links ${route}`);
  }
  const agents = JSON.parse(await readFile('docs/.vitepress/dist/.well-known/agents.json', 'utf8'));
  assert.equal(agents.siteInfo.primaryUrl, base);
  assert.equal(agents.aiContent.llmsTxt, `${base}/llms.txt`);
  assert.equal(agents.aiContent.llmsFullTxt, `${base}/llms-full.txt`);
  const names = agents.capabilities.map((capability) => capability.name);
  for (const expected of ['GetLLMContext', 'GetFullContext', 'GetPageAsMarkdown', 'SearchDocumentation']) {
    assert.ok(names.includes(expected), expected);
  }
  const agent = JSON.parse(await readFile('docs/.vitepress/dist/.well-known/agent.json', 'utf8'));
  assert.equal(agent.skills.length, 4);
});
