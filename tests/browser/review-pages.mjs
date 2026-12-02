// 팀 검수 화면 시험 (모의 Supabase). 실제 로그인·권한은 tests/browser/review-local.mjs(로컬 Supabase)로 시험한다.
// 저장소 루트에서 python3 -m http.server 8777 후 실행.
// 확인: 위 탭, 로그인 → 검수자 확인, 출입구 대기 승인, 막힘·주의 구역 승인 뒤 해소·반려(이유 필수)와 다시 승인.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url = process.env.REVIEW_TEST_URL || 'http://127.0.0.1:8777/review-test/';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true});
try {
  const page = await browser.newPage({viewport: {width: 390, height: 844}}); const errors = []; page.on('pageerror', e => errors.push(e.message));
  const now = new Date().toISOString();
  const rows = {
    entrances_test: [{id: 'e1', created_at: now, recorded_at: now, building_name: '시험 건물', entrance_name: '정문', pin_lat: 37.382, pin_lon: 126.67,
      stairs: 'no', stairs_count: 0, ramp: 'yes', threshold: 'no', threshold_cm: 0, door_type: 'automatic', opening_hours: null, note: null, photo_path: null, status: 'pending'}],
    hazards_test: [{id: 'h1', created_at: now, kind: 'block', severity: 'blocked', title: '차량·물건', note: null, lat: 37.3826, lon: 126.6705,
      radius_m: 10, starts_at: now, ends_at: now, photo_path: null, status: 'approved'}],
  };
  const calls = [];
  // 저장소의 config.js 대신 모의 프로젝트
  await page.route(/\/config\.js$/, r => r.fulfill({status: 200, contentType: 'application/javascript',
    body: 'window.ENTRANCE_CONFIG = {url: "https://test-project.supabase.co", key: "sb_publishable_testonly"};'}));
  await page.route(/openstreetmap/, r => r.fulfill({status: 204}));
  await page.route('https://test-project.supabase.co/**', async route => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname;
    const json = (status, body) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
    if (path === '/auth/v1/token') return json(200, {access_token: 'access', refresh_token: 'refresh', expires_in: 3600, user: {id: 'u1', email: 'reviewer@example.test'}});
    if (path === '/auth/v1/logout') return route.fulfill({status: 204});
    if (path === '/rest/v1/rpc/is_entrance_reviewer_test') return json(200, true);
    if (path === '/rest/v1/rpc/review_hazard_test' || path === '/rest/v1/rpc/review_entrance_test') {
      const b = JSON.parse(req.postData()); calls.push({fn: path.split('/').pop(), ...b});
      const table = path.includes('hazard') ? 'hazards_test' : 'entrances_test';
      rows[table].find(r => r.id === b.p_id).status = b.p_status;
      return route.fulfill({status: 204});
    }
    const table = path.split('/').pop();
    if (rows[table]) return json(200, rows[table].filter(r => `eq.${r.status}` === u.searchParams.get('status')));
    return json(404, {message: 'not mocked'});
  });
  await page.goto(url, {waitUntil: 'networkidle'});
  assert.deepEqual(await page.locator('.rtabs .rtab').allInnerTexts(), ['막힘·주의', '출입구', '팀 검수']);
  assert.equal(await page.locator('.rtabs [aria-current=page]').innerText(), '팀 검수');
  assert.equal(new URL(await page.locator('.rtabs a[data-tab=hazard]').getAttribute('href'), page.url()).pathname, '/hazard-test/');

  // 로그인 → 검수자 확인 → 출입구 대기 목록
  await page.fill('#email', 'reviewer@example.test'); await page.fill('#password', 'mock-only-password');
  await page.click('#login-button');
  await page.locator('#review-content').waitFor({state: 'visible'});
  await page.locator('.item').first().click();
  await page.click('#approve');
  await page.waitForFunction(() => /없습니다/.test(document.querySelector('#count').textContent));
  assert.deepEqual(calls.at(-1), {fn: 'review_entrance_test', p_id: 'e1', p_status: 'approved', p_note: null});

  // 막힘·주의: 승인된(바로 공개된) 막힘을 해소로 내리거나 반려할 수 있다
  await page.selectOption('#source', 'hazard'); await page.selectOption('#filter', 'approved');
  await page.locator('.item').first().click();
  assert.match(await page.locator('#detail').innerText(), /종류\s*막힘/);
  assert.equal(await page.locator('#approve').count(), 0);
  await page.click('#reject');
  assert.match(await page.locator('#message').innerText(), /반려 이유/);
  assert.equal(calls.length, 1);
  await page.click('#resolve');
  await page.waitForFunction(() => /없습니다/.test(document.querySelector('#count').textContent));
  assert.deepEqual(calls.at(-1), {fn: 'review_hazard_test', p_id: 'h1', p_status: 'resolved', p_note: null});
  assert.match(await page.locator('#message').innerText(), /해소로 처리/);

  // 해소된 것은 다시 승인할 수 있다
  await page.selectOption('#filter', 'resolved');
  await page.locator('.item').first().click();
  await page.click('#reapprove');
  await page.waitForFunction(() => /없습니다/.test(document.querySelector('#count').textContent));
  assert.equal(calls.at(-1).p_status, 'approved');

  // 반려는 이유와 함께
  await page.selectOption('#filter', 'approved');
  await page.locator('.item').first().click();
  await page.fill('#review-note', '사진이 다른 곳');
  await page.click('#reject');
  await page.waitForFunction(() => /없습니다/.test(document.querySelector('#count').textContent));
  assert.deepEqual(calls.at(-1), {fn: 'review_hazard_test', p_id: 'h1', p_status: 'rejected', p_note: '사진이 다른 곳'});
  await page.screenshot({path: '/tmp/review-pages-mobile.png', fullPage: true});
  assert.deepEqual(errors, []);
  console.log('PASS: 위 탭, 로그인과 검수자 확인, 출입구 대기 승인, 승인된 막힘 해소·반려(이유 필수)·다시 승인, JS 오류 없음');
} finally { await browser.close(); }
