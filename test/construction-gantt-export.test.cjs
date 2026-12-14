const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { PDFDocument } = require(process.env.GANTT_TEST_PDF_LIB || 'pdf-lib');
const browserOptions = require('./fixtures/local-chromium.cjs');

const origin = 'http://127.0.0.1:4180';
const firstDate = '2026-12-20';
const lastDate = '2027-08-01';
const fixture = `
window.seedGanttExport = () => {
  const stages = ['木作測試工程','水電測試工程',...Array.from({length:26},(_,index)=>'測試工程 '+index)];
  S.bibleOrder = [...getBibleStages().slice(0,16),...stages];
  S.bible[stages[0]]={before:['未完成項目'],during:[],after:[]};
  S.dateColors={'2026-12-31':{dayType:'holiday'},'2027-01-02':{dayType:'work'}};
  const project=S.projects.find(project=>project.id==='local-demo-project');
  const number=projectStageDayNumber('2026-12-20');
  project.progressMonths={};
  project.schedule=Array.from({length:225},(_,index)=>({date:ganttDateAt(number+index),stage:stages[0]}));
  project.schedule.push(
    {date:'2026-12-31',stage:stages[0],note:'內部實際備註<script>bad()</script>'},
    {date:'2026-12-31',stage:stages[0],note:['第二筆實際備註',...Array(65).fill('長備註'),'備註結尾'].join(String.fromCharCode(10))},
    {date:'2027-01-01',stage:stages[1],note:'跨年實際備註'}
  );
  S.projects.push({id:'gantt-other-export',status:'done',name:'另一個案件',schedule:[
    {date:'2026-12-31',stage:stages[0],note:'另一案保密資料'}
  ]});
  renderActive();
};
window.seedGanttExportPlan=()=>ganttLocalPlanStore.writePlan('local-demo-project',[
  {type:'add',stage:'木作測試工程',date:'2026-12-31',note:'預計公開測試備註'},
  {type:'add',stage:'木作測試工程',date:'2027-01-01',note:'預計跨年備註'}
]);
window.exportStorageSnapshot=()=>({storage:{...localStorage},schedule:structuredClone(S.projects)});
`;

async function assertNativePdf(browser,markup,expected,dimensions){
  const context=await browser.newContext();
  try{
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();
    await page.setContent(markup,{waitUntil:'load'});
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    await page.emulateMedia({media:'print'});
    const bounds=await page.locator('[data-print-page]').evaluateAll(sheets=>sheets.map(sheet=>({
      height:sheet.getBoundingClientRect().height,
      content:[...sheet.children].map(node=>[node.tagName,node.getBoundingClientRect().height])
    })));
    const pdf=await PDFDocument.load(await page.pdf({preferCSSPageSize:true,printBackground:true}));
    assert.equal(pdf.getPageCount(),expected,JSON.stringify(bounds));
    for(const sheet of pdf.getPages()){
      const {width,height}=sheet.getSize();
      assert.ok(Math.abs(width-dimensions[0]*72/25.4)<2);
      assert.ok(Math.abs(height-dimensions[1]*72/25.4)<2);
    }
  }finally{
    await context.close();
  }
}

