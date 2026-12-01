import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {PDFDocument} from 'pdf-lib';
import handler from '../../api/ai-case-analyze.js';
import {applyCommand,initialState} from '../../app/features/ai-database/model.js';

const manager={uid:'test-manager',role:'manager',status:'active'};
const first='2026-11-30T01:00:00Z',second='2026-11-30T02:00:00Z';
const makeQuestion=(topicKey,originalQuestion,sources=['basic'])=>({topicKey,originalQuestion,sources,category:'design'});
const material=makeQuestion('material-choice','選材時要先考量哪些使用條件？',['quote']);
const command=(type,payload)=>({type,payload:{id:'case-a',...payload}});
const apply=(state,type,payload,at=first)=>applyCommand(state,command(type,payload),manager,at);
const create=(state=initialState(),id='case-a')=>applyCommand(state,{type:'case.create',payload:{id,categoryId:'cases',fields:{name:'虛構案例'}}},manager,first);
const saveAnswer=(state,questionId,answerRevisionId,answer,expectedRevisionId=null,at=second)=>apply(state,'learning.answer',
  {questionId,answerRevisionId,answer,expectedRevisionId},at);

test('batches and individual answers stay isolated by case and preserve versions',()=>{
  let state=create(create(),'case-b');
  state=apply(state,'file.add',{file:{id:'quote-a',caseId:'case-a',kind:'quote',name:'虛構報價.pdf'}});
  state=apply(state,'learning.batch',{sourceRevision:2,previousBatch:0,questions:[material,makeQuestion('layout','配置原因？')],questionIds:['q1','q2']});
  assert.deepEqual(state.questions.map(row=>row.status),['pending','pending']);
  assert.deepEqual(state.questions[0].sourceFiles,[{kind:'quote',id:'quote-a',name:'虛構報價.pdf'}]);
  assert.equal(state.knowledge.length,0);
  assert.throws(()=>apply(state,'learning.batch',{sourceRevision:2,previousBatch:1,questions:[],questionIds:[]}),/回答目前批次/);
  state=saveAnswer(state,'q1','v1','同時考慮耐用及保養');
  assert.deepEqual(state.questions.map(row=>row.status),['answered','pending']);
  assert.equal(state.knowledge[0].scope,'case');
  assert.equal(state.knowledge[0].confirmation,'confirmed');
  assert.equal(state.knowledge[0].sourceAnswerRevisionId,'v1');
  assert.throws(()=>saveAnswer(state,'q1','stale','改寫'),/回答已被修改/);
  assert.throws(()=>applyCommand(state,{type:'learning.answer',payload:{id:'case-b',questionId:'q1'}},manager),/此案件沒有/);
  state=saveAnswer(state,'q1','v2','再確認維修可達性','v1','2026-11-30T03:00:00Z');
  assert.equal(state.questions[0].answeredAt,second);
  assert.equal(state.questions[0].updatedAt,'2026-11-30T03:00:00Z');
  assert.deepEqual(state.answerRevisions.map(row=>row.answer),['同時考慮耐用及保養','再確認維修可達性']);
  state=apply(state,'case.delete',{});
  assert.deepEqual(state.questions,[]);
  assert.deepEqual(state.answerRevisions,[]);
  assert.deepEqual(state.knowledge,[]);
});

