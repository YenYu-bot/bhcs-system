import { getAuth } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js';
import { collection, getDocsFromServer } from 'https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js';
import { currentUser, db } from './app.js?v=20261215-duty-filing-reminders-r1';

const nonce=new URLSearchParams(location.hash.slice(1)).get('payroll-roster');
const pane=document.getElementById('payrollRosterTransfer');
const send=document.getElementById('sendPayrollRoster');
const status=document.getElementById('payrollRosterResult');
const opener=window.opener;
function payrollOpener(){
  try{return opener&&!opener.closed&&opener.location.origin===location.origin&&
    ['/bhcs-payroll/','/bhcs-payroll/index.html'].includes(opener.location.pathname);}
  catch{return false;}
}

if(nonce&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(nonce)&&payrollOpener()){
  const opened=Date.now();let sent=false,finished=false,timer=null;
  pane.hidden=false;
  const received=e=>{
    if(!sent||finished||e.origin!==location.origin||e.source!==opener||
      e.data?.type!=='bhcs-journal-roster-received-v1'||e.data.nonce!==nonce)return;
    finished=true;clearTimeout(timer);
    history.replaceState(history.state,'',location.pathname+location.search);
    status.textContent='名冊已送到薪資系統，請回到原分頁選出勤檔案。';
    window.removeEventListener('message',received);
    window.opener=null;
  };
  window.addEventListener('message',received);
  send.addEventListener('click',async()=>{
    const uid=getAuth().currentUser?.uid;
    if(!uid||!currentUser?.isAdmin||currentUser.uid!==uid){status.textContent='請使用教室日誌主管帳號。';return;}
    if(!payrollOpener()||Date.now()-opened>=600000){status.textContent='請回薪資系統重新讀取名冊。';return;}
    send.disabled=true;status.textContent='正在讀取最新老師名冊…';
    try{
      const result=await getDocsFromServer(collection(db,'teachers'));
      if(!currentUser?.isAdmin||currentUser.uid!==uid||getAuth().currentUser?.uid!==uid||
         !payrollOpener()||Date.now()-opened>=600000)throw Error();
      const rows=result.docs.map(d=>{
        const t=d.data();return {name:typeof t.name==='string'?t.name.trim().normalize('NFC'):'',account:t.userId};
      });
      if(!rows.length||rows.length>500||rows.some(r=>!r.name||r.name.length>100||
         typeof r.account!=='string'||!/^[a-z0-9_-]{3,64}$/.test(r.account)||r.account==='admin')){
        status.textContent='名冊內有無效或缺漏的姓名／帳號，未傳送。請先確認教室日誌老師名冊。';
        send.disabled=false;return;
      }
      sent=true;
      status.textContent='等待薪資系統確認收到…';
      timer=setTimeout(()=>{
        if(!finished){sent=false;status.textContent='薪資系統未確認收到。請回薪資系統重新讀取名冊。';}
      },5000);
      opener.postMessage({type:'bhcs-journal-roster-v1',nonce,rows},location.origin);
    }catch{
      clearTimeout(timer);sent=false;
      status.textContent='無法讀取、驗證或傳送名冊。請確認主管登入或回薪資系統重試。';
      send.disabled=false;
    }
  });
}
