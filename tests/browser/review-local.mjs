// Real local Supabase Auth + RLS + Storage + browser. Never targets production.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const cfg=JSON.parse(execFileSync(process.env.SUPABASE_CLI||'/tmp/campus-supabase-cli/supabase',['status','-o','json'],{cwd:process.env.NAV_REPO||process.cwd(),stdio:['ignore','pipe','ignore']}).toString());
assert.match(cfg.API_URL,/^http:\/\/(127\.0\.0\.1|localhost):54321$/);
const adminHeaders={apikey:cfg.SERVICE_ROLE_KEY,Authorization:'Bearer '+cfg.SERVICE_ROLE_KEY,'Content-Type':'application/json'};
async function admin(path,method='GET',body){const r=await fetch(cfg.API_URL+path,{method,headers:adminHeaders,body:body===undefined?undefined:JSON.stringify(body)});assert.ok(r.ok,await r.clone().text());return r.status===204?null:r.json().catch(()=>null)}
const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDiqKKK+aPjz//Z','base64');
const hazardId=randomUUID();
const users=[],ids=[randomUUID(),randomUUID()],password='LocalOnly-'+randomUUID();let browser,inviteLink;
try{
 for(const role of ['reviewer','ordinary']){const email=`${role}-${randomUUID()}@example.test`;const user=role==='reviewer'?(inviteLink=await admin('/auth/v1/admin/generate_link','POST',{type:'invite',email})):await admin('/auth/v1/admin/users','POST',{email,password,email_confirm:true});users.push(user)}
 execFileSync('docker',['exec','supabase_db_nav-entrance-pages','psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-c',`insert into public.entrance_reviewers_test values ('${users[0].id}');`],{stdio:'ignore'});
 const photoPath='2026-12-02/'+ids[0]+'.jpg';
 const upload=await fetch(cfg.API_URL+'/storage/v1/object/entrance-photos-test/'+photoPath,{method:'POST',headers:{...adminHeaders,'Content-Type':'image/jpeg'},body:jpeg});assert.ok(upload.ok);
 for(const [i,id] of ids.entries())await admin('/rest/v1/entrances_test','POST',{id,recorded_at:new Date().toISOString(),building_name:'Browser test '+i,pin_lat:37.382,pin_lon:126.67,status:'pending',photo_path:i===0?photoPath:null,note:'<script>not executable</script>'});
 await admin('/rest/v1/hazards_test','POST',{id:hazardId,client_id:randomUUID(),recorded_at:new Date().toISOString(),kind:'damage',severity:'caution',title:'Browser hazard test',lat:37.382,lon:126.67,radius_m:5,status:'pending'});
 browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(c=>localStorage.setItem('entrance.test.config',JSON.stringify({url:c.API_URL,key:c.ANON_KEY})),cfg);
 await page.goto('http://127.0.0.1:8777/review-test/');
 async function login(user){await page.locator('#email').fill(user.email);await page.locator('#password').fill(password);await page.locator('#login-button').click()}
 await login(users[1]);await page.locator('#no-access').waitFor({state:'visible'});assert.equal(await page.locator('#review-content').isVisible(),false);
 await page.locator('#logout').click();
 const link=inviteLink;
 assert.ok(link.hashed_token);
 await page.goto('http://127.0.0.1:8777/review-test/#type=invite&token_hash='+encodeURIComponent(link.hashed_token));
 await page.locator('#set-password').waitFor({state:'visible',timeout:8000}).catch(async e=>{console.log('UI message:',await page.locator('#message').innerText());throw e});assert.equal(new URL(page.url()).hash,'');
 await page.locator('#new-password').fill(password+'New');await page.locator('#confirm-password').fill(password+'New');await page.locator('#save-password').click();await page.locator('.item').first().waitFor({timeout:8000}).catch(async e=>{console.log('After password:',await page.locator('#message').innerText());throw e});assert.equal(await page.locator('.item').count(),2);
 await page.getByRole('button',{name:'Browser test 0',exact:false}).click();await page.waitForFunction(()=>document.querySelector('#detail img')?.naturalWidth>0);await page.screenshot({path:'/tmp/entrance-review-detail.png',fullPage:true});await page.locator('#approve').click();await page.waitForFunction(()=>document.querySelectorAll('.item').length===1);
 assert.equal((await admin('/rest/v1/entrances_test?select=status&id=eq.'+ids[0]))[0].status,'approved');
 await page.getByRole('button',{name:'Browser test 1',exact:false}).click();await page.locator('#reject').click();assert.match(await page.locator('#message').innerText(),/반려 이유/);await page.locator('#review-note').fill('위치 재확인 필요');await page.locator('#reject').click();await page.waitForFunction(()=>document.querySelector('#count').textContent.includes('없습니다'));
 assert.equal((await admin('/rest/v1/entrances_test?select=status,review_note&id=eq.'+ids[1]))[0].review_note,'위치 재확인 필요');
 await page.locator('#filter').selectOption('approved');await page.locator('.item').first().click();assert.equal(await page.locator('#approve').count(),0);
 await page.locator('#source').selectOption('hazard');await page.locator('#filter').selectOption('pending');await page.getByRole('button',{name:'Browser hazard test',exact:false}).click();await page.locator('#approve').click();await page.waitForFunction(()=>document.querySelector('#count').textContent.includes('없습니다'));assert.equal((await admin('/rest/v1/hazards_test?select=status&id=eq.'+hazardId))[0].status,'approved');
 await page.evaluate(()=>{session.expires_at=0;sessionStorage.setItem('entrance.review.session',JSON.stringify(session))});await page.reload();await page.locator('#review-content').waitFor({state:'visible'});
 await page.screenshot({path:'/tmp/entrance-review-mobile.png',fullPage:true});await page.locator('#logout').click();assert.equal(await page.locator('#workspace').isVisible(),false);assert.equal(await page.evaluate(()=>sessionStorage.getItem('entrance.review.session')),null);assert.deepEqual(errors,[]);
 console.log('PASS: real login, ordinary user denied, reviewer list, approve, reject reason, persisted decision, private photo, token refresh, filters, logout, no JS errors');
}finally{if(browser)await browser.close();await admin('/rest/v1/hazards_test?id=eq.'+hazardId,'DELETE');for(const id of ids)await admin('/rest/v1/entrances_test?id=eq.'+id,'DELETE');await admin('/storage/v1/object/entrance-photos-test','DELETE',{prefixes:['2026-12-02/'+ids[0]+'.jpg']});for(const u of users)await admin('/auth/v1/admin/users/'+u.id,'DELETE')}
