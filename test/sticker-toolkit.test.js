// Offline conversion and mocked upload/relay. No WhatsApp account is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { proto } from '../WAProto/index.js';
import { addStickerExif, buildStickerReactionPayload, convertToSticker, getStickerReaction, inspectStickerWebp, sendStickerReaction, sendStickerReply } from '../lib/BibzWhats/index.js';

// Red 512x512 WebP produced from synthetic pixels; no external assets.
const staticWebp = readFileSync(new URL('./fixtures/sticker-red.webp', import.meta.url));
const ffmpeg = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 15_000 });
const ffprobe = spawnSync('ffprobe', ['-version'], { encoding: 'utf8', timeout: 15_000 });
const capable = ffmpeg.status === 0 && ffprobe.status === 0 && /libwebp_anim/.test(ffmpeg.stdout) && /libwebp\s/.test(ffmpeg.stdout);
const ff = (args) => {
  const p = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(p.status, 0, p.stderr || p.error?.message);
};

test('prepared WebP metadata preserves RIFF, image dimensions and a single EXIF block', async () => {
  const old = Buffer.from(staticWebp);
  const original = inspectStickerWebp(old);
  assert.deepEqual([original.width, original.height, original.isAnimated, original.hasExif], [512, 512, false, false]);
  const tagged = addStickerExif(old, { pack: 'Paket', author: 'Pembuat', emojis: ['😊'], packId: 'synthetic-pack' });
  const info = inspectStickerWebp(tagged);
  assert.equal(info.hasExif, true);
  assert.equal(info.chunks.filter((entry) => entry.type === 'EXIF').length, 1);
  const exif = info.chunks.find((entry) => entry.type === 'EXIF').payload;
  const size = exif.readUInt32LE(14), offset = exif.readUInt32LE(18);
  const meta = JSON.parse(exif.subarray(offset, offset + size).toString());
  assert.equal(meta['sticker-pack-name'], 'Paket'); assert.equal(meta['sticker-pack-publisher'], 'Pembuat');
  assert.deepEqual(old, staticWebp, 'caller buffer is not mutated');
  assert.equal(inspectStickerWebp(addStickerExif(tagged, { pack: 'Replacement' })).chunks.filter((e) => e.type === 'EXIF').length, 1);
  const ready = await convertToSticker(old);
  assert.deepEqual(ready.data, old);
  assert.throws(() => inspectStickerWebp(Buffer.from('not a webp')), { code: 'INVALID_WEBP' });
  assert.throws(() => inspectStickerWebp(old.subarray(0, -1)), { code: 'INVALID_WEBP' });
  assert.throws(() => addStickerExif(old, { pack: 'x'.repeat(129) }), /Invalid sticker metadata/);
  await assert.rejects(convertToSticker(Buffer.from('https://example.test/picture.png')), { code: 'UNSUPPORTED_MEDIA' });
});

test('adding EXIF rejects a WebP that exceeds 500 KiB only after the metadata is appended', () => {
  const target = 500 * 1024 - 16;
  const junk = Buffer.alloc(target - staticWebp.length);
  junk.write('JUNK', 0, 4, 'ascii');
  junk.writeUInt32LE(junk.length - 8, 4);
  const nearLimit = Buffer.concat([staticWebp, junk]);
  nearLimit.writeUInt32LE(nearLimit.length - 8, 4);
  assert.equal(nearLimit.length, target);
  assert.equal(inspectStickerWebp(nearLimit).hasExif, false);
  assert.throws(() => addStickerExif(nearLimit, { author: 'Created By Lib WhatsBibz Dev' }), { code: 'STICKER_TOO_LARGE' });
});

