// No WhatsApp connection: mocked public relay addresses and a local UDP echo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createSocket } from 'node:dgram';
import { setTimeout as delay } from 'node:timers/promises';
import { RelayUdpTransport } from '../lib/VoIP/udp-relay-transport.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const update = (addresses = [{ protocol: 0, ipv4: '8.8.8.8', port: 3478 }]) => ({
  relay_key: 'private-key', relay_tokens: ['private-token'],
  relays: [{ relay_id: 1, relay_name: 'test', token_id: 0, addresses }],
});
function fakeSockets() {
  const sockets = [];
  class Socket extends EventEmitter {
    connect(port, ip, callback) { this.port=port; this.ip=ip; this.onConnect=callback; }
    open() { this.onConnect?.(); }
    send(packet, callback) { this.sent.push(Buffer.from(packet)); queueMicrotask(() => callback?.(null)); }
    close() { this.closed=true; }
    constructor() { super(); this.sent=[]; sockets.push(this); }
  }
  return { sockets, create: () => new Socket() };
}

test('buffers early data, transmits only to the exact advertised relay and filters inbound sources', async () => {
  const f=fakeSockets(), received=[], diagnostic=[];
  const relay=new RelayUdpTransport({ _createSocket:f.create, onTransportMessage:(data,ip,port)=>received.push([Buffer.from(data),ip,port]), onDiagnostic:d=>diagnostic.push(d) });
  try {
    await relay.ensureReady();
    const original=Buffer.from([1,2,3]);
    assert.equal(relay.send(original,'8.8.8.8',3478),3); original.fill(0);
    assert.equal(f.sockets.length,0,'early packet never starts network before a relay list');
    assert.equal(relay.send(Buffer.from([9]),'10.0.0.1',3478),0);
    relay.updateRelayList(update()); assert.equal(f.sockets.length,1);
    const s=f.sockets[0]; assert.equal(s.ip,'8.8.8.8'); assert.equal(s.port,3478); s.open(); await tick();
    assert.deepEqual(s.sent,[Buffer.from([1,2,3])]);
    assert.equal(relay.send(Buffer.from([8]),'1.1.1.1',3478),0,'unadvertised IP is not contacted');
    assert.equal(relay.send(Buffer.from([8]),'8.8.8.8',3480),0,'unadvertised port is not contacted');
    s.emit('message',Buffer.from([2]),{address:'1.1.1.1',port:3478});
    s.emit('message',Buffer.from([3]),{address:'8.8.8.8',port:3480});
    s.emit('message',Buffer.from([4,5]),{address:'8.8.8.8',port:3478});
    assert.deepEqual(received,[[Buffer.from([4,5]),'8.8.8.8',3478]]);
    assert.equal(relay.getStats().sentPackets,1); assert.equal(relay.getStats().receivedPackets,1);
    assert.ok(!JSON.stringify(diagnostic).includes('private'));
  } finally { await relay.closeAll(); }
  assert.ok(f.sockets[0].closed);
});

test('failed socket is not retried on later packets or refreshed credentials', async () => {
  const f=fakeSockets(), relay=new RelayUdpTransport({ _createSocket:f.create, onTransportMessage(){} });
  try {
    relay.updateRelayList(update());
    assert.equal(relay.send(Buffer.from([1]),'8.8.8.8',3478),1);
    assert.equal(f.sockets.length,1);
    f.sockets[0].emit('error',new Error('secret'));
    assert.equal(relay.send(Buffer.from([2]),'8.8.8.8',3478),0);
    const changed=update(); changed.relay_tokens=['different-private-token']; relay.updateRelayList(changed);
    assert.equal(relay.send(Buffer.from([3]),'8.8.8.8',3478),0);
    await tick(); assert.equal(f.sockets.length,1);
    assert.equal(relay.getStats().connectionFailures,1);
    await relay.closeAll(); relay.updateRelayList(update());
    assert.equal(relay.send(Buffer.from([4]),'8.8.8.8',3478),1);
    assert.equal(f.sockets.length,2,'new explicit call can start a new attempt after closeAll');
  } finally { await relay.closeAll(); }
});

test('only bounded public IPv4 server-listed endpoints and operator-approved ports are accepted', async () => {
  const f=fakeSockets(), relay=new RelayUdpTransport({ _createSocket:f.create, onTransportMessage(){} });
  try {
    relay.updateRelayList(update([
      {protocol:0,ipv4:'127.0.0.1',port:3478},{protocol:0,ipv4:'10.1.2.3',port:3478},
      {protocol:0,ipv4:'8.8.8.8',port:1234},{protocol:0,ipv4:'8.8.8.8',port:3478},
      {protocol:1,ipv4:'1.1.1.1',port:3478},{protocol:0,ipv6:'2001:4860:4860::8888',port_v6:3478},
    ]));
    assert.equal(relay.getStats().relayCandidates,1);
    for (const [ip,port] of [['127.0.0.1',3478],['10.1.2.3',3478],['8.8.8.8',1234],['1.1.1.1',3478],['2001:4860:4860::8888',3478]]) {
      assert.equal(relay.send(Buffer.from([1]),ip,port),0);
    }
    assert.equal(f.sockets.length,0);
    assert.equal(relay.send(Buffer.alloc(0),'8.8.8.8',3478),0);
    assert.equal(relay.send(Buffer.alloc(65508),'8.8.8.8',3478),0);
    assert.equal(f.sockets.length,0);
    for (const bad of [[],[0],[65536],[3478,'3480'],new Array(9).fill(3478),null]) {
      assert.throws(()=>new RelayUdpTransport({ allowedPorts:bad, onTransportMessage(){} }),TypeError);
    }
  } finally { await relay.closeAll(); }
});