test('Gantt export settings, complete date/row pagination, private notes and native A3/A4 landscape PDF', {timeout:60000}, async () => {
  const browser=await chromium.launch(browserOptions);
  try{
    const context=await browser.newContext({viewport:{width:1308,height:901}});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname!=='/app/test-bootstrap.js')return route.continue();
      const response=await route.fetch({maxRedirects:0});
      await route.fulfill({response,body:(await response.text())+fixture});
    });
    const page=await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+08:00'));
    await page.goto(origin+'/test/index.html#progress');
    await page.locator('#local-test-btn').click();
    await page.locator('[data-tab="progress"]').click();
    await page.evaluate(()=>window.seedGanttExport());
    await page.getByRole('button',{name:'甘特圖',exact:true}).click();
    const gantt=page.locator('#progress-gantt');
    const exportButton=gantt.getByRole('button',{name:'列印／PDF',exact:true});
    assert.equal(await exportButton.isEnabled(),false);
    await gantt.getByRole('button',{name:'編輯',exact:true}).click();
    await gantt.locator('[data-gantt-range]').evaluate((form,start)=>{
      form.elements.start.value=start;
      form.elements.end.value='2027-08-02';
      form.elements.end.dispatchEvent(new Event('change',{bubbles:true}));
    },firstDate);
    await gantt.locator('[aria-busy="false"]').waitFor();
    await gantt.getByLabel('結束日',{exact:true}).fill(lastDate);
    await gantt.locator('[aria-busy="false"]').waitFor();
    await page.evaluate(()=>window.seedGanttExportPlan());
    await gantt.locator('[data-gantt-zoom="large"]').click();
    await gantt.locator('[data-gantt-scroll]').press('End');
    const before=await page.evaluate(()=>window.exportStorageSnapshot());

    await exportButton.click();
    const dialog=gantt.getByRole('dialog',{name:'甘特圖列印／PDF'});
    const print=dialog.getByRole('button',{name:'列印或另存 PDF'});
    const frame=dialog.frameLocator('iframe');
    const frameElement=dialog.locator('iframe');
    const sheet=frame.locator('[data-print-page]');
    const inspect=()=>sheet.evaluateAll(pages=>pages.map(page=>({
      dates:[...page.querySelectorAll('[data-print-date]')].map(date=>date.dataset.printDate),
      groups:[...page.querySelectorAll('tbody')].map(row=>({
        name:row.querySelector('.trade').textContent,
        types:[...row.rows].map(row=>row.dataset.printKind),
        colors:[...row.querySelectorAll('.scheduled')].map(cell=>getComputedStyle(cell).backgroundColor)
      })),
      footer:page.querySelector('footer').textContent
    })));
    const preview=async()=>{
      await dialog.getByRole('button',{name:'產生預覽'}).click();
      await frame.locator('[data-print-page="1"] footer').waitFor();
      assert.equal(await print.isEnabled(),true);
    };
    await dialog.getByRole('button',{name:'產生預覽'}).press('Control+z');
    assert.equal(await gantt.getByLabel('結束日',{exact:true}).inputValue(),lastDate);
    assert.equal(await dialog.getByLabel('紙張大小').evaluate(input=>input.value),'A3');
    assert.equal(await dialog.getByLabel('匯出日期範圍').evaluate(input=>input.value),'full');
    assert.equal(await dialog.getByLabel('每日工程備註文字').isChecked(),false);
    assert.equal(await dialog.getByLabel('施工寶典未完成數量').isChecked(),false);
    await preview();
    const a3=await inspect();
    const dates=a3.filter(page=>page.groups.some(group=>group.name==='木作測試工程')).flatMap(page=>page.dates);
    assert.equal(dates.length,225);
    assert.equal(new Set(dates).size,225);
    assert.equal(dates[0],firstDate);
    assert.equal(dates.at(-1),lastDate);
    assert.deepEqual(dates,[...dates].sort());
    const firstDateGroups=a3.filter(page=>page.dates[0]===firstDate).flatMap(page=>page.groups);
    assert.equal(firstDateGroups.length,29);
    assert.ok(firstDateGroups.every(group=>group.types.join(',')==='planned,actual'));
    assert.equal(firstDateGroups.at(-1).name,'無');
    assert.ok(a3.every((page,index)=>page.footer===`第 ${index+1} 頁 / 共 ${a3.length} 頁`));
    const markup=await frameElement.getAttribute('srcdoc');
    assert.doesNotMatch(markup,/內部實際備註|預計公開測試備註|另一案保密資料|另一個案件|寶典|復原|機器狗/);
    assert.match(markup,/天數<br>差異/);
    assert.ok(await frame.locator('[data-print-date="2026-12-31"].holiday').count());
    assert.equal(await frame.locator('[data-print-date="2027-01-02"].holiday').count(),0);
    assert.ok(a3.some(page=>page.groups.some(group=>new Set(group.colors).size===2)));
    await frame.locator('body').evaluate(body=>{
      body.ownerDocument.defaultView.print=()=>{body.dataset.printInvoked='true';};
    });
    await print.click();
    assert.equal(await frame.locator('body').getAttribute('data-print-invoked'),'true');
    await assertNativePdf(browser,markup,a3.length,[420,297]);

    await dialog.getByLabel('紙張大小').selectOption('A4');
    await dialog.getByLabel('匯出內容').selectOption('planned');
    await dialog.getByLabel('匯出日期範圍').selectOption('custom');
    await dialog.getByLabel('匯出起始日').fill('2026-12-19');
    await dialog.getByLabel('匯出結束日').fill('2027-01-02');
    await dialog.getByRole('button',{name:'產生預覽'}).click();
    assert.match(await dialog.getByRole('alert').innerText(),/須在案件/);
    assert.equal(await frameElement.count(),0);
    await dialog.getByLabel('匯出起始日').fill('2026-12-31');
    await dialog.getByLabel('每日工程備註文字').check();
    await dialog.getByLabel('施工寶典未完成數量').check();
    await preview();
    const a4=await inspect();
    const a4Markup=await frameElement.getAttribute('srcdoc');
    assert.doesNotMatch(a4Markup,/實際|天數<br>差異|另一個案件|另一案保密資料/);
    assert.match(a4Markup,/預計公開測試備註|預計跨年備註/);
    assert.match(a4Markup,/寶典<br>未完成/);
    assert.deepEqual(a4[0].dates,['2026-12-31','2027-01-01','2027-01-02']);
    await assertNativePdf(browser,a4Markup,a4.length,[297,210]);

    await dialog.getByLabel('匯出內容').selectOption('actual');
    await dialog.getByLabel('工程天數及差異').uncheck();
    await preview();
    const actualMarkup=await frameElement.getAttribute('srcdoc');
    assert.doesNotMatch(actualMarkup,/預計公開測試備註|預計進度|天數|<script>/);
    const text=await frame.locator('body').innerText();
    assert.match(text,/內部實際備註<script>bad\(\)<\/script>/);
    assert.match(text,/第二筆實際備註/);
    assert.match(text,/備註結尾/);
    assert.equal(text.match(/長備註/g).length,65);
    assert.match(text,/跨年實際備註/);
    const actualSheets=await sheet.count();
    assert.ok(await frame.getByRole('heading',{name:'每日工程備註'}).count()>1);
    await assertNativePdf(browser,actualMarkup,actualSheets,[297,210]);
    console.log(`Native PDF pages: A3 225 days = ${a3.length}; A4 planned = ${a4.length}; A4 actual with long notes = ${actualSheets}.`);
    await dialog.getByRole('button',{name:'關閉',exact:true}).click();
    assert.equal(await frameElement.count(),0);
    assert.deepEqual(await page.evaluate(()=>window.exportStorageSnapshot()),before);
  }finally{
    await browser.close();
  }
});
