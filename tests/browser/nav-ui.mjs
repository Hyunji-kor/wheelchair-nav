// 길찾기 화면 시험. 저장소 루트에서 HTTP 서버를 띄운 뒤 실행한다: python3 -m http.server 8777
// 지도 타일과 Supabase는 막는다(운영 기록을 쓰지 않음).
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url = process.env.NAV_TEST_URL || 'http://127.0.0.1:8777/';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true});
try {
  const page = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route(/tile\.openstreetmap|supabase/, r => r.fulfill({status: 204}));
  await page.goto(url, {waitUntil: 'networkidle'});
  assert.equal(await page.locator('#sheet').isHidden(), true);   // 처음에는 아래 시트 없이 지도만

  // 도착: 위 도착 칸 → 검색 → 출입구
  await page.click('#f-dest'); await page.fill('#dest-search', '도서관');
  await page.click('#s-list li.e >> text=1층 출입문');
  assert.match(await page.locator('#f-dest').innerText(), /언더우드 기념도서관 · 1층 출입문/);
  assert.match(await page.locator('#result').innerText(), /출발지를 정하면/);

  // 출발: 위 출발 칸 → 검색 → 출입구
  await page.click('#f-start'); await page.fill('#dest-search', '송도학사 A');
  await page.click('#s-list li.e >> nth=0');
  const rec = await page.locator('#result .big').innerText();
  assert.match(rec, /^\d+m$/);
  await page.click('#m-short');
  const shortest = await page.locator('#result .big').innerText();
  assert.ok(parseInt(shortest) <= parseInt(rec), `최단 ${shortest} > 추천 ${rec}`);
  await page.click('#m-rec');

  // 칸(격자)은 기본으로 숨기고, 경로를 편한 정도로 칠한다
  assert.equal(await page.evaluate(() => map.hasLayer(cellLayer)), false);
  assert.match(await page.locator('#result').innerText(), /편함 \d+m/);
  assert.ok(await page.evaluate(() => routeLayer.getLayers().length > 3));
  await page.click('#btn-layers'); await page.click('#l-slope');
  assert.equal(await page.evaluate(() => map.hasLayer(cellLayer)), true);
  await page.click('#l-off'); await page.click('#btn-layers');
  assert.equal(await page.evaluate(() => map.hasLayer(cellLayer)), false);

  // 아래 시트: 지도를 누르면 접히고, 손잡이를 누르면 다시 보통 → 펼침
  await page.evaluate(() => map.fire('click', {latlng: map.getCenter()}));
  assert.equal(await page.evaluate(() => sheetState()), 0);
  await page.click('#sheet-handle'); assert.equal(await page.evaluate(() => sheetState()), 1);
  await page.click('#sheet-handle'); assert.equal(await page.evaluate(() => sheetState()), 2);
  await page.click('#sheet-handle'); assert.equal(await page.evaluate(() => sheetState()), 1);

  // 도착 칸을 다시 누르면 출입구 정보
  await page.click('#f-dest');
  const info = await page.locator('#entrance').innerText();
  assert.match(info, /1층 출입문/); assert.match(info, /회전문/); assert.match(info, /같은 건물의 다른 출입구/);

  // 출발·도착 바꾸기
  await page.click('#btn-swap');
  assert.match(await page.locator('#f-start').innerText(), /언더우드 기념도서관/);
  assert.match(await page.locator('#f-dest').innerText(), /송도학사 A/);


  // 지도 회전: 돌아가 있으면 나침반 단추가 나오고, 누르면 북쪽이 위로
  assert.equal(await page.locator('#btn-north').isHidden(), true);
  await page.evaluate(() => map.setBearing(45));
  assert.equal(await page.locator('#btn-north').isVisible(), true);
  await page.click('#btn-north');
  assert.equal(await page.evaluate(() => map.getBearing()), 0);
  assert.equal(await page.locator('#btn-north').isHidden(), true);

  // 시트 닫기(X): 경로를 지우고 지도만 남긴다
  await page.click('#sheet-close');
  assert.equal(await page.locator('#sheet').isHidden(), true);
  assert.match(await page.locator('#f-dest').innerText(), /도착할 건물/);
  assert.equal(await page.evaluate(() => route), null);
  // 지도 점(출입구 정보)도 X로 닫힌다
  await page.evaluate(() => showPlace(D.entrances.find(e => e.kind === 'entrance')));
  assert.equal(await page.locator('#sheet').isVisible(), true);
  await page.click('#sheet-close');
  assert.equal(await page.locator('#sheet').isHidden(), true);

  assert.deepEqual(errors, []);
  console.log(`PASS: 검색으로 도착·출발, 추천 ${rec} / 최단 ${shortest}, 칸 숨김·경로 색, 지도 회전, 시트 접기·X 닫기, 출입구 정보, 바꾸기, JS 오류 없음`);
} finally { await browser.close(); }
