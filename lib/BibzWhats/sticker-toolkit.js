/** Local WebP sticker tools and experimental sticker annotations. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Long from 'long';
import { proto } from '../../WAProto/index.js';
import { generateWAMessageFromContent, prepareWAMessageMedia } from '../Utils/messages.js';
import { inspectStickerAssociationPath } from '../Utils/sticker-association-path.js';
import { inspectStickerWebp, addStickerExif, normalizeStickerMetadata, STICKER_TOOLKIT_MAX_WEBP_BYTES } from '../Utils/sticker-exif.js';
export { inspectStickerWebp, addStickerExif, STICKER_TOOLKIT_MAX_WEBP_BYTES };

export const STICKER_TOOLKIT_MAX_INPUT_BYTES = 20 * 1024 * 1024;
const bytes = (data) => Buffer.isBuffer(data) || data instanceof Uint8Array;
const error = (code, message, cause) => Object.assign(new Error(message, cause ? { cause } : undefined), { code });

function run(binary, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = Buffer.alloc(0), finished = false;
    const finish = (err, value) => { if (finished) return; finished = true; clearTimeout(timer); err ? reject(err) : resolve(value); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(error('FFMPEG_TIMEOUT', 'Media conversion timed out')); }, timeoutMs);
    child.stdout.on('data', (part) => {
      if (output.length + part.length > 128 * 1024) { child.kill('SIGKILL'); finish(error('FFMPEG_FAILED', 'Media process produced excessive output')); }
      else output = Buffer.concat([output, part]);
    });
    child.stderr.resume(); // do not expose local temp paths or media content
    child.once('error', (cause) => finish(error(cause?.code === 'ENOENT' ? 'FFMPEG_NOT_FOUND' : 'FFMPEG_FAILED', 'Cannot start media converter', cause)));
    child.once('close', (code) => code === 0 ? finish(null, output.toString('utf8')) : finish(error('FFMPEG_FAILED', 'Media conversion failed')));
  });
}

function inputFormat(input) {
  if (input.length >= 8 && input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { args: ['-f', 'png_pipe'], animated: false };
  if (input.length >= 3 && input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) return { args: ['-f', 'jpeg_pipe'], animated: false };
  if (input.length >= 6 && /^GIF8[79]a$/.test(input.toString('ascii', 0, 6))) return { args: ['-f', 'gif'], animated: true };
  if (input.length >= 12 && input.toString('ascii', 4, 8) === 'ftyp') return { args: ['-f', 'mov', '-enable_drefs', '0'], animated: true };
  throw error('UNSUPPORTED_MEDIA', 'Use a PNG, JPEG, GIF or MP4/MOV buffer');
}

/** Convert one local Buffer to a 512x512 WebP. Never fetches URLs. */
export async function convertToSticker(input, { animated, maxSeconds = 5, fps = 12, quality = 70, timeoutMs = 30_000,
  ffmpegPath = 'ffmpeg', ffprobePath = 'ffprobe', pack, author, emojis, packId } = {}) {
  if (!bytes(input) || !input.byteLength || input.byteLength > STICKER_TOOLKIT_MAX_INPUT_BYTES) throw error('INVALID_MEDIA', 'Provide media within the 20 MiB limit');
  if ((animated != null && typeof animated !== 'boolean') || !Number.isFinite(maxSeconds) || maxSeconds <= 0 || maxSeconds > 5 ||
      !Number.isInteger(fps) || fps < 1 || fps > 15 || !Number.isInteger(quality) || quality < 1 || quality > 100 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000 || typeof ffmpegPath !== 'string' || !ffmpegPath || typeof ffprobePath !== 'string' || !ffprobePath) throw new TypeError('Invalid sticker conversion options');
  const explicitMetadata = [pack, author, emojis, packId].some((value) => value != null);
  const stickerMetadata = explicitMetadata ? normalizeStickerMetadata({ pack, author, emojis, packId }) : undefined;
  const data = Buffer.from(input);
  // Prepared WebP remains unchanged unless metadata was explicitly requested.
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    const raw = inspectStickerWebp(data);
    if (raw.width !== 512 || raw.height !== 512) throw error('INVALID_WEBP', 'Prepared WebP must be 512x512');
    if (animated != null && raw.isAnimated !== animated) throw error('INVALID_WEBP', 'Prepared WebP animation does not match the requested mode');
    const result = explicitMetadata ? addStickerExif(data, stickerMetadata) : data;
    return { data: result, width: 512, height: 512, isAnimated: raw.isAnimated };
  }
  const format = inputFormat(data);
  const isAnimated = animated ?? format.animated;
  const dir = await mkdtemp(path.join(tmpdir(), 'whatsbibz-sticker-'));
  try {
    await chmod(dir, 0o700);
    const file = path.join(dir, 'input'), out = path.join(dir, 'output.webp');
    await writeFile(file, data, { mode: 0o600, flag: 'wx' });
    const probeText = await run(ffprobePath, ['-v', 'error', '-protocol_whitelist', 'file,pipe', ...format.args,
      '-i', file, '-show_entries', 'stream=codec_type,width,height', '-of', 'json'], timeoutMs);
    let metadata;
    try { metadata = JSON.parse(probeText); } catch { throw error('INVALID_MEDIA', 'Invalid media metadata'); }
    const video = metadata.streams?.find((s) => s.codec_type === 'video');
    if (!video || !Number.isInteger(video.width) || !Number.isInteger(video.height) || video.width < 1 || video.height < 1 || video.width > 4096 || video.height > 4096) throw error('INVALID_MEDIA', 'Unsupported media dimensions');
    const filter = `${isAnimated ? `fps=${fps},` : ''}scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba`;
    const common = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-max_alloc', '67108864', '-threads', '2',
      '-protocol_whitelist', 'file,pipe', ...format.args, '-i', file, '-an', '-vf', filter];
    let result;
    for (const q of [...new Set([quality, Math.min(quality, 50), Math.min(quality, 30)])]) {
      const encoding = isAnimated ? ['-t', String(maxSeconds), '-c:v', 'libwebp_anim', '-loop', '0'] : ['-frames:v', '1', '-c:v', 'libwebp'];
      await run(ffmpegPath, [...common, ...encoding, '-q:v', String(q), '-fs', String(2 * 1024 * 1024), '-y', out], timeoutMs);
      const size = (await stat(out)).size;
      if (size > STICKER_TOOLKIT_MAX_WEBP_BYTES || !size) continue;
      try {
        const candidate = await readFile(out);
        const info = inspectStickerWebp(candidate);
        if (info.width !== 512 || info.height !== 512) throw error('INVALID_WEBP', 'Unexpected converted dimensions');
        result = explicitMetadata ? addStickerExif(candidate, stickerMetadata) : candidate;
        break;
      } catch (cause) {
        if (cause?.code !== 'STICKER_TOO_LARGE' && cause?.code !== 'INVALID_WEBP') throw cause;
        result = null;
      }
    }
    if (!result) throw error('STICKER_TOO_LARGE', 'Could not produce a valid WebP and metadata within 500 KiB');
    const info = inspectStickerWebp(result);
    return { data: result, width: 512, height: 512, isAnimated: info.isAnimated };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const isValidChatJid = (jid) => typeof jid === 'string' && !!jid && jid.length <= 512 &&
  !/[\s\x00-\x1f\x7f]/.test(jid) && /^[^@]+@(s\.whatsapp\.net|c\.us|lid|hosted|hosted\.lid|g\.us)$/.test(jid);

