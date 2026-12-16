import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';

const skip = process.env.REQUIRE_DOCS_BUILD !== '1' ? 'set REQUIRE_DOCS_BUILD=1' : false;

test('daily info feature is fully removed from the source', async () => {
  for (const file of [
    'docs/info.md',
    'docs/en/info.md',
    'docs/zh/info.md',
    'docs/.vitepress/theme/components/daily/DatePanel.vue',
    'docs/.vitepress/theme/components/daily/WeatherPanel.vue',
  ]) {
    await assert.rejects(access(file), `${file} should no longer exist`);
  }
  const config = await readFile('docs/.vitepress/config.ts', 'utf8');
  assert.ok(!config.includes('/info'), 'config must not link the info pages');
  const home = await readFile('docs/.vitepress/theme/components/HomeActions.vue', 'utf8');
  assert.ok(!home.includes('infoHref'), 'HomeActions must not link the info page');
  assert.ok(!home.includes('Informasi harian'), 'HomeActions has no daily info action');
  const mobile = await readFile('docs/.vitepress/theme/components/MobileSheet.vue', 'utf8');
  assert.ok(!mobile.includes('infoHref'), 'MobileSheet must not link the info page');
  const theme = await readFile('docs/.vitepress/theme/index.ts', 'utf8');
  assert.ok(!theme.includes('DatePanel'), 'theme must not register DatePanel');
  assert.ok(!theme.includes('WeatherPanel'), 'theme must not register WeatherPanel');
});

test('built site ships no info pages or panel markers', { skip }, async () => {
  const sitemap = await readFile('docs/.vitepress/dist/sitemap.xml', 'utf8');
  assert.ok(!sitemap.includes('/info'), 'sitemap must not list info routes');
  const homeHtml = await readFile('docs/.vitepress/dist/index.html', 'utf8');
  assert.ok(!homeHtml.includes('href="/info"'), 'homepage must not link /info');
  assert.ok(!homeHtml.includes('data-panel='), 'homepage must not render daily panels');
});
