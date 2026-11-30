import {newId} from './model.js';
import {date,esc} from './ui-utils.js';
import {LEARNING_ANSWER_LIMIT,LEARNING_INTENT_REASONS,LEARNING_TOPIC_LABELS,learningBatch} from './learning-model.js';

const sourceLabels={basic:'案件基本資料',knowledge:'已驗證案件知識',answer:'管理員回答'};
const timestamp=value=>value?date(value):'—';
const localQuestions=[
  {topicKey:'design-priority',category:'design',intent:'designIntent',sources:['basic'],originalQuestion:'這個示範案件最優先解決的使用需求是什麼？'},
  {topicKey:'material-conditions',category:'materials',intent:'materialTradeoff',sources:['basic'],originalQuestion:'選擇主要材料時，需要優先考量哪些使用或保養條件？'},
  {topicKey:'installation-notes',category:'construction',intent:'fieldExperience',sources:['answer'],originalQuestion:'這個案件現場安裝前，有哪些條件值得先核對？'},
  {topicKey:'next-case',category:'design',intent:'improvement',sources:['answer'],originalQuestion:'下次遇到相同需求，有哪些做法值得保留或改善？'},
];

async function requestLearning(caseId,previousBatch,getIdToken){
  const token=await getIdToken?.();
  if(!token)throw Error('請先登入管理員帳號。');
  let response;
  try{
    response=await fetch('/api/ai-case-analyze',{method:'POST',signal:AbortSignal.timeout(160000),
      headers:{'content-type':'application/json',authorization:`Bearer ${token}`},
      body:JSON.stringify({operation:'generate-case-learning',caseId,previousBatch}),
    });
  }catch{throw Error('AI 學習服務暫時無法連線或已逾時，請稍後重試。');}
  let data;
  try{data=await response.json();}catch{throw Error('AI 學習服務尚未啟用或回覆格式不正確。');}
  if(!response.ok)throw Error(data.message||'無法產生學習問題。');
  if(!Array.isArray(data.learning?.questions)||!Array.isArray(data.learning?.suggestions)||
    !Number.isSafeInteger(data.learning?.sourceRevision)||data.learning.previousBatch!==previousBatch)
    throw Error('AI 學習回覆不完整，沒有新增問題。');
  return data.learning;
}

function renderSource(row){
  const origins=(row.sources??[]).flatMap(key=>sourceLabels[key]?[sourceLabels[key]]:[]);
  const names=[...origins,...(row.sourceFiles??[]).map(file=>file.name+(row.sourcePage?' · 第 '+row.sourcePage+' 頁':''))];
  return names.length?`<small class="aidb-muted">提問來源 ${names.map(esc).join('、')}</small>`:'';
}

function renderCard(row,revisions,answerDraft,shareDraft){
  const id=esc(row.id),answered=row.status==='answered',skipped=row.status==='skipped';
  const suggestion=row.sharingSuggestion?.answerRevisionId===row.answerRevisionId?row.sharingSuggestion:null;
  const answerForm=`<form data-learning-form="answer" data-id="${id}">
    <label>管理員回答<textarea name="answer" rows="3" required maxlength="${LEARNING_ANSWER_LIMIT}">${esc(answerDraft?.value??row.mainAnswer??'')}</textarea></label>
    <div class="aidb-actions">
      <button class="btn btn-sm btn-p" type="submit">${answered?'儲存新版回答':'儲存回答'}</button>
      ${answered?'':`<button class="btn btn-sm" type="button" data-learning-action="skip" data-id="${id}">略過／無效問題</button>`}
    </div>
  </form>`;
  return `<article class="aidb-analysis-block aidb-learning-card">
    <small class="aidb-muted">第 ${esc(row.batch)} 批 · ${esc(LEARNING_TOPIC_LABELS[row.category]??'案件')} · ${answered?'已回答':skipped?'已略過':'待回答'}</small>
    <h3>${esc(row.originalQuestion)}</h3>
    ${row.background?`<small>案件背景 ${esc(row.background)}</small>`:''}
    ${LEARNING_INTENT_REASONS[row.intent]?`<small class="aidb-muted">提問理由 ${esc(LEARNING_INTENT_REASONS[row.intent])}</small>`:''}
    ${renderSource(row)}
    <small class="aidb-muted">建立 ${esc(timestamp(row.createdAt))}${answered?'｜最後修改 '+esc(timestamp(row.updatedAt)):''}</small>
    ${answered?`<p class="aidb-learning-answer">${esc(row.mainAnswer)}</p>
      <small>${row.scope==='company'?'已確認為公司共用｜適用條件 '+esc(row.conditions):'管理員確認｜限本案件'}</small>
      <details ${answerDraft?'open':''}><summary>編輯回答</summary>${answerForm}</details>
      <details><summary>回答版本紀錄（${revisions.length}）</summary><ol>${revisions.map(revision=>`<li><small>${esc(timestamp(revision.createdAt))}</small>
        <span class="aidb-learning-answer">${esc(revision.answer)}</span></li>`).join('')}</ol></details>
      ${suggestion&&row.scope!=='company'?`<details ${shareDraft?'open':''}><summary>AI 建議公司共用</summary><form data-learning-form="share" data-id="${id}">
        <label>適用及排除條件<textarea name="conditions" rows="3" required maxlength="400">${esc(shareDraft?.value??suggestion.conditions)}</textarea></label>
        <button class="btn btn-sm" type="submit">確認為公司共用</button></form></details>`:''}`
    :skipped?`<small class="aidb-muted">略過 ${esc(timestamp(row.skippedAt))}</small>`:answerForm}
  </article>`;
}

