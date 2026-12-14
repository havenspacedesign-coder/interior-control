// Runtime-composed source module. Keep declarations in shared application scope.
const GANTT_UNASSIGNED='無';
const GANTT_ZOOM_WIDTHS={small:30,normal:44,large:62};

function ganttProjects(){
  return S.projects.filter(project=>!project.progressArchived&&project.status==='prog');
}

function ganttFormalStages(){
  return getBibleStages().filter(stage=>!isProgressDesignStage(stage)&&displayStageName(stage)!==GANTT_UNASSIGNED);
}

function ganttDateAt(dayNumber){
  return new Date(dayNumber*86400000).toISOString().slice(0,10);
}

function ganttEntryStage(entry,stages){
  if(stages.has(entry.stage))return entry.stage;
  const stage=resolveBibleStage(entry.stage,entry.label);
  return stages.has(stage)?stage:GANTT_UNASSIGNED;
}

function ganttProjectSchedule(project,planned=[],stages=null,actual=progressAllSchedule(project),formalStages=ganttFormalStages()){
  actual=actual.filter(entry=>progressValidDate(entry?.date));
  const formal=new Set([...formalStages,...(stages||[]),GANTT_UNASSIGNED]);
  const entries=[['planned',planned],['actual',actual]];
  const visible=new Set(stages||formalStages);
  visible.delete(GANTT_UNASSIGNED);
  for(const [,items] of entries){
    for(const entry of items){
      const stage=ganttEntryStage(entry,formal);
      if(stage!==GANTT_UNASSIGNED)visible.add(stage);
    }
  }
  return ganttScheduleRows([...visible,GANTT_UNASSIGNED],planned,actual,entry=>ganttEntryStage(entry,formal));
}

function ganttScheduleRows(stages,planned,actual,stageFor){
  const rows=new Map([...stages,GANTT_UNASSIGNED].map(stage=>[
    stage,{stage,planned:new Map(),actual:new Map()}
  ]));
  for(const [type,entries] of [['planned',planned],['actual',actual]]){
    for(const entry of entries){
      if(!progressValidDate(entry?.date))continue;
      const row=rows.get(stageFor(entry))||rows.get(GANTT_UNASSIGNED);
      const items=row[type].get(entry.date)||[];
      items.push(entry);
      row[type].set(entry.date,items);
    }
  }
  return {rows:[...rows.values()],actual,planned};
}

function ganttSuggestedRange(schedule,today){
  const day=projectStageDayNumber(today);
  const dates=[ganttDateAt(day-2),ganttDateAt(day+28),...schedule.actual.map(entry=>entry.date),
    ...schedule.planned.map(entry=>entry.date)].sort();
  return {start:dates[0],end:dates.at(-1)};
}

function ganttRangeConflicts(schedule,range,previous){
  if(previous&&range.start<=previous.start&&range.end>=previous.end)return [];
  return ganttOutsideRange(schedule,range);
}

function ganttOutsideRange(schedule,range){
  return [...new Set([['預計',schedule.planned],['實際',schedule.actual]].flatMap(([type,entries])=>
    entries.filter(entry=>entry.date<range.start||entry.date>range.end)
      .map(entry=>entry.date+'　'+type+'　'+(displayStageName(entry.label||entry.stage)||GANTT_UNASSIGNED))
  ))].sort();
}

function ganttVisibleRuns(entries,range){
  const runs=[];
  for(const day of [...entries.keys()].sort()){
    if(day<range.start||day>range.end)continue;
    const number=projectStageDayNumber(day);
    const run=runs.at(-1);
    if(run&&run.end+1===number){
      run.end=number;
      run.days.push(day);
    }else{
      runs.push({start:number,end:number,days:[day]});
    }
  }
  return runs;
}

function ganttProjectPalette(project,today){
  const month=today.slice(0,7);
  const closedOn=progressClosureLabel(project,progressRosterAt(project,month)||undefined);
  const paletteMonth=project.status==='done'&&closedOn?closedOn.slice(0,7):month;
  const index=Math.max(0,progressMonthProjects(paletteMonth).findIndex(item=>item.id===project.id));
  return {light:sc(index),dark:tc(index),checkMonth:paletteMonth};
}
