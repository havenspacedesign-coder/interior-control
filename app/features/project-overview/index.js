// Runtime-composed source module. Keep declarations in shared application scope.
// ── Overview ──
let overviewStatusFilter=null;
let overviewCompletedMode=false;
let overviewCompletionFilter=null;
let overviewReportProjId=null;
let overviewEditMode=false;
const OVERVIEW_COMPLETION_TYPES=['未簽約','設計終止','設計完成','工程完成'];

function overviewCompletionType(project){
  // The existing form allows multiple selections. Count each case once using its first saved valid type.
  return Array.isArray(project.completionTypes)
    ? project.completionTypes.find(type=>OVERVIEW_COMPLETION_TYPES.includes(type))??null
    : null;
}

function renderOverviewCompletionFilters(completedProjects){
  const counts=Object.fromEntries(OVERVIEW_COMPLETION_TYPES.map(type=>[type,0]));
  let unclassified=0;
  for(const project of completedProjects){
    const type=overviewCompletionType(project);
    if(type)counts[type]++;
    else unclassified++;
  }
  return `<div class="overview-completion-filters" role="group" aria-label="已完工結案類型">
    <div class="overview-completion-controls">
      <button class="btn btn-sm" type="button" data-completion-filter="" aria-pressed="${overviewCompletionFilter===null}" onclick="setOverviewCompletionFilter(null)">全部</button>
      <span class="overview-completion-unclassified">未分類 ${unclassified} 件</span>
    </div>
    <div class="stats overview-completion-stats">
      ${OVERVIEW_COMPLETION_TYPES.map(type=>`<button class="stat" type="button" data-completion-filter="${type}" aria-pressed="${overviewCompletionFilter===type}" onclick="setOverviewCompletionFilter('${type}')"><span class="stat-n">${counts[type]}</span><span class="stat-l">${type}</span></button>`).join('')}
    </div>
  </div>`;
}

