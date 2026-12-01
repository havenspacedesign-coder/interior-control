import {verifiedKnowledgeItems} from './summary-format.js';

export const DESIGN_COST_KIND='design_cost_case';
export const MATERIALS=['木作','木皮','系統板','人造石','石英石','薄板','塗料','其他'];
export const FEATURES=['平面','圓弧','線板','層板','燈帶','特殊收邊','其他'];
export const PRICE_TYPES={unknown:'尚未確認',shared:'無法獨立計價',quote:'正式報價',adjusted:'確認後報價（含有效追加減）',settled:'分項實際結算'};
export const LINE_TYPES={quote:'報價工項',change:'追加減',special:'特殊施工費用'};
export const TAX_TYPES={unknown:'未確認',included:'含稅',excluded:'未稅'};
const SAFE_ID=/^[a-zA-Z0-9_-]{1,120}$/u;
const ROW_FIELDS=['name','quantity','unit','unitPrice','amount'];
const CLAIM_FIELDS={work:'name',quantity:'quantity',unit:'unit',unitPrice:'unitPrice',amount:'amount'};
const text=(value,max=500)=>typeof value==='string'?value.trim().slice(0,max):'';
const tags=(values,choices)=>Array.isArray(values)?choices.filter(value=>values.includes(value)):[];
const inputNumber=(value,label,signed=false)=>{
  if(value==null||String(value).trim()==='')return null;
  if(!/^-?\d+(?:\.\d+)?$/u.test(String(value).trim()))throw Error(label+'須為有效數字。');
  const number=Number(value);
  if(!Number.isFinite(number)||Math.abs(number)>Number.MAX_SAFE_INTEGER||!signed&&number<0)throw Error(label+'超出可用範圍。');
  return number;
};
const pageNumber=value=>{
  const page=inputNumber(value,'PDF 頁碼');
  if(page!==null&&(!Number.isSafeInteger(page)||page<1))throw Error('PDF 頁碼須從 1 開始。');
  return page;
};
const version=file=>file.version??1;

function fileSource(input,files,kinds){
  if(!input?.fileId)return null;
  const file=files.find(row=>row.id===input.fileId&&kinds.includes(row.kind));
  if(!file||input.version!=null&&input.version!==version(file))throw Error('來源檔案已替換或移除。請重新選擇來源。');
  return {fileId:file.id,version:version(file),kind:file.kind,name:file.name};
}

function priceSource(input,files,kinds){
  const file=fileSource(input,files,kinds);
  const page=pageNumber(input?.page);
  const note=text(input?.note,800);
  if(!file){
    if(page!==null)throw Error('請先選擇頁碼對應的 PDF。');
    return note?{kind:'other',note}:null;
  }
  const excerpt=text(input.excerpt,1600);
  const runId=typeof input.runId==='string'&&SAFE_ID.test(input.runId)?input.runId:null;
  return {...file,page,note,...(excerpt&&runId&&page?{excerpt,runId,
    ...(typeof input.sha256==='string'&&/^[a-f\d]{64}$/u.test(input.sha256)?{sha256:input.sha256}:{})}:{})};
}

const hasPriceProof=source=>source?.kind==='other'?Boolean(source.note):Boolean(source?.page&&(source.note||source.excerpt));

function costLine(input,files,confirmed){
  const name=text(input.name,180);
  if(!name)throw Error('請填寫所有已加入的工項品名，或移除空白列。');
  const kind=input.kind;
  if(!Object.hasOwn(LINE_TYPES,kind))throw Error('工項類型無效。');
  const source=priceSource(input.source,files,kind==='quote'?['quote']:kind==='change'?['change']:['quote','change']);
  const amount=inputNumber(input.amount,'工項金額',kind==='change');
  const unitPrice=inputNumber(input.unitPrice,'工項單價',kind==='change');
  if(confirmed&&(amount!==null||unitPrice!==null)&&!hasPriceProof(source))throw Error('請提供有價格之工項的 PDF 頁碼及核對說明，或填寫其他來源。');
  return {kind,name,specification:text(input.specification),quantity:inputNumber(input.quantity,'工項數量'),
    unit:text(input.unit,30),unitPrice,amount,allocation:input.allocation==='shared'?'shared':'dedicated',
    source,verifiedFields:source?.runId&&Array.isArray(input.verifiedFields)?ROW_FIELDS.filter(key=>input.verifiedFields.includes(key)):[]};
}