function validateParent(jid, key) {
  if (typeof jid !== 'string' || !jid || jid.length > 512 || !key || typeof key !== 'object' || Array.isArray(key) ||
      key.remoteJid !== jid || typeof key.id !== 'string' || !key.id || key.id.length > 512 || /[\s\x00-\x1f\x7f]/.test(key.id) ||
      !Object.hasOwn(key, 'fromMe') || typeof key.fromMe !== 'boolean') throw new TypeError('Parent key must belong to the same chat and include id and fromMe');
  // Reject controls/whitespace anywhere, including a trailing newline that
  // JavaScript's `$` anchor could otherwise accept before the final newline.
  if (!isValidChatJid(jid)) throw new TypeError('Use a direct or group chat for sticker reactions and replies');
  if (key.participant != null && (typeof key.participant !== 'string' || !key.participant || key.participant.length > 512 ||
      /[\s\x00-\x1f\x7f]/.test(key.participant) || !/^[^@]+@(s\.whatsapp\.net|c\.us|lid|hosted|hosted\.lid)$/.test(key.participant))) {
    throw new TypeError('Invalid parent participant');
  }
  if (jid.endsWith('@g.us') && !key.fromMe && !key.participant) throw new TypeError('Incoming group parent needs a participant');
  return { remoteJid: jid, id: key.id, fromMe: key.fromMe, ...(key.participant ? { participant: key.participant } : {}) };
}

