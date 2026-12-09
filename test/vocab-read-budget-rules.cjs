// 合成 25 人班：只使用 Firestore Emulator；不聲稱正式帳單數字。
const assert=require('node:assert/strict'), fs=require('fs'),{initializeTestEnvironment}=require('@firebase/rules-unit-testing');
const {getDocs,getDoc,query,where,collection,doc,writeBatch}=require('firebase/firestore');
(async()=>{const projectId='demo-bhcs-vocab';
if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Use only the Firestore emulator.');
const e=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
try{
 const cid='國中-國一';
 await e.withSecurityRulesDisabled(async c=>{const d=c.firestore(), b=writeBatch(d);
 b.set(doc(d,'teachers','teacherUid'),{userId:'bhcst0002'});
 b.set(doc(d,'vm_accounts','bhcst0002'),{role:'admin',assignedClasses:[cid]});
 for(let i=1;i<=27;i++){const id='bhcs'+('00000'+i).slice(-5);
 b.set(doc(d,'vm_accounts',id),{role:'student',name:'合成 '+i,classes:[i<=25?cid:'高中-高三']});
 b.set(doc(d,'vm_users',id),{score:0});}await b.commit();});
 const d=e.authenticatedContext('teacherUid',{email:'bhcst0002@bhcs.local'}).firestore(), rest='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/emulator/v1/projects/'+projectId+':ruleCoverage';
 const capture=async()=>{
   const response=await fetch(rest);
   if(!response.ok) throw Error('Emulator coverage unavailable: '+response.status);
   const {report,rules}=await response.json(), counters={};
   const source=rules.files[0].content;
   const parents={9:'admin',11:'teacherExists',12:'teacherGet'};
   for(const [i,l] of source.split('\n').entries()){
     if(l.includes('function vmAccount(id)')) parents[i+1]='studentAccount';
     if(l.includes('function vmMyClasses()')) parents[i+1]='teacherAccount';
   }
   function scan(x){
     const p=x.sourcePosition;
     if(p && parents[p.line] && /^(exists|get)\(\/databases\//.test(source.slice(p.currentOffset,p.endOffset))){
       const label=parents[p.line];
       counters[label]=(counters[label]||0)+(x.values||[]).reduce((sum,v)=>sum+Number(v.count||0),0);
     }
     (x.children||[]).forEach(scan);
   }
   report.forEach(scan);
   return counters;
 };
 const delta=(a,b)=>Object.fromEntries(Object.keys(b).map(k=>[k,b[k]-(a[k]||0)]).filter(([,v])=>v));
 const before=await capture();
 const roster=await getDocs(query(collection(d,'vm_accounts'),where('classes','array-contains',cid)));
 const mid=await capture();
 const results=[];
 for(let i=0;i<roster.size;i+=8) results.push(...await Promise.all(roster.docs.slice(i,i+8).map(a=>getDoc(doc(d,'vm_users',a.id)))));
 const after=await capture();
 assert.equal(roster.size,25);
 assert.equal(results.filter(x=>x.exists()).length,25);
 console.log('PASS: 1 roster query / 25 accounts and 25 individual progress requests.');
 console.log('Emulator rule expression evaluations (not billed reads):',JSON.stringify({roster:delta(before,mid),progress:delta(mid,after)}));
}finally{try{await e.clearFirestore();}finally{await e.cleanup();}}})().catch(e=>{console.error(e);process.exit(1)})
