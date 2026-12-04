// Local classification used by relayMessage; not a WhatsApp rendering test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getMessageType, getMediaType } from '../lib/Socket/message-classification.js';
import { normalizeMessageContent } from '../lib/Utils/messages.js';

const sticker = { stickerMessage: { mimetype: 'image/webp' }, messageContextInfo: {
  messageAssociation: { associationType: 11, parentMessageKey: { remoteJid: '1@s.whatsapp.net', id: 'synthetic', fromMe: true } },
} };
test('type-11 sticker candidates use the local media/sticker path, not the emoji-reaction path', () => {
  for (const content of [sticker, { associatedChildMessage: { message: sticker } },
    { audioStickerMessage: { message: sticker } },
    { associatedChildMessage: { message: { audioStickerMessage: { message: sticker } } } }]) {
    assert.equal(getMessageType(content), 'media');
    assert.equal(getMediaType(normalizeMessageContent(content)), 'sticker');
  }
});
test('ordinary and encrypted reaction fields use the local reaction stanza classification', () => {
  for (const content of [{ reactionMessage: { text: '👍' } }, { encReactionMessage: { encPayload: Buffer.from([1]) } },
    { ephemeralMessage: { message: { reactionMessage: { text: '👍' } } } }]) {
    assert.equal(getMessageType(content), 'reaction');
    assert.equal(getMediaType(normalizeMessageContent(content)), '');
  }
});
