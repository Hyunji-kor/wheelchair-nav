// 길찾기 + 제보 화면 연결 시험. 모의 Supabase만 쓰고 실제 기록을 남기지 않는다.
// 저장소 루트에서 python3 -m http.server 8777 후 실행.
// 확인: 막힘 제보 칸 피하기, 주의 구역 경고, '여기 막힘 신고' → 제보 화면(막힘) → 돌아오면 같은 경로, 이용자 확인으로 내림.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url = process.env.NAV_TEST_URL || 'http://127.0.0.1:8777/';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true});
try {
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  // 저장소의 config.js에는 실제 프로젝트 공개 키가 있다. 시험은 모의 서버만 쓰도록 비운다
  await page.route(/\/(nav-)?config\.js$/, r => r.fulfill({status: 200, contentType: 'application/javascript', body: 'window.HAZARD_CONFIG = {}; window.ENTRANCE_CONFIG = {}; window.NAV_CONFIG = {};'}));
  let active = []; const votes = [];
  await ctx.route(/tile\.openstreetmap/, r => r.fulfill({status: 204}));
  await ctx.route('https://test-project.supabase.co/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const json = (status, body) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
    if (path.endsWith('/rpc/active_hazards_test')) return json(200, active);
    if (path.endsWith('/rpc/vote_hazard_test')) {
      const v = JSON.parse(req.postData()); votes.push(v);
      const h = active.find(x => x.id === v.p_id);
      if (v.p_vote === 'gone' && h.kind === 'block') { active = active.filter(x => x !== h); return json(200, [{still: 0, gone: 1, status: 'resolved'}]); }
      return json(200, [{still: 1, gone: 0, status: 'approved'}]);
    }
    return json(404, {message: 'not mocked'});
  });
  await page.goto(url, {waitUntil: 'networkidle'});
  await page.evaluate(() => localStorage.setItem('entrance.test.config', JSON.stringify({url: 'https://test-project.supabase.co', key: 'sb_publishable_testonly'})));
  await page.reload({waitUntil: 'networkidle'});

  // 송도학사 A → 도서관 1층 (제보 없음)
  await page.click('#f-dest'); await page.fill('#dest-search', '도서관'); await page.click('#s-list li.e >> text=1층 출입문');
  await page.click('#f-start'); await page.fill('#dest-search', '송도학사 A'); await page.click('#s-list li.e >> nth=0');
  const base = await page.locator('#result .big').innerText();
  const mid = await page.evaluate(() => { const id = route[Math.floor(route.length / 2)]; return {id, c: nodes.get(id).center}; });
  const now = Date.now(), iso = t => new Date(t).toISOString();

  // 경로 가운데에 막힘(반경 10m) → 그 칸을 피한다
  active = [{id: 'b1', created_at: iso(now), kind: 'block', severity: 'blocked', title: '차량·물건', note: null, lat: mid.c[0], lon: mid.c[1],
    radius_m: 10, starts_at: iso(now), ends_at: iso(now + 3600e3), photo_path: null, still: 0, gone: 0}];
  await page.evaluate(() => refreshReports());
  const avoided = await page.evaluate(id => ({has: route ? route.includes(id) : null, blocked: isBlocked(id)}), mid.id);
  assert.equal(avoided.blocked, true); assert.equal(avoided.has, false);
  assert.match(await page.locator('#reports').innerText(), /막힘·통행 불가 1곳을 피해서 안내합니다: 차량·물건/);
  const detour = await page.locator('#result .big').innerText();   // 추천 경로는 비용 기준이라 거리는 짧아질 수도 있다
  assert.match(detour, /^\d+m$/);

  // 막힘이 사라지고 같은 자리에 '주의' 구역 → 원래 경로 + 경고
  active = [{id: 'c1', created_at: iso(now), kind: 'damage', severity: 'caution', title: '보도블록 들뜸', note: null, lat: mid.c[0], lon: mid.c[1],
    radius_m: 10, starts_at: iso(now), ends_at: null, photo_path: null, still: 0, gone: 0}];
  await page.evaluate(() => refreshReports());
  assert.equal(await page.locator('#result .big').innerText(), base);
  assert.match(await page.locator('#result-more').innerText(), /주의 구역 1곳을 지납니다: 보도블록 들뜸/);

  // 지도 팝업에서 이용자 확인
  await page.click('#result-more a[data-h="c1"]');
  await page.click('.hzpop button:has-text("아직 있어요")');
  await page.waitForFunction(() => /아직 있어요 1/.test(document.querySelector('.hzpop').innerText));
  assert.equal(votes.at(-1).p_vote, 'still'); assert.match(votes.at(-1).p_client, /^[0-9a-f-]{36}$/);

  // '여기 막힘 신고' → 제보 화면(막힘, 출발지 위치) → 취소 → 길찾기로 돌아가기 → 같은 출발·도착
  await page.evaluate(() => showView('route'));
  await page.click('#btn-report');
  await page.waitForURL(/hazard-test\/#mode=block&at=[0-9.]+,[0-9.]+&from=nav$/);
  await page.waitForFunction(() => typeof state !== 'undefined' && state.flow === 'block' && state.pin);
  await page.click('text=취소');
  await page.click('text=길찾기로 돌아가기');
  await page.waitForFunction(() => typeof route !== 'undefined' && route && document.querySelector('#result .big'));
  assert.match(await page.locator('#f-start').innerText(), /송도학사 A/);
  assert.match(await page.locator('#f-dest').innerText(), /1층 출입문/);
  assert.equal(await page.locator('#result .big').innerText(), base);

  // 막힘은 '없어졌어요' 한 표로 내려가고 경로가 돌아온다
  active = [Object.assign({}, active[0], {id: 'b2', kind: 'block', severity: 'blocked', title: '행사·통제', ends_at: iso(now + 3600e3)})];
  await page.evaluate(() => refreshReports());
  assert.notEqual(await page.evaluate(id => route.includes(id), mid.id), true);
  await page.evaluate(() => openHazard(hazards[0]));
  await page.click('.hzpop button:has-text("없어졌어요")');
  await page.waitForFunction(() => !hazards.length && route);
  assert.equal(await page.locator('#result .big').innerText(), base);

  assert.deepEqual(errors, []);
  console.log(`PASS: 막힘 칸 피함(${base} → ${detour}), 주의 구역 경고, 이용자 확인, 막힘 신고 → 제보 화면 → 돌아와 같은 경로, 막힘 한 표 해소, JS 오류 없음`);
} finally { await browser.close(); }
