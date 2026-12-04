/** Internal local classification; does not establish server or UI behavior. */
import type { proto } from '../../WAProto/index.js';
export declare const getMessageType: (message: proto.IMessage | null | undefined) => string;
export declare const getMediaType: (message: proto.IMessage) => string;
