const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browserOptions = require('./fixtures/local-chromium.cjs');

const origin = 'http://127.0.0.1:4180';
const fixture = `
const ganttWatchCounts=new Map();
const browserGanttStore=getGanttPlanStore;
getGanttPlanStore=()=>{
  const store=browserGanttStore();
  return {...store,watch(id,month,...rest){
    const key=id+':'+(month||'meta');
    const stop=store.watch(id,month,...rest);
    ganttWatchCounts.set(key,(ganttWatchCounts.get(key)||0)+1);
    return ()=>{
      ganttWatchCounts.set(key,ganttWatchCounts.get(key)-1);
      stop();
    };
  }};
};
window.ganttWatchStatus=()=>[...ganttWatchCounts].filter(([,count])=>count>0);
window.ganttTestPlan=operations=>ganttLocalPlanStore.writePlan('local-demo-project',operations);
window.ganttTestActual=operations=>writeGanttActual('local-demo-project',operations);
window.ganttTestMonthWrite=date=>addEvFromStage('local-demo-project',date,'驗收木作');
window.ganttTestRead=()=>{
  const id='local-demo-project';
  return {
    actual:progressAllSchedule(findProgressProject(id)),
    planned:Object.values(ganttLocalPlan(id).months||{}).flatMap(month=>month.entries),
    ...Object.fromEntries(Object.entries(ganttHistoryForKey(ganttHistoryKey(id))).map(([name,items])=>[name,items.length]))
  };
};
window.ganttTestFailPlan=()=>{
  const save=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
    if(key!==LOCAL_PREVIEW_STATE_KEY)return save.call(this,key,value);
    Storage.prototype.setItem=save;
    throw new Error('模擬寫入失敗');
  };
};
window.ganttTestDateUpdate=()=>{
  S.dateColors['2027-01-02']={dayType:'holiday',note:'同步假日'};
  renderProgress();
};
window.seedGanttBrowserTest = () => {
  const design = getBibleStages().slice(0,16);
  const work = ['驗收木作','驗收泥作','空白工種', ...Array.from({length:16},(_,i)=>'測試工種 '+i)];
  S.bibleOrder=[...design,...work];
  for(const stage of work) S.bible[stage]={before:['驗收檢核'],during:[],after:[]};
  const project=S.projects.find(item=>item.id==='local-demo-project');
  project.schedule=[
    {date:'2026-12-29',stage:work[0],note:'原始備註一',_progressItemId:'one',completed:true},
    {date:'2026-12-29',stage:work[0],note:'同日第二筆',_progressItemId:'two',bg:'#123456'},
    {date:'2026-12-30',stage:work[0],_progressItemId:'three'},
    {date:'2027-01-02',stage:work[0],_progressItemId:'four'},
    ...['2026-12-31','2027-01-01','2027-01-02'].map(date=>({date,stage:work[1]})),
    {date:'2026-12-29',stage:'無'},{date:'2026-12-30',label:'舊工程名稱'},
    {date:'2027-01-02',stage:work[0],note:'已被月份陣列取代的舊紀錄'}
  ];
  project.progressMonths={'2027-01':{schedule:project.schedule.filter(item=>item.date.startsWith('2027-')&&!item.note)}};
  S.projects.push({id:'gantt-done',name:'甘特完工測試案件',status:'done',progressLegacyClosedMonth:'2026-11',
    schedule:[{date:'2026-11-21',stage:work[0],note:'完工案件備註'}]});
  S.projects.push({id:'gantt-archived',name:'甘特封存測試案件',status:'done',progressArchived:true});
  S.projects.push({id:'gantt-other',name:'另一施工中測試案件',status:'prog',schedule:[]});
  S.checks[project.id+'_'+work[1]]=[{done:true}];
  S.dateColors={'2026-12-31':{dayType:'holiday',note:'公司休假'},'2027-01-02':{dayType:'work',note:'補班'}};
  renderActive();
};
window.inspectGanttBrowserTest = () => {
  const project=S.projects.find(item=>item.id==='local-demo-project');
  return {project,duplicate:ganttProjectSchedule(project).rows[0].actual.get('2026-12-29')};
};
`;

