const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./helpers');

(async()=>{
  const t=await launch({path:'beasts.html',viewport:{width:390,height:850}}), p=t.page;
  try {
    // Controlled old request: a prior account's journal read can settle after logout and relogin.
    const mock=fs.readFileSync(path.join(__dirname,'mocks','mock-firestore.js'),'utf8');
    const hook="export async function getDocs(q) {";
    assert.ok(mock.includes(hook));
    await p.route(/firebase-firestore\.js/, r=>r.fulfill({contentType:'text/javascript',body:
      mock.replace(hook,hook+"\n if (window.__deferEntries && q.kind==='query' && q.name==='entries') await new Promise(resolve=>window.__resolveOldEntries=resolve);")}));
    await p.reload();
    await p.clock.setFixedTime(new Date('2026-12-31T16:05:00Z')); // January 1 in Taiwan.
    await t.seed(()=>{
      for(const name of ['newt','empty']){
        window.__users[name+'@bhcs.local']={uid:name,password:'teach123'};
        window.__store.teachers??={};
        window.__store.teachers[name]={userId:name,name};
        window.__store.logins??={};
        window.__store.logins[name]={authEmail:name+'@bhcs.local',uid:name};
      }
      window.__store.classes={
        normal:{teacherId:'newt',name:'合成新班',students:['第一個合成學生']},
        expired:{teacherId:'other',memberIds:['newt'],members:[{teacherId:'newt',type:'sub',to:'2026-12-31'}],name:'代理已到期',students:['合成學生乙']},
        future:{teacherId:'other',memberIds:['newt'],members:[{teacherId:'newt',type:'sub',from:'2027-01-02'}],name:'代理未生效',students:['合成學生丁']},
        archived:{teacherId:'newt',archived:true,name:'已封存班',students:['合成學生丙']}
      };
      window.__store.entries={
        today:{classId:'normal',date:'2027-01-01',savedAt:100,todayHomework:'本日作業'},
        old:{classId:'normal',date:'2026-12-31',savedAt:200,todayHomework:'昨日作業但較晚儲存'},
        legacy:{classId:'normal',date:'01/01',savedAt:300,todayHomework:'以前同月同日，年份不明'}
      };
      window.__store.beastClass={normal:{board:{text:'原聯絡簿不應立即被覆蓋'}}};
    });
    async function login(u){
      await p.fill('#loginUser',u);await p.fill('#loginPass','teach123');
      await p.locator('#loginPage button').click();await p.locator('#appPage').waitFor();
    }
    await login('newt');
    assert.deepEqual(await p.locator('#classSelect option').allTextContents(),['選擇班級…','合成新班（1人）']);
    assert.equal(await p.locator('#classSelect').inputValue(),'normal');
    await p.locator('#beastGrid').getByText('第一個合成學生',{exact:true}).waitFor();
    const board=p.locator('#boardOv'), preview=board.locator('#boardPreview');
    const copy=board.getByRole('button',{name:/帶入今天的教室日誌/});
    const orig='原聯絡簿不應立即被覆蓋';
    await p.getByRole('button',{name:'📋 聯絡簿',exact:true}).click();
    await copy.click();await preview.waitFor();
    assert.equal(await p.locator('#boardPreviewText').textContent(),'2027-01-01\n📝 作業：本日作業');
    assert.equal((await t.store()).beastClass.normal.board.text,orig);
    await preview.getByRole('button',{name:'取消預覽'}).click();await preview.waitFor({state:'hidden'});
    assert.equal((await t.store()).beastClass.normal.board.text,orig);
    await board.locator('#boardEditBtn').click();
    await copy.click();
    await preview.getByRole('button',{name:'帶入聯絡簿草稿'}).click();
    assert.equal(await board.locator('#boardEdit').inputValue(),'2027-01-01\n📝 作業：本日作業');
    assert.equal((await t.store()).beastClass.normal.board.text,orig);
    await board.locator('#boardEditBtn').click();
    assert.equal((await t.store()).beastClass.normal.board.text,'2027-01-01\n📝 作業：本日作業');
    await t.seed(()=>{window.__store.entries.today.todayHomework='已訂正本日作業';});
    await copy.click(); await preview.getByRole('button',{name:'確認儲存至聯絡簿'}).click();
    await preview.waitFor({state:'hidden'});
    assert.equal((await t.store()).beastClass.normal.board.text,'2027-01-01\n📝 作業：已訂正本日作業');
    // Another teacher updates the live document, but our simulated listener has not delivered it yet.
    // Only a transactional check against Firestore (not classState) can reject this stale preview.
    await copy.click();await preview.waitFor();
    await t.seed(()=>{window.__store.beastClass.normal.board={text:'其他老師的較新通知',at:123,by:'other',byName:'另一位合成老師'};});
    await preview.getByRole('button',{name:'確認儲存至聯絡簿'}).click();
    await p.locator('#toast').getByText('聯絡簿已有其他更新，沒有覆蓋。請重新預覽。',{exact:true}).waitFor();
    await preview.waitFor({state:'hidden'});
    assert.equal((await t.store()).beastClass.normal.board.text,'其他老師的較新通知');
    await p.evaluate(()=>window.__notify());
    await p.waitForFunction(()=>document.getElementById('boardText').textContent==='其他老師的較新通知');
    await copy.click();await preview.waitFor();
    await t.seed(()=>{window.__store.beastClass.normal.stats={marker:'同班其他欄位'};});
    await preview.getByRole('button',{name:'確認儲存至聯絡簿'}).click();
    await preview.waitFor({state:'hidden'});
    assert.equal((await t.store()).beastClass.normal.board.text,'2027-01-01\n📝 作業：已訂正本日作業');
    assert.equal((await t.store()).beastClass.normal.stats.marker,'同班其他欄位');

    // Bringing a preview into the edit box is still subject to optimistic locking on final save.
    await board.locator('#boardEditBtn').click();
    await copy.click(); await preview.getByRole('button',{name:'帶入聯絡簿草稿'}).click();
    await t.seed(()=>{window.__store.beastClass.normal.board={text:'另一筆未看見的通知',at:124,by:'other'};});
    await board.locator('#boardEditBtn').click();
    await p.locator('#toast').getByText(/沒有覆蓋。請先複製草稿/).waitFor();
    assert.equal(await board.locator('#boardEdit').inputValue(),'2027-01-01\n📝 作業：已訂正本日作業');
    assert.equal((await t.store()).beastClass.normal.board.text,'另一筆未看見的通知');
    await board.getByRole('button',{name:'✕',exact:true}).click();
    await p.getByRole('button',{name:'📋 聯絡簿',exact:true}).click();
    await p.evaluate(()=>window.__notify());
    await copy.click();await preview.getByRole('button',{name:'確認儲存至聯絡簿'}).click();
    await preview.waitFor({state:'hidden'});
    await t.seed(()=>{delete window.__store.entries.today;});
    await copy.click();await p.locator('#toast').getByText('今天沒有這個班的教室日誌，未更改聯絡簿。',{exact:true}).waitFor();
    assert.equal(await preview.isVisible(),false);
    assert.equal((await t.store()).beastClass.normal.board.text,'2027-01-01\n📝 作業：已訂正本日作業');
    // First request is held. Logout sync clears DOM; then old result can't repaint
    // or restore the board after the next account has logged in.
    await t.seed(()=>{window.__store.entries.today={classId:'normal',date:'2027-01-01',todayHomework:'舊帳號延遲內容'};window.__deferEntries=true;});
    await copy.click();await p.waitForFunction(()=>!!window.__resolveOldEntries);
    await p.evaluate(()=>{ void window.logout(); });
    assert.equal(await p.getByText('第一個合成學生',{exact:true}).count(),0);
    assert.equal(await board.isVisible(),false);
    await login('empty');
    await p.locator('#beastGrid').getByText('尚未分配可用班級，請聯絡主管。',{exact:true}).waitFor();
    assert.equal(await p.locator('#classSelect').isDisabled(),true);
    await p.evaluate(()=>{window.__deferEntries=false;window.__resolveOldEntries();});
    await p.waitForTimeout(100);
    assert.equal(await p.getByText('舊帳號延遲內容',{exact:false}).count(),0);
    assert.equal(await p.locator('#beastGrid .beast-card').count(),0);
    assert.equal(await p.locator('#boardText').textContent(),'');
    assert.equal((await t.store()).beastClass.normal.board.text,'2027-01-01\n📝 作業：已訂正本日作業');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.equal(t.errors.length,0);
    t.log('beasts teacher entry test OK');
  } finally { await t.finish(); }
})().catch(e=>{console.error(e);process.exit(1);});
