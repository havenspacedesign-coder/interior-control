const headerNames=[
  ['index',/^(?:項次|編號|no\.?|#)$/u],
  ['item',/^(?:品名|名稱|工項|工程項目|項目|item)$/u],
  ['description',/^(?:說明|備註|規格|內容|description|specification|remarks)$/u],
  ['quantity',/^(?:數量|quantity|qty)$/u],
  ['unit',/^(?:單位|unit)$/u],
  ['unitPrice',/^(?:單價|unit price)(?: ?\((?:nt\$|twd|新臺幣|新台幣|元)\))?$/u],
  ['amount',/^(?:金額|總價|小計|複價|合價|amount|subtotal)(?: ?\((?:nt\$|twd|新臺幣|新台幣|元)\))?$/u],
];
const decimal=/^[+-]?\d+(?:\.\d+)?$/u;
const twd=/nt\$|\btwd\b|新臺幣|新台幣|(?:^|\()元(?:\)|$)/u;
const inactive=/(?:^|[\s(【])(?:取消(?:施作)?|作廢|不施作|未採用|cancelled|voided)(?=$|[\s)】。])/u;
const sectionCode=/^[a-z]$/u;
const splitHeaders=new Set(['項目','名稱','品名','數量','單位','單價','總價','備註','unit price']);

function headerCells(cells,normalize){
  return cells.reduce((result,cell)=>{
    const previous=result.at(-1);
    const combined=previous&&normalize(previous.text+' '+cell.text);
    if(splitHeaders.has(combined)&&cell.x-previous.end<=35){
      result[result.length-1]={...previous,text:previous.text+' '+cell.text,end:cell.end};
    }else result.push(cell);
    return result;
  },[]);
}

export function financialCell(value,normalize,documentCurrency){
  const text=normalize(value);
  const match=text.match(/^([+-]?)(nt\$|twd|新臺幣|新台幣|\$)?\s*([+-]?\d+(?:\.\d+)?)\s*(元)?$/u);
  if(!match||match[1]&&/^[+-]/u.test(match[3])||!Number.isFinite(Number(match[1]+match[3]))||
    Math.abs(Number(match[1]+match[3]))>Number.MAX_SAFE_INTEGER)return null;
  return {value:match[1]+match[3],currency:match[2]&&match[2]!=='$'||match[4]?'TWD':documentCurrency};
}

export function readEvidenceTableRows(rows,normalize,{currency=null,adjustment=false,invoice=false}={}){
  let columns=null,previous=null,pending=null,section=null;
  const records=[];
  for(const cells of rows){
    const headerParts=headerCells(cells,normalize);
    const labels=headerParts.map(cell=>normalize(cell.text));
    const bilingual=labels.includes('item')&&labels.includes('description')&&labels.includes('remarks');
    const named=labels.includes('名稱')||labels.includes('品名');
    const header=headerParts.map((cell,index)=>{
      const label=labels[index];
      const field=named&&label==='項目'||bilingual&&label==='item'?'index'
        :bilingual&&label==='description'?'item':named&&label==='工項'?'section'
        :headerNames.find(([,pattern])=>pattern.test(label))?.[0];
      return {...cell,field};
    });
    const fields=new Set(header.map(({field})=>field));
    if(!fields.has(undefined)&&fields.size===header.length&&
      ['item','quantity','unit','unitPrice','amount'].every(field=>fields.has(field))){
      columns=header;
      previous=null;
      pending=null;
      continue;
    }
    if(!columns)continue;
    const mapped=new Map();
    const firstName=columns.findIndex(column=>column.field==='item');
    for(const cell of cells){
      const code=firstName>0&&columns[0].field==='index'&&/^[a-z0-9一二三四五六七八九十]+$/u.test(normalize(cell.text));
      const leftOfName=firstName===1&&!code&&cell.x>columns[0].end&&cell.x<columns[firstName].x;
      let index=leftOfName?firstName:columns.findLastIndex(column=>column.x<=cell.x+3);
      const next=columns[index+1];
      if(next&&['quantity','unitPrice','amount'].includes(next.field)&&cell.x<next.x&&cell.end>=next.x-3&&
        financialCell(cell.text,normalize,null))index++;
      const field=columns[index]?.field;
      if(!field||cell.end>(columns[index+1]?.x??Infinity)+3){mapped.clear();break;}
      mapped.set(field,[...(mapped.get(field)??[]),cell.text]);
    }
    const values=Object.fromEntries([...mapped].map(([key,text])=>[key,text.join(' ')]));
    const y=cells[0].y;
    const rowQuote=cells.map(({text})=>text).join(' ');
    if(values.index&&sectionCode.test(normalize(values.index))&&values.item&&!values.quantity){
      section=normalize(values.index)+' '+normalize(values.item);
      previous=null;
      pending=null;
      continue;
    }
    if(previous&&mapped.size===1&&values.description&&previous.y-y<=18){
      previous.description=[previous.description,values.description].filter(Boolean).join(' ');
      previous.quote+='\n'+values.description;
      previous.cancelled||=inactive.test(normalize(values.description));
      previous.y=y;
      continue;
    }
    if(pending&&!values.item&&!values.index&&values.quantity&&pending.y-y<=14){
      Object.assign(values,pending.values);
    }else{
      pending=null;
    }
    const quantity=normalize(values.quantity??'');
    const amountHeader=columns.find(({field})=>field==='amount').text;
    const currencyHint=twd.test(normalize(amountHeader))?'TWD':currency;
    const price=financialCell(values.unitPrice??'',normalize,currencyHint);
    const amount=financialCell(values.amount??'',normalize,currencyHint);
    if(!values.item||!values.unit||!decimal.test(quantity)||!price||!amount){
      pending=values.index&&values.item&&mapped.size===2&&/^\d+$/u.test(normalize(values.index))
        ?{values,y,quote:rowQuote}:null;
      if(fields.has('quantity')&&fields.has('amount'))columns=null;
      previous=null;
      continue;
    }
    const quote=pending?pending.quote+'\n'+rowQuote:rowQuote;
    previous={item:values.item,description:values.description??'',quantity,unit:values.unit,unitPrice:price.value,
      amount:amount.value,currency:amount.currency,code:values.index??null,section:values.section??section,
      cancelled:inactive.test(normalize(quote)),visualReview:Number(amount.value)===0&&Number(price.value)!==0,
      adjustment,invoice,quote,y,mainY:y,mainLines:pending?2:1};
    records.push(previous);
    pending=null;
  }
  return records;
}