test('type-11 annotation candidate uses one mocked encrypted upload, distinct from a quoted reply', async () => {
  const jid = '123@g.us', parent = { remoteJid: jid, id: 'msg-123', fromMe: false, participant: '123@lid' };
  const uploads = [], relays = [], replies = [];
  const sock = {
    user: { id: '111@s.whatsapp.net' },
    async waUploadToServer(stream, opts) {
      const chunks = []; for await (const part of stream) chunks.push(part);
      uploads.push({ bytes: Buffer.concat(chunks), opts });
      return { mediaUrl: 'https://mmg.whatsapp.net/synthetic', directPath: '/synthetic' };
    },
    async relayMessage(...args) { relays.push(args); },
    async sendMessage(...args) { replies.push(args); return { key: { id: 'reply' } }; },
  };
  const sent = await sendStickerReaction(sock, jid, parent, staticWebp);
  assert.equal(uploads.length, 1); assert.equal(relays.length, 1);
  assert.equal(relays[0][2].messageId, sent.key.id);
  const wire = proto.Message.encode(sent.message).finish();
  const roundtrip = proto.Message.decode(wire);
  assert.equal(roundtrip.messageContextInfo.messageAssociation.associationType, 11);
  assert.equal(roundtrip.messageContextInfo.messageAssociation.parentMessageKey.id, parent.id);
  assert.equal(roundtrip.messageContextInfo.messageAssociation.parentMessageKey.participant, parent.participant);
  assert.equal(roundtrip.stickerMessage.mimetype, 'image/webp');
  // Recognizing our own field pattern is not proof of a native reaction or rendering.
  assert.equal(getStickerReaction({ key: parent, message: roundtrip }).parentKey.id, parent.id);
  assert.equal(getStickerReaction({ messageContextInfo: roundtrip.messageContextInfo, associatedChildMessage: { message: { stickerMessage: roundtrip.stickerMessage } } }).parentKey.id, parent.id);
  assert.equal(getStickerReaction({ stickerMessage: roundtrip.stickerMessage }), null);
  assert.equal(getStickerReaction({ reactionMessage: { key: parent, text: '😀' } }), null);
  assert.equal(getStickerReaction({ stickerMessage: { ...roundtrip.stickerMessage, contextInfo: { stanzaId: parent.id } } }), null);
  assert.equal(getStickerReaction({ stickerMessage: roundtrip.stickerMessage, messageContextInfo: {
    messageAssociation: { associationType: 1, parentMessageKey: parent },
  } }), null);
  assert.equal(replies.length, 0, 'candidate sender does not automatically fall back to a quoted sticker');
  assert.deepEqual(Buffer.from(roundtrip.stickerMessage.fileSha256), createHash('sha256').update(staticWebp).digest());
  assert.deepEqual(Buffer.from(roundtrip.stickerMessage.fileEncSha256), createHash('sha256').update(uploads[0].bytes).digest());
  const quoted = { key: parent, message: { conversation: 'synthetic' } };
  await sendStickerReply(sock, jid, quoted, staticWebp);
  assert.equal(replies.length, 1); assert.equal(replies[0][2].quoted, quoted);
  assert.deepEqual(replies[0][1].sticker, staticWebp);
  assert.equal(relays.length, 1, 'quoted reply does not send a type-11 annotation');
  await assert.rejects(sendStickerReaction(sock, 'wrong@g.us', parent, staticWebp), /same chat/);
  const channel = '123@newsletter';
  await assert.rejects(sendStickerReaction(sock, channel, { ...parent, remoteJid: channel }, staticWebp), /direct or group/);
  assert.equal(uploads.length, 1, 'invalid destination is rejected before uploading');
  assert.throws(() => buildStickerReactionPayload(jid, parent, { url: 'x' }), /complete StickerMessage/);
});

test('a failed type-11 relay is not retried or replaced with a quoted sticker', async () => {
  const jid = '123@s.whatsapp.net';
  const parent = { remoteJid: jid, id: 'synthetic-parent', fromMe: true };
  let uploads = 0, relays = 0, fallbackReplies = 0;
  const sock = {
    user: { id: jid },
    async waUploadToServer(stream) {
      uploads++;
      for await (const _ of stream) { /* consume the encrypted fixture */ }
      return { mediaUrl: 'https://mmg.whatsapp.net/synthetic', directPath: '/synthetic' };
    },
    async relayMessage() { relays++; throw new Error('ambiguous relay'); },
    async sendMessage() { fallbackReplies++; },
  };
  await assert.rejects(sendStickerReaction(sock, jid, parent, staticWebp), /ambiguous relay/);
  assert.deepEqual([uploads, relays, fallbackReplies], [1, 1, 0]);
});

