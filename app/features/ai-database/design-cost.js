import {DESIGN_COST_KIND,FEATURES,LINE_TYPES,MATERIALS,PRICE_TYPES,TAX_TYPES,costSourcesCurrent,verifiedCostOptions} from './design-cost-model.js';
import {date,esc} from './ui-utils.js';

const money=value=>value==null?'未填':new Intl.NumberFormat('zh-TW').format(value)+' 元';
const option=(key,label,current)=>`<option value="${esc(key)}" ${key===current?'selected':''}>${esc(label)}</option>`;
const options=(entries,current)=>Object.entries(entries).map(([key,label])=>option(key,label,current)).join('');
const amount=(name,label,value,readonly=false)=>`<label>${label}<input type="number" step="any" name="${name}" value="${esc(value)}" ${readonly?'readonly':''}></label>`;
const input=(name,label,value,limit=180,extra='')=>`<label>${label}<input name="${name}" maxlength="${limit}" value="${esc(value)}" ${extra}></label>`;
const notes=(name,label,value)=>`<label>${label}<textarea name="${name}" maxlength="800" rows="2">${esc(value)}</textarea></label>`;
const checks=(name,values,selected)=>`<div class="aidb-scope">${values.map(value=>
  `<label><input type="checkbox" name="${name}" value="${esc(value)}" ${selected.includes(value)?'checked':''}>${esc(value)}</label>`).join('')}</div>`;
const fileButton=(ref,label,page=null)=>`<button class="btn btn-sm" type="button" data-action="file.open" data-id="${esc(ref.fileId)}"${page?' data-page="'+esc(page)+'"':''}>${esc(label)}</button>`;

function sourceLabel(ref,files){
  if(!ref)return '未填來源';
  if(!ref.fileId)return esc(ref.note);
  const file=files.find(file=>file.id===ref.fileId&&(file.version??1)===ref.version);
  const label=ref.name+(ref.page?' · 第 '+ref.page+' 頁':'');
  return (file?fileButton(ref,label,ref.page):esc(label)+'（舊版）')+
    (ref.note?' '+esc(ref.note):'')+(ref.excerpt?`<div class="aidb-muted aidb-small">${esc(ref.excerpt)}</div>`:'');
}

export function renderDesignCosts(rows,project,files,loadError){
  return `<details class="card aidb-section" open><summary>6. 設計成本案例</summary><div class="aidb-section-body aidb-learning-list">
    ${loadError?`<p role="alert">${esc(loadError)}</p>`:`
      <div><button type="button" class="btn btn-p" data-action="designCost.create">＋新增電視牆案例</button></div>
      <div class="aidb-learning-list" data-design-cost-cards>${renderDesignCostCards(rows,project,files)}</div>`}
    </div></details>`;
}

