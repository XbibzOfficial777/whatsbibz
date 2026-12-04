import type { WASocket } from '../index.js';
import type { AnyMessageContent, WAMessage } from '../Types/index.js';
import type { BibzWhatsClient } from './client.js';
import type { ExtractedMessage } from './extract.js';
import type { MessageDeduper } from './message-deduper.js';
export type CommandPermission = 'all' | 'owner' | 'admin';
export interface CommandContext {
  client: BibzWhatsClient; sock: WASocket; message: WAMessage; item: ExtractedMessage;
  chatId: string; sender: string; command: string; args: string[]; text: string;
  reply(content: string | AnyMessageContent, options?: Record<string, unknown>): Promise<WAMessage | undefined>;
}
export interface CommandSpec { readonly name: string; readonly aliases: readonly string[]; readonly permission: CommandPermission; readonly handler: (ctx: CommandContext) => unknown }
export interface CommandRouter {
  command(name: string, handler: (ctx: CommandContext) => unknown, options?: { aliases?: string[]; permission?: CommandPermission }): CommandRouter;
  use(plugin: (router: CommandRouter) => unknown): CommandRouter;
  stop(): void;
}
/** Explicit opt-in. Admin permission fetches group metadata and fails closed; authorize may further restrict access. */
export declare function createCommandRouter(options: {
  client: BibzWhatsClient; prefix?: string; owners?: string[]; allowedChats?: string[]; allowOwn?: boolean;
  authorize?: (ctx: CommandContext, spec: CommandSpec) => boolean | Promise<boolean>;
  deduper?: Pick<MessageDeduper, 'seenOrRemember'>; onError?: (error: unknown) => void;
}): CommandRouter;