test('stale batches and repeats are rejected, and sharing requires confirmation of the current answer',()=>{
  let state=create();
  const question=makeQuestion('wall-finish','牆面如何整理？');
  state=apply(state,'learning.batch',{sourceRevision:1,previousBatch:0,questions:[question],questionIds:['q1']});
  state=saveAnswer(state,'q1','v1','先核對基面乾燥程度');
  assert.throws(()=>apply(state,'learning.batch',{sourceRevision:1,previousBatch:1,questions:[{...question,originalQuestion:'請問怎樣整理牆面？'}],questionIds:['q2']}),/重新產生/);
  assert.throws(()=>apply(state,'learning.batch',{sourceRevision:3,previousBatch:1,questions:[],questionIds:[]}),/案件資料已更新/);
  const share={questionId:'q1',expectedRevisionId:'v1',conditions:'適用已完成乾燥的基面'};
  assert.throws(()=>apply(state,'learning.share',share),/建議已失效/);
  state=apply(state,'learning.batch',{sourceRevision:1,previousBatch:1,questions:[],questionIds:[],suggestions:[
    {questionId:'q1',answerRevisionId:'expired',conditions:'不應採用'},
    {questionId:'q1',answerRevisionId:'v1',conditions:'須核對基面狀態'},
  ]});
  assert.equal(state.knowledge[0].scope,'case');
  assert.equal(state.questions[0].sharingSuggestion.conditions,'須核對基面狀態');
  state=apply(state,'learning.share',share,second);
  assert.deepEqual([state.knowledge[0].scope,state.knowledge[0].conditions],['company',share.conditions]);
  state=saveAnswer(state,'q1','v2','先核對基面材質及乾燥程度','v1');
  assert.equal(state.knowledge[0].scope,'case');
  assert.equal(state.questions[0].sharingSuggestion,null);
  assert.throws(()=>applyCommand(state,command('learning.answer',{}),{...manager,role:'staff'}),{code:'aidb/permission-denied'});
});

test('skipping an old question retains its record, creates no answer, and permits the next batch',()=>{
  let state=create();
  const question=makeQuestion('wall-finish','牆面如何整理？');
  state=apply(state,'learning.batch',{sourceRevision:1,previousBatch:0,questions:[question],questionIds:['q1']});
  state=apply(state,'learning.skip',{questionId:'q1'},second);
  assert.equal(state.questions[0].status,'skipped');
  assert.equal(state.questions[0].skippedBy,manager.uid);
  assert.equal(state.questions[0].skippedAt,second);
  assert.equal(state.questions[0].originalQuestion,question.originalQuestion);
  assert.deepEqual(state.knowledge,[]);
  assert.deepEqual(state.answerRevisions,[]);
  assert.throws(()=>saveAnswer(state,'q1','v1','不可回答已略過的問題'),/已略過/);
  assert.throws(()=>apply(state,'learning.batch',{sourceRevision:1,previousBatch:1,
    questions:[{...question,originalQuestion:'牆面怎麼做？'}],questionIds:['retry']}),/重新產生/);
  state=apply(state,'learning.batch',{sourceRevision:1,previousBatch:1,
    questions:[makeQuestion('cabinet','櫃體設計有哪些考量？')],questionIds:['q2']});
  assert.deepEqual(state.questions.map(row=>[row.status,row.batch]),[['skipped',1],['pending',2]]);
});

const encode=value=>Array.isArray(value)?{arrayValue:{values:value.map(encode)}}:value===null?{nullValue:null}:
  typeof value==='object'?{mapValue:{fields:fields(value)}}:typeof value==='boolean'?{booleanValue:value}:
    Number.isSafeInteger(value)?{integerValue:String(value)}:{stringValue:value};
const fields=value=>Object.fromEntries(Object.entries(value).map(([key,v])=>[key,encode(v)]));
const doc=(id,value)=>({name:'documents/'+id,fields:fields(value),updateTime:first});
const json=value=>new Response(JSON.stringify(value));
const drawingText='Entrance storage cabinet';
const changeText='Shower accessory replacement';
const budgetText='Custom kitchen cabinetry';
const document=await PDFDocument.create();
document.addPage().drawText([drawingText,changeText,budgetText].join('\n'),{x:40,y:740,lineHeight:32});
document.addPage().drawText(drawingText,{x:40,y:740});
const pdf=Buffer.from(await document.save());
const hash=createHash('sha256').update(pdf).digest('hex');
const verified=(text,sourceId,status='verified')=>({text,verificationStatus:status,referenceEligible:true,
  citations:[{source:'drawing',sourceId,page:1}]});

const grounded=(topicKey,originalQuestion,source,page,excerpt,options={})=>({topicKey,originalQuestion,category:'design',
  intent:'designIntent',answerAvailability:'missing',basis:{source,page,excerpt},...options});
