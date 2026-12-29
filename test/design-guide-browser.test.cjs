const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const options = require('./fixtures/local-chromium.cjs');
const origin = 'http://127.0.0.1:4180';
const pixel = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');

test('design guide categories, photos, search, role restrictions and cleanup', async()=>{
  const browser=await chromium.launch(options);
  try{
    const context=await browser.newContext({viewport:{width:1366,height:880}});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname!=='/app/test-bootstrap.js')return route.continue();
      const response=await route.fetch({maxRedirects:0});
      await route.fulfill({response,body:(await response.text())+
        '\nwindow.guideTestRole=role=>{guideLeave();currentRole=role;renderActive();};'+
        '\nwindow.guideTestCollection=kind=>guideList(kind);'+
        '\nwindow.guideTestAddNameMatches=()=>{const [first]=guideView.data.cases;guideView.data.cases.push('+ 
        '{...first}, {...first,title:"大塊森濤",url:"https://example.com/a"},'+
        '{...first,title:"大塊森濤",url:"https://example.com/b"});};'+
        '\nwindow.guideTestPhotoReads=[];window.guideTestPhotoLists=[];let fullGate;'+
        '\nwindow.guideTestPauseFull=()=>{fullGate=new Promise(resolve=>{window.guideTestResumeFull=resolve;});};'+
        '\nconst readTestPhoto=guidePhotoBlob;guidePhotoBlob=async(caseId,photoId,variant)=>{'+
        'window.guideTestPhotoReads.push({photoId,variant});if(variant==="full"&&fullGate)await fullGate;'+
        'return readTestPhoto(caseId,photoId,variant);};'+
        '\nconst readTestList=guideListReadyPhotos;guideListReadyPhotos=ids=>{'+
        'window.guideTestPhotoLists.push(ids);return readTestList(ids);};'});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(8000);
    const unexpected=[];
    let confirms=0;
    page.on('pageerror',error=>unexpected.push(error.message));
    page.on('dialog',async dialog=>{if(dialog.type()==='confirm'){confirms++;await dialog.accept();}else{unexpected.push(dialog.message());await dialog.dismiss();}});
    await page.goto(origin+'/test/index.html#design-guide');
    await page.locator('#local-test-btn').click();
    const guide=page.locator('#panel-design-guide');
    const nav=guide.getByRole('navigation',{name:'設計指南分類'});
    const button=(name,scope=guide)=>scope.getByRole('button',{name,exact:true});
    await guide.getByRole('heading',{name:'設計指南',exact:true}).waitFor();
    assert.deepEqual(await page.locator('.nav-tab[data-tab=design],.nav-tab[data-tab=design-guide],.nav-tab[data-tab=progress]').allTextContents(),['設計進度','設計指南','工程進度&日誌']);
    const parentTabs=nav.locator('[data-guide="space"]');
    await button('玄關',nav).waitFor();
    const tabCoordinates=()=>parentTabs.evaluateAll(tabs=>tabs.map(tab=>({left:tab.getBoundingClientRect().left,top:tab.getBoundingClientRect().top})));
    const parentCoordinates=await tabCoordinates();
    assert.deepEqual(await parentTabs.allTextContents(),['玄關','客廳','餐廳','廚房','臥室','浴室','展示櫃','屏風']);
    assert.equal(await button('所有案例',nav).count(),0);
    assert.equal(await button('拖曳排序',nav).count(),0);
    const addSpace=await button('＋ 新增空間分類').boundingBox();
    const addPosition=await button('＋ 設計位置').boundingBox();
    assert.equal(addSpace.x,addPosition.x);
    assert.ok(addPosition.y>addSpace.y);
    assert.ok(addSpace.x>(await button('屏風',nav).boundingBox()).x);
    assert.equal(new Set(parentCoordinates.map(tab=>tab.top)).size,1);
    for(const [space,firstPosition] of [['玄關','鞋櫃'],['臥室','床頭牆'],['客廳','電視牆']]){
      await button(space,nav).click();
      const parent=await button(space,nav).boundingBox();
      const firstChild=nav.locator('.dg-nav-positions [data-guide="position"]').first();
      assert.equal(await firstChild.textContent(),firstPosition);
      const child=await firstChild.boundingBox();
      assert.equal(child.x,parent.x);
      assert.ok(child.y>parent.y);
      assert.deepEqual(await tabCoordinates(),parentCoordinates);
    }
    await button('電視牆',nav).click();
    assert.equal(await button('客廳',nav).getAttribute('aria-pressed'),'true');
    assert.equal(await button('此分類直接收錄',nav).count(),0);
    const desktopOverflow=await nav.evaluate(element=>({
      vertical:getComputedStyle(element).overflowY,
      y:element.scrollHeight-element.clientHeight,
      x:element.scrollWidth-element.clientWidth
    }));
    assert.deepEqual(desktopOverflow,{vertical:'hidden',y:0,x:0});
    await button('刪除空間').count().then(count=>assert.equal(count,0));
    await button('＋ 新增案例').click();
    const editor=guide.getByRole('dialog',{name:'新增案例'});
    const casePosition=editor.getByLabel('設計位置',{exact:true});
    assert.equal(await casePosition.locator('option:checked').textContent(),'電視牆');
    assert.deepEqual(await casePosition.locator('option').allTextContents(),['—','電視牆','沙發背牆']);
    const titleBounds=await editor.getByLabel('案例名稱').boundingBox();
    const urlBounds=await editor.getByLabel('參考網址').boundingBox();
    const photosHeading=await editor.getByRole('heading',{name:'案例照片',exact:true}).boundingBox();
    const photosHint=await editor.getByText(/最左邊是主照片/).boundingBox();
    assert.match(await editor.getByText(/最左邊是主照片/).textContent(),/共可選 5 張/);
    assert.ok(titleBounds.y<urlBounds.y&&urlBounds.y<photosHeading.y);
    assert.ok(photosHeading.x<photosHint.x&&Math.abs(photosHeading.y-photosHint.y)<8);
    assert.equal(await editor.getByText('請加入至少一張照片。',{exact:true}).count(),0);
    await editor.getByLabel('案例名稱').fill('電視牆薄板示範');
    await editor.getByLabel('設計等級').selectOption('high');
    await editor.getByLabel('詳細說明').fill('薄板 $30,000\n圓弧加價 $10,000，實木層板 NT$20,000，寬度 ３５０ＣＭ。'+'\n施工說明'.repeat(100));
    await editor.getByLabel('參考網址').fill('https://example.com/design');
    const photoInput=editor.locator('input[type=file]');
    const imageFixture=async(name,width,height)=>{
      const dataUrl=await page.evaluate(({width,height})=>{
        const canvas=document.createElement('canvas');
        canvas.width=width;
        canvas.height=height;
        const context=canvas.getContext('2d');
        context.fillStyle='#54479e';
        context.fillRect(0,0,width,height);
        return canvas.toDataURL('image/png');
      },{width,height});
      return {name,mimeType:'image/png',buffer:Buffer.from(dataUrl.split(',')[1],'base64')};
    };
    const files=[
      await imageFixture('初始主照片.png',960,1600),
      await imageFixture('另一張照片.png',2400,1200),
      ...['第三張.gif','第四張.gif','第五張.gif','第六張.gif'].map(name=>({name,mimeType:'image/gif',buffer:pixel}))
    ];
    const photoCards=editor.locator('.dg-photo-list li');
    await photoInput.setInputFiles(files);
    await editor.getByRole('alert').filter({hasText:'最多 5 張'}).waitFor();
    assert.equal(await photoCards.count(),0);
    const dropFiles=async(target,uploads,checkHighlight=false)=>{
      const transfer=await page.evaluateHandle(files=>{
        const data=new DataTransfer();
        for(const {name,mimeType,bytes,size} of files){
          const body=bytes?Uint8Array.from(bytes):new ArrayBuffer(size||1);
          data.items.add(new File([body],name,{type:mimeType}));
        }
        return data;
      },uploads.map(({name,mimeType,buffer,size})=>({name,mimeType,bytes:buffer?[...buffer]:null,size})));
      await target.dispatchEvent('dragenter',{dataTransfer:transfer});
      if(checkHighlight)assert.equal(await target.evaluate(element=>element.classList.contains('dg-photo-drag-over')),true);
      const cancelled=await target.evaluate((element,dataTransfer)=>!element.dispatchEvent(
        new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true})
      ),transfer);
      await transfer.dispose();
      assert.equal(cancelled,true);
    };
    const dropArea=editor.locator('[data-guide-photo-drop]');
    await dropFiles(editor.getByLabel('案例名稱'),files.slice(0,1));
    assert.equal(await photoCards.count(),0);
    await dropFiles(dropArea,[{name:'不是照片.pdf',mimeType:'application/pdf'}]);
    await editor.getByRole('alert').filter({hasText:'不是照片.pdf'}).waitFor();
    await dropFiles(dropArea,[{name:'太大的照片.png',mimeType:'image/png',size:15*1024*1024+1}]);
    await editor.getByRole('alert').filter({hasText:'15 MB'}).waitFor();
    await dropFiles(dropArea,files.slice(0,2),true);
    assert.equal(await dropArea.evaluate(element=>element.classList.contains('dg-photo-drag-over')),false);
    assert.equal(await photoCards.count(),2);
    assert.equal(await photoCards.locator('img[src^="blob:"]').count(),2);
    assert.equal((await page.evaluate(()=>window.guideTestCollection('cases'))).length,0);
    await photoInput.setInputFiles(files.slice(2,5));
    assert.equal(await photoCards.count(),5);
    const photoBounds=await photoCards.evaluateAll(cards=>cards.map(card=>({x:card.offsetLeft,y:card.offsetTop})));
    assert.ok(photoBounds.every(card=>card.y===photoBounds[0].y));
    assert.ok(photoBounds[1].x>photoBounds[0].x);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await editor.locator('.dg-photo-list').evaluate(row=>row.scrollWidth>row.clientWidth));
    await page.setViewportSize({width:1366,height:880});
    await photoInput.setInputFiles(files.slice(5));
    await editor.getByRole('alert').filter({hasText:'最多 5 張'}).waitFor();
    assert.equal(await photoCards.count(),5);
    for(let index=0;index<3;index++)await photoCards.last().getByRole('button',{name:'移除'}).click();
    await editor.getByRole('button',{name:'照片左移'}).last().click();
    await button('儲存案例',editor).click();
    await editor.waitFor({state:'hidden'});
    await guide.getByRole('heading',{name:'電視牆薄板示範',exact:true}).waitFor();
    assert.ok((await guide.locator('.dg-description p').textContent()).includes('30,000\n圓弧'));
    const reference=guide.locator('.dg-detail-title').getByRole('link',{name:/查看參考網站/});
    assert.equal(await reference.getAttribute('href'),'https://example.com/design');
    const assertReferenceBesideTitle=async()=>{
      const title=await guide.locator('.dg-detail-title h1').boundingBox();
      const link=await reference.boundingBox();
      assert.ok(link.x>=title.x+title.width);
      assert.ok(link.y<title.y+title.height&&title.y<link.y+link.height);
    };
    await assertReferenceBesideTitle();
    const photoLayout=async(selector,name,naturalSize)=>{
      const photo=guide.locator(selector).and(guide.getByRole('img',{name}));
      await photo.waitFor();
      await page.waitForFunction(({selector,width})=>{
        const image=document.querySelector(selector);
        return image?.dataset.loadedVariant==='full'&&image.naturalWidth===width;
      },{selector,width:naturalSize[0]});
      const layout=await photo.evaluate(img=>{
        const {width,height}=img.getBoundingClientRect();
        const frame=img.parentElement.getBoundingClientRect();
        return {width,height,frameWidth:frame.width,frameHeight:frame.height,
          naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight};
      });
      assert.deepEqual([layout.naturalWidth,layout.naturalHeight],naturalSize);
      assert.ok(Math.abs(layout.height-layout.width*layout.naturalHeight/layout.naturalWidth)<1);
      assert.ok(Math.abs(layout.frameHeight-layout.height)<1);
      return layout;
    };
    const detail=guide.getByRole('dialog',{name:'電視牆薄板示範',exact:true});
    const galleryCard=button('電視牆薄板示範');
    const detailImage='.dg-detail-dialog img';
    const count=detail.locator('.dg-photo-count');
    const landscape=await photoLayout(detailImage,'另一張照片.png',[1800,900]);
    assert.ok(landscape.width<=landscape.frameWidth);
    assert.equal(await count.textContent(),'1 / 2');
    const modalBox=await detail.boundingBox();
    assert.ok(modalBox.width>=1366*.75&&modalBox.width<=1366*.85);
    assert.ok(Math.abs(modalBox.x+(modalBox.width/2)-1366/2)<12);
    const photos=detail.locator('.dg-detail-photos');
    const info=detail.locator('.dg-detail-info');
    assert.ok((await photos.boundingBox()).x<(await info.boundingBox()).x);
    assert.ok(await detail.locator('.dg-detail-body').evaluate(body=>body.scrollHeight>body.clientHeight));

    await button('下一張照片',detail).click();
    const portrait=await photoLayout(detailImage,'初始主照片.png',[960,1600]);
    assert.ok(portrait.width<landscape.width);
    assert.ok(portrait.height>landscape.height);
    assert.equal(await count.textContent(),'2 / 2');
    await button('放大照片',detail).click();
    const lightbox=guide.getByRole('dialog',{name:'案例照片',exact:true});
    const zoomed=await photoLayout('.dg-lightbox img','初始主照片.png',[960,1600]);
    assert.ok(zoomed.height<=880*.73);
    await button('下一張照片',lightbox).click();
    await photoLayout('.dg-lightbox img','另一張照片.png',[1800,900]);
    await page.keyboard.press('Escape');
    await lightbox.waitFor({state:'hidden'});
    assert.equal(await count.textContent(),'1 / 2');
    await button('上一張照片',detail).click();
    await photoLayout(detailImage,'初始主照片.png',[960,1600]);
    assert.equal(await count.textContent(),'2 / 2');

    await page.setViewportSize({width:390,height:510});
    await assertReferenceBesideTitle();
    const narrow=await photoLayout(detailImage,'初始主照片.png',[960,1600]);
    assert.ok(narrow.width<=narrow.frameWidth&&narrow.width<390);
    assert.ok((await photos.boundingBox()).y<(await info.boundingBox()).y);
    await button('關閉案例',detail).click();
    await detail.waitFor({state:'hidden'});
    await page.setViewportSize({width:390,height:420});
    await button('高').click();
    const search=guide.getByRole('searchbox',{name:'搜尋案例'});
    await search.fill('實木層板');
    await galleryCard.waitFor();
    const cardDescription=galleryCard.locator('.dg-card-description');
    assert.match(await cardDescription.textContent(),/^薄板 \$30,000\n圓弧/);
    assert.equal(await galleryCard.getByText('電視牆薄板示範',{exact:true}).count(),0);
    assert.equal(await galleryCard.getByText('客廳 › 電視牆',{exact:true}).count(),0);
    assert.equal(await cardDescription.evaluate(el=>getComputedStyle(el).webkitLineClamp),'5');
    assert.ok(await cardDescription.evaluate(el=>el.scrollHeight>el.clientHeight));
    const columnCount=()=>guide.locator('.dg-card-grid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(await columnCount(),2);
    await page.setViewportSize({width:1264,height:909});
    assert.equal(await columnCount(),5);
    await page.setViewportSize({width:1920,height:880});
    assert.equal(await columnCount(),5);
    await page.setViewportSize({width:390,height:420});
    const previewImage=galleryCard.locator('img');
    const coverId=await previewImage.getAttribute('data-guide-image');
    const previewNav=guide.locator('.dg-card-photo-nav:not([hidden])');
    const previewCount=previewNav.locator('.dg-card-photo-count');
    const nextPreview=button('下一張預覽照片');
    const previousPreview=button('上一張預覽照片');
    await previewNav.waitFor();
    const cardFrame=galleryCard.locator('.dg-image');
    const frameSize=await cardFrame.boundingBox();
    const previewOpacity=()=>previewNav.evaluate(element=>getComputedStyle(element).opacity);
    await search.hover();
    assert.equal(await previewOpacity(),'0');
    await galleryCard.locator('.dg-card-info').hover();
    assert.equal(await previewOpacity(),'0');
    await cardFrame.hover();
    assert.equal(await previewOpacity(),'1');
    assert.equal(await previewCount.textContent(),'1 / 2');

    const thumbReads=()=>page.evaluate(()=>window.guideTestPhotoReads.filter(read=>read.variant==='thumb').map(read=>read.photoId));
    assert.ok((await thumbReads()).includes(coverId));

    const coverImage=galleryCard.locator('img[data-guide-image="'+coverId+'"]');
    const otherImage=galleryCard.locator('img:not([data-guide-image="'+coverId+'"])');
    await previousPreview.click();
    await otherImage.waitFor();
    assert.equal(await previewCount.textContent(),'2 / 2');
    assert.equal((await cardFrame.boundingBox()).height,frameSize.height);
    assert.equal(await detail.count(),0);
    const secondId=await otherImage.getAttribute('data-guide-image');
    assert.deepEqual((await thumbReads()).sort(),[coverId,secondId].sort());
    await nextPreview.click();
    await coverImage.waitFor();
    assert.equal(await previewCount.textContent(),'1 / 2');

    const device=await context.newCDPSession(page);
    await device.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await page.mouse.move(0,0);
    assert.equal(await page.evaluate(()=>matchMedia('(hover: none) and (pointer: coarse)').matches),true);
    assert.equal(await previewOpacity(),'1');
    await nextPreview.scrollIntoViewIfNeeded();
    const touchTarget=await nextPreview.boundingBox();
    await device.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[
      {x:touchTarget.x+touchTarget.width/2,y:touchTarget.y+touchTarget.height/2}
    ]});
    await device.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await otherImage.waitFor();
    assert.equal(await previewCount.textContent(),'2 / 2');
    assert.equal(await detail.count(),0);
    await device.send('Emulation.setTouchEmulationEnabled',{enabled:false});
    await device.detach();
    await galleryCard.scrollIntoViewIfNeeded();
    const scrollBeforeOpen=await page.evaluate(()=>window.scrollY);
    assert.ok(scrollBeforeOpen>0);
    await galleryCard.click();
    await photoLayout(detailImage,'初始主照片.png',[960,1600]);
    assert.equal(await count.textContent(),'2 / 2');
    await page.keyboard.press('Escape');
    await detail.waitFor({state:'hidden'});
    await page.waitForFunction(scroll=>window.scrollY===scroll,scrollBeforeOpen);
    assert.equal(await search.inputValue(),'實木層板');
    assert.equal(await button('高').getAttribute('aria-pressed'),'true');
    assert.equal(await button('電視牆',nav).getAttribute('aria-pressed'),'true');
    assert.equal(await galleryCard.evaluate(el=>document.activeElement===el),true);
    await cardFrame.hover();
    await previousPreview.click();
    await coverImage.waitFor();
    assert.equal(await previewCount.textContent(),'1 / 2');
    await page.setViewportSize({width:1366,height:880});
    await search.fill('');

    await button('低').click();
    assert.equal(await guide.locator('.dg-card').count(),0);
    await button('全部').click();
    await button('廚房',nav).dblclick();
    const renameSpace=guide.getByRole('dialog',{name:'重新命名空間分類'});
    assert.equal(await renameSpace.getByLabel('名稱').inputValue(),'廚房');
    await renameSpace.getByLabel('名稱').fill('料理區');
    await button('儲存',renameSpace).click();
    await button('料理區',nav).waitFor();
    assert.deepEqual(await parentTabs.allTextContents(),['玄關','客廳','餐廳','料理區','臥室','浴室','展示櫃','屏風']);
    for(const keyword of ['薄板','圓弧','實木層板','350cm','３００００','30,000','電視牆']){
      await guide.getByRole('searchbox',{name:'搜尋案例'}).fill(keyword);
      await galleryCard.waitFor();
    }
    await page.reload();
    await guide.getByRole('heading',{name:'設計指南',exact:true}).waitFor();
    await button('客廳',nav).click();
    await galleryCard.locator('img[data-loaded-variant="thumb"]').waitFor();
    await page.evaluate(()=>window.guideTestPauseFull());
    await galleryCard.click();
    const detailPreview=detail.locator('img[data-loaded-variant="thumb"]');
    await detailPreview.waitFor();
    assert.equal(await detailPreview.evaluate(img=>img.naturalWidth),560);
    await page.evaluate(()=>window.guideTestResumeFull());
    await photoLayout(detailImage,'另一張照片.png',[1800,900]);
    await button('關閉案例',detail).click();
    const requestCounts=()=>page.evaluate(()=>({
      coverPhotos:window.guideTestPhotoReads.filter(read=>read.photoId===document.querySelector('.dg-card-open img').dataset.guideImage).length,
      lists:window.guideTestPhotoLists.length
    }));
    const beforeReopen=await requestCounts();
    await galleryCard.click();
    await photoLayout(detailImage,'另一張照片.png',[1800,900]);
    assert.deepEqual(await requestCounts(),beforeReopen);
    await page.evaluate(()=>window.guideTestRole('staff'));
    await galleryCard.click();
    await detail.waitFor();
    assert.equal(await button('編輯案例').count(),0);
    assert.equal(await button('刪除案例').count(),0);
    await button('關閉案例').click();
    assert.equal(await button('＋ 新增案例').count(),0);
    assert.equal(await nav.locator('[draggable=true]').count(),0);
    await button('客廳',nav).dblclick();
    assert.equal(await guide.getByRole('dialog',{name:'重新命名空間分類'}).count(),0);
    await button('客廳',nav).click({button:'right'});
    assert.equal(await button('刪除').count(),0);
    await galleryCard.click();

    await page.evaluate(()=>window.guideTestRole('admin'));
    await galleryCard.click();
    await button('編輯案例').click();
    const update=guide.getByRole('dialog',{name:'編輯案例'});
    const editName=update.getByRole('combobox',{name:'案例名稱'});
    await editName.fill('電');
    assert.equal(await update.getByRole('option',{name:'電視牆薄板示範',exact:true}).count(),1);
    await editName.press('ArrowDown');
    await editName.press('Enter');
    assert.equal(await editName.inputValue(),'電視牆薄板示範');
    assert.equal(await update.getByLabel('參考網址').inputValue(),'https://example.com/design');
    await editName.fill('薄板與展示設計');
    await update.getByLabel('設計等級').selectOption('low');
    await update.getByLabel('空間分類').selectOption({label:'展示櫃'});
    await button('移除',update).last().click();
    await button('儲存案例',update).click();
    await update.waitFor({state:'hidden'});
    await guide.getByRole('heading',{name:'薄板與展示設計',exact:true}).waitFor();
    assert.equal(await button('下一張照片').isVisible(),false);
    assert.equal((await page.evaluate(()=>window.guideTestCollection('photos'))).length,1);
    await button('關閉案例').click();
    await button('客廳',nav).click();
    await button('客廳',nav).click({button:'right'});
    await button('刪除').click();
    await guide.getByRole('status').filter({hasText:'分類仍有設計位置或案例'}).waitFor();
    await button('餐廳',nav).click();
    await button('＋ 設計位置').click();
    const location=guide.getByRole('dialog',{name:'新增設計位置'});
    const locationSpace=location.getByLabel('空間分類');
    assert.equal(await locationSpace.locator('option:checked').textContent(),'餐廳');
    assert.ok((await locationSpace.boundingBox()).y<(await location.getByLabel('名稱').boundingBox()).y);
    await locationSpace.selectOption({label:'客廳'});
    await location.getByLabel('名稱').fill('客廳壁龕');
    await button('儲存',location).click();
    await button('客廳壁龕',nav).waitFor();
    await button('客廳壁龕',nav).dragTo(button('電視牆',nav),{targetPosition:{x:6,y:10}});
    await page.waitForFunction(()=>document.querySelector('.dg-nav-positions [data-guide="position"]').textContent==='客廳壁龕');
    await button('客廳壁龕',nav).dblclick();
    const renamePosition=guide.getByRole('dialog',{name:'重新命名設計位置'});
    await renamePosition.getByLabel('名稱').fill('客廳收納');
    await button('儲存',renamePosition).click();
    await button('客廳收納',nav).waitFor();
    await button('客廳收納',nav).click({button:'right'});
    assert.equal(confirms,0);
    await button('刪除').click();
    await button('客廳收納',nav).waitFor({state:'hidden'});
    assert.equal(confirms,1);

    await button('展示櫃',nav).click();
    await page.evaluate(()=>window.guideTestAddNameMatches());
    await button('＋ 新增案例').click();
    const newName=editor.getByRole('combobox',{name:'案例名稱'});
    const newReference=editor.getByLabel('參考網址');
    await newName.fill('薄');
    const existingName=editor.getByRole('option',{name:'薄板與展示設計',exact:true});
    assert.equal(await existingName.count(),1);
    await existingName.click();
    assert.equal(await newName.inputValue(),'薄板與展示設計');
    assert.equal(await newReference.inputValue(),'https://example.com/design');
    await newName.fill('大');
    const duplicateName=editor.getByRole('option',{name:'大塊森濤',exact:true});
    assert.equal(await duplicateName.count(),1);
    await duplicateName.click();
    assert.equal(await newReference.inputValue(),'');
    await editor.getByRole('button',{name:'https://example.com/b'}).click();
    assert.equal(await newReference.inputValue(),'https://example.com/b');
    await newReference.fill('https://example.com/manual');
    assert.equal(await newReference.inputValue(),'https://example.com/manual');
    await newName.fill('新展示櫃案例');
    assert.equal(await editor.getByLabel('空間分類').locator('option:checked').textContent(),'展示櫃');
    await editor.getByLabel('詳細說明').fill('層板與銀色燈條。');
    await editor.locator('input[type=file]').setInputFiles({name:'主照片.gif',mimeType:'image/gif',buffer:pixel});
    await button('儲存案例',editor).click();
    await editor.waitFor({state:'hidden'});
    await button('關閉案例').click();
    const ordered=()=>guide.locator('.dg-card-open').evaluateAll(cards=>cards.map(card=>card.getAttribute('aria-label')));
    assert.deepEqual(await ordered(),['新展示櫃案例','薄板與展示設計']);
    assert.equal(await guide.locator('.dg-card .dg-rank-controls').count(),0);
    await page.reload();
    await button('展示櫃',nav).click();
    assert.deepEqual(await ordered(),['新展示櫃案例','薄板與展示設計']);
    await button('新展示櫃案例').click();
    await button('刪除案例').click();
    await button('薄板與展示設計').waitFor();

    await page.setViewportSize({width:390,height:844});
    await button('玄關',nav).click();
    const scrollingNav=()=>nav.evaluate(element=>({left:element.scrollLeft,width:element.clientWidth,fullWidth:element.scrollWidth}));
    const initialScroll=await scrollingNav();
    assert.ok(initialScroll.fullWidth>initialScroll.width);
    const entryTab=await button('玄關',nav).boundingBox();
    const firstEntryPosition=await button('鞋櫃',nav).boundingBox();
    assert.equal(firstEntryPosition.x,entryTab.x);
    assert.ok((await button('端景',nav).boundingBox()).x>firstEntryPosition.x);
    await button('端景',nav).click();
    assert.equal(await button('端景',nav).getAttribute('aria-pressed'),'true');
    assert.ok((await scrollingNav()).left>=initialScroll.left);
    await button('展示櫃',nav).click();
    const singlePhotoCard=guide.locator('.dg-card').filter({has:page.getByRole('button',{name:'薄板與展示設計',exact:true})});
    await singlePhotoCard.locator('.dg-image').hover();
    assert.equal(await button('下一張預覽照片',singlePhotoCard).isVisible(),false);
    assert.equal(await singlePhotoCard.locator('.dg-card-photo-count').isVisible(),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await button('薄板與展示設計').click();
    await button('刪除案例').click();
    await guide.getByText('找不到符合的案例。',{exact:true}).waitFor();
    assert.equal(confirms,5);
    assert.equal((await page.evaluate(()=>window.guideTestCollection('cases'))).length,0);
    assert.equal((await page.evaluate(()=>window.guideTestCollection('photos'))).length,0);
    const objects=await page.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('interior-control-design-guide-preview');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const count=request.result.transaction('images').objectStore('images').count();
        count.onsuccess=()=>{resolve(count.result);request.result.close();};
        count.onerror=()=>reject(count.error);
      };
    }));
    assert.equal(objects,0);
    assert.deepEqual(unexpected,[]);
  }finally{await browser.close();}
});

