// Seeded structural/property tests with synthetic WebP and metadata; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { addStickerExif, inspectStickerWebp, STICKER_TOOLKIT_MAX_WEBP_BYTES } from '../lib/Utils/sticker-exif.js';
import { convertToSticker, sendStickerReaction } from '../lib/BibzWhats/sticker-toolkit.js';

const original = readFileSync(new URL('./fixtures/sticker-red.webp', import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
function seeded(seed) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return state / 0x100000000; };
}
function rawChunks(data) {
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.toString('ascii', 8, 12), 'WEBP');
  assert.equal(data.readUInt32LE(4) + 8, data.length);
  const parts = [];
  for (let pos = 12; pos < data.length;) {
    assert.ok(pos + 8 <= data.length);
    const type = data.toString('ascii', pos, pos + 4), size = data.readUInt32LE(pos + 4);
    const end = pos + 8 + size, padded = end + (size % 2);
    assert.ok(padded <= data.length);
    parts.push({ type, pos, size, payload: data.subarray(pos + 8, end), full: data.subarray(pos, padded) });
    pos = padded;
  }
  return parts;
}
function parseExif(data) {
  const exifs = rawChunks(data).filter(chunk => chunk.type === 'EXIF');
  assert.equal(exifs.length, 1);
  const payload = exifs[0].payload;
  assert.equal(payload.subarray(0, 4).toString('hex'), '49492a00');
  const length = payload.readUInt32LE(14), offset = payload.readUInt32LE(18);
  assert.equal(offset, 22);
  assert.equal(offset + length, payload.length);
  return JSON.parse(payload.subarray(offset, offset + length).toString('utf8'));
}
function makeChunk(name, payload) {
  const header = Buffer.alloc(8); header.write(name, 0, 4, 'ascii'); header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload, payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}
function appendChunk(data, name, payload) {
  const copy = Buffer.concat([data, makeChunk(name, payload)]);
  copy.writeUInt32LE(copy.length - 8, 4);
  return copy;
}
function rebuild(chunks) {
  const payload = Buffer.concat([Buffer.from('WEBP'), ...chunks]);
  const header = Buffer.alloc(8); header.write('RIFF'); header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}
function encodeSyntheticWebp(t, animated) {
  const encoded = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-filter_threads', '1',
    '-f', 'lavfi', '-i', 'testsrc2=size=128x96:rate=6', '-vf', 'scale=512:512,format=rgba,colorchannelmixer=aa=0.5',
    ...(animated ? ['-t', '1', '-c:v', 'libwebp_anim', '-loop', '0'] : ['-frames:v', '1', '-c:v', 'libwebp', '-lossless', '1']),
    '-f', 'webp', 'pipe:1'], { maxBuffer: 5 * 1024 * 1024, timeout: 20_000 });
  if (encoded.status !== 0) {
    if (process.env.REQUIRE_FFMPEG === '1') assert.fail(`required FFmpeg synthetic WebP encode failed: ${encoded.error?.message || encoded.stderr?.toString().slice(0, 300)}`);
    t.skip('requires ffmpeg with libwebp and libwebp_anim');
    return null;
  }
  return encoded.stdout;
}

