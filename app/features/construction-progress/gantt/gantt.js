// Runtime-composed source module. Keep declarations in shared application scope.
const ganttState={projectId:'',zoom:'normal'};
const ganttViews=new WeakMap();

function ganttShowError(view,message,items=[]){
  view.feedback.hidden=!message;
  view.feedback.innerHTML=message?escAttr(message)+(items.length
    ?'<ul>'+items.map(item=>'<li>'+escAttr(item)+'</li>').join('')+'</ul>':''):'';
}

function disposeProgressGantt(){
  const root=$('progress-gantt');
  const view=ganttViews.get(root);
  if(!view)return;
  view.resetGanttInteraction();
  view.cancelStageDrag();
  if(view.dialog.open)view.dialog.close();
  if(view.exportDialog.open)view.exportDialog.close();
  view.events.abort();
  stopGanttPlans(view);
  ganttViews.delete(root);
}

function stopGanttPlans(view){
  const plan=view.plan;
  view.plan=null;
  plan?.stopMeta?.();
  for(const watch of plan?.months.values()||[])watch.stop();
}

function syncGanttPlanMonths(root,view,plan){
  const range=ganttSavedRange(plan.meta);
  const months=new Set(Object.keys(plan.meta?.months||{}).filter(month=>
    month>=range.start.slice(0,7)&&month<=range.end.slice(0,7)));
  for(const [month,watch] of plan.months){
    if(months.has(month))continue;
    watch.stop();
    plan.months.delete(month);
  }
  for(const month of months){
    if(plan.months.has(month))continue;
    const watch={entries:[],error:'',ready:false};
    plan.months.set(month,watch);
    const receive=(entries,error)=>{
      if(view.plan!==plan||plan.months.get(month)!==watch)return;
      watch.entries=entries;
      watch.error=error;
      watch.ready=!error;
      renderProgressGantt(root);
    };
    watch.stop=view.store.watch(view.projectId,month,entries=>receive(entries,''),
      error=>receive([],month+' 預計進度無法讀取：'+error.message));
  }
}

function watchGanttPlan(root,view){
  stopGanttPlans(view);
  if(!view.store||!view.projectId)return;
  const plan={meta:null,ready:false,error:'',months:new Map()};
  view.plan=plan;
  plan.stopMeta=view.store.watch(view.projectId,null,record=>{
    if(view.plan!==plan)return;
    plan.meta=record;
    plan.ready=true;
    plan.error='';
    syncGanttPlanMonths(root,view,plan);
    renderProgressGantt(root);
  },error=>{
    if(view.plan!==plan)return;
    plan.ready=false;
    plan.error='甘特圖設定無法讀取：'+error.message;
    renderProgressGantt(root);
  });
}

function ganttLegacyLocalRange(projectId){
  if(!localTestMode)return null;
  try{
    const uid=encodeURIComponent(currentUser?.uid||'');
    const range=JSON.parse(localStorage.getItem('progressGanttRange:'+uid+':'+encodeURIComponent(projectId)));
    return range&&progressValidDate(range.start)&&progressValidDate(range.end)&&range.start<=range.end?range:null;
  }catch(error){return null;}
}

