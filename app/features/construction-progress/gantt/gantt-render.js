// Runtime-composed source module. Keep declarations in shared application scope.
function ganttToolbar(){
  return `<div class="gantt-controls">
    <label class="gantt-control">案件<select data-gantt-project aria-label="案件"></select></label>
    <form class="gantt-range" data-gantt-range>
      <label class="gantt-control">起始日<input name="start" type="date" required></label>
      <label class="gantt-control">結束日<input name="end" type="date" required></label>
    </form>
    <div class="gantt-tools">
      ${ganttZoomControls()}
      <button class="btn" type="button" data-gantt-today>回到今日</button>
      <button class="btn" type="button" data-gantt-history="undo" title="Ctrl＋Z" disabled>復原</button>
      <button class="btn" type="button" data-gantt-history="redo" title="Ctrl＋Y" disabled>重做</button>
    </div>
    <button class="btn gantt-export-button" type="button" data-gantt-export disabled>列印／PDF</button>
  </div>
  <div class="gantt-feedback" data-gantt-feedback role="alert" hidden></div>
  <div class="gantt-feedback gantt-warning" data-gantt-warning role="status" hidden></div>
  <div class="gantt-context-line" data-gantt-context-line hidden>
    <div class="gantt-context" data-gantt-context></div>
    <button type="button" class="btn btn-sm" data-gantt-edit aria-pressed="false" hidden>編輯</button>
  </div>
  <div class="gantt-scroll" data-gantt-scroll tabindex="0" role="region" aria-label="甘特圖日期表"></div>
  <div class="gantt-note-tooltip" id="gantt-note-tooltip" data-gantt-tooltip role="tooltip" tabindex="0" hidden></div>
  <dialog class="gantt-dialog" data-gantt-dialog aria-labelledby="gantt-dialog-title"></dialog>
  ${ganttExportDialog()}`;
}

function ganttZoomControls(){
  return `<div class="gantt-control">日期欄寬<div class="gantt-size" role="group" aria-label="日期欄寬">
    ${[['small','小'],['normal','中'],['large','大']].map(([value,label])=>
      `<button type="button" class="btn" data-gantt-zoom="${value}" aria-pressed="false">〇 ${label}</button>`).join('')}
  </div></div>`;
}

function ganttProjectOptions(projects,selected){
  return projects.map(project=>`<option value="${escAttr(project.id)}"${project.id===selected?' selected':''}>${escAttr(project.name)}</option>`).join('');
}

function ganttDateHeaders(firstDay,lastDay,today,frozen){
  const weekdays='日一二三四五六';
  const months=[];
  const dates=[];
  for(let day=firstDay;day<=lastDay;day++){
    const date=ganttDateAt(day);
    const month=date.slice(0,7);
    const group=months.at(-1);
    if(group?.month===month)group.days++;
    else months.push({month,days:1});
    const holiday=(frozen?frozen.days[date]?.type||defaultDateDayType(date):dateDayType(date))==='holiday';
    const current=date===today;
    const weekday=weekdays[new Date(day*86400000).getUTCDay()];
    const note=frozen?frozen.days[date]?.note:S.dateColors[date]?.note;
    dates.push(`<time datetime="${date}" class="gantt-date${holiday?' gantt-holiday':''}${current?' gantt-today':''}"${current?' aria-current="date"':''} data-gantt-date="${date}" title="${escAttr(date+(note?'　'+note:''))}"><span>${Number(date.slice(5,7))}/${Number(date.slice(8))}</span><small>週${weekday}</small></time>`);
  }
  const monthCells=months.map(({month,days})=>`<span class="gantt-month" style="grid-column:span ${days}">${month.slice(0,4)} 年 ${Number(month.slice(5))} 月</span>`).join('');
  return {monthCells,dateCells:dates.join('')};
}

