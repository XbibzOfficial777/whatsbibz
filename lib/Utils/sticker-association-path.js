/**
 * Internal, conservative inspection of a sticker within protobuf Message
 * wrappers. This examines field shape only; it does not establish that a
 * sticker annotation is a native chat reaction.
 */
const WRAPPERS = new Set([
  'deviceSentMessage', 'associatedChildMessage', 'audioStickerMessage',
  'ephemeralMessage', 'documentWithCaptionMessage', 'lottieStickerMessage',
]);
const SIDECARS = new Set([
  'messageContextInfo', 'senderKeyDistributionMessage', 'fastRatchetKeySenderKeyDistributionMessage',
]);

export function inspectStickerAssociationPath(message, { allowDeviceSent = true } = {}) {
  let current = message, association = null, hasAssociation = false;
  for (let i = 0; i < 8 && current && typeof current === 'object' && !Array.isArray(current); i++) {
    const innerAssociation = current.messageContextInfo?.messageAssociation;
    if (innerAssociation != null) {
      association = innerAssociation; // The context closest to the sticker wins.
      hasAssociation = true;
    }
    // Protobuf fields are optional, not a oneof. Never guess which of two
    // populated content branches an association belongs to.
    const contentKeys = Object.keys(current).filter(key => !SIDECARS.has(key) && current[key] != null);
    if (contentKeys.length !== 1) return null;
    const field = contentKeys[0];
    if (field === 'stickerMessage') {
      const sticker = current[field];
      return sticker && typeof sticker === 'object' && !Array.isArray(sticker)
        ? { association, hasAssociation, sticker } : null;
    }
    if (!WRAPPERS.has(field) || (field === 'deviceSentMessage' && !allowDeviceSent)) return null;
    current = current[field]?.message;
  }
  return null;
}
