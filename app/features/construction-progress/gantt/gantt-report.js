// Runtime-composed source module. Keep declarations in shared application scope.
const GANTT_CLOSURE_SCHEMA=1;
let ganttSiteReportRequest=null;

function ganttSnapshotData(range,schedule,today,palette,colors,pending,legacy=false){
  const outside=ganttOutsideRange(schedule,range);
  if(outside.length&&!legacy){
    throw new Error('甘特圖日期範圍外仍有排程，請先擴大日期範圍再結案。\n'+outside.slice(0,8).join('\n'));
  }
  const stages=schedule.rows.map(row=>row.stage);
  const entries=kind=>schedule.rows.flatMap(row=>[...row[kind].values()].flat()
    .map(item=>({stage:row.stage,item})));
  const labels=Object.fromEntries(stages.map(stage=>[stage,displayStageName(stage)]));
  const days=Object.fromEntries(Object.entries(colors).filter(([date])=>date>=range.start&&date<=range.end)
    .map(([date,color])=>[date,{type:['holiday','work'].includes(color?.dayType)?color.dayType:defaultDateDayType(date),
      note:color?.note||''}]));
  return {version:GANTT_CLOSURE_SCHEMA,legacy,outside:legacy?outside.length:0,range,today,palette,
    stages,labels,pending,days,planned:entries('planned'),actual:entries('actual')};
}

function ganttClosingSnapshot(project,legacy=false){
  if(!localTestMode)return null;
  const stored=ganttLocalPlan(project.id);
  const range=ganttSavedRange(stored.meta);
  if(!range)return null;
  const planned=Object.keys(stored.meta.months).sort()
    .flatMap(month=>ganttMonthEntries(stored.months[month],month,true));
  const schedule=ganttProjectSchedule(project,planned,stored.meta.stages);
  const today=projectStageToday(),palette=ganttProjectPalette(project,today);
  const pending=Object.fromEntries(schedule.rows.filter(row=>row.stage!==GANTT_UNASSIGNED)
    .map(({stage})=>[stage,pendingCount(project.id,stage,palette.checkMonth)]));
  return localClone(ganttSnapshotData(range,schedule,today,palette,S.dateColors,pending,legacy));
}

function ganttClosureParts(frozen){
  const {days,planned,actual,...header}=frozen;
  const parts=new Map();
  function partFor(date){
    const month=date.slice(0,7);
    if(!parts.has(month))parts.set(month,{month,days:{},planned:[],actual:[]});
    return parts.get(month);
  }
  for(const [date,day] of Object.entries(days))partFor(date).days[date]=day;
  for(const entry of planned)partFor(entry.item.date).planned.push(entry);
  for(const entry of actual)partFor(entry.item.date).actual.push(entry);
  return {header:{...header,months:[...parts.keys()].sort()},parts};
}

async function writeGanttClosure(transaction,project){
  const plans=doc(db,'ganttPlans',project.id);
  const meta=(await transaction.get(plans)).data();
  if(!meta)return undefined;
  const range=ganttSavedRange(meta);
  const months=Object.keys(meta.months).sort();
  const actual=progressAllSchedule(project);
  if(actual.some(item=>!progressValidDate(item?.date))
    ||Object.entries(project.progressMonths||{}).some(([month,bucket])=>Array.isArray(bucket?.schedule)
      &&bucket.schedule.some(item=>!progressValidDate(item?.date)||item.date.slice(0,7)!==month))){
    throw new Error('實際排程含有無法確認日期的紀錄，請修正後再結案。');
  }
  const [colors,order,...plannedMonths]=await Promise.all([
    transaction.get(doc(db,'settings','dateColors')),
    transaction.get(doc(db,'bible','orderConfig')),
    ...months.map(month=>transaction.get(doc(db,'ganttPlans',project.id,'months',month)))
  ]);
  const manualOrder=order.data()?.order;
  const formalStages=Array.isArray(manualOrder)&&manualOrder.length
    ?[...new Set([...manualOrder,...getBibleStages()])].slice(16).filter(stage=>displayStageName(stage)!==GANTT_UNASSIGNED)
    :undefined;
  const planned=plannedMonths.flatMap((record,index)=>ganttMonthEntries(record.data(),months[index],true));
  const schedule=ganttProjectSchedule(project,planned,meta.stages,actual,formalStages);
  const today=projectStageToday(),palette=ganttProjectPalette(project,today);
  const pending=Object.fromEntries(await Promise.all(schedule.rows.filter(row=>row.stage!==GANTT_UNASSIGNED)
    .map(async({stage})=>{
      const key=project.id+'_'+stage;
      const [template,checks]=await Promise.all([
        transaction.get(bibleStageDoc(stage)),transaction.get(doc(db,'checks',key))
      ]);
      const bible=template.data()||{};
      const items=[...flattenPhaseItems(bible.before),...flattenPhaseItems(bible.during),...flattenPhaseItems(bible.after)];
      return [stage,countPendingBibleItems(items,progressCheckItems(key,palette.checkMonth,checks.data()||{}))];
    })));
  const frozen=ganttSnapshotData(range,schedule,today,palette,colors.data()?.colors||{},pending);
  const {header,parts}=ganttClosureParts(frozen);
  const ref=doc(collection(db,'ganttPlans',project.id,'closures'));
  transaction.set(ref,{...header,createdAt:serverTimestamp()});
  for(const [month,part] of parts){
    transaction.set(doc(db,'ganttPlans',project.id,'closures',ref.id,'months',month),part);
  }
  return {ganttClosureId:ref.id};
}

