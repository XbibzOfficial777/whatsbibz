import type { WAMessageKey } from '../Types/index.js';
export interface MessageDeduper { seenOrRemember(key: WAMessageKey): Promise<boolean>; close(): Promise<void> }
/** Hashes the chat, participant, message id and fromMe flag, not content. */
export declare function messageDedupKey(key: WAMessageKey): string;
/** One process/instance per path. Atomic replacement is not exactly-once delivery. */
export declare function createFileMessageDeduper(options: { filePath: string; ttlMs?: number; maxEntries?: number; clock?: () => number }): Promise<MessageDeduper>;
