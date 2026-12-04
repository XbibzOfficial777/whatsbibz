// Offline-only reproduction of field names seen in one authorized self-chat.
// All values, IDs and bytes below are synthetic. The observed enum value and
// whether this field shape is a native reaction were NOT established.
import test from 'node:test';
import assert from 'node:assert/strict';
import { proto } from '../WAProto/index.js';
import { decryptMessageNode } from '../lib/Utils/decode-wa-message.js';
import { getStickerReaction } from '../lib/BibzWhats/sticker-toolkit.js';

const me = '111111111@s.whatsapp.net';
const key = { remoteJid: me, fromMe: true, id: 'synthetic-parent' };
const sticker = { mimetype: 'image/webp', width: 512, height: 512,
  audioMessage: { mimetype: 'audio/ogg; codecs=opus' } };
const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {} };
const makeOuter = ({ type = 11, innerContext, parent = key, destination = me, outerSecret = Buffer.alloc(32, 7) } = {}) => proto.Message.fromObject({
  deviceSentMessage: { destinationJid: destination, message: {
    ...(innerContext ? { messageContextInfo: innerContext } : {}),
    associatedChildMessage: { message: { audioStickerMessage: { message: { stickerMessage: sticker } } } },
  } },
  messageContextInfo: { messageSecret: outerSecret, messageAssociation: { associationType: type, parentMessageKey: parent } },
});

async function decode(outer, { from = me, recipient = me, meLid = '', plaintext = false, additionalMessages = [] } = {}) {
  const content = [outer, ...additionalMessages].map(message => {
    const wire = proto.Message.encode(message).finish();
    const encoded = plaintext ? wire : Buffer.concat([wire, Buffer.from([1])]);
    return { tag: plaintext ? 'plaintext' : 'enc', attrs: { type: 'msg' }, content: encoded };
  });
  const node = { tag: 'message', attrs: { from, ...(recipient ? { recipient } : {}), id: 'synthetic-message', t: '100' }, content };
  const repository = { lidMapping: { async getLIDForPN() { return undefined; } },
    async decryptMessage({ ciphertext }) { return ciphertext; } };
  const decoded = decryptMessageNode(node, me, meLid, repository, quiet);
  await decoded.decrypt();
  return decoded.fullMessage;
}

test('synthetic association wrapped in device-sent, associated-child and audio-sticker layers remains detectable', async () => {
  // Type 11 is a synthetic hypothesis for this test, NOT a value observed live.
  const outer = makeOuter({ type: 11 });
  assert.equal(getStickerReaction(outer)?.parentKey.id, key.id, 'raw outer shape can be inspected');
  const decoded = await decode(outer);
  assert.equal(getStickerReaction(decoded)?.parentKey.id, key.id, 'unwrapping preserves the association');
  assert.equal(getStickerReaction(decoded)?.stickerMessage.mimetype, 'image/webp');
  assert.ok(!Object.hasOwn(decoded.message.messageContextInfo || {}, 'messageSecret'),
    'the outer secret is not copied merely to preserve an association');
});

test('wrapper recognition does not turn unknown association types into type 11', async () => {
  for (const type of [0, 1, 10, 12, 18, 20]) {
    const outer = makeOuter({ type });
    assert.equal(getStickerReaction(outer), null);
    const decoded = await decode(outer);
    assert.equal(getStickerReaction(decoded), null);
    assert.ok(!decoded.message.messageContextInfo?.messageAssociation, 'unverified non-11 associations are not promoted');
  }
});

test('inner association wins over conflicting outer metadata; inner context stays intact', async () => {
  const innerKey = { ...key, id: 'synthetic-inner-parent' };
  const innerContext = { messageSecret: Buffer.alloc(32, 4),
    messageAssociation: { associationType: 11, parentMessageKey: innerKey } };
  const decoded = await decode(makeOuter({ type: 1, innerContext }));
  assert.equal(getStickerReaction(decoded)?.parentKey.id, innerKey.id);
  assert.deepEqual(Buffer.from(decoded.message.messageContextInfo.messageSecret), Buffer.alloc(32, 4));
});