async function prepareGanttClosure(transaction,project){
  if(localTestMode){
    const snapshot=ganttClosingSnapshot(project);
    return snapshot?{ganttClosedSnapshot:snapshot}:undefined;
  }
  if(GANTT_FIRESTORE_PLANS_ENABLED)return writeGanttClosure(transaction,project);
}

async function readGanttClosure(projectId,closureId){
  if(!/^[A-Za-z0-9]{20}$/.test(closureId))throw new Error('甘特圖快照識別碼無效。');
  const path=['ganttPlans',projectId,'closures',closureId];
  const header=(await getDocFromServer(doc(db,...path))).data();
  const range=header?.range;
  const inRange=date=>progressValidDate(date)&&date>=range.start&&date<=range.end;
  if(header?.version!==GANTT_CLOSURE_SCHEMA||!progressValidDate(range?.start)||!progressValidDate(range?.end)
    ||range.start>range.end||!progressValidDate(header.today)||!header.palette||!header.labels||!header.pending
    ||!Array.isArray(header.stages)||!header.stages.includes(GANTT_UNASSIGNED)
    ||header.stages.some(stage=>typeof stage!=='string'||!Object.hasOwn(header.labels,stage))
    ||new Set(header.stages).size!==header.stages.length||!Array.isArray(header.months)
    ||new Set(header.months).size!==header.months.length
    ||header.months.some(month=>!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
      ||month<range.start.slice(0,7)||month>range.end.slice(0,7))){
    throw new Error('甘特圖結案快照主檔不完整。');
  }
  const parts=await Promise.all(header.months.map(async month=>{
    const part=(await getDocFromServer(doc(db,...path,'months',month))).data();
    const belongs=date=>inRange(date)&&date.slice(0,7)===month;
    if(part?.month!==month||!part.days||Array.isArray(part.days)||typeof part.days!=='object'
      ||!Array.isArray(part.planned)||!Array.isArray(part.actual)
      ||Object.keys(part.days).some(date=>!belongs(date))
      ||[...part.planned,...part.actual].some(entry=>!header.stages.includes(entry?.stage)||!belongs(entry?.item?.date))){
      throw new Error(month+' 的甘特圖結案快照不完整。');
    }
    return part;
  }));
  return {...header,days:Object.assign({},...parts.map(part=>part.days)),
    planned:parts.flatMap(part=>part.planned),actual:parts.flatMap(part=>part.actual)};
}

function clearGanttSiteReport(){
  ganttSiteReportRequest=null;
}