test('Gantt renders shared schedules and releases subscriptions across view changes', async () => {
  const browser = await chromium.launch(browserOptions);
  try {
    const context = await browser.newContext({ viewport: { width: 1308, height: 901 } });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname !== '/app/test-bootstrap.js') return route.continue();
      const response = await route.fetch({ maxRedirects: 0 });
      await route.fulfill({ response, body: (await response.text()) + fixture });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+08:00'));
    await page.goto(origin+'/test/index.html#progress');
    await page.locator('#local-test-btn').click();
    await page.locator('[data-tab="progress"]').click();
    await page.evaluate(() => window.seedGanttBrowserTest());
    const before = await page.evaluate(() => window.inspectGanttBrowserTest());
    assert.deepEqual(before.duplicate.map(item => item._progressItemId), ['one', 'two']);
    assert.equal(before.duplicate[1].bg, '#123456');

    const openGantt = () => page.getByRole('button', { name: '甘特圖', exact: true }).click();
    await openGantt();
    const gantt = page.locator('#progress-gantt');
    await gantt.locator('[data-gantt-project]').waitFor();
    const start = gantt.getByLabel('起始日',{exact:true});
    const end = gantt.getByLabel('結束日',{exact:true});
    const apply = () => gantt.locator('[data-gantt-scroll][aria-busy="false"]').waitFor();
    const project = gantt.getByLabel('案件', { exact: true });
    assert.equal(await project.getByText('甘特完工測試案件').count(),0);
    assert.equal(await project.getByText('甘特封存測試案件').count(), 0);
    assert.equal(await gantt.getByRole('table').count(), 0);

    assert.equal(await start.isDisabled(),true);
    await gantt.getByRole('button',{name:'編輯',exact:true}).click();
    await setGanttTestRange(gantt,'2026-12-20','2027-08-01');
    await apply();
    await page.evaluate(()=>window.ganttTestPlan([
      ...['2026-12-29','2026-12-30','2026-12-31','2027-01-02'].map(date=>({type:'add',stage:'驗收木作',date})),
      ...['2026-12-31','2027-01-01'].map(date=>({type:'add',stage:'驗收泥作',date})),
      ...['2026-12-29','2026-12-30'].map(date=>({type:'add',stage:'無',date}))
    ]));
    const date = ds => gantt.locator(`[data-gantt-date="${ds}"]`);
    assert.equal(await gantt.locator('[data-gantt-date]').count(), 225);
    assert.match(await date('2026-12-31').getAttribute('class'), /gantt-holiday.*gantt-today/);
    assert.doesNotMatch(await date('2027-01-02').getAttribute('class'), /gantt-holiday/);
    assert.match(await date('2027-01-03').getAttribute('class'), /gantt-holiday/);
    await page.evaluate(()=>window.ganttTestDateUpdate());
    assert.match(await date('2027-01-02').getAttribute('class'), /gantt-holiday/);
    assert.match(await gantt.locator('.gantt-month').nth(1).innerText(), /2027 年 1 月/);
    const rows = gantt.locator('tbody');
    const counts = index => rows.nth(index).locator('[data-gantt-count]').allTextContents();
    assert.deepEqual(await counts(0), ['4', '3', '+1']);
    assert.deepEqual(await counts(1), ['2', '3', '−1']);
    assert.deepEqual(await counts(2), ['0', '0', '—']);
    assert.deepEqual(await counts(await rows.count()-1), ['2', '2', '0']);
    assert.equal(await rows.last().locator('[data-gantt-stage]').getAttribute('data-gantt-stage'), '無');
    assert.equal(await rows.nth(0).locator('.gantt-actual .gantt-block').count(), 2);
    const note = rows.nth(0).locator('.gantt-actual [data-gantt-note-date="2026-12-29"]');
    await note.hover();
    const tooltip=gantt.getByRole('tooltip');
    assert.match(await tooltip.innerText(), /2026-12-29[\s\S]*原始備註一[\s\S]*同日第二筆/);
    assert.equal(await rows.nth(1).locator('.gantt-planned [data-gantt-start="2026-12-31"][data-gantt-end="2027-01-01"]').count(), 1);
    assert.equal(await rows.nth(0).locator('.pend-r').innerText(), '1');
    assert.equal(await rows.nth(1).locator('.pend-g').innerText(), '✓');
    await rows.nth(0).locator('[data-gantt-check]').click();
    const modal=page.locator('#modal');
    await modal.locator('.ck-btn').first().click();
    await rows.nth(0).locator('.pend-g').waitFor();
    await modal.locator('.ck-btn').first().click();
    await rows.nth(0).locator('.pend-r').waitFor();
    await modal.getByRole('button',{name:'關閉',exact:true}).click();

    for (const [level,width] of [['small',30],['normal',44],['large',62]]) {
      await gantt.locator(`[data-gantt-zoom="${level}"]`).click();
      assert.equal(Math.round((await date('2026-12-31').boundingBox()).width), width);
    }
    const scroll = gantt.locator('[data-gantt-scroll]');
    const heading = gantt.locator('.gantt-heading');
    const fixed = await heading.boundingBox();
    await scroll.evaluate(node => { node.scrollLeft=900; node.scrollTop=230; });
    const scrolled = await heading.boundingBox();
    assert.ok(Math.abs(scrolled.x-fixed.x)<2 && Math.abs(scrolled.y-fixed.y)<2);
    await gantt.getByRole('button', { name: '回到今日' }).click();
    assert.ok(Math.abs((await date('2026-12-31').boundingBox()).x-(scrolled.x+scrolled.width))<3);

    await end.fill('2026-12-28');
    await apply();
    assert.match(await gantt.getByRole('alert').innerText(), /預計.*驗收木作[\s\S]*實際.*驗收木作/);
    assert.equal(await gantt.locator('[data-gantt-date]').count(), 225);
    await end.fill('2026-12-19');
    await apply();
    assert.match(await gantt.getByRole('alert').innerText(), /結束日不得早於起始日/);
    await end.fill('2027-08-02');
    await apply();
    assert.equal(await gantt.locator('[data-gantt-date]').count(), 226);

    await page.evaluate(()=>window.ganttTestPlan([{type:'add',date:'2027-01-03',stage:'驗收木作',note:'永久本機計畫'}]));
    await rows.nth(0).locator('.gantt-planned [data-gantt-note-date="2027-01-03"]').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.ganttWatchStatus()),[
      ['local-demo-project:meta',1],['local-demo-project:2026-12',1],['local-demo-project:2027-01',1]
    ]);
    await project.selectOption('gantt-other');
    assert.equal(await gantt.getByRole('button',{name:'編輯',exact:true}).count(),1);
    assert.equal(await gantt.locator('.gantt-planned .gantt-block').count(),0);
    assert.equal((await page.evaluate(()=>window.ganttWatchStatus())).length,1);
    await project.selectOption('local-demo-project');
    await gantt.getByRole('button',{name:'編輯',exact:true}).click();
    assert.equal(await end.inputValue(), '2027-08-02');
    assert.equal(await project.locator('option:checked').innerText(), '本機展示案件');
    for (const name of ['復原','重做']) {
      assert.equal(await gantt.getByRole('button', { name, exact: true }).isDisabled(), name!=='復原');
    }
    await gantt.getByLabel('結束日',{exact:true}).press('Control+z');
    await page.keyboard.press('Delete');
    assert.deepEqual(await page.evaluate(() => window.inspectGanttBrowserTest()), before);
    await page.evaluate(()=>window.ganttTestMonthWrite('2027-08-03'));
    await gantt.getByRole('status').filter({hasText:'範圍外仍有實際工程安排'}).waitFor();
    assert.match(await gantt.getByRole('status').filter({hasText:'範圍外仍有實際工程安排'}).innerText(), /2027-08-03/);
    await page.evaluate(()=>window.ganttTestActual([{type:'add',date:'2027-01-05',stage:'驗收木作',note:'從甘特同步'}]));
    await rows.nth(0).locator('.gantt-actual [data-gantt-note-date="2027-01-05"]').waitFor();
    await page.evaluate(()=>window.ganttTestActual([{type:'add',date:'2026-12-31',stage:'驗收木作',note:'當月可驗證的共用排程'}]));

    await page.setViewportSize({width:390,height:844});
    assert.ok((await scroll.boundingBox()).width<390);
    assert.ok((await heading.boundingBox()).width<200);
    const viewSwitcher=page.locator('#panel-progress .wctrl > .seg');
    const mobileSwitchPosition=await viewSwitcher.boundingBox();
    await page.getByRole('button',{name:'月視圖',exact:true}).click();
    assert.deepEqual(await viewSwitcher.boundingBox(),mobileSwitchPosition);
    assert.ok((await page.locator('#pn-formula-bar').boundingBox()).y>=mobileSwitchPosition.y+mobileSwitchPosition.height);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await page.getByRole('button',{name:'甘特圖',exact:true}).click();
    await page.setViewportSize({width:1308,height:901});
    const desktopSwitchPosition=await viewSwitcher.boundingBox();
    for (const [tab,selector] of [['月視圖','.ev-cell'],['今日總覽','.progress-main'],['各工地待辦事項','.todo-project-card']]) {
      await page.getByRole('button', { name: tab, exact: true }).click();
      await page.locator(selector).first().waitFor({state:'visible'});
      assert.deepEqual(await viewSwitcher.boundingBox(),desktopSwitchPosition);
      if(tab==='月視圖'){
        const formula=await page.locator('#pn-formula-bar').boundingBox();
        const month=await page.locator('#panel-progress .nav-row').boundingBox();
        assert.ok(formula.x+formula.width<desktopSwitchPosition.x);
        assert.ok(month.x>desktopSwitchPosition.x+desktopSwitchPosition.width);
        for(const control of [formula,month]){
          assert.ok(Math.abs(control.y+control.height/2-desktopSwitchPosition.y-desktopSwitchPosition.height/2)<=1);
        }
      }
      assert.equal(await gantt.count(), 0);
      assert.deepEqual(await page.evaluate(()=>window.ganttWatchStatus()),[]);
      if(tab==='月視圖'||tab==='今日總覽')await page.getByText('當月可驗證的共用排程',{exact:true}).waitFor();
      if(tab==='各工地待辦事項'){
        const todo=page.locator('.todo-desktop-projects [data-todo-input="local-demo-project"]');
        await todo.fill('跨頁回歸待辦');
        await todo.press('Enter');
        const item=page.locator('.todo-desktop-projects .todo-item-row').filter({hasText:'跨頁回歸待辦'});
        await item.waitFor();
        await item.getByText('⬜').click();
        await item.getByText('✅').waitFor();
        await item.getByText('✅').click();
        await item.getByText('⬜').waitFor();
        await item.click();
        await page.keyboard.press('Delete');
        await item.waitFor({state:'detached'});
        const notebook=page.locator('#global-note-box');
        if(!await notebook.isVisible())await page.getByRole('button',{name:'展開記事本'}).click();
        await notebook.fill('跨頁回歸記事');
        await notebook.press('Tab');
      }
    }
    await openGantt();
    await gantt.locator('.gantt-planned [data-gantt-note-date="2027-01-03"]').waitFor();
    await page.getByRole('button',{name:'今日總覽',exact:true}).click();
    assert.equal(await page.locator('#global-note-box').inputValue(),'跨頁回歸記事');
    await page.locator('[data-tab="bible"]').click();
    await page.locator('#panel-bible').waitFor({state:'visible'});
    assert.deepEqual(await page.evaluate(()=>window.ganttWatchStatus()),[]);
    await page.reload();
    await page.locator('[data-tab="progress"]').click();
    await openGantt();
    await gantt.locator('[data-gantt-project]').waitFor();
    assert.equal(await end.inputValue(), '2027-08-02');
    assert.equal(await gantt.locator('[data-gantt-zoom="large"]').getAttribute('aria-pressed'),'true');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('native mouse editing, confirmation, history and rollback on a long Gantt', async () => {
  const browser=await chromium.launch(browserOptions);
  try{
    const context=await browser.newContext({viewport:{width:1600,height:920}});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname!=='/app/test-bootstrap.js')return route.continue();
      const response=await route.fetch({maxRedirects:0});
      await route.fulfill({response,body:(await response.text())+fixture});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+08:00'));
    await page.goto(origin+'/test/index.html#progress');
    await page.locator('#local-test-btn').click();
    await page.locator('[data-tab="progress"]').click();
    await page.evaluate(()=>window.seedGanttBrowserTest());
    await page.getByRole('button',{name:'甘特圖',exact:true}).click();
    const gantt=page.locator('#progress-gantt');
    const setRange=async (start,end)=>{
      await setGanttTestRange(gantt,start,end);
      await gantt.locator('[aria-busy="false"]').waitFor();
    };
    await gantt.getByRole('button',{name:'編輯',exact:true}).click();
    await setRange('2026-12-20','2027-08-01');
    const scroll=gantt.locator('[data-gantt-scroll]');
    const alert=gantt.locator('[data-gantt-feedback]');
    const dialog=gantt.getByRole('dialog');
    const point=async(date,kind='planned',stage='驗收木作')=>{
      const a=await gantt.locator(`[data-gantt-date="${date}"]`).boundingBox();
      const b=await gantt.locator(`[data-gantt-track="${stage}"][data-gantt-kind="${kind}"]`).boundingBox();
      return [a.x+a.width/2,b.y+b.height/2];
    };
    const click=async(date,{kind,stage,button='left'}={})=>page.mouse.click(...await point(date,kind,stage),{button});
    const drag=async(from,to,{kind,stage,button='left',targetStage,beforeDrop}={})=>{
      const a=await point(from,kind,stage),b=await point(to,kind,targetStage||stage);
      await page.mouse.move(...a);
      await page.mouse.down({button});
      await page.mouse.move(...b,{steps:5});
      if(beforeDrop)await beforeDrop();
      await page.mouse.up({button});
    };
    const read=()=>page.evaluate(()=>window.ganttTestRead());
    const days=async(kind='planned',stage='驗收木作')=>[...new Set((await read())[kind]
      .filter(item=>item.stage===stage).map(item=>item.date))].sort();
    const step=async direction=>{
      await gantt.locator('[data-gantt-history="'+direction+'"]').click();
      await gantt.locator('[aria-busy="false"]').waitFor();
    };
    const note=async(date,kind='planned')=>page.mouse.dblclick(...await point(date,kind),{delay:40});
    const start='2026-12-';
    const january='2027-01-';
    const daysBetween=(first,last)=>Array.from({length:last-first+1},(_,index)=>start+String(first+index));

    await click(start+'28');
    assert.deepEqual(await days(),[start+'28']);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await days(),[]);
    await page.keyboard.press('Control+y');
    assert.deepEqual(await days(),[start+'28']);
    await note(start+'28');
    await dialog.getByRole('textbox').fill('保留的預計備註');
    const beforeTyping=await read();
    await dialog.getByRole('textbox').press('Control+z');
    assert.deepEqual(await read(),beforeTyping);
    await dialog.getByRole('textbox').fill('保留的預計備註');
    await dialog.getByRole('button',{name:'儲存備註'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal((await read()).planned[0].note,'保留的預計備註');
    await step('undo');
    assert.equal((await read()).planned[0].note,'');
    await step('redo');
    await drag(start+'31',start+'25',{targetStage:'驗收泥作',beforeDrop:async()=>{
      await gantt.locator('[data-gantt-preview="add"]').first().waitFor();
      assert.deepEqual(await days(),[start+'28']);
    }});
    assert.deepEqual(await days(),daysBetween(25,31));
    assert.deepEqual(await days('planned','驗收泥作'),[]);
    assert.equal((await read()).planned.find(item=>item.date===start+'28').note,'保留的預計備註');
    await step('undo');
    assert.deepEqual(await days(),[start+'28']);
    await step('redo');
    await drag(january+'01',january+'04');
    assert.deepEqual(await days(),[...daysBetween(25,31),...['01','02','03','04'].map(d=>january+d)]);
    await drag(start+'31',january+'02',{stage:'驗收泥作'});
    assert.deepEqual(await days('planned','驗收泥作'),[start+'31',january+'01',january+'02']);
    await drag(start+'31',start+'29',{stage:'驗收泥作'});
    assert.deepEqual(await days('planned','驗收泥作'),[start+'29',start+'30',start+'31']);
    await step('undo');
    await step('undo');

    await click(start+'27',{button:'right'});
    assert.equal((await days()).includes(start+'27'),false);
    const planTrack=gantt.locator('[data-gantt-track="驗收木作"][data-gantt-kind="planned"]');
    assert.equal(await planTrack.locator('.gantt-block').count(),2);
    await step('undo');
    assert.ok((await days()).includes(start+'27'));
    await step('redo');
    const beforeDelete=await days();
    await drag(start+'26',start+'30',{button:'right'});
    await dialog.waitFor();
    assert.match(await dialog.innerText(),/2026-12-28[\s\S]*保留的預計備註/);
    await dialog.getByRole('button',{name:'取消'}).click();
    assert.deepEqual(await days(),beforeDelete);
    await drag(start+'26',start+'30',{button:'right'});
    await dialog.getByRole('button',{name:'刪除所列全部紀錄'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(await days(),[start+'25',start+'31',...['01','02','03','04'].map(d=>january+d)]);
    await step('undo');
    assert.deepEqual(await days(),beforeDelete);
    await step('redo');

    let initial=(await read()).actual;
    await drag(start+'30',start+'20',{kind:'actual'});
    assert.match(await alert.innerText(),/超出日期範圍/);
    assert.deepEqual((await read()).actual,initial);
    await drag(start+'29',january+'01',{kind:'actual',beforeDrop:async()=>{
      await gantt.locator('[data-gantt-preview="invalid"]').first().waitFor();
    }});
    assert.match(await alert.innerText(),/重疊/);
    assert.deepEqual((await read()).actual,initial);
    await drag(start+'29',start+'30',{kind:'actual'});
    assert.deepEqual(await days('actual'),[start+'30',start+'31',january+'02']);
    await step('undo');
    assert.deepEqual(await days('actual'),[start+'29',start+'30',january+'02']);
    await drag(start+'29',start+'31',{kind:'actual'});
    assert.deepEqual(await days('actual'),[start+'31',january+'01',january+'02']);
    for(const id of ['one','two']){
      assert.deepEqual((await read()).actual.find(item=>item._progressItemId===id),
        {...initial.find(item=>item._progressItemId===id),date:start+'31'});
    }
    await step('undo');
    await step('redo');
    await step('undo');
    await drag(start+'29',start+'27',{kind:'actual'});
    assert.deepEqual(await days('actual'),[start+'27',start+'28',january+'02']);
    await step('undo');
    assert.equal(await gantt.locator('[data-gantt-history="redo"]').isEnabled(),true);

    await click(start+'29',{kind:'actual'});
    assert.equal(await gantt.locator('[data-gantt-selection]').count(),1);
    assert.equal(await dialog.count(),0);
    await page.keyboard.press('Escape');
    await note(start+'29','actual');
    assert.equal(await dialog.getByRole('textbox').count(),2);
    await dialog.getByRole('textbox').nth(0).fill('');
    await dialog.getByRole('textbox').nth(1).fill('分開保存的備註');
    await dialog.getByRole('button',{name:'儲存備註'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await gantt.locator('[data-gantt-history="redo"]').isDisabled(),true);
    let entries=(await read()).actual.filter(item=>item.stage==='驗收木作'&&item.date===start+'29');
    assert.deepEqual(entries.map(item=>item.note),['','分開保存的備註']);
    await note(start+'29','actual');
    await dialog.getByRole('textbox').nth(1).fill('');
    await dialog.getByRole('button',{name:'儲存備註'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await gantt.locator('.gantt-actual [data-gantt-note-date="2026-12-29"]').count(),0);
    await step('undo');
    await click(start+'29',{kind:'actual',button:'right'});
    assert.match(await dialog.innerText(),/2 筆[\s\S]*分開保存的備註/);
    await dialog.getByRole('button',{name:'刪除所列全部紀錄'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal((await days('actual')).includes(start+'29'),false);
    await step('undo');
    assert.equal((await read()).actual.filter(item=>['one','two'].includes(item._progressItemId)).length,2);

    const beforeFailure=await read();
    await page.evaluate(()=>window.ganttTestFailPlan());
    await click(start+'24');
    assert.match(await alert.innerText(),/模擬寫入失敗/);
    assert.deepEqual(await read(),beforeFailure);
    await drag(start+'22',start+'24',{beforeDrop:async()=>{
      await gantt.locator('[data-gantt-preview="add"]').first().waitFor();
      await page.keyboard.press('Escape');
    }});
    assert.deepEqual(await read(),beforeFailure);
    await drag(start+'22',start+'24',{beforeDrop:async()=>{
      await gantt.locator('[data-gantt-preview="add"]').first().waitFor();
      await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    }});
    assert.deepEqual(await read(),beforeFailure);
    await drag(start+'22',start+'24',{beforeDrop:async()=>page.mouse.move(3,3)});
    assert.deepEqual(await read(),beforeFailure);

    await setRange('2026-12-20','2027-08-02');
    await step('undo');
    assert.equal(await gantt.getByLabel('結束日',{exact:true}).inputValue(),'2027-08-01');
    await step('redo');
    assert.equal(await gantt.getByLabel('結束日',{exact:true}).inputValue(),'2027-08-02');
    await gantt.locator('[data-gantt-zoom="small"]').click();
    await click(start+'24',{kind:'actual'});
    assert.ok((await days('actual')).includes(start+'24'));
    assert.equal((await days()).includes(start+'24'),false);
    await step('undo');

    const visible=await scroll.boundingBox();
    const [x,y]=await point(start+'24');
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(visible.x+visible.width-12,y);
    await page.waitForFunction(()=>document.querySelector('[data-gantt-scroll]').scrollLeft>30);
    await gantt.getByLabel('案件',{exact:true}).selectOption('gantt-other');
    await page.mouse.up();
    assert.deepEqual(await days(),[start+'25',start+'31',...['01','02','03','04'].map(d=>january+d)]);
    assert.equal(await gantt.locator('[data-gantt-history="undo"]').isDisabled(),true);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

function setGanttTestRange(gantt,start,end){
  return gantt.locator('[data-gantt-range]').evaluate((form,dates)=>{
    form.elements.start.value=dates.start;
    form.elements.end.value=dates.end;
    form.elements.end.dispatchEvent(new Event('change',{bubbles:true}));
  },{start,end});
}

test('project row edits are transactional, project-specific and frozen in the closed site report', {timeout:40000}, async()=>{
  const browser=await chromium.launch(browserOptions);
  try{
    const context=await browser.newContext({viewport:{width:1308,height:901}});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname!=='/app/test-bootstrap.js')return route.continue();
      const response=await route.fetch({maxRedirects:0});
      await route.fulfill({response,body:(await response.text())+fixture+`
window.addOffscreenStage=()=>addEvFromStage('local-demo-project','2027-01-10','驗收木作');
window.ganttTestStageSnapshot=()=>({project:findProgressProject('local-demo-project'),
  plan:ganttLocalPlan('local-demo-project'),checks:S.checks});
window.ganttTestFreezeChanged=()=>{
  S.dateColors['2026-12-31']={dayType:'work'};
  S.bibleOrder=[...S.bibleOrder.slice(0,16),...S.bibleOrder.slice(16).reverse()];
};
`});
    });
    const page=await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+08:00'));
    await page.goto(origin+'/test/index.html#progress');
    await page.locator('#local-test-btn').click();
    await page.locator('[data-tab="progress"]').click();
    await page.evaluate(()=>window.seedGanttBrowserTest());
    const open=()=>page.getByRole('button',{name:'甘特圖',exact:true}).click();
    const gantt=page.locator('#progress-gantt');
    const edit=()=>gantt.getByRole('button',{name:'編輯',exact:true}).click();
    const wait=()=>gantt.locator('[data-gantt-scroll][aria-busy="false"]').waitFor();
    const toggle=(direction='undo')=>gantt.locator('[data-gantt-history="'+direction+'"]').click();
    const read=()=>page.evaluate(()=>window.ganttTestStageSnapshot());
    const rows=()=>gantt.locator('[data-gantt-row]').evaluateAll(items=>items.map(item=>item.dataset.ganttRow));
    const select=gantt.getByLabel('案件',{exact:true});
    await open();
    const editControl=gantt.getByRole('button',{name:'編輯',exact:true});
    const editBounds=await editControl.boundingBox();
    const printBounds=await gantt.getByRole('button',{name:'列印／PDF',exact:true}).boundingBox();
    const switchBounds=await page.getByRole('button',{name:'甘特圖',exact:true}).boundingBox();
    const topnavBounds=await page.locator('.topnav').boundingBox();
    const controlsBounds=await gantt.locator('.gantt-controls').boundingBox();
    const timelineBounds=await gantt.locator('.gantt-scroll').boundingBox();
    assert.ok(switchBounds.y-topnavBounds.y-topnavBounds.height<=14);
    assert.ok(Math.abs(editBounds.y-printBounds.y)<=1);
    assert.ok(editBounds.x+editBounds.width<=printBounds.x);
    assert.ok(controlsBounds.height<=54);
    assert.ok(timelineBounds.y<=150);
    assert.equal(await gantt.locator('.gantt-heading [data-gantt-edit]').count(),0);
    await edit();
    await setGanttTestRange(gantt,'2026-12-20','2027-01-05');
    await wait();
    assert.equal(await gantt.getByRole('button',{name:'套用日期'}).count(),0);
    await page.evaluate(()=>window.ganttTestPlan([{type:'add',date:'2026-12-28',stage:'驗收木作',note:'預計結案備註'}]));
    await page.evaluate(()=>window.addOffscreenStage());
    await gantt.getByRole('button',{name:'完成',exact:true}).click();
    const before=await read();
    const empty=gantt.locator('[data-gantt-track="驗收木作"][data-gantt-kind="planned"]');
    const box=await empty.boundingBox();
    const date=await gantt.locator('[data-gantt-date="2026-12-24"]').boundingBox();
    await page.mouse.click(date.x+date.width/2,box.y+9);
    await page.mouse.click(date.x+date.width/2,box.y+9,{button:'right'});
    await page.mouse.dblclick(date.x+date.width/2,box.y+9);
    assert.deepEqual(await read(),before);
    assert.equal(await gantt.getByLabel('起始日',{exact:true}).isDisabled(),true);
    assert.equal(await gantt.locator('[data-gantt-reorder]').count(),0);
    await edit();
    const remove=()=>gantt.getByRole('button',{name:'刪除 驗收木作',exact:true}).click();
    const deleteDialog=gantt.getByRole('dialog',{name:'刪除工項',exact:true});
    await remove();
    assert.match(await deleteDialog.innerText(),/2027-01-10/);
    assert.match(await deleteDialog.innerText(),/原本工地進度刪除/);
    await deleteDialog.getByRole('button',{name:'取消',exact:true}).click();
    assert.deepEqual(await read(),before);
    await remove();
    await page.evaluate(()=>window.ganttTestFailPlan());
    await deleteDialog.getByRole('button',{name:'確認刪除',exact:true}).click();
    assert.match(await deleteDialog.getByRole('alert').innerText(),/模擬寫入失敗/);
    assert.deepEqual(await read(),before);
    await deleteDialog.getByRole('button',{name:'確認刪除',exact:true}).click();
    await deleteDialog.waitFor({state:'hidden'});
    assert.equal((await rows()).includes('驗收木作'),false);
    assert.deepEqual((await read()).checks,before.checks);
    await toggle();
    await wait();
    assert.deepEqual((await read()).plan.months['2026-12'].entries,before.plan.months['2026-12'].entries);
    assert.equal((await read()).project.progressMonths['2027-01'].schedule.some(entry=>entry.date==='2027-01-10'),true);
    await toggle('redo');
    await wait();
    await gantt.locator('[data-gantt-insert="1"]').hover();
    await gantt.locator('[data-gantt-insert="1"]').click();
    const add=gantt.getByRole('dialog',{name:'新增工項',exact:true});
    assert.deepEqual(await add.locator('option').allTextContents(),['驗收木作']);
    await add.getByRole('button',{name:'新增',exact:true}).click();
    await add.waitFor({state:'hidden'});
    assert.deepEqual((await rows()).slice(0,2),['驗收泥作','驗收木作']);
    await toggle();
    await wait();
    await page.evaluate(()=>window.addOffscreenStage());
    await gantt.locator('[data-gantt-row="驗收木作"]').waitFor();
    assert.equal((await rows()).at(-2),'驗收木作');
    assert.equal((await rows()).at(-1),'無');
    assert.equal(await gantt.locator('[data-gantt-row="無"] [data-gantt-remove],[data-gantt-row="無"] [data-gantt-reorder]').count(),0);
    await gantt.locator('[data-gantt-reorder="驗收木作"]').scrollIntoViewIfNeeded();
    assert.equal(await gantt.locator('[data-gantt-reorder="驗收木作"]').innerText(),'⠿');
    const floating=gantt.locator('.gantt-stage-float');
    const startDrag=async()=>{
      const handle=await gantt.locator('[data-gantt-reorder="驗收木作"]').boundingBox();
      const middle=await gantt.locator('[data-gantt-row="測試工種 12"] [data-gantt-stage]').boundingBox();
      await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
      await page.mouse.down();
      await floating.waitFor({state:'visible'});
      assert.equal(await floating.locator('tbody tr').count(),2);
      assert.equal(await floating.locator('.gantt-summary-fields').count(),1);
      const start=await floating.boundingBox();
      await page.mouse.move(middle.x+26,middle.y+6,{steps:5});
      const moved=await floating.boundingBox();
      assert.ok(moved.y<start.y-10);
      assert.ok(moved.width>handle.width);
    };
    const initialOrder=await rows(),beforeDrag=await read();
    await startDrag();
    const previewOrder=await rows();
    assert.ok(previewOrder.indexOf('驗收木作')<previewOrder.indexOf('測試工種 12'));
    assert.equal(previewOrder.at(-1),'無');
    assert.deepEqual(await read(),beforeDrag);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await floating.count(),0);
    assert.deepEqual(await rows(),initialOrder);
    assert.deepEqual(await read(),beforeDrag);
    await startDrag();
    await page.mouse.up();
    await wait();
    assert.equal(await floating.count(),0);
    const order=await rows();
    assert.deepEqual(order,previewOrder);
    await toggle();
    await wait();
    assert.equal((await rows()).at(-2),'驗收木作');
    await toggle('redo');
    await wait();
    assert.deepEqual(await rows(),order);
    await select.selectOption('gantt-other');
    assert.equal(await gantt.getByRole('button',{name:'完成',exact:true}).count(),0);
    await select.selectOption('local-demo-project');
    assert.deepEqual(await rows(),order);
    await page.reload();
    await page.locator('[data-tab="progress"]').click();
    await open();
    assert.deepEqual(await rows(),order);
    assert.equal(await gantt.getByRole('button',{name:'完成',exact:true}).count(),0);

    await edit();
    let alert='';
    page.on('dialog',async dialog=>{alert=dialog.message();await dialog.accept();});
    await page.evaluate(()=>window.updateStatus('local-demo-project','done',['設計完成']));
    assert.match(alert,/範圍外仍有排程/);
    await gantt.getByLabel('結束日',{exact:true}).fill('2027-01-10');
    await wait();
    await page.evaluate(()=>window.ganttTestPlan([{type:'add',date:'2026-12-28',stage:'驗收木作',note:'預計結案備註'}]));
    await page.evaluate(()=>window.updateStatus('local-demo-project','done',['設計完成']));
    await select.locator('option[value="local-demo-project"]').waitFor({state:'detached'});
    await page.locator('[data-tab="overview"]').click();
    await page.evaluate(()=>window.ganttTestFreezeChanged());
    await page.evaluate(()=>window.showSiteReport('local-demo-project'));
    const report=page.locator('[data-gantt-report]');
    assert.deepEqual(await report.locator('[data-gantt-row]').evaluateAll(items=>items.map(item=>item.dataset.ganttRow)),order);
    assert.equal(await report.locator('[data-gantt-edit],[data-gantt-remove]').count(),0);
    assert.equal(await report.locator('[data-gantt-date="2026-12-31"].gantt-holiday').count(),1);
    await report.locator('[data-gantt-zoom="small"]').click();
    assert.equal(await report.locator('[data-gantt-zoom="small"]').getAttribute('aria-pressed'),'true');
    await report.getByRole('button',{name:'列印／PDF',exact:true}).click();
    await report.getByLabel('每日工程備註文字').check();
    await report.getByRole('button',{name:'產生預覽',exact:true}).click();
    await report.frameLocator('iframe').getByText('預計結案備註',{exact:true}).waitFor();
    await report.getByRole('button',{name:'關閉',exact:true}).click();
    await report.locator('summary').click();
    assert.equal(await report.locator('table').isVisible(),false);
    await page.evaluate(()=>window.showSiteReport('gantt-done'));
    assert.equal(await report.count(),0);
    await page.evaluate(()=>window.closeSiteReport());
    const reopen=page.evaluate(()=>window.updateStatus('local-demo-project','prog'));
    const keep=page.locator('[data-phase-choice="keep"]');
    if(await keep.isVisible())await keep.click();
    await Promise.race([reopen,keep.click({timeout:1500}).catch(()=>{})]);
    await reopen;
    await page.locator('[data-tab="progress"]').click();
    await open();
    await select.selectOption('local-demo-project');
    assert.deepEqual(await rows(),order);
    await edit();
    assert.equal(await gantt.getByRole('button',{name:'完成',exact:true}).count(),1);
    await page.setViewportSize({width:390,height:844});
    const mobileTimeline=await gantt.locator('.gantt-scroll').boundingBox();
    assert.ok(mobileTimeline.height>470);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  }finally{await browser.close();}
});

test('production report loads monthly snapshots and removes access when membership changes', async()=>{
  const browser=await chromium.launch(browserOptions);
  try{
    const context=await browser.newContext({viewport:{width:1308,height:901}});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname!=='/app/test-bootstrap.js')return route.continue();
      const response=await route.fetch({maxRedirects:0});
      const setup=()=>{
        window.ganttReadPaths=[];
        const id='local-demo-project',closureId='A1234567890123456789';
        const project=S.projects.find(item=>item.id===id);
        project.status='done';
        project.ganttClosureId=closureId;
        const header={version:1,range:{start:'2026-12-29',end:'2027-01-03'},today:'2026-12-30',
          palette:{checkMonth:'2026-12',light:'#ddddee',dark:'#113355'},
          stages:['木作','無'],labels:{木作:'已封存工項',無:'無'},pending:{木作:2},months:['2026-12','2027-01']};
        const months={
          '2026-12':{month:'2026-12',planned:[{stage:'木作',item:{date:'2026-12-29',note:'正式快照預計備註'}}],
            actual:[],days:{'2026-12-31':{type:'holiday',note:'快照休假'}}},
          '2027-01':{month:'2027-01',planned:[],actual:[{stage:'木作',item:{date:'2027-01-02',note:'正式快照實際備註'}}],days:{}}
        };
        getDocFromServer=async({path})=>{
          window.ganttReadPaths.push(path);
          return {data:()=>path.endsWith('/'+closureId)?header:months[path.split('/').at(-1)]};
        };
        window.renderSnapshotWithStatus=status=>{
          S.members.find(member=>member.uid===currentUser.uid).status=status;
          localTestMode=false;
          try{window.showSiteReport(id);}
          finally{localTestMode=true;}
        };
      };
      await route.fulfill({response,body:(await response.text())+'\nwindow.prepareGanttReportTest='+setup.toString()+';'});
    });
    const page=await context.newPage();
    await page.goto(origin+'/test/index.html#overview');
    await page.locator('#local-test-btn').click();
    await page.locator('[data-tab="overview"]').click();
    await page.evaluate(()=>{window.prepareGanttReportTest();window.renderSnapshotWithStatus('active');});
    const report=page.locator('[data-gantt-report]');
    await report.getByText('已封存工項',{exact:false}).first().waitFor();
    assert.equal(await page.evaluate(()=>window.ganttReadPaths.length),3);
    assert.equal(await report.locator('[data-gantt-edit]').count(),0);
    await report.locator('[data-gantt-zoom="large"]').click();
    assert.equal(await report.locator('[data-gantt-zoom="large"]').getAttribute('aria-pressed'),'true');
    await report.locator('[data-gantt-note-date="2027-01-02"]').hover();
    await report.getByRole('tooltip').getByText('正式快照實際備註').waitFor();
    await report.getByRole('button',{name:'列印／PDF',exact:true}).click();
    await report.getByLabel('每日工程備註文字').check();
    await report.getByRole('button',{name:'產生預覽',exact:true}).click();
    await report.frameLocator('iframe').getByText('正式快照預計備註',{exact:true}).waitFor();
    await report.frameLocator('iframe').getByText('正式快照實際備註',{exact:true}).waitFor();
    await page.evaluate(()=>window.renderSnapshotWithStatus('disabled'));
    assert.equal(await report.count(),0);
    assert.equal(await page.evaluate(()=>window.ganttReadPaths.length),3);
  }finally{await browser.close();}
});
