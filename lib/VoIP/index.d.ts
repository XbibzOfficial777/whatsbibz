/** @module @xbibzlibrary/whatsbibz/lib/VoIP/index */
import { EventEmitter } from 'node:events';
import type makeWASocket from '../Socket/index.js';
import type { RelayTransportStats } from './relay-transport.js';
import type { CallState as CallStateValue } from './types.js';
export { CallState } from './types.js';

/** Only non-sensitive categorical diagnostics; no phone numbers, relay addresses or credentials. */
export interface VoipDiagnostic { component: string; code: string }
export interface VoipClientOptions {
  resourcesPath?: string;
  /** Trusted executable paths, never values supplied by a chat message. */
  ffmpegPath?: string;
  ffprobePath?: string;
  /** Exact operator-controlled HTTPS hostnames allowed for callMp3; empty by default. IPv4 only, no redirects. */
  mp3AllowedHosts?: readonly string[];
  /** MP3 source size, 1–20971520 bytes; default 20971520. */
  mp3MaxBytes?: number;
  /** Total DNS and download timeout, 100–60000 ms; default 15000. */
  mp3DownloadTimeoutMs?: number;
  /** FFprobe preflight timeout, 100–30000 ms; default 10000. */
  mp3ProbeTimeoutMs?: number;
  /** WASM pthread pool size, integer 4–20 (default 20 per pool). Smaller pools are experimental and may deadlock; workers consume memory. */
  workerPoolSize?: number;
  /** Relay reconnect attempts, integer 0–4 (default 4). Zero permits one attempt per relay until the call ends and disables idle ICE restart. */
  relayReconnectAttempts?: number;
  enableLogs?: boolean;
  onDiagnostic?: (event: VoipDiagnostic) => void;
}
export interface OutgoingCallOptions {
  /** A trusted operator-supplied file path or source; never pass raw chat text to FFmpeg. */
  audioSource?: string;
  /** Total duration from dial, in milliseconds; 0 disables this timer. Default 120000. */
  durationMs?: number;
  /** End an unanswered/unconnected call after this many milliseconds; 0 disables. Default 45000. */
  connectTimeoutMs?: number;
  /** Recipient preparation timeout before dial; 0 disables it (default). Underlying requests may still finish. */
  setupTimeoutMs?: number;
  /** Hang up after a finite audio source drains. Defaults to false (continue silence). */
  endOnAudioEnd?: boolean;
  /** Optional delay after the last local frame, 0–5000 ms; default 0. Not a delivery guarantee. */
  audioEndGraceMs?: number;
}
export type Mp3CallOptions = ({ url: string; data?: never } | { data: Uint8Array; url?: never }) & {
  /** Total duration since dial, including ringing: 1000–600000 ms, default 360000. Cannot be disabled. */
  durationMs?: number;
  /** Connection timeout: 1000–60000 ms, default 45000. Cannot be disabled. */
  connectTimeoutMs?: number;
  /** Recipient preparation timeout: 1000–60000 ms, default 30000. Underlying requests may still finish. */
  setupTimeoutMs?: number;
  /** End-of-audio grace: 0–5000 ms, default 1000. Does not prove the peer heard the final samples. */
  audioEndGraceMs?: number;
};
export interface VoipAudioStats {
  bytesProduced: number; chunksEmitted: number; underflowChunks: number; droppedChunks: number;
  /** Intentional silence after EOF, including during end-of-audio grace. */
  postEofSilenceChunks: number;
}
export interface VoipStats {
  /** Engine attached to the socket; not proof the call or media is connected. */
  connected: boolean;
  callState: CallStateValue;
  callActive: boolean;
  relay: RelayTransportStats | null;
  audio: VoipAudioStats | null;
  /** Most recently stopped local feeder, not a delivery or audibility guarantee. */
  lastAudio: (VoipAudioStats & { sourceKind: 'selected' | 'silence' }) | null;
}
export declare class ActiveCall extends EventEmitter {
  constructor(callId: string, engine: any, durationMs?: number, connectTimeoutMs?: number);
  readonly callId: string;
  readonly state: CallStateValue;
  readonly ended: boolean;
  end(reason?: string): void;
  mute(muted: boolean): void;
  waitForEnd(): Promise<string>;
  on(event: 'ringing' | 'connected', listener: () => void): this;
  on(event: 'audio', listener: (pcm: Float32Array) => void): this;
  on(event: 'ended', listener: (reason: string) => void): this;
  on(event: 'diagnostic', listener: (event: VoipDiagnostic) => void): this;
  on(event: string | symbol, listener: (...args: any[]) => void): this;
}
export declare class VoipClient {
  constructor(config?: VoipClientOptions);
  /** Attach after authenticated socket open. Requires optional @roamhq/wrtc. */
  connectWithSocket(sock: ReturnType<typeof makeWASocket>): Promise<void>;
  /** One outgoing call at a time, to a consenting recipient. Experimental; sources are trusted. */
  call(phoneNumber: string, opts?: OutgoingCallOptions): Promise<ActiveCall>;
  /**
   * One experimental MP3 call to a consenting recipient. Provide a bounded
   * byte buffer or an HTTPS URL on an exact operator allow-list; no local path,
   * redirect, IPv6-only host, or uncontrolled URL reaches FFmpeg.
   */
  callMp3(phoneNumber: string, opts: Mp3CallOptions): Promise<ActiveCall>;
  getStats(): VoipStats;
  /** Stop the VoIP bridge without logging out or removing the WhatsApp session. */
  disconnect(): void;
}
