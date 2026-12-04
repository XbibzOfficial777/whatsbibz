import type { BibzWhatsClient } from './client.js';

export interface ActivityCounts {
  messages: number;
  commands: number;
  warnings: number;
  errors: number;
}
export interface ActivityLogSnapshot extends ActivityCounts {
  pending: ActivityCounts;
  blocked: boolean;
  failed: boolean;
  stopped: boolean;
}
export interface ActivityLogStream {
  write(chunk: string): boolean | void;
  on?(event: string, listener: (...args: any[]) => void): unknown;
  once?(event: string, listener: (...args: any[]) => void): unknown;
  off?(event: string, listener: (...args: any[]) => void): unknown;
  removeListener?(event: string, listener: (...args: any[]) => void): unknown;
}
export interface ActivityLogOptions {
  /** Event aggregation window, 50–60000 ms; default 1000 ms. */
  intervalMs?: number;
  /** Count own notify messages as well; default false. */
  includeOwn?: boolean;
  /** Destination for compact lines; defaults to stderr. Treat custom sinks as trusted. */
  stream?: ActivityLogStream;
}
export interface BotActivityLogger {
  /** Count one detected command without retaining its name, arguments or payload. */
  recordCommand(): void;
  recordWarning(): void;
  recordError(): void;
  /** Attempt to print pending counts. No write is made while the sink is backpressured. */
  flush(): boolean;
  getSnapshot(): ActivityLogSnapshot;
  /** Detach listeners and try to flush; never forces output to a blocked sink. */
  stop(): void;
}
/** Aggregates notify deliveries and reported events; no message or error details are retained. */
export declare function createBotActivityLogger(options: ActivityLogOptions & { client: Pick<BibzWhatsClient, 'on' | 'off' | 'sock'> }): BotActivityLogger;
