const GANTT_DRAG_THRESHOLD=6;
const GANTT_DOUBLE_CLICK_MS=425;

function ganttTrackFor(view,stage,kind){
  return view.scroll.querySelector(`[data-gantt-track="${CSS.escape(stage)}"][data-gantt-kind="${kind}"]`);
}

function ganttDaysBetween(first,last){
  return Array.from({length:Math.abs(last-first)+1},(_,index)=>Math.min(first,last)+index);
}

function ganttContinuousDays(entries,anchor){
  let first=anchor,last=anchor;
  while(entries.has(ganttDateAt(first-1)))first--;
  while(entries.has(ganttDateAt(last+1)))last++;
  return ganttDaysBetween(first,last);
}

function ganttGestureResult(drag,day){
  const entries=date=>drag.entries.get(ganttDateAt(date))||[];
  if(drag.action!=='move'){
    const span=ganttDaysBetween(drag.anchor,day);
    const days=span.filter(date=>!!entries(date).length===(drag.action==='delete'));
    return {days,error:days.some(date=>date<drag.firstWritable)?'排程包含唯讀月份。':''};
  }
  const delta=day-drag.anchor;
  const days=drag.source.map(date=>date+delta);
  const error=days.some(date=>date<drag.first||date>drag.last)
    ?'移動後超出日期範圍，請先調整顯示日期。'
    :[...drag.source,...days].some(date=>date<drag.firstWritable)
      ?'來源或目的月份為唯讀。'
    :days.some(date=>(date<drag.source[0]||date>drag.source.at(-1))&&entries(date).length)
      ?'移動後會與同一列的其他工程重疊。':'';
  return {days,delta,error};
}

function ganttAppendPreview(track,dates,first,kind){
  const markers=[];
  for(let index=0;index<dates.length;index++){
    const start=dates[index];
    while(dates[index+1]===dates[index]+1)index++;
    const marker=document.createElement('span');
    marker.dataset.ganttPreview=kind;
    marker.style.setProperty('--gantt-offset',start-first);
    marker.style.setProperty('--gantt-duration',dates[index]-start+1);
    markers.push(marker);
  }
  track.append(...markers);
  return markers;
}

function ganttScope(drag,days){
  const observed=new Map();
  for(const day of days){
    const date=ganttDateAt(day);
    observed.set(date,drag.entries.get(date)||[]);
  }
  return {range:drag.range,stage:drag.stage,observed};
}

function ganttEntryName(entry){
  return displayStageName(entry.label||entry.stage)||GANTT_UNASSIGNED;
}

function ganttEntryNote(entry){return typeof entry.note==='string'?entry.note:'';}

function openGanttEditDialog(view,title,body,submitText,submit){
  const dialog=view.dialog;
  dialog.innerHTML=`<form method="dialog">
    <h3 id="gantt-dialog-title">${escAttr(title)}</h3>
    <div class="gantt-dialog-content">${body}</div>
    <p class="gantt-dialog-error" data-gantt-dialog-error role="alert"></p>
    <div class="gantt-dialog-buttons">
      <button class="btn" value="cancel" type="submit">取消</button>
      <button class="btn btn-p" value="confirm" type="submit">${escAttr(submitText)}</button>
    </div>
  </form>`;
  dialog.querySelector('form').addEventListener('submit',async event=>{
    if(event.submitter?.value==='cancel')return;
    event.preventDefault();
    if(ganttIsSaving(view))return;
    const buttons=[...dialog.querySelectorAll('button')];
    const feedback=dialog.querySelector('[data-gantt-dialog-error]');
    feedback.textContent='';
    buttons.forEach(button=>{button.disabled=true;});
    try{
      if(await submit(dialog)&&dialog.open)dialog.close();
    }finally{buttons.forEach(button=>{button.disabled=false;});}
  });
  dialog.showModal();
}

function editGanttNotes(root,view,drag,day){
  const date=ganttDateAt(day),entries=drag.entries.get(date);
  if(!progressCanEditDate(date)){
    ganttShowError(view,'此月份為唯讀，無法編輯備註。');
    return;
  }
  const fields=entries.map((entry,index)=>{
    const label=(entries.length>1?'第 '+(index+1)+' 筆 · ':'')+ganttEntryName(entry)+
      (entry.time?' · '+entry.time:'')+(entry.completed?' · 已完成':'');
    return `<label>${escAttr(label)}<textarea rows="3" data-gantt-edit-note></textarea></label>`;
  }).join('');
  const initial=entries.map(entry=>ganttEntryNote(entry).replace(/\r\n?/g,'\n'));
  openGanttEditDialog(view,date+' 工程備註',fields,'儲存備註',dialog=>{
    const edits=[...dialog.querySelectorAll('[data-gantt-edit-note]')].flatMap((field,index)=>{
      const observed=entries[index];
      return field.value!==initial[index]?[{type:'update',observed,note:field.value}]:[];
    });
    return edits.length?ganttSubmitSchedule(root,view,drag.kind,edits,ganttScope(drag,[day])):true;
  });
  view.dialog.querySelectorAll('[data-gantt-edit-note]').forEach((field,index)=>{field.value=initial[index];});
}

