function ganttStageRecords(data,stage){
  const keys=new Set([...ganttFormalStages(),...(data.order||[]),stage,GANTT_UNASSIGNED]);
  const matching=items=>items.filter(entry=>ganttEntryStage(entry,keys)===stage)
    .sort((left,right)=>left.date.localeCompare(right.date));
  return {planned:matching(data.planned),actual:matching(progressAllSchedule(data.project))};
}

async function ganttInspectStages(tx){
  ganttCheckMember();
  const [project,meta]=await Promise.all([tx.project(),tx.read()]);
  ganttCheckProject(project);
  if(project.status!=='prog'||!ganttSavedRange(meta))throw new Error('請先設定施工中案件的甘特圖日期。');
  const monthNames=Object.keys(meta.months).sort();
  const months=await Promise.all(monthNames.map(month=>tx.read(month)));
  return {project,meta,order:meta.stages??null,
    planned:months.flatMap((month,index)=>ganttMonthEntries(month,monthNames[index],true))};
}

function ganttStageMonths(before,after){
  const dates=[...before.planned,...before.actual,...after.planned,...after.actual].map(entry=>entry.date);
  if(dates.some(date=>!progressValidDate(date)||!progressCanEditDate(date))){
    throw new Error('此工項含有無法編輯的月份或無效日期，沒有變更任何排程。');
  }
  const months=[...new Set(dates.map(date=>date.slice(0,7)))].sort();
  if(!isAdmin()&&months.length>2)throw new Error('一次操作最多可變更兩個月份的排程。');
  if(months.length>490)throw new Error('此工項超過單筆交易容量，請先個別處理部分月份。');
  return months;
}

function ganttStageBuckets(data,stage,type,before,after,months){
  const keys=new Set([...ganttFormalStages(),...(data.order||[]),stage,GANTT_UNASSIGNED]);
  const entries=type==='actual'?progressAllSchedule(data.project):data.planned;
  return months.flatMap(month=>{
    const start=before.filter(item=>item.date.startsWith(month));
    const end=after.filter(item=>item.date.startsWith(month));
    if(progressCheckDataEqual(start,end))return [];
    const saved=entries.filter(item=>item?.date?.slice(0,7)===month);
    const kept=saved.filter(item=>ganttEntryStage(item,keys)!==stage);
    return [{month,entries:[...kept,...end]}];
  });
}

async function ganttSaveStages(tx,change,timestamp){
  const data=await ganttInspectStages(tx);
  const {project,meta,order}=data;
  if(!progressCheckDataEqual(order,change.beforeOrder))throw new Error('工項順序已被更新，請重新操作。');
  const formal=ganttFormalStages();
  const active=ganttProjectSchedule(project,data.planned,order).rows
    .map(row=>row.stage).filter(stage=>stage!==GANTT_UNASSIGNED);
  if(change.observedOrder&&!progressCheckDataEqual(active,change.observedOrder)){
    throw new Error('工項或排程已被更新，請重新操作。');
  }
  const next=change.afterOrder;
  if(next&&(!Array.isArray(next)||next.some(stage=>!formal.includes(stage)&&!order?.includes(stage))
    ||new Set(next).size!==next.length)){
    throw new Error('工項必須是現有施工分類，且不得重複。');
  }
  let planned=[],actual=[];
  if(change.stage){
    const records=ganttStageRecords(data,change.stage);
    if(!progressCheckDataEqual(records,change.beforeRecords)){
      throw new Error('此工項的排程已被其他操作變更，沒有刪除或覆蓋任何紀錄。');
    }
    const months=ganttStageMonths(records,change.afterRecords);
    planned=ganttStageBuckets(data,change.stage,'planned',records.planned,change.afterRecords.planned,months);
    actual=ganttStageBuckets(data,change.stage,'actual',records.actual,change.afterRecords.actual,months);
    ganttCheckActualProject(project,actual.map(bucket=>bucket.month));
  }
  const months={...meta.months};
  const audit={revision:meta.revision+1,updatedBy:currentUser.uid,updatedAt:timestamp};
  const patch={...meta,...audit,months,writeMonths:planned.map(bucket=>bucket.month)};
  if(next)patch.stages=next;
  else delete patch.stages;
  for(const bucket of planned){
    months[bucket.month]=true;
    tx.write(bucket.month,{...bucket,...audit});
  }
  if(actual.length){
    const progressMonths={...project.progressMonths};
    for(const {month,entries} of actual)progressMonths[month]={...progressMonths[month],schedule:entries};
    tx.writeProject({progressMonths,progressWriteMonths:actual.map(bucket=>bucket.month)});
  }
  tx.write(null,patch);
}

