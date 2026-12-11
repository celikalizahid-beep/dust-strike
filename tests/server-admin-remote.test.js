// Render ücretsiz planı gibi diski kalıcı olmayan sunucuda: panelde konan ve kaldırılan banlar,
// sunucu yeniden başlasa (veri klasörü boş) da aynı kalmalı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.js';
import { fakeUpstash } from './helpers/upstash.js';

test('panelde konan ve kaldırılan banlar sunucu yeniden başlayınca da geçerli kalır', async (t) => {
  const up = await fakeUpstash();
  t.after(() => up.close());
  const env = { UPSTASH_REDIS_REST_URL: up.url, UPSTASH_REDIS_REST_TOKEN: up.token };
  const SCHOOL = '203.0.113.90', BAD = '203.0.113.91';

  const first = await startServer(env);
  try {
    const token = await first.token();
    const post = (route, body) => first.api('POST', `/admin/api/${route}`, body, token);
    assert.equal((await post('ban', { ip: SCHOOL })).status, 200);
    assert.equal((await post('ban', { ip: BAD })).status, 200);
    assert.equal((await post('unban', { ip: SCHOOL })).status, 200);
    const st = (await first.api('GET', '/admin/api/state', undefined, token)).json;
    assert.equal(st.storage, 'remote');
  } finally {
    await first.stop(); // veri klasörü de silinir: Render uyuyup uyanmış gibi
  }

  const second = await startServer(env);
  t.after(() => second.stop());
  const token = await second.token();
  const st = (await second.api('GET', '/admin/api/state', undefined, token)).json;
  assert.equal(st.bans.some((b) => b.ip === SCHOOL), false, 'kaldırılan ban geri gelmemeli');
  assert.equal(st.bans.some((b) => b.ip === BAD), true, 'konan ban kalmalı');
  // Aynı okuldan iki öğrenci birlikte girebilir
  const a = second.connect({ ip: SCHOOL, cid: 'okul-ogrenci-0003' });
  await a.join({ name: 'Ali' });
  const b = second.connect({ ip: SCHOOL, cid: 'okul-ogrenci-0004' });
  await b.join({ name: 'Ayşe' });
  assert.equal(b.has('banned') || a.has('banned'), false);
});