test('legacy design guide keeps stored category IDs and inserts the bathroom', async()=>{
  const browser=await chromium.launch(options);
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/test/guide-legacy-fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Legacy preview fixture</title>'});
      return route.continue();
    });
    await page.goto(origin+'/test/guide-legacy-fixture');
    await page.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('interior-control-design-guide-preview',1);
      request.onerror=()=>reject(request.error);
      request.onupgradeneeded=()=>{
        const db=request.result;
        for(const kind of ['spaces','positions','cases','photos','images'])db.createObjectStore(kind);
        const transaction=request.transaction;
        const names=['客廳','餐廳','臥室','廚房','玄關','展示櫃','屏風','自訂分類'];
        names.forEach((name,index)=>{
          const id='legacy-space-'+index;
          transaction.objectStore('spaces').put({id,name,rank:String(index+1),positionCount:index===0?1:0,caseCount:index===0?2:0},id);
        });
        transaction.objectStore('positions').put({id:'legacy-position',spaceId:'legacy-space-0',name:'原有電視牆',rank:'1',caseCount:1},'legacy-position');
        const cases=transaction.objectStore('cases');
        cases.put({id:'legacy-case',spaceId:'legacy-space-0',positionId:'legacy-position',title:'原有案例',rank:'1',state:'ready',level:'low',coverId:'legacy-photo'},'legacy-case');
        cases.put({id:'direct-case',spaceId:'legacy-space-0',positionId:null,title:'客廳案例',rank:'2',state:'ready',level:'low',coverId:'direct-photo',createdAt:1},'direct-case');
      };
      request.onsuccess=()=>{request.result.close();resolve();};
    }));
    await page.goto(origin+'/test/index.html#design-guide');
    await page.locator('#local-test-btn').click();
    const nav=page.getByRole('navigation',{name:'設計指南分類'});
    await nav.getByRole('button',{name:'浴室',exact:true}).waitFor();
    assert.deepEqual(await nav.locator('[data-guide="space"]').allTextContents(),['玄關','客廳','餐廳','廚房','臥室','浴室','展示櫃','屏風','自訂分類']);
    await nav.getByRole('button',{name:'客廳',exact:true}).click();
    const cardNames=()=>page.locator('.dg-card-open').evaluateAll(cards=>cards.map(card=>card.getAttribute('aria-label')));
    assert.deepEqual(await cardNames(),['客廳案例','原有案例']);
    assert.equal(await page.locator('.dg-card .dg-rank-controls').count(),0);
    const position=nav.getByRole('button',{name:'原有電視牆',exact:true});
    await position.click();
    assert.equal(await position.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await cardNames(),['原有案例']);
    await position.click();
    assert.equal(await position.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await cardNames(),['客廳案例','原有案例']);
  }finally{await browser.close();}
});

