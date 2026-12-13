import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const skip = process.env.REQUIRE_DOCS_BUILD !== '1' ? 'set REQUIRE_DOCS_BUILD=1' : false;

test('daily info page is linked from nav, home actions and mobile sheet in every locale', async () => {
  const config = await readFile('docs/.vitepress/config.ts', 'utf8');
  for (const needle of ["link: '/info'", "link: '/en/info'", "link: '/zh/info'"]) {
    assert.ok(config.includes(needle), `config nav missing ${needle}`);
  }
  const home = await readFile('docs/.vitepress/theme/components/HomeActions.vue', 'utf8');
  assert.ok(home.includes('infoHref'), 'HomeActions links the info page');
  const mobile = await readFile('docs/.vitepress/theme/components/MobileSheet.vue', 'utf8');
  assert.ok(mobile.includes('infoHref'), 'MobileSheet links the info page');
  for (const file of ['docs/info.md', 'docs/en/info.md', 'docs/zh/info.md']) {
    const source = await readFile(file, 'utf8');
    assert.ok(source.includes('<DatePanel />'), `${file} DatePanel`);
    assert.ok(source.includes('<ImsakPanel />'), `${file} ImsakPanel`);
    assert.ok(source.includes('<WeatherPanel />'), `${file} WeatherPanel`);
    assert.ok(source.includes('ww-daily-grid'), `${file} grid`);
  }
});

test('built info pages render the three separate panels', { skip }, async () => {
  for (const file of ['info.html', 'en/info.html', 'zh/info.html']) {
    const html = await readFile(`docs/.vitepress/dist/${file}`, 'utf8');
    for (const panel of ['date', 'imsak', 'weather']) {
      assert.ok(html.includes(`data-panel="${panel}"`), `${file} missing ${panel} panel`);
    }
  }
  const homeHtml = await readFile('docs/.vitepress/dist/index.html', 'utf8');
  assert.ok(homeHtml.includes('href="/info"'), 'homepage links /info');
});
