import { VoipClient, CallState, type OutgoingCallOptions, type Mp3CallOptions, type VoipDiagnostic, type WASocket } from '../lib/index.js';
declare const sock: WASocket;
const opts: OutgoingCallOptions = { audioSource: '/tmp/authorized.ogg', durationMs: 60_000, connectTimeoutMs: 30_000, endOnAudioEnd: true };
const mp3Url: Mp3CallOptions = { url: 'https://u.pone.rs/axpaolfr.mp3', durationMs: 180_000, audioEndGraceMs: 1_000 };
const mp3Bytes: Mp3CallOptions = { data: new Uint8Array([1, 2, 3]) };
// @ts-expect-error A URL and raw bytes cannot be supplied together.
const badMp3: Mp3CallOptions = { url: 'https://u.pone.rs/a.mp3', data: new Uint8Array([1]) };
// @ts-expect-error Filesystem path strings are not a callMp3 source.
const badLocal: Mp3CallOptions = { data: '/etc/passwd' };
const client = new VoipClient({ mp3AllowedHosts: ['u.pone.rs'], mp3MaxBytes: 4_000_000, relayReconnectAttempts: 0,
  onDiagnostic: (event: VoipDiagnostic) => { const code: string = event.code; void code; } });
void badMp3; void badLocal;
async function example() {
  await client.connectWithSocket(sock);
  const call = await client.call('6280000000000', opts);
  call.on('connected', () => { const state: number = call.state; void state; });
  call.on('audio', (pcm) => { const n: number = pcm[0]; void n; });
  call.on('ended', (reason) => { const why: string = reason; void why; });
  const result: string = await call.waitForEnd();
  const active: boolean = client.getStats().callActive;
  const lastSource: 'selected' | 'silence' | undefined = client.getStats().lastAudio?.sourceKind;
  const postEofSilence: number | undefined = client.getStats().lastAudio?.postEofSilenceChunks;
  void postEofSilence;
  // Examples are typechecked only; never execute multiple calls at once.
  if (false) { await client.callMp3('6280000000000', mp3Url); await client.callMp3('6280000000000', mp3Bytes); }
  void lastSource;
  if (call.state === CallState.Active) call.mute(true);
  call.end(); client.disconnect(); void result; void active;
}
void example;