function ganttCommitGesture(root,view,drag,result){
  const {days,delta,error}=result;
  if(error){ganttShowError(view,error);return;}
  if(!days.length||(drag.action==='move'&&!delta))return;
  const forDay=day=>drag.entries.get(ganttDateAt(day))||[];
  if(drag.action==='add'){
    const edits=days.map(day=>({type:'add',date:ganttDateAt(day),stage:drag.stage}));
    return ganttSubmitSchedule(root,view,drag.kind,edits,ganttScope(drag,days));
  }
  if(drag.action==='move'){
    const edits=drag.source.flatMap(day=>forDay(day).map(observed=>({
      type:'move',observed,date:ganttDateAt(day+delta)
    })));
    return ganttSubmitSchedule(root,view,drag.kind,edits,ganttScope(drag,[...drag.source,...days]));
  }
  const edits=days.flatMap(day=>forDay(day).map(observed=>({type:'delete',observed})));
  const submit=()=>ganttSubmitSchedule(root,view,drag.kind,edits,ganttScope(drag,days));
  if(!days.some(day=>forDay(day).length>1||forDay(day).some(entry=>ganttEntryNote(entry).trim())))return submit();
  const list=days.map(day=>`<li><strong>${ganttDateAt(day)} · ${forDay(day).length} 筆</strong><ul>${
    forDay(day).map(entry=>`<li>${escAttr(ganttEntryName(entry))}${ganttEntryNote(entry).trim()?`<div>${escAttr(entry.note)}</div>`:''}</li>`).join('')
  }</ul></li>`).join('');
  openGanttEditDialog(view,'確認刪除工程',`<ul>${list}</ul>`,'刪除所列全部紀錄',submit);
}