function ganttStageOrder(view){
  return [...view.editor.rows.keys()].filter(stage=>stage!==GANTT_UNASSIGNED);
}

function ganttChangeStages(root,view,afterOrder,details={}){
  if(!view.editor?.ready)return false;
  const change={kind:'stages',beforeOrder:view.plan.meta.stages??null,
    observedOrder:ganttStageOrder(view),afterOrder,...details};
  return ganttRunWrite(root,view,async(projectId,key)=>{
    await view.store.writeStages(projectId,change);
    ganttRecordHistory(key,change);
  });
}

function ganttReplayStages(view,projectId,action,reverse){
  const change={...action,observedOrder:undefined};
  if(reverse){
    [change.beforeOrder,change.afterOrder]=[action.afterOrder,action.beforeOrder];
    [change.beforeRecords,change.afterRecords]=[action.afterRecords,action.beforeRecords];
  }
  return view.store.writeStages(projectId,change);
}

async function ganttDeleteStage(root,view,stage){
  const projectId=view.projectId;
  try{
    const data=await view.store.inspectStages(projectId);
    if(projectId!==view.projectId||!view.editor?.ready||view.dialog.open)return;
    if(!progressCheckDataEqual(data.order,view.plan.meta.stages??null)){
      throw new Error('工項順序已被更新，請重新操作。');
    }
    const records=ganttStageRecords(data,stage);
    const dates=kind=>new Set(records[kind].map(entry=>entry.date));
    const all=[...records.planned,...records.actual];
    const ordered=all.map(entry=>entry.date).sort();
    const notes=all.filter(entry=>typeof entry.note==='string'&&entry.note.trim()).length;
    openGanttEditDialog(view,'刪除工項',`<p><strong>${escAttr(displayStageName(stage))}</strong></p>
      <p>預計 ${dates('planned').size} 天、實際 ${dates('actual').size} 天，共 ${all.length} 筆工程紀錄，${notes} 筆含備註。</p>
      <p>受影響日期：${ordered.length?escAttr(ordered[0]+' ～ '+ordered.at(-1)):'無'}</p>
      <p>實際進度將同步從原本工地進度刪除，包括甘特圖顯示範圍外的排程。</p>`,
    '確認刪除',()=>ganttChangeStages(root,view,ganttStageOrder(view).filter(item=>item!==stage),
      {stage,beforeRecords:records,afterRecords:{planned:[],actual:[]}}));
  }catch(error){if(projectId===view.projectId)ganttShowError(view,error.message);}
}

function ganttInsertStage(root,view,index){
  const current=ganttStageOrder(view);
  const candidates=ganttFormalStages().filter(stage=>!current.includes(stage));
  if(!candidates.length){ganttShowError(view,'所有現有施工工項都已加入。');return;}
  const field='<label>正式工程分類<select name="stage">'+candidates.map(stage=>
    `<option value="${escAttr(stage)}">${escAttr(displayStageName(stage))}</option>`).join('')+'</select></label>';
  openGanttEditDialog(view,'新增工項',field,'新增',dialog=>{
    const stage=dialog.querySelector('select').value;
    if(!candidates.includes(stage)||!progressCheckDataEqual(current,ganttStageOrder(view))){
      ganttShowError(view,'工項已變更，請重新選擇插入位置。');
      return false;
    }
    return ganttChangeStages(root,view,[...current.slice(0,index),stage,...current.slice(index)]);
  });
}

function ganttLiftStage(root,row){
  const table=row.parentNode;
  const floating=document.createElement('div');
  floating.className='gantt-stage-float';
  floating.setAttribute('aria-hidden','true');
  floating.inert=true;
  const preview=table.cloneNode(false);
  const copy=row.cloneNode(true);
  copy.removeAttribute('data-gantt-row');
  copy.querySelector('.gantt-stage-insert')?.remove();
  preview.append(table.querySelector('colgroup').cloneNode(true),copy);
  floating.append(preview);
  root.append(floating);
  row.classList.add('gantt-stage-slot');
  return floating;
}

