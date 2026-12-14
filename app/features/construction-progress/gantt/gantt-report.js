function ganttClosingSnapshot(project,legacy=false){
  if(!localTestMode)return null;
  const stored=ganttLocalPlan(project.id);
  const range=ganttSavedRange(stored.meta);
  if(!range)return null;
  const planned=Object.keys(stored.meta.months).sort()
    .flatMap(month=>ganttMonthEntries(stored.months[month],month,true));
  const schedule=ganttProjectSchedule(project,planned,stored.meta.stages);
  const outside=ganttOutsideRange(schedule,range);
  if(outside.length&&!legacy){
    throw new Error('甘特圖日期範圍外仍有排程，請先擴大日期範圍再結案。\n'+outside.slice(0,8).join('\n'));
  }
  const today=projectStageToday();
  const palette=ganttProjectPalette(project,today);
  const stages=schedule.rows.map(row=>row.stage);
  const entries=kind=>schedule.rows.flatMap(row=>[...row[kind].values()].flat()
    .map(item=>({stage:row.stage,item})));
  const labels=Object.fromEntries(stages.map(stage=>[stage,displayStageName(stage)]));
  const pending=Object.fromEntries(stages.filter(stage=>stage!==GANTT_UNASSIGNED)
    .map(stage=>[stage,pendingCount(project.id,stage,palette.checkMonth)]));
  const days=Object.fromEntries(Object.keys(S.dateColors).filter(date=>date>=range.start&&date<=range.end)
    .map(date=>[date,{type:dateDayType(date),note:S.dateColors[date]?.note||''}]));
  return localClone({version:1,legacy,outside:legacy?outside.length:0,range,today,palette,stages,labels,pending,days,
    planned:entries('planned'),actual:entries('actual')});
}

function ganttSiteReportData(project){
  if(project?.status!=='done')return null;
  if(project.ganttClosedSnapshot?.version===1)return project.ganttClosedSnapshot;
  try{return ganttClosingSnapshot(project,true);}
  catch(error){console.warn('無法讀取舊案甘特圖',error);return null;}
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
      ' 範圍外排程可在下方工地進度查看。':''}</div>`:''}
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
