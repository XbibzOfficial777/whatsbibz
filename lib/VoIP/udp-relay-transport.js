/** @module @xbibzlibrary/whatsbibz/lib/VoIP/udp-relay-transport */
// Opt-in experimental IPv4 datagram transport. This is deliberately NOT an
// automatic fallback from RTC. Only exact public endpoints in the current
// server-provided relay list and operator-approved ports may receive packets.
// A connected UDP socket does not prove reachability or WhatsApp compatibility.
import { createSocket } from 'node:dgram';
import { isAllowedPublicIpv4 } from './mp3-source.js';

const MAX_ENDPOINTS = 32;
const MAX_ATTEMPTED_ENDPOINTS = 64;
const MAX_INPUT_RELAYS = 64;
const MAX_INPUT_ADDRESSES = 64;
const MAX_PACKET_BYTES = 65507;
const MAX_BUFFERED_BYTES = 256 * 1024;
const MAX_BUFFERED_PACKETS = 512;
const MAX_IN_FLIGHT_PER_SOCKET = 64;
const MAX_IN_FLIGHT_PACKETS = 128;
const MAX_IN_FLIGHT_BYTES = 512 * 1024;
const MAX_RECEIVED_PER_SECOND = 2000;
const keyFor = (ip, port) => `${ip}:${port}`;
const freshStats = () => ({ sentPackets:0, receivedPackets:0, sentBytes:0, receivedBytes:0,
  droppedPackets:0, openConnections:0, connectionAttempts:0, connectionFailures:0 });

export class RelayUdpTransport {
  #config;
  #ports;
  #isAllowedAddress;
  #createSocket;
  #endpoints = new Map();
  #connections = new Map();
  #attemptedIds = new Set();
  #early = new Map();
  #hasRelayList = false;
  #bufferedBytes = 0;
  #bufferedPackets = 0;
  #inFlightBytes = 0;
  #inFlightPackets = 0;
  #pumping = false;
  #receiveWindow = 0;
  #receivedInWindow = 0;
  #totals = freshStats();

  constructor(config) {
    if (!config || typeof config.onTransportMessage !== 'function') throw new TypeError('onTransportMessage is required');
    const ports = config.allowedPorts === undefined ? [3478, 3480] : config.allowedPorts;
    if (!Array.isArray(ports) || !ports.length || ports.length > 8 || ports.some(p => !Number.isInteger(p) || p < 1 || p > 65535)) {
      throw new TypeError('allowedPorts must contain 1 to 8 valid UDP ports');
    }
    if (config._isAllowedAddress !== undefined && typeof config._isAllowedAddress !== 'function') throw new TypeError('Invalid test address guard');
    if (config._createSocket !== undefined && typeof config._createSocket !== 'function') throw new TypeError('Invalid test socket factory');
    this.#config=config;
    this.#ports=new Set(ports);
    this.#isAllowedAddress=config._isAllowedAddress ?? isAllowedPublicIpv4;
    this.#createSocket=config._createSocket ?? (() => createSocket('udp4'));
  }

