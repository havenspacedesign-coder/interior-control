// Runtime-composed source module. The printable document has its own iframe and CSS.
const GANTT_PRINT_PAPERS={A3:{width:420,height:297},A4:{width:297,height:210}};
const GANTT_PRINT_TYPES={planned:'預計進度',actual:'實際進度'};
const GANTT_PRINT_STYLE='app/features/construction-progress/gantt/gantt-print.css';
const GANTT_PRINT_MARGIN=12;
const GANTT_PRINT_HEADER_FOOTER=60;
const GANTT_PRINT_DAY_WIDTH=6.4;

function ganttPrintOptions(form,range){
  const {content,paper,dates,start,end,checklist,totals,notes}=form.elements;
  const exportRange=dates.value==='custom'?{start:start.value,end:end.value}:range;
  if(!progressValidDate(exportRange.start)||!progressValidDate(exportRange.end)||exportRange.start>exportRange.end){
    throw new Error('請填寫有效的匯出起訖日期。');
  }
  if(exportRange.start<range.start||exportRange.end>range.end){
    throw new Error('匯出日期須在案件的甘特圖日期範圍內。');
  }
  return {
    paper:paper.value==='A4'?'A4':'A3',
    types:Object.hasOwn(GANTT_PRINT_TYPES,content.value)?[content.value]:['planned','actual'],
    range:exportRange,checklist:checklist.checked,totals:totals.checked,notes:notes.checked
  };
}

function ganttPrintLines(value,max){
  return String(value).replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n').flatMap(line=>{
    const characters=Array.from(line);
    const lines=[];
    for(let offset=0;offset<characters.length;offset+=max){
      lines.push(characters.slice(offset,offset+max).join(''));
    }
    return lines.length?lines:[''];
  });
}

function ganttPrintBatches(items,capacity,size){
  const batches=[];
  let batch=[],used=0;
  for(const item of items){
    const amount=size(item);
    if(batch.length&&used+amount>capacity){
      batches.push(batch);
      batch=[];
      used=0;
    }
    batch.push(item);
    used+=amount;
  }
  if(batch.length)batches.push(batch);
  return batches;
}

function ganttPrintCalendar(range,daysPerPage,frozen){
  const first=projectStageDayNumber(range.start);
  const last=projectStageDayNumber(range.end);
  const batches=[];
  for(let day=first;day<=last;day+=daysPerPage){
    const days=[],months=[];
    for(let number=day;number<=Math.min(day+daysPerPage-1,last);number++){
      const date=ganttDateAt(number);
      const month=date.slice(0,7);
      if(months.at(-1)?.month!==month)months.push({month,count:0});
      months.at(-1).count++;
      days.push({date,number,holiday:(frozen?frozen.days[date]?.type||defaultDateDayType(date):dateDayType(date))==='holiday'});
    }
    batches.push({days,months,start:days[0].date,end:days.at(-1).date});
  }
  return batches;
}

function ganttPrintRows(data,options){
  return data.schedule.rows.map(row=>{
    const name=data.frozen?.labels[row.stage]??displayStageName(row.stage);
    const label=ganttPrintLines(name,12);
    const totals=options.totals?options.types.map(type=>[...row[type].keys()]
      .filter(date=>date>=options.range.start&&date<=options.range.end).length):[];
    return {
      row,name,label,totals,
      checklist:options.checklist&&row.stage!==GANTT_UNASSIGNED
        ?(data.frozen?data.frozen.pending[row.stage]:pendingCount(data.project.id,row.stage,data.palette.checkMonth)):null,
      height:Math.max(options.types.length*7,2+label.length*3.6)
    };
  });
}

