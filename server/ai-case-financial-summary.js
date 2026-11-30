import {financialCell} from './ai-case-evidence-table.js';

const money=new Intl.NumberFormat('zh-TW',{maximumFractionDigits:8});
export const financialLabels={
  settlement:'完工實際結算（案件基本資料）',quotedTotal:'正式報價總額',changeNet:'追加減淨額',
  invoiceTotal:'本次請款總計',balanceDue:'請款單尾款',
};
const printedLabels={
  changeNet:/^(?:本裝修工程追加減|追加減淨額|追加減合計|變更淨額)$/u,
  invoiceTotal:/^本次請款總計$/u,
  balanceDue:/^(?:第[一二三四五六七八九十\d]+期)?尾款(?:約)?$/u,
};

export function readFinancialAmounts(rows,normalize,kind,page,{currency,invoice,quoteCover,lastPage,adjustment}){
  const result=[];
  if(currency!=='TWD')return result;
  function add(key,cell,lines){
    const parsed=financialCell(cell.text,normalize,currency);
    if(parsed?.currency!=='TWD')return;
    result.push({key,value:Number(parsed.value),page,quote:lines.map(line=>line.map(({text})=>text).join(' ')).join('\n')});
  }
  const numericCells=(row,label)=>row.filter(cell=>cell.x>=label.end&&/\$/u.test(normalize(cell.text))&&
    financialCell(cell.text,normalize,currency));
  for(const row of rows){
    if(kind==='change'&&invoice){
      for(const [key,pattern] of Object.entries(printedLabels)){
        const label=row.find(cell=>pattern.test(normalize(cell.text)));
        const amounts=label?numericCells(row,label):[];
        if(amounts.length===1)add(key,amounts[0],[row]);
      }
    }
    const footer=kind==='quote'&&quoteCover&&page===1?'quotedTotal'
      :kind==='change'&&adjustment&&lastPage?'changeNet':null;
    if(!footer)continue;
    const label=row.find(cell=>normalize(cell.text)==='以上合計');
    if(!label)continue;
    // A footer in this format spans the amount and Chinese-currency lines.
    const neighbors=rows.filter(line=>Math.abs(line[0].y-label.y)<=20&&
      line.some(cell=>/^(?:nt|新臺幣|新台幣)$/u.test(normalize(cell.text))));
    const matches=[...new Set([row,...neighbors])].flatMap(line=>numericCells(line,label).map(cell=>({line,cell})));
    if(matches.length===1&&neighbors.length)add(footer,matches[0].cell,
      [...new Set([row,...neighbors,matches[0].line])].sort((a,b)=>b[0].y-a[0].y));
  }
  return result;
}

export function documentFinancials(documents){
  const fields={},conflicts=new Set();
  for(const source of ['quote','change']){
    const document=documents.get(source);
    for(const key of Object.keys(financialLabels)){
      const candidates=document?.financialAmounts?.filter(row=>row.key===key)??[];
      const amount=key==='changeNet'?candidates.at(-1):candidates[0];
      if(!amount)continue;
      if(candidates.some(row=>row.value!==amount.value)){conflicts.add(key);continue;}
      const ref={source,page:amount.page,sourceId:document.fileId,sourceName:document.name};
      fields[key]={...amount,ref};
    }
  }
  return {fields,conflicts};
}

export function financialSummary(documents,basic,normalizeNumber){
  const original=typeof basic?.amount==='string'||typeof basic?.amount==='number'?normalizeNumber(String(basic.amount)):null;
  const {fields:confirmed,conflicts}=documentFinancials(documents);
  if(original!==null&&Number(original)>=0)confirmed.settlement={key:'settlement',value:Number(original),quote:String(basic.amount),
    ref:{source:'basic',page:null,sourceId:'basic'}};
  const point=row=>({text:financialLabels[row.key]+' '+money.format(row.value)+' 元',
    claim:{kind:row.key,value:row.value,unit:'TWD'},verificationStatus:'verified',referenceEligible:true,
    citations:[row.ref],evidence:[{...row.ref,quote:row.quote}]});
  const {settlement,quotedTotal,changeNet,balanceDue,invoiceTotal}=confirmed;
  const costs=[settlement,quotedTotal,changeNet,invoiceTotal].filter(Boolean).map(point);
  // Compare separate snapshots using integer amounts. This flags a review, not
  // a conclusion that a duplicate charge exists.
  const values=[settlement,quotedTotal,changeNet,balanceDue,invoiceTotal];
  if(!values.every(row=>Number.isSafeInteger(row?.value))||balanceDue.value<=0||
    quotedTotal.value+changeNet.value+balanceDue.value!==settlement.value||
    balanceDue.value+changeNet.value!==invoiceTotal.value)return {costs,issue:null,conflicts};
  const issue={category:'review',verificationStatus:'needs_review',referenceEligible:false,
    text:`案件基本資料記錄的結算與正式報價加追加減相差 ${money.format(balanceDue.value)} 元，與請款單尾款相同。請核對結算定義及尾款是否已包含在正式報價內。`,
    citations:values.map(row=>row.ref),evidence:values.map(({ref,quote})=>({...ref,quote}))};
  return {costs,issue,conflicts};
}
