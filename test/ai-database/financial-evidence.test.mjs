import assert from 'node:assert/strict';
import {test} from 'node:test';
import {inspectPdfEvidence} from '../../server/ai-case-evidence.js';
import {readKnowledge} from '../../server/ai-case-knowledge-fields.js';
import {readSummary,plainSummary} from '../../server/ai-case-summary.js';
import {renderAnalysisResult} from '../../app/features/ai-database/analysis-client.js';
import {renderAnalysisDiagnostics} from '../../app/features/ai-database/analysis-diagnostics.js';

// Synthetic figures and model numbers for the public regression fixtures.
const sources=['quote','change'].map(kind=>({kind,fileId:kind,label:kind,name:kind+'.pdf'}));
const empty={overview:[],costs:[],work:[],materials:[],drawings:[],issues:[],changes:[]};
const row=(y,...cells)=>cells.map(([str,x],i)=>({str,transform:[1,0,0,1,x,y],width:str.length*4,hasEOL:i===cells.length-1}));
const headers=row(700,['項目',18],['名',110],['稱',132],['數量',248],['單位',285],['單 價',333],['總 價',410],['備 註',470]);
const english=row(686,['ITEM',18],['DESCRIPTION',108],['QUANTITY',248],['UNIT',285],
  ['UNIT',333],['PRICE',352],['AMOUNT',410],['REMARKS',470]);
const old='03 浴室沖洗器 2 組 -$870 -$1,740 BETA.R2075Q';
const next='03 浴室沖洗器 2 組 $1,525 $3,050 DEMO&CO-NX-4162';
const cancelled='04 舊配件 1 組 $300 $0 作廢';
const visual='05 樣品架 1 組 $500 $500 B款';
const wrapped='08 廚下專用迴路\n1 口 $5,600 $5,600 示範電線\n含保護';
const detail=(y,code,name,quantity,unit,price,total,remarks)=>row(y,[code,18],[name,58],[quantity,248],[unit,285],
  [price,326],[total,401],[remarks,470]);
const table=[...headers,...english,...row(669,['D',18],['衛浴設備工程',58]),
  ...detail(650,'03','浴室沖洗器','2','組','-$870','-$1,740','BETA.R2075Q'),
  ...detail(630,'03','浴室沖洗器','2','組','$1,525','$3,050','DEMO&CO-NX-4162'),
  ...detail(610,'04','舊配件','1','組','$300','$0','作廢'),
  ...detail(590,'05','樣品架','1','組','$500','$500','B款'),
  ...row(565,['08',18],['廚下專用迴路',58]),
  ...row(554,['1',248],['口',285],['$5,600',326],['$5,600',401],['示範電線',470]),
  ...row(542,['含保護',470]),
];
const pdfPages={
  quote:[[
    ...row(765,['裝修工程估價單總表',230]),...headers,...english,
    ...detail(650,'06','木作工程','1','式','$751,020','$751,020','安裝'),
    ...row(380,['NT',310],['$3,310,400',410]),...row(371,['以上合計',110]),...row(362,['新台幣',310]),
  ]],
  change:[[
    ...row(765,['裝修工程請款單',230]),...headers,...english,
    ...row(640,['第三期尾款約',58],['$331,040',401]),
    ...row(610,['C',18],['本裝修工程追加減',58],['1',248],['式',285],['$72,180',401]),
    ...row(580,['D',18],['本次請款總計',58],['1',248],['式',285],['$403,220',401]),
    ...row(362,['新台幣',310]),
  ],[...row(765,['裝修工程追加減單',230]),...table],[...row(700,['工程追加合計',58],['$3,050',401]),
    ...row(380,['NT',310],['$72,180',410]),...row(371,['以上合計',110]),...row(362,['新台幣',310])]],
};
const pdfBytes=new Map([['quote',Buffer.from([1])],['change',Buffer.from([2])]]);
const cite=(source,page)=>({source,page});
const change=(item,quote,value,direction,extra={})=>({item,originalItem:item,direction,
  evidence:{source:'change',page:2,quote,value,unit:'TWD'},...extra});
const index=(output,pagesBySource=pdfPages)=>inspectPdfEvidence(pdfBytes,output,sources,async()=>({
  getDocument({data}){
    const pages=data[0]===1?pagesBySource.quote:pagesBySource.change;
    return {promise:Promise.resolve({numPages:pages.length,async getPage(page){
      return {getTextContent:async()=>({items:pages[page-1]}),
        getAnnotations:async()=>pages===pdfPages.change&&page===2?[{subtype:'StrikeOut',rect:[58,590,87,595]}]:[]};
    }}),destroy:async()=>{}};
  },
}));