function renderOverview(){
  const el=$('panel-overview');
  if(overviewReportProjId){
    const project=S.projects.find(item=>item.id===overviewReportProjId);
    const gantt=typeof ganttSiteReportData==='function'?ganttSiteReportData(project):null;
    el.innerHTML=renderSiteReport(overviewReportProjId,gantt);
    if(gantt)ganttMountSiteReport(el,project,gantt);
    return;
  }
  const inContact=S.projects.filter(p=>p.status==='contact').length;
  const inCv=S.projects.filter(p=>p.status==='cv').length;
  const inDesign=S.projects.filter(p=>p.status==='design').length;
  const inProg=S.projects.filter(p=>p.status==='prog').length;
  const completedProjects=S.projects.filter(p=>p.status==='done');
  const shown=sortDesignProjs(overviewCompletedMode
    ? completedProjects.filter(p=>overviewCompletionFilter===null||overviewCompletionType(p)===overviewCompletionFilter)
    : S.projects.filter(p=>p.status!=='done'&&(!overviewStatusFilter||p.status===overviewStatusFilter)));
  const canEditShown=canEditProjects()&&shown.some(p=>p.status!=='done'||currentRole==='manager');
  function statCard(v,n,color,label){
    const completed=v==='done';
    const on=completed?overviewCompletedMode:(!overviewCompletedMode&&overviewStatusFilter===v);
    const action=completed?'toggleOverviewCompletedMode()':`setOverviewFilter('${v}')`;
    return`<div class="stat" style="cursor:pointer;${on?'outline:2px solid '+color+';border-radius:var(--r)':''}" onclick="${action}"><div class="stat-n" style="color:${color}">${n}</div><div class="stat-l">${label}</div></div>`;
  }
  el.innerHTML=`
  <div class="stats">
    ${statCard('contact',inContact,'#6B6558','接洽中')}
    ${statCard('cv',inCv,'var(--red)','客變案')}
    ${statCard('design',inDesign,'#4A3FA0','設計中')}
    ${statCard('prog',inProg,'var(--purple)','施工中')}
    ${statCard('done',completedProjects.length,'var(--green)','已完工')}
  </div>
  ${overviewCompletedMode?renderOverviewCompletionFilters(completedProjects):''}
  <div class="card">
    <div class="card-hdr">
      <div style="display:flex;align-items:center;gap:10px"><span class="card-title">${overviewCompletedMode?'已完工案件':overviewStatusFilter?statusInfo(overviewStatusFilter).l+'案件':'所有案件'}</span>
        ${overviewCompletedMode?`<button class="btn btn-sm" onclick="toggleOverviewCompletedMode()">← 返回案件總覽</button>`:isAdmin()?`<button class="btn btn-p btn-sm" onclick="showAddProject()">＋ 新增案件</button>`:''}
      </div>
      ${canEditShown?`<button class="btn btn-sm" onclick="toggleOverviewEditMode()">${overviewEditMode?'完成':'編輯'}</button>`:''}
    </div>
    ${shown.length===0?`<div class="empty">尚無案件</div>`:`
    <div style="overflow-x:auto"><table>
      <thead><tr>${isAdmin()&&overviewEditMode?'<th style="width:34px"></th>':''}<th>案件名稱</th><th>狀態</th>${overviewCompletedMode?'<th>結案類型</th>':''}<th style="text-align:center;white-space:nowrap">階段天數</th><th>業主姓名</th><th>類型</th><th>設計師</th><th>預算</th><th>合約完工日</th>${overviewCompletedMode?'<th>設定已完工日</th>':''}${canEditShown&&overviewEditMode?'<th>操作</th>':''}</tr></thead>
      <tbody>${shown.map(p=>{
        const si=statusInfo(p.status);
        const closedOn=overviewCompletedMode?progressClosureLabel(p):'';
        const backfill=overviewCompletedMode&&progressCanBackfillClosure(p)
          ? ` <button class="btn btn-sm" type="button" onclick="showProgressClosureBackfill('${p.id}')">${closedOn?'更正月份':'補登月份'}</button>` : '';
        return`<tr ${isAdmin()&&overviewEditMode?`draggable="true" ondragstart="overviewRowDragStart(event,'${p.id}')" ondragover="overviewRowDragOver(event)" ondrop="overviewRowDrop(event,'${p.id}')"`:''}>${isAdmin()&&overviewEditMode?'<td style="text-align:center;cursor:grab;color:var(--text3)">⠿</td>':''}
          <td><strong style="font-weight:500;cursor:pointer;color:var(--purple)" onclick="${p.status==='done'?`showSiteReport('${p.id}')`:`showProjectDetail('${p.id}')`}">${p.name}</strong>${p.status==='done'?' <span style="font-size:10px;color:var(--text3)">(查看總報告表)</span>':''}</td>
          <td>${isAdmin()&&(p.status!=='done'||currentRole==='manager')?`<select class="status-sel" style="background:${si.bg};color:${si.color}" onchange="handleStatusChange('${p.id}',this)">
            ${STATUS_OPTS.map(o=>`<option value="${o.v}" ${p.status===o.v?'selected':''}>${o.l}</option>`).join('')}
          </select>`:`<span class="badge" style="background:${si.bg};color:${si.color}">${si.l}</span>`}</td>
          ${overviewCompletedMode?`<td class="overview-completion-type">${overviewCompletionType(p)||'未分類'}</td>`:''}
          ${projectStageCell(p)}<td>${p.owner||''}</td><td style="color:var(--text2)">${p.type||''}</td>
          <td>${p.designer||''}</td><td>${p.budget||''}</td>
          <td style="color:var(--text2)">${p.contractEnd||p.finish||''}</td>
          ${overviewCompletedMode?`<td style="white-space:nowrap">${escAttr(closedOn)||'未留結案紀錄'}${backfill}</td>`:''}
          ${canEditShown&&overviewEditMode?`<td>${p.status!=='done'||currentRole==='manager'?`<button class="btn btn-sm" onclick="showEditProject('${p.id}')">編輯</button>${canDeleteProjects()?` <button class="btn btn-sm" onclick="deleteProject('${p.id}')">刪除</button>`:''}`:''}</td>`:''}
        </tr>`;}).join('')}</tbody>
    </table></div>`}
  </div>`;
}
window.setOverviewFilter=function(v){overviewCompletedMode=false;overviewCompletionFilter=null;overviewStatusFilter=overviewStatusFilter===v?null:v;renderOverview();}
window.toggleOverviewCompletedMode=function(){overviewCompletedMode=!overviewCompletedMode;overviewCompletionFilter=null;overviewStatusFilter=null;overviewEditMode=false;renderOverview();}
window.setOverviewCompletionFilter=function(type){
  if(!overviewCompletedMode||(type!==null&&!OVERVIEW_COMPLETION_TYPES.includes(type)))return;
  overviewCompletionFilter=overviewCompletionFilter===type?null:type;
  renderOverview();
  $('panel-overview').querySelector(`[data-completion-filter="${type??''}"]`)?.focus({preventScroll:true});
};
window.toggleOverviewEditMode=function(){if(!canEditProjects())return;overviewEditMode=!overviewEditMode;renderOverview();}
window.showProgressClosureBackfill=function(id){
  const project=S.projects.find(p=>p.id===id);
  if(!progressCanBackfillClosure(project))return;
  const content=$('mo-content');
  content.innerHTML=`<div class="mo-title">補登設定已完工月份</div>
    <p><strong>${escAttr(project.name)}</strong></p>
    <p>請填當初在案件總覽確認「已完工」的月份。所填月份及以前的工地進度保留，下一個月起隱藏。</p>
    <form id="progress-closure-backfill">
      <label for="progress-closure-month">設定已完工月份</label>
      <input type="month" id="progress-closure-month" required max="${projectStageToday().slice(0,7)}" value="${escAttr(project.progressLegacyClosedMonth||'')}">
      <div class="mo-footer"><button class="btn" type="button" onclick="closeMo()">取消</button><button class="btn btn-p" type="submit">確認儲存</button></div>
    </form>`;
  $('modal').style.display='flex';
  const form=$('progress-closure-backfill');
  form.onsubmit=async event=>{
    event.preventDefault();
    const button=form.querySelector('[type=submit]');
    button.disabled=true;
    try{
      await writeProgressLegacyClosedMonth(project,$('progress-closure-month').value);
      closeMo();
      renderOverview();
    }catch(error){alert(error.message);}
    finally{button.disabled=false;}
  };
};
let overviewRowDragSrc=null;
window.overviewRowDragStart=function(e,id){if(!isAdmin())return e.preventDefault();overviewRowDragSrc=id;e.dataTransfer.effectAllowed='move';}
window.overviewRowDragOver=function(e){if(isAdmin()&&overviewRowDragSrc)e.preventDefault();}
window.overviewRowDrop=async function(e,targetId){e.preventDefault();if(!isAdmin()||!overviewRowDragSrc||overviewRowDragSrc===targetId)return;const ids=sortDesignProjs(S.projects).map(p=>p.id),from=ids.indexOf(overviewRowDragSrc),to=ids.indexOf(targetId);if(from<0||to<0)return;ids.splice(from,1);ids.splice(to,0,overviewRowDragSrc);overviewRowDragSrc=null;try{await writeProgressOrder(ids);}catch(error){alert(error.message);}}
window.showSiteReport=function(id){overviewReportProjId=id;renderOverview();}
window.closeSiteReport=function(){overviewReportProjId=null;renderOverview();}
function renderSiteReportChecklist(project,stages){
  const touchedStages=stages.filter(stage=>(S.checks[project.id+'_'+stage]||[]).some(item=>item?.done||item?.skip));
  if(!touchedStages.length)return'<div class="empty">尚無勾選紀錄</div>';
  return touchedStages.map(stage=>{
    const metaItems=projectBibleItemsMeta(project,stage);
    if(!metaItems.length)return'';
    const stored=S.checks[project.id+'_'+stage]||[];
    const requiredCount=metaItems.filter(bibleItemNeedsCheck).length;
    const done=metaItems.filter((item,index)=>bibleItemNeedsCheck(item)&&(stored[index]?.done||stored[index]?.skip)).length;
    return`<div style="margin-bottom:14px">
      <div style="font-size:13px;font-weight:600;margin-bottom:4px">${stage}（${done}/${requiredCount}）</div>
      ${metaItems.map((item,index)=>{
        const state=stored[index]||{};
        const icon=item.emoji||(state.done?'✓':(state.skip?'✗':'○'));
        const color=!item.emoji&&state.done?'var(--teal)':'var(--text3)';
        const depth=item.depth||(item.isSub?1:0);
        return`<div style="font-size:12px;padding:3px 0 3px ${depth*26}px;display:flex;gap:6px"><span style="color:${color};font-weight:600;width:14px">${icon}</span>${depth>0?'└ ':''}${item.text}</div>`;
      }).join('')}
    </div>`;
  }).join('');
}
function refreshSiteReportChecklist(changed){
  if(activePanel!=='overview'||!overviewReportProjId)return;
  const list=$('site-report-checklist');
  const project=list&&S.projects.find(item=>item.id===overviewReportProjId);
  if(!project)return;
  const stages=getBibleStages();
  if(stages.some(stage=>changed.has(project.id+'_'+stage)))list.innerHTML=renderSiteReportChecklist(project,stages);
}
function projectConstructionDurations(project){
  let management=null,actual=null;
  try{
    const history=project.status==='done'&&projectStageHistory(project);
    if(history?.segments.some(stage=>stage.status==='prog')&&
      !(history.segments[0].status==='prog'&&(history.partial||history.baselineSource==='createdAt'))){
      management=projectStageTotals(history,history.segments.at(-1).start).prog;
    }
  }catch{/* Legacy history may not establish the management period. */}
  try{
    const elapsed=projectStageDayNumber(project.initialInspectionDate)-projectStageDayNumber(project.constructionStartDate);
    if(elapsed>=0)actual=elapsed+1;
  }catch{/* Missing or invalid calendar dates cannot establish actual days. */}
  return {management,actual};
}
function renderSiteReport(projId,gantt){
  const p=S.projects.find(x=>x.id===projId);
  if(!p)return`<div class="empty">找不到這個案件</div><button class="btn" onclick="closeSiteReport()">← 返回</button>`;
  const stages=getBibleStages();
  const schedule=progressAllSchedule(p).sort((a,b)=>(a.date<b.date?-1:a.date>b.date?1:0));
  const meetingEntries=getMeetingEntriesForProject(p);
  const closedOn=progressClosureLabel(p);
  const {management,actual}=projectConstructionDurations(p);
  const duration=days=>days===null?'尚無法計算':days+' 天';
  return`
  <button class="btn btn-sm" onclick="closeSiteReport()">← 返回案件總覽</button>
  <div class="card" style="margin-top:12px">
    <div class="card-hdr"><span class="card-title">${p.name} — 工地總報告表</span></div>
    <div style="font-size:13px;line-height:2;color:var(--text2)">
      業主姓名：${p.owner||'—'}　類型：${p.type||'—'}　設計師：${p.designer||'—'}<br>
      預算：${p.budget||'—'}　合約起始日：${escAttr(p.contractStart||'—')}　合約完工日：${escAttr(p.contractEnd||p.finish||'—')}<br>
      開工日：${escAttr(p.constructionStartDate||'尚未填寫')}　初驗日：${escAttr(p.initialInspectionDate||'尚未填寫')}<br>
      工程管理天數：${duration(management)}　實際施工天數：${duration(actual)}<br>
      完工類型：${p.completionTypes&&p.completionTypes.length?p.completionTypes.join('、'):'—'}
      ${p.status==='done'?`<br>設定已完工日：${closedOn||'未留結案紀錄'}`:''}
    </div>
  </div>
  ${gantt?ganttSiteReportMarkup(gantt):''}
  <div class="card">
    <div class="card-hdr"><span class="card-title">📖 施工寶典勾選結果</span></div>
    <div id="site-report-checklist">${renderSiteReportChecklist(p,stages)}</div>
  </div>
  <div class="card">
    <div class="card-hdr"><span class="card-title">🏗 工地進度</span></div>
    ${schedule.length?schedule.map(ev=>`<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--border)">
      <strong>${ev.date}</strong>　${ev.time||''}　${ev.label||ev.stage||''}${ev.note?'　— '+ev.note:''}
    </div>`).join(''):'<div class="empty">尚無工地進度紀錄</div>'}
  </div>
  <div class="card">
    <div class="card-hdr"><span class="card-title">🗓 會議 / 其他事項</span></div>
    ${meetingEntries.length?meetingEntries.map(e=>`<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--border)">
      <strong>${e.date}</strong>　［${e.rowLabel}］　${e.text}
    </div>`).join(''):'<div class="empty">沒有標記這個工地的會議/其他事項紀錄</div>'}
  </div>`;
}
function getMeetingEntriesForProject(project){
  const out=[];
  Object.keys(S.meetingLogs||{}).forEach(key=>{
    const log=S.meetingLogs[key];
    if(!log||!log.items)return;
    const historicalName=log.date&&progressRosterAt(project,log.date.slice(0,7))?.name;
    const rowInfo=MEETING_ROWS.find(r=>r.id===log.rowId);
    (log.items||[]).forEach(item=>{
      const m=(item.text||'').match(/\[proj:([^\]]+)\]/);
      if(m&&(m[1]===project.name||m[1]===historicalName)){
        out.push({date:log.date,rowLabel:rowInfo?rowInfo.name:(log.rowId||''),text:(item.text||'').replace(/\[proj:[^\]]+\]/g,'').trim()});
      }
    });
  });
  out.sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
  return out;
}
window.updateStatus=async function(projId,v,completionTypes,inspDate,startDate,observed){
  const existing=observed??S.projects.find(p=>p.id===projId);
  if(!existing||existing.status===v||projectStageBusy.has(projId))return;
  if(v==='done'&&!isAdmin())return;
  const closingConstruction=existing.status==='prog'&&v==='done';
  if(existing?.status==='done'&&currentRole!=='manager')return alert('已完工案件僅限管理員變更狀態。');
  projectStageBusy.add(projId);
  try{
  if(v==='done'&&completionTypes?.includes('工程完成'))validateProjectCompletionDates(startDate,inspDate);
  const history=await prepareProjectStageChange(existing,v);
  if(history===false){renderOverview();return;}
  setSyncing();
  const patch={status:v};
  if(startDate)patch.constructionStartDate=startDate;
  if(v==='done'){
    if(completionTypes)patch.completionTypes=completionTypes;
    if(inspDate)patch.initialInspectionDate=inspDate;
    const proj=S.projects.find(p=>p.id===projId);
    if(!proj||!proj.bibleSnapshot){
      const snap={};
      getBibleStages().forEach(s=>{
        const b=S.bible[s]||{before:[],during:[],after:[]};
        snap[s]={before:[...(b.before||[])],during:[...(b.during||[])],after:[...(b.after||[])]};
      });
      patch.bibleSnapshot=snap;
    }
  }
  await writeProjectStageChange(existing,patch,history,closingConstruction?async (transaction,fresh)=>{
    const store=transaction?(await transaction.get(b1fSharedRef())).data()||{}:b1fData();
    const result=checkB1FProjectCompletion(projId,store);
    if(!result.passed)throw new Error(b1fProjectCompletionBlockedMessage(result));
    const snapshot=typeof ganttClosingSnapshot==='function'?ganttClosingSnapshot(fresh):null;
    return snapshot?{ganttClosedSnapshot:snapshot}:undefined;
  }:undefined);
  setSynced();
  }catch(error){console.error('project status save failed',error);alert('案件狀態未儲存：'+error.message);renderOverview();}
  finally{projectStageBusy.delete(projId);}
}
function projectLinkedConstructionManualStages(proj){
  const progress=proj?.designProgress||{};
  const stages=new Set();
  getDesignCols().filter(col=>col.kind!=='note'&&col.kind!=='member').forEach(col=>{
    const key=col.key||col.name;
    const stored=progress[key+'__stageLinks'];
    const links=Array.isArray(stored)?stored:[progress[key]];
    links.forEach(link=>{
      const value=String(link||'').trim();
      if(value.startsWith('#')&&getBibleStages().includes(value.slice(1)))stages.add(value.slice(1));
    });
  });
  return stages;
}
window.checkConstructionManualCompletion=function(projId,options={}){
  const proj=S.projects.find(p=>p.id===projId);
  const result={passed:true,incompleteTotal:0,manualIncompleteTotal:0,designProgressIncompleteCount:0,existingStages:[],incompleteStages:[]};
  if(!proj)return result;
  const startStageIndex=Math.max(0,Number(options.startStageIndex)||0);
  const includeDesignProgress=options.includeDesignProgress!==false;
  const linkedStages=projectLinkedConstructionManualStages(proj);
  getBibleStages().slice(startStageIndex).forEach(stage=>{
    const items=projectBibleItemsMeta(proj,stage);
    if(!items.length)return;
    const stored=S.checks[`${projId}_${stage}`]||[];
    const stageStarted=items.some((_,index)=>stored[index]?.done||stored[index]?.skip);
    if(!stageStarted&&!linkedStages.has(stage))return;
    const requiredCount=items.filter(bibleItemNeedsCheck).length;
    const resolvedCount=items.reduce((count,item,index)=>count+(bibleItemNeedsCheck(item)&&(stored[index]?.done||stored[index]?.skip)?1:0),0);
    const incompleteCount=requiredCount-resolvedCount;
    result.existingStages.push({stage,label:displayStageName(stage),itemCount:requiredCount,incompleteCount});
    if(incompleteCount>0){
      result.manualIncompleteTotal+=incompleteCount;
      result.incompleteStages.push({stage,label:displayStageName(stage),incompleteCount});
    }
  });
  result.designProgressIncompleteCount=includeDesignProgress?designProgressMissingBlueCount(proj):0;
  result.incompleteTotal=result.manualIncompleteTotal+result.designProgressIncompleteCount;
  result.passed=result.incompleteTotal===0;
  return result;
}
function statusChangeNeedsConstructionManualCheck(fromStatus,toStatus){
  return (toStatus==='done'&&(fromStatus==='contact'||fromStatus==='cv'||fromStatus==='design'))
    || (fromStatus==='design'&&toStatus==='prog')
    || (fromStatus==='prog'&&toStatus==='done');
}
function constructionManualBlockedMessage(targetStatus,checkResult){
  const targetLabel=statusInfo(targetStatus).l;
  const lines=checkResult.incompleteStages.map(stage=>`${stage.label}：${stage.incompleteCount} 項`);
  if(checkResult.designProgressIncompleteCount>0)lines.push(`設計進度未填欄位：${checkResult.designProgressIncompleteCount} 項`);
  return `無法變更為「${targetLabel}」\n此案件尚有 ${checkResult.incompleteTotal} 項未完成。\n${lines.length?lines.join('\n')+'\n':''}請先完成設計進度與施工寶典後再變更案件狀態。`;
}
function constructionCloseManualBlockedMessage(checkResult){
  const lines=checkResult.incompleteStages.map(stage=>`- ${stage.label}：${stage.incompleteCount} 項`);
  return `無法變更為「已完工」\n\n施工寶典尚有未完成項目：\n${lines.join('\n')}\n\n請先完成施工寶典後再進行結案。`;
}
function checkProjectTradeCompletion(projId){
  const saved=S.projectTradeSelections[projId]||{};
  const incompleteCategories=S.tradeCategories.filter(category=>{
    const selection=saved[category.id];
    return !selection||(!selection.none&&!(selection.vendorIds||[]).length);
  });
  return{passed:S.tradeCategories.length>0&&incompleteCategories.length===0,hasCategories:S.tradeCategories.length>0,incompleteCategories};
}
function projectTradeBlockedMessage(checkResult){
  const lines=checkResult.hasCategories?checkResult.incompleteCategories.map(category=>`- ${category.name}`).join('\n'):'- 尚未建立工程分類';
  return `無法變更為「已完工」\n\n案件工班尚未完成設定：\n${lines}\n\n每個工程都必須勾選施工廠商，\n若沒有此工程，請勾選「無」。`;
}
function checkB1FProjectCompletion(projId,store=b1fData()){
  const pendingOtherOrders=(store.siteMaterialLists||[])
    .filter(list=>list.projectId===projId)
    .flatMap(list=>list.otherOrders||[])
    .filter(order=>!b1fOtherOrderIsClosed(order));
  const pendingUsages=(store.usages||[])
    .filter(usage=>usage.projectId===projId&&(Number(usage.inUseQty)||0)>0);
  return{passed:pendingOtherOrders.length===0&&pendingUsages.length===0,pendingOtherOrders,pendingUsages};
}
function b1fProjectCompletionBlockedMessage(checkResult){
  const reasons=[];
  if(checkResult.pendingOtherOrders.length)reasons.push('此案件仍有其他叫料尚未處理完成，請先至 B1F 商城處理。');
  if(checkResult.pendingUsages.length)reasons.push('此案件在 B1F 商城仍有待結案項目，請先完成待結案處理。');
  return `無法變更為「已完工」\n\n${reasons.join('\n')}`;
}
// The status <select> in 案件總覽 routes through here so switching to
// 已完工 can collect completion type(s) first, instead of committing
// immediately. Any other status change goes straight through.
window.handleStatusChange=async function(projId,selectEl){
  const v=selectEl.value;
  const proj=S.projects.find(p=>p.id===projId);
  if(proj?.status==='done'&&currentRole!=='manager'){
    selectEl.value=proj.status;
    alert('已完工案件僅限管理員變更狀態。');
    return;
  }
  const prevStatus=proj?proj.status:'design';
  if(!proj||prevStatus===v)return;
  if(statusChangeNeedsConstructionManualCheck(prevStatus,v)){
    const isConstructionClose=prevStatus==='prog'&&v==='done';
    const checkResult=checkConstructionManualCompletion(projId,isConstructionClose?{startStageIndex:16,includeDesignProgress:false}:{});
    if(!checkResult.passed){
      selectEl.value=prevStatus;
      alert(isConstructionClose?constructionCloseManualBlockedMessage(checkResult):constructionManualBlockedMessage(v,checkResult));
      renderOverview();
      return;
    }
    if(isConstructionClose){
      const tradeCheck=checkProjectTradeCompletion(projId);
      if(!tradeCheck.passed){
        selectEl.value=prevStatus;
        alert(projectTradeBlockedMessage(tradeCheck));
        renderOverview();
        return;
      }
      const b1fCheck=checkB1FProjectCompletion(projId);
      if(!b1fCheck.passed){
        selectEl.value=prevStatus;
        alert(b1fProjectCompletionBlockedMessage(b1fCheck));
        renderOverview();
        return;
      }
    }
  }
  if(prevStatus==='design'&&v==='prog'){
    selectEl.value=prevStatus;
    const startDate=await confirmConstructionStart(proj.constructionStartDate);
    if(startDate!==undefined)await updateStatus(projId,v,undefined,undefined,startDate,proj);
    return;
  }
  if(v!=='done'){updateStatus(projId,v);return;}
  selectEl.value=prevStatus;
  const dateRow=`<div id="ct-dates" hidden><div class="project-date-pair">${ymdInputs('ct-start','開工日')}${ymdInputs('ct-insp','初驗日')}</div></div>`;
  $('mo-content').innerHTML=`
    <div class="mo-title">標記為已完工</div>
    <div class="mo-sub">可複選：這個案子屬於哪一種完工？</div>
    <div style="display:flex;flex-direction:column;gap:8px;margin:10px 0">
      ${OVERVIEW_COMPLETION_TYPES.map((o,i)=>`<label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
        <input type="checkbox" id="ct-${i}" value="${o}"> ${o}
      </label>${o==='工程完成'?dateRow:''}`).join('')}
      <p id="ct-error" role="alert" style="color:var(--red)" hidden></p>
    </div>
    <div class="mo-footer"><button class="btn" onclick="cancelStatusChange()">取消</button><button class="btn btn-p" id="ct-confirm">確定</button></div>`;
  const engineering=$('ct-'+OVERVIEW_COMPLETION_TYPES.indexOf('工程完成'));
  engineering.onchange=()=>$('ct-dates').toggleAttribute('hidden',!engineering.checked);
  ymdSetFields('ct-start',proj.constructionStartDate);
  ymdSetFields('ct-insp',proj.initialInspectionDate);
  $('ct-confirm').onclick=()=>confirmStatusDone(projId,proj);
  $('modal').style.display='flex';
}
window.cancelStatusChange=function(projId,prevStatus){
  closeMo();
  renderOverview();
}
function validateProjectCompletionDates(startDate,inspDate,today=projectStageToday()){
  if(!startDate||!inspDate)throw new Error('工程完成前請填寫開工日及初驗日。');
  projectStageDayNumber(startDate);
  projectStageDayNumber(inspDate);
  if(inspDate<startDate)throw new Error('初驗日不得早於開工日。');
  if(startDate>today||inspDate>today)throw new Error('正式完工時，開工日及初驗日皆不得晚於今天。');
}
window.confirmStatusDone=function(projId,project){
  const selected=OVERVIEW_COMPLETION_TYPES.filter((o,i)=>{const el=$('ct-'+i);return el&&el.checked;});
  let startDate,inspDate;
  if(selected.includes('工程完成')){
    try{
      startDate=projectDateInput('ct-start','開工日');inspDate=projectDateInput('ct-insp','初驗日');
      validateProjectCompletionDates(startDate,inspDate);
    }catch(error){
      const message=$('ct-error');message.textContent=error.message;message.hidden=false;return;
    }
  }
  closeMo();
  updateStatus(projId,'done',selected,inspDate,startDate,project);
}
