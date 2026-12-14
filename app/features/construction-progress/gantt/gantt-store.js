// Enable after the dedicated Firestore Rules have been approved and published.
const GANTT_FIRESTORE_PLANS_ENABLED=false;
const GANTT_PLAN_SCHEMA=1;

function ganttSavedRange(meta){
  if(!meta)return null;
  if(meta.schemaVersion!==GANTT_PLAN_SCHEMA||!progressValidDate(meta.rangeStart)
    ||!progressValidDate(meta.rangeEnd)||meta.rangeStart>meta.rangeEnd
    ||!Number.isSafeInteger(meta.revision)||meta.revision<0
    ||(Object.hasOwn(meta,'stages')&&(!Array.isArray(meta.stages)
      ||meta.stages.some(stage=>typeof stage!=='string'||!stage||stage===GANTT_UNASSIGNED)
      ||new Set(meta.stages).size!==meta.stages.length))
    ||!meta.months||Array.isArray(meta.months)
    ||typeof meta.months!=='object'
    ||Object.entries(meta.months).some(([month,exists])=>!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||exists!==true)){
    throw new Error('甘特圖設定格式不正確，請通知管理員。');
  }
  return {start:meta.rangeStart,end:meta.rangeEnd};
}

function ganttMonthEntries(record,month,required=false){
  if(!record&&!required)return [];
  if(record?.month!==month||!Array.isArray(record.entries)||record.entries.some(entry=>
    !entry||typeof entry.id!=='string'||!entry.id||typeof entry.stage!=='string'
    ||typeof entry.note!=='string'||!progressValidDate(entry.date)||entry.date.slice(0,7)!==month)){
    throw new Error('預計進度 '+month+' 的資料未能驗證。');
  }
  return record.entries;
}

function createGanttPlanStore(transport){
  return {
    watch(projectId,month,receive,fail){
      return transport.watch(projectId,month,record=>{
        let value;
        try{value=month?ganttMonthEntries(record,month,true):(ganttSavedRange(record),record);}
        catch(error){fail(error);return;}
        receive(value);
      },fail);
    },
    async saveRange(projectId,range,expected){
      ganttCheckMember();
      if(!progressValidDate(range.start)||!progressValidDate(range.end)||range.start>range.end){
        throw new Error('結束日不得早於起始日，請確認日期。');
      }
      const uid=currentUser.uid;
      return transport.run(projectId,async tx=>{
        const [project,meta]=await Promise.all([tx.project(),tx.read()]);
        ganttCheckProject(project);
        const previous=ganttSavedRange(meta);
        if(!progressCheckDataEqual(previous,expected))throw new Error('日期範圍已被修改，請依最新設定重試。');
        if(progressCheckDataEqual(previous,range))return range;
        if(!previous||range.start>previous.start||range.end<previous.end){
          const months=Object.keys(meta?.months||{}).filter(month=>
            month<=range.start.slice(0,7)||month>=range.end.slice(0,7));
          const records=await Promise.all(months.map(month=>tx.read(month)));
          const planned=records.flatMap((record,index)=>ganttMonthEntries(record,months[index],true));
          const actual=progressAllSchedule(project).filter(item=>progressValidDate(item?.date));
          const outside=ganttOutsideRange({actual,planned},range);
          if(outside.length)throw Object.assign(new Error('範圍外仍有工程安排。請先移動或刪除下列工程，再調整日期。'),{outside});
        }
        tx.write(null,{revision:0,months:{},writeMonths:[],...meta,schemaVersion:GANTT_PLAN_SCHEMA,
          rangeStart:range.start,rangeEnd:range.end,updatedAt:transport.timestamp(),updatedBy:uid});
        return range;
      });
    },
    async writePlan(projectId,operations,scope){
      const change=ganttPrepareMutation(operations,'planned',scope);
      const uid=currentUser.uid;
      return transport.run(projectId,async tx=>{
        const [project,meta,...records]=await Promise.all([
          tx.project(),tx.read(),...change.months.map(month=>tx.read(month))
        ]);
        ganttCheckProject(project);
        const range=ganttSavedRange(meta);
        if(!range)throw new Error('請先儲存甘特圖日期範圍。');
        ganttCheckWriteRange(scope,range,change.dates);
        const entries=new Map(change.months.map((month,index)=>[month,ganttMonthEntries(records[index],month,!!meta.months[month])]));
        ganttCheckObservedDays(scope,month=>entries.get(month));
        const edits=change.apply(month=>entries.get(month));
        if(!edits.length)return [];
        const revision=meta.revision+1;
        const months={...meta.months};
        const audit={revision,updatedAt:transport.timestamp(),updatedBy:uid};
        for(const {month,after} of edits){
          months[month]=true;
          tx.write(month,{month,entries:after,...audit});
        }
        tx.write(null,{...meta,months,writeMonths:edits.map(edit=>edit.month),...audit});
        return edits;
      });
    },
    inspectStages:projectId=>transport.run(projectId,tx=>ganttInspectStages(tx)),
    writeStages:(projectId,change)=>transport.run(projectId,tx=>ganttSaveStages(tx,change,transport.timestamp()))
  };
}

