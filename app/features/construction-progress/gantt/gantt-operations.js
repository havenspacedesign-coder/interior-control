// Operations carry the original entry observed by the caller. A move changes
// only the date and preserves the identity and all existing fields.
function ganttCanAccess(){
  const member=S.members.find(item=>(item.uid||item.id)===currentUser?.uid);
  const roles=['admin','manager','supervisor','staff'];
  return !!currentUser?.uid&&!!member&&roles.includes(member.role)&&roles.includes(currentRole)
    &&(member.status??'active')==='active';
}

function ganttCheckMember(){
  if(!ganttCanAccess()){
    throw new Error('目前帳號無法編輯甘特圖。');
  }
}

function ganttCheckProject(project){
  if(!project||project.progressArchived||!['prog','done'].includes(project.status)){
    throw new Error('此案件已不存在或無法管理工程排程。');
  }
}

function ganttCheckActualProject(project,months){
  ganttCheckProject(project);
  if(!months.every(month=>progressProjectVisible(project,month))){
    throw new Error('此案件在指定月份無法編輯實際排程。');
  }
}

function ganttPrepareOperations(operations,kind){
  ganttCheckMember();
  if(!Array.isArray(operations)||!operations.length)throw new Error('沒有要儲存的工程排程。');
  const idField=kind==='actual'?'_progressItemId':'id';
  const dates=new Set();
  const edits=operations.map(({type,observed,date,stage,note})=>{
    if(!['add','update','move','delete'].includes(type)||(type!=='add'&&!observed)){
      throw new Error('缺少原始工程紀錄，請重新選取。');
    }
    const days=type==='add'?[date]:type==='move'?[observed.date,date]:[observed.date];
    for(const day of days){
      if(!progressValidDate(day)||!progressCanEditDate(day))throw new Error('來源或目的月份為唯讀，或日期不正確。');
      dates.add(day.slice(0,7));
    }
    if((type==='update'||note!==undefined)&&typeof note!=='string')throw new Error('備註必須是文字。');
    if(type!=='add')return {type,observed,date,note};
    if(stage!==GANTT_UNASSIGNED&&(!getBibleStages().includes(stage)||isProgressDesignStage(stage))){
      throw new Error('請選取有效的施工工種。');
    }
    const entry=kind==='actual'?makeProgressScheduleEntry(date,stage):{id:progressItemId(),stage,date,note:''};
    if(note!==undefined)entry.note=note;
    return {type,entry};
  });
  const months=[...dates].sort();
  if(!isAdmin()&&months.length>2)throw new Error('一次操作最多可變更兩個月份的排程。');
  return {edits,months,idField};
}

function ganttEditBuckets({edits,months,idField},readMonth){
  const buckets=new Map(months.map(month=>{
    const before=readMonth(month);
    return [month,{month,before,after:[...before]}];
  }));
  const handled=new Map();
  const destinations=[];
  for(const edit of edits){
    if(edit.type==='add'){destinations.push(edit.entry);continue;}
    const original=edit.observed;
    const month=original.date.slice(0,7),bucket=buckets.get(month);
    const source=bucket.before;
    const matches=[];
    source.forEach((entry,index)=>{
      if(entry.date===original.date&&(original[idField]
        ?entry[idField]===original[idField]:progressCheckDataEqual(entry,original)))matches.push(index);
    });
    const index=matches[0],key=month+':'+index;
    if(matches.length!==1||handled.has(key)||!progressCheckDataEqual(source[index],original)){
      throw new Error('此筆工程無法唯一辨識，或已被修改。請重新選取最新紀錄。');
    }
    if(edit.type==='update')handled.set(key,{...source[index],note:edit.note});
    else if(edit.type==='move'&&edit.date===original.date)continue;
    else{
      handled.set(key,null);
      if(edit.type==='move')destinations.push({...source[index],date:edit.date});
    }
  }
  for(const bucket of buckets.values()){
    bucket.after=bucket.before.flatMap((entry,index)=>{
      const key=bucket.month+':'+index;
      if(!handled.has(key))return [entry];
      const updated=handled.get(key);
      return updated?[updated]:[];
    });
  }
  for(const entry of destinations)buckets.get(entry.date.slice(0,7)).after.push(entry);
  return [...buckets.values()].filter(bucket=>!progressCheckDataEqual(bucket.before,bucket.after));
}

