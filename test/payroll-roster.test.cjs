'use strict';
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../js/payroll-roster.mjs'),'utf8').replace(/^import .*;\n/gm,'');
const nonce='12345678-1234-4567-8901-123456789abc', origin='https://yenyu-bot.github.io';
async function run({admin=true,pathname='/bhcs-payroll/',logout=false}={}){
 let click,receiver,reads=0,exchanged=[],historyEdits=0;
 const pane={hidden:true},send={addEventListener:(k,fn)=>click=fn},status={};
 const opener={location:{origin,pathname},postMessage:(...args)=>exchanged.push(args)};
 const auth={currentUser:{uid:'synthetic_uid'}};
 const context={
   URLSearchParams,location:{origin,hash:'#payroll-roster='+nonce,pathname:'/bhcs-system/',search:''},
   document:{getElementById:id=>({payrollRosterTransfer:pane,sendPayrollRoster:send,payrollRosterResult:status})[id]},
   window:{opener,addEventListener:(k,fn)=>receiver=fn,removeEventListener(){}},
   currentUser:{uid:'synthetic_uid',isAdmin:admin},getAuth:()=>auth,db:{},collection:(db,col)=>col,
   async getDocsFromServer(col){assert.equal(col,'teachers');reads++;if(logout)auth.currentUser=null;return {docs:[{data:()=>({name:'合成員工',userId:'synthetic_staff',authEmail:'private@bhcs.local',other:'not transferred'})}]};},
   Date,history:{replaceState:()=>historyEdits++},setTimeout:()=>123,clearTimeout(){},
 };
 vm.runInNewContext(src,context);
 if(click)await click();
 return {pane,reads,status,exchanged,ack:(source,expectedNonce)=>receiver({source,origin,data:{type:'bhcs-journal-roster-received-v1',nonce:expectedNonce}}),opener,edits:()=>historyEdits};
}
(async()=>{
 const a=await run();assert.equal(a.reads,1);assert.equal(a.pane.hidden,false);
 const sent=JSON.parse(JSON.stringify(a.exchanged));
 assert.deepEqual(sent,[[{type:'bhcs-journal-roster-v1',nonce,rows:[{name:'合成員工',account:'synthetic_staff'}]},origin]]);
 a.ack({},nonce);a.ack(a.opener,'wrong');assert.equal(a.edits(),0);a.ack(a.opener,nonce);assert.equal(a.edits(),1);
 const teacher=await run({admin:false});assert.equal(teacher.reads,0);assert.equal(teacher.exchanged.length,0);
 const wrong=await run({pathname:'/other/'});assert.equal(wrong.pane.hidden,true);assert.equal(wrong.reads,0);
 const signout=await run({logout:true});assert.equal(signout.reads,1);assert.equal(signout.exchanged.length,0);
 console.log('PASS journal roster transfer: manager only, verified opener, server read, minimal payload, verified acknowledgement, logout abort');
})().catch(e=>{console.error(e);process.exitCode=1;});
