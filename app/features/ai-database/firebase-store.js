import {initialState,applyCommand,assertManager} from './model.js';
import {publishedKnowledgeRun} from './summary-format.js';
import {createFirestoreAnalysisRules} from './analysis-rule-store.js';
const PRODUCTION_COSTS='aiDbDesignCosts';
export const EMULATOR_PROJECT='demo-haven-ai';
export const COLLECTIONS={categories:'aiDbTestCategories',cases:'aiDbTestCases',files:'aiDbTestFiles',knowledge:'aiDbTestKnowledge',analysisRuns:'aiDbTestAnalysisRuns',questions:'aiDbTestQuestions',answerRevisions:'aiDbTestAnswerRevisions'};
const productionCollections={
  categories:'aiDbCategories',cases:'aiDbCases',files:'aiDbFiles',
  knowledge:'aiDbKnowledge',analysisRuns:'aiDbAnalysisRuns',questions:'aiDbQuestions',
  answerRevisions:'aiDbAnswerRevisions',
};

export function createProductionStore({db,auth,storage,fs,storageSdk}){
  return createFirebaseStore({
    db,auth,storage,fs,storageSdk,collections:productionCollections,
    metaCollection:'aiDbMeta',prefix:'aiDatabase',
    mode:'production',label:'公司 AI 資料庫｜限管理員存取',
  });
}

export async function createEmulatorStore(options={}){
  const testLocation=options.location||location;
  if(!['127.0.0.1','localhost'].includes(testLocation.hostname))throw Error('AI 資料庫測試連線只允許本機模擬器。');
  const account=new URL(testLocation.href).searchParams.get('aiTestUser')||'admin-a';
  if(!['admin-a','admin-b','staff','resigned'].includes(account))throw Error('不支援的模擬器測試帳號。');
  const [appSdk,fs,authSdk,storageSdk]=options.sdk||await Promise.all([
    import('https://www.gstatic.com/firebasejs/11.9.0/firebase-app.js'),import('https://www.gstatic.com/firebasejs/11.9.0/firebase-firestore.js'),
    import('https://www.gstatic.com/firebasejs/11.9.0/firebase-auth.js'),import('https://www.gstatic.com/firebasejs/11.9.0/firebase-storage.js')
  ]);
  const app=appSdk.initializeApp({projectId:EMULATOR_PROJECT,apiKey:'emulator-only',storageBucket:EMULATOR_PROJECT+'.appspot.com'},'ai-database-emulator-'+account);
  const db=fs.getFirestore(app),auth=authSdk.getAuth(app),storage=storageSdk.getStorage(app);
  fs.connectFirestoreEmulator(db,'127.0.0.1',8181);authSdk.connectAuthEmulator(auth,'http://127.0.0.1:9199',{disableWarnings:true});storageSdk.connectStorageEmulator(storage,'127.0.0.1',9299);
  try{await authSdk.signInWithEmailAndPassword(auth,account+'@ai-test.local','EmulatorOnly123!');}
  catch{throw Error('無法登入 AI 測試模擬器。請依 README 啟動模擬器並建立測試帳號；不會改連正式 Firebase。');}
  const store=createFirebaseStore({
    db,auth,storage,fs,storageSdk,collections:COLLECTIONS,
    metaCollection:'aiDbTestMeta',prefix:'aiDatabaseTest',
    mode:'emulator',label:'Firebase 隔離測試資料庫：'+account+'；不會讀寫正式業務資料。',
    close:()=>appSdk.deleteApp(app),
  });
  try{await store.identity();return store;}
  catch(error){await store.close();throw error;}
}