test('FFmpeg PNG, JPEG, GIF and MP4 conversions are bounded and create real WebP', { skip: capable ? false : 'requires ffmpeg + ffprobe with libwebp and libwebp_anim', timeout: 60_000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'bibz-sticker-convert-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const png = path.join(dir, 'test.png'), jpg = path.join(dir, 'test.jpg'), video = path.join(dir, 'test.mp4'), gif = path.join(dir, 'test.gif');
  ff(['-f', 'lavfi', '-i', 'color=c=blue:s=96x64:r=1', '-frames:v', '1', '-threads', '1', '-y', png]);
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=96x64:r=1', '-frames:v', '1', '-threads', '1', '-y', jpg]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=96x64:r=10', '-t', '2', '-c:v', 'mpeg4', '-threads', '1', '-y', video]);
  ff(['-i', video, '-t', '1', '-y', gif]);
  for (const [file, animated] of [[png, false], [jpg, false], [video, true], [gif, true]]) {
    const converted = await convertToSticker(await readFile(file), { pack: 'Test', author: 'Bot' });
    const info = inspectStickerWebp(converted.data);
    assert.equal(info.width, 512); assert.equal(info.height, 512);
    assert.equal(info.isAnimated, animated, file); assert.equal(info.hasExif, true);
    const exif = info.chunks.find((entry) => entry.type === 'EXIF').payload;
    const meta = JSON.parse(exif.subarray(exif.readUInt32LE(18), exif.readUInt32LE(18) + exif.readUInt32LE(14)).toString('utf8'));
    assert.equal(meta['sticker-pack-name'], 'Test');
    assert.equal(meta['sticker-pack-publisher'], 'Bot');
    assert.ok(converted.data.length <= 500 * 1024);
    if (file === png) {
      const decoded = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-frames:v', '1', 'pipe:1'],
        { input: converted.data, maxBuffer: 2 * 1024 * 1024, timeout: 15_000 });
      assert.equal(decoded.status, 0, decoded.stderr?.toString());
      assert.equal(decoded.stdout[3], 0, 'letterboxing is transparent');
      assert.equal(decoded.stdout[(256 * 512 + 256) * 4 + 3], 255, 'image itself remains opaque');
    }
  }
});

test('FFmpeg dependency can be required in CI', () => { if (process.env.REQUIRE_FFMPEG === '1') assert.ok(capable); });

test('sticker annotation inspection rejects incomplete parents and mismatched envelope chats by default', () => {
  const jid = '123@s.whatsapp.net', other = '456@lid';
  const stickerMessage = { mimetype: 'image/webp' };
  const wrap = parentMessageKey => ({ stickerMessage, messageContextInfo: {
    messageAssociation: { associationType: 11, parentMessageKey },
  } });
  const good = { remoteJid: jid, id: 'parent-1', fromMe: true };
  for (const bad of [null, {}, { remoteJid: jid, id: 'p' }, { ...good, id: '' },
    { ...good, id: 'p\n' }, { ...good, id: 'x'.repeat(513) }, { ...good, remoteJid: 'not-a-chat' },
    { ...good, participant: 'bad participant' },
    { remoteJid: '123@g.us', id: 'p', fromMe: false }]) {
    assert.equal(getStickerReaction(wrap(bad)), null, JSON.stringify(bad));
  }
  assert.ok(getStickerReaction(wrap(good)), 'well-formed raw input is inspectable, but the caller must bind it to a chat');
  for (const invalidType of [Symbol('11'), [11], { valueOf: () => 11 }, '+11', ' 11 ']) {
    const malformed = wrap(good);
    malformed.messageContextInfo.messageAssociation.associationType = invalidType;
    assert.equal(getStickerReaction(malformed), null, 'non-canonical or hostile type is ignored');
  }
  assert.equal(getStickerReaction({ key: { remoteJid: other }, message: wrap(good) }), null, 'cross-chat parent fails closed');
  assert.equal(getStickerReaction({ key: { remoteJid: other }, message: wrap(good) }, { chatAliases: [jid] }), null);
  assert.equal(getStickerReaction({ key: { remoteJid: other }, message: wrap(good) }, { chatAliases: [jid, other] })?.parentKey.id, good.id,
    'operator-supplied, trusted known aliases may bind the same chat');
  assert.equal(getStickerReaction({ key: { remoteJid: other }, message: wrap(good) }, { chatAliases: 'not an array' }), null);
  assert.equal(getStickerReaction({ key: { remoteJid: 'not-a-jid' }, message: wrap(good) }, { chatAliases: [jid, 'not-a-jid'] }), null);
  assert.equal(getStickerReaction({ key: { remoteJid: '123@g.us' }, message: wrap(good) }, { chatAliases: [jid, '123@g.us'] }), null,
    'a direct chat and a group are never treated as aliases');
});