function ganttCheckWriteRange(scope,range,dates){
  if(!scope)return;
  if(!range||!progressCheckDataEqual(range,scope.range)){
    throw new Error('日期範圍已被修改，請依最新設定重試。');
  }
  if(dates.some(date=>date<range.start||date>range.end)){
    throw new Error('工程日期超出甘特圖範圍，請先調整顯示日期。');
  }
}

function ganttPrepareMutation(operations,kind,scope){
  if(!scope?.restore){
    const change=ganttPrepareOperations(operations,kind);
    const dates=change.edits.flatMap(edit=>edit.type==='add'?[edit.entry.date]:
      edit.type==='move'?[edit.observed.date,edit.date]:[edit.observed.date]);
    return {...change,dates,apply:read=>ganttEditBuckets(change,read)};
  }
  ganttCheckMember();
  const days=scope.restore;
  if(days.some(day=>!progressCanEditDate(day.date)))throw new Error('來源或目的月份為唯讀。');
  const months=[...new Set(days.map(day=>day.date.slice(0,7)))];
  if(!isAdmin()&&months.length>2)throw new Error('一次操作最多可變更兩個月份的排程。');
  return {months,dates:days.map(day=>day.date),apply:read=>ganttRestoreDays(days,months,read)};
}

function ganttCheckObservedDays(scope,readMonth){
  if(!scope?.observed)return;
  const stages=new Set(getBibleStages().filter(stage=>!isProgressDesignStage(stage)));
  stages.add(GANTT_UNASSIGNED);
  for(const [date,expected] of scope.observed){
    const current=readMonth(date.slice(0,7)).filter(entry=>entry.date===date&&ganttEntryStage(entry,stages)===scope.stage);
    if(!progressCheckDataEqual(current,expected)){
      throw new Error('工程排程已被更新，請確認最新資料後再操作。');
    }
  }
}

function ganttRestoreDays(days,months,readMonth){
  const edits=new Map(days.map(day=>[day.date,day]));
  return months.map(month=>{
    const before=readMonth(month);
    const restored=days.filter(day=>day.date.slice(0,7)===month);
    for(const day of restored){
      if(!progressCheckDataEqual(before.filter(item=>item.date===day.date),day.before)){
        throw new Error('同日工程已有其他變更，無法安全復原或重做。');
      }
    }
    const pending=new Set(restored.map(day=>day.date));
    const after=before.flatMap(item=>{
      const edit=edits.get(item.date);
      return !edit?[item]:pending.delete(item.date)?edit.after:[];
    });
    for(const day of restored)if(pending.has(day.date))after.push(...day.after);
    return {month,before,after};
  });
}

async function writeGanttActual(projectId,operations,scope){
  const change=ganttPrepareMutation(operations,'actual',scope);
  const project=findProgressProject(projectId);
  ganttCheckActualProject(project,change.months);
  const read=month=>progressMonthSchedule(project,month);
  ganttCheckObservedDays(scope,read);
  const edits=change.apply(read);
  const saved=await saveProgressSchedule(edits.map(edit=>({...edit,projectId,field:'schedule'})),{
    strictLocal:true,
    validateProject:(fresh,months)=>{
      ganttCheckActualProject(fresh,months);
      ganttCheckObservedDays(scope,month=>progressMonthSchedule(fresh,month));
    },
    validateTransaction:scope?async transaction=>{
      const range=await ganttActualWriteRange(projectId,transaction);
      ganttCheckWriteRange(scope,range,change.dates);
    }:undefined
  });
  if(localTestMode&&activePanel==='progress')renderProgress();
  return saved||[];
}
