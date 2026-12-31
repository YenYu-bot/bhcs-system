const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,deleteDoc,updateDoc}=require('firebase/firestore');
const day=offset=>new Date(Date.now()+8*3600000+offset*86400000).toISOString().slice(0,10);
function closure(classId='own',patch={}){return {date:day(0),dateEnd:'',scope:'class',classIds:[classId],reason:'合成停課',status:'pending',createdRole:'teacher',createdBy:'owner',createdByName:'合成老師',createdAt:1798627200000,...patch};}
const asCases=[
 ['own',closure(),true],['co',closure('co'),true],['active-sub',closure('active-sub'),true],['last-co',closure('last-co'),true],['last-sub',closure('last-sub'),true],['expired-sub',closure('expired-sub'),false],['all',closure('own',{scope:'all',classIds:[]}),false],
 ['other',closure('other'),false],['mixed',closure('own',{classIds:['own','other']}),false],
 ['ranged',closure('own',{dateEnd:day(2)}),false],['archived',closure('archived'),false],
 ['missing',closure('none'),false],['role-forge',closure('own',{createdRole:'admin'}),false],
 ['malformed',closure('own',{date:'nonsense'}),false],['impossible-date',closure('own',{date:'2026-02-31'}),false],['approved',closure('own',{status:'approved'}),false],
 ['other-teacher',closure('own',{createdBy:'other'}),false],
 ['extra-review',closure('own',{reviewedBy:'admin'}),false],
 // New caller: verify the index in the actual members list with no roster-length cap.
 ['new-own',closure('own',{memberPosition:-1}),true],
 ['new-co',closure('co',{memberPosition:0}),true],
 ['new-active',closure('active-sub',{memberPosition:0}),true],
 ['new-long-co',closure('long-co',{memberPosition:20}),true],
 ['new-long-sub',closure('long-sub',{memberPosition:20}),true],
 ['legacy-long-co',closure('long-co'),false], // old page beyond its prior helper bound must refresh
 ['new-reordered',closure('long-co',{memberPosition:19}),false],
 ['new-bounds',closure('long-co',{memberPosition:21}),false],
 ['new-owner-forge',closure('co',{memberPosition:-1}),false],
 ['new-expired',closure('expired-sub',{memberPosition:0}),false],
 ['new-foreign',closure('other',{memberPosition:-1}),false],
 ['new-nonmember',closure('long-co',{memberPosition:0}),false],
 ['new-not-int',closure('co',{memberPosition:0.5}),false],
 ['new-string',closure('co',{memberPosition:'0'}),false],
 ['new-null',closure('co',{memberPosition:null}),false],
 ['new-negative',closure('co',{memberPosition:-2}),false],
 ['new-archived',closure('archived',{memberPosition:-1}),false],
 ['new-unknown-role',closure('unknown-role',{memberPosition:0}),false],
 ['new-all',closure('own',{scope:'all',classIds:[],memberPosition:-1}),false]
];
(async()=>{
 if(!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST??''))throw Error('Use only local Firestore Emulator');
 const rules=fs.readFileSync('firestore.rules','utf8');
 {
 const env=await initializeTestEnvironment({projectId:'demo-bhcs-rules',firestore:{rules}});
 const auth=id=>env.authenticatedContext(id,{email:id+'@bhcs.local'}).firestore();const owner=auth('owner'),admin=auth('admin'),other=auth('other'),anon=env.unauthenticatedContext().firestore();
 try{
   await env.clearFirestore();
   await env.withSecurityRulesDisabled(async c=>{
     const db=c.firestore();
     await Promise.all(['owner','other'].map(id=>setDoc(doc(db,'teachers',id),{name:'合成老師',userId:id})));
     for(const [id,data] of Object.entries({own:{teacherId:'owner'},co:{teacherId:'other',memberIds:['owner'],members:[{teacherId:'owner',type:'co'}]},other:{teacherId:'other'},'active-sub':{teacherId:'other',memberIds:['owner'],members:[{teacherId:'owner',type:'sub',from:day(-1),to:day(1)}]},'expired-sub':{teacherId:'other',memberIds:['owner'],members:[{teacherId:'owner',type:'sub',from:day(-2),to:day(-1)}]},'last-co':{teacherId:'other',memberIds:['owner'],members:[...Array.from({length:15},(_,i)=>({teacherId:'mock'+i,type:'co'})),{teacherId:'owner',type:'co'}]},'last-sub':{teacherId:'other',memberIds:['owner'],members:[...Array.from({length:15},(_,i)=>({teacherId:'mock'+i,type:'co'})),{teacherId:'owner',type:'sub',from:day(-1),to:day(1)}]},'long-co':{teacherId:'other',memberIds:[...Array.from({length:20},(_,i)=>'mock'+i),'owner'],members:[...Array.from({length:20},(_,i)=>({teacherId:'mock'+i,type:'co'})),{teacherId:'owner',type:'co'}]},'long-sub':{teacherId:'other',memberIds:[...Array.from({length:20},(_,i)=>'mock'+i),'owner'],members:[...Array.from({length:20},(_,i)=>({teacherId:'mock'+i,type:'co'})),{teacherId:'owner',type:'sub',from:day(-1),to:day(1)}]},'unknown-role':{teacherId:'other',memberIds:['owner'],members:[{teacherId:'owner',type:'unverified'}]},archived:{teacherId:'owner',archived:true}}))await setDoc(doc(db,'classes',id),{name:'合成班',...data});
     await setDoc(doc(db,'entries','daily_'+day(0)+'_other'),{classId:'other',teacherId:'other',date:day(0),students:['合成學生']});
   });
   for(const [name,data,expected] of asCases){
     const ref=doc(owner,'closures',name);
     await (expected?assertSucceeds:assertFails)(setDoc(ref,data));
   }
   await assertSucceeds(setDoc(doc(admin,'closures','admin-all'),closure('own',{scope:'all',classIds:[],dateEnd:day(2),status:'approved',createdRole:'admin',createdBy:'admin'})));
   await assertSucceeds(updateDoc(doc(admin,'closures','own'),{status:'approved'}));
   await assertFails(updateDoc(doc(owner,'closures','co'),{status:'approved'}));
   await assertFails(deleteDoc(doc(owner,'closures','co')));
   await assertSucceeds(deleteDoc(doc(admin,'closures','admin-all')));
   await assertFails(setDoc(doc(anon,'closures','anon'),closure()));
   // Confirm current existing compatibility: staff can read unrelated classes/entries/closures; not tenant isolated.
   await assertSucceeds(getDoc(doc(owner,'classes','other')));
   await assertSucceeds(getDoc(doc(owner,'entries','daily_'+day(0)+'_other')));
   await assertSucceeds(getDoc(doc(other,'closures','own')));
   await assertFails(getDoc(doc(anon,'classes','other')));
   console.log('closure-rules: owner/co/active substitute legacy <=16 and new >16 verified positions, administrator range/review/delete, denied scope and invalid records; existing shared staff reads unchanged');
 }finally{await env.cleanup();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
