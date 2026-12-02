// 길찾기 화면 시험. 저장소 루트에서 HTTP 서버를 띄운 뒤 실행한다: python3 -m http.server 8777
// 지도 타일과 Supabase는 막는다(운영 기록을 쓰지 않음).
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url = process.env.NAV_TEST_URL || 'http://127.0.0.1:8777/';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true});
try {
  const page = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  // 저장소의 config.js에는 실제 프로젝트 공개 키가 있다. 시험은 모의 서버만 쓰도록 비운다
  await page.route(/\/(nav-)?config\.js$/, r => r.fulfill({status: 200, contentType: 'application/javascript', body: 'window.HAZARD_CONFIG = {}; window.ENTRANCE_CONFIG = {}; window.NAV_CONFIG = {};'}));
  await page.route(/tile\.openstreetmap|supabase/, r => r.fulfill({status: 204}));
  await page.goto(url, {waitUntil: 'networkidle'});
  assert.equal(await page.locator('#sheet').isHidden(), true);   // 처음에는 아래 시트 없이 지도만

  // 횡단보도 그림이 켜져 있어도 지도에서 출입구를 누를 수 있다.
  const entrancePoint = await page.evaluate(() => {
    const entrance = D.entrances.find(e => e.target === 11146);
    const location = [entrance.lat, entrance.lon];
    map.setView(location, 19, {animate:false});
    const {x, y} = map.latLngToContainerPoint(location);
    return {x, y};
  });
  await page.touchscreen.tap(entrancePoint.x, entrancePoint.y);
  assert.equal(await page.evaluate(() => view), 'ent');
  assert.match(await page.locator('#entrance').innerText(), /자유관A 출입구/);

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
  assert.match(await page.locator('.route-key').innerText(), /흔들림 지수\s+1\.824 이상 · 실측 기준 상위 약 20%/);
  assert.ok(await page.evaluate(() => remainingRoute.size > 1));
  assert.equal(await page.evaluate(() => routeComfortColor(null)), '#778396');
  assert.deepEqual(await page.evaluate(() => [0.630, 0.631, 0.948, 1.356, 1.823, 1.824].map(routeComfortColor)),
    ['#1a9850', '#91cf60', '#fee08b', '#fc8d59', '#fc8d59', '#d73027']);
  await page.click('#btn-layers');
  assert.match(await page.locator('#legend').innerText(), /수직 가속도 RMS와 10m당 충격 횟수/);
  const comfortPopups = await page.evaluate(() => [
    cellInfo(D.nodes.find(n => n.comfort_from === "측정" && n.comfort >= COMFORT_RED)),
    cellInfo(D.nodes.find(n => n.comfort_from === "길망 IDW" && n.comfort >= COMFORT_RED))
  ]);
  assert.match(comfortPopups[0], /수직 가속도 RMS \d+\.\d+ m\/s².*충격 \d+\.\d+ 회\/10m/);
  assert.match(comfortPopups[1], /길망 IDW/);
  assert.doesNotMatch(comfortPopups[1], /수직 가속도 RMS/);
  assert.ok(await page.evaluate(() => crossingPaths.length > 0 && map.hasLayer(crossingLayer)));
  await page.uncheck('#l-crossings');
  assert.equal(await page.evaluate(() => map.hasLayer(crossingLayer)), false);
  await page.check('#l-crossings');
  assert.equal(await page.evaluate(() => map.hasLayer(crossingLayer)), true);
  await page.click('#btn-layers');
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
  const buildingDrift = await page.evaluate(() => {
    const layer = buildingLayers.get("자유관 A")[0];
    const center = layer.getBounds().getCenter();
    const vertex = layer.getLatLngs()[0][0];
    map.setView(center, 18.25, {animate:false});
    const marker = L.marker(vertex, {icon:dotIcon("blue"), interactive:false}).addTo(map);
    const errors = [];
    for (const [bearing, zoom] of [[24, 18.4], [53, 18.7], [78, 18.9]]) {
      map.setBearing(bearing);
      map._move(center, zoom, {pinch:true, round:false});
      const path = layer.getElement();
      const p = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
      const pin = marker.getElement().getBoundingClientRect();
      errors.push(Math.hypot(p.x - pin.left - pin.width / 2, p.y - pin.top - pin.height / 2));
    }
    marker.remove();
    map.setBearing(0);
    map.setView(center, 18, {animate:false});
    return Math.max(...errors);
  });
  assert.ok(buildingDrift < 2, `회전·확대 중 건물 윤곽 오차 ${buildingDrift}px`);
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
  // 지혜관 A–자유관 A에서 보행만 계단을 지나고, 벽과 막힘 신고는 두 경로에 공통으로 적용된다.
  await page.evaluate(() => {
    setStartEnt(D.entrances.find(e => e.target === 16480));
    chooseDest(D.entrances.find(e => e.target === 11146));
  });
  const accessible = parseInt(await page.locator('#result .big').innerText());
  const goesByStairs = () => page.evaluate(() => route.some(id => nodes.get(id).parent === 3686));
  assert.equal(await goesByStairs(), false);
  assert.ok(await page.locator('.route-slope').count() > 0);
  await page.click('#m-short');
  const pedestrian = parseInt(await page.locator('#result .big').innerText());
  assert.ok(pedestrian < accessible);
  assert.equal(await goesByStairs(), true);
  assert.match(await page.locator('#result-more').innerText(), /보행 전용 구간/);
  const checks = await page.evaluate(() => {
    const wallLinks = [[8249, 8447], [10625, 10823]].every(([a, b]) => !adj.get(a).some(([id]) => id === b));
    const stairs = new Set(D.nodes.filter(n => n.parent === 3686).map(n => n.id));
    for (const id of stairs) reported.set(id, {});
    const reroute = dijkstra(start.node, dest.target, "short");
    return {wallLinks, blockedStairs: reroute?.every(id => !stairs.has(id))};
  });
  assert.deepEqual(checks, {wallLinks: true, blockedStairs: true});

  // 지도에서 건물을 먼저 눌러도 출발지와 모드에 맞춰 가장 가까운 출입구를 고른다.
  await page.reload({waitUntil:'networkidle'});
  const buildingPoint = await page.evaluate(() => {
    const location = [37.38260215, 126.66922742];
    map.setView(location, 19, {animate:false});
    const {x, y} = map.latLngToContainerPoint(location);
    return {x, y};
  });
  await page.touchscreen.tap(buildingPoint.x, buildingPoint.y);
  assert.equal(await page.evaluate(() => dest.kind), 'building');
  assert.equal(await page.evaluate(() => dest.building), '자유관 A');
  assert.ok(await page.evaluate(() => buildingLayers.get(dest.building).every(layer => layer.options.weight === 2)));
  await page.click('#f-start');
  await page.fill('#dest-search', '지혜관 A');
  await page.locator('#s-list li.e').first().click();
  assert.equal(await page.evaluate(() => dest.target), 11146);
  assert.equal(await page.evaluate(() => dest.recommended), true);
  await page.click('#m-short');
  assert.equal(await page.evaluate(() => dest.target), 14307);
  await page.click('#m-rec');
  await page.evaluate(() => { reported.set(dest.target, {}); plan(); });
  assert.equal(await page.evaluate(() => dest.target), 12331);
  await page.evaluate(() => { reported.clear(); });
  await page.click('#f-dest');
  await page.click('#p-search');
  await page.fill('#dest-search', '지혜관 C');
  await page.locator('.b-choice').filter({hasText:'지혜관 C'}).click();
  assert.match(await page.locator('#result-more').innerText(), /문 앞까지만 안내합니다/);
  assert.equal(await page.evaluate(() => dest.approach_only), true);
  await page.click('#m-short');
  assert.equal(await page.evaluate(() => dest.target), 3889);

  // 파워플랜트의 문턱은 표시하되 건물 선택 시 휠체어로 문 앞까지 안내한다.
  await page.reload({waitUntil:'networkidle'});
  const powerPlant = await page.evaluate(() => {
    setStartEnt(D.entrances.find(e => e.target === 20648));
    const location = [37.3804733, 126.6693661];
    map.setView(location, 19, {animate:false});
    const {x, y} = map.latLngToContainerPoint(location);
    return {x, y};
  });
  await page.touchscreen.tap(powerPlant.x, powerPlant.y);
  assert.equal(await page.evaluate(() => requestedBuilding.building), '파워플랜트');
  assert.match(await page.locator('#result .pill').innerText(), /출입구 앞까지/);
  assert.match(await page.locator('#result-more').innerText(), /문턱 2cm/);
  const powerEntry = await page.evaluate(() => {
    const pin = destLayer.getLayers()[0].getLatLng();
    return {building:dest.building, source:route[0], target:route.at(-1), recommended:dest.recommended, endpoint:routePoints.at(-1),
      anchor:nodes.get(19101).center, pin:[pin.lat,pin.lng]};
  });
  assert.equal(powerEntry.building, '파워플랜트');
  assert.equal(powerEntry.source, 20648);
  assert.equal(powerEntry.target, 19101);
  assert.equal(powerEntry.recommended, false);
  assert.deepEqual(powerEntry.endpoint, powerEntry.anchor);
  assert.deepEqual(powerEntry.pin, powerEntry.anchor);
  await page.click('#m-short');
  assert.deepEqual(await page.evaluate(() => routePoints.at(-1)), await page.evaluate(() => [dest.lat, dest.lon]));
  await page.click('#m-rec');
  await page.evaluate(() => { reported.set(19101, {}); plan(); });
  assert.equal(await page.evaluate(() => route), null);

  // 채플에서 진리관 C까지 회전과 확대를 해도 경로가 지리 좌표를 따르고 경사 표시가 겹치지 않는다.
  await page.evaluate(() => new Promise(resolve => {
    setStartEnt(D.entrances.find(e => e.target === 15535));
    map.once("moveend", resolve);
    chooseDest(D.entrances.find(e => e.target === 11967));
  }));
  await page.waitForFunction(() => !map._animatingZoom && !mapMoving);
  const routeDrift = await page.evaluate(() => {
    const center = L.latLng(routePoints[Math.floor(routePoints.length / 2)]);
    map.setView(center, 17.25, {animate:false});
    const line = routeLayer.getLayers().find(layer => layer.options.color === "#ffffff");
    const anchor = L.marker(line.getLatLngs()[0], {icon:dotIcon("blue"), interactive:false}).addTo(map);
    map.fire("movestart");
    let maxOffset = 0;
    for (const [bearing, zoom, offset] of [[18, 17.1, 8], [37, 16.9, 15], [61, 16.6, 21]]) {
      map.setBearing(bearing);
      map._move(L.latLng(center.lat + offset / 1e5, center.lng + offset / 1e5), zoom, {pinch:true, round:false});
      const path = line.getElement();
      const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
      const rect = anchor.getElement().getBoundingClientRect();
      maxOffset = Math.max(maxOffset, Math.hypot(point.x - rect.left - rect.width / 2, point.y - rect.top - rect.height / 2));
    }
    const labelsHidden = routeSlopePane.style.opacity === "0";
    anchor.remove();
    map.fire("moveend");
    return {maxOffset, labelsHidden};
  });
  assert.ok(routeDrift.maxOffset < 2, `회전·확대 중 경로 오차 ${routeDrift.maxOffset}px`);
  assert.ok(routeDrift.labelsHidden);
  await page.waitForFunction(() => routeSlopePane.style.opacity !== "0");
  const slopeLayout = await page.evaluate(() => {
    const labels = [...document.querySelectorAll(".route-slope span")];
    const rects = labels.filter(label => getComputedStyle(label).visibility !== "hidden").map(label => label.getBoundingClientRect());
    return {total:labels.length, visible:rects.length, overlapped:rects.some((a, i) => rects.slice(i+1).some(b =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom))};
  });
  assert.ok(slopeLayout.visible > 0 && slopeLayout.visible < slopeLayout.total);
  assert.equal(slopeLayout.overlapped, false);

  assert.deepEqual(errors, []);
  console.log(`PASS: 검색으로 도착·출발, 추천 ${rec} / 최단 ${shortest}, 칸 숨김·경로 색, 지도 회전, 시트 접기·X 닫기, 출입구 정보, 바꾸기, JS 오류 없음`);
} finally { await browser.close(); }
