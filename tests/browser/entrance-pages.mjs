// Run with Playwright available. Uses mocked Supabase; never writes production records.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const insertable=new Set(fs.readFileSync(new URL('../../sql/testing/entrances-test-setup.sql',import.meta.url),'utf8').match(/grant insert \(([^)]*)\)\s+on public\.entrances_test/)[1].split(',').map(s=>s.trim()));
const url=process.env.ENTRANCE_TEST_URL || 'http://127.0.0.1:8777/entrance/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try {
const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));let fail=false;let duplicate=false;const posts=[];
await page.route('https://test-project.supabase.co/**',async route=>{const req=route.request();if(req.method()==='POST'){posts.push({body:req.postData(),headers:req.headers()});await route.fulfill({status:fail?503:duplicate?409:201,contentType:'application/json',body:fail?'test unavailable':duplicate?JSON.stringify({code:'23505',message:'duplicate key violates entrances_test_pkey'}):''});}else await route.fulfill({status:200,contentType:'application/json',body:'[]'});});
await page.route('**/config.js',r=>r.fulfill({status:200,contentType:'application/javascript',body:'window.ENTRANCE_CONFIG={};'}));
await page.goto(url,{waitUntil:'networkidle'});
assert.match(await page.locator('#sheet').innerText(),/처음 한 번 설정/);
assert.equal(new URL(await page.locator('header a').first().getAttribute('href'),page.url()).pathname,'/');
await page.goto(url+'#url=https://test-project.supabase.co&key=sb_publishable_testonly',{waitUntil:'networkidle'});await page.reload({waitUntil:'networkidle'});
assert.equal(new URL(page.url()).hash,'');assert.match(await page.locator('body').innerText(),/누구나 출입구 정보를 제보/);
await page.waitForFunction(()=>buildings.length>0);
assert.ok(await page.evaluate(()=>checkKey('sb_secret_testonly').length>0));
assert.ok(await page.evaluate(()=>checkKey('eyJ.'+btoa(JSON.stringify({role:'service_role'}))+'.x').length>0));
fail=true;
await page.evaluate(async()=>{await queuePut({record:{id:'00000000-0000-4000-8000-000000000001',recorded_at:new Date().toISOString(),status:'approved',building_name:'자동 시험(모의 서버)',pin_lat:37.382,pin_lon:126.67},photo:null});await flush();});
assert.equal(await page.evaluate(async()=>(await queueAll()).length),1);
fail=false;await page.evaluate(()=>flush());
assert.equal(await page.evaluate(async()=>(await queueAll()).length),0);
assert.ok(posts.some(p=>p.headers.prefer==='return=minimal'));
assert.ok(posts.every(p=>JSON.parse(p.body).status==='pending'));
assert.equal(await page.evaluate(()=>CONFIG.table),'entrances_test');
assert.equal(new Set(posts.map(p=>JSON.parse(p.body).id)).size,1);
duplicate=true;
await page.evaluate(async()=>{await queuePut({record:{id:'00000000-0000-4000-8000-000000000001',recorded_at:new Date().toISOString(),building_name:'retry',pin_lat:37.382,pin_lon:126.67},photo:null});await flush();});
assert.equal(await page.evaluate(async()=>(await queueAll()).length),0);
await page.reload({waitUntil:'networkidle'});assert.ok(await page.evaluate(()=>CONFIG.url==='https://test-project.supabase.co'));
const manifest=await(await page.request.get(new URL('manifest.webmanifest',url).href)).json();assert.equal(manifest.start_url,'./');
// 위 탭과 휴대폰 ID
assert.deepEqual(await page.locator('.rtabs .rtab').allInnerTexts(),['막힘·주의','출입구','팀 검수']);
assert.equal(await page.locator('.rtabs [aria-current=page]').innerText(),'출입구');
assert.equal(new URL(await page.locator('.rtabs a[data-tab=hazard]').getAttribute('href'),page.url()).pathname,'/hazard-test/');
assert.equal(await page.locator('header a[href="../review-test/"]').count(),0);
assert.ok(posts.every(p=>/^[0-9a-f-]{36}$/.test(JSON.parse(p.body).client_id)));
const phone=await page.evaluate(()=>localStorage.getItem('hazard.client'));assert.ok(posts.every(p=>JSON.parse(p.body).client_id===phone));
// 서버 하루 30건 제한: 이유를 보여 주고 전송 대기에 남긴다
let mode=null;
await page.route('https://test-project.supabase.co/rest/v1/entrances_test',async route=>{const req=route.request();if(req.method()!=='POST'||!mode)return route.fallback();const body=JSON.parse(req.postData());posts.push({body:req.postData(),headers:req.headers()});
 if(mode==='limit')return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({code:'P0001',hint:'daily_limit_client',message:'이 휴대폰으로는 하루 30건까지 제보할 수 있습니다. 내일 다시 보내 주세요'})});
 if(mode==='nocol'&&'client_id' in body)return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({code:'PGRST204',message:"Could not find the 'client_id' column of 'entrances_test' in the schema cache"})});
 return route.fulfill({status:201,body:''});});
mode='limit';
await page.evaluate(async()=>{await queuePut({record:{id:'00000000-0000-4000-8000-000000000002',recorded_at:new Date().toISOString(),building_name:'제한',pin_lat:37.382,pin_lon:126.67},photo:null});await flush();});
assert.equal(await page.evaluate(async()=>(await queueAll()).length),1);
assert.match(await page.evaluate(()=>lastUploadError),/하루 30건까지/);
// 새 SQL을 적용하기 전 서버(client_id 열 없음)에도 그 열만 빼고 저장된다
mode='nocol';await page.evaluate(()=>flush());
assert.equal(await page.evaluate(async()=>(await queueAll()).length),0);
assert.ok(!('client_id' in JSON.parse(posts.at(-1).body)));assert.ok('client_id' in JSON.parse(posts.at(-2).body));
mode=null;
// 마지막 단계: 안내·동의 전에는 '검수 요청'을 누를 수 없고, 동의하면 기억한다
await page.evaluate(()=>{state.building=buildings[0];state.pin={lat:37.382,lon:126.67};go(4);});
assert.equal(await page.locator('details.rconsent').getAttribute('open'),'');
assert.ok(await page.locator('button:has-text("검수 요청")').isDisabled());
await page.check('#report-consent');assert.ok(await page.locator('button:has-text("검수 요청")').isEnabled());
await page.evaluate(()=>go(4));assert.equal(await page.locator('details.rconsent').getAttribute('open'),null);assert.ok(await page.locator('button:has-text("검수 요청")').isEnabled());
// 화면에서 보낸 기록: 대기 상태, 휴대폰 ID, 서버가 받는 열만
const before=posts.length;await page.click('button:has-text("검수 요청")');
await page.waitForFunction(()=>/제보를 접수했습니다/.test(document.getElementById('sheet').innerText));
assert.equal(posts.length,before+1);const sent=JSON.parse(posts.at(-1).body);assert.equal(sent.status,'pending');assert.match(sent.client_id,/^[0-9a-f-]{36}$/);
for(const k of Object.keys(sent))assert.ok(insertable.has(k),'서버가 받지 않는 열: '+k);
await page.screenshot({path:'/tmp/entrance-pages-mobile.png',fullPage:true});
assert.deepEqual(errors,[]);console.log('PASS: tabs, phone ID on every post, daily limit message kept in queue, fallback before client_id column, consent gate and memory, UI save sends only insertable columns, setup, key rejection, persisted config, buildings, navigation, failed upload retry, same record ID, manifest, no JS errors');
} finally {await browser.close();}
