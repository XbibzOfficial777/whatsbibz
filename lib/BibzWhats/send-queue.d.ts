import type { WASocket } from '../index.js';
import type { AnyMessageContent, WAMessage } from '../Types/index.js';
export interface SendQueueStats { pending: number; active: number; paused: boolean; closed: boolean; sent: number; failed: number; retried: number }
export interface SendQueue {
  send(jid: string, content: AnyMessageContent, options?: Record<string, unknown>): Promise<WAMessage | undefined>;
  pause(): void; resume(): void; getStats(): SendQueueStats; close(): Promise<void>;
}
/** In-memory FIFO. Only 429 is retried; invalid delay metadata suppresses automatic retries. No exactly-once guarantee. */
export declare function createSendQueue(options: { getSocket: () => WASocket | null; maxPending?: number; intervalMs?: number; perChatIntervalMs?: number; maxAttempts?: number; retryBaseMs?: number; retryMaxMs?: number }): SendQueue;