const drawingQuestion=grounded('layout-choice','為什麼選擇這個平面配置？','drawing',1,drawingText);

async function request({role='manager',status='active',previousBatch=0,pending=false,token='synthetic-token',output,
  hasPdfs=true,hasRecognizedDrawing=true,savedHash=hash,skipped=false,otherSkippedCount=0,modelHttpStatus=200}={}){
  const originalFetch=globalThis.fetch,originalKey=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY='test-only';
  const captured=[];
  globalThis.fetch=async (url,options)=>{
    if(url.includes('accounts:lookup'))return json({users:[{localId:manager.uid}]});
    if(url.includes('/members/'))return json(doc(manager.uid,{role,status}));
    if(!hasPdfs&&url.endsWith('/aiKnowledge/latest'))return new Response(null,{status:404});
    if(url.endsWith('/aiKnowledge/latest'))return json(doc('latest',{
      evidencePolicyVersion:1,publicationPolicyVersion:1,latestRunId:'run-a',caseUpdatedAt:first,
      sources:[{fileId:'drawing-a',kind:'drawing',sha256:savedHash},{fileId:'old-drawing',kind:'drawing',sha256:hash}],
      drawing:{sourceId:'drawing-a'},
      overview:[verified('可引用的已驗證資料','drawing-a'),verified('未確認資料','drawing-a','needs_review'),
        verified('舊檔案資料','old-drawing')],
    }));
    if(url.endsWith('/aiDbCases/case-a'))return json(doc('case-a',{name:'虛構案例',contentRevision:9,area:20,scopes:['玄關']}));
    if(url.endsWith(':runQuery')){
      const query=JSON.parse(options.body).structuredQuery;
      if(query.from[0].collectionId==='drawingPages'){
        assert.match(url,/aiDbCases\/case-a\/aiKnowledgeRuns\/run-a:runQuery$/u);
        return json([{document:doc('1',{
          page:1,status:hasRecognizedDrawing?'recognized':'incomplete',sourceFileId:'drawing-a',
          drawingType:'平面圖',plans:[drawingText],elevations:['立面標註'],dimensions:['W 900 mm'],materials:['木紋櫃片'],
        })},{document:doc('2',{page:2,status:'unreadable',sourceFileId:'drawing-a'})}]);
      }
      assert.equal(query.where.fieldFilter.value.stringValue,'case-a');
      if(query.from[0].collectionId==='aiDbQuestions')return json(previousBatch||pending?[{document:doc('answered',{
        batch:1,topicKey:material.topicKey,originalQuestion:material.originalQuestion,status:pending?'pending':skipped?'skipped':'answered',
        answerRevisionId:'answer-current',mainAnswer:'虛構確認回答',updatedAt:first,
      })},...Array.from({length:otherSkippedCount},(_,index)=>({document:doc('skipped-'+index,{
        batch:1,topicKey:'skipped-'+index,originalQuestion:'略過的經驗問題 '+index,status:'skipped',
      })}))]:[]);
      assert.equal(query.from[0].collectionId,'aiDbFiles');
      return json((hasPdfs?['drawing','quote','change']:[]).map(kind=>({document:doc(kind+'-a',
        {id:kind+'-a',caseId:'case-a',kind,storagePath:'aiDatabase/cases/case-a/'+kind,name:kind+'.pdf',size:pdf.length})})));
    }
    if(url.startsWith('https://firebasestorage.googleapis.com/'))return new Response(pdf);
    assert.equal(url,'https://api.openai.com/v1/responses');
    captured.push(JSON.parse(options.body));
    if(modelHttpStatus!==200)return new Response(null,{status:modelHttpStatus});
    return json({status:'completed',output_text:JSON.stringify(output??{questions:[drawingQuestion],suggestions:[]})});
  };
  try{
    const response={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
    await handler({method:'POST',headers:token?{authorization:'Bearer '+token}:{},
      body:{operation:'generate-case-learning',caseId:'case-a',previousBatch}},response);
    return {response,captured};
  }finally{
    globalThis.fetch=originalFetch;
    if(originalKey===undefined)delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY=originalKey;
  }
}

test('explicit learning request uses the case PDFs and only current verified context',async()=>{
  const {response,captured}=await request();
  assert.equal(response.code,200);
  assert.equal(captured.length,1);
  const [ask]=captured;
  assert.equal(ask.store,false);
  assert.equal(ask.text.format.name,'case_learning');
  assert.equal(ask.input[0].content.filter(row=>row.type==='input_file').length,3);
  assert.equal(ask.input[0].content.find(row=>row.type==='input_file').detail,'high');
  const {basic,verifiedKnowledge,drawingRecognition}=JSON.parse(ask.input[0].content[0].text);
  assert.equal(basic.name,'虛構案例');
  assert.deepEqual(verifiedKnowledge.overview.map(row=>row.text),['可引用的已驗證資料']);
  assert.equal(drawingRecognition.pages.length,1);
  assert.deepEqual(drawingRecognition.pages[0].elevations,['立面標註']);
  assert.deepEqual(drawingRecognition.pages[0].dimensions,['W 900 mm']);
  assert.deepEqual(drawingRecognition.pages[0].materials,['木紋櫃片']);
  assert.equal(response.body.learning.sourceRunId,'run-a');
  assert.deepEqual(response.body.learning.questions,[{
    topicKey:'layout-choice',originalQuestion:'關於「Entrance storage cabinet」，當時是依據哪些使用需求或配置考量做決定的？',
    category:'design',sources:['drawing'],background:drawingText,intent:'designIntent',sourcePage:1,
  }]);
});

test('a case without PDF analysis can still produce questions from basic data',async()=>{
  const question=grounded('basic-needs','這個案例有什麼收納需求？','basic',null,'玄關');
  const {response,captured}=await request({hasPdfs:false,output:{questions:[question,drawingQuestion],suggestions:[]}});
  assert.equal(response.code,200);
  assert.equal(captured[0].input[0].content.length,1);
  assert.deepEqual(response.body.learning.questions.map(row=>row.background),['玄關']);
  assert.equal(response.body.learning.sourceRunId,null);
});

test('next batch removes repeat topics and only accepts suggestions for the exact active answer',async()=>{
  const {response,captured}=await request({previousBatch:1,output:{
    questions:[grounded(material.topicKey,'這裡如何評估材料的使用條件？','quote',1,budgetText),
      grounded('different','選材時要先考量哪些使用條件','quote',1,budgetText),drawingQuestion],
    suggestions:[{questionId:'answered',answerRevisionId:'answer-current',conditions:'須確認相同施工條件'},
      {questionId:'answered',answerRevisionId:'stale',conditions:'無效'}],
  }});
  assert.equal(response.code,200);
  assert.equal(JSON.parse(captured[0].input[0].content[0].text).answers[0].answer,'虛構確認回答');
  assert.deepEqual(response.body.learning.questions.map(row=>row.topicKey),[drawingQuestion.topicKey]);
  assert.deepEqual(response.body.learning.suggestions,[{questionId:'answered',answerRevisionId:'answer-current',conditions:'須確認相同施工條件'}]);
});

test('learning rejects financial lookups, documented answers, and false or unreadable page anchors',async()=>{
  const budget={category:'budget',intent:'budgetTradeoff'};
  const {response}=await request({output:{suggestions:[],questions:[
    grounded('raw-price','這筆單價是多少，如何計算？','quote',1,budgetText,budget),
    grounded('raw-payment','請款尾款要在哪一期付款？','change',1,changeText,budget),
    grounded('documented','當時為何調整螺絲？','change',1,changeText,{answerAvailability:'documented'}),
    grounded('unreadable','當時有哪些配置考量？','drawing',2,drawingText),
    grounded('hallucinated','當時為什麼設置電梯？','drawing',1,'Elevator lobby'),
    grounded('change-experience','當時做決定的考量？','change',1,changeText,{intent:'changeRationale'}),
    grounded('budget-order','預算限制時如何安排優先順序？','quote',1,budgetText,budget),
    grounded('another-budget','追加減時如何取捨？','change',1,changeText,budget),
  ]}});
  assert.equal(response.code,200);
  assert.deepEqual(response.body.learning.questions.map(row=>row.topicKey),['change-experience','budget-order']);
  const [change]=response.body.learning.questions;
  assert.equal(change.sourcePage,1);
  assert.equal(change.background,changeText);
  assert.match(change.originalQuestion,/如果這項做法曾調整/);
});

test('no reliable saved drawing means no drawing question even when the full PDF is attached',async()=>{
  for(const options of [{hasRecognizedDrawing:false},{savedHash:'older-revision'}]){
    const {response,captured}=await request(options);
    assert.equal(response.code,200);
    assert.deepEqual(response.body.learning.questions,[]);
    const {availableSources,drawingRecognition}=JSON.parse(captured[0].input[0].content[0].text);
    assert.ok(!availableSources.includes('drawing'));
    assert.equal(drawingRecognition.status,'no_reliable_saved_page');
    assert.equal(captured[0].input[0].content.filter(row=>row.type==='input_file').length,3);
  }
});

test('a skipped topic stays in the next prompt without becoming an answer',async()=>{
  const {response,captured}=await request({previousBatch:1,skipped:true,otherSkippedCount:4,output:{suggestions:[],
    questions:[grounded(material.topicKey,'有哪些材料取捨考量？','quote',1,budgetText),drawingQuestion]}});
  const context=JSON.parse(captured[0].input[0].content[0].text);
  assert.deepEqual(context.previousQuestions.map(row=>row.status),Array(5).fill('skipped'));
  assert.deepEqual(context.answers,[]);
  assert.deepEqual(response.body.learning.questions.map(row=>row.topicKey),[drawingQuestion.topicKey]);
  assert.deepEqual(response.body.learning.diagnostics.rejected,{duplicate_skipped:1});
});

test('an empty model reply is distinguishable from a batch with every question rejected',async()=>{
  let result=await request({previousBatch:1,skipped:true,hasPdfs:false,output:{questions:[],suggestions:[]}});
  assert.deepEqual(result.response.body.learning.diagnostics,{
    stage:'complete',modelStatus:'completed',modelHttpStatus:200,rawQuestions:0,acceptedQuestions:0,rejected:{},
    context:{pdfCount:0,verifiedRows:0,drawingPages:0,skippedQuestions:1},
  });
  result=await request({previousBatch:1,skipped:true,hasRecognizedDrawing:false,output:{suggestions:[],questions:[
    drawingQuestion,
    grounded(material.topicKey,'有哪些材料取捨考量？','quote',1,budgetText),
    grounded('invalid-page','現場有哪些施工考量？','change',50,changeText),
    grounded('unmatched','現場有哪些施工考量？','change',1,'Nonexistent acoustic duct'),
  ]}});
  const {questions,diagnostics}=result.response.body.learning;
  assert.deepEqual(questions,[]);
  assert.equal(diagnostics.rawQuestions,4);
  assert.equal(diagnostics.acceptedQuestions,0);
  assert.deepEqual(diagnostics.rejected,{drawing_page_unavailable:1,duplicate_skipped:1,invalid_page:1,excerpt_not_found:1});
});

test('an upstream error remains an API error rather than an empty batch',async()=>{
  const {response,captured}=await request({modelHttpStatus:429});
  assert.equal(captured.length,1);
  assert.equal(response.code,429);
  assert.match(response.body.message,/無法產生學習問題/u);
  assert.equal(response.body.learning,undefined);
});
test('staff, resigned, anonymous and a pending batch cannot trigger an AI request',async()=>{
  for(const [options,code] of [[{role:'staff'},403],[{status:'resigned'},403],[{token:null},401],[{pending:true},409]]){
    const {response,captured}=await request(options);
    assert.equal(response.code,code);
    assert.equal(captured.length,0);
  }
});
