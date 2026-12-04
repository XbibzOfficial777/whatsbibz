// No WhatsApp connection: synthetic JIDs/keys, local fixtures and mocked sockets.
// These tests check wire consistency and safety, NOT native-reaction rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Long from 'long';
import protobuf from 'protobufjs';
import { proto } from '../WAProto/index.js';
import { getMediaKeys } from '../lib/Utils/messages-media.js';
import {
  buildStickerReactionPayload, getStickerReaction, sendStickerReaction, sendStickerReply,
  STICKER_TOOLKIT_MAX_WEBP_BYTES,
} from '../lib/BibzWhats/sticker-toolkit.js';

const webp = readFileSync(new URL('./fixtures/sticker-red.webp', import.meta.url));
const chats = ['111111111@s.whatsapp.net', '222222222@lid', '333333333@g.us',
  '444444444@c.us', '555555555@hosted', '666666666@hosted.lid'];
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
  };
}
function fakeBytes(rand, size = 32) {
  return Buffer.from(Array.from({ length: size }, () => Math.floor(rand() * 256)));
}
function parentFor(jid, index = 0) {
  const fromMe = index % 2 === 0;
  return { remoteJid: jid, id: `synthetic-parent-${index}`, fromMe,
    ...(jid.endsWith('@g.us') && !fromMe ? { participant: '777777777@lid' } : {}) };
}
function media(rand, length = 550) {
  return { url: 'https://example.invalid/synthetic', directPath: '/synthetic', mimetype: 'image/webp',
    width: 512, height: 512, fileLength: length, mediaKey: fakeBytes(rand),
    fileSha256: fakeBytes(rand), fileEncSha256: fakeBytes(rand) };
}
function socketMock({ uploadError, relayError, invalidUpload = false } = {}) {
  const calls = { uploads: [], relays: [], replies: [] };
  const sock = {
    user: { id: '999999999@s.whatsapp.net' },
    async waUploadToServer(stream, options) {
      const pieces = [];
      for await (const part of stream) pieces.push(part);
      calls.uploads.push({ body: Buffer.concat(pieces), options });
      if (uploadError) throw uploadError;
      return invalidUpload ? {} : { mediaUrl: 'https://example.invalid/sticker', directPath: '/sticker' };
    },
    async relayMessage(...args) { calls.relays.push(args); if (relayError) throw relayError; return 'synthetic-ack'; },
    async sendMessage(...args) { calls.replies.push(args); return { key: { id: 'synthetic-reply' } }; },
  };
  return { sock, calls };
}
async function decryptSticker(ciphertext, info) {
  const { iv, cipherKey, macKey } = await getMediaKeys(info.mediaKey, 'sticker');
  const encrypted = ciphertext.subarray(0, -10), mac = ciphertext.subarray(-10);
  assert.deepEqual(mac, createHmac('sha256', macKey).update(iv).update(encrypted).digest().subarray(0, 10));
  assert.deepEqual(createHash('sha256').update(ciphertext).digest(), Buffer.from(info.fileEncSha256));
  const decipher = createDecipheriv('aes-256-cbc', cipherKey, iv);
  const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  assert.deepEqual(createHash('sha256').update(plain).digest(), Buffer.from(info.fileSha256));
  return plain;
}

