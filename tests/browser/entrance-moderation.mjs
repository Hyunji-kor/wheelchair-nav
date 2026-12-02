// Run with Playwright available. Uses mocked Supabase; never writes production records.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url=process.env.ENTRANCE_TEST_URL || 'http://127.0.0.1:8777/entrance-test/';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try {
const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));let fail=false;let duplicate=false;const posts=[];
await page.route('https://test-project.supabase.co/**',async route=>{const req=route.request();if(req.method()==='POST'){posts.push({body:req.postData(),headers:req.headers()});await route.fulfill({status:fail?503:duplicate?409:201,contentType:'application/json',body:fail?'test unavailable':duplicate?JSON.stringify({code:'23505',message:'duplicate key violates entrances_test_pkey'}):''});}else await route.fulfill({status:200,contentType:'application/json',body:'[]'});});
await page.route('**/config.js',r=>r.fulfill({status:200,contentType:'application/javascript',body:'window.ENTRANCE_CONFIG={};'}));
await page.goto(url,{waitUntil:'networkidle'});
assert.match(await page.locator('#sheet').innerText(),/처음 한 번 설정/);
assert.equal(new URL(await page.locator('header a').first().getAttribute('href'),page.url()).pathname,'/');
await page.goto(url+'#url=https://test-project.supabase.co&key=sb_publishable_testonly',{waitUntil:'networkidle'});await page.reload({waitUntil:'networkidle'});
assert.equal(new URL(page.url()).hash,'');assert.match(await page.locator('body').innerText(),/검수 시험 화면/);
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
assert.deepEqual(await page.locator('.rtabs .rtab').allInnerTexts(),['막힘·주의','출입구','팀 검수']);
assert.ok(posts.every(p=>/^[0-9a-f-]{36}$/.test(JSON.parse(p.body).client_id)));
await page.screenshot({path:'/tmp/entrance-pages-mobile.png',fullPage:true});
assert.deepEqual(errors,[]);console.log('PASS: tabs, phone ID on posts, setup, key rejection, persisted config, buildings, navigation, failed upload retry, same record ID, manifest, no JS errors');
} finally {await browser.close();}