function ganttSummary(row,project,checkMonth,planned,actual,options,index){
  const frozen=options.frozen;
  const name=frozen?.labels[row.stage]??displayStageName(row.stage);
  const count=frozen?.pending[row.stage];
  const badge=frozen?(count==null?'':`<span class="pend ${count?'pend-r':'pend-g'}">${count||'✓'}</span>`)
    :row.stage===GANTT_UNASSIGNED?'':pendBadge(project.id,row.stage,checkMonth);
  const difference=planned-actual;
  const delta=planned&&actual?(difference>0?'+'+difference:difference<0?'−'+Math.abs(difference):'0'):'—';
  const deltaClass=delta==='—'?'':difference>0?' gantt-ahead':difference<0?' gantt-late':'';
  const title=badge&&!frozen?`<button class="gantt-check-link" type="button" data-gantt-check="${escAttr(row.stage)}" data-gantt-check-month="${checkMonth}"><span>${escAttr(name)}</span>${badge}</button>`:`<span>${escAttr(name)} ${badge}</span>`;
  const key=escAttr(row.stage);
  const controls=options.manage&&row.stage!==GANTT_UNASSIGNED?`<button type="button" data-gantt-reorder="${key}" aria-label="拖曳排序 ${escAttr(name)}">⠿</button>
    <button type="button" data-gantt-remove="${key}" aria-label="刪除 ${escAttr(name)}">×</button>`:'';
  return `<th class="gantt-summary" rowspan="2" scope="rowgroup" data-gantt-stage="${escAttr(row.stage)}">
    ${options.manage?`<button class="gantt-stage-insert" data-gantt-insert="${index}" type="button" aria-label="在 ${escAttr(name)} 前新增工項">＋</button>`:''}
    <div class="gantt-summary-fields">
      <span class="gantt-stage">${controls}${title}</span>
      <span class="gantt-count" data-gantt-count="planned">${planned??'—'}</span>
      <span class="gantt-count" data-gantt-count="actual">${actual}</span>
      <span class="gantt-count${deltaClass}" data-gantt-count="difference">${delta}</span>
      <span class="gantt-row-labels"><span>預計</span><span>實際</span></span>
    </div>
  </th>`;
}

function ganttTrack(stage,type,entries,runs,firstDay,options){
  const blocks=runs.map(run=>`<span class="gantt-block" data-gantt-start="${ganttDateAt(run.start)}" data-gantt-end="${ganttDateAt(run.end)}" style="--gantt-offset:${run.start-firstDay};--gantt-duration:${run.days.length}"></span>`).join('');
  const notes=runs.flatMap(run=>run.days.map(date=>{
    const items=entries.get(date).filter(item=>typeof item.note==='string'&&item.note.trim());
    if(!items.length)return '';
    const detail=items.map(item=>`<li><strong>${escAttr(options.frozen?.labels[stage]??(displayStageName(item.label||item.stage)||GANTT_UNASSIGNED))}</strong><div>${escAttr(item.note)}</div></li>`).join('');
    return `<span class="gantt-note" data-gantt-note data-gantt-note-date="${date}" style="--gantt-offset:${projectStageDayNumber(date)-firstDay}" tabindex="0" role="img" aria-label="${date} 工程備註" aria-describedby="gantt-note-tooltip"><template><strong>${date}</strong><ul>${detail}</ul></template></span>`;
  })).join('');
  return `<td class="gantt-track gantt-${type}" data-gantt-track="${escAttr(stage)}" data-gantt-kind="${type}" aria-label="${type==='planned'?'預計進度':'實際進度'}">${blocks}${notes}</td>`;
}

function ganttChart(project,schedule,range,today,zoom,palette,loading=false,options={}){
  const first=projectStageDayNumber(range.start);
  const last=projectStageDayNumber(range.end);
  const dayCount=last-first+1;
  const {monthCells,dateCells}=ganttDateHeaders(first,last,today,options.frozen);
  const bodies=schedule.rows.map((row,index)=>{
    const planned=ganttVisibleRuns(row.planned,range);
    const actual=ganttVisibleRuns(row.actual,range);
    const days=runs=>runs.reduce((count,run)=>count+run.days.length,0);
    return `<tbody data-gantt-row="${escAttr(row.stage)}"><tr>${ganttSummary(row,project,palette.checkMonth,loading?null:days(planned),days(actual),options,index)}${ganttTrack(row.stage,'planned',row.planned,planned,first,options)}</tr>
      <tr>${ganttTrack(row.stage,'actual',row.actual,actual,first,options)}</tr></tbody>`;
  }).join('');
  const todayStyle=today>=range.start&&today<=range.end
    ?`--gantt-today-index:${projectStageDayNumber(today)-first};`:'';
  return `<table class="gantt-table${todayStyle?' gantt-has-today':''}" aria-label="${escAttr(project.name)}工程排程" style="--gantt-day-width:${GANTT_ZOOM_WIDTHS[zoom]}px;--gantt-days:${dayCount};--gantt-light:${palette.light};--gantt-dark:${palette.dark};${todayStyle}">
    <colgroup><col class="gantt-summary-col"><col></colgroup>
    <thead><tr><th scope="col" class="gantt-summary gantt-heading">
      <div class="gantt-summary-fields"><span>工程名稱</span><span>預計<br>天數</span><span>實際<br>天數</span><span>天數<br>差異</span><span>進度</span></div>
    </th><th scope="col" class="gantt-calendar-heading">
      <div class="gantt-calendar-row">${monthCells}</div><div class="gantt-calendar-row">${dateCells}</div>
    </th></tr></thead>${bodies}</table>`;
}

