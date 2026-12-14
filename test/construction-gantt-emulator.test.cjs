const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { test } = require('node:test');

const deps = process.env.GANTT_FIREBASE_DEPS;
const read = file => readFileSync(resolve(__dirname,'..',file),'utf8');
const feature = 'app/features/construction-progress/';
const source = name => read(feature+'gantt/'+name+'.js');

test('isolated Firestore transactions and security rules for planned and actual schedules', {skip: !deps,timeout:75000}, async () => {
  const requireFirebase = createRequire(resolve(deps,'package.json'));
  const { initializeTestEnvironment, assertFails } = requireFirebase('@firebase/rules-unit-testing');
  const sdk = requireFirebase('firebase/firestore');
  const { collection, doc, getDoc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp, setDoc, updateDoc, writeBatch } = sdk;
  const baseline = process.env.GANTT_BASELINE_RULES
    ? readFileSync(process.env.GANTT_BASELINE_RULES,'utf8'):read('firestore.rules');
  const proposal=read('test/fixtures/gantt-minimal-review.rules');
  const options = {host:'127.0.0.1',port:8293};
  const active = {status:'prog',schedule:[],progressMonths:{}};
  const seed = env=>env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    await Promise.all([
      ...['manager','admin','supervisor','staff','resigned','disabled','inactive'].map(uid=>setDoc(doc(db,'members',uid),{
        role:['resigned','disabled','inactive'].includes(uid)?'staff':uid,
        status:['resigned','disabled','inactive'].includes(uid)?uid:'active'
      })),
      ...['alpha','beta','snapshot','no-plan'].map(id=>setDoc(doc(db,'projects',id),active)),
      setDoc(doc(db,'projects','closed'),{...active,status:'done',progressLegacyClosedMonth:'2026-01',schedule:[
        {stage:'木作',date:'2026-01-12',note:'已完工保留'}
      ]}),
      setDoc(doc(db,'projects','archived'),{...active,progressArchived:true})
    ]);
  });
  const original=await initializeTestEnvironment({projectId:'demo-gantt-baseline-'+process.pid,firestore:{...options,rules:baseline}});
  try{
    await original.clearFirestore();
    await seed(original);
    const staff=original.authenticatedContext('staff').firestore();
    await setDoc(doc(staff,'ganttPlans','missing','months','2000-01'),{unscoped:true});
    assert.equal((await getDocFromServer(doc(staff,'ganttPlans','missing','months','2000-01'))).data().unscoped,true);
  }finally{await original.cleanup();}

  const env=await initializeTestEnvironment({projectId:'demo-gantt-stage2-'+process.pid,firestore:{...options,rules:proposal}});
  try{
    await env.clearFirestore();
    await seed(env);
    const staff=env.authenticatedContext('staff').firestore();
    const supervisor=env.authenticatedContext('supervisor').firestore();
    const manager=env.authenticatedContext('manager').firestore();
    const admin=env.authenticatedContext('admin').firestore();
    const anonymous=env.unauthenticatedContext().firestore();
    const resigned=env.authenticatedContext('resigned').firestore();
    const memberMissing=env.authenticatedContext('not-a-member').firestore();
    const disabled=env.authenticatedContext('disabled').firestore();
    const inactive=env.authenticatedContext('inactive').firestore();
    const projects=read('app/shared/projects.js');
    const dates=projects.slice(projects.indexOf('function projectStageToday'),projects.indexOf('function projectStageInitial'));
    const scheduleSource=read(feature+'schedule-grid.js');
    const schedule=scheduleSource.slice(scheduleSource.indexOf('async function saveProgressSchedule'),scheduleSource.indexOf('window.addEvFromStage'));
    const progress=read('app/shared/project-progress.js');
    const core=read('app/shared/core.js');
    const bibleItems=core.slice(core.indexOf('function normalizeBibleItem'),core.indexOf('function flatPhaseCount'));
    const pendingCount=core.slice(core.indexOf('function countPendingBibleItems'),core.indexOf('function pendBadge'));
    const close=projects.slice(projects.indexOf('function projectStageFingerprint'),projects.indexOf('let projectStageRenderedDay'));
    const store=source('gantt-store').replace(/const GANTT_FIRESTORE_PLANS_ENABLED=(?:true|false);/,
      'const GANTT_FIRESTORE_PLANS_ENABLED=enableGanttPlans;');
    const runtime=[dates,progress,bibleItems,pendingCount,close,source('gantt-data'),source('gantt-operations'),store,
      source('gantt-history'),source('gantt-stages'),source('gantt-report'),schedule].join('\n');
    let lastId=0;
    function client(database,uid,role,status='active',enableGanttPlans=true){
      const S={projects:[],progressArchivedProjects:[],progressWorkOrders:{},progressDesignOrders:{},members:[{uid,role,status}]};
      const bindings={S,db:database,currentUser:{uid},currentRole:role,localTestMode:false,enableGanttPlans,
        doc,collection,onSnapshot,getDocFromServer,fbRunTransaction:runTransaction,serverTimestamp,activePanel:'progress',
        designProjectOrder:[],bibleStageDoc:stage=>doc(database,'bible',stage),sc:()=> '#cceedd',tc:()=> '#006622',
        defaultDateDayType:date=>[0,6].includes(new Date(date+'T12:00:00Z').getUTCDay())?'holiday':'work',
        setSyncing(){},setSynced(){},getBibleStages:()=>['木作','水電'],isProgressDesignStage:()=>false,
        displayStageName:stage=>stage||'',resolveBibleStage:()=>'',progressItemId:()=>uid+'-'+(++lastId),
        isAdmin:()=>['admin','manager'].includes(role)};
      const api=new Function(...Object.keys(bindings),runtime+
        '\nreturn {plan:getGanttPlanStore(), writeGanttActual, projectStageToday, progressAllSchedule, progressMonthSchedule, ganttHistoryDays, prepareGanttClosure, readGanttClosure, writeProjectStageChange, ganttCanAccess};'
      )(...Object.values(bindings));
      api.load=async id=>{
        const data={id,...(await getDocFromServer(doc(database,'projects',id))).data()};
        S.projects=[...S.projects.filter(project=>project.id!==id),data];return data;
      };
      return api;
    }
    const a=client(manager,'manager','manager');
    const b=client(staff,'staff','staff');
    const c=client(supervisor,'supervisor','supervisor');
    const d=client(admin,'admin','admin');
    const today=a.projectStageToday();
    const firstMonth=today.slice(0,7);
    const next=new Date(firstMonth+'-01T00:00:00Z');next.setUTCMonth(next.getUTCMonth()+1);
    const secondMonth=next.toISOString().slice(0,7);
    const past='2000-01-04';
    const first=firstMonth+'-05', same=firstMonth+'-07', second=secondMonth+'-12';
    const range={start:'2000-01-01',end:secondMonth+'-20'};
    const planRef=(db,id,month)=>month?doc(db,'ganttPlans',id,'months',month):doc(db,'ganttPlans',id);
    const add=(date,note)=>({type:'add',date,note,stage:'木作'});
    async function listenAcrossWrite(ref,change,matches){
      let initial,changed,fail;
      const ready=new Promise(resolve=>{initial=resolve;});
      const updated=new Promise((resolve,reject)=>{changed=resolve;fail=reject;});
      const stop=onSnapshot(ref,snap=>{
        if(snap.metadata.fromCache)return;
        initial();
        if(matches(snap.data()))changed(snap.data());
      },fail);
      try{
        await Promise.race([ready,updated]);
        const result=await change();
        return {result,latest:await updated};
      }finally{stop();}
    }

    await a.plan.saveRange('alpha',range,null);
    await b.plan.saveRange('beta',{start:first,end:second},null);
    for(const database of [anonymous,resigned,disabled,inactive,memberMissing]){
      await assertFails(getDocFromServer(planRef(database,'alpha')));
      await assertFails(updateDoc(planRef(database,'alpha'),{rangeEnd:second,updatedAt:serverTimestamp()}));
    }
    await assert.rejects(b.plan.saveRange('archived',range,null),/無法管理/);
    await assertFails(getDocFromServer(planRef(staff,'missing')));
    await assertFails(setDoc(planRef(staff,'alpha',firstMonth),{
      month:secondMonth,entries:[],revision:1,updatedBy:'staff',updatedAt:serverTimestamp()
    }));
    await assert.rejects(c.plan.writePlan('alpha',[add(past,'拒絕')]),/唯讀/);
    await assert.rejects(b.plan.writePlan('alpha',[add(past,'拒絕')]),/唯讀/);
    console.log('Gantt Rules: baseline and membership checks passed');
    await d.plan.writePlan('alpha',[add(past,'歷史預計')]);
    const planned=await a.plan.writePlan('alpha',[add(first,'第一筆'),add(first,'同日第二筆')]);
    assert.equal(planned[0].after.length,2);
    const other=await getDocFromServer(planRef(staff,'beta',firstMonth));assert.equal(other.exists(),false);
    const reread=await getDocFromServer(planRef(admin,'alpha',firstMonth));
    assert.deepEqual(reread.data().entries.map(item=>item.note),['第一筆','同日第二筆']);
    assert.equal((await getDocFromServer(planRef(staff,'alpha'))).data().updatedBy,'manager');
    const observed=reread.data().entries[0];
    const {result:edits,latest:livePlan}=await listenAcrossWrite(planRef(admin,'alpha',secondMonth),
      ()=>b.plan.writePlan('alpha',[{type:'move',observed,date:second}]),
      record=>record?.entries.some(entry=>entry.id===observed.id));
    assert.equal(edits.length,2);
    assert.deepEqual((await getDocFromServer(planRef(admin,'alpha',secondMonth))).data().entries[0],{...observed,date:second});
    assert.deepEqual(livePlan.entries[0],{...observed,date:second});
    await assert.rejects(a.plan.writePlan('alpha',[{type:'delete',observed}]),/無法唯一辨識/);
    await assert.rejects(a.plan.saveRange('alpha',{start:first,end:same},range),error=>{
      assert.ok(error.outside.some(item=>item.includes(past)));
      assert.ok(error.outside.some(item=>item.includes(second)));
      return true;
    });
    console.log('Gantt Rules: planned monthly transactions and range verification passed');

    // The existing schedule listener sees both a month-view write and writes
    // through the Gantt adapter, without a duplicate collection.
    const actualA=await a.load('alpha');
    await b.load('alpha');
    const baseEntry={date:first,stage:'木作',label:'木作',note:'月視圖備註',time:'09:00',
      completed:true,bg:'#113355',_progressItemId:'existing',other:{confirmed:true}};
    const secondEntry={...baseEntry,note:'同日另一筆',_progressItemId:'same-day'};
    await runTransaction(manager,async tx=>{
      const ref=doc(manager,'projects','alpha');
      await tx.get(ref);
      tx.update(ref,{progressMonths:{[firstMonth]:{schedule:[baseEntry,secondEntry]}},progressWriteMonths:[firstMonth]});
    },{maxAttempts:1});
    assert.equal(a.progressAllSchedule(actualA).length,0);
    assert.equal(a.progressAllSchedule(await a.load('alpha')).length,2);
    const originalActual=(await a.load('alpha')).progressMonths[firstMonth].schedule[0];
    const {result:managerUpdate,latest:liveProject}=await listenAcrossWrite(doc(staff,'projects','alpha'),
      ()=>a.writeGanttActual('alpha',[{type:'update',observed:originalActual,note:'甘特修訂'}]),
      project=>a.progressAllSchedule(project).some(entry=>entry.note==='甘特修訂'));
    assert.equal(managerUpdate[0].after[0].note,'甘特修訂');
    assert.equal(a.progressAllSchedule(liveProject)[0].note,'甘特修訂');
    await b.load('alpha');
    await assert.rejects(b.writeGanttActual('alpha',[{type:'move',observed:managerUpdate[0].after[0],date:past}]),/唯讀/);
    await a.load('alpha');
    const moved=await a.writeGanttActual('alpha',[{type:'move',observed:managerUpdate[0].after[0],date:second}]);
    assert.equal(moved.length,2);
    let actual=a.progressAllSchedule(await b.load('alpha'));
    assert.deepEqual(actual.find(item=>item._progressItemId==='existing'),{...baseEntry,date:second,note:'甘特修訂'});
    assert.deepEqual(actual.find(item=>item._progressItemId==='same-day'),secondEntry);
    await a.load('alpha');
    const collision=actual.find(item=>item._progressItemId==='existing');
    await b.writeGanttActual('alpha',[{type:'update',observed:collision,note:'主管已讀取前的另一筆修改'}]);
    await assert.rejects(a.writeGanttActual('alpha',[{type:'delete',observed:collision}]),/已被更新/);
    await a.load('alpha');
    const beforeFailure=await a.load('alpha');
    const validItem=a.progressAllSchedule(beforeFailure).find(item=>item._progressItemId==='same-day');
    await assert.rejects(a.writeGanttActual('alpha',[{type:'delete',observed:validItem},{type:'delete',observed:collision}]),/已被修改/);
    assert.deepEqual(await a.load('alpha'),beforeFailure);
    await a.writeGanttActual('alpha',[{type:'delete',observed:validItem},add(same,'甘特新增')]);
    actual=a.progressAllSchedule(await a.load('alpha'));
    assert.equal(actual.some(item=>item._progressItemId==='same-day'),false);
    assert.equal(actual.some(item=>item.note==='甘特新增'),true);
    const legacy={date:same,stage:'木作',note:'相同的舊紀錄'};
    await env.withSecurityRulesDisabled(async ctx=>{
      const ref=doc(ctx.firestore(),'projects','beta');
      await updateDoc(ref,{schedule:[legacy,legacy]});
    });
    await a.load('beta');
    await assert.rejects(a.writeGanttActual('beta',[{type:'delete',observed:legacy}]),/無法唯一辨識/);
    assert.equal(a.progressAllSchedule(await a.load('beta')).length,2);
    assert.equal(a.progressAllSchedule(await a.load('closed'))[0].note,'已完工保留');
    console.log('Gantt Rules: actual transactions and stale updates passed');

    // An undo only touches days this user originally changed, and rejects a
    // replay when a second user has added or changed records on those days.
    const restore=(action,reverse=true)=>({range,restore:action.days.map(({date,before,after})=>
      ({date,before:reverse?after:before,after:reverse?before:after}))});
    const day=firstMonth+'-16', otherDay=firstMonth+'-17', linkedDay=firstMonth+'-18';
    const scope={range,stage:'木作',observed:new Map([[day,[]]])};
    const planHistory=a.ganttHistoryDays('planned',await a.plan.writePlan('alpha',[add(day,'先儲存')],scope));
    await b.plan.writePlan('alpha',[add(day,'同日其他人新增')]);
    await assert.rejects(a.plan.writePlan('alpha',[],restore(planHistory)),/同日工程已有其他變更/);
    await assert.rejects(a.plan.writePlan('alpha',[add(day,'過期的新增')],scope),/排程已被更新/);
    assert.equal((await getDocFromServer(planRef(manager,'alpha',firstMonth))).data().entries
      .filter(entry=>entry.date===day).length,2);

    await a.load('alpha');
    const actualHistory=a.ganttHistoryDays('actual',await a.writeGanttActual('alpha',[add(day,'甘特新增可復原')],scope));
    await b.load('alpha');
    await b.writeGanttActual('alpha',[add(otherDay,'別的日期不受影響')]);
    await a.load('alpha');
    await a.writeGanttActual('alpha',[],restore(actualHistory));
    let checked=a.progressAllSchedule(await a.load('alpha'));
    assert.equal(checked.some(item=>item.date===day),false);
    assert.equal(checked.some(item=>item.date===otherDay),true);
    await a.writeGanttActual('alpha',[],restore(actualHistory,false));
    assert.equal(a.progressAllSchedule(await a.load('alpha')).find(item=>item.date===day)._progressItemId,
      actualHistory.days[0].after[0]._progressItemId);
    await b.load('alpha');
    await b.writeGanttActual('alpha',[add(day,'實際同日其他人新增')]);
    await a.load('alpha');
    await assert.rejects(a.writeGanttActual('alpha',[],restore(actualHistory)),/同日工程已有其他變更/);
    checked=a.progressAllSchedule(await a.load('alpha'));
    assert.equal(checked.filter(item=>item.date===day).length,2);
    await a.plan.saveRange('alpha',{...range,end:secondMonth+'-21'},range);
    await assert.rejects(a.writeGanttActual('alpha',[add(linkedDay,'舊日期範圍仍然不可寫')],{range}),/日期範圍已被修改/);
    assert.ok(!a.progressAllSchedule(await a.load('alpha')).some(item=>item.date===linkedDay));
    console.log('Gantt Rules: atomic undo/redo, live conflicts and stale ranges passed');

    const metadata=(await getDoc(planRef(staff,'alpha'))).data();
    const batch=writeBatch(staff);
    batch.set(planRef(staff,'alpha','2000-01'),{month:'2000-01',entries:[],revision:metadata.revision+1,updatedBy:'staff',updatedAt:serverTimestamp()});
    batch.update(planRef(staff,'alpha'),{revision:metadata.revision+1,writeMonths:['2000-01'],updatedBy:'staff',updatedAt:serverTimestamp()});
    await assertFails(batch.commit());
    assert.equal((await getDocFromServer(planRef(manager,'alpha','2000-01'))).data().entries.length,1);

    const editStage=async client=>{
      const info=await client.plan.inspectStages('alpha');
      const records={
        planned:info.planned.filter(row=>row.stage==='木作').sort((l,r)=>l.date.localeCompare(r.date)),
        actual:client.progressAllSchedule(info.project).filter(row=>row.stage==='木作').sort((l,r)=>l.date.localeCompare(r.date))
      };
      return {stage:'木作',beforeOrder:info.order,afterOrder:['水電'],
        beforeRecords:records,afterRecords:{planned:[],actual:[]}};
    };
    await assert.rejects(b.plan.writeStages('alpha',await editStage(b)),/無法編輯的月份/);
    const edit=await editStage(a);
    const otherStage={type:'add',stage:'水電',date:second,note:'保留另一工項'};
    await b.plan.writePlan('alpha',[otherStage]);
    await a.plan.writeStages('alpha',edit);
    assert.deepEqual((await a.plan.inspectStages('alpha')).order,['水電']);
    assert.deepEqual((await a.plan.inspectStages('alpha')).planned.map(item=>item.note),['保留另一工項']);
    assert.ok(a.progressAllSchedule(await a.load('alpha')).every(item=>item.stage!=='木作'));
    const undo={...edit,beforeOrder:edit.afterOrder,afterOrder:edit.beforeOrder,
      beforeRecords:edit.afterRecords,afterRecords:edit.beforeRecords};
    await a.plan.writeStages('alpha',undo);
    assert.deepEqual((await a.plan.inspectStages('alpha')).order,null);
    const restored=await editStage(a);
    assert.deepEqual(restored.beforeRecords,edit.beforeRecords);
    await b.plan.writePlan('alpha',[add(same,'同一工項的其他修改阻擋舊刪除')]);
    await assert.rejects(a.plan.writeStages('alpha',edit),/其他操作變更/);
    assert.ok((await a.plan.inspectStages('alpha')).planned.some(item=>item.note==='同一工項的其他修改阻擋舊刪除'));
    await a.plan.writeStages('alpha',{beforeOrder:null,afterOrder:['水電','木作']});
    await assert.rejects(a.plan.writeStages('alpha',{beforeOrder:null,afterOrder:['木作']}),/工項順序已被更新/);
    await assertFails(setDoc(doc(manager,'ganttPlans','closed','closures','latest'),{snapshot:true}));

    const target='snapshot';
    const closureRef=(database,id,month)=>doc(database,'ganttPlans',target,'closures',id,...(month?['months',month]:[]));
    const beforeClose=await a.load(target);
    const datesForClosure={start:firstMonth+'-01',end:secondMonth+'-20'};
    await b.plan.saveRange(target,datesForClosure,null);
    await b.plan.writePlan(target,[add(first,'預計第一筆'),add(first,'同日第二筆'),add(second,'隔月排程')]);
    const planInfo=await c.plan.inspectStages(target);
    await c.plan.writeStages(target,{beforeOrder:planInfo.order,afterOrder:['水電','木作']});
    await c.load(target);
    await c.writeGanttActual(target,[add(first,'主管實際排程')]);
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await Promise.all([
        setDoc(doc(db,'settings','dateColors'),{colors:{[first]:{dayType:'holiday',note:'例外休假'},[second]:{dayType:'work',note:'補班'}}}),
        setDoc(doc(db,'bible','木作'),{before:['已完成','仍待勾選',{text:'分組',emoji:'●'}]}),
        setDoc(doc(db,'checks',target+'_木作'),{items:[{done:true}]}),
        updateDoc(doc(db,'projects',target),{
          ['progressMonths.'+secondMonth]:{schedule:[{date:secondMonth+'-21',stage:'木作',note:'範圍外實際紀錄'}]}
        })
      ]);
    });
    const switchedOff=client(manager,'manager','manager','active',false);
    assert.equal(switchedOff.plan,null);
    assert.equal(await switchedOff.prepareGanttClosure(undefined,beforeClose),undefined);
    assert.equal(client(disabled,'disabled','staff','disabled').ganttCanAccess(),false);
    assert.equal(client(inactive,'inactive','staff','inactive').ganttCanAccess(),false);
    assert.equal(client(resigned,'resigned','staff','resigned').ganttCanAccess(),false);

    await assert.rejects(a.writeProjectStageChange(await a.load(target),{status:'done'},null,a.prepareGanttClosure),/日期範圍外/);
    assert.equal((await a.load(target)).status,'prog');
    await env.withSecurityRulesDisabled(async ctx=>{
      await updateDoc(doc(ctx.firestore(),'projects',target),{['progressMonths.'+secondMonth]:{schedule:[]}});
    });

    let failedClosureId;
    await assertFails(a.writeProjectStageChange(await a.load(target),{status:'done'},null,async(tx,project)=>{
      const snapshot=await a.prepareGanttClosure(tx,project);
      failedClosureId=snapshot.ganttClosureId;
      tx.set(closureRef(manager,failedClosureId,'invalid'),{month:'invalid'});
      return snapshot;
    }));
    assert.equal((await a.load(target)).status,'prog');
    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      assert.equal((await getDocFromServer(closureRef(db,failedClosureId))).exists(),false);
      assert.equal((await getDocFromServer(closureRef(db,failedClosureId,firstMonth))).exists(),false);
    });
    await a.writeProjectStageChange(await a.load(target),{status:'done'},null,a.prepareGanttClosure);
    const completed=await a.load(target);
    assert.equal(completed.status,'done');
    assert.match(completed.ganttClosureId,/^[A-Za-z0-9]{20}$/);
    const frozen=await b.readGanttClosure(target,completed.ganttClosureId);
    assert.deepEqual(frozen.months,[firstMonth,secondMonth]);
    assert.deepEqual(frozen.range,datesForClosure);
    assert.deepEqual(frozen.stages,['水電','木作','無']);
    assert.deepEqual(frozen.planned.map(entry=>entry.item.note),['預計第一筆','同日第二筆','隔月排程']);
    assert.deepEqual(frozen.actual.map(entry=>entry.item.note),['主管實際排程']);
    assert.equal(frozen.pending['木作'],1);
    assert.deepEqual(frozen.days[first],{type:'holiday',note:'例外休假'});
    assert.deepEqual(frozen.days[second],{type:'work',note:'補班'});
    for(const database of [anonymous,resigned,disabled,inactive,memberMissing]){
      await assertFails(getDocFromServer(closureRef(database,completed.ganttClosureId)));
    }
    await assertFails(updateDoc(closureRef(manager,completed.ganttClosureId,firstMonth),{planned:[]}));
    await assertFails(b.plan.writePlan(target,[add(first,'結案後不寫入')]));
    await a.writeProjectStageChange(completed,{status:'prog'});
    await b.plan.writePlan(target,[add(first,'重開後再排程')]);
    await a.writeProjectStageChange(await a.load(target),{status:'done'},null,a.prepareGanttClosure);
    const completedAgain=await a.load(target);
    assert.notEqual(completedAgain.ganttClosureId,completed.ganttClosureId);
    assert.deepEqual(await b.readGanttClosure(target,completed.ganttClosureId),frozen);
    assert.ok((await c.readGanttClosure(target,completedAgain.ganttClosureId)).planned
      .some(entry=>entry.item.note==='重開後再排程'));

    await env.withSecurityRulesDisabled(async ctx=>{
      const db=ctx.firestore();
      await setDoc(closureRef(db,completedAgain.ganttClosureId,firstMonth),{month:firstMonth,actual:[],planned:null,days:{}});
    });
    await assert.rejects(b.readGanttClosure(target,completedAgain.ganttClosureId),/快照不完整/);
    await a.writeProjectStageChange(await a.load('no-plan'),{status:'done'},null,a.prepareGanttClosure);
    assert.equal((await a.load('no-plan')).ganttClosureId,undefined);
    console.log('Gantt Rules: atomic closure, frozen report reads, reopening and account restrictions passed');

  }finally{
    await env.cleanup();
  }
});