function mountProgressGantt(root){
  root.innerHTML=ganttToolbar();
  const zoomKey='progressGanttZoom:'+encodeURIComponent(currentUser?.uid||'');
  try{
    const zoom=localStorage.getItem(zoomKey);
    if(Object.hasOwn(GANTT_ZOOM_WIDTHS,zoom))ganttState.zoom=zoom;
  }catch(error){console.warn('無法讀取甘特圖縮放偏好',error);}
  const view={
    project:root.querySelector('[data-gantt-project]'),
    form:root.querySelector('[data-gantt-range]'),
    zoom:root.querySelectorAll('[data-gantt-zoom]'),
    today:root.querySelector('[data-gantt-today]'),
    feedback:root.querySelector('[data-gantt-feedback]'),
    context:root.querySelector('[data-gantt-context]'),
    contextLine:root.querySelector('[data-gantt-context-line]'),
    editButton:root.querySelector('[data-gantt-edit]'),
    warning:root.querySelector('[data-gantt-warning]'),
    scroll:root.querySelector('[data-gantt-scroll]'),
    tooltip:root.querySelector('[data-gantt-tooltip]'),
    dialog:root.querySelector('[data-gantt-dialog]'),
    exportDialog:root.querySelector('[data-gantt-export-dialog]'),
    exportButton:root.querySelector('[data-gantt-export]'),
    undo:root.querySelector('[data-gantt-history="undo"]'),
    redo:root.querySelector('[data-gantt-history="redo"]'),
    events:new AbortController(),
    store:getGanttPlanStore(),
    projectId:null,editing:false
  };
  ganttViews.set(root,view);
  const opts={signal:view.events.signal};
  view.project.addEventListener('change',()=>{
    ganttState.projectId=view.project.value;
    renderProgressGantt(root);
  },opts);
  view.form.addEventListener('submit',event=>{
    event.preventDefault();
    if(view.editing)applyGanttRange(root,view);
  },opts);
  view.form.addEventListener('change',()=>{
    if(view.editing){view.rangeDirty=true;applyGanttRange(root,view);}
  },opts);
  for(const button of view.zoom)button.addEventListener('click',()=>{
    view.resetGanttInteraction();
    view.cancelStageDrag();
    const dateOffset=view.scroll.scrollLeft/GANTT_ZOOM_WIDTHS[ganttState.zoom];
    ganttState.zoom=button.dataset.ganttZoom;
    try{localStorage.setItem(zoomKey,ganttState.zoom);}
    catch(error){console.warn('無法保存甘特圖縮放偏好',error);}
    renderProgressGantt(root);
    view.scroll.scrollLeft=dateOffset*GANTT_ZOOM_WIDTHS[ganttState.zoom];
  },opts);
  view.today.addEventListener('click',()=>{
    const date=view.scroll.querySelector('.gantt-today');
    const fixed=view.scroll.querySelector('.gantt-heading');
    if(date&&fixed)view.scroll.scrollLeft+=date.getBoundingClientRect().left-fixed.getBoundingClientRect().right;
  },opts);
  for(const direction of ['undo','redo']){
    view[direction].addEventListener('click',()=>ganttReplayHistory(root,view,direction),opts);
  }
  view.editButton.addEventListener('click',()=>{
    if(ganttIsSaving(view)||!view.plan?.ready)return;
    view.editing=!view.editing;
    view.resetGanttInteraction();
    view.cancelStageDrag();
    if(view.dialog.open)view.dialog.close();
    view.rangeDirty=false;
    ganttShowError(view,'');
    renderProgressGantt(root);
  },opts);
  root.addEventListener('click',event=>{
    const link=event.target.closest('[data-gantt-check]');
    if(!link)return;
    const project=findProgressProject(view.projectId);
    if(project)openCheckMo(project.id,link.dataset.ganttCheck,displayStageName(link.dataset.ganttCheck),
      project.name,link.dataset.ganttCheckMonth+'-01');
  },opts);
  bindGanttNoteTooltip(root,view,opts);
  bindGanttInteraction(root,view,opts);
  ganttBindStages(root,view,opts);
  ganttBindExport(view,opts);
  return view;
}

function bindGanttNoteTooltip(root,view,opts){
  const hide=()=>{view.tooltip.hidden=true;};
  const show=event=>{
    const mark=event.target.closest('[data-gantt-note]');
    if(!mark||mark.contains(event.relatedTarget))return;
    view.tooltip.replaceChildren(mark.querySelector('template').content.cloneNode(true));
    view.tooltip.hidden=false;
    const rect=mark.getBoundingClientRect();
    const box=view.tooltip.getBoundingClientRect();
    view.tooltip.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-box.width-8))+'px';
    view.tooltip.style.top=(rect.bottom+box.height+8<=window.innerHeight
      ?rect.bottom:Math.max(8,rect.top-box.height))+'px';
  };
  for(const type of ['pointerover','focusin'])root.addEventListener(type,show,opts);
  for(const type of ['pointerout','focusout'])root.addEventListener(type,event=>{
    if(event.target.closest('[data-gantt-note], [data-gantt-tooltip]')
      &&!event.relatedTarget?.closest?.('[data-gantt-note], [data-gantt-tooltip]'))hide();
  },opts);
  view.scroll.addEventListener('scroll',hide,opts);
}

async function applyGanttRange(root,view){
  const project=ganttProjects().find(item=>item.id===view.projectId);
  if(!view.editing||!project||!view.store||!view.plan?.ready||ganttIsSaving(view))return;
  const range={start:view.form.elements.start.value,end:view.form.elements.end.value};
  if(!progressValidDate(range.start)||!progressValidDate(range.end)||range.end<range.start){
    ganttShowError(view,'請確認日期，結束日不得早於起始日。');
    return;
  }
  const before=view.rangeBase;
  return ganttRunWrite(root,view,async(projectId,key)=>{
    await view.store.saveRange(projectId,range,before);
    if(before&&!progressCheckDataEqual(before,range))ganttRecordHistory(key,{kind:'range',before,after:range});
    if(view.projectId===projectId)view.rangeDirty=false;
  });
}

