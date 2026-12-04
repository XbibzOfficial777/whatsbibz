/** Shared WebP parser and EXIF helpers; also re-exported through the sticker toolkit. */
import type { StickerMetadata, StickerWebpInfo } from '../BibzWhats/sticker-toolkit.js';
export declare const STICKER_TOOLKIT_MAX_WEBP_BYTES: number;
/** Structural/header checks only; not a full pixel decoder or a WhatsApp compatibility guarantee. */
export declare function inspectStickerWebp(input: Buffer | Uint8Array): StickerWebpInfo;
export declare function normalizeStickerMetadata(options?: StickerMetadata): {
    pack: string;
    author: string;
    emojis: string[];
    packId?: string;
};
export declare function addStickerExif(input: Buffer | Uint8Array, options?: StickerMetadata): Buffer;