test('bounded queues drop extra packets and cleanup fences late callbacks', async () => {
  const f=fakeSockets(), received=[];
  const relay=new RelayUdpTransport({ _createSocket:f.create, onTransportMessage:buffer=>received.push(buffer) });
  try {
    for(let i=0;i<512;i++) assert.equal(relay.send(Buffer.from([1]),'8.8.8.8',3478),1);
    assert.equal(relay.send(Buffer.from([1]),'8.8.8.8',3478),0);
    assert.equal(relay.getStats().bufferedPackets,512);
    relay.updateRelayList(update()); const s=f.sockets[0];
    await relay.closeAll();
    s.open(); s.emit('message',Buffer.from([5]),{address:'8.8.8.8',port:3478}); await tick();
    assert.equal(s.sent.length,0); assert.equal(received.length,0);
    assert.equal(relay.getStats().bufferedPackets,0);
  } finally { await relay.closeAll(); }
});

test('real local UDP loopback carries a datagram without contacting WhatsApp', {timeout:6000}, async () => {
  const echo=createSocket('udp4'); echo.on('message',(msg,rinfo)=>echo.send(msg,rinfo.port,rinfo.address));
  echo.bind(0,'127.0.0.1'); await once(echo,'listening'); const port=echo.address().port;
  let resolve; const got=new Promise(r=>{resolve=r;});
  const relay=new RelayUdpTransport({ allowedPorts:[port], _isAllowedAddress:ip=>ip==='127.0.0.1',
    onTransportMessage:data=>resolve(Buffer.from(data)) });
  try {
    relay.updateRelayList(update([{protocol:0,ipv4:'127.0.0.1',port}]));
    assert.equal(relay.send(Buffer.from([0,2,254,255]),'127.0.0.1',port),4);
    assert.deepEqual(await Promise.race([got,delay(3000).then(()=>{throw new Error('loopback timeout');})]),Buffer.from([0,2,254,255]));
    assert.equal(relay.getStats().sentPackets,1); assert.equal(relay.getStats().receivedPackets,1);
  } finally { await relay.closeAll(); echo.close(); }
});

test('global in-flight bytes are bounded and late completions cannot release a new call capacity', async () => {
  const made=[];
  class SlowSocket extends EventEmitter {
    constructor() {super();this.sent=[];this.callbacks=[];made.push(this);}
    connect(_port,_ip,done){this.open=done;}
    send(bytes,done){this.sent.push(bytes.length);this.callbacks.push(done);}
    close(){this.closed=true;}
  }
  const relay=new RelayUdpTransport({ _createSocket:()=>new SlowSocket(), onTransportMessage(){} });
  const datagram=Buffer.alloc(65507,1);
  try {
    relay.updateRelayList(update()); relay.send(Buffer.from([1]),'8.8.8.8',3478);
    const first=made[0]; first.open();
    for(let i=0;i<9;i++) assert.equal(relay.send(datagram,'8.8.8.8',3478),datagram.length);
    assert.equal(first.sent.length,9,'one tiny packet plus eight large packets fit globally');
    assert.equal(relay.getStats().bufferedPackets,1);
    const oldCallbacks=[...first.callbacks];
    await relay.closeAll();
    relay.updateRelayList(update()); relay.send(Buffer.from([2]),'8.8.8.8',3478);
    const second=made[1]; second.open();
    for (const cb of oldCallbacks) cb(null);
    for(let i=0;i<9;i++) relay.send(datagram,'8.8.8.8',3478);
    assert.equal(second.sent.length,9,'late old callbacks did not create extra in-flight capacity');
    second.callbacks[1](null);
    assert.equal(second.sent.length,10,'releasing genuine capacity flushes one queued packet');
  } finally { await relay.closeAll(); }
});

test('relay attempts remain bounded across repeated server-list changes', async () => {
  const f=fakeSockets(), relay=new RelayUdpTransport({ _createSocket:f.create, onTransportMessage(){} });
  try {
    for(let i=1;i<=70;i++) {
      const ip=`8.8.4.${i}`;
      relay.updateRelayList(update([{protocol:0,ipv4:ip,port:3478}]));
      relay.send(Buffer.from([1]),ip,3478);
    }
    assert.equal(f.sockets.length,64);
    assert.equal(relay.getStats().connectionAttempts,64);
  } finally { await relay.closeAll(); }
});
