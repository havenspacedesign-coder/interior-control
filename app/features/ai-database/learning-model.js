export const LEARNING_BATCH_SIZE=5;
export const LEARNING_ANSWER_LIMIT=4000;
export const LEARNING_TOPIC_LABELS={design:'設計',materials:'材料',construction:'施工',budget:'預算'};
export const LEARNING_INTENT_REASONS={
  designIntent:'補足配置背後的使用需求與設計取捨。',
  materialTradeoff:'了解選材時的使用、保養或施工考量。',
  fieldExperience:'留下可供後續案件參考的現場做法與限制。',
  changeRationale:'補足變更的決策過程及影響。',
  improvement:'記錄下次遇到相同條件時可改善的做法。',
  budgetTradeoff:'了解預算限制下如何安排優先順序與取捨。',
};
export const learningBatch=rows=>rows.reduce((latest,row)=>Math.max(latest,Number(row.batch)||0),0);
const idPattern=/^[a-zA-Z0-9_-]{1,120}$/;
const sourceKinds=['basic','drawing','quote','change','knowledge','answer'];
const canonical=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const trimmed=(value,length)=>typeof value==='string'&&value.trim().length<=length?value.trim():'';

// Recheck both the AI response and the current case state before writing.
export function newLearningQuestions(candidates,previous,allowedSources=sourceKinds,onReject=()=>{}){
  const topics=new Map(previous.map(row=>[canonical(row.topicKey||''),row.status??'previous']));
  const messages=new Map(previous.map(row=>[canonical(row.originalQuestion||''),row.status??'previous']));
  const selected=[];
  let hasBudget=false;
  for(const candidate of Array.isArray(candidates)?candidates:[]){
    const text=trimmed(candidate?.originalQuestion,350),topicKey=trimmed(candidate?.topicKey,100);
    const topic=canonical(topicKey),message=canonical(text);
    const sources=Array.isArray(candidate?.sources)?[...new Set(candidate.sources.filter(source=>allowedSources.includes(source)))]:[];
    if(!message||!topic||!sources.length||!Object.hasOwn(LEARNING_TOPIC_LABELS,candidate?.category)){
      onReject('invalid_question');continue;
    }
    const duplicate=messages.get(message)??topics.get(topic)??
      (typeof candidate?.proposedQuestion==='string'?messages.get(canonical(candidate.proposedQuestion)):undefined);
    if(duplicate){onReject(duplicate==='skipped'?'duplicate_skipped':'duplicate_question');continue;}
    const background=trimmed(candidate.background,350);
    const intent=Object.hasOwn(LEARNING_INTENT_REASONS,candidate.intent)?candidate.intent:null;
    const budget=Boolean(intent)&&(candidate.category==='budget'||intent==='budgetTradeoff');
    if(budget&&hasBudget){onReject('budget_limit');continue;}
    hasBudget||=budget;
    topics.set(topic,'current');messages.set(message,'current');
    const page=Number.isSafeInteger(candidate.sourcePage)&&candidate.sourcePage>0?candidate.sourcePage:null;
    selected.push({topicKey,originalQuestion:text,category:candidate.category,sources,
      ...(background&&intent?{background,intent,sourcePage:page}:{}),
      ...(typeof candidate.sourceAnswerRevisionId==='string'&&idPattern.test(candidate.sourceAnswerRevisionId)
        &&sources.includes('answer')?{sourceAnswerRevisionId:candidate.sourceAnswerRevisionId}:{}),
    });
    if(selected.length===LEARNING_BATCH_SIZE)break;
  }
  return selected;
}

export function learningSuggestions(candidates,questions){
  const active=new Map(questions.filter(row=>row.status==='answered'&&row.answerRevisionId)
    .map(row=>[row.id,row.answerRevisionId]));
  const accepted=new Map();
  for(const row of Array.isArray(candidates)?candidates:[]){
    const conditions=trimmed(row?.conditions,400);
    if(conditions&&active.has(row.questionId)&&active.get(row.questionId)===row.answerRevisionId)
      accepted.set(row.questionId,{questionId:row.questionId,answerRevisionId:row.answerRevisionId,conditions});
  }
  return [...accepted.values()];
}