function renderProgressGantt(root){
  if(activePanel!=='progress'||calMode!=='gantt')return;
  if(!ganttCanAccess()){
    disposeProgressGantt();
    root.innerHTML='<div class="gantt-context">目前帳號無法查看甘特圖。</div>';
    return;
  }
  const view=ganttViews.get(root)||mountProgressGantt(root);
  const projects=ganttProjects();
  const project=projects.find(item=>item.id===ganttState.projectId)||projects.find(item=>item.status==='prog')||projects[0];
  const projectId=project?.id||'';
  ganttState.projectId=projectId;
  const options=ganttProjectOptions(projects,projectId);
  if(view.options!==options){
    view.project.innerHTML=options||'<option>目前沒有可選案件</option>';
    view.options=options;
  }
  view.project.disabled=!project;
  view.form.hidden=!project;
  if(view.projectId!==projectId){
    view.resetGanttInteraction();
    view.cancelStageDrag();
    view.editing=false;
    if(view.dialog.open)view.dialog.close();
    if(view.exportDialog.open)view.exportDialog.close();
    view.projectId=projectId;
    view.rangeDirty=false;
    view.scroll.scrollLeft=0;
    view.scroll.scrollTop=0;
    ganttShowError(view,'');
    watchGanttPlan(root,view);
  }
  const today=projectStageToday();
  const stored=ganttSavedRange(view.plan?.meta);
  const range=stored||(project?ganttLegacyLocalRange(projectId):null);
  const watches=[...(view.plan?.months.values()||[])];
  const entries=watches.flatMap(month=>month.entries);
  const schedule=project?ganttProjectSchedule(project,entries,view.plan?.meta?.stages):null;
  if(project&&!view.rangeDirty){
    view.rangeBase=stored;
    const dates=range||ganttSuggestedRange(schedule,today);
    view.form.elements.start.value=dates.start;
    view.form.elements.end.value=dates.end;
  }
  const saving=ganttIsSaving(view);
  const canEdit=!!project&&!!view.plan?.ready&&ganttCanAccess();
  if(!canEdit)view.editing=false;
  root.classList.toggle('is-editing',view.editing);
  for(const input of view.form.querySelectorAll('input'))input.disabled=!view.editing||saving;
  const visible=!!range;
  view.contextLine.hidden=!visible&&!canEdit;
  view.editButton.hidden=!canEdit;
  view.editButton.disabled=saving;
  view.editButton.textContent=view.editing?'完成':'編輯';
  view.editButton.setAttribute('aria-pressed',String(view.editing));
  for(const button of view.zoom){
    button.disabled=!visible;
    const chosen=button.dataset.ganttZoom===ganttState.zoom;
    button.setAttribute('aria-pressed',String(chosen));
    button.textContent=(chosen?'◉':'〇')+' '+({small:'小',normal:'中',large:'大'})[button.dataset.ganttZoom];
  }
  view.today.disabled=!visible||today<range.start||today>range.end;
  view.today.title=visible&&view.today.disabled?'今日不在目前日期範圍':'';
  const palette=visible?ganttProjectPalette(project,today):null;
  const loading=watches.some(watch=>!watch.ready);
  view.exportData=visible&&!loading&&view.plan?.ready?{project,schedule,range,today,palette}:null;
  view.exportButton.disabled=!view.exportData||saving;
  if(!view.exportData&&view.exportDialog.open)view.exportDialog.close();
  if(!progressCheckDataEqual(view.editor?.range,stored))view.resetGanttInteraction();
  view.editor={
    range:stored,
    ready:view.editing&&!!stored&&!loading,
    waitMessage:!stored?'請先設定甘特圖起始日和結束日。':'請等甘特圖排程讀取完成後再操作。',
    rows:new Map((schedule?.rows||[]).map(row=>[row.stage,row]))
  };
  ganttSyncHistoryButtons(view);
  view.scroll.setAttribute('aria-busy',String(saving));
  view.context.textContent=visible?'寶典檢核採計 '+palette.checkMonth:'';
  const messages=[view.plan?.error,...watches.map(watch=>watch.error)];
  const outside=visible?ganttOutsideRange({actual:schedule.actual,planned:[]},range):[];
  if(outside.length)messages.push('範圍外仍有實際工程安排，請調整甘特圖日期範圍。',...outside);
  if(!view.store)messages.push('正式甘特圖儲存等候資料庫權限確認。');
  else if(project&&!view.plan?.ready&&!view.plan?.error)messages.push('正在讀取甘特圖設定…');
  const warnings=messages.filter(Boolean);
  view.warning.hidden=!warnings.length;
  const warningText=warnings.join('\n');
  if(view.warning.textContent!==warningText)view.warning.textContent=warningText;
  const html=visible?ganttChart(project,schedule,range,today,ganttState.zoom,palette,loading,
    {manage:view.editor.ready&&!saving})
    :'<div class="gantt-empty">'+(project?'設定起始日及結束日後，即可查看排程。':'目前沒有施工中案件。')+'</div>';
  if(view.html!==html){
    view.cancelStageDrag();
    view.tooltip.hidden=true;
    view.scroll.innerHTML=html;
    view.html=html;
    view.redrawGanttInteraction();
  }
}