  #diagnose = code => { try { this.#config.onDiagnostic?.({ component:'relay', code }); } catch {} };
  #addressAllowed = (ip,port) => {
    try { return typeof ip === 'string' && this.#isAllowedAddress(ip) === true && Number.isInteger(port) && this.#ports.has(port); }
    catch { return false; }
  };
  #drop = count => { this.#totals.droppedPackets += count; };
  #enqueue = (holder, packet) => {
    if (this.#bufferedPackets >= MAX_BUFFERED_PACKETS || this.#bufferedBytes + packet.length > MAX_BUFFERED_BYTES) {
      this.#drop(1); return false;
    }
    holder.queue.push(packet); this.#bufferedPackets++; this.#bufferedBytes+=packet.length; return true;
  };
  #dequeue = holder => {
    const packet=holder.queue.shift();
    if(packet) { this.#bufferedPackets--; this.#bufferedBytes-=packet.length; }
    return packet;
  };
  #discardQueue = holder => {
    const n=holder.queue.length;
    while(holder.queue.length) this.#dequeue(holder);
    this.#drop(n);
  };

  ensureReady = async () => {};

  updateRelayList = update => {
    const next = new Map();
    try {
      const relays=update?.relays, tokens=update?.relay_tokens;
      if (!Array.isArray(relays) || relays.length > MAX_INPUT_RELAYS || !Array.isArray(tokens) || tokens.length > MAX_INPUT_RELAYS) throw new Error('invalid list');
      for (const relay of relays) {
        const index=relay?.token_id, addresses=relay?.addresses;
        if (!Number.isInteger(index) || index < 0 || index >= tokens.length || tokens[index] == null ||
            !Array.isArray(addresses) || addresses.length > MAX_INPUT_ADDRESSES) continue;
        for (const address of addresses) {
          const ip=address?.ipv4, port=address?.port;
          if (address?.protocol !== 0 || !this.#addressAllowed(ip,port)) continue;
          const id=keyFor(ip,port);
          if (!next.has(id) && next.size < MAX_ENDPOINTS) next.set(id,{ip,port});
        }
      }
    } catch { next.clear(); this.#diagnose('UDP_RELAY_LIST_REJECTED'); }
    this.#hasRelayList=true;
    for (const [id, entry] of this.#connections) if (!next.has(id)) this.#closeConnection(id,entry);
    this.#endpoints=next;
    // Previously queued datagrams are released only for an exact advertised
    // endpoint; all other early packets are discarded without network I/O.
    for (const [id, early] of this.#early) {
      if (next.has(id)) {
        let packet;
        while ((packet=this.#dequeue(early))) {
          const connection=this.#getConnection(id,next.get(id));
          if (!connection || !this.#sendOrQueue(connection,packet)) {
            // sendOrQueue accounts for its own queue/send failures.
            if (!connection) this.#drop(1);
          }
        }
      } else this.#discardQueue(early);
      this.#early.delete(id);
    }
    this.#pump();
  };

  send = (input, ip, port) => {
    if (!(input instanceof Uint8Array) || !input.byteLength || input.byteLength > MAX_PACKET_BYTES || !this.#addressAllowed(ip,port)) {
      this.#drop(1); return 0;
    }
    let packet;
    try { packet=Buffer.from(input); } catch { this.#drop(1); return 0; }
    const id=keyFor(ip,port);
    if (!this.#hasRelayList) {
      let entry=this.#early.get(id);
      if (!entry) {
        if (this.#early.size >= MAX_ENDPOINTS) { this.#drop(1); return 0; }
        entry={queue:[]}; this.#early.set(id,entry);
      }
      return this.#enqueue(entry,packet) ? packet.length : 0;
    }
    const endpoint=this.#endpoints.get(id);
    if (!endpoint) { this.#drop(1); return 0; }
    const connection=this.#getConnection(id,endpoint);
    if (!connection) { this.#drop(1); return 0; }
    return this.#sendOrQueue(connection,packet) ? packet.length : 0;
  };

  getStats = () => {
    let openConnections=0, connectingConnections=0, failedConnections=0;
    for(const c of this.#connections.values()) {
      if(c.state==='open') openConnections++;
      else if(c.state==='connecting') connectingConnections++;
      else if(c.state==='failed') failedConnections++;
    }
    return {...this.#totals,openConnections,connectingConnections,failedConnections,
      bufferedPackets:this.#bufferedPackets,relayCandidates:this.#endpoints.size};
  };

  closeAll = async () => {
    this.#endpoints.clear(); this.#hasRelayList=false;
    for(const [id,c] of this.#connections) this.#closeConnection(id,c);
    for(const early of this.#early.values()) this.#discardQueue(early);
    this.#early.clear(); this.#attemptedIds.clear();
    this.#receiveWindow=0; this.#receivedInWindow=0;
  };

  #getConnection = (id,endpoint) => {
    const existing=this.#connections.get(id);
    if(existing) return existing.state==='failed' || existing.state==='closed' ? null : existing;
    if(this.#attemptedIds.has(id) || this.#attemptedIds.size >= MAX_ATTEMPTED_ENDPOINTS) return null;
    this.#attemptedIds.add(id); this.#totals.connectionAttempts++;
    const c={id,endpoint,state:'connecting',socket:null,queue:[],inFlight:0,tickets:new Set()};
    this.#connections.set(id,c);
    try {
      c.socket=this.#createSocket();
      c.socket.on('error',()=>this.#fail(c,'UDP_SOCKET_FAILED'));
      c.socket.on('message',(data,rinfo)=>this.#receive(c,data,rinfo));
      c.socket.connect(endpoint.port,endpoint.ip,()=>{
        if(this.#connections.get(id)!==c || c.state!=='connecting') return;
        c.state='open'; this.#diagnose('UDP_SOCKET_OPEN'); this.#flush(c);
      });
    } catch { this.#fail(c,'UDP_SOCKET_FAILED'); }
    return c.state==='failed' ? null : c;
  };
  #hasCapacity = (c, size) => c.inFlight < MAX_IN_FLIGHT_PER_SOCKET &&
    this.#inFlightPackets < MAX_IN_FLIGHT_PACKETS && this.#inFlightBytes + size <= MAX_IN_FLIGHT_BYTES;
  #sendOrQueue = (c,packet) => {
    if(c.state==='connecting' || (c.state==='open' && (c.queue.length || !this.#hasCapacity(c,packet.length)))) return this.#enqueue(c,packet);
    if(c.state!=='open') {this.#drop(1);return false;}
    return this.#dispatch(c,packet);
  };
  #releaseTicket = (c,ticket) => {
    if(!ticket.active) return false;
    ticket.active=false; c.tickets.delete(ticket); c.inFlight--;
    this.#inFlightPackets--; this.#inFlightBytes-=ticket.size;
    return true;
  };
  #cancelTickets = c => {
    const pending=[...c.tickets];
    for(const ticket of pending) this.#releaseTicket(c,ticket);
    this.#drop(pending.length);
  };
  #dispatch = (c,packet) => {
    if(c.state!=='open') {this.#drop(1);return false;}
    const ticket={active:true,size:packet.length};
    c.tickets.add(ticket); c.inFlight++; this.#inFlightPackets++; this.#inFlightBytes+=packet.length;
    try {
      c.socket.send(packet,error=>{
        if(!this.#releaseTicket(c,ticket)) return;
        if(this.#connections.get(c.id)!==c || c.state!=='open') return;
        if(error) {this.#drop(1);this.#fail(c,'UDP_SEND_FAILED');this.#pump();return;}
        this.#totals.sentPackets++; this.#totals.sentBytes+=packet.length; this.#pump();
      });
      return true;
    } catch {
      if(this.#releaseTicket(c,ticket)) this.#drop(1);
      this.#fail(c,'UDP_SEND_FAILED'); this.#pump(); return false;
    }
  };
  #flush = c => {
    while(c.state==='open' && c.queue.length && this.#hasCapacity(c,c.queue[0].length)) {
      const packet=this.#dequeue(c); if(packet) this.#dispatch(c,packet);
    }
  };
  #pump = () => {
    if(this.#pumping) return;
    this.#pumping=true;
    try { for(const c of this.#connections.values()) this.#flush(c); }
    finally { this.#pumping=false; }
  };
  #receive = (c,data,rinfo) => {
    if(this.#connections.get(c.id)!==c || c.state!=='open' || !this.#endpoints.has(c.id) ||
      rinfo?.address!==c.endpoint.ip || rinfo?.port!==c.endpoint.port || !(data instanceof Uint8Array) ||
      !data.byteLength || data.byteLength>MAX_PACKET_BYTES) return;
    const now=Date.now();
    if(now < this.#receiveWindow || now - this.#receiveWindow >= 1000) { this.#receiveWindow=now; this.#receivedInWindow=0; }
    if(++this.#receivedInWindow > MAX_RECEIVED_PER_SECOND) { this.#drop(1); return; }
    const copy=Uint8Array.from(data);
    this.#totals.receivedPackets++; this.#totals.receivedBytes+=copy.byteLength;
    try { this.#config.onTransportMessage(copy,c.endpoint.ip,c.endpoint.port); } catch {}
  };
  #fail = (c,code) => {
    if(this.#connections.get(c.id)!==c || c.state==='failed' || c.state==='closed') return;
    c.state='failed'; this.#totals.connectionFailures++; this.#discardQueue(c); this.#cancelTickets(c); this.#diagnose(code);
    try { c.socket?.close(); } catch {}
    this.#pump();
  };
  #closeConnection = (id,c) => {
    if(this.#connections.get(id)!==c) return;
    c.state='closed'; this.#discardQueue(c); this.#cancelTickets(c);
    try { c.socket?.close(); } catch {}
    this.#connections.delete(id);
  };
}