function saveBatch(state,p,project,rows,user,now){
  const batch=learningBatch(rows);
  if(p.previousBatch!==batch||rows.some(row=>row.status==='pending'))throw Error('學習問題已變更。請重新載入並回答目前批次。');
  if(p.sourceRevision!==project.contentRevision)throw Error('產生問題期間案件資料已更新，請重試。');
  const documents=state.files.filter(file=>file.caseId===project.id&&sourceKinds.includes(file.kind))
    .map(({id,kind,name})=>({kind,id,name:name||kind}));
  const sourceRunId=idPattern.test(p.sourceRunId??'')?p.sourceRunId:null;
  const allowed=['basic',...documents.map(file=>file.kind),...(sourceRunId?['knowledge']:[]),
    ...(rows.some(row=>row.status==='answered'&&row.answerRevisionId)?['answer']:[])];
  const questions=newLearningQuestions(p.questions,rows,allowed);
  const questionIds=p.questionIds??[];
  if(questions.length!==questionIds.length||new Set(questionIds).size!==questionIds.length||
    questionIds.some(id=>typeof id!=='string'||!idPattern.test(id)||state.questions.some(row=>row.id===id)))
    throw Error('學習問題已變更，請重新產生。');
  for(const suggestion of learningSuggestions(p.suggestions,rows)){
    const row=rows.find(question=>question.id===suggestion.questionId);
    if(row.scope!=='company')row.sharingSuggestion={...suggestion,createdAt:now};
  }
  questions.forEach(({sources,...row},index)=>state.questions.push({...row,id:questionIds[index],caseId:project.id,batch:batch+1,position:index,
    status:'pending',createdAt:now,createdBy:user.uid,updatedAt:now,updatedBy:user.uid,
    sourceRevision:p.sourceRevision,sourceRunId:sources.some(source=>source==='knowledge'||source==='drawing')?sourceRunId:null,
    sourceFiles:documents.filter(file=>sources.includes(file.kind)),sources}));
}

function writeConfirmedKnowledge(state,row,project,user,now,conditions=null){
  const guidance={id:'learning_'+row.id,kind:'administrator_answer',caseId:row.caseId,
    content:row.mainAnswer,confirmation:'confirmed',scope:conditions?'company':'case',conditions,
    sourceQuestionIds:[row.id],sourceAnswerRevisionId:row.answerRevisionId,sourceCaseName:project.name,
    sourceRevision:row.sourceRevision,sourceFiles:row.sourceFiles??[],sourceCaseDeleted:false,
    confirmedBy:user.uid,confirmedAt:now};
  const index=state.knowledge.findIndex(item=>item.id===guidance.id);
  if(index<0)state.knowledge.push(guidance);
  else state.knowledge[index]=guidance;
}

export function applyLearningCommand(state,command,project,user,now){
  const p=command.payload,rows=state.questions.filter(row=>row.caseId===project.id);
  if(command.type==='learning.batch')return saveBatch(state,p,project,rows,user,now);
  const row=rows.find(item=>item.id===p.questionId);
  if(!row)throw Error('此案件沒有這個學習問題。');
  if(command.type==='learning.skip'){
    if(row.status!=='pending')throw Error('只能略過尚未回答的學習問題。');
    Object.assign(row,{status:'skipped',skippedAt:now,skippedBy:user.uid,updatedAt:now,updatedBy:user.uid});
    return;
  }
  if(row.status==='skipped')throw Error('此問題已略過。');
  if((row.answerRevisionId??null)!==p.expectedRevisionId)throw Error('回答已被修改，請重新載入後再儲存。');
  if(command.type==='learning.share'){
    const suggestion=row.sharingSuggestion;
    const conditions=trimmed(p.conditions,400);
    if(row.status!=='answered'||!suggestion||suggestion.answerRevisionId!==row.answerRevisionId||!conditions)
      throw Error('共用建議已失效，或尚未填寫適用條件。');
    row.scope='company';row.conditions=conditions;row.updatedAt=now;row.updatedBy=user.uid;
    return writeConfirmedKnowledge(state,row,project,user,now,conditions);
  }
  const answer=trimmed(p.answer,LEARNING_ANSWER_LIMIT);
  if(!answer)throw Error('請輸入 1～4000 字的回答。');
  const revisionId=p.answerRevisionId;
  if(typeof revisionId!=='string'||!idPattern.test(revisionId)||state.answerRevisions.some(revision=>revision.id===revisionId))
    throw Error('回答版本無效，請重試。');
  state.answerRevisions.push({id:revisionId,caseId:project.id,questionId:row.id,previousRevisionId:row.answerRevisionId??null,
    answer,actorUid:user.uid,createdAt:now});
  Object.assign(row,{status:'answered',mainAnswer:answer,answerRevisionId:revisionId,
    answeredAt:row.answeredAt??now,answeredBy:row.answeredBy??user.uid,updatedAt:now,updatedBy:user.uid,
    scope:'case',conditions:null,sharingSuggestion:null});
  writeConfirmedKnowledge(state,row,project,user,now);
}