export function applyDesignCost(state,command,project,user,now){
  if(user.role!=='manager')throw Object.assign(Error('只有管理員可以管理設計成本案例。'),{code:'aidb/permission-denied'});
  const p=command.payload,rows=state.designCosts;
  if(typeof p.costId!=='string'||!SAFE_ID.test(p.costId))throw Error('成本案例編號無效。');
  const index=rows.findIndex(row=>row.id===p.costId),old=rows[index];
  if(old&&(old.kind!==DESIGN_COST_KIND||old.caseId!==project.id))throw Error('找不到此案件的成本案例。');
  if((old?.updatedAt??null)!==(p.expectedUpdatedAt??null))throw Error('成本案例已被修改，請重新載入後再試。');
  if(command.type==='designCost.delete'){
    if(!old)throw Error('找不到此案件的成本案例。');
    rows.splice(index,1);
    return;
  }
  const data=p.fields,confirmed=data.confirmed===true;
  const location=text(data.location,140),included=text(data.included,800),excluded=text(data.excluded,800);
  const materials=tags(data.materials,MATERIALS),features=tags(data.features,FEATURES);
  if(!location)throw Error('請填寫電視牆的位置或範圍。');
  if(!Array.isArray(data.lines)||data.lines.length>40)throw Error('每筆成本案例最多可記錄 40 個工項。');
  const files=state.files.filter(file=>file.caseId===project.id);
  const lines=data.lines.map(row=>costLine(row,files,confirmed));
  const priceType=data.priceType;
  if(!Object.hasOwn(PRICE_TYPES,priceType))throw Error('請選擇價格類型。');
  const comparable=!['unknown','shared'].includes(priceType);
  const finalCost=comparable?inputNumber(data.finalCost,'可確認成本'):null;
  const finalSource=comparable?priceSource(data.finalSource,files,['quote','change']):null;
  if(confirmed&&(!materials.length||!features.length||!included||!excluded))throw Error('確認前請填寫主要材料、造型，以及包含與不包含的施工範圍。');
  if(confirmed&&priceType==='unknown')throw Error('確認前請填寫有依據的成本，或選擇「無法獨立計價」。');
  if(confirmed&&comparable&&(finalCost===null||!hasPriceProof(finalSource)))throw Error('請填寫可獨立核對的金額與來源。');
  const tax=Object.hasOwn(TAX_TYPES,data.tax)?data.tax:'unknown';
  const drawing=fileSource(data.drawing,files,['drawing']);
  const pages=[...new Set((data.drawingPages??[]).map(pageNumber).filter(page=>page!==null))].sort((a,b)=>a-b);
  if(pages.length&&!drawing||pages.length>30)throw Error('請選擇施工圖，最多可填寫 30 個對應頁碼。');
  const photos=[...new Set(data.photoIds??[])].map(fileId=>fileSource({fileId},files,['photo'])).filter(Boolean);
  const row={id:p.costId,kind:DESIGN_COST_KIND,schemaVersion:1,caseId:project.id,scope:'case',component:'tv_wall',
    location,materials,features,materialNotes:text(data.materialNotes),included,excluded,lines,
    projectBudget:inputNumber(data.projectBudget,'該案原工程預算'),
    priceType,finalCost,currency:'TWD',tax,finalSource,drawing:drawing?{...drawing,pages}:null,photos,
    specialReason:text(data.specialReason,800),note:text(data.note,800),
    confirmation:confirmed?'confirmed':'draft',referenceEligible:confirmed&&comparable,
    createdAt:old?.createdAt??now,createdBy:old?.createdBy??user.uid,updatedAt:now,updatedBy:user.uid};
  if(old)rows[index]=row;
  else rows.push(row);
}

export function costSourcesCurrent(row,files){
  const refs=[row.drawing,row.finalSource,...row.photos,...row.lines.map(line=>line.source)].filter(ref=>ref?.fileId);
  return refs.every(ref=>files.some(file=>file.caseId===row.caseId&&file.id===ref.fileId&&file.kind===ref.kind&&version(file)===ref.version));
}

export function flagStaleDesignCosts(state,caseId){
  for(const row of state.designCosts){
    if(row.kind===DESIGN_COST_KIND&&row.caseId===caseId&&row.referenceEligible&&!costSourcesCurrent(row,state.files))row.referenceEligible=false;
  }
}

// Only structured claims from the published run qualify. Group by exact source row, never by item name alone.
export function verifiedCostOptions(report,files){
  if(!report?.runId||report.runId!==report.knowledgeSave?.publication?.trustedRunId)return [];
  const grouped=new Map();
  for(const kind of ['quote','change']){
    const section=kind==='quote'?'work':'changes';
    for(const row of verifiedKnowledgeItems(report.sections?.[section],report.evidencePolicyVersion)){
      const claim=row.claim;
      const field=kind==='quote'&&Object.hasOwn(CLAIM_FIELDS,claim?.kind)?CLAIM_FIELDS[claim.kind]:null;
      if(kind==='quote'&&!field||kind==='change'&&(!['addition','deduction','neutral'].includes(row.direction)||row.currency!=='TWD'||!Number.isFinite(row.amount)))continue;
      const proof=row.evidence?.find(entry=>entry.source===kind&&typeof entry.quote==='string'&&entry.quote.trim()&&
        Number.isSafeInteger(entry.page)&&entry.page>0&&row.citations.some(ref=>ref.source===kind&&ref.sourceId===entry.sourceId&&ref.page===entry.page));
      const saved=proof&&report.sources?.find(file=>file.kind===kind&&file.fileId===proof.sourceId);
      const file=saved&&files.find(file=>file.id===saved.fileId&&file.kind===kind);
      if(!file||!Number.isSafeInteger(proof.page)||proof.quote.length>1600)continue;
      const name=text(kind==='change'?row.item:field==='name'?claim.value:claim.subject,180);
      if(!name)continue;
      const key=JSON.stringify([kind,file.id,proof.page,proof.quote,name]);
      const entry=grouped.get(key)??{kind,name,allocation:'dedicated',verifiedFields:['name'],
        source:{fileId:file.id,version:version(file),kind,name:file.name,page:proof.page,excerpt:proof.quote,
          runId:report.runId,sha256:saved.sha256??null}};
      const values=kind==='change'?{amount:row.amount}:{[field]:claim.value,
        ...(field==='quantity'&&claim.unit?{unit:claim.unit}:{})};
      for(const [key,value] of Object.entries(values)){
        if(['amount','unitPrice','quantity'].includes(key)?Number.isFinite(value):typeof value==='string'&&value.trim()){
          entry[key]=value;
          if(!entry.verifiedFields.includes(key))entry.verifiedFields.push(key);
        }
      }
      grouped.set(key,entry);
    }
  }
  return [...grouped.values()];
}