function createFirebaseStore({db,auth,storage,fs,storageSdk,collections,metaCollection,prefix,mode,label,close}){
  const meta=fs.doc(db,metaCollection,'state');
  async function identity(onQuery=()=>{}){
    const uid=auth.currentUser?.uid;
    if(!uid)assertManager(null);
    onQuery();
    const snapshot=await fs.getDocFromServer(fs.doc(db,'members',uid));
    if(auth.currentUser?.uid!==uid)assertManager(null);
    const member=snapshot.data();
    const user={...member,uid,status:member?.status??'active'};
    assertManager(user);
    return user;
  }
  function filePath(caseId,fileId){
    return prefix+'/cases/'+caseId+'/'+fileId;
  }
  function fileRef(path){
    const parts=typeof path==='string'?path.split('/'):[];
    if(parts.length!==4||parts[0]!==prefix||parts[1]!=='cases'
      ||parts.slice(2).some(id=>!id||id==='.'||id==='..'))throw Error('AI 檔案路徑不正確。');
    return storageSdk.ref(storage,path);
  }
  async function loadState(user){
    const canManageDesignCosts=mode==='production'&&user.role==='manager';
    const stateFields={canManageDesignCosts};
    for(let attempt=0;attempt<3;attempt++){
      const before=await fs.getDocFromServer(meta);if(!before.exists())return {...initialState(),...stateFields};
      const state={...initialState(),...stateFields,revision:before.data().revision,cleanupPaths:before.data().cleanupPaths||[]};
      const read=async(key,name)=>{const result=await fs.getDocsFromServer(fs.collection(db,name));state[key]=result.docs.map(doc=>{const {serverUpdatedAt,...data}=doc.data();return data;});};
      const reads=Object.entries(collections).map(([key,name])=>read(key,name));
      if(canManageDesignCosts)reads.push(read('designCosts',PRODUCTION_COSTS).catch(()=>{
        state.designCostLoadError='無法載入設計成本案例。請確認存取權限，或重新載入後再試。';
      }));
      await Promise.all(reads);
      const after=await fs.getDocFromServer(meta);if(after.data()?.revision===state.revision)return state;
    }throw Error('其他管理員正在更新資料，請稍後再試。');
  }
  async function load(){return loadState(await identity());}
  return {
    mode,label,load,filePath,identity,
    analysisRules:createFirestoreAnalysisRules({db,auth,fs,identity,categories:collections.categories}),
    ...(mode==='production'?{async loadDesignCostEvidence(caseId){
      const {uid,role}=await identity();
      if(role!=='manager')throw Error('只有管理員可以讀取成本案例的驗證工項。');
      const snapshot=await fs.getDocFromServer(fs.doc(db,collections.cases,caseId,'aiKnowledge','latest'));
      if(auth.currentUser?.uid!==uid)assertManager(null);
      const latest=snapshot.data(),runId=publishedKnowledgeRun(latest);
      return runId?{runId,sections:latest.summary,sources:latest.sources,evidencePolicyVersion:latest.evidencePolicyVersion,
        knowledgeSave:{publication:{trustedRunId:runId}}}:null;
    },async listCaseAnalysis(caseId,cursor=null){
      const {uid}=await identity();
      const path=[collections.cases,caseId];
      const pageSize=20;
      const constraints=[fs.orderBy('analyzedAt','desc'),...(cursor?[fs.startAfter(cursor)]:[]),fs.limit(pageSize)];
      const [latest,runs]=await Promise.all([
        fs.getDocFromServer(fs.doc(db,...path,'aiKnowledge','latest')),
        fs.getDocsFromServer(fs.query(fs.collection(db,...path,'aiKnowledgeRuns'),...constraints)),
      ]);
      if(auth.currentUser?.uid!==uid)assertManager(null);
      return {trustedRunId:publishedKnowledgeRun(latest.data()),cursor:runs.docs.length===pageSize?runs.docs.at(-1):null,
        runs:runs.docs.map(doc=>{
          const {analyzedAt,publication,status}=doc.data();
          return {runId:doc.id,analyzedAt:analyzedAt?.toDate().toISOString(),publication:publication??null,status};
        }),
      };
    },async loadCaseAnalysis(caseId,runId=null){
      const {uid}=await identity();
      const latest=await fs.getDocFromServer(fs.doc(db,collections.cases,caseId,'aiKnowledge','latest'));
      if(!latest.exists()&&!runId)return null;
      const pointer=latest.data();
      const selectedRun=runId??pointer?.latestRunId;
      if(typeof selectedRun!=='string'||!/^[a-zA-Z0-9_-]{1,120}$/.test(selectedRun))throw Error('無法讀取案件 AI 知識版本。');
      const trustedRunId=publishedKnowledgeRun(pointer);
      const runPath=[collections.cases,caseId,'aiKnowledgeRuns',selectedRun];
      const run=await fs.getDocFromServer(fs.doc(db,...runPath));
      if(!run.exists())throw Error('無法讀取案件 AI 知識版本。');
      const {sections,sources,missing,drawing,analyzedAt,evidencePolicyVersion,evidenceDiagnostics,diagnostics,publication,modelOutput}=run.data();
      let drawingReview;
      if(drawing){
        const snapshot=await fs.getDocsFromServer(fs.collection(db,...runPath,'drawingPages'));
        const pages=snapshot.docs.map(doc=>doc.data()).sort((a,b)=>a.page-b.page);
        if(pages.length!==drawing.totalPages)throw Error('無法讀取完整的施工圖逐頁紀錄。');
        const {totalPages,reviewedPages,recognizedPages,unreadablePages,incompletePages,failedPages,isComplete}=drawing;
        drawingReview={totalPages,reviewedPages,recognizedPages,unreadablePages,incompletePages,failedPages,isComplete,pages};
      }
      if(auth.currentUser?.uid!==uid)assertManager(null);
      return {sections,sources,missing,evidencePolicyVersion,evidenceDiagnostics,diagnostics,runId:selectedRun,
        ...(runId&&modelOutput?{modelOutput}:{}),
        knowledgeSave:{analyzedAt:analyzedAt?.toDate().toISOString(),publication:{...publication,trustedRunId}},
        ...(drawingReview?{drawingReview}:{}),
      };
    }}:{}),
    createPhotoReadSession(){
      const uid=auth.currentUser?.uid;
      let permissionQueries=0;
      const ready=identity(()=>permissionQueries++);
      const check=()=>{if(!uid||auth.currentUser?.uid!==uid)assertManager(null);};
      return {
        ready,
        get permissionQueries(){return permissionQueries;},
        async getBlob(path){
          await ready;check();
          const blob=await storageSdk.getBlob(fileRef(path));
          check();return blob;
        },
      };
    },
    async commit(command,expectedRevision){
      const user=await identity(),before=await loadState(user);
      if(before.revision!==expectedRevision)throw Error('資料已由其他管理員修改，請重新載入後再儲存。');
      if(command.type.startsWith('designCost.')&&(!before.canManageDesignCosts||before.designCostLoadError))
        throw Error(before.designCostLoadError||'只有管理員可以管理設計成本案例。');
      const next=applyCommand(before,command,user);
      const writable=before.canManageDesignCosts&&!before.designCostLoadError?{...collections,designCosts:PRODUCTION_COSTS}:collections;
      await fs.runTransaction(db,async tx=>{
        const snapshot=await tx.get(meta);if((snapshot.data()?.revision||0)!==expectedRevision)throw Error('資料已由其他管理員修改，請重新載入後再儲存。');
        for(const [key,name] of Object.entries(writable)){
          const old=new Map(before[key].map(row=>[row.id,row])),fresh=new Map(next[key].map(row=>[row.id,row]));
          for(const row of next[key])if(!snapshot.exists()||JSON.stringify(old.get(row.id))!==JSON.stringify(row))tx.set(fs.doc(db,name,row.id),{...row,serverUpdatedAt:fs.serverTimestamp()});
          for(const row of before[key])if(!fresh.has(row.id))tx.delete(fs.doc(db,name,row.id));
        }
        tx.set(meta,{schemaVersion:1,revision:next.revision,cleanupPaths:next.cleanupPaths,updatedBy:user.uid,updatedAt:fs.serverTimestamp()});
      });return next;
    },
    async putBlob(path,blob,mime){await identity();await storageSdk.uploadBytes(fileRef(path),blob,{contentType:mime,cacheControl:'private, max-age=86400'});},
    async getBlob(path){await identity();return storageSdk.getBlob(fileRef(path));},
    async deleteBlob(path){await identity();try{await storageSdk.deleteObject(fileRef(path));}catch(e){if(e.code!=='storage/object-not-found')throw e;}},
    subscribe(callback){return fs.onSnapshot(meta,()=>callback(),()=>callback());},
    close,
  };
}