function ganttBindStages(root,view,opts){
  let drag=null;
  const scroll=view.scroll;
  view.cancelStageDrag=()=>{
    const current=drag;
    drag=null;
    if(!current)return;
    current.floating.remove();
    current.row.classList.remove('gantt-stage-slot');
    if(current.row.nextElementSibling!==current.next){
      current.row.parentNode.insertBefore(current.row,current.next);
    }
    if(scroll.hasPointerCapture(current.pointer))scroll.releasePointerCapture(current.pointer);
  };
  const moveFloating=()=>{
    const bounds=scroll.getBoundingClientRect();
    const heading=scroll.querySelector('.gantt-heading').getBoundingClientRect();
    const bottom=bounds.top+scroll.clientTop+scroll.clientHeight;
    const limit=Math.max(heading.bottom,bottom-drag.height);
    const top=Math.min(limit,Math.max(heading.bottom,drag.y-drag.grabOffset));
    drag.floating.style.left=(bounds.left+scroll.clientLeft)+'px';
    drag.floating.style.top=top+'px';
    drag.floating.style.width=Math.min(scroll.clientWidth,drag.row.parentNode.offsetWidth)+'px';
    drag.floating.scrollLeft=scroll.scrollLeft;
    if(!drag.moved)return;
    const inside=drag.x>=bounds.left&&drag.x<heading.right&&drag.y>=heading.bottom&&drag.y<bottom;
    if(!inside){
      drag.destination=null;
      if(drag.row.nextElementSibling!==drag.next)drag.row.parentNode.insertBefore(drag.row,drag.next);
      return;
    }
    // Measure against the original row centers so swapping rows never moves the drop thresholds.
    const offset=drag.y-bounds.top+scroll.scrollTop;
    const destination=drag.targets.findIndex(target=>offset<=target.center);
    drag.destination=destination<0?drag.targets.length:destination;
    const anchor=drag.targets[drag.destination]?.row??drag.bottom;
    if(drag.row.nextElementSibling!==anchor)drag.row.parentNode.insertBefore(drag.row,anchor);
  };
  root.addEventListener('click',event=>{
    if(!view.editor?.ready||ganttIsSaving(view))return;
    const add=event.target.closest('[data-gantt-insert]');
    const remove=event.target.closest('[data-gantt-remove]');
    if(add)ganttInsertStage(root,view,Number(add.dataset.ganttInsert));
    if(remove)ganttDeleteStage(root,view,remove.dataset.ganttRemove);
  },opts);
  root.addEventListener('pointerdown',event=>{
    const handle=event.target.closest('[data-gantt-reorder]');
    if(!handle||drag||event.button!==0||!view.editor?.ready||ganttIsSaving(view))return;
    event.preventDefault();
    scroll.focus({preventScroll:true});
    const row=handle.closest('[data-gantt-row]');
    const rowBounds=row.getBoundingClientRect();
    const rows=[...row.parentNode.tBodies];
    const bottom=rows.pop();
    const origin=scroll.getBoundingClientRect().top-scroll.scrollTop;
    const targets=rows.filter(item=>item!==row).map(item=>{
      const rect=item.getBoundingClientRect();
      return {row:item,center:rect.top+rect.height/2-origin};
    });
    drag={row,next:row.nextElementSibling,original:rows.indexOf(row),targets,bottom,pointer:event.pointerId,
      floating:ganttLiftStage(root,row),height:rowBounds.height,grabOffset:event.clientY-rowBounds.top,
      x:event.clientX,y:event.clientY,startY:event.clientY,destination:null,moved:false};
    view.tooltip.hidden=true;
    scroll.setPointerCapture(event.pointerId);
    moveFloating();
  },opts);
  root.addEventListener('pointermove',event=>{
    if(!drag||drag.pointer!==event.pointerId)return;
    drag.x=event.clientX;
    drag.y=event.clientY;
    drag.moved||=Math.abs(drag.y-drag.startY)>=4;
    moveFloating();
  },opts);
  root.addEventListener('pointerup',event=>{
    if(!drag||drag.pointer!==event.pointerId)return;
    drag.x=event.clientX;
    drag.y=event.clientY;
    moveFloating();
    const {destination,original}=drag;
    view.cancelStageDrag();
    if(destination===null||destination===original)return;
    const order=ganttStageOrder(view);
    const [stage]=order.splice(original,1);
    order.splice(destination,0,stage);
    ganttChangeStages(root,view,order);
  },opts);
  scroll.addEventListener('scroll',()=>{if(drag)moveFloating();},opts);
  for(const event of ['pointercancel','lostpointercapture'])root.addEventListener(event,view.cancelStageDrag,opts);
  window.addEventListener('blur',view.cancelStageDrag,opts);
  root.addEventListener('keydown',event=>{if(event.key==='Escape')view.cancelStageDrag();},opts);
}
