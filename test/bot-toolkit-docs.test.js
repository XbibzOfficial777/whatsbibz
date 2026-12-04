// Documentation checks only; these do not contact WhatsApp or establish rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const locales = [
  {
    guide: 'docs/guide/bot-toolkit.md', readme: 'README.id.md',
    live: /satu uji live berizin ke chat sendiri/i,
    notShown: /reaksi stiker merah tidak muncul/i,
    directShown: /pengguna melaporkan stiker tersebut terlihat sebagai reaksi pada pesan teks/i,
    unknown: /penyebabnya belum diketahui/i,
    oneDevice: /satu perangkat\/akun/i,
    feature: /tombol reaksi stiker tersedia/i,
    featureLimit: /keberadaan tombol tidak membuktikan payload ini kompatibel/i,
    manualObservation: /pengamatan lanjutan yang diizinkan untuk reaksi stiker manual/i,
    observationEnded: /koneksi pengamat terputus; tidak ada struktur yang tertangkap/i,
    laterClosed: /dua sesi gabungan berikutnya yang masing-masing diizinkan, koneksi tertutup dengan kode 408 sebelum alat mencatat upaya reaksi emoji dan sebelum tahap pengamatan stiker dimulai/i,
    latestEmojiAck: /satu reaksi 👍 pada pesan uji di chat sendiri dicoba dan mendapat ACK server/i,
    phoneUnconfirmed: /tampilannya di ponsel belum dikonfirmasi/i,
    observedFieldsOnly: /tidak merekam nilai tipe asosiasi atau rincian parent/i,
    noStickerSent: /sesi ini tidak mengirim kandidat reaksi stiker/i,
    typeNotObserved: /tidak tercatat sebagai nilai hasil pengamatan/i,
    validateParent: /pemanggil perlu memverifikasi chat dan key/i,
    logsNotSanitized: /log lain tidak otomatis disanitasi/i,
    retrySafety: /metadata jeda yang rusak atau tidak dapat diakses juga menghentikan retry otomatis/i,
    structuralLimit: /bukan mendekode seluruh bitstream atau menjamin media akan tampil di WhatsApp/i,
    passthroughLimit: /maxSeconds` tidak memotong atau memvalidasi durasi WebP siap pakai/i,
    quoted: /balasan stiker biru berkutip/i,
    readmeResult: /prototipe reaksi mendapat ACK server tetapi tidak muncul/i,
    readmeUnverified: /format reaksi native belum terbukti/i,
    unreleased: /belum (?:dirilis|tersedia)/i,
    oldClaim: /reaksi stiker native baru diuji offline/i,
  },
  {
    guide: 'docs/en/guide/bot-toolkit.md', readme: 'README.md',
    live: /one authorized live self-chat test/i,
    notShown: /red sticker reaction did not appear/i,
    directShown: /recipient reported seeing it as a sticker reaction on a text message/i,
    unknown: /the cause is unknown/i,
    oneDevice: /one device\/account observation/i,
    feature: /sticker-reaction button is available/i,
    featureLimit: /button's presence does not prove this payload is compatible/i,
    manualObservation: /authorized observation of a manual sticker reaction/i,
    observationEnded: /observer connection closed; no structure was captured/i,
    laterClosed: /two later, separately authorized combined sessions, the connection closed with code 408 before any emoji-reaction attempt was recorded and before the sticker observation stage began/i,
    latestEmojiAck: /one 👍 reaction to the self-chat test message was attempted and received a server ACK/i,
    phoneUnconfirmed: /display on the phone has not been confirmed/i,
    observedFieldsOnly: /did not record the association type value or parent details/i,
    noStickerSent: /no sticker-reaction candidate was sent in this session/i,
    typeNotObserved: /was not recorded as an observed value/i,
    validateParent: /callers must verify the chat and key/i,
    logsNotSanitized: /other logging is not automatically sanitized/i,
    retrySafety: /invalid or inaccessible pacing metadata and noncanonical HTTP dates suppress automatic retry/i,
    structuralLimit: /does not decode the entire bitstream or guarantee WhatsApp rendering/i,
    passthroughLimit: /maxSeconds` does not trim or validate the duration of a ready WebP/i,
    quoted: /blue quoted sticker reply/i,
    readmeResult: /reaction candidate received a server ACK but was not displayed/i,
    readmeUnverified: /native reaction format is unverified/i,
    unreleased: /unreleased|not in npm 2\.1\.1/i,
    oldClaim: /native sticker reactions have only been tested offline/i,
  },
  {
    guide: 'docs/zh/guide/bot-toolkit.md', readme: 'README.cn.md',
    live: /一次经授权的实时自聊测试/,
    notShown: /红色贴纸反应没有显示/,
    directShown: /接收方报告它在文本消息上显示为贴纸反应/,
    unknown: /原因尚不清楚/,
    oneDevice: /一个设备\/账户/,
    feature: /有贴纸反应按钮/,
    featureLimit: /有按钮并不能证明此 payload 兼容/,
    manualObservation: /经授权的手动贴纸反应观察/,
    observationEnded: /观察连接断开而结束；未捕获到任何结构/,
    laterClosed: /两次分别获授权的合并会话中，连接均以代码 408 关闭，当时尚未记录任何 emoji 反应发送尝试，也未进入贴纸观察阶段/,
    latestEmojiAck: /对自聊测试消息尝试发送了一次 👍 反应并收到服务器 ACK/,
    phoneUnconfirmed: /尚未确认手机上是否显示/,
    observedFieldsOnly: /未记录关联类型的值或 parent 的详情/,
    noStickerSent: /此次会话没有发送贴纸反应候选实现/,
    typeNotObserved: /没有记录到类型 11 的实测值/,
    validateParent: /调用方使用前须自行验证聊天和 key/,
    logsNotSanitized: /其他日志不会自动脱敏/,
    retrySafety: /延迟元数据无效或无法读取时也不会自动重试/,
    structuralLimit: /不会解码完整码流，也不保证 WhatsApp 能显示/,
    passthroughLimit: /maxSeconds` 不会裁剪或验证现成 WebP 的时长/,
    quoted: /蓝色引用贴纸回复/,
    readmeResult: /获得服务器 ACK 但没有显示/,
    readmeUnverified: /原生反应格式尚未验证/,
    unreleased: /尚未发布|尚未包含/,
    oldClaim: /原生贴纸反应仅经过离线测试/,
  },
];

for (const locale of locales) {
  test(`${locale.guide} describes the direct-chat observation and remaining reaction limitations`, () => {
    const text = readFileSync(locale.guide, 'utf8');
    for (const required of ['sendStickerReaction', 'getStickerReaction', 'sendStickerReply', 'STICKER_ANNOTATION',
      'ACK', 'Created By Lib WhatsBibz Dev', '600', '2.1.1', 'retryAfterMs', 'Retry-After', 'IMF-fixdate', 'inspectStickerWebp',
      'activityLog', 'includeOwn', 'intervalMs', 'drain', 'WHATSBIBZ_BANNER_ANIMATE=0', 'NO_COLOR', 'NO_MOTION', 'logger.info']) {
      assert.ok(text.includes(required), `${locale.guide}: missing ${required}`);
    }
    for (const expected of [locale.live, locale.notShown, locale.directShown, locale.unknown, locale.oneDevice, locale.feature,
      locale.featureLimit, locale.manualObservation, locale.observationEnded, locale.laterClosed,
      locale.latestEmojiAck, locale.phoneUnconfirmed, locale.observedFieldsOnly, locale.noStickerSent,
      locale.typeNotObserved, locale.validateParent, locale.logsNotSanitized,
      locale.retrySafety, locale.structuralLimit, locale.passthroughLimit, locale.quoted, locale.unreleased, /Android/i]) {
      assert.match(text, expected, `${locale.guide}: missing ${expected}`);
    }
    assert.doesNotMatch(text, locale.oldClaim, `${locale.guide}: reaction was also tested live`);
    assert.match(text, /^\/\/ await sendStickerReaction\(/m, `${locale.guide}: candidate example must be opt-in`);
    const snippets = [...text.matchAll(/^```(?:js|javascript)\s*\r?\n([\s\S]*?)^```\s*$/gm)];
    assert.ok(snippets.length, `${locale.guide}: no JS example`);
    for (const [index, match] of snippets.entries()) {
      const result = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: match[1], encoding: 'utf8' });
      assert.equal(result.status, 0, `${locale.guide} JS block ${index + 1}: ${result.stderr || result.error}`);
    }
  });

  test(`${locale.readme} reports the earlier self-chat ACK without claiming universal compatibility`, () => {
    const text = readFileSync(locale.readme, 'utf8');
    assert.match(text, locale.readmeResult, `${locale.readme}: missing observed ACK/no-display outcome`);
    assert.match(text, locale.readmeUnverified, `${locale.readme}: native reaction format must remain unverified`);
    assert.match(text, locale.feature, `${locale.readme}: report the observed feature button`);
    assert.match(text, /Android/i, `${locale.readme}: record the observed device platform`);
    assert.match(text, locale.unreleased, `${locale.readme}: checkout is unreleased`);
    assert.doesNotMatch(text, locale.oldClaim, `${locale.readme}: reaction was also tested live`);
  });
}

test('built localized guides preserve retry, media and unverified-reaction limitations',
  { skip: process.env.REQUIRE_DOCS_BUILD === '1' ? false : 'set REQUIRE_DOCS_BUILD=1' }, () => {
    for (const locale of locales) {
      const built = locale.guide.replace(/^docs\//, 'docs/.vitepress/dist/').replace(/\.md$/, '.html');
      const html = readFileSync(built, 'utf8');
      for (const term of ['Retry-After', 'IMF-fixdate', 'maxSeconds', 'inspectStickerWebp', 'sendStickerReaction',
        'ACK', 'deviceSentMessage', 'audioStickerMessage', 'messageAssociation']) {
        assert.ok(html.includes(term), `${built}: missing ${term}`);
      }
      assert.match(html, locale.structuralLimit, `${built}: missing WebP inspection limitation`);
      assert.match(html, locale.notShown, `${built}: missing live no-display outcome`);
      assert.match(html, locale.directShown, `${built}: missing reported direct-chat reaction`);
      assert.match(html, locale.latestEmojiAck, `${built}: missing latest emoji ACK outcome`);
      assert.match(html, locale.observedFieldsOnly, `${built}: missing observational limitation`);
    }
  });

test('API types and changelog describe both observed outcomes without implying universal compatibility', () => {
  const types = readFileSync('lib/BibzWhats/sticker-toolkit.d.ts', 'utf8');
  const changelog = readFileSync('CHANGELOG.md', 'utf8');
  assert.match(types, /one direct-chat recipient reported seeing a sticker/i);
  assert.match(types, /compatibility across apps and chats remains unverified/i);
  assert.match(types, /server acknowledged it but the reaction was not displayed/i);
  assert.match(changelog, /received a server ACK but the user did not see a sticker reaction/i);
  assert.match(changelog, /recipient reported that the sticker appeared as a reaction on a text message/i);
  assert.match(changelog, /cause and correct native reaction format remain unknown/i);
  assert.match(changelog, /manual-reaction observation ended when the connection closed; no structure was captured/i);
  assert.match(changelog, /two later, separately authorized combined sessions closed with code 408 before an emoji reaction attempt was recorded/i);
  assert.match(changelog, /one 👍 attempt received a server ACK, with phone display unconfirmed/i);
  assert.match(changelog, /neither the association type value nor parent details were captured/i);
  assert.match(changelog, /no sticker-reaction candidate was sent in this session/i);
  assert.match(changelog, /synthetic tests do not establish that type 11 was observed/i);
  assert.match(types, /callers must verify the chat and key/i);
  assert.match(types, /chatAliases are trusted/i);
  assert.match(changelog, /activity counters/i);
});