test('source amounts stay separate and the duplicated-tail-payment suspicion stays pending',async()=>{
  const wrong='三千七百一十三萬六千二百元';
  const data={...empty,costs:[{text:wrong,claim:{kind:'settlement',subject:null,quote:null,value:'37136200',unit:'TWD'},
    citations:[cite('basic',null)]}]};
  const documents=await index(data);
  const basic={amount:'3,713,620'};
  const summary=readSummary(data,documents,[],null,()=>{},basic);
  assert.deepEqual(summary.costs.filter(row=>row.referenceEligible).map(row=>[row.claim.kind,row.claim.value]),[
    ['settlement',3713620],['quotedTotal',3310400],['changeNet',72180],['invoiceTotal',403220],
  ]);
  assert.equal(summary.costs.at(-1).summaryText,wrong);
  assert.doesNotMatch(summary.costs.at(-1).text,new RegExp(wrong));
  assert.doesNotMatch(plainSummary(summary,sources,[]),new RegExp(wrong));
  assert.doesNotMatch(renderAnalysisResult({sections:summary,sources,missing:[],evidencePolicyVersion:1}),new RegExp(wrong));
  const history={...summary,costs:[{...summary.costs.at(-1),text:wrong}]};
  assert.doesNotMatch(renderAnalysisResult({sections:history,sources,missing:[],evidencePolicyVersion:1}),new RegExp(wrong));
  assert.equal(summary.issues[0].referenceEligible,false);
  assert.match(summary.issues[0].text,/331,040/);
  assert.equal(basic.amount,'3,713,620');
  assert.deepEqual(readSummary(data,documents,[],null,()=>{},{amount:'3,382,580'}).issues,[]);
  const knowledge=readKnowledge({},documents);
  assert.equal(knowledge.changeNet.amount,72180);
  assert.equal(knowledge.changeNet.citations[0].page,3);
  assert.equal(knowledge.quotedTotal.amount,3310400);
  const file=documents.files.find(file=>file.source==='change');
  assert.deepEqual([file.processedPages,file.extractedPages,file.requestedPages],[[1,2,3],[1,2,3],[]]);
});

test('native signed rows pair replacements, keep cancelled rows out of paid amounts and route visual uncertainty to the page',async()=>{
  const candidates=[change('浴室沖洗器',old,'-1740','deduction'),change('浴室沖洗器',next,'3050','addition'),
    change('舊配件',cancelled,null,'cancelled'),change('樣品架',visual,'500','addition')];
  const data={...empty,changes:candidates};
  const documents=await index(data);
  const sections=readSummary(data,documents);
  assert.deepEqual(sections.changes.map(row=>[row.direction,row.amount,row.verificationStatus]),[
    ['deduction',-1740,'verified'],['addition',3050,'verified'],['cancelled',null,'verified'],['addition',null,'needs_review'],
  ]);
  assert.equal(sections.changes[0].replacementEvidence.quote,next);
  assert.equal(sections.changes[1].replacementEvidence.quote,old);
  const file=documents.files.find(file=>file.source==='change');
  const diagnostic=renderAnalysisDiagnostics({runId:'test',openAI:{state:'completed'},json:{state:'parsed'},
    pdf:[{...file,verifiedPages:[1,2]}],validation:[{group:'summary',section:'changes',item:4,reason:'PDF_VISUAL_REVIEW',
      citations:sections.changes[3].citationChecks}]});
  assert.match(diagnostic,/已處理 3 頁｜有原文 3 頁｜AI 引用 1 頁｜原文驗證成功 2 頁/);
  assert.match(diagnostic,/data-id="change" data-page="2"/);
  for(const bad of [change('浴室沖洗器',next,'1525','addition'),change('浴室沖洗器',next,'3050','deduction'),
    change('浴室沖洗器',next,'3050','addition',{visualDependent:true}),
    {...candidates[1],evidence:{...candidates[1].evidence,page:3}}]){
    const [result]=readSummary({...empty,changes:[bad]},documents).changes;
    assert.equal(result.referenceEligible,false);
  }
});

test('wrapped primary cells and notes keep quantity, unit, unit price and total tied to the same item',async()=>{
  const point=(kind,value,unit)=>({text:'AI draft',citations:[cite('change',2)],
    claim:{kind,value,unit,subject:'廚下專用迴路',quote:wrapped}});
  const data={...empty,work:[point('quantity','1','口'),point('unit','口',null),point('unitPrice','5600','TWD'),
    point('amount','5600','TWD'),point('unit','組',null)]};
  const documents=await index(data);
  const summary=readSummary(data,documents);
  assert.deepEqual(summary.work.map(row=>row.referenceEligible),[true,true,true,true,false]);
  assert.equal(summary.work[0].evidence[0].quote,wrapped);
  const broken={...data,work:[{...point('amount','5600','TWD'),claim:{...point('amount','5600','TWD').claim,
    quote:wrapped.replace('08 廚下專用迴路','08 浴室沖洗器')}}]};
  assert.equal(readSummary(broken,documents).work[0].referenceEligible,false);
});

test('a payment line cannot become an adjustment and contradictory document totals cannot be published',async()=>{
  const payment={item:'本次請款總計',direction:'addition',
    evidence:{source:'change',page:1,quote:'D 本次請款總計 1 式 $403,220',value:'403220',unit:'TWD'}};
  const data={...empty,changes:[payment]};
  const changePages=pdfPages.change.map((page,index)=>index===2
    ?page.map(cell=>cell.str==='$72,180'?{...cell,str:'$73,180'}:cell):page);
  const documents=await index(data,{...pdfPages,change:changePages});
  const sections=readSummary(data,documents,[],null,()=>{},{amount:'3713620'});
  assert.equal(sections.changes[0].referenceEligible,false);
  assert.equal(sections.costs.some(row=>row.claim?.kind==='changeNet'),false);
  assert.equal(sections.costs.at(-1).verificationReason,'PDF_FINANCIAL_TOTAL_CONFLICT');
  assert.equal(readKnowledge({},documents).changeNet,null);
  assert.deepEqual(sections.issues,[]);
});