test('256 seeded EXIF metadata cases preserve pixels, Unicode, chunk alignment and idempotent replacement', () => {
  const rand = seeded(0x57454250), alphabet = ['a', 'Z', '7', 'é', '界', '😊', '"', '\\'];
  const makeText = length => Array.from({ length }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
  const beforeHash = hash(original);
  const originalFrame = rawChunks(original).find(chunk => chunk.type === 'VP8 ').payload;
  for (let index = 0; index < 256; index++) {
    const metadata = { pack: makeText(index % 17), author: makeText((index * 3) % 19),
      emojis: Array.from({ length: index % 5 }, (_, n) => ['😊', '🎧', '🌟', '🟦'][n % 4]), packId: `synthetic-pack-${index}` };
    const tagged = addStickerExif(original, metadata);
    const chunks = rawChunks(tagged);
    assert.equal(chunks.filter(chunk => chunk.type === 'VP8X').length, 1);
    assert.ok(chunks.find(chunk => chunk.type === 'VP8X').payload[0] & 0x08);
    assert.equal(hash(chunks.find(chunk => chunk.type === 'VP8 ').payload), hash(originalFrame));
    assert.deepEqual(parseExif(tagged), { 'sticker-pack-id': metadata.packId, 'sticker-pack-name': metadata.pack,
      'sticker-pack-publisher': metadata.author, emojis: metadata.emojis });
    assert.deepEqual(addStickerExif(tagged, metadata), tagged, 'fixed metadata replaces idempotently');
    const info = inspectStickerWebp(tagged);
    assert.deepEqual([info.width, info.height, info.hasExif, info.isAnimated], [512, 512, true, false]);
    assert.ok(tagged.length <= STICKER_TOOLKIT_MAX_WEBP_BYTES);
  }
  assert.equal(hash(original), beforeHash, 'input bytes are never mutated');
});

test('UTF-8 byte boundaries and emoji limits are enforced, not JavaScript character counts', () => {
  const boundary = '界'.repeat(42) + 'ab';
  assert.equal(Buffer.byteLength(boundary), 128);
  const tagged = addStickerExif(original, { pack: boundary, author: boundary, emojis: Array(8).fill('😊'.repeat(8)), packId: boundary });
  const metadata = parseExif(tagged);
  assert.equal(metadata['sticker-pack-name'], boundary);
  assert.equal(metadata['sticker-pack-publisher'], boundary);
  assert.equal(metadata.emojis.length, 8);
  for (const invalid of [
    { pack: boundary + 'a' }, { author: '界'.repeat(43) }, { packId: boundary + 'a' },
    { emojis: Array(9).fill('😊') }, { emojis: ['😊'.repeat(9)] }, { emojis: '😊' }, { pack: 12 },
  ]) assert.throws(() => addStickerExif(original, invalid), TypeError);
});

test('lossless transparent VP8L keeps decoded RGBA pixels after EXIF insertion', { timeout: 30_000 }, (t) => {
  const input = encodeSyntheticWebp(t, false);
  if (!input) return;
  const before = inspectStickerWebp(input);
  assert.deepEqual([before.width, before.height, before.alpha, before.isAnimated], [512, 512, true, false]);
  assert.ok(rawChunks(input).some(part => part.type === 'VP8L'));
  const tagged = addStickerExif(input, { pack: 'Lossless', author: 'Synthetic', packId: 'fixed' });
  const after = inspectStickerWebp(tagged);
  assert.deepEqual([after.width, after.height, after.alpha, after.hasExif], [512, 512, true, true]);
  const decode = data => {
    const output = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
      '-frames:v', '1', '-pix_fmt', 'rgba', '-threads', '1', '-f', 'rawvideo', 'pipe:1'],
    { input: data, maxBuffer: 2 * 1024 * 1024, timeout: 20_000 });
    assert.equal(output.status, 0, 'independent FFmpeg must decode the synthetic still');
    assert.equal(output.stdout.length, 512 * 512 * 4);
    return hash(output.stdout);
  };
  assert.equal(decode(tagged), decode(input));
});

test('optional Pillow decoder independently verifies still and animated frames after EXIF', { timeout: 30_000 }, (t) => {
  const python = spawnSync('python3', ['-c', 'from PIL import Image, features; assert features.check("webp")'], { timeout: 5000 });
  if (python.status !== 0) {
    if (process.env.REQUIRE_PILLOW_WEBP === '1') assert.fail('Python Pillow with WebP support is required');
    t.skip('requires Python Pillow with WebP support');
    return;
  }
  const lossless = encodeSyntheticWebp(t, false);
  if (!lossless) return;
  const animated = encodeSyntheticWebp(t, true);
  if (!animated) return;
  const script = [
    'import sys,io,json,hashlib',
    'from PIL import Image',
    'im=Image.open(io.BytesIO(sys.stdin.buffer.read()))',
    'digest=hashlib.sha256(); durations=[]',
    'for n in range(getattr(im,"n_frames",1)):',
    ' im.seek(n); digest.update(im.convert("RGBA").tobytes()); durations.append(im.info.get("duration"))',
    'print(json.dumps({"size":im.size,"frames":len(durations),"durations":durations,"pixels":digest.hexdigest()}))',
  ].join('\n');
  const decode = data => {
    const result = spawnSync('python3', ['-c', script], { input: data, encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15_000 });
    assert.equal(result.status, 0, `Pillow decode failed: ${result.error?.message || result.stderr?.slice(0, 300)}`);
    return JSON.parse(result.stdout);
  };
  for (const [input, frameCount] of [[original, 1], [lossless, 1], [animated, 6]]) {
    const before = decode(input);
    const after = decode(addStickerExif(input, { pack: 'Synthetic', author: 'Synthetic', packId: 'fixed' }));
    assert.deepEqual(before.size, [512, 512]);
    assert.equal(before.frames, frameCount);
    assert.deepEqual(after, before, 'all composited RGBA frame pixels and frame durations remain identical');
  }
});

