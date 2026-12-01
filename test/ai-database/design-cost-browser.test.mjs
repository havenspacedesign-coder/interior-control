import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const playwright=process.env.PLAYWRIGHT_MODULE;
const origin='http://127.0.0.1:4180';
const entry=origin+'/case-cost-harness';
const html=`<!doctype html><meta charset="utf-8"><main></main>
<style>body{--border:#ddd;--surface:white;--text:#222;--text2:#555;--r:8px}</style>
<script type="module">
  import {mountAiDatabase} from '/app/features/ai-database/index.js';
  import {createLocalStore} from '/app/features/ai-database/store.js';
  const user=()=>({uid:'synthetic-manager',role:'manager',status:'active'});
  const store=await createLocalStore(user);
  if(!(await store.load()).cases.length){
    await store.commit({type:'case.create',payload:{id:'cost-case',categoryId:'cases',fields:{name:'虛構電視牆案件'}}},0);
    await store.commit({type:'file.add',payload:{id:'cost-case',file:{id:'quote-a',caseId:'cost-case',kind:'quote',
      name:'範例報價.pdf',size:100,storagePath:'local-quote',version:1}}},1);
  }
  const proof={source:'quote',sourceId:'quote-a',page:2,quote:'木皮 2 ㎡ 小計 18000'};
  store.loadDesignCostEvidence=async()=>({runId:'run-a',knowledgeSave:{publication:{trustedRunId:'run-a'}},
    evidencePolicyVersion:1,sources:[{fileId:'quote-a',kind:'quote'}],sections:{work:[
      {verificationStatus:'verified',referenceEligible:true,citations:[proof],evidence:[proof],
        claim:{kind:'amount',subject:'木皮',value:18000,unit:'TWD'}},
      {verificationStatus:'needs_review',referenceEligible:false,citations:[proof],evidence:[proof],
        claim:{kind:'amount',subject:'未驗證品項',value:99999,unit:'TWD'}},
    ]}});
  mountAiDatabase(document.querySelector('main'),{user,canManage:()=>true,createStore:()=>store}).render();
</script>`;

test('managers can import a verified quote, record a shared cost and reopen a saved case',
  {skip:!playwright,timeout:25000},async()=>{
    const {chromium}=createRequire(import.meta.url)(playwright);
    const browser=await chromium.launch({channel:'chrome',headless:true});
    const blocked=[];
    try{
      const page=await browser.newPage({viewport:{width:390,height:844}});
      await page.route('**/*',route=>{
        const url=route.request().url();
        if(url===entry)return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
        if(!url.startsWith(origin+'/')||url.includes('/api/')){blocked.push(url);return route.abort();}
        return route.continue();
      });
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      const selectCase=()=>page.getByRole('navigation').getByRole('button',{name:'虛構電視牆案件',exact:true}).click();
      await page.goto(entry);
      await selectCase();
      const cost=page.getByRole('button',{name:'＋新增電視牆案例'});
      await cost.click();
      const dialog=page.locator('dialog[open]');
      await dialog.getByLabel('施工位置與範圍').fill('客廳靠窗');
      await dialog.getByRole('button',{name:'讀取已驗證工項'}).click();
      await dialog.getByRole('button',{name:'加入選取工項'}).click();
      assert.deepEqual(await dialog.locator('[data-cost-options] option').allTextContents(),['木皮 · 第 2 頁 · 18,000 元']);
      assert.equal(await dialog.getByLabel('金額（新台幣）',{exact:true}).inputValue(),'18000');
      assert.equal(await dialog.getByLabel('金額（新台幣）',{exact:true}).getAttribute('readonly'),'');
      await dialog.getByLabel('計價範圍').selectOption('shared');
      await dialog.getByLabel('價格類型').selectOption('shared');
      await dialog.getByLabel('木皮',{exact:true}).check();
      await dialog.getByLabel('圓弧',{exact:true}).check();
      await dialog.getByLabel('包含的施工內容',{exact:true}).fill('整組木作底板');
      await dialog.getByLabel('不包含的施工內容',{exact:true}).fill('配線');
      await dialog.getByLabel('我已核對金額、來源與施工範圍').check();
      await dialog.getByRole('button',{name:'儲存案例'}).click();
      await page.getByText('電視牆｜客廳靠窗',{exact:true}).waitFor();
      await page.reload();
      await selectCase();
      const cards=page.locator('[data-design-cost-cards]');
      await cards.getByText('無法獨立計價 · 管理員已確認',{exact:true}).waitFor();
      await cards.getByText('成本與來源',{exact:true}).click();
      await cards.getByRole('button',{name:'範例報價.pdf · 第 2 頁'}).waitFor();
      await cards.getByRole('button',{name:'編輯',exact:true}).click();
      await dialog.getByLabel('施工位置與範圍').fill('客廳主牆');
      await dialog.getByRole('button',{name:'儲存案例'}).click();
      await cards.getByText('電視牆｜客廳主牆',{exact:true}).waitFor();
      assert.deepEqual(errors,[]);
      assert.deepEqual(blocked,[]);
    }finally{await browser.close();}
  });