function ganttPrintChart(calendar,rows,options,fixedWidth){
  const notes=[];
  const dateHead=calendar.days.map(({date,number,holiday})=>
    `<th scope="col" data-print-date="${date}"${holiday?' class="holiday"':''}><time datetime="${date}">${Number(date.slice(8))}<br>${'日一二三四五六'[((number+4)%7+7)%7]}</time></th>`).join('');
  const monthHead=calendar.months.map(({month,count})=>
    `<th scope="colgroup" colspan="${count}">${month.slice(0,4)}${count<4?'<br>':' 年 '}${Number(month.slice(5))} 月</th>`).join('');
  const column=(name,show=true)=>show?`<th rowspan="2" scope="col">${name}</th>`:'';
  const totals=options.totals?options.types.map(type=>column(type==='planned'?'預計<br>天數':'實際<br>天數')).join(''):'';
  const difference=options.totals&&options.types.length===2;
  const cols='<col class="trade-col">'+(options.checklist?'<col class="count-col">':'')+
    options.types.map(()=>options.totals?'<col class="count-col">':'').join('')+
    (difference?'<col class="count-col">':'')+(options.types.length===2?'<col class="type-col">':'');
  const body=rows.map(item=>{
    const length=options.types.length;
    const cells=(options.checklist?[`<td rowspan="${length}">${item.checklist??'—'}</td>`]:[])
      .concat(item.totals.map(total=>`<td rowspan="${length}">${total}</td>`));
    if(difference){
      const delta=item.totals[0]-item.totals[1];
      const value=item.totals.every(Boolean)?(delta>0?'+'+delta:String(delta)):'—';
      cells.push(`<td rowspan="2" class="${value!=='—'&&delta<0?'negative':value!=='—'&&delta>0?'positive':''}">${value}</td>`);
    }
    return '<tbody>'+options.types.map((type,index)=>{
      const dates=calendar.days.map(({date})=>{
        const entries=item.row[type].get(date);
        const numbers=[];
        if(options.notes){
          for(const entry of entries||[]){
            if(typeof entry.note!=='string'||!entry.note.trim())continue;
            const number=notes.length+1;
            notes.push({number,date,name:item.name,type,text:entry.note});
            numbers.push(number);
          }
        }
        return `<td${entries?` class="scheduled ${type}"`:''}>${numbers.length
          ?`<span class="note-mark">${numbers[0]}${numbers.length>1?'–'+numbers.at(-1):''}</span>`:''}</td>`;
      }).join('');
      return `<tr data-print-kind="${type}" style="height:${item.height/length}mm">${index===0?
        `<th scope="rowgroup" rowspan="${length}" class="trade">${item.label.map(escAttr).join('<br>')}</th>${cells.join('')}`:''}${length===2?
        `<th scope="row">${type==='planned'?'預計':'實際'}</th>`:''}${dates}</tr>`;
    }).join('')+'</tbody>';
  }).join('');
  const timeCols=`<colgroup span="${calendar.days.length}"></colgroup>`;
  return {
    notes,
    html:`<table aria-label="工程進度排程" style="width:${fixedWidth+calendar.days.length*GANTT_PRINT_DAY_WIDTH}mm">
      <colgroup>${cols}</colgroup>${timeCols}
      <thead><tr>${column('工程名稱')}${column('寶典<br>未完成',options.checklist)}${totals}${column('天數<br>差異',difference)}${column('進度',options.types.length===2)}${monthHead}</tr>
      <tr>${dateHead}</tr></thead>${body}</table>`
  };
}

function ganttPrintNotes(notes,height){
  const capacity=Math.floor(height/5.2);
  const pages=[];
  let page=[];
  const nextPage=()=>{
    if(page.length)pages.push(`<h2 class="note-title">每日工程備註</h2><div class="notes">${page.join('')}</div>`);
    page=[];
  };
  for(const note of notes){
    const heading=`[${note.number}] ${note.date}　${note.name}　${GANTT_PRINT_TYPES[note.type]}`;
    const headingLines=(suffix='')=>ganttPrintLines(heading+suffix,67)
      .map(line=>`<div class="note-heading">${escAttr(line)}</div>`);
    const text=ganttPrintLines(note.text,67).map(line=>`<div class="note-line">${escAttr(line)||'&nbsp;'}</div>`);
    let offset=0;
    while(offset<text.length){
      const title=headingLines(offset?'（續）':'');
      const spacing=page.length?1:0;
      if(page.length+spacing+title.length>=capacity)nextPage();
      if(page.length)page.push('<div class="note-line"></div>');
      page.push(...title);
      const amount=Math.max(1,capacity-page.length);
      page.push(...text.slice(offset,offset+amount));
      offset+=amount;
      if(offset<text.length)nextPage();
    }
  }
  nextPage();
  return pages;
}

function ganttPrintDocument(data,options){
  const {width,height}=GANTT_PRINT_PAPERS[options.paper];
  const title=ganttPrintLines(data.project.name,Math.floor((width-2*GANTT_PRINT_MARGIN)/4));
  const availableHeight=height-2*GANTT_PRINT_MARGIN-GANTT_PRINT_HEADER_FOOTER-(title.length-1)*5;
  const dual=options.types.length===2;
  const fixedWidth=43+(options.totals?(dual?33:11):0)+(dual?10:0)+(options.checklist?11:0);
  const daysPerPage=Math.floor((width-2*GANTT_PRINT_MARGIN-fixedWidth)/GANTT_PRINT_DAY_WIDTH);
  const calendars=ganttPrintCalendar(options.range,daysPerPage,data.frozen);
  const groups=ganttPrintBatches(ganttPrintRows(data,options),availableHeight,group=>group.height);
  const pages=[];
  for(const calendar of calendars){
    for(const rows of groups){
      const chart=ganttPrintChart(calendar,rows,options,fixedWidth);
      const chartNumber=pages.length+1;
      pages.push({calendar,body:chart.html});
      for(const body of ganttPrintNotes(chart.notes,availableHeight)){
        pages.push({calendar,body,chartNumber});
      }
    }
  }
  const legend=options.types.map(type=>`<span><i class="scheduled ${type}"></i>${GANTT_PRINT_TYPES[type]}</span>`).join('');
  const styles=new URL(GANTT_PRINT_STYLE,location.origin+'/').href;
  const sheets=pages.map(({calendar,body,chartNumber},index)=>
    `<section class="gantt-print-sheet" data-print-page="${index+1}">
      <header><p class="company">有隅空間室內設計裝修有限公司</p><h1>工程進度甘特圖</h1>
      <p class="project">${title.map(escAttr).join('<br>')}</p>
      <div class="print-meta"><span>匯出日期 ${options.range.start} ～ ${options.range.end}</span><span>製表日期 ${data.today}</span></div>
      <div class="print-meta"><span>本頁日期 ${calendar.start} ～ ${calendar.end}${chartNumber?`（第 ${chartNumber} 頁排程）`:''}</span><div class="legend">${legend}</div></div></header>
      ${body}<footer>第 ${index+1} 頁 / 共 ${pages.length} 頁</footer>
    </section>`).join('');
  return {count:pages.length,html:`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
    <title>${escAttr(data.project.name)}｜工程進度甘特圖</title><link rel="stylesheet" href="${escAttr(styles)}">
    <style>@page { size: ${options.paper} landscape; margin: 0; }
    :root { --paper-width: ${width}mm; --paper-height: ${height}mm; --paper-margin: ${GANTT_PRINT_MARGIN}mm;
      --plan-color: ${data.palette.light}; --actual-color: ${data.palette.dark}; }</style>
    </head><body class="gantt-print-document">${sheets}</body></html>`};
}

