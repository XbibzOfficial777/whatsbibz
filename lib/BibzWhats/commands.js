/** Opt-in command router. Plugins are explicit functions, never auto-loaded. */
import { extractMessage } from './extract.js';
import { jidNormalizedUser } from '../WABinary/jid-utils.js';

const commandName = (value) => {
  const name = String(value || '').toLowerCase();
  if (!/^[a-z0-9_-]{1,32}$/.test(name)) throw new TypeError('Command names must contain 1–32 ASCII letters, digits, _ or -');
  return name;
};
const normalizeUser = (jid) => typeof jid === 'string' && jid.includes('@') ? jidNormalizedUser(jid) : '';

async function isGroupAdmin(sock, groupJid, sender) {
  if (!groupJid.endsWith('@g.us') || typeof sock.groupMetadata !== 'function') return false;
  const group = await sock.groupMetadata(groupJid);
  if (!group || (group.id && group.id !== groupJid) || !Array.isArray(group.participants)) return false;
  const normalized = normalizeUser(sender);
  return !!normalized && group.participants.some((participant) => {
    if (!participant || !['admin', 'superadmin'].includes(participant.admin)) return false;
    // Only match aliases returned in this group's metadata; never guess that a
    // PN and LID with similar digits identify the same person.
    return [participant.id, participant.jid, participant.lid, participant.phoneNumber]
      .some((id) => id && normalizeUser(id) === normalized);
  });
}

/**
 * Attach to each newly created socket, including when readyOnEveryConnect=false.
 * Each plugin is trusted code registered explicitly by the application.
 */
export function createCommandRouter({ client, prefix = '.', owners = [], allowedChats, allowOwn = false, authorize, deduper, onError } = {}) {
  if (!client?.on || !client?.off || typeof prefix !== 'string' || !prefix || prefix.length > 8 || /\s/.test(prefix)) throw new TypeError('A client and non-whitespace prefix (1–8 characters) are required');
  if (!Array.isArray(owners) || (allowedChats != null && !Array.isArray(allowedChats))) throw new TypeError('owners and allowedChats must be arrays');
  if (authorize != null && typeof authorize !== 'function') throw new TypeError('authorize must be a function');
  if (deduper != null && typeof deduper.seenOrRemember !== 'function') throw new TypeError('deduper must implement seenOrRemember');
  const ownerSet = new Set(owners.map(normalizeUser).filter(Boolean));
  const chatSet = allowedChats == null ? null : new Set(allowedChats.filter((jid) => typeof jid === 'string'));
  const commands = new Map();
  let current = null;
  let stopped = false;
  const countActivity = (method) => { try { client.activityLog?.[method]?.(); } catch {} };
  const report = (error) => { countActivity('recordError'); try { onError?.(error); } catch {} };

  const handle = async (sock, update) => {
    if (stopped || sock !== current || update?.type !== 'notify' || !Array.isArray(update.messages)) return;
    for (const message of update.messages) {
      if (stopped || sock !== current) return;
      try {
        const key = message?.key;
        if (!key?.remoteJid || !key.id || !message.message || (!allowOwn && key.fromMe) || (chatSet && !chatSet.has(key.remoteJid))) continue;
        const sender = key.remoteJid.endsWith('@g.us') ? (key.participant || message.participant || '') : key.remoteJid;
        if (!sender) continue; // do not infer group identity
        const item = extractMessage(message);
        if (item?.type !== 'text' || typeof item.text !== 'string' || item.text.length > 65_536) continue;
        const text = item.text.trim();
        if (!text.startsWith(prefix)) continue;
        // Count the delivery only: never pass text, arguments, name or IDs to
        // the default activity log, including unknown/denied commands.
        countActivity('recordCommand');
        const tokens = text.slice(prefix.length).trim().split(/\s+/);
        const name = tokens.shift()?.toLowerCase();
        const spec = commands.get(name);
        if (!spec) continue;
        const ctx = { client, sock, message, item, chatId: key.remoteJid, sender, command: name,
          args: tokens, text, reply: (content, options = {}) => sock.sendMessage(key.remoteJid,
            typeof content === 'string' ? { text: content } : content, { ...options, quoted: message }) };
        if (spec.permission === 'owner' && !ownerSet.has(normalizeUser(sender))) continue;
        // Group admin checks use fresh group metadata and fail closed. A custom
        // authorizer can further restrict access, never grant non-admin access.
        if (spec.permission === 'admin' && !(await isGroupAdmin(sock, key.remoteJid, sender))) continue;
        if (authorize && !(await authorize(ctx, spec))) continue;
        if (stopped || sock !== current) continue;
        if (deduper && await deduper.seenOrRemember(key)) continue;
        if (stopped || sock !== current) continue;
        await spec.handler(ctx);
      } catch (error) { report(error); }
    }
  };
  const onMessages = (update) => { const sock = current; void handle(sock, update); };
  const attach = (sock) => {
    if (stopped || !sock?.ev?.on || !sock.ev.off || sock === current) return;
    current?.ev?.off('messages.upsert', onMessages);
    current = sock;
    current.ev.on('messages.upsert', onMessages);
  };
  const api = {
    command(name, handler, { aliases = [], permission = 'all' } = {}) {
      if (stopped || typeof handler !== 'function' || !Array.isArray(aliases) || !['all', 'owner', 'admin'].includes(permission)) throw new TypeError('Invalid command registration');
      const keys = [name, ...aliases].map(commandName);
      if (new Set(keys).size !== keys.length || keys.some((key) => commands.has(key))) throw new Error('Duplicate command or alias');
      const spec = Object.freeze({ name: keys[0], aliases: Object.freeze(keys.slice(1)), permission, handler });
      for (const key of keys) commands.set(key, spec);
      return api;
    },
    use(plugin) {
      if (stopped || typeof plugin !== 'function') throw new TypeError('plugin must be an explicit function');
      const result = plugin(api);
      if (result && typeof result.then === 'function') {
        // Registration is synchronous so startup errors cannot become an
        // ignored rejected promise. Async work belongs in command handlers.
        Promise.resolve(result).catch(() => {});
        throw new TypeError('plugin registration must be synchronous');
      }
      return api;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      client.off('socket', attach);
      current?.ev?.off('messages.upsert', onMessages);
      current = null;
      commands.clear();
    },
  };
  client.on('socket', attach);
  attach(client.sock);
  return api;
}