test('ready animated WebP is unchanged; maxSeconds is an encoding option, not a passthrough duration check', { timeout: 30_000 }, async (t) => {
  const input = encodeSyntheticWebp(t, true);
  if (!input) return;
  const first = rawChunks(input).find(part => part.type === 'ANMF');
  assert.ok(first);
  input.writeUIntLE(6000, first.pos + 8 + 12, 3); // synthetic frame header already exceeds five seconds
  assert.equal(inspectStickerWebp(input).isAnimated, true);
  const result = await convertToSticker(input, { maxSeconds: 1 });
  assert.equal(result.isAnimated, true);
  assert.deepEqual(result.data, input, 'a valid prepared WebP is not silently re-encoded or retimed');
});

test('all 550 truncations and forged chunk sizes reject without RangeError', () => {
  for (let length = 0; length < original.length; length++) {
    const truncated = Buffer.from(original.subarray(0, length));
    assert.throws(() => inspectStickerWebp(truncated), { code: 'INVALID_WEBP' }, `truncation ${length}`);
    if (length >= 12) {
      truncated.writeUInt32LE(length - 8, 4);
      assert.throws(() => inspectStickerWebp(truncated), { code: 'INVALID_WEBP' }, `adjusted RIFF size ${length}`);
    }
  }
  for (const size of [0, 1, 5, original.length, 0xffffffff]) {
    const altered = Buffer.from(original);
    altered.writeUInt32LE(size, 16);
    assert.throws(() => inspectStickerWebp(altered), { code: 'INVALID_WEBP' }, `VP8 size ${size}`);
  }
});

test('EXIF overhead is included exactly at the 500 KiB boundary', () => {
  const metadata = { pack: 'Boundary', author: 'Created By Lib WhatsBibz Dev', packId: 'fixed' };
  const extra = addStickerExif(original, metadata).length - original.length;
  let padding = STICKER_TOOLKIT_MAX_WEBP_BYTES - extra - original.length - 8;
  if (padding % 2) padding--;
  const fits = appendChunk(original, 'JUNK', Buffer.alloc(padding));
  const result = addStickerExif(fits, metadata);
  assert.ok(result.length <= STICKER_TOOLKIT_MAX_WEBP_BYTES);
  assert.ok(result.length >= STICKER_TOOLKIT_MAX_WEBP_BYTES - 1);
  const tooLarge = appendChunk(original, 'JUNK', Buffer.alloc(padding + 2));
  assert.throws(() => addStickerExif(tooLarge, metadata), { code: 'STICKER_TOO_LARGE' });
});

test('conflicting VP8X headers and mismatched still-frame dimensions fail before mock upload', async () => {
  const tagged = addStickerExif(original, { packId: 'synthetic' });
  const vp8x = rawChunks(tagged).find(chunk => chunk.type === 'VP8X');
  const duplicate = Buffer.concat([tagged.subarray(0, 12), vp8x.full, tagged.subarray(12)]);
  duplicate.writeUInt32LE(duplicate.length - 8, 4);
  const inconsistent = Buffer.from(tagged);
  const frame = rawChunks(inconsistent).find(chunk => chunk.type === 'VP8 ');
  inconsistent.writeUInt16LE(1, frame.pos + 8 + 6); // bitstream header says 1x512; canvas claims 512x512
  const probed = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', 'pipe:0'],
    { input: inconsistent, encoding: 'utf8', timeout: 5000 });
  if (probed.status === 0) assert.equal(probed.stdout.trim(), '1,512', 'independent FFprobe reads the frame header');
  for (const value of [duplicate, inconsistent]) assert.throws(() => inspectStickerWebp(value), { code: 'INVALID_WEBP' });
  let uploads = 0, relays = 0;
  const sock = { user: { id: '1@s.whatsapp.net' }, async waUploadToServer() { uploads++; }, async relayMessage() { relays++; } };
  const jid = '1@s.whatsapp.net', parent = { remoteJid: jid, id: 'synthetic', fromMe: true };
  for (const value of [duplicate, inconsistent]) await assert.rejects(sendStickerReaction(sock, jid, parent, value), { code: 'INVALID_WEBP' });
  assert.deepEqual([uploads, relays], [0, 0]);
});