test('128 seeded type-11 candidates match independent protobuf reflection and preserve parent/media fields', async () => {
  const root = await protobuf.load(fileURLToPath(new URL('../WAProto/WAProto.proto', import.meta.url)));
  const reflected = root.lookupType('proto.Message');
  const rand = seeded(0x4269627a);
  for (let index = 0; index < 128; index++) {
    const jid = chats[index % chats.length], parent = parentFor(jid, index);
    const prepared = media(rand, 1 + Math.floor(rand() * STICKER_TOOLKIT_MAX_WEBP_BYTES));
    const original = { ...parent };
    const message = buildStickerReactionPayload(jid, parent, prepared);
    const wire = proto.Message.encode(message).finish();
    const object = proto.Message.toObject(message, { longs: Number, enums: Number, bytes: Array });
    const reflectedMessage = reflected.fromObject(object);
    assert.equal(reflected.verify(reflectedMessage), null);
    assert.deepEqual(Buffer.from(wire), Buffer.from(reflected.encode(reflectedMessage).finish()), `case ${index}`);
    const roundtrip = proto.Message.decode(wire);
    assert.equal(roundtrip.messageContextInfo.messageAssociation.associationType, 11);
    assert.equal(roundtrip.messageContextInfo.messageAssociation.parentMessageKey.id, parent.id);
    assert.equal(roundtrip.messageContextInfo.messageAssociation.parentMessageKey.remoteJid, jid);
    assert.equal(roundtrip.messageContextInfo.messageAssociation.parentMessageKey.fromMe, parent.fromMe);
    assert.deepEqual(Buffer.from(roundtrip.stickerMessage.fileSha256), prepared.fileSha256);
    assert.equal(Buffer.from(roundtrip.messageContextInfo.messageSecret).length, 32);
    assert.equal(getStickerReaction(roundtrip)?.parentKey.id, parent.id);
    assert.deepEqual(parent, original, 'parent object is not mutated');
  }
});

test('type-11 field detection survives supported wrapper shapes but rejects unrelated reactions and malformed associations', () => {
  const parent = parentFor(chats[0]);
  const association = { associationType: 11, parentMessageKey: parent };
  const stickerMessage = { mimetype: 'image/webp' };
  const wrappers = ['deviceSentMessage', 'associatedChildMessage', 'audioStickerMessage', 'ephemeralMessage', 'documentWithCaptionMessage', 'lottieStickerMessage'];
  const rand = seeded(0x12345678);
  for (let index = 0; index < 128; index++) {
    const depth = index % 8;
    let content = { stickerMessage, messageContextInfo: { messageAssociation: association } };
    for (let level = 0; level < depth; level++) {
      const wrapper = wrappers[Math.floor(rand() * wrappers.length)];
      content = { [wrapper]: { message: content } };
    }
    assert.equal(getStickerReaction(content)?.parentKey.id, parent.id, `depth ${depth}`);
    assert.equal(getStickerReaction({ key: parent, message: content })?.stickerMessage, stickerMessage);
  }
  const split = { messageContextInfo: { messageAssociation: association },
    associatedChildMessage: { message: { stickerMessage } } };
  assert.equal(getStickerReaction(split)?.parentKey.id, parent.id);
  for (const type of Array.from({ length: 21 }, (_, n) => n).filter(n => n !== 11)) {
    assert.equal(getStickerReaction({ stickerMessage, messageContextInfo: { messageAssociation: { ...association, associationType: type } } }), null);
  }
  for (const value of [null, {}, { stickerMessage }, { reactionMessage: { key: parent, text: 'synthetic' } },
    { stickerMessage, messageContextInfo: { messageAssociation: { associationType: 11 } } },
    { stickerMessage: { contextInfo: { quotedMessage: { conversation: 'synthetic' } } } }]) {
    assert.equal(getStickerReaction(value), null);
  }
  let tooDeep = { stickerMessage, messageContextInfo: { messageAssociation: association } };
  for (let n = 0; n < 8; n++) tooDeep = { ephemeralMessage: { message: tooDeep } };
  assert.equal(getStickerReaction(tooDeep), null, 'bounded traversal stops at depth eight');
  const cycle = {}; cycle.ephemeralMessage = { message: cycle };
  assert.equal(getStickerReaction(cycle), null, 'cyclic hostile objects cannot hang the parser');
});

