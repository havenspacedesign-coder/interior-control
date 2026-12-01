import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const playwright=process.env.PLAYWRIGHT_MODULE;
const origin='http://127.0.0.1:4180';
const entry=origin+'/case-learning-harness';
const html=`<!doctype html><meta charset="utf-8"><main id="panel-ai-database"></main>
<style>body{--border:#ddd;--surface:white;--text:#222;--text2:#555;--r:8px}</style>
<script type="module">
  import {mountAiDatabase} from '/app/features/ai-database/index.js';
  const app=mountAiDatabase(document.querySelector('main'),{
    user:()=>({uid:'synthetic-manager'}),canManage:()=>true,
    getIdToken:()=>{throw Error('The local preview must never request a production token.');},
  });

  app.render();
</script>`;

test('local browser saves questions, incremental answers, edits and suggestion confirmation across reloads',
  {skip:!playwright,timeout:45000},async()=>{
    const {chromium}=createRequire(import.meta.url)(playwright);
    const browser=await chromium.launch({channel:'chrome',headless:true});
    try{
      const page=await browser.newPage({viewport:{width:1180,height:850}});
      const cloudCalls=[];
      await page.route('**/*',route=>{
        const url=route.request().url();
        if(url===entry)return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
        if(!url.startsWith(origin+'/')||url.includes('/api/')){
          cloudCalls.push(url);return route.abort();
        }
        return route.continue();
      });
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      const queue=page.locator('[data-learning-queue]'),history=page.locator('[data-learning-history]');
      const generate=history.locator('[data-learning-action="generate"]');
      const select=()=>page.getByRole('navigation').getByRole('button',{name:'虛構學習案例',exact:true}).click();
      await page.goto(entry);
      await page.locator('[data-action="case.create"]').first().click();
      const popup=page.locator('dialog[open]');
      await popup.locator('input[name=value]').fill('虛構學習案例');
      await popup.getByRole('button',{name:'儲存',exact:true}).click();
      await generate.waitFor();
      assert.match(await queue.innerText(),/沒有待回答問題/);
      await generate.click();
      await queue.getByText('這個示範案件最優先解決的使用需求是什麼？').waitFor();
      assert.equal(await queue.locator('form').count(),2);
      assert.equal(await generate.isDisabled(),true);

      await page.reload();await select();
      await queue.locator('form').first().locator('textarea').fill('初版：改善進門的收納。');
      await queue.getByRole('button',{name:'儲存回答',exact:true}).first().click();
      await history.getByText('初版：改善進門的收納。',{exact:true}).first().waitFor();
      assert.equal(await queue.locator('form').count(),1);
      assert.equal(await generate.isDisabled(),true);

      await history.getByText('編輯回答',{exact:true}).click();
      await history.locator('textarea[name=answer]').fill('新版：保留通行寬度，再安排收納。');
      await history.getByRole('button',{name:'儲存新版回答'}).click();
      await history.getByText('新版：保留通行寬度，再安排收納。',{exact:true}).first().waitFor();
      await history.getByText('回答版本紀錄（2）').click();
      assert.equal(await history.getByText('初版：改善進門的收納。',{exact:true}).isVisible(),true);
      assert.match(await queue.innerText(),/案件背景 .*提問理由/su);
      await queue.getByRole('button',{name:'略過／無效問題',exact:true}).click();
      await queue.getByText('目前沒有待回答問題。').waitFor();
      assert.equal(await generate.isEnabled(),true);
      await history.getByText('已略過／無效問題（1）',{exact:true}).click();
      await history.getByText('選擇主要材料時，需要優先考量哪些使用或保養條件？').waitFor();
      await generate.click();
      await queue.getByText('這個案件現場安裝前，有哪些條件值得先核對？').waitFor();
      assert.equal(await queue.locator('form').count(),2);
      assert.equal(await queue.getByText('這個示範案件最優先解決的使用需求是什麼？').count(),0);
      await history.getByText('AI 建議公司共用',{exact:true}).click();
      await history.locator('textarea[name=conditions]').fill('限玄關寬度與使用需求相同的案件。');
      await history.getByRole('button',{name:'確認為公司共用'}).click();
      await history.getByText(/已確認為公司共用｜適用條件/).waitFor();
      await page.reload();await select();
      await history.getByText(/限玄關寬度與使用需求相同的案件/).waitFor();
      await history.getByText('已略過／無效問題（1）',{exact:true}).waitFor();
      assert.equal(await queue.locator('form').count(),2);
      assert.deepEqual(cloudCalls,[]);
      assert.deepEqual(errors,[]);
    }finally{await browser.close();}
  });

test('the learning screen distinguishes zero model questions from zero questions surviving filters',
  {skip:!playwright,timeout:20000},async()=>{
    const {chromium}=createRequire(import.meta.url)(playwright);
    const browser=await chromium.launch({channel:'chrome',headless:true});
    try{
      const page=await browser.newPage();
      const screen=origin+'/case-learning-zero-harness';
      const responses=[
        {rawQuestions:0,context:{pdfCount:3,verifiedRows:0,drawingPages:0},rejected:{}},
        {rawQuestions:5,rejected:{duplicate_skipped:2,drawing_page_unavailable:3}},
      ];
      await page.route('**/*',route=>{
        const url=route.request().url();
        if(url===screen)return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html>
          <main><div data-learning-history></div><div data-learning-queue></div></main>
          <script type="module">
          import {createLearningController} from '/app/features/ai-database/learning.js';
          const state={cases:[{id:'case-a',contentRevision:9}],answerRevisions:[],questions:
            Array.from({length:5},(_,i)=>({id:'q'+i,caseId:'case-a',batch:1,status:'skipped',originalQuestion:'Skipped '+i}))};
          createLearningController(document.querySelector('main'),{getCaseId:()=> 'case-a',
            getState:()=>state,getMode:()=> 'production',canManage:()=>true,canAct:()=>true,
            hasUnsavedCase:()=>false,getIdToken:()=> 'synthetic-token',
            commit:()=>{throw Error('An empty batch must not be saved');}}).render();
          </script>`});
        if(url===origin+'/api/ai-case-analyze'){
          assert.equal(route.request().postDataJSON().previousBatch,1);
          return route.fulfill({json:{learning:{previousBatch:1,sourceRevision:9,questions:[],suggestions:[],diagnostics:responses.shift()}}});
        }
        return url.startsWith(origin+'/')?route.continue():route.abort();
      });
      await page.goto(screen);
      const generate=page.getByRole('button',{name:'繼續 AI 學習'});
      await generate.click();
      await page.getByRole('status').filter({hasText:/模型本次回傳 0 題.*0 筆已驗證知識/u}).waitFor();
      await generate.click();
      await page.getByRole('status').filter({hasText:/模型產生 5 題.*辨識紀錄 3 題.*略過的題目重複 2 題/u}).waitFor();
      assert.equal(await page.getByText('已略過／無效問題（5）').count(),1);
      assert.equal(await generate.isEnabled(),true);
    }finally{await browser.close();}
  });