export function renderDesignCostCards(rows,project,files){
  const costs=rows.filter(row=>row.kind===DESIGN_COST_KIND&&row.caseId===project.id);
  return costs.length?costs.map(row=>{
      const current=costSourcesCurrent(row,files);
      const status=!current?'來源已異動，待核對':row.confirmation==='confirmed'?'管理員已確認':'草稿';
      return `<article class="aidb-learning-card"><strong>電視牆｜${esc(row.location)}</strong>
        <div>${PRICE_TYPES[row.priceType]}${row.finalCost==null?'':' · '+money(row.finalCost)+'（'+TAX_TYPES[row.tax]+'）'} · ${status}</div>
        <div class="aidb-muted aidb-small">${esc([...row.materials,...row.features].join('、'))}　最後修改 ${esc(date(row.updatedAt))}</div>
        <div class="aidb-actions"><button type="button" class="btn btn-sm" data-action="designCost.edit" data-id="${esc(row.id)}">編輯</button></div>
        <details><summary>成本與來源</summary>
          ${row.materialNotes?`<p>材料與規格　${esc(row.materialNotes)}</p>`:''}
          <p>包含　${esc(row.included||'未填')}<br>不包含　${esc(row.excluded||'未填')}</p>
          ${row.projectBudget==null?'':`<p>該案原工程預算　${money(row.projectBudget)}</p>`}
          ${row.finalSource?`<div>成本依據　${sourceLabel(row.finalSource,files)}</div>`:''}
          ${row.lines.length?`<ul>${row.lines.map(line=>`<li>${esc(LINE_TYPES[line.kind])}｜${esc(line.name)}${line.specification?' · '+esc(line.specification):''}
            ${line.quantity==null?'':` · ${esc(line.quantity)} ${esc(line.unit)}`}${line.unitPrice==null?'':` · 單價 ${money(line.unitPrice)}`}
            ${line.amount==null?'':` · 金額 ${money(line.amount)}`}${line.allocation==='shared'?' · 無法獨立計價':''}
            <div>${sourceLabel(line.source,files)}</div></li>`).join('')}</ul>`:''}
          ${row.specialReason?`<p>特殊成本原因　${esc(row.specialReason)}</p>`:''}${row.note?`<p>管理員備註　${esc(row.note)}</p>`:''}
          ${row.drawing?`<div>施工圖　${row.drawing.pages.length?row.drawing.pages.map(page=>sourceLabel({...row.drawing,page},files)).join(' '):sourceLabel(row.drawing,files)}</div>`:''}
          ${row.photos.length?`<div>完工照片　${row.photos.map(photo=>sourceLabel(photo,files)).join(' ')}</div>`:''}
        </details></article>`;
    }).join(''):'<p class="aidb-muted">尚未建立設計成本案例。</p>';
}

function fileOptions(files,id){
  return option('','未連結',id)+files.map(file=>option(file.id,file.name,id)).join('')+
    (id&&!files.some(file=>file.id===id)?option(id,'來源已替換，請重新選擇',id):'');
}

function sourceEditor(source,files,locked=false){
  return `<div data-cost-source class="aidb-form-grid">
    ${locked?`<p class="aidb-full aidb-muted aidb-small">已核對的原文：${esc(source.name)} · 第 ${esc(source.page)} 頁<br>${esc(source.excerpt)}</p>`
      :`<label>來源 PDF<select name="fileId">${fileOptions(files,source?.fileId)}</select></label>${amount('page','PDF 頁碼',source?.page)}`}
    ${notes('sourceNote','核對說明或其他來源（例如結算明細與列號）',source?.note)}
  </div>`;
}

