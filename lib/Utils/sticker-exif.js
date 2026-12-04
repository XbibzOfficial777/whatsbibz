/** Shared WebP parsing and WhatsApp sticker metadata (offline only). */
import { randomUUID } from 'node:crypto';

export const STICKER_TOOLKIT_MAX_WEBP_BYTES = 500 * 1024;
const bytes = (data) => Buffer.isBuffer(data) || data instanceof Uint8Array;
const error = (code, message, cause) => Object.assign(new Error(message, cause ? { cause } : undefined), { code });

function frameDimensions(type, payload) {
  if (type === 'VP8 ') {
    if (payload.length < 10 || !payload.subarray(3, 6).equals(Buffer.from([0x9d, 0x01, 0x2a]))) throw error('INVALID_WEBP', 'Invalid VP8 frame');
    return [payload.readUInt16LE(6) & 0x3fff, payload.readUInt16LE(8) & 0x3fff];
  }
  if (type === 'VP8L') {
    if (payload.length < 5 || payload[0] !== 0x2f) throw error('INVALID_WEBP', 'Invalid VP8L frame');
    const bits = payload.readUInt32LE(1);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  return null;
}

function inspectAnimationFrame(payload, canvasWidth, canvasHeight) {
  if (payload.length < 16) throw error('INVALID_WEBP', 'Invalid animation frame');
  const x = payload.readUIntLE(0, 3) * 2, y = payload.readUIntLE(3, 3) * 2;
  const width = payload.readUIntLE(6, 3) + 1, height = payload.readUIntLE(9, 3) + 1;
  if (x + width > canvasWidth || y + height > canvasHeight) throw error('INVALID_WEBP', 'Animation frame exceeds canvas');
  let pos = 16, foundImage = false;
  while (pos + 8 <= payload.length) {
    const type = payload.toString('ascii', pos, pos + 4), size = payload.readUInt32LE(pos + 4);
    const end = pos + 8 + size, padded = end + (size % 2);
    if (padded > payload.length) throw error('INVALID_WEBP', 'Truncated animation subchunk');
    if (type === 'VP8 ' || type === 'VP8L') {
      if (foundImage) throw error('INVALID_WEBP', 'Duplicate animation frame image');
      const [frameWidth, frameHeight] = frameDimensions(type, payload.subarray(pos + 8, end));
      if (frameWidth !== width || frameHeight !== height) throw error('INVALID_WEBP', 'Animation frame dimensions differ');
      foundImage = true;
    }
    pos = padded;
  }
  if (pos !== payload.length || !foundImage) throw error('INVALID_WEBP', 'Animation frame has no supported image');
}

/** Parse RIFF chunks; reject malformed, truncated or oversize data. */
export function inspectStickerWebp(input) {
  if (!bytes(input)) throw error('INVALID_WEBP', 'Sticker must be a WebP buffer');
  const data = Buffer.from(input);
  if (data.length < 20 || data.length > STICKER_TOOLKIT_MAX_WEBP_BYTES || data.toString('ascii', 0, 4) !== 'RIFF' ||
      data.toString('ascii', 8, 12) !== 'WEBP' || data.readUInt32LE(4) + 8 !== data.length) throw error('INVALID_WEBP', 'Invalid or oversized WebP');
  let pos = 12, width = 0, height = 0, hasExif = false, anim = false, alpha = false, picture = false;
  let hasCanvas = false, canvasFlags = 0, stillWidth = 0, stillHeight = 0;
  const chunks = [], animationFrames = [];
  while (pos + 8 <= data.length) {
    const type = data.toString('ascii', pos, pos + 4), size = data.readUInt32LE(pos + 4), end = pos + 8 + size, padded = end + (size % 2);
    if (padded > data.length) throw error('INVALID_WEBP', 'Truncated WebP chunk');
    const payload = data.subarray(pos + 8, end);
    chunks.push({ type, payload });
    if (type === 'VP8X') {
      if (size !== 10 || hasCanvas) throw error('INVALID_WEBP', 'Invalid or duplicate VP8X chunk');
      hasCanvas = true; canvasFlags = payload[0];
      width = payload.readUIntLE(4, 3) + 1; height = payload.readUIntLE(7, 3) + 1;
      alpha = !!(payload[0] & 0x10);
    } else if (type === 'VP8 ' || type === 'VP8L') {
      if (picture) throw error('INVALID_WEBP', 'Duplicate still-frame image');
      [stillWidth, stillHeight] = frameDimensions(type, payload);
      if (!width) { width = stillWidth; height = stillHeight; }
      if (type === 'VP8L') alpha ||= !!(payload.readUInt32LE(1) & 0x10000000);
      picture = true;
    } else if (type === 'ALPH') alpha = true;
    else if (type === 'EXIF') hasExif = true;
    else if (type === 'ANIM') { if (anim || size !== 6) throw error('INVALID_WEBP', 'Invalid animation'); anim = true; }
    else if (type === 'ANMF') animationFrames.push(payload);
    pos = padded;
  }
  if (pos !== data.length || !width || !height || width > 4096 || height > 4096) throw error('INVALID_WEBP', 'WebP has no supported canvas');
  const isAnimated = anim && animationFrames.length > 0;
  if (anim || animationFrames.length || (canvasFlags & 0x02)) {
    if (!hasCanvas || !(canvasFlags & 0x02) || !isAnimated || picture) throw error('INVALID_WEBP', 'Invalid animated WebP structure');
    for (const frame of animationFrames) inspectAnimationFrame(frame, width, height);
  } else if (!picture) throw error('INVALID_WEBP', 'WebP has no supported image');
  // Structural header checks are not full bitstream/pixel decoding.
  if (picture && hasCanvas && (stillWidth !== width || stillHeight !== height)) {
    throw error('INVALID_WEBP', 'WebP canvas and still-frame dimensions differ');
  }
  return { width, height, isAnimated, hasExif, alpha, chunks };
}

function chunk(type, data) {
  const header = Buffer.alloc(8); header.write(type, 0, 4, 'ascii'); header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

/** Validate metadata before any expensive media conversion or upload. */
export function normalizeStickerMetadata({ pack = '', author = '', emojis = [], packId } = {}) {
  if (typeof pack !== 'string' || typeof author !== 'string' || Buffer.byteLength(pack) > 128 || Buffer.byteLength(author) > 128 ||
      !Array.isArray(emojis) || emojis.length > 8 || emojis.some((e) => typeof e !== 'string' || Buffer.byteLength(e) > 32) ||
      (packId != null && (typeof packId !== 'string' || Buffer.byteLength(packId) > 128))) throw new TypeError('Invalid sticker metadata');
  return { pack, author, emojis: [...emojis], packId };
}

/** Add or replace WhatsApp sticker EXIF; compatibility depends on the client. */
export function addStickerExif(input, options = {}) {
  const { pack, author, emojis, packId } = normalizeStickerMetadata(options);
  const info = inspectStickerWebp(input);
  const body = Buffer.from(JSON.stringify({ 'sticker-pack-id': packId || randomUUID(), 'sticker-pack-name': pack,
    'sticker-pack-publisher': author, emojis }), 'utf8');
  const tiff = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x41, 0x57, 7, 0, 0, 0, 0, 0, 0x16, 0, 0, 0]);
  tiff.writeUInt32LE(body.length, 14);
  let extended = false;
  const parts = [];
  for (const item of info.chunks) {
    if (item.type === 'EXIF') continue;
    if (item.type === 'VP8X') {
      if (extended) throw error('INVALID_WEBP', 'Duplicate VP8X chunk');
      extended = true;
      const header = Buffer.from(item.payload); header[0] |= 0x08;
      parts.push(chunk('VP8X', header));
    } else parts.push(chunk(item.type, item.payload));
  }
  if (!extended) {
    const header = Buffer.alloc(10); header[0] = 0x08 | (info.alpha ? 0x10 : 0);
    header.writeUIntLE(info.width - 1, 4, 3); header.writeUIntLE(info.height - 1, 7, 3);
    parts.unshift(chunk('VP8X', header));
  }
  parts.push(chunk('EXIF', Buffer.concat([tiff, body])));
  const payload = Buffer.concat([Buffer.from('WEBP'), ...parts]);
  const riff = Buffer.alloc(8); riff.write('RIFF'); riff.writeUInt32LE(payload.length, 4);
  const result = Buffer.concat([riff, payload]);
  if (result.length > STICKER_TOOLKIT_MAX_WEBP_BYTES) throw error('STICKER_TOO_LARGE', 'WebP and sticker metadata exceed 500 KiB');
  inspectStickerWebp(result);
  return result;
}
