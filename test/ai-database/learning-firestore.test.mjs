import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {assertFails,initializeTestEnvironment} from '@firebase/rules-unit-testing';
import * as fs from 'firebase/firestore';
import {createProductionStore} from '../../app/features/ai-database/firebase-store.js';

const host=process.env.FIRESTORE_EMULATOR_HOST;
test('Firestore learning records persist across administrator sessions and reject non-managers',
  {skip:!host,timeout:30000},async()=>{
    const port=Number(host.match(/^127\.0\.0\.1:(\d{1,5})$/)?.[1]);
    assert.ok(port,'Use a local emulator');
    const rules=await readFile(process.env.AIDB_REVIEW_RULES_FILE??new URL('../../firestore.rules',import.meta.url),'utf8');
    const projectId='demo-ai-learn-'+randomUUID().slice(0,8);
    const env=await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port,rules}});
    try{
      const accounts={manager:{role:'manager',status:'active'},admin:{role:'admin',status:'active'},
        staff:{role:'staff',status:'active'},resigned:{role:'manager',status:'resigned'}};
      await env.withSecurityRulesDisabled(async context=>{
        const db=context.firestore();
        await Promise.all(Object.entries(accounts).map(([uid,data])=>fs.setDoc(fs.doc(db,'members',uid),data)));
      });
      const storeFor=uid=>createProductionStore({db:env.authenticatedContext(uid).firestore(),auth:{currentUser:{uid}},fs});
      const manager=storeFor('manager'),admin=storeFor('admin');
      let snapshot=await manager.load();
      snapshot=await manager.commit({type:'case.create',payload:{id:'case-a',categoryId:'cases',fields:{name:'虛構案例'}}},snapshot.revision);
      const db=env.authenticatedContext('manager').firestore();
      const latest=fs.doc(db,'aiDbCases','case-a','aiKnowledge','latest');
      const history=fs.doc(db,'aiDbCases','case-a','aiKnowledgeRuns','existing');
      await fs.setDoc(latest,{verified:true});await fs.setDoc(history,{status:'complete'});
      snapshot=await manager.commit({type:'learning.batch',payload:{id:'case-a',previousBatch:0,sourceRevision:1,
        questions:[{topicKey:'layout',originalQuestion:'如何決定配置？',category:'design',sources:['basic']}],
        questionIds:['q1']}},snapshot.revision);
      const loaded=await admin.load();
      assert.equal(loaded.questions[0].status,'pending');
      const answer={type:'learning.answer',payload:{id:'case-a',questionId:'q1',answerRevisionId:'v1',
        expectedRevisionId:null,answer:'優先保留通行空間。'}};
      const answered=await admin.commit(answer,loaded.revision);
      const edit={type:'learning.answer',payload:{...answer.payload,expectedRevisionId:'v1',answerRevisionId:'v2',answer:'先確認通行及門片開啟空間。'}};
      await manager.commit(edit,answered.revision);
      const restored=await storeFor('admin').load();
      assert.deepEqual(restored.answerRevisions.map(row=>row.id).sort(),['v1','v2']);
      assert.equal(restored.knowledge.find(row=>row.id==='learning_q1').sourceAnswerRevisionId,'v2');
      assert.equal((await fs.getDocFromServer(latest)).data().verified,true);
      assert.equal((await fs.getDocFromServer(history)).data().status,'complete');
      for(const uid of ['staff','resigned',null]){
        const denied=(uid?env.authenticatedContext(uid):env.unauthenticatedContext()).firestore();
        for(const [collection,id] of [['aiDbQuestions','q1'],['aiDbAnswerRevisions','v1'],['aiDbKnowledge','learning_q1']]){
          const ref=fs.doc(denied,collection,id);
          await assertFails(fs.getDocFromServer(ref));
          await assertFails(fs.setDoc(ref,{unauthorized:true}));
        }
      }
    }finally{await env.cleanup();}
  });
