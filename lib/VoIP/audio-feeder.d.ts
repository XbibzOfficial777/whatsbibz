/** @module @xbibzlibrary/whatsbibz/lib/VoIP/audio-feeder */
export declare class AudioFeeder {
    #private;
    private readonly sampleRate;
    private readonly channels;
    private readonly framesPerChunk;
    private readonly onChunk;
    private readonly source;
    droppedChunks: number;
    underflowChunks: number;
    postEofSilenceChunks: number;
    bytesProduced: number;
    chunksEmitted: number;
    constructor(sampleRate: number, channels: number, framesPerChunk: number, onChunk: (chunk: Float32Array) => void, source?: string, options?: { ffmpegPath?: string; inputFormat?: 'mp3'; inputBytes?: Uint8Array; onError?: (error: Error & { code: string }) => void; onFinished?: () => void });
    start: () => void;
    pause: () => void;
    resume: () => void;
    stop: () => void;
}
