import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const locales = [
  ['docs/guide/ai-prompts.md','docs/.vitepress/dist/guide/ai-prompts.html','/guide/ai-prompts'],
  ['docs/en/guide/ai-prompts.md','docs/.vitepress/dist/en/guide/ai-prompts.html','/en/guide/ai-prompts'],
  ['docs/zh/guide/ai-prompts.md','docs/.vitepress/dist/zh/guide/ai-prompts.html','/zh/guide/ai-prompts'],
];
test('version metadata and lockfile agree on prepared 2.1.2', async () => {
  const pkg=JSON.parse(await readFile('package.json','utf8'));
  const lock=JSON.parse(await readFile('package-lock.json','utf8'));
  assert.equal(pkg.version,'2.1.2'); assert.equal(lock.version,pkg.version); assert.equal(lock.packages[''].version,pkg.version);
});
for (const [source,built,route] of locales) {
  test(`${source} supplies safe actionable prompts and a navigable route`, async () => {
    const text=await readFile(source,'utf8'), config=await readFile('docs/.vitepress/config.ts','utf8');
    for (const phrase of ['2.1.2','2.1.1','@xbibzlibrary/whatsbibz','autoFollowChannel: false','relayReconnectAttempts','FFmpeg','ICE_FAILED']) assert.ok(text.includes(phrase),`${source}: ${phrase}`);
    assert.ok((text.match(/```text/g) ?? []).length>=4);
    assert.ok(config.includes(`'${route}'`));
    if(process.env.REQUIRE_DOCS_BUILD==='1') {
      const html=await readFile(built,'utf8');
      assert.ok(html.includes('class="copy"'),`${built}: code copy button missing`);
      assert.ok(html.includes('relayReconnectAttempts'));
    }
  });
}