test('animated WebP requires real bounded frame subchunks rather than only ANMF markers', { timeout: 30_000 }, async (t) => {
  const encoded = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'testsrc2=size=96x64:rate=6', '-t', '1', '-vf', 'scale=512:512', '-an',
    '-c:v', 'libwebp_anim', '-loop', '0', '-f', 'webp', 'pipe:1'], { maxBuffer: 2 * 1024 * 1024, timeout: 20_000 });
  if (encoded.status !== 0) {
    if (process.env.REQUIRE_FFMPEG === '1') assert.fail('FFmpeg animation encoder is required');
    t.skip('requires ffmpeg with libwebp_anim');
    return;
  }
  const valid = encoded.stdout;
  assert.equal(inspectStickerWebp(valid).isAnimated, true);
  const tagged = addStickerExif(valid, { packId: 'synthetic-animation' });
  assert.deepEqual([inspectStickerWebp(tagged).width, inspectStickerWebp(tagged).height, inspectStickerWebp(tagged).isAnimated], [512, 512, true]);
  const chunks = rawChunks(valid), first = chunks.find(chunk => chunk.type === 'ANMF');
  assert.ok(first && first.payload.length > 24);
  let imageChunk;
  for (let pos = 16; pos + 8 <= first.payload.length;) {
    const type = first.payload.toString('ascii', pos, pos + 4), length = first.payload.readUInt32LE(pos + 4);
    if (type === 'VP8 ' || type === 'VP8L') imageChunk = first.payload.subarray(pos, pos + 8 + length + length % 2);
    pos += 8 + length + length % 2;
  }
  assert.ok(imageChunk);
  const replaceFirst = payload => rebuild(chunks.map(chunk => chunk === first ? makeChunk('ANMF', payload) : chunk.full));
  const withoutFrameData = replaceFirst(first.payload.subarray(0, 16));
  const malformedChildSize = Buffer.from(valid);
  malformedChildSize.writeUInt32LE(0xffffffff, first.pos + 8 + 16 + 4);
  const outsideCanvas = Buffer.from(valid);
  outsideCanvas.writeUIntLE(256, first.pos + 8, 3); // x = 512, frame no longer fits
  const inconsistentFrame = Buffer.from(valid);
  inconsistentFrame.writeUIntLE(first.payload.readUIntLE(6, 3) - 1, first.pos + 8 + 6, 3);
  const disabledAnimation = Buffer.from(valid);
  const canvas = chunks.find(chunk => chunk.type === 'VP8X');
  disabledAnimation[canvas.pos + 8] &= ~0x02;
  const withoutControl = rebuild(chunks.filter(chunk => chunk.type !== 'ANIM').map(chunk => chunk.full));
  const withoutFrames = rebuild(chunks.filter(chunk => chunk.type !== 'ANMF').map(chunk => chunk.full));
  const duplicateControl = appendChunk(valid, 'ANIM', Buffer.alloc(6));
  const duplicateImage = replaceFirst(Buffer.concat([first.payload, imageChunk]));
  const trailingFrameData = replaceFirst(Buffer.concat([first.payload, Buffer.from([1])]));
  const mixedStill = rebuild([...chunks.map(chunk => chunk.full), rawChunks(original).find(chunk => chunk.type === 'VP8 ').full]);
  const unknownFrameChunk = replaceFirst(Buffer.concat([first.payload, makeChunk('JUNK', Buffer.from([1, 2, 3]))]));
  assert.equal(inspectStickerWebp(unknownFrameChunk).isAnimated, true, 'unknown frame chunks remain permitted');
  const unknownAfterExif = addStickerExif(unknownFrameChunk, { packId: 'synthetic-unknown' });
  assert.deepEqual(rawChunks(unknownAfterExif).find(chunk => chunk.type === 'ANMF').payload,
    rawChunks(unknownFrameChunk).find(chunk => chunk.type === 'ANMF').payload, 'unknown chunks are preserved');
  const badCases = [
    ['empty frame', withoutFrameData], ['truncated nested chunk', malformedChildSize], ['outside canvas', outsideCanvas],
    ['frame/header mismatch', inconsistentFrame], ['missing flag', disabledAnimation], ['missing control', withoutControl],
    ['missing frames', withoutFrames], ['duplicate control', duplicateControl], ['duplicate image', duplicateImage],
    ['trailing frame data', trailingFrameData], ['mixed still and animation', mixedStill],
  ];
  for (const [name, bad] of badCases) assert.throws(() => inspectStickerWebp(bad), { code: 'INVALID_WEBP' }, name);
  let uploads = 0, relays = 0;
  const sock = { user: { id: '1@s.whatsapp.net' }, async waUploadToServer() { uploads++; }, async relayMessage() { relays++; } };
  const jid = '1@s.whatsapp.net';
  for (const [name, bad] of badCases) {
    await assert.rejects(sendStickerReaction(sock, jid, { remoteJid: jid, id: 'synthetic', fromMe: true }, bad), { code: 'INVALID_WEBP' }, name);
  }
  assert.deepEqual([uploads, relays], [0, 0]);
});
