import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(path, 'utf8');
test('version navigation includes the three developer social links on desktop and mobile', async () => {
  const [config, links, mobile] = await Promise.all([
    read('docs/.vitepress/config.ts'), read('docs/.vitepress/theme/lib/project-links.ts'),
    read('docs/.vitepress/theme/components/MobileSheet.vue'),
  ]);
  for (const text of [config, mobile]) {
    assert.ok(text.includes('Xbibz Official Technology ID'));
    for (const key of ['projectLinks.tiktok', 'projectLinks.telegram', 'projectLinks.developerGitHub']) assert.ok(text.includes(key));
    assert.ok(text.includes('TikTok · @xbibzofficial'));
    assert.ok(text.includes('Telegram · @xbibzofficial'));
    assert.ok(text.includes('GitHub · XbibzOfficial777'));
  }
  for (const url of ['https://www.tiktok.com/@xbibzofficial', 'https://t.me/xbibzofficial', 'https://github.com/XbibzOfficial777']) assert.ok(links.includes(url));
  assert.ok(config.includes('packageVersion: pkg.version'));
  assert.ok(mobile.includes('WhatsBibz v{{ theme.packageVersion }}'));
  assert.ok(mobile.includes('rel="noopener noreferrer"'));
});

test('built documentation contains the social links in the version navigation', { skip: process.env.REQUIRE_DOCS_BUILD !== '1' }, async () => {
  for(const file of ['docs/.vitepress/dist/index.html','docs/.vitepress/dist/en/index.html','docs/.vitepress/dist/zh/index.html']) {
    const html=await read(file);
    assert.ok(html.includes('Xbibz Official Technology ID'),file);
    for(const url of ['https://www.tiktok.com/@xbibzofficial','https://t.me/xbibzofficial','https://github.com/XbibzOfficial777']) assert.ok(html.includes(url),`${file}: ${url}`);
  }
});