/** Build a type-11 annotation candidate; compatibility beyond one observed direct chat is unverified. */
export function buildStickerReactionPayload(jid, parentKey, stickerMessage) {
  const parent = validateParent(jid, parentKey);
  const rawLength = stickerMessage?.fileLength;
  const length = Long.isLong(rawLength) ? rawLength.toNumber()
    : typeof rawLength === 'number' ? rawLength
      : typeof rawLength === 'string' && rawLength.length <= 16 && /^[0-9]+$/.test(rawLength) ? Number(rawLength) : NaN;
  if (!stickerMessage || typeof stickerMessage.url !== 'string' || !stickerMessage.url || stickerMessage.url.length > 4096 ||
      typeof stickerMessage.directPath !== 'string' || !stickerMessage.directPath || stickerMessage.directPath.length > 4096 ||
      !bytes(stickerMessage.mediaKey) || stickerMessage.mediaKey.length !== 32 ||
      !bytes(stickerMessage.fileSha256) || stickerMessage.fileSha256.length !== 32 || !bytes(stickerMessage.fileEncSha256) || stickerMessage.fileEncSha256.length !== 32 ||
      !Number.isSafeInteger(length) || length < 1 || length > STICKER_TOOLKIT_MAX_WEBP_BYTES) throw new TypeError('A freshly prepared complete StickerMessage is required');
  const converted = proto.Message.StickerMessage.fromObject(stickerMessage);
  return proto.Message.fromObject({ stickerMessage: converted, messageContextInfo: {
    messageSecret: randomBytes(32), messageAssociation: { associationType: proto.MessageAssociation.AssociationType.STICKER_ANNOTATION, parentMessageKey: parent },
  } });
}

/** Inspect type-11 annotation fields, not a proven native reaction. */
export function getStickerReaction(input, options = {}) {
  const isEnvelope = !!input?.key;
  const path = inspectStickerAssociationPath(isEnvelope ? input.message : input);
  const association = path?.association, parent = association?.parentMessageKey;
  const type = association?.associationType;
  if ((type !== proto.MessageAssociation.AssociationType.STICKER_ANNOTATION && type !== '11') ||
      !parent || !path?.sticker) return null;
  try { validateParent(parent.remoteJid, parent); } catch { return null; }
  // A raw protobuf Message has no trustworthy envelope/chat context. For a
  // WebMessageInfo, fail closed on a different chat unless the *operator* has
  // explicitly supplied both addresses as trusted aliases. Never infer PN/LID
  // identity from similar digits or from the incoming message itself.
  if (isEnvelope) {
    const actualChat = input.key?.remoteJid, aliases = options?.chatAliases;
    if (!isValidChatJid(actualChat)) return null;
    if (aliases != null && (!Array.isArray(aliases) || aliases.length > 8 || aliases.some(jid => !isValidChatJid(jid)))) return null;
    if (actualChat !== parent.remoteJid) {
      // Group IDs are not PN/LID aliases; never equate distinct groups or a
      // group with a direct chat, even if misconfigured in the alias list.
      if (actualChat.endsWith('@g.us') || parent.remoteJid.endsWith('@g.us')) return null;
      if (!(aliases?.includes(actualChat) && aliases.includes(parent.remoteJid))) return null;
    }
  }
  return { parentKey: parent, stickerMessage: path.sticker };
}

/**
 * Explicit type-11 candidate: one recipient reported seeing it as a sticker
 * reaction in an authorized direct chat; an earlier self-chat test did not
 * display it. Other versions, chats, and protocol compatibility remain unverified.
 * No fallback, resend, or automatic burst is performed.
 */
export async function sendStickerReaction(sock, jid, parentKey, sticker) {
  validateParent(jid, parentKey);
  const info = inspectStickerWebp(sticker);
  if (info.width !== 512 || info.height !== 512) throw error('INVALID_WEBP', 'Sticker must be 512x512');
  if (typeof sock?.waUploadToServer !== 'function' || typeof sock?.relayMessage !== 'function' || !sock?.user?.id) throw new TypeError('An authenticated socket with upload and relay is required');
  const prepared = await prepareWAMessageMedia({ sticker: Buffer.from(sticker), mimetype: 'image/webp', width: 512, height: 512, isAnimated: info.isAnimated },
    { upload: sock.waUploadToServer, jid });
  const content = buildStickerReactionPayload(jid, parentKey, prepared.stickerMessage);
  const message = generateWAMessageFromContent(jid, content, { userJid: sock.user.id });
  await sock.relayMessage(jid, message.message, { messageId: message.key.id });
  return message;
}

/** Send a regular quoted sticker reply, distinct from the experimental reaction. */
export async function sendStickerReply(sock, jid, quoted, sticker) {
  validateParent(jid, quoted?.key);
  if (!quoted?.message || typeof sock?.sendMessage !== 'function') throw new TypeError('A quoted message and sendMessage socket are required');
  const info = inspectStickerWebp(sticker);
  if (info.width !== 512 || info.height !== 512) throw error('INVALID_WEBP', 'Sticker must be 512x512');
  return sock.sendMessage(jid, { sticker: Buffer.from(sticker), mimetype: 'image/webp', width: 512, height: 512, isAnimated: info.isAnimated }, { quoted });
}
