// 제보 화면(막힘 + 주의 구역) 시험. 모의 Supabase만 쓰고 실제 기록을 남기지 않는다.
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
  const posts = []; let duplicate = false, limited = false; const votes = []; const uploads = [];
  // 저장소의 config.js에는 실제 프로젝트 공개 키가 있다. 시험은 모의 서버만 쓰도록 비운다
  await page.route(/\/(nav-)?config\.js$/, r => r.fulfill({status: 200, contentType: 'application/javascript', body: 'window.HAZARD_CONFIG = {}; window.ENTRANCE_CONFIG = {}; window.NAV_CONFIG = {};'}));
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const approved = [{id: '11111111-1111-4111-8111-111111111111', created_at: new Date().toISOString(), kind: 'construction', severity: 'blocked',
    title: '모의 공사', note: null, lat: 37.3824, lon: 126.6708, radius_m: 20, starts_at: new Date().toISOString(), ends_at: null, photo_path: null, still: 0, gone: 0}];
  await page.route(/tile\.openstreetmap/, r => r.fulfill({status: 204}));
  await page.route('https://test-project.supabase.co/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = (status, body) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
    if (path.endsWith('/rpc/active_hazards_test')) return json(200, approved);
    if (path.startsWith('/storage/v1/object/hazard-photos-test/')) { uploads.push(path); return json(200, {Key: path}); }
    if (path.endsWith('/rpc/vote_hazard_test')) { votes.push(JSON.parse(req.postData())); return json(200, [{still: 1, gone: 0, status: 'approved'}]); }
    if (path === '/rest/v1/hazards_test') {
      const rec = JSON.parse(req.postData());
      if (limited) return json(400, {code: 'P0001', hint: 'daily_limit_client', message: '이 휴대폰으로는 하루 20건까지 제보할 수 있습니다. 내일 다시 보내 주세요'});
      posts.push(rec);
      if (!duplicate && rec.kind === 'block') approved.unshift(Object.assign({}, rec, {created_at: new Date().toISOString(), still: 0, gone: 0}));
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
  // 위 탭: 막힘·주의(지금) | 출입구 | 팀 검수, 고르는 카드의 출입구도 같은 화면으로
  assert.deepEqual(await page.locator('.rtabs .rtab').allInnerTexts(), ['막힘·주의', '출입구', '팀 검수']);
  assert.equal(await page.locator('.rtabs [aria-current=page]').innerText(), '막힘·주의');
  assert.equal(new URL(await page.locator('.rtabs a[data-tab=entrance]').getAttribute('href'), page.url()).pathname, '/entrance/');
  assert.equal(new URL(await page.locator('.rtabs a[data-tab=review]').getAttribute('href'), page.url()).pathname, '/review-test/');
  assert.equal(new URL(await page.locator('.card.ent').getAttribute('href'), page.url()).pathname, '/entrance/');

  // 승인된 구역 확인
  await page.click('ul.list li'); await page.click('.pop button:has-text("아직 있어요")');
  await page.waitForFunction(() => /아직 있어요 1/.test(document.querySelector('.pop').innerText));
  assert.equal(votes[0].p_vote, 'still'); assert.match(votes[0].p_client, /^[0-9a-f-]{36}$/);

  // 주의 구역 제보 다섯 단계
  await page.click('.card.caution');
  await page.waitForFunction(() => state.pin);
  await page.click('text=다음: 종류');
  await page.click('.chips >> text=노면 파손'); await page.click('text=주의하면 지나갈 수 있음');
  await page.click('text=다음: 사진'); await page.click('text=사진 없이 다음');
  await page.click('.chips >> text=고칠 때까지'); await page.click('text=다음: 확인');
  // 처음 제보: 안내가 펼쳐져 있고, 동의하기 전에는 보낼 수 없다
  assert.equal(await page.locator('details.rconsent').getAttribute('open'), '');
  assert.match(await page.locator('details.rconsent').innerText(), /공개하지 않고 팀만 봅니다[\s\S]*하루 20건/);
  assert.ok(await page.locator('button:has-text("제보하기")').isDisabled());
  await page.check('#report-consent');
  assert.ok(await page.locator('button:has-text("제보하기")').isEnabled());
  await page.click('text=제보하기');
  await page.waitForFunction(() => /접수했습니다/.test(document.getElementById('sheet').innerText));
  const rec = posts[0];
  assert.equal(rec.status, 'pending'); assert.equal(rec.kind, 'damage'); assert.equal(rec.severity, 'caution');
  assert.equal(rec.title, '노면 파손'); assert.equal(rec.ends_at, null); assert.equal(rec.radius_m, 10);
  for (const k of Object.keys(rec)) assert.ok(insertable.has(k), `서버가 받지 않는 열: ${k}`);

  // 막힘 신고: 길찾기에서 넘어온 링크(#mode=block&at=) → 이유·사진 → 바로 표시
  await page.goto('about:blank'); await page.goto(url + '#mode=block&at=37.38260,126.67050', {waitUntil: 'networkidle'});
  await page.waitForFunction(() => state.flow === 'block' && state.pin && Math.abs(state.pin.lat - 37.3826) < 1e-6);
  assert.ok(await page.evaluate(() => document.body.classList.contains('flow-block')));
  assert.equal(await page.locator('.chips button').count(), 2);   // 반경은 5·10m만
  await page.click('text=다음: 이유·사진');
  await page.click('.chips >> text=차량·물건');
  await page.setInputFiles('input[type=file]', {name: 'block.png', mimeType: 'image/png', buffer: PNG});
  await page.waitForFunction(() => state.photo);
  await page.fill('textarea', '왼쪽 보도는 지나갈 수 있음');
  // 한 번 동의했으면 기억한다: 안내는 접혀 있고 바로 보낼 수 있다
  assert.equal(await page.locator('details.rconsent').getAttribute('open'), null);
  assert.ok(await page.locator('button:has-text("막힘 신고하기")').isEnabled());
  await page.click('text=막힘 신고하기');
  await page.waitForFunction(() => /막힘을 알렸습니다/.test(document.getElementById('sheet').innerText));
  const blk = posts.at(-1);
  assert.equal(blk.kind, 'block'); assert.equal(blk.status, 'approved'); assert.equal(blk.severity, 'blocked');
  assert.equal(blk.title, '차량·물건'); assert.equal(blk.radius_m, 10); assert.equal(blk.note, '왼쪽 보도는 지나갈 수 있음');
  const mins = (Date.parse(blk.ends_at) - Date.parse(blk.starts_at)) / 60000;
  assert.ok(mins > 59 && mins <= 60, `막힘 기간 ${mins}분`);
  assert.match(blk.photo_path, new RegExp(`^\\d{4}-\\d{2}-\\d{2}/${blk.id}\\.jpg$`));
  assert.equal(uploads.length, 1);
  for (const k of Object.keys(blk)) assert.ok(insertable.has(k), `서버가 받지 않는 열: ${k}`);
  await page.waitForFunction(() => /분 남음/.test(document.querySelector('ul.list').innerText));
  assert.match(await page.locator('#sheet').innerText(), /막힘을 알렸습니다/);   // 목록을 새로 그려도 결과 문구는 남는다
  assert.match(await page.locator('ul.list li >> nth=0').innerText(), /차량·물건[\s\S]*막힘[\s\S]*분 남음/);
  // 오프라인 동안 끝난 막힘은 올리지 않고 버린다
  const n = posts.length;
  await page.evaluate(async r => { await queuePut({record: Object.assign({}, r, {id: crypto.randomUUID(), photo_path: null, ends_at: new Date(Date.now() - 1000).toISOString()}), photo: null}); await flush(); }, blk);
  assert.equal(posts.length, n); assert.equal(await page.evaluate(async () => (await queueAll()).length), 0);

  // 서버 하루 제한에 걸리면 이유를 보여 주고 휴대폰에 남겨 두었다가, 풀리면 올린다
  limited = true;
  await page.goto('about:blank'); await page.goto(url + '#mode=block&at=37.38260,126.67050', {waitUntil: 'networkidle'});
  await page.waitForFunction(() => state.flow === 'block' && state.pin);
  await page.click('text=다음: 이유·사진'); await page.click('text=막힘 신고하기');
  await page.waitForFunction(() => /하루 20건까지/.test(document.getElementById('sheet').innerText));
  assert.match(await page.locator('#queue').innerText(), /전송 대기 1건/);
  limited = false; await page.evaluate(() => flush());
  assert.equal(await page.evaluate(async () => (await queueAll()).length), 0);
  assert.ok(posts.every(p => /^[0-9a-f-]{36}$/.test(p.client_id)));

  // 응답이 끊긴 뒤 재전송: 같은 ID의 고유키 충돌은 성공으로 처리
  duplicate = true;
  await page.evaluate(async r => { await queuePut({record: r, photo: null}); await flush(); }, rec);
  assert.equal(await page.evaluate(async () => (await queueAll()).length), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: 위 탭(막힘·주의|출입구|팀 검수), 동의 전 보내기 막음·동의 기억, 하루 제한 문구와 보관 후 재전송, 출입구 시험 설정 공유, 승인 구역 표시, 이용자 확인, 다섯 단계 제보(대기), 막힘 링크·이유·사진·바로 표시(60분), 끝난 막힘 버림, 허용 열만 전송, 재전송 중복 처리, JS 오류 없음');
} finally { await browser.close(); }