test('an inner context without an association gains only the outer association', async () => {
  const innerContext = { messageSecret: Buffer.alloc(32, 3), deviceListMetadataVersion: 2 };
  const decoded = await decode(makeOuter({ type: 11, innerContext }));
  assert.equal(getStickerReaction(decoded)?.parentKey.id, key.id);
  assert.deepEqual(Buffer.from(decoded.message.messageContextInfo.messageSecret), Buffer.alloc(32, 3));
  assert.equal(decoded.message.messageContextInfo.deviceListMetadataVersion, 2);
});

test('a conflicting inner non-11 association is not silently replaced by an outer 11', async () => {
  const innerContext = { messageAssociation: { associationType: 1, parentMessageKey: key } };
  const decoded = await decode(makeOuter({ type: 11, innerContext }));
  assert.equal(decoded.message.messageContextInfo.messageAssociation.associationType, 1);
  assert.equal(getStickerReaction(decoded), null);
});

test('ordinary non-device messages and envelopes without outer association remain unchanged', async () => {
  const plain = proto.Message.fromObject({ conversation: 'synthetic', messageContextInfo: { messageSecret: Buffer.alloc(32, 9) } });
  const plainDecoded = await decode(plain);
  assert.equal(plainDecoded.message.conversation, 'synthetic');
  assert.deepEqual(Buffer.from(plainDecoded.message.messageContextInfo.messageSecret), Buffer.alloc(32, 9));
  const noAssociation = proto.Message.fromObject({ deviceSentMessage: { destinationJid: me,
    message: { conversation: 'synthetic' } }, messageContextInfo: { messageSecret: Buffer.alloc(32, 5) } });
  const unwrapped = await decode(noAssociation);
  assert.equal(unwrapped.message.conversation, 'synthetic');
  assert.ok(!unwrapped.message.messageContextInfo, 'outer secrets alone are not copied');
});

test('outer associations are not promoted for an unknown sender or a mismatched chat', async () => {
  const outsider = '222222222@s.whatsapp.net', other = '333333333@s.whatsapp.net';
  const outsideParent = { remoteJid: outsider, fromMe: false, id: 'synthetic-other' };
  const foreign = makeOuter({ destination: outsider, parent: outsideParent });
  const fromOther = await decode(foreign, { from: outsider, recipient: null });
  assert.ok(!fromOther.message.messageContextInfo?.messageAssociation);
  assert.equal(getStickerReaction(fromOther), null);
  const crossChat = await decode(makeOuter({ destination: other, parent: { ...key, remoteJid: other } }), { recipient: outsider });
  assert.ok(!crossChat.message.messageContextInfo?.messageAssociation);
  assert.equal(getStickerReaction(crossChat), null);
  const sameDigitsOtherDomain = '111111111@lid';
  const spoof = await decode(makeOuter({ destination: sameDigitsOtherDomain,
    parent: { ...key, remoteJid: sameDigitsOtherDomain } }), { from: sameDigitsOtherDomain, recipient: null });
  assert.ok(!spoof.message.messageContextInfo?.messageAssociation, 'matching digits do not establish PN/LID identity');
  const differentAgent = '111111111_1@s.whatsapp.net';
  const agentSpoof = await decode(makeOuter({ destination: differentAgent,
    parent: { ...key, remoteJid: differentAgent } }), { from: differentAgent, recipient: null });
  assert.ok(!agentSpoof.message.messageContextInfo?.messageAssociation, 'matching digits do not erase an unrecognized agent');
});

test('known self PN/LID aliases can identify a synthetic self-chat', async () => {
  const ownLid = '444444444@lid';
  const alias = await decode(makeOuter(), { recipient: ownLid, meLid: ownLid });
  assert.equal(getStickerReaction(alias), null, 'cross-address context requires trusted aliases at the inspection boundary');
  assert.equal(getStickerReaction(alias, { chatAliases: [me, ownLid] })?.parentKey.id, key.id);
  const authorAlias = await decode(makeOuter(), { from: ownLid, meLid: ownLid });
  assert.equal(getStickerReaction(authorAlias)?.parentKey.id, key.id);
  const device = await decode(makeOuter(), { from: '111111111:3@s.whatsapp.net' });
  assert.equal(getStickerReaction(device)?.parentKey.id, key.id, 'own device suffix can be normalized');
});