function makeGanttFirestoreTransport(database){
  const ref=(project,month)=>month?doc(database,'ganttPlans',project,'months',month):doc(database,'ganttPlans',project);
  const data=snapshot=>snapshot.exists()?snapshot.data():null;
  return {
    timestamp:()=>serverTimestamp(),
    watch:(project,month,receive,fail)=>onSnapshot(ref(project,month),snapshot=>receive(data(snapshot)),fail),
    run:(project,action)=>fbRunTransaction(database,transaction=>action({
      project:async()=>{
        const record=data(await transaction.get(doc(database,'projects',project)));
        return record?{...record,id:project}:null;
      },
      read:async month=>data(await transaction.get(ref(project,month))),
      write:(month,value)=>transaction.set(ref(project,month),value),
      writeProject:patch=>transaction.update(doc(database,'projects',project),patch)
    }))
  };
}

function makeGanttLocalTransport(){
  const listeners=new Map();
  const read=(saved,month)=>month?saved.months?.[month]||null:saved.meta||null;
  return {
    timestamp:()=>new Date().toISOString(),
    watch(id,month,receive,fail){
      let active=true;
      const storageKey=ganttLocalPlanKey(id);
      const notify=()=>{
        if(!active)return;
        let record;
        try{record=read(ganttLocalPlan(id),month);}
        catch(error){fail(error);return;}
        receive(record);
      };
      if(!listeners.has(id))listeners.set(id,new Set());
      listeners.get(id).add(notify);
      const storage=event=>{
        if(event.key===storageKey)notify();
        if(event.key!==LOCAL_PREVIEW_STATE_KEY)return;
        try{
          const state=JSON.parse(event.newValue||'null')?.state;
          const incoming=state?.ganttPlansLocal?.[id];
          if(incoming){
            const project=state.projects?.find(item=>item.id===id);
            if(project)S.projects=S.projects.map(item=>item.id===id?project:item);
            S.ganttPlansLocal[id]=incoming;
            notify();
          }
        }catch(error){fail(error);}
      };
      window.addEventListener('storage',storage);
      queueMicrotask(notify);
      return ()=>{
        active=false;
        const watchers=listeners.get(id);
        watchers.delete(notify);
        if(!watchers.size)listeners.delete(id);
        window.removeEventListener('storage',storage);
      };
    },
    async run(id,action){
      const before=localStorage.getItem(LOCAL_PREVIEW_STATE_KEY);
      const saved=ganttLocalPlan(id);
      const next={...saved,months:{...saved.months}};
      const project=findProgressProject(id);
      let projectPatch;
      let dirty=false;
      const result=await action({
        project:()=>project,
        read:month=>read(saved,month),
        write:(month,value)=>{
          dirty=true;
          if(month)next.months[month]=value;
          else next.meta=value;
        },
        writeProject:patch=>{projectPatch=patch;}
      });
      if(dirty||projectPatch){
        if(localStorage.getItem(LOCAL_PREVIEW_STATE_KEY)!==before||findProgressProject(id)!==project){
          throw new Error('甘特圖資料已被更新，請重新操作。');
        }
        const plans=S.ganttPlansLocal,projects=S.projects;
        S.ganttPlansLocal={...plans,[id]:next};
        if(projectPatch)S.projects=projects.map(item=>item.id===id?{...item,...projectPatch}:item);
        try{saveLocalPreviewState(true);}
        catch(error){S.ganttPlansLocal=plans;S.projects=projects;throw error;}
        for(const notify of listeners.get(id)||[])queueMicrotask(notify);
      }
      return result;
    }
  };
}

function ganttLocalPlanKey(projectId){return 'progressGanttPlanV1:'+encodeURIComponent(projectId);}
function ganttLocalPlan(projectId){
  return S.ganttPlansLocal[projectId]||JSON.parse(localStorage.getItem(ganttLocalPlanKey(projectId)))||{};
}

async function ganttActualWriteRange(projectId,transaction){
  if(localTestMode)return ganttSavedRange(ganttLocalPlan(projectId).meta);
  const snapshot=await transaction.get(doc(db,'ganttPlans',projectId));
  return ganttSavedRange(snapshot.exists()?snapshot.data():null);
}

const ganttLocalPlanStore=createGanttPlanStore(makeGanttLocalTransport());
function getGanttPlanStore(){
  if(localTestMode)return ganttLocalPlanStore;
  return GANTT_FIRESTORE_PLANS_ENABLED?createGanttPlanStore(makeGanttFirestoreTransport(db)):null;
}