export function openDesignCost(root,{caseName,files,record,loadOptions,save,remove,canManage,afterClose}){
  const dialog=document.createElement('dialog');
  dialog.className='aidb-dialog aidb-cost-dialog';
  const pricingFiles=files.filter(file=>['quote','change'].includes(file.kind));
  const photos=files.filter(file=>file.kind==='photo');
  const row=record??{};
  dialog.innerHTML=`<form>
    <h2>${record?'編輯':'新增'}電視牆成本案例</h2><p class="aidb-muted">${esc(caseName)}</p>
    <div class="aidb-form-grid">
      ${input('location','施工位置與範圍',row.location,140,'required')}
      ${input('materialNotes','材料與規格補充',row.materialNotes,500)}
      ${amount('projectBudget','該案原工程預算（新台幣，選填）',row.projectBudget)}
      <fieldset class="aidb-full"><legend>主要材料</legend>${checks('materials',MATERIALS,row.materials??[])}</fieldset>
      <fieldset class="aidb-full"><legend>造型與施工特徵</legend>${checks('features',FEATURES,row.features??[])}</fieldset>
      ${notes('included','包含的施工內容',row.included)}
      ${notes('excluded','不包含的施工內容',row.excluded)}
    </div>
    <fieldset class="aidb-cost-field"><legend>報價、追加減與特殊費用</legend>
      <div class="aidb-actions"><button type="button" class="btn btn-sm" data-add-cost>＋新增工項</button>
        ${loadOptions?'<button type="button" class="btn btn-sm" data-load-cost>讀取已驗證工項</button>':''}</div>
      <div data-cost-options></div><div data-cost-lines></div>
    </fieldset>
    <fieldset class="aidb-cost-field"><legend>成本及範圍確認</legend><div class="aidb-form-grid">
      <label>價格類型<select name="priceType">${options(PRICE_TYPES,row.priceType??'unknown')}</select></label>
      <div data-final-input>${amount('finalCost','可確認成本（新台幣）',row.finalCost)}</div>
      <label data-final-tax>稅別<select name="tax">${options(TAX_TYPES,row.tax??'unknown')}</select></label>
      </div><div data-final-source><p class="aidb-muted aidb-small">請依據可單獨核對的資料填寫。系統不會加總或分攤混合工項。</p>${sourceEditor(row.finalSource,pricingFiles)}</div>
      ${notes('specialReason','追加減或特殊成本原因',row.specialReason)}
      ${notes('note','管理員備註',row.note)}
      <label class="aidb-check"><input type="checkbox" name="confirmed" ${row.confirmation==='confirmed'&&costSourcesCurrent(row,files)?'checked':''}>我已核對金額、來源與施工範圍</label>
    </fieldset>
    <fieldset class="aidb-cost-field"><legend>施工圖與完工照片</legend>
      <div class="aidb-form-grid"><label>施工圖<select name="drawing">${fileOptions(files.filter(file=>file.kind==='drawing'),row.drawing?.fileId)}</select></label>
      ${input('drawingPages','對應頁碼（如 3、8）',row.drawing?.pages.join('、'),180)}</div>
      ${photos.length?`<div class="aidb-scope">${photos.map(photo=>`<label><input name="photo" type="checkbox" value="${esc(photo.id)}"
        ${row.photos?.some(ref=>ref.fileId===photo.id&&(photo.version??1)===ref.version)?'checked':''}>${esc(photo.caption||photo.name)}</label>`).join('')}</div>`
        :'<p class="aidb-muted aidb-small">此案件尚未上傳完工照片。</p>'}
    </fieldset>
    <p class="aidb-dialog-error" role="alert"></p><div class="aidb-actions">
      ${record?'<button type="button" class="btn btn-danger" data-remove-cost>刪除案例</button>':''}
      <button type="button" class="btn" data-dismiss-cost>取消</button><button type="submit" class="btn btn-p">儲存案例</button></div>
  </form>`;
  root.append(dialog);
  const form=dialog.querySelector('form'),lines=dialog.querySelector('[data-cost-lines]');
  const alert=dialog.querySelector('[role=alert]');
  const imported=new WeakMap();
  let pending=false,saved=false;
  function addLine(line={}){
    const node=document.createElement('fieldset');
    node.className='aidb-cost-field';
    const locked=line.source?.runId&&line.source?.excerpt&&pricingFiles.some(file=>file.id===line.source.fileId&&
      (file.version??1)===line.source.version);
    const lockedField=key=>locked&&line.verifiedFields.includes(key);
    node.innerHTML=`<legend>工項</legend><div class="aidb-form-grid">
      <label>類型<select name="kind" ${locked?'disabled':''}>${options(LINE_TYPES,line.kind??'quote')}</select></label>
      <label>計價範圍<select name="allocation">${options({dedicated:'電視牆專屬',shared:'涵蓋其他區域，無法獨立計價'},line.allocation??'dedicated')}</select></label>
      ${input('name','品名',line.name,180,lockedField('name')?'readonly':'')}
      ${input('specification','規格',line.specification,500)}
      ${amount('quantity','數量',line.quantity,lockedField('quantity'))}
      ${input('unit','單位',line.unit,30,lockedField('unit')?'readonly':'')}
      ${amount('unitPrice','單價（新台幣）',line.unitPrice,lockedField('unitPrice'))}
      ${amount('amount','金額（新台幣）',line.amount,lockedField('amount'))}
      </div>${sourceEditor(line.source,pricingFiles,locked)}<button type="button" class="btn btn-sm" data-remove-line>移除此工項</button>`;
    if(locked)imported.set(node,line);
    node.querySelector('[data-remove-line]').onclick=()=>node.remove();
    lines.append(node);
  }
  (row.lines??[]).forEach(addLine);
  const value=(element,name)=>element.querySelector(`[name="${name}"]`)?.value??'';
  function source(element,locked){
    const main=element.querySelector('[data-cost-source]');
    const note=value(main,'sourceNote');
    return locked?{...locked,note}:{fileId:value(main,'fileId'),page:value(main,'page'),note};
  }
  function fields(){
    const data=new FormData(form);
    return {...Object.fromEntries(data),materials:data.getAll('materials'),features:data.getAll('features'),confirmed:data.has('confirmed'),
      lines:[...lines.children].map(node=>({...Object.fromEntries(
        ['kind','allocation','name','specification','quantity','unit','unitPrice','amount'].map(key=>[key,value(node,key)])),
        source:source(node,imported.get(node)?.source),verifiedFields:imported.get(node)?.verifiedFields})),
      finalSource:source(dialog.querySelector('[data-final-source]')),drawing:{fileId:data.get('drawing')},
      drawingPages:String(data.get('drawingPages')??'').split(/[、，,\s]+/u).filter(Boolean),photoIds:data.getAll('photo')};
  }
  const updatePrice=()=>{
    const hidden=['unknown','shared'].includes(value(form,'priceType'));
    for(const node of form.querySelectorAll('[data-final-input],[data-final-tax],[data-final-source]'))node.hidden=hidden;
  };
  form.elements.priceType.onchange=updatePrice;
  updatePrice();
  dialog.querySelector('[data-add-cost]').onclick=()=>addLine();
  dialog.querySelector('[data-load-cost]')?.addEventListener('click',async event=>{
    const button=event.currentTarget,panel=dialog.querySelector('[data-cost-options]');
    button.disabled=true;
    panel.textContent='讀取中…';
    try{
      const candidates=verifiedCostOptions(await loadOptions(),files);
      if(!dialog.open||!canManage())return;
      if(!candidates.length){panel.textContent='目前沒有可帶入的已驗證工項，可依原始報價手動新增。';return;}
      panel.innerHTML=`<label>從已驗證工項選取<select>${candidates.map((item,index)=>option(String(index),
        `${item.name} · 第 ${item.source.page} 頁${item.amount==null?'':' · '+money(item.amount)}`)).join('')}</select></label>
        <button type="button" class="btn btn-sm">加入選取工項</button>`;
      panel.querySelector('button').onclick=()=>{
        const item=candidates[Number(panel.querySelector('select').value)];
        if([...lines.children].some(node=>{
          const existing=imported.get(node);
          return existing?.source.fileId===item.source.fileId&&existing.source.page===item.source.page&&existing.source.excerpt===item.source.excerpt;
        })){alert.textContent='這筆已驗證工項已加入。';return;}
        alert.textContent='';addLine(item);
      };
    }catch{panel.textContent='無法讀取既有驗證結果，可依原始報價手動新增。';}
    finally{button.disabled=false;}
  });
  async function submit(operation){
    if(pending||!canManage())return;
    pending=true;form.querySelector('[type=submit]').disabled=true;alert.textContent='';
    try{await operation();saved=true;dialog.close();}
    catch(error){alert.textContent=['permission-denied','aidb/permission-denied'].includes(error?.code)
      ?'目前帳號無成本案例寫入權限，資料未儲存。':error.message||'無法儲存成本案例。';}
    finally{pending=false;form.querySelector('[type=submit]').disabled=false;}
  }
  form.onsubmit=event=>{event.preventDefault();void submit(()=>save(fields()));};
  dialog.querySelector('[data-remove-cost]')?.addEventListener('click',()=>{
    if(!pending&&confirm('確定刪除這筆電視牆成本案例？'))void submit(remove);
  });
  dialog.oncancel=event=>{if(pending)event.preventDefault();};
  dialog.querySelector('[data-dismiss-cost]').onclick=()=>{if(!pending)dialog.close();};
  dialog.onclose=()=>{dialog.remove();afterClose(saved);};
  dialog.showModal();
}
