const ganttHistoryByProject=new Map();
const ganttPendingWrites=new Set();

function ganttHistoryKey(projectId){
  return JSON.stringify([currentUser?.uid,projectId]);
}

function ganttHistoryForKey(key){
  if(!ganttHistoryByProject.has(key))ganttHistoryByProject.set(key,{undo:[],redo:[]});
  return ganttHistoryByProject.get(key);
}

function ganttIsSaving(view){
  return ganttPendingWrites.has(ganttHistoryKey(view.projectId));
}

function ganttRecordHistory(key,action){
  if(!action)return;
  const {undo,redo}=ganttHistoryForKey(key);
  undo.push(action);
  if(undo.length>50)undo.shift();
  redo.length=0;
}

function ganttHistoryDays(kind,buckets){
  const days=buckets.flatMap(({before,after})=>{
    const map=new Map();
    for(const [side,entries] of [['before',before],['after',after]]){
      for(const entry of entries){
        if(!map.has(entry.date))map.set(entry.date,{date:entry.date,before:[],after:[]});
        map.get(entry.date)[side].push(entry);
      }
    }
    return [...map.values()].filter(day=>!progressCheckDataEqual(day.before,day.after));
  });
  return days.length?{kind,days}:null;
}

async function ganttRunWrite(root,view,action){
  const projectId=view.projectId;
  const key=ganttHistoryKey(projectId);
  if(!projectId||ganttPendingWrites.has(key))return false;
  const shown=()=>ganttViews.get(root)===view&&view.projectId===projectId;
  ganttPendingWrites.add(key);
  ganttShowError(view,'');
  renderProgressGantt(root);
  try{
    await action(projectId,key);
    return true;
  }catch(error){
    if(shown()){
      ganttShowError(view,error.message,error.outside);
      const feedback=view.dialog.querySelector('[data-gantt-dialog-error]');
      if(feedback)feedback.textContent=error.message;
    }
    return false;
  }finally{
    ganttPendingWrites.delete(key);
    if(activePanel==='progress'&&calMode==='gantt')renderProgress();
  }
}

function ganttWriteSchedule(view,projectId,kind,operations,scope){
  return kind==='planned'?view.store.writePlan(projectId,operations,scope):writeGanttActual(projectId,operations,scope);
}

function ganttSubmitSchedule(root,view,kind,operations,scope){
  return ganttRunWrite(root,view,async(projectId,key)=>{
    const saved=await ganttWriteSchedule(view,projectId,kind,operations,scope);
    ganttRecordHistory(key,ganttHistoryDays(kind,saved));
  });
}

function ganttReplayHistory(root,view,direction){
  if(!view.editor?.ready||ganttIsSaving(view))return;
  const history=ganttHistoryForKey(ganttHistoryKey(view.projectId));
  const from=history[direction];
  const reverse=direction==='undo';
  const action=from.at(-1);
  if(!action)return;
  const range=view.editor.range;
  return ganttRunWrite(root,view,async projectId=>{
    if(action.kind==='range'){
      await view.store.saveRange(projectId,reverse?action.before:action.after,reverse?action.after:action.before);
      if(view.projectId===projectId)view.rangeDirty=false;
    }else if(action.kind==='stages'){
      await ganttReplayStages(view,projectId,action,reverse);
    }else{
      const restore=reverse?action.days.map(({date,before,after})=>({date,before:after,after:before})):action.days;
      await ganttWriteSchedule(view,projectId,action.kind,[],{range,restore});
    }
    from.pop();
    history[reverse?'redo':'undo'].push(action);
  });
}

function ganttSyncHistoryButtons(view){
  const history=ganttHistoryForKey(ganttHistoryKey(view.projectId));
  for(const direction of ['undo','redo']){
    view[direction].disabled=!view.editor?.ready||ganttIsSaving(view)||!history[direction].length;
  }
}
