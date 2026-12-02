// 주의 구역 제보 화면 시험. 모의 Supabase만 쓰고 실제 기록을 남기지 않는다.
// 저장소 루트에서 python3 -m http.server 8777 후 실행. 실제 권한은 sql/testing/test-hazards-rls.sql로 시험한다.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const url = process.env.HAZARD_TEST_URL || 'http://127.0.0.1:8777/hazard-test/';
const sql = fs.readFileSync(new URL('../../sql/testing/hazards-test-setup.sql', import.meta.url), 'utf8');
const insertable = new Set(sql.match(/grant insert \(([^)]*)\)\s+on public\.hazards_test/)[1].split(',').map(s => s.trim()));
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true});
try {
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, geolocation: {latitude: 37.38232, longitude: 126.67098, accuracy: 8}, permissions: ['geolocation']});
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  const posts = []; let duplicate = false; const votes = [];
  const approved = [{id: '11111111-1111-4111-8111-111111111111', created_at: new Date().toISOString(), kind: 'construction', severity: 'blocked',
    title: '모의 공사', note: null, lat: 37.3824, lon: 126.6708, radius_m: 20, starts_at: new Date().toISOString(), ends_at: null, photo_path: null, still: 0, gone: 0}];
  await page.route(/tile\.openstreetmap/, r => r.fulfill({status: 204}));
  await page.route('https://test-project.supabase.co/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = (status, body) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
    if (path.endsWith('/rpc/active_hazards_test')) return json(200, approved);
    if (path.endsWith('/rpc/vote_hazard_test')) { votes.push(JSON.parse(req.postData())); return json(200, [{still: 1, gone: 0, status: 'approved'}]); }
    if (path === '/rest/v1/hazards_test') {
      posts.push(JSON.parse(req.postData()));
      return duplicate ? json(409, {code: '23505', message: 'duplicate key value violates unique constraint "hazards_test_pkey"'}) : route.fulfill({status: 201, body: ''});
    }
    return json(404, {message: 'not mocked'});
  });
  // 출입구 검수 시험에 저장된 설정을 그대로 쓴다
  await page.goto(url, {waitUntil: 'networkidle'});
  assert.match(await page.locator('#sheet').innerText(), /처음 한 번 설정/);
  await page.evaluate(() => localStorage.setItem('entrance.test.config', JSON.stringify({url: 'https://test-project.supabase.co', key: 'sb_publishable_testonly'})));
  await page.reload({waitUntil: 'networkidle'});
  assert.match(await page.locator('#sheet').innerText(), /지금 표시 중 1곳/);
  assert.ok(await page.evaluate(() => checkKey('sb_secret_testonly').length > 0));
  assert.equal(new URL(await page.locator('header a >> nth=0').getAttribute('href'), page.url()).pathname, '/');

  // 승인된 구역 확인
  await page.click('ul.list li'); await page.click('.pop button:has-text("아직 있어요")');
  await page.waitForFunction(() => /아직 있어요 1/.test(document.querySelector('.pop').innerText));
  assert.equal(votes[0].p_vote, 'still'); assert.match(votes[0].p_client, /^[0-9a-f-]{36}$/);

  // 제보 다섯 단계
  await page.click('text=+ 새 주의 구역 제보');
  await page.waitForFunction(() => state.pin);
  await page.click('text=다음: 종류');
  await page.click('.chips >> text=노면 파손'); await page.click('text=주의하면 지나갈 수 있음');
  await page.click('text=다음: 사진'); await page.click('text=사진 없이 다음');
  await page.click('.chips >> text=고칠 때까지'); await page.click('text=다음: 확인');
  await page.click('text=제보하기');
  await page.waitForFunction(() => /접수했습니다/.test(document.getElementById('sheet').innerText));
  const rec = posts[0];
  assert.equal(rec.status, 'pending'); assert.equal(rec.kind, 'damage'); assert.equal(rec.severity, 'caution');
  assert.equal(rec.title, '노면 파손'); assert.equal(rec.ends_at, null); assert.equal(rec.radius_m, 10);
  for (const k of Object.keys(rec)) assert.ok(insertable.has(k), `서버가 받지 않는 열: ${k}`);

  // 응답이 끊긴 뒤 재전송: 같은 ID의 고유키 충돌은 성공으로 처리
  duplicate = true;
  await page.evaluate(async r => { await queuePut({record: r, photo: null}); await flush(); }, rec);
  assert.equal(await page.evaluate(async () => (await queueAll()).length), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: 출입구 시험 설정 공유, 승인 구역 표시, 이용자 확인, 다섯 단계 제보(대기), 허용 열만 전송, 재전송 중복 처리, JS 오류 없음');
} finally { await browser.close(); }