function ganttBindExport(view,opts){
  const dialog=view.exportDialog;
  const form=dialog.querySelector('form');
  const error=dialog.querySelector('[data-gantt-export-error]');
  const preview=dialog.querySelector('[data-gantt-export-preview]');
  const print=dialog.querySelector('[data-gantt-export-print]');
  const summary=dialog.querySelector('[data-gantt-export-summary]');
  const custom=dialog.querySelector('[data-gantt-export-custom]');
  let projectId='';
  const clearPreview=()=>{
    preview.replaceChildren();
    dialog.classList.remove('has-preview');
    print.disabled=true;
    summary.textContent='';
  };
  view.exportButton.addEventListener('click',()=>{
    const data=view.exportData;
    if(!data)return;
    projectId=data.project.id;
    form.reset();
    form.elements.start.value=data.range.start;
    form.elements.end.value=data.range.end;
    custom.hidden=true;
    error.textContent='';
    clearPreview();
    dialog.showModal();
  },opts);
  form.addEventListener('change',()=>{
    custom.hidden=form.elements.dates.value!=='custom';
    error.textContent='';
    clearPreview();
  },opts);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    clearPreview();
    error.textContent='';
    const data=view.exportData;
    if(data?.project.id!==projectId)return;
    let result;
    try{result=ganttPrintDocument(data,ganttPrintOptions(form,data.range));}
    catch(reason){
      error.textContent=reason.message;
      return;
    }
    const frame=document.createElement('iframe');
    frame.title='工程進度甘特圖列印預覽';
    frame.addEventListener('load',()=>{
      if(!frame.isConnected||!frame.contentDocument?.querySelector('[data-print-page]'))return;
      print.disabled=false;
      summary.textContent=`共 ${result.count} 頁`;
    },opts);
    frame.srcdoc=result.html;
    preview.append(frame);
    dialog.classList.add('has-preview');
  },opts);
  print.addEventListener('click',()=>{
    if(view.exportData?.project.id!==projectId)return;
    const target=preview.firstElementChild?.contentWindow;
    if(!target)return;
    target.focus();
    target.print();
  },opts);
  dialog.querySelector('[data-gantt-export-close]').addEventListener('click',()=>dialog.close(),opts);
  dialog.addEventListener('close',clearPreview,opts);
}

function ganttExportDialog(){
  return `<dialog class="gantt-dialog gantt-export" data-gantt-export-dialog aria-labelledby="gantt-export-title">
    <h3 id="gantt-export-title">甘特圖列印／PDF</h3>
    <form novalidate>
      <div class="gantt-export-settings">
        <label>匯出內容<select name="content"><option value="both">預計＋實際進度</option><option value="planned">僅預計進度</option><option value="actual">僅實際進度</option></select></label>
        <label>紙張大小<select name="paper"><option value="A3">A3 橫式</option><option value="A4">A4 橫式</option></select></label>
        <label>匯出日期範圍<select name="dates"><option value="full">完整甘特圖日期範圍</option><option value="custom">自訂匯出日期範圍</option></select></label>
        <div class="gantt-export-custom" data-gantt-export-custom hidden>
          <label>匯出起始日<input name="start" type="date"></label><label>匯出結束日<input name="end" type="date"></label>
        </div>
      </div>
      <fieldset><legend>額外顯示資訊</legend>
        <label><input name="checklist" type="checkbox"> 施工寶典未完成數量</label>
        <label><input name="totals" type="checkbox" checked> 工程天數及差異</label>
        <label><input name="notes" type="checkbox"> 每日工程備註文字</label>
      </fieldset>
      <p class="gantt-dialog-error" role="alert" data-gantt-export-error></p>
      <div class="gantt-dialog-buttons">
        <span data-gantt-export-summary role="status"></span>
        <button class="btn" type="button" data-gantt-export-close>關閉</button>
        <button class="btn btn-p" type="submit">產生預覽</button>
        <button class="btn" type="button" data-gantt-export-print disabled>列印或另存 PDF</button>
      </div>
    </form>
    <div data-gantt-export-preview></div>
  </dialog>`;
}
