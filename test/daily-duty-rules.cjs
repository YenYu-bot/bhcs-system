const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,getDoc,setDoc,updateDoc}=require('firebase/firestore');
(async()=>{
  if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use only the Firestore emulator.');
  const env=await initializeTestEnvironment({projectId:'demo-bhcs-cleaning',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  try {
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await setDoc(doc(db,'teachers','u1'),{userId:'lead'});
      await setDoc(doc(db,'teachers','u2'),{userId:'co'});
      await setDoc(doc(db,'teachers','u3'),{userId:'other'});
      await setDoc(doc(db,'classes','c1'),{teacherId:'lead',memberIds:['co','t4','t5','t6','outside-date'],members:[{teacherId:'co',type:'co'},{teacherId:'t4',type:'co'},{teacherId:'t5',type:'co'},{teacherId:'t6',type:'sub',from:'2026-12-05',to:'2026-12-05'},{teacherId:'outside-date',type:'sub',to:'2026-12-04'}],students:['學生甲','學生乙']});
      for(const id of ['lead','co','other','t4','t5','t6','outside-date'])await setDoc(doc(db,'logins',id),{userId:id});
      for(const [id,name] of [['skip1','巫老師'],['skip2','劉老師'],['skip3','薛老師'],['normal','巫老師國文']]){
        await setDoc(doc(db,'classes',id),{name,teacherId:'lead',students:['學生甲']});
      }
      await setDoc(doc(db,'entries','legacy'),{date:'12/5',classId:'c1',teacherId:'lead',savedAt:1});
      await setDoc(doc(db,'entries','olderFullDate'),{date:'2026-12-04',classId:'c1',teacherId:'lead',savedAt:1});
    });
    const lead=env.authenticatedContext('u1',{email:'lead@bhcs.local'}).firestore();
    const co=env.authenticatedContext('u2',{email:'co@bhcs.local'}).firestore();
    const other=env.authenticatedContext('u3',{email:'other@bhcs.local'}).firestore();
    const guest=env.unauthenticatedContext().firestore();
    const d='2026-12-05', target=(db,id='daily_'+d+'_c1')=>doc(db,'entries',id);
    const base={date:d,classId:'c1',teacherId:'lead'};
    const duty=(students,teachers,pos)=>({classroomDuty:{students,teachers,...(pos?{teacherPositions:pos}:{})}});
    await assertFails(setDoc(target(lead),base));
    await assertFails(setDoc(target(lead),{...base,...duty([],[])}));
    await assertFails(setDoc(target(lead),{...base,...duty(['不是名冊學生'],[])}));
    await assertFails(setDoc(target(lead),{...base,...duty([],['無此帳號'])}));
    await assertFails(setDoc(target(lead),{...base,...duty(['學生甲','學生甲'],[])}));
    await assertFails(setDoc(target(lead,'random'),{...base,...duty(['學生甲'],[])}));
    await assertFails(setDoc(target(other),{...base,teacherId:'other',...duty(['學生甲'],[])}));
    await assertFails(setDoc(target(lead),{...base,...duty(['學生甲'],['other'],[-1])}));
    await assertFails(setDoc(target(lead),{...base,...duty(['學生甲'],['other'],[0])}));
    await assertFails(setDoc(target(lead),{...base,...duty([],['outside-date'],[4])}));
    await assertFails(setDoc(target(lead),{...base,...duty([],['co'])}));
    await assertSucceeds(setDoc(target(lead),{...base,...duty(['學生甲'],['lead','co','t4','t5','t6'],[-1,0,1,2,3])}));
    await assertSucceeds(updateDoc(target(co),duty([],['co'],[0])));
    await assertFails(updateDoc(target(co),duty([],['other'],[0])));
    await assertFails(updateDoc(target(co),{...duty([],[])}));
    await assertFails(updateDoc(target(lead),{date:'2026-12-06'}));
    await assertFails(getDoc(target(guest)));
    await assertSucceeds(updateDoc(target(lead,'legacy'),{todayProgress:'舊資料依然可編輯'}));
    await assertSucceeds(updateDoc(target(lead,'olderFullDate'),{...duty(['學生甲'],[]),todayProgress:'補記值日生'}));
    for(const id of ['skip1','skip2','skip3']){
      const dkey='daily_'+d+'_'+id;
      await assertSucceeds(setDoc(target(lead,dkey),{...base,classId:id}));
      await assertFails(updateDoc(target(lead,dkey),duty(['學生甲'],[])));
    }
    await assertFails(setDoc(target(lead,'daily_'+d+'_normal'),{...base,classId:'normal'}));
    const admin=env.authenticatedContext('admin',{email:'admin@bhcs.local'}).firestore();
    const cls=(db,id)=>doc(db,'classes',id);
    await assertFails(updateDoc(cls(lead,'normal'),{dutyExempt:true}));
    await assertSucceeds(updateDoc(cls(admin,'normal'),{dutyExempt:true,weeklyQuizExempt:false}));
    await assertSucceeds(setDoc(target(lead,'daily_'+d+'_normal'),{...base,classId:'normal'}));
    await assertSucceeds(updateDoc(cls(admin,'c1'),{dutyExempt:true}));
    await assertSucceeds(updateDoc(target(lead),{notes:'既有值日生保留'}));
    await assertSucceeds(updateDoc(cls(admin,'skip1'),{dutyExempt:false}));
    await assertFails(setDoc(target(lead,'daily_2026-12-06_skip1'),{...base,date:'2026-12-06',classId:'skip1'}));
    await assertSucceeds(setDoc(target(lead,'daily_2026-12-06_skip1'),{...base,date:'2026-12-06',classId:'skip1',...duty(['學生甲'],[])}));
    console.log('Daily duty rules: mandatory roster-backed selection, fixed daily key and preserved legacy dates PASS.');
  } finally { await env.cleanup(); }
})().catch(e=>{console.error(e);process.exit(1)});