function bindGanttInteraction(root,view,options){
  const scroll=view.scroll;
  let drag=null,frame=0,lastTap=null,selection=null,markers=[];
  const previews=()=>{markers.forEach(item=>item.remove());markers=[];};
  const clearSelection=()=>{
    scroll.querySelector('[data-gantt-selection]')?.remove();
    selection=null;
  };
  const drawSelection=()=>{
    if(!selection)return;
    scroll.querySelector('[data-gantt-selection]')?.remove();
    const track=ganttTrackFor(view,selection.stage,selection.kind);
    const marker=document.createElement('span');
    marker.dataset.ganttSelection='';
    marker.style.setProperty('--gantt-offset',selection.offset);
    track?.append(marker);
  };
  const cancel=()=>{
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    previews();
    const pointer=drag?.pointer;
    drag=null;
    if(pointer!==undefined&&scroll.hasPointerCapture(pointer))scroll.releasePointerCapture(pointer);
  };
  view.resetGanttInteraction=()=>{cancel();clearSelection();lastTap=null;};
  const geometry=()=>{
    const track=ganttTrackFor(view,drag.stage,drag.kind);
    return track?track.getBoundingClientRect().left:null;
  };
  const dateAt=x=>{
    const left=geometry();
    if(left===null)return drag.anchor;
    const day=drag.first+Math.floor((x-left)/drag.width);
    return drag.action==='move'?day:Math.min(drag.last,Math.max(drag.first,day));
  };
  const canStay=(x,y)=>{
    const rect=scroll.getBoundingClientRect();
    return x>=rect.left&&x<rect.right&&y>=rect.top&&y<rect.bottom;
  };
  const draw=()=>{
    if(!drag?.moved)return;
    previews();
    const track=ganttTrackFor(view,drag.stage,drag.kind);
    if(!track)return;
    const result=ganttGestureResult(drag,dateAt(drag.x));
    const visible=days=>days.filter(day=>day>=drag.first&&day<=drag.last);
    if(drag.action==='move')markers=ganttAppendPreview(track,visible(drag.source),drag.first,'source');
    const target=visible(result.days);
    if(result.error&&!target.length&&drag.source)target.push(...visible(drag.source));
    markers.push(...ganttAppendPreview(track,target,drag.first,result.error?'invalid':drag.action));
  };
  view.redrawGanttInteraction=()=>{draw();drawSelection();};
  const step=()=>{
    frame=0;
    if(!drag?.moved)return;
    const rect=scroll.getBoundingClientRect();
    const fixed=scroll.querySelector('.gantt-heading')?.getBoundingClientRect().right??rect.left;
    const speed=drag.x>=rect.right-28?16:drag.x<fixed+28?-16:0;
    const before=scroll.scrollLeft;
    if(speed)scroll.scrollLeft+=speed;
    draw();
    if(before!==scroll.scrollLeft)frame=requestAnimationFrame(step);
  };
  scroll.addEventListener('pointerdown',event=>{
    if(!view.editing)return;
    if(event.pointerType!=='mouse'||![0,2].includes(event.button)||drag||view.dialog.open)return;
    const track=event.target.closest('[data-gantt-track]');
    const editor=view.editor;
    if(!track||!editor?.range)return;
    if(!editor.ready){
      ganttShowError(view,editor.waitMessage);
      return;
    }
    if(ganttIsSaving(view))return;
    event.preventDefault();
    scroll.focus({preventScroll:true});
    view.tooltip.hidden=true;
    const {ganttTrack:stage,ganttKind:kind}=track.dataset;
    const first=projectStageDayNumber(editor.range.start),last=projectStageDayNumber(editor.range.end);
    const firstWritable=isAdmin()?-Infinity:projectStageDayNumber(projectStageToday().slice(0,7)+'-01');
    const entries=editor.rows.get(stage)[kind];
    drag={stage,kind,first,last,firstWritable,entries,range:editor.range,width:GANTT_ZOOM_WIDTHS[ganttState.zoom],
      x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,pointer:event.pointerId,
      button:event.button,moved:false};
    drag.anchor=dateAt(event.clientX);
    const occupied=entries.has(ganttDateAt(drag.anchor));
    drag.action=event.button===2?'delete':occupied?'move':'add';
    if(drag.action==='move')drag.source=ganttContinuousDays(entries,drag.anchor);
    scroll.setPointerCapture(event.pointerId);
  },options);
  scroll.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.pointer)return;
    if(!canStay(event.clientX,event.clientY)){cancel();lastTap=null;return;}
    drag.x=event.clientX;
    drag.y=event.clientY;
    drag.moved||=Math.hypot(drag.x-drag.startX,drag.y-drag.startY)>=GANTT_DRAG_THRESHOLD;
    if(drag.moved&&!frame)frame=requestAnimationFrame(step);
  },options);
  scroll.addEventListener('pointerup',event=>{
    if(!drag||event.pointerId!==drag.pointer||event.button!==drag.button)return;
    const gesture=drag;
    const valid=canStay(event.clientX,event.clientY);
    const day=gesture.moved?dateAt(event.clientX):gesture.anchor;
    cancel();
    if(!valid){lastTap=null;return;}
    if(!gesture.moved&&gesture.action==='move'){
      const key=JSON.stringify([view.projectId,gesture.stage,gesture.kind,day]);
      if(lastTap?.key===key&&performance.now()-lastTap.at<=GANTT_DOUBLE_CLICK_MS){
        lastTap=null;
        editGanttNotes(root,view,gesture,day);
        return;
      }
      lastTap={key,at:performance.now()};
      selection={stage:gesture.stage,kind:gesture.kind,offset:day-gesture.first};
      drawSelection();
      return;
    }
    lastTap=null;
    clearSelection();
    ganttCommitGesture(root,view,gesture,ganttGestureResult(gesture,day));
  },options);
  for(const event of ['pointercancel','lostpointercapture'])scroll.addEventListener(event,()=>{
    if(drag)view.resetGanttInteraction();
  },options);
  scroll.addEventListener('contextmenu',event=>{
    if(!view.editing)return;
    const cell=event.target.closest('[data-gantt-track]')||
      document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-gantt-track]');
    if(drag?.button===2||(cell&&scroll.contains(cell)))event.preventDefault();
  },options);
  window.addEventListener('blur',view.resetGanttInteraction,options);
  view.dialog.addEventListener('cancel',event=>{
    if(ganttIsSaving(view))event.preventDefault();
  },options);
  root.addEventListener('keydown',event=>{
    if(!view.editing||view.exportDialog.open)return;
    if(event.key==='Escape'&&(drag||selection)){
      if(view.dialog.open)return;
      event.preventDefault();
      view.resetGanttInteraction();
      return;
    }
    if(view.dialog.open||event.target.matches('input,textarea,select,[contenteditable]'))return;
    const key=event.key.toLowerCase();
    if(!(event.ctrlKey||event.metaKey)||!['z','y'].includes(key)||event.altKey)return;
    event.preventDefault();
    ganttReplayHistory(root,view,key==='y'||event.shiftKey?'redo':'undo');
  },options);
}
