import type { WASocket } from '../index.js';
import type { WAMessage, WAMessageKey } from '../Types/index.js';
import { proto } from '../../WAProto/index.js';
export declare const STICKER_TOOLKIT_MAX_INPUT_BYTES: number;
export declare const STICKER_TOOLKIT_MAX_WEBP_BYTES: number;
export interface StickerMetadata { pack?: string; author?: string; emojis?: string[]; packId?: string }
export interface StickerWebpInfo { width: number; height: number; isAnimated: boolean; hasExif: boolean; alpha: boolean; chunks: Array<{ type: string; payload: Buffer }> }
export interface StickerConversionOptions extends StickerMetadata {
  animated?: boolean;
  /** Encoding limit for converted media; a ready WebP is not trimmed or duration-validated. */
  maxSeconds?: number;
  fps?: number; quality?: number; timeoutMs?: number;
  /** Trusted local executable paths; do not use values from chat messages. */
  ffmpegPath?: string; ffprobePath?: string;
}
export interface StickerConversionResult { data: Buffer; width: number; height: number; isAnimated: boolean }
/** Structural/header checks only; not a full pixel decoder or a WhatsApp compatibility guarantee. */
export declare function inspectStickerWebp(input: Buffer | Uint8Array): StickerWebpInfo;
export declare function addStickerExif(input: Buffer | Uint8Array, options?: StickerMetadata): Buffer;
/** Offline PNG/JPEG/GIF/MP4 to WebP. Requires FFmpeg + FFprobe except for ready WebP. */
export declare function convertToSticker(input: Buffer | Uint8Array, options?: StickerConversionOptions): Promise<StickerConversionResult>;
/** Build an experimental type-11 candidate; compatibility beyond one reported direct-chat display is unverified. */
export declare function buildStickerReactionPayload(jid: string, parentKey: WAMessageKey, stickerMessage: proto.Message.IStickerMessage): proto.Message;
/**
 * Recognizes valid-shaped type-11 annotation fields, not a proven native reaction.
 * For a message envelope, the parent chat must match; chatAliases are trusted,
 * operator-supplied equivalent addresses, never values taken from the message.
 * Raw protobuf messages have no envelope: callers must verify the chat and key.
 */
export declare function getStickerReaction(input: WAMessage | proto.IMessage, options?: { chatAliases?: readonly string[] }): { parentKey: proto.IMessageKey; stickerMessage: proto.Message.IStickerMessage } | null;
/**
 * Experimental candidate. One direct-chat recipient reported seeing a sticker
 * reaction; in an earlier self-chat test the server acknowledged it but the reaction was not displayed.
 * Compatibility across apps and chats remains unverified. Explicit one-time
 * upload and relay; no fallback, retry or batch sending.
 */
export declare function sendStickerReaction(sock: WASocket, jid: string, parentKey: WAMessageKey, sticker: Buffer | Uint8Array): Promise<WAMessage>;
/** A regular quoted sticker, not a native reaction. */
export declare function sendStickerReply(sock: WASocket, jid: string, quoted: WAMessage, sticker: Buffer | Uint8Array): Promise<WAMessage | undefined>;
