import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initialState,applyCommand} from '../../app/features/ai-database/model.js';
import {costSourcesCurrent,verifiedCostOptions} from '../../app/features/ai-database/design-cost-model.js';
import {EVIDENCE_POLICY_VERSION} from '../../app/features/ai-database/summary-format.js';

const admin={uid:'synthetic-manager',role:'manager',status:'active'};
const first='2026-12-01T01:00:00Z',second='2026-12-01T02:00:00Z';
function sample(){
  const state=initialState();
  state.cases=[{id:'case-a',name:'虛構案件',area:25,amount:1500000,contentRevision:1},{id:'case-b',name:'另一案'}];
  state.files=[
    {id:'quote-a',caseId:'case-a',kind:'quote',name:'範例報價.pdf',version:2},
    {id:'drawing-a',caseId:'case-a',kind:'drawing',name:'範例施工圖.pdf'},
    {id:'photo-a',caseId:'case-a',kind:'photo',name:'範例照片.jpg'},
    {id:'other-photo',caseId:'case-b',kind:'photo',name:'另一張.jpg'},
  ];
  state.knowledge=[{id:'learning-old',caseId:'case-a',kind:'administrator_answer'}];
  return state;
}
const fields={location:'客廳採光面',materials:['木皮'],features:['圓弧'],included:'底板、安裝',excluded:'配線',priceType:'quote',
  confirmed:true,finalCost:'42000',finalSource:{fileId:'quote-a',page:'2',note:'項次 2-3 經確認為電視牆專屬'},
  lines:[{kind:'quote',name:'木皮飾面',quantity:'2.5',unit:'㎡',unitPrice:'8000',amount:'20000',source:{fileId:'quote-a',page:2,note:'項次 2-3'}},
    {kind:'change',name:'圓弧修正',amount:'-1200',source:{note:'已確認變更單第 3 列'}}],
  drawing:{fileId:'drawing-a'},drawingPages:['3','8','3'],photoIds:['photo-a'],projectBudget:'1400000'};
const cmd=(data=fields,additional={})=>({type:'designCost.save',payload:{id:'case-a',costId:'cost-a',fields:data,...additional}});

test('saves one or more case-owned TV wall records without altering facts, sources, or learning',()=>{
  const base=sample();
  let result=applyCommand(base,cmd(),admin,first);
  const row=result.designCosts.at(-1);
  assert.equal(row.component,'tv_wall');
  assert.equal(row.finalCost,42000);
  assert.equal(row.projectBudget,1400000);
  assert.equal(row.lines[1].amount,-1200);
  assert.deepEqual(row.drawing.pages,[3,8]);
  assert.equal(row.photos[0].fileId,'photo-a');
  assert.equal(row.referenceEligible,true);
  assert.deepEqual(result.cases,base.cases);
  assert.deepEqual(result.files,base.files);
  assert.deepEqual(result.knowledge[0],base.knowledge[0]);
  result=applyCommand(result,cmd(fields,{costId:'cost-b'}),admin,second);
  assert.equal(result.designCosts.length,2);
  assert.throws(()=>applyCommand(result,cmd(),admin,second),/已被修改/u);
  assert.throws(()=>applyCommand(base,cmd({...fields,photoIds:['other-photo']}),admin,first),/來源檔案/u);
  assert.throws(()=>applyCommand(result,{type:'designCost.delete',payload:{id:'case-b',costId:'cost-a'}},admin),/找不到/u);
  assert.throws(()=>applyCommand(base,cmd(),{...admin,role:'staff'},first),/權限/u);
});

test('records mixed scope without allocating the source price and excludes drafts from comparison',()=>{
  const shared=applyCommand(sample(),cmd({...fields,priceType:'shared',lines:[{...fields.lines[0],allocation:'shared'}]}),admin,first).designCosts.at(-1);
  assert.equal(shared.priceType,'shared');
  assert.equal(shared.lines[0].amount,20000);
  assert.equal(shared.finalCost,null);
  assert.equal(shared.referenceEligible,false);
  const draft=applyCommand(sample(),cmd({...fields,confirmed:false}),admin,first).designCosts.at(-1);
  assert.equal(draft.referenceEligible,false);
  assert.throws(()=>applyCommand(sample(),cmd({...fields,finalSource:null}),admin,first),/核對的金額與來源/u);
});

test('replacing price evidence revokes comparison eligibility while keeping source history',()=>{
  const before=applyCommand(sample(),cmd(),admin,first);
  const replacement={id:'new-quote',caseId:'case-a',kind:'quote',name:'新版 PDF',storagePath:'new-quote'};
  const next=applyCommand(before,{type:'file.add',payload:{id:'case-a',file:replacement}},admin,second);
  const row=next.designCosts.at(-1);
  assert.equal(costSourcesCurrent(row,next.files),false);
  assert.equal(row.referenceEligible,false);
  assert.equal(row.finalSource.fileId,'quote-a');
  assert.equal(row.updatedAt,first);
});

test('imports only current source rows backed by verified fields from the trusted run',()=>{
  const proof={source:'quote',sourceId:'quote-a',page:2,quote:'木皮飾面 2.5 ㎡ 8000 20000'};
  const verify=(kind,value,options={})=>({verificationStatus:'verified',referenceEligible:true,citations:[proof],evidence:[proof],
    claim:{kind,subject:'木皮飾面',value,unit:kind==='quantity'?'㎡':null},...options});
  const record={runId:'run-a',knowledgeSave:{publication:{trustedRunId:'run-a'}},evidencePolicyVersion:EVIDENCE_POLICY_VERSION,
    sources:[{fileId:'quote-a',kind:'quote'}],sections:{work:[
      verify('quantity',2.5),verify('unitPrice',8000),verify('amount',20000),
      verify('amount',800000,{referenceEligible:false}),
      verify('amount',900000,{evidence:[]}),
    ]}};
  const [row,...others]=verifiedCostOptions(record,sample().files);
  assert.deepEqual(others,[]);
  assert.deepEqual([row.name,row.quantity,row.unit,row.unitPrice,row.amount],['木皮飾面',2.5,'㎡',8000,20000]);
  assert.equal(row.source.page,2);
  assert.equal(row.source.version,2);
  assert.deepEqual(verifiedCostOptions({...record,runId:'old-run'},sample().files),[]);
  assert.deepEqual(verifiedCostOptions(record,[]),[]);
});