test('bad destinations and parent keys fail before upload or relay', async () => {
  const { sock, calls } = socketMock();
  const malformedJids = ['', '@s.whatsapp.net', 'status@broadcast', '1@newsletter', '1@invalid',
    'two words@s.whatsapp.net', '1@lid\n', '1@@lid', '\u00001@s.whatsapp.net'];
  for (const jid of malformedJids) {
    await assert.rejects(sendStickerReaction(sock, jid, { remoteJid: jid, id: 'p', fromMe: true }, webp), TypeError, jid);
  }
  const jid = chats[0];
  for (const bad of [
    null, { remoteJid: 'other@s.whatsapp.net', id: 'p', fromMe: true },
    { remoteJid: jid, id: '', fromMe: true }, { remoteJid: jid, id: 'x'.repeat(513), fromMe: true },
    { remoteJid: jid, id: 'p', fromMe: 'true' }, { remoteJid: jid, id: 'p', fromMe: true, participant: 42 },
    { remoteJid: chats[2], id: 'p', fromMe: false },
  ]) {
    await assert.rejects(sendStickerReaction(sock, bad?.remoteJid === chats[2] ? chats[2] : jid, bad, webp), TypeError);
  }
  assert.deepEqual([calls.uploads.length, calls.relays.length, calls.replies.length], [0, 0, 0]);
});

test('prepared sticker media requires a positive integral bounded file length and complete 32-byte keys', () => {
  const rand = seeded(0x99);
  const jid = chats[0], parent = parentFor(jid);
  for (const value of [1, STICKER_TOOLKIT_MAX_WEBP_BYTES, '1', Long.fromNumber(10, true)]) {
    assert.ok(buildStickerReactionPayload(jid, parent, media(rand, value)));
  }
  for (const value of [0, -1, 1.5, NaN, Infinity, true, '1.5', '', null, STICKER_TOOLKIT_MAX_WEBP_BYTES + 1]) {
    assert.throws(() => buildStickerReactionPayload(jid, parent, media(rand, value)), TypeError, `fileLength=${String(value)}`);
  }
  for (const field of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
    for (const value of [undefined, Buffer.alloc(0), Buffer.alloc(31), Buffer.alloc(33), 'x'.repeat(32)]) {
      assert.throws(() => buildStickerReactionPayload(jid, parent, { ...media(rand), [field]: value }), TypeError, field);
    }
  }
});

test('mock relay sends one cryptographically valid sticker upload across six chat forms; a mock ACK is not rendering', async () => {
  for (let index = 0; index < chats.length; index++) {
    const jid = chats[index], parent = parentFor(jid, index);
    const { sock, calls } = socketMock();
    const sent = await sendStickerReaction(sock, jid, parent, webp);
    assert.deepEqual([calls.uploads.length, calls.relays.length, calls.replies.length], [1, 1, 0]);
    const message = proto.Message.decode(proto.Message.encode(calls.relays[0][1]).finish());
    assert.equal(calls.relays[0][2].messageId, sent.key.id);
    assert.equal(message.messageContextInfo.messageAssociation.parentMessageKey.remoteJid, jid);
    assert.deepEqual(await decryptSticker(calls.uploads[0].body, message.stickerMessage), webp);
    // This synthetic UI deliberately ignores the candidate despite a mock ACK.
    // It is not a model or claim about any actual WhatsApp client.
    const hypotheticalRendered = false;
    assert.equal(hypotheticalRendered, false);
  }
});

test('mock upload/relay failures never cause a retry or quoted-sticker fallback', async () => {
  const jid = chats[0], parent = parentFor(jid);
  for (const failure of [
    { options: { uploadError: new Error('synthetic-upload-failure') }, uploads: 1, relays: 0 },
    { options: { invalidUpload: true }, uploads: 1, relays: 0 },
    { options: { relayError: new Error('synthetic-relay-failure') }, uploads: 1, relays: 1 },
  ]) {
    const { sock, calls } = socketMock(failure.options);
    await assert.rejects(sendStickerReaction(sock, jid, parent, webp));
    assert.deepEqual([calls.uploads.length, calls.relays.length, calls.replies.length], [failure.uploads, failure.relays, 0]);
  }
  const { sock, calls } = socketMock();
  const quote = { key: parent, message: { conversation: 'synthetic' } };
  await sendStickerReply(sock, jid, quote, webp);
  assert.deepEqual([calls.uploads.length, calls.relays.length, calls.replies.length], [0, 0, 1]);
  assert.equal(calls.replies[0][2].quoted, quote);
  await assert.rejects(sendStickerReply(sock, chats[1], quote, webp), TypeError);
  assert.equal(calls.replies.length, 1);
});
