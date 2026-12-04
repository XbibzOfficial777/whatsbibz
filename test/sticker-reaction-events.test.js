// Synthetic receive/event audit. No WhatsApp connection or UI assumptions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import processMessage, { cleanMessage, isRealMessage } from '../lib/Utils/process-message.js';
import { getStickerReaction } from '../lib/BibzWhats/sticker-toolkit.js';

const jid = '111111111@s.whatsapp.net';
const parent = { remoteJid: jid, id: 'synthetic-parent', fromMe: true };
const envelope = (message, fromMe = true) => ({ key: { remoteJid: jid, id: 'synthetic-incoming', fromMe }, message, messageTimestamp: 1 });
async function run(message) {
  const events = [], ev = new EventEmitter();
  for (const name of ['messages.reaction', 'chats.update']) ev.on(name, data => events.push({ name, data }));
  await processMessage(message, { ev, creds: { me: { id: jid } }, logger: { warn() {}, info() {}, debug() {} } });
  return events;
}

test('ordinary emoji emits messages.reaction, while type-11 stickers and encrypted reaction fields do not', async () => {
  const emoji = envelope({ reactionMessage: { key: parent, text: '👍' } });
  const events = await run(emoji);
  const reactions = events.filter(e => e.name === 'messages.reaction');
  assert.equal(reactions.length, 1);
  assert.equal(reactions[0].data[0].key.id, parent.id);
  assert.equal(reactions[0].data[0].reaction.text, '👍');
  const candidate = envelope({ stickerMessage: { mimetype: 'image/webp' }, messageContextInfo: {
    messageAssociation: { associationType: 11, parentMessageKey: parent },
  } });
  assert.ok(getStickerReaction(candidate));
  assert.equal((await run(candidate)).filter(e => e.name === 'messages.reaction').length, 0);
  assert.equal(isRealMessage(candidate), true, 'candidate is processed as message content, not an emoji reaction');
  const encrypted = envelope({ encReactionMessage: { targetMessageKey: parent, encPayload: Buffer.from([1]), encIv: Buffer.alloc(12) } });
  assert.equal((await run(encrypted)).filter(e => e.name === 'messages.reaction').length, 0,
    'there is currently no encrypted-reaction decode/event handler; do not fabricate one');
});

test('malformed reaction targets do not crash cleaning or produce an event with a missing target', async () => {
  for (const bad of [undefined, null, 'invalid', {}, { id: '' }, { id: 'bad\n' }, { id: 'x'.repeat(513) }]) {
    const msg = envelope({ reactionMessage: { ...(bad === undefined ? {} : { key: bad }), text: '👍' } }, false);
    assert.doesNotThrow(() => cleanMessage(msg, jid, ''));
    const events = await run(msg);
    assert.equal(events.filter(event => event.name === 'messages.reaction').length, 0);
  }
  const poll = envelope({ pollUpdateMessage: {} }, false);
  assert.doesNotThrow(() => cleanMessage(poll, jid, ''));
});