test('outer association is not promoted for other chats, a foreign parent, plaintext, or non-sticker content', async () => {
  const other = '555555555@s.whatsapp.net';
  const parent = { ...key, remoteJid: other };
  const otherChat = await decode(makeOuter({ destination: other, parent }), { recipient: other });
  const crossParent = await decode(makeOuter({ parent }));
  const plaintext = await decode(makeOuter(), { plaintext: true });
  const nonSticker = proto.Message.fromObject({ deviceSentMessage: { destinationJid: me,
    message: { conversation: 'synthetic' } }, messageContextInfo: {
    messageAssociation: { associationType: 11, parentMessageKey: key } } });
  const ordinary = await decode(nonSticker);
  for (const result of [otherChat, crossParent, plaintext, ordinary]) {
    assert.ok(!result.message.messageContextInfo?.messageAssociation);
  }
});

test('a deeper inner association takes precedence without injecting an outer association', async () => {
  const innerKey = { ...key, id: 'synthetic-inner-parent' };
  for (const [outerType, innerType, expected] of [[11, 1, null], [1, 11, innerKey.id], [11, 11, innerKey.id]]) {
    const outer = makeOuter({ type: outerType });
    outer.deviceSentMessage.message.associatedChildMessage.message.messageContextInfo =
      proto.MessageContextInfo.fromObject({ messageAssociation: { associationType: innerType, parentMessageKey: innerKey } });
    assert.equal(getStickerReaction(outer)?.parentKey.id ?? null, expected, 'raw nested context takes precedence');
    const decoded = await decode(outer);
    assert.ok(!decoded.message.messageContextInfo?.messageAssociation, 'no synthetic outer injection over a deeper context');
    assert.equal(getStickerReaction(decoded)?.parentKey.id ?? null, expected, 'decoded nested context takes precedence');
  }
});

test('ambiguous sibling wrappers do not select or promote one association', async () => {
  const outer = makeOuter();
  const child = outer.deviceSentMessage.message;
  child.ephemeralMessage = proto.Message.FutureProofMessage.fromObject({ message: { stickerMessage: sticker } });
  assert.equal(getStickerReaction(outer), null);
  const decoded = await decode(outer);
  assert.ok(!decoded.message.messageContextInfo?.messageAssociation);
  assert.equal(getStickerReaction(decoded), null);
});

test('partial, foreign and oversized synthetic parent keys are not promoted', async () => {
  const parents = [
    {}, { ...key, id: '' }, { ...key, id: 'x'.repeat(513) },
    { remoteJid: me, id: key.id },
    { ...key, remoteJid: '666666666@s.whatsapp.net' },
  ];
  for (const parent of parents) {
    const decoded = await decode(makeOuter({ parent }));
    assert.ok(!decoded.message.messageContextInfo?.messageAssociation);
  }
});

test('unexpected sibling content and overly deep wrappers are not promoted', async () => {
  const outer = makeOuter();
  outer.deviceSentMessage.message.conversation = 'synthetic-other-content';
  assert.equal(getStickerReaction(outer), null, 'raw mixed content is ambiguous');
  const mixed = await decode(outer);
  assert.ok(!mixed.message.messageContextInfo?.messageAssociation);
  assert.equal(getStickerReaction(mixed), null);
  let tooDeep = proto.Message.fromObject({ stickerMessage: sticker });
  for (let i = 0; i < 8; i++) tooDeep = proto.Message.fromObject({ ephemeralMessage: { message: tooDeep } });
  const envelope = proto.Message.fromObject({ deviceSentMessage: { destinationJid: me, message: tooDeep },
    messageContextInfo: { messageAssociation: { associationType: 11, parentMessageKey: key } } });
  const decoded = await decode(envelope);
  assert.ok(!decoded.message.messageContextInfo?.messageAssociation);
  assert.equal(getStickerReaction(decoded), null);
});

test('multiple encrypted payloads never promote an outer association across the merge boundary', async () => {
  const second = proto.Message.fromObject({ conversation: 'synthetic-second-payload' });
  for (const [first, additional] of [[makeOuter(), second], [second, makeOuter()]]) {
    const decoded = await decode(first, { additionalMessages: [additional] });
    assert.ok(!decoded.message.messageContextInfo?.messageAssociation);
    assert.equal(getStickerReaction(decoded), null);
  }
});
