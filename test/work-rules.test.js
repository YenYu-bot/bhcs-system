// 工作規則與常見問答頁：全部用合成條文，不含真正的工作規則。
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {launch}=require('./helpers');
const V1={format:'bhcs-work-rules-1',label:'合成第一版',date:'2030-01-02',
  sections:[
    {id:'a1',part:'合成總則',chapter:'第一章',title:'第 1 條　合成請假',roles:['all'],body:'合成**請假**內容。\n\n1. 第一步\n2. 第二步\n   （1）細項\n\n| 假別 | 天數 |\n| --- | --- |\n| 合成假 | 3 日 |\n\n[合成連結](https://example.com/a) <img src=x onerror=window.__xss=1> [壞連結](javascript:window.__xss=1)'},
    {id:'a2',part:'合成總則',chapter:'第一章',title:'第 2 條　合成加班',roles:['all'],body:'合成加班內容。'},
    {id:'1-4',part:'合成手冊',chapter:'安親',title:'1-4 每日流程',roles:['care'],body:'| 時段 | 工作 | 完成標準 |\n| --- | --- | --- |\n| 早上 | 合成點名 | 點完 |\n| 下午 | 合成整理 | 理完 |'},
    {id:'1-3',part:'合成手冊',chapter:'安親',title:'1-3 職責',roles:['care'],body:'**主要職責**\n\n1. 合成接人：照名單去接。\n2. 合成備品。\n\n**協助事項**\n\n1. 合成支援。'},
    {id:'1-5',part:'合成手冊',chapter:'安親',title:'1-5 週期性工作',roles:['care'],body:'| 週期 | 工作 |\n| --- | --- |\n| 每月 | 合成盤點 |\n| 學期初 | 合成更新名單 |'},
    {id:'c1',part:'合成手冊',chapter:'共通',title:'合成共通',roles:['all'],body:'**早值：** 合成開門。\n\n**晚值：**\n\n1. 合成關燈\n2. 合成上鎖'},
    {id:'3-4',part:'合成手冊',chapter:'授課',title:'3-4 每日流程',roles:['teach'],body:'| 時段 | 工作 | 完成標準 |\n| --- | --- | --- |\n| 晚上 | 合成上課 | 上完 |'}],
  faqs:[{id:'q1',cat:'請假',q:'合成要怎麼請假？',a:'1. 先說\n2. 再送',roles:['all'],refs:['a1']},{id:'q2',cat:'上課',q:'合成上課問題',a:'合成答案',roles:['teach'],refs:['3-4','a2']}],
  guides:[{id:'g1',icon:'🗓️',title:'合成我要請假',roles:['all'],nodes:{start:{ask:'合成原因？',options:[{label:'生病',to:'sick'},{label:'只有授課',to:'teach',roles:['teach']}]},sick:{title:'合成先通知',steps:['合成通知','合成補單'],note:'合成補充',refs:['a1']},teach:{title:'合成授課結論',info:true,steps:['合成規定說明'],refs:['a2']}}}],
  checks:[{id:'day-1',title:'今天的工作',roles:['care'],reset:'day',section:'1-4',block:'table'},{id:'day-3',title:'今天的工作',roles:['teach'],reset:'day',section:'3-4',block:'table'},{id:'m1',title:'合成每月提醒',roles:['all'],reset:'month',section:'a1',block:'items',items:[{when:'每月',text:'合成每月事項'}]}],
  start:{care:{guides:['g1'],checks:['day-1'],sections:['a2']},teach:{guides:[],checks:['day-3'],sections:['a1']}},
  duties:{care:[{title:'主要職責',list:[{section:'1-3',block:'主要職責'}]},{title:'每天',rows:[{section:'1-4',note:true}]},{title:'每月',rows:[{section:'1-5',when:['每月']}]},{title:'每學期',rows:[{section:'1-5',rest:true}]},{title:'協助事項',list:[{section:'1-3',block:'協助事項'}]},
    {title:'共通規定',items:[{title:'合成晚值',section:'c1',block:'晚值',check:'m1'},{title:'合成請假規定',section:'a1',guide:'g1'}]}],teach:[{title:'每天',rows:[{section:'3-4'}]}]},
  dutyHints:[{has:'合成接人',words:'接小孩',roles:['care'],check:'day-1'},{has:'合成',words:'教學專用詞',roles:['teach']}]};
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wr-'));
  for(const width of [360,1280]){
    const t=await launch({viewport:{width,height:800}}),{page}=t;
    try{
      page.setDefaultTimeout(6000);
      await page.clock.setFixedTime(new Date('2030-01-05T04:00:00Z'));
      const fits=async what=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),what+' fits '+width);
      await t.setupAdmin();await t.addTeacher('合成老師','rules_t');await t.addTeacher('合成乙','rules_u');await t.addTeacher('合成老闆','bhcst0001');
      const adminTab=page.locator('#adminPage [aria-controls=admin-tab-rules]'),A=page.locator('#adminWorkRules');
      await adminTab.click();await A.getByText('還沒有內容').waitFor();
      // 錯的檔案不會存
      const put=async(name,data)=>{const f=path.join(dir,name);fs.writeFileSync(f,typeof data==='string'?data:JSON.stringify(data));await A.locator('input[type=file]').setInputFiles(f);};
      for(const bad of ['不是 JSON',{...V1,format:'x'},{...V1,faqs:[{...V1.faqs[0],refs:['沒有這條']}]},{...V1,sections:[]},{...V1,start:{care:{guides:['沒有'],checks:[],sections:[]}}},{...V1,duties:{care:[{title:'x',list:[{section:'沒有這節'}]}]}},{...V1,dutyHints:[{has:'x',guide:'沒有',roles:['all']}]}]){
        await put('bad.json',bad);await A.getByText('沒有儲存').waitFor();
        await A.getByRole('button',{name:'匯入內容檔'}).isEnabled();
        await page.evaluate(()=>{document.querySelector('#adminWorkRules .wr-manage + .wr-note').textContent='';});
      }
      assert.equal(Object.keys((await t.store()).workRules||{}).length,0);
      await put('v1.json',V1);
      await A.getByText('老師現在還看不到').waitFor();await A.getByText('以下是草稿預覽').waitFor();
      const [v1]=Object.keys((await t.store()).workRules);
      await fits('admin draft');
      await t.logout();
      // 草稿：老師看不到
      const N=page.locator('#teacherRulesNotice');
      const openTeacher=async()=>{await t.login('rules_t','teach123');await t.revealTeacherMore();await page.click('#teacherRulesTab');};
      const T=page.locator('#teacherWorkRules');
      await openTeacher();await T.getByText('工作規則還沒開放').waitFor();assert.equal(await T.getByText('合成').count(),0);assert.ok(await N.isHidden());
      await t.logout();await t.login('admin','admin123');await adminTab.click();
      await A.getByRole('button',{name:'開放給老師'}).click();await A.getByText('以下是老師看到的畫面').waitFor();
      let s=await t.store();assert.equal(s.workRulesMeta.current.versionId,v1);assert.equal(s.workRulesMeta.current.history.length,1);
      assert.equal(await A.getByRole('button',{name:'編輯'}).count(),0);
      await t.logout();await openTeacher();
      await T.getByText('合成第一版・2030/1/2').waitFor();
      // 看過確認：首頁有提醒，按了記一筆，重新打開還在
      assert.ok((await N.innerText()).includes('「合成第一版」開放了'));
      await T.getByText('看過整份「合成第一版」後，請按確認。不只第一篇。').waitFor();await fits('read ask');
      await T.getByRole('button',{name:'我已看過整份工作規則'}).click();await T.getByText('✓ 已在 2030/1/5 確認看過整份「合成第一版」').waitFor();assert.ok(await N.isHidden());
      s=await t.store();const key='workRules/'+v1+'/reads',mine=Object.values(s[key]);assert.equal(mine.length,1);
      assert.deepEqual({...mine[0],uid:0},{versionId:v1,label:'合成第一版',uid:0,userId:'rules_t',name:'合成老師',at:Date.parse('2030-01-05T04:00:00Z')});assert.equal(Object.keys(s[key])[0],mine[0].uid);
      await page.evaluate(()=>{window.switchTab('journal',document.querySelector('#teacherQuickNav .tab'));window.switchTab('rules',document.getElementById('teacherRulesTab'));});
      await T.getByText('✓ 已在 2030/1/5').waitFor();assert.equal(await T.getByRole('button',{name:'我已看過整份工作規則'}).count(),0);
      const press=name=>T.getByRole('button',{name,exact:true}).click();
      // 引導：職務會篩掉選項，走到結論後點條號看原文
      // 快速上手：選職務後才列出該看的項目，點了就到；收起來會記得
      const Q=T.locator('.wr-quick');
      assert.equal(await Q.locator('.wr-how li').count(),5);assert.equal(await Q.locator('.wr-quick-list').count(),0);
      await press('安親班導師');
      await Q.getByText('你是安親班導師，先看這幾項').waitFor();assert.equal(await Q.locator('.wr-quick-list button').count(),3);
      await fits('quick');
      // 我的工作職責：從條文的清單和表格整理，每個職務只看到自己的
      await Q.getByRole('button',{name:/我的工作職責/}).click();await T.getByRole('heading',{name:'安親班導師的工作職責'}).waitFor();
      const P=T.locator('[data-duty]'),names=()=>P.evaluateAll(ps=>ps.map(p=>p.dataset.duty+'|'+[...p.querySelectorAll('.wr-duty')].map(x=>x.querySelector('strong')?.textContent||x.textContent).join('|')));
      assert.deepEqual(await names(),['主要職責|合成接人|合成備品','每天|早上合成點名完成標準：點完|下午合成整理完成標準：理完','每月|每月合成盤點','每學期|學期初合成更新名單','協助事項|合成支援','共通規定|合成晚值|合成請假規定']);
      await P.first().locator('summary',{hasText:'合成接人'}).click();await P.first().getByText('照名單去接。').last().waitFor();await P.first().getByRole('button',{name:'☑️ 今天的工作'}).click();assert.ok(await T.locator('[data-check=day-1]').evaluate(n=>n.open));
      await press('工作職責');await T.locator('.wr-chips').last().getByRole('button',{name:'共通規定'}).click();await P.last().locator('summary',{hasText:'合成晚值'}).click();assert.deepEqual(await P.last().locator('.wr-duty').first().locator('li').allInnerTexts(),['合成關燈','合成上鎖']);await fits('duty');
      const find=T.getByLabel('搜尋工作規則與問答');await find.fill('接小孩');await T.getByText(/找到 1 筆/).waitFor();await T.locator('.wr-duty',{hasText:'合成接人'}).waitFor();await find.fill('教學專用詞');await T.getByText('找不到').waitFor();
      await press('工作職責');await press('更換職務');await press('授課老師');assert.deepEqual(await names(),['每天|晚上合成上課完成標準：上完']);
      await press('更換職務');await press('全部職務');await T.getByText('先選你的職務').waitFor();await T.locator('.wr-options').getByRole('button',{name:'安親班導師'}).click();assert.equal(await P.count(),6);
      // 每月提醒：同一個月留著勾選，換月就清掉
      await press('流程勾選');const M=T.locator('[data-check=m1]');await M.locator('summary').click();await M.locator('input').check();
      await press('常見問答');await press('流程勾選');assert.equal(await M.locator('input').isChecked(),true);
      await page.evaluate(()=>{const k=Object.keys(localStorage).find(k=>k.startsWith('wr:check:')&&k.endsWith(':m1'));const v=JSON.parse(localStorage[k]);if(!/^\d{4}-\d{2}$/.test(v.day))throw Error(v.day);v.day='2000-01';localStorage[k]=JSON.stringify(v);});
      await press('常見問答');await press('流程勾選');assert.equal(await M.locator('input').isChecked(),false);await press('遇到狀況');
      await Q.getByRole('button',{name:'今天的工作'}).click();assert.ok(await T.locator('[data-check=day-1]').evaluate(n=>n.open));
      await Q.getByRole('button',{name:'第 2 條　合成加班'}).click();await T.locator('dialog').getByRole('button',{name:'關閉'}).click();
      await Q.getByRole('button',{name:/合成我要請假/}).click();await T.getByRole('heading',{name:'合成原因？'}).waitFor();
      await press('更換職務');await press('授課老師');await Q.getByText('你是授課老師，先看這幾項').waitFor();assert.equal(await Q.locator('.wr-quick-list button').count(),2);
      await press('更換職務');await press('全部職務');assert.equal(await Q.locator('.wr-quick-list').count(),0);
      await press('更換職務');await press('安親班導師');
      await press('看完了，收起來');assert.equal(await Q.locator('.wr-how').count(),0);assert.ok(await T.getByRole('button',{name:'更換職務'}).isVisible());
      await page.evaluate(()=>{window.switchTab('journal',document.querySelector('#teacherQuickNav .tab'));window.switchTab('rules',document.getElementById('teacherRulesTab'));});
      await T.locator('.wr-guide').waitFor();assert.equal(await Q.locator('.wr-how').count(),0);
      await Q.getByRole('button').click();await Q.locator('.wr-how').waitFor();await Q.getByRole('button',{name:/快速上手/}).click();
      await T.locator('.wr-guide').click();await T.getByRole('heading',{name:'合成原因？'}).waitFor();
      assert.equal(await T.getByRole('button',{name:'只有授課'}).count(),0);
      await press('生病');await T.getByRole('heading',{name:'合成先通知'}).waitFor();
      await T.getByLabel('合成通知').check();
      await press('第 1 條');
      const D=T.locator('dialog');assert.ok(await D.isVisible());
      assert.equal(await D.locator('strong').first().textContent(),'請假');
      assert.equal(await D.locator('ol li').count(),2);assert.equal(await D.locator('ol .wr-sub').textContent(),'（1）細項');
      assert.equal(await D.locator('img').count(),0);assert.equal(await D.locator('a').count(),1);
      assert.equal(await page.evaluate(()=>window.__xss),undefined);
      assert.ok(await D.locator('.wr-table').evaluate(n=>n.scrollWidth<=n.parentElement.clientWidth+1));
      await D.getByRole('button',{name:'關閉'}).click();
      await T.getByRole('heading',{name:'合成先通知'}).waitFor();   // 關掉後還在原來的步驟
      await press('← 上一步');await T.getByRole('heading',{name:'合成原因？'}).waitFor();
      await fits('guide');
      // 勾選：依職務、隔天歸零、重新整理還在
      await press('流程勾選');
      assert.equal(await T.locator('.wr-checks li').count(),3);
      await T.getByLabel(/合成點名/).check();assert.equal(await T.locator('.wr-count').first().textContent(),'1/2');
      await press('常見問答');await press('流程勾選');
      assert.ok(await T.getByLabel(/合成點名/).isChecked());
      await page.clock.setFixedTime(new Date('2030-01-06T04:00:00Z'));
      await press('常見問答');await press('流程勾選');
      assert.ok(!await T.getByLabel(/合成點名/).isChecked());
      // 問答與全文依職務篩選
      await press('常見問答');assert.equal(await T.getByText('合成上課問題').count(),0);
      await press('更換職務');await press('授課老師');await T.getByText('合成上課問題').waitFor();
      await press('規則全文');assert.equal(await T.locator('[data-section="1-4"]').count(),0);assert.equal(await T.locator('[data-section="3-4"]').count(),1);
      // 搜尋：空白不影響、找不到時有提示；分頁沒有選起來
      const box=T.getByLabel('搜尋工作規則與問答');
      await box.fill('第2條');await T.getByText(/找到 1 筆/).waitFor();
      await box.fill('請假');await T.locator('mark').first().waitFor();await T.locator('[data-faq=q1]').waitFor();
      await box.fill('完全沒有這個');await T.getByText('找不到').waitFor();
      await press('遇到狀況');assert.equal(await box.inputValue(),'');
      // 從條號跳到全文
      await press('更換職務');await press('全部職務');await T.locator('.wr-guide').click();await press('只有授課');await T.getByText('規定是這樣').waitFor();assert.equal(await T.locator('.wr-result input').count(),0);await press('第 2 條');
      await T.getByRole('button',{name:'到規則全文看'}).click();
      assert.ok(await T.locator('[data-section=a2]').evaluate(n=>n.open&&n.closest('.wr-part').open));
      await fits('rules');
      // 換人登入不留下別人的畫面
      await t.logout();assert.equal(await T.locator('*').count(),0);
      // 主任改內容：另存草稿，老師看到的不變；開放後才換，舊版日期保留
      await t.login('admin','admin123');await adminTab.click();
      // 誰看過了：老闆不列入還沒確認
      const R=A.locator('.wr-reads');await R.getByText('合成第一版：看過 1 人，還沒 1 人').waitFor();await R.locator('summary').click();
      assert.deepEqual(await R.locator('.wr-readers li').allInnerTexts().then(x=>x.map(s=>s.replace(/\s+/g,' '))),['合成乙（rules_u）','合成老師（rules_t） 2030/1/5 12:00']);await fits('readers');
      await A.getByRole('button',{name:'修改內容'}).click();await A.getByText('以下是草稿預覽').waitFor();
      await A.getByRole('button',{name:'常見問答',exact:true}).click();
      await A.locator('[data-faq=q1] summary').click();await A.locator('[data-faq=q1]').getByRole('button',{name:'編輯'}).click();
      await A.getByLabel('答案').fill('改過的合成答案');await A.getByLabel('依據條號（用逗號分開）').fill('第 9 條');
      await A.getByRole('button',{name:'儲存'}).click();await A.getByText('找不到條號').waitFor();
      // 編輯到一半切走再回來，文字還在
      await page.click('#adminTab0');await adminTab.click();assert.equal(await A.getByLabel('答案').inputValue(),'改過的合成答案');
      await A.getByLabel('依據條號（用逗號分開）').fill('第 1 條，第2條');await A.getByLabel('給哪些職務看（空白就是全部）').fill('安親班導師');
      await A.getByRole('button',{name:'儲存'}).click();await A.getByText('已儲存草稿').waitFor();
      await A.getByRole('button',{name:'＋ 新增問答'}).click();await A.getByLabel('問題').fill('新的合成題');await A.getByLabel('答案').fill('新答案');
      await A.getByRole('button',{name:'儲存'}).click();await A.getByText('新的合成題').waitFor();
      await A.getByRole('button',{name:'遇到狀況',exact:true}).click();await A.locator('.wr-guide').click();await A.getByRole('button',{name:'編輯'}).click();
      await A.locator('textarea').nth(1).fill('改過的結論\n- 新步驟\n補充：新補充');await A.getByRole('button',{name:'儲存'}).click();await A.getByText('已儲存草稿').waitFor();
      await A.getByRole('button',{name:'規則全文',exact:true}).click();
      await A.locator('[data-section=a2]').evaluate(n=>{n.closest('.wr-part').open=true;n.open=true;});
      await A.locator('[data-section=a2]').getByRole('button',{name:'編輯'}).click();
      await A.getByRole('textbox',{name:'內容'}).fill('改過的合成加班');await A.getByRole('button',{name:'儲存'}).click();await A.getByText('已儲存草稿').waitFor();
      await A.getByRole('button',{name:'改版本名稱、日期'}).click();await A.getByLabel('版本名稱').fill('合成第二版');await A.getByLabel('日期').fill('2030-02-01');await A.getByRole('button',{name:'儲存'}).click();await A.getByText('已儲存草稿').waitFor();
      await fits('admin edit');
      s=await t.store();assert.equal(s.workRulesMeta.current.versionId,v1);assert.ok(s.workRules[v1].content.includes('合成加班內容'));
      const v2=Object.keys(s.workRules).find(k=>k!==v1),c2=JSON.parse(s.workRules[v2].content);
      assert.deepEqual(c2.faqs.find(f=>f.id==='q1'),{id:'q1',cat:'請假',q:'合成要怎麼請假？',a:'改過的合成答案',refs:['a1','a2'],roles:['care']});
      assert.deepEqual(c2.guides[0].nodes.sick,{title:'改過的結論',steps:['新步驟'],note:'新補充',refs:['a1']});
      // 別的地方改過同一份草稿 → 不覆蓋
      await A.getByRole('button',{name:'常見問答',exact:true}).click();await A.locator('[data-faq=q2] summary').click();await A.locator('[data-faq=q2]').getByRole('button',{name:'編輯'}).click();
      await page.evaluate(id=>{window.__store.workRules[id].updatedAt+=99999;},v2);
      await A.getByRole('button',{name:'儲存'}).click();await A.getByText('在別的地方改過了').waitFor();await A.getByRole('button',{name:'取消'}).click();
      await A.getByRole('button',{name:'開放給老師'}).click();await A.getByText('以下是老師看到的畫面').waitFor();
      await t.logout();await openTeacher();
      // 換新版：提醒重新確認，舊紀錄還在
      assert.ok((await N.innerText()).includes('已換成「合成第二版」'));await T.getByText('工作規則已換成「合成第二版」，看過整份後請再確認一次。').waitFor();
      await page.evaluate(()=>window.switchTab('journal',document.querySelector('#teacherQuickNav .tab')));await N.getByRole('button',{name:'看工作規則'}).click();
      await T.getByText('合成第二版・2030/2/1').click();await T.getByText('合成第一版（2030/1/2）').waitFor();
      await t.logout();await t.login('admin','admin123');await adminTab.click();
      await R.getByText('合成第二版：看過 0 人，還沒 2 人').waitFor();await R.locator('summary').click();await R.getByLabel('選擇要看確認紀錄的版本').selectOption(v1);
      await R.getByText('合成第一版：看過 1 人，還沒 1 人').waitFor();await R.getByText('這是舊版本').waitFor();
      await A.getByRole('button',{name:'先不給老師看'}).click();await A.getByText('老師現在還看不到').waitFor();
      await t.logout();await openTeacher();await T.getByText('工作規則還沒開放').waitFor();
      t.log('work-rules.test OK '+width);
    }finally{await t.finish();}
  }
  fs.rmSync(dir,{recursive:true,force:true});
})().catch(e=>{console.error(e);process.exitCode=1;});
