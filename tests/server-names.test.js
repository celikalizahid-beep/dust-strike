// Aynı adla iki kişi oyunda olamaz; aynı IP'den (okul, ev) istenen kadar oyuncu girer. Admin odaları izleyebilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, until, sleep } from './helpers/server.js';

const REPLACED = 4002;

test('ad kuralı', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const token = await srv.token();
  const state = async () => (await srv.api('GET', '/admin/api/state', undefined, token)).json;

  await t.test('aynı IP\'den farklı adlarla birçok oyuncu girer, kimse banlanmaz', async () => {
    const ip = '203.0.113.20';
    const a = srv.connect({ ip, cid: 'okul-bilgisayar-01' });
    const b = srv.connect({ ip, cid: 'okul-bilgisayar-02' });
    await a.join({ name: 'Ali' });
    await b.join({ name: 'Veli' });
    assert.equal(a.isClosed, false);
    assert.equal(b.isClosed, false);
    assert.deepEqual((await state()).bans, []);
    a.close(); b.close();
  });

  await t.test('oyunda olan bir adla (büyük/küçük harf fark etmez) ikinci kişi giremez', async () => {
    const first = srv.connect({ ip: '203.0.113.21', cid: 'ilk-ahmet-0000001' });
    await first.join({ name: 'Ahmet' });
    const second = srv.connect({ ip: '203.0.113.22', cid: 'ikinci-ahmet-00002' });
    await second.tryJoin({ name: ' AHMET ' });
    const fail = await second.next('joinfail');
    assert.match(fail.text, /adı şu an oyunda/);
    await sleep(150);
    assert.equal(second.has('spawn'), false);
    assert.equal(second.isClosed, false, 'reddedilen lobide kalır, başka adla deneyebilir');
    assert.equal(first.isClosed, false);
    await second.join({ name: 'Ahmet2' });
    first.close(); second.close();
  });

  await t.test('oyundaki biri oda değiştirirken başkasının adını alamaz', async () => {
    const a = srv.connect({ ip: '203.0.113.27', cid: 'oda-degistiren-001' });
    await a.join({ name: 'Mert' });
    const b = srv.connect({ ip: '203.0.113.28', cid: 'oda-degistiren-002' });
    await b.join({ name: 'Ece' });
    b.send({ t: 'join', name: 'Mert', mode: 'ffa', map: 'arena', team: 'auto', cid: b.cid });
    await b.next('room');
    assert.deepEqual((await state()).players.map((p) => p.name).sort(), ['Ece', 'Mert']);
    a.close(); b.close();
  });

  await t.test('"Bot " ile başlayan adlar botlara ayrılmıştır', async () => {
    const c = srv.connect({ ip: '203.0.113.23', cid: 'bot-taklitci-00001' });
    await c.tryJoin({ name: 'Bot Ayşe' });
    await c.next('joinfail');
    c.close();
  });

  await t.test('oyundan çıkanın adı boşalır', async () => {
    const a = srv.connect({ ip: '203.0.113.24', cid: 'cikan-oyuncu-00001' });
    const id = await a.join({ name: 'Zeynep' });
    a.close();
    await until(async () => !(await state()).players.some((p) => p.id === id), 3000, 'oyuncunun düşmesi');
    const b = srv.connect({ ip: '203.0.113.25', cid: 'giren-oyuncu-00002' });
    await b.join({ name: 'Zeynep' });
    b.close();
  });

  await t.test('aynı tarayıcı yeniden bağlanırsa (aynı kimlik, aynı ad) eskisi düşer, yenisi girer', async () => {
    const old = srv.connect({ ip: '203.0.113.26', cid: 'ayni-tarayici-0001' });
    await old.join({ name: 'Yenileyen' });
    const fresh = srv.connect({ ip: '203.0.113.26', cid: 'ayni-tarayici-0001' });
    await fresh.join({ name: 'Yenileyen' });
    await old.next('replaced');
    assert.equal((await old.closed).code, REPLACED);
    assert.equal(fresh.isClosed, false);
    fresh.close();
  });
});

test('admin izleme ve özel oda kapatma', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const token = await srv.token();
  const state = async () => (await srv.api('GET', '/admin/api/state', undefined, token)).json;
  const player = srv.connect({ ip: '203.0.113.30', cid: 'izlenen-oyuncu-001' });
  const id = await player.join({ name: 'İzlenen' });

  await t.test('admin oturumu olmadan izlenemez', async () => {
    const c = srv.connect({ ip: '203.0.113.31', cid: 'meraklı-izleyici-1' });
    await c.opened;
    c.send({ t: 'watch', token: 'uydurma', room: 'tdm:arena', target: id });
    await c.next('joinfail');
    assert.equal(c.has('snap'), false);
    c.close();
  });

  await t.test('admin odayı oyuncu gibi görür ama oyuncu sayılmaz', async () => {
    const w = srv.connect({ ip: '203.0.113.32', cid: 'admin-izleyici-001' });
    await w.opened;
    w.send({ t: 'watch', token, room: 'tdm:arena', target: id });
    assert.equal((await w.next('watch')).target, id);
    const snap = await w.next('snap');
    assert.ok(snap.ps.some((s) => s[0] === id), 'izlenen oyuncunun konumu gelir');
    const s = await state();
    assert.equal(s.players.some((p) => p.name === 'İzlenen'), true);
    assert.equal(s.players.length, 1, 'izleyen oyuncu listesinde yok');
    assert.equal(s.rooms.find((r) => r.key === 'tdm:arena').watchers, 1);
    w.close();
  });

  await t.test('herkese açık oda kapatılamaz, özel oda kapatılır ve içindekiler menüye döner', async () => {
    assert.equal((await srv.api('POST', '/admin/api/close', { room: 'tdm:arena' }, token)).status, 400);
    const host = srv.connect({ ip: '203.0.113.33', cid: 'ozel-oda-kurucu-01' });
    await host.opened;
    host.send({ t: 'create', name: 'Kurucu', mode: 'tdm', map: 'arena', bots: 0, cid: host.cid });
    const room = await host.next('room');
    assert.ok(room.code);
    assert.equal((await srv.api('POST', '/admin/api/close', { room: `ozel:${room.code}` }, token)).status, 200);
    assert.match((await host.next('joinfail')).text, /kapatıldı/);
    await until(async () => !(await state()).rooms.some((r) => r.code === room.code), 2000, 'odanın kapanması');
    host.close();
  });
});

test('yanıt vermeyen (kopmuş) bağlantı sunucudan düşürülür', async (t) => {
  const srv = await startServer({ HEARTBEAT_MS: '150' });
  t.after(() => srv.stop());
  const token = await srv.token();
  const dead = srv.connect({ ip: '203.0.113.50', cid: 'kopmus-baglanti-01', autoPong: false });
  const id = await dead.join({ name: 'Hayalet' });
  const alive = srv.connect({ ip: '203.0.113.51', cid: 'canli-baglanti-002' });
  await alive.join({ name: 'Canlı' });
  await until(async () => !(await srv.api('GET', '/admin/api/state', undefined, token)).json.players.some((p) => p.id === id), 3000, 'kopmuş oyuncunun düşmesi');
  await sleep(400);
  assert.equal(alive.isClosed, false, 'yanıt veren bağlantı düşürülmemeli');
});
