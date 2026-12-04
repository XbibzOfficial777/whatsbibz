import type { BibzWhatsClient } from './client.js';
import type { SendQueue } from './send-queue.js';
import type { ActiveCall, VoipClient, VoipDiagnostic } from '../VoIP/index.js';
export interface BotHealthSnapshot {
  state: 'connecting' | 'connected' | 'disconnected' | 'reconnecting' | 'stopped';
  sockets: number; opens: number; closes: number; reconnects: number; lastDisconnectCode: number | null;
  queue: { pending: number; active: number; paused: boolean; sent: number; failed: number; retried: number } | null;
}
export declare function createBotDiagnostics(options: { client: BibzWhatsClient; queue?: Pick<SendQueue, 'getStats'> }): { getSnapshot(): BotHealthSnapshot; stop(): void };
export interface CallDiagnosticsSnapshot {
  phase: 'idle' | 'calling' | 'ringing' | 'connected' | 'ended'; engineConnected: boolean; callActive: boolean; callState: number | null;
  relay: Record<string, number> | null; audio: Record<string, number> | null;
  events: VoipDiagnostic[]; hints: string[];
}
export interface CallDiagnostics {
  setClient(client: Pick<VoipClient, 'getStats'>): void; record(event: VoipDiagnostic): void;
  observeCall(call: ActiveCall): void; getSnapshot(): CallDiagnosticsSnapshot; stop(): void;
}
/** Pass record as VoipClient.onDiagnostic; never records IPs, tokens or media. */
export declare function createCallDiagnostics(options?: { voip?: Pick<VoipClient, 'getStats'>; maxEvents?: number }): CallDiagnostics;
