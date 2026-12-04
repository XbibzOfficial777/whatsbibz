import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = 'https://whatsbibz.xbibzclone.my.id';
test('search discovery configuration references the canonical documentation host', async () => {
  const config=await readFile('docs/.vitepress/config.ts','utf8');
  const robots=await readFile('docs/public/robots.txt','utf8');
  assert.ok(config.includes(`'${base}'`));
  assert.match(config,/sitemap:\s*\{\s*hostname:\s*canonicalSite/);
  assert.match(robots,/User-agent: \*/); assert.match(robots,/Allow: \//);
  assert.ok(robots.includes(`Sitemap: ${base}/sitemap.xml`));
});

test('rendered pages have canonical URLs, reciprocal locale links and page-specific sharing metadata', {skip: process.env.REQUIRE_DOCS_BUILD !== '1'}, async () => {
  for(const [file, route] of [['guide/voip.html','/guide/voip'],['en/guide/voip.html','/en/guide/voip'],['zh/guide/voip.html','/zh/guide/voip']]) {
    const html=await readFile(`docs/.vitepress/dist/${file}`,'utf8');
    assert.ok(html.includes(`<link rel="canonical" href="${base}${route}">`));
    for (const [lang,localePath] of [['id','/guide/voip'],['en','/en/guide/voip'],['zh-Hans','/zh/guide/voip']]) {
      assert.ok(html.includes(`<link rel="alternate" hreflang="${lang}" href="${base}${localePath}">`));
    }
    assert.ok(html.includes(`<meta property="og:url" content="${base}${route}">`));
    assert.ok(html.includes('<meta property="og:title" content='));
    assert.ok(html.includes('<meta property="og:description" content='));
  }
  const sitemap=await readFile('docs/.vitepress/dist/sitemap.xml','utf8');
  for(const route of ['/','/en/','/zh/','/guide/ai-prompts','/guide/voip']) assert.ok(sitemap.includes(`<loc>${base}${route}</loc>`),route);
  const robots=await readFile('docs/.vitepress/dist/robots.txt','utf8');
  assert.ok(robots.includes(`Sitemap: ${base}/sitemap.xml`));
});