function renderGanttSiteReport(container,project){
  const slot=container.querySelector('[data-gantt-report-slot]');
  if(!slot||project?.status!=='done'||!ganttCanAccess()){
    clearGanttSiteReport();
    return;
  }
  const show=frozen=>{
    if(!frozen)return;
    slot.innerHTML=ganttSiteReportMarkup(frozen);
    ganttMountSiteReport(slot,project,frozen);
  };
  if(localTestMode){
    try{show(project.ganttClosedSnapshot?.version===GANTT_CLOSURE_SCHEMA
      ?project.ganttClosedSnapshot:ganttClosingSnapshot(project,true));}
    catch(error){slot.textContent='無法讀取甘特圖結案快照：'+error.message;}
    return;
  }
  const closureId=project.ganttClosureId;
  if(!closureId){clearGanttSiteReport();return;}
  const key=JSON.stringify([currentUser.uid,project.id,closureId]);
  if(ganttSiteReportRequest?.key!==key){
    ganttSiteReportRequest={key,result:readGanttClosure(project.id,closureId).then(
      frozen=>({frozen}),error=>({error}))};
  }
  const pending=ganttSiteReportRequest;
  slot.textContent='正在讀取甘特圖結案快照…';
  void pending.result.then(({frozen,error})=>{
    if(!slot.isConnected||activePanel!=='overview'||ganttSiteReportRequest!==pending||!ganttCanAccess())return;
    if(!error){show(frozen);return;}
    slot.textContent='無法讀取甘特圖結案快照：'+error.message+' ';
    const retry=document.createElement('button');
    retry.type='button';
    retry.className='btn btn-sm';
    retry.textContent='重試';
    retry.addEventListener('click',()=>{
      clearGanttSiteReport();
      renderGanttSiteReport(container,project);
    },{once:true});
    slot.append(retry);
  });
}

function ganttSiteReportMarkup(frozen){
  if(!frozen)return '';
  return `<details class="progress-gantt gantt-report" data-gantt-report open>
    <summary>工程進度甘特圖</summary>
    <div class="gantt-controls">${ganttZoomControls()}
      <button class="btn gantt-export-button" type="button" data-gantt-export>列印／PDF</button>
    </div>
    <div class="gantt-context">${escAttr(frozen.range.start)} ～ ${escAttr(frozen.range.end)}</div>
    ${frozen.legacy?`<div class="gantt-context">此案結案時未保存快照，目前顯示既有資料。${frozen.outside?
      ' 範圍外排程可在工地進度區塊查看。':''}</div>`:''}
    <div class="gantt-scroll" data-gantt-scroll tabindex="0" role="region" aria-label="結案甘特圖日期表"></div>
    <div class="gantt-note-tooltip" id="gantt-note-tooltip" data-gantt-tooltip role="tooltip" hidden></div>
    ${ganttExportDialog()}
  </details>`;
}

function ganttMountSiteReport(container,project,frozen){
  const root=container.querySelector('[data-gantt-report]');
  if(!root)return;
  const {range,today,palette,planned,actual,stages}=frozen;
  const stageByItem=new Map([...planned,...actual].map(({stage,item})=>[item,stage]));
  const schedule=ganttScheduleRows(stages,planned.map(entry=>entry.item),actual.map(entry=>entry.item),
    entry=>stageByItem.get(entry));
  const view={scroll:root.querySelector('[data-gantt-scroll]'),tooltip:root.querySelector('[data-gantt-tooltip]'),
    exportDialog:root.querySelector('[data-gantt-export-dialog]'),exportButton:root.querySelector('[data-gantt-export]'),
    exportData:{project,schedule,range,today:projectStageToday(),palette,frozen}};
  const buttons=[...root.querySelectorAll('[data-gantt-zoom]')];
  let zoom=ganttState.zoom;
  const render=next=>{
    const offset=view.scroll.scrollLeft/GANTT_ZOOM_WIDTHS[zoom];
    zoom=next;
    for(const button of buttons)button.setAttribute('aria-pressed',String(button.dataset.ganttZoom===zoom));
    view.scroll.innerHTML=ganttChart(project,schedule,range,today,zoom,palette,false,{frozen});
    view.scroll.scrollLeft=offset*GANTT_ZOOM_WIDTHS[zoom];
    view.tooltip.hidden=true;
  };
  for(const button of buttons)button.addEventListener('click',()=>render(button.dataset.ganttZoom));
  bindGanttNoteTooltip(root,view,{});
  ganttBindExport(view,{});
  render(zoom);
}