export function createLearningController(root,{getCaseId,getState,getMode,canManage,canAct,hasUnsavedCase,commit,getIdToken}){
  const drafts=new Map(),messages=new Map();
  let busy=false;
  const rowsFor=(state,caseId)=>state.questions.filter(row=>row.caseId===caseId);
  const draftKey=(kind,id)=>kind+':'+id;
  function render(){
    const history=root.querySelector('[data-learning-history]'),queue=root.querySelector('[data-learning-queue]');
    const state=getState(),caseId=getCaseId();
    if(!history||!queue||!state||!caseId||!canManage())return;
    const rows=rowsFor(state,caseId),answered=rows.filter(row=>row.status==='answered');
    const pending=rows.filter(row=>row.status==='pending').sort((a,b)=>a.position-b.position);
    const skipped=rows.filter(row=>row.status==='skipped').sort((a,b)=>String(b.skippedAt).localeCompare(String(a.skippedAt)));
    const records=[...answered].sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const message=messages.get(caseId);
    const buttonLabel=rows.length?'繼續 AI 學習':'開始 AI 學習';
    history.innerHTML=`<div class="aidb-actions"><button class="btn btn-p" type="button" data-learning-action="generate"
      ${busy||pending.length?'disabled':''}>${busy?'處理中…':buttonLabel}</button>${pending.length?`<span class="aidb-muted">目前還有 ${pending.length} 題待回答。</span>`:''}</div>
      ${getMode()==='local'?'<small class="aidb-muted">本機示範使用模擬問題。</small>':''}
      ${message?`<p ${message.error?'role="alert"':'role="status"'} class="aidb-learning-status">${esc(message.text)}</p>`:''}
      ${records.length?records.map(row=>renderCard(row,state.answerRevisions.filter(revision=>revision.questionId===row.id)
        .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))),
      drafts.get(draftKey('answer',row.id)),drafts.get(draftKey('share',row.id)))).join(''):'<p class="aidb-muted">尚無學習紀錄。</p>'}
      ${skipped.length?`<details><summary>已略過／無效問題（${skipped.length}）</summary>
        <div class="aidb-learning-list">${skipped.map(row=>renderCard(row,[])).join('')}</div></details>`:''}`;
    queue.innerHTML=pending.length?pending.map(row=>renderCard(row,[],drafts.get(draftKey('answer',row.id)))).join('')
      :'<p class="aidb-muted">目前沒有待回答問題。</p>';
    if(busy)root.querySelectorAll('[data-learning-form] textarea,[data-learning-form] button').forEach(node=>{node.disabled=true;});
  }
  async function perform(work){
    if(busy||!canManage()||!canAct())return;
    const caseId=getCaseId(),state=getState(),project=state?.cases.find(row=>row.id===caseId);
    if(!project)return;
    busy=true;messages.delete(caseId);render();
    try{
      const text=await work(project,rowsFor(state,caseId));
      if(canManage())messages.set(caseId,{text});
    }catch(error){if(canManage())messages.set(caseId,{text:error.message||'學習資料尚未儲存，請重試。',error:true});}
    finally{busy=false;render();}
  }
  function save(command){
    if(!canManage())throw Error('沒有 AI 資料庫管理權限。');
    if(!canAct())throw Error('目前有其他案件操作正在儲存，請稍後重試。');
    return commit(command);
  }
  root.addEventListener('click',event=>{
    const button=event.target.closest('[data-learning-action]');
    if(button?.dataset.learningAction==='skip'){
      const id=button.dataset.id,key=draftKey('answer',id);
      if(drafts.get(key)?.value.trim()&&!confirm('此題有尚未儲存的回答，確定略過嗎？'))return;
      void perform(async project=>{
        await save({type:'learning.skip',payload:{id:project.id,questionId:id}});
        drafts.delete(key);
        return '問題已略過。';
      });
      return;
    }
    if(button?.dataset.learningAction!=='generate')return;
    void perform(async(project,rows)=>{
      if(hasUnsavedCase())throw Error('請先儲存案件基本資料，再開始 AI 學習。');
      if(rows.some(row=>row.status==='pending'))return '請先回答目前的問題。';
      const previousBatch=learningBatch(rows);
      let batch;
      if(getMode()==='local'){
        const answer=rows.find(row=>row.status==='answered'&&row.scope!=='company');
        const questions=localQuestions.slice(previousBatch*2,previousBatch*2+2).map(row=>({...row,
          sources:[answer&&row.sources.includes('answer')?'answer':'basic'],
          background:answer&&row.sources.includes('answer')?answer.mainAnswer.slice(0,100):'本機示範案件 '+project.name,
        }));
        batch={previousBatch,sourceRevision:project.contentRevision,sourceRunId:null,questions,
          suggestions:answer&&previousBatch===1?[{questionId:answer.id,answerRevisionId:answer.answerRevisionId,
            conditions:'本機測試：需具備與示範案件相同的使用需求。'}]:[]};
      }else batch=await requestLearning(project.id,previousBatch,getIdToken);
      if(batch.questions.length||batch.suggestions.length)await save({type:'learning.batch',
        payload:{...batch,id:project.id,questionIds:batch.questions.map(()=>newId())}});
      return batch.questions.length?`已儲存 ${batch.questions.length} 題新問題。`
        :batch.suggestions.length?'目前沒有新問題，已更新公司共用建議。':'目前沒有新的學習問題。';
    });
  });
  function remember(form){
    const kind=form.dataset.learningForm,id=form.dataset.id,key=draftKey(kind,id);
    const row=getState()?.questions.find(row=>row.id===id&&row.caseId===getCaseId());
    if(!row)return null;
    const value=form.querySelector('textarea').value;
    const existing=drafts.get(key);
    const draft={kind,id,value,expectedRevisionId:existing?existing.expectedRevisionId:row.answerRevisionId??null};
    drafts.set(key,draft);
    return draft;
  }
  root.addEventListener('input',event=>{
    const form=event.target.closest('[data-learning-form]');
    if(form&&canManage())remember(form);
  });
  root.addEventListener('submit',event=>{
    const form=event.target.closest('[data-learning-form]');
    if(!form||!canManage())return;
    event.preventDefault();
    const draft=remember(form);if(!draft)return;
    void perform(async project=>{
      const {kind,id,value,expectedRevisionId}=draft;
      await save({type:'learning.'+kind,payload:{id:project.id,questionId:id,expectedRevisionId,
        ...(kind==='share'?{conditions:value}:{answer:value,answerRevisionId:newId()})}});
      drafts.delete(draftKey(kind,id));
      if(kind==='answer')drafts.delete(draftKey('share',id));
      return kind==='share'?'已確認為公司共用知識。':'回答已儲存至 AI 學習紀錄。';
    });
  });
  return {render,isBusy:()=>busy,isDirty:()=>drafts.size>0,clearDrafts:()=>drafts.clear(),dispose(){drafts.clear();messages.clear();}};
}
