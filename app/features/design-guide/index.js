// Runtime-composed module. Design guide navigation and browsing.
const guideView={owner:null,active:false,loading:false,epoch:0,data:null,spaceId:'',positionId:null,level:'',query:'',caseId:null,photoIndex:0,photos:[],photoEpoch:0,draft:null,drag:null,busy:false,message:''};
const guideImageCache=new Map();
const guidePhotoLists=new WeakMap();
const guideImageObserver=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting)continue;
    guideImageObserver.unobserve(target);
    const image=target.querySelector('[data-guide-image]');
    if(image){
      guideLoadImage(image);
      const card=image.closest('.dg-card');
      if(card)guidePrepareCardPhotos(card,image.dataset.guideCase);
    }
  }
},{rootMargin:'240px'});

function guideRoot(){
  return $('panel-design-guide');
}

function guideLeave(){
  if(!guideView.active)return;
  guideView.active=false;
  guideView.epoch++;
  guideView.photoEpoch++;
  guideImageObserver.disconnect();
  const root=guideRoot();
  root?.querySelector('.dg-category-menu')?.remove();
  [...(root?.querySelectorAll('dialog[open]')||[])].reverse().forEach(dialog=>dialog.close());
  guideResetCase();
  guideReleaseDraft();
}

function guideReset(owner){
  guideReleaseDraft();
  guideView.owner=owner;
  Object.assign(guideView,{spaceId:'',positionId:null,level:'',query:'',caseId:null,photoIndex:0,photos:[],data:null,message:''});
  guideClearImages();
}

function renderDesignGuide(){
  const root=guideRoot();
  if(!root)return;
  if(!guideCanRead()){
    root.innerHTML='<div class="card dg-state">目前帳號無法查看設計指南。</div>';
    return;
  }
  if(!localTestMode&&!DESIGN_GUIDE_PRODUCTION_ENABLED){
    root.innerHTML='<div class="card dg-state"><h1>設計指南</h1><p>正式環境尚未開放。</p></div>';
    return;
  }
  if(!root.querySelector('.dg-workspace')){
    root.innerHTML='<div class="dg-workspace"></div>';
    root.addEventListener('click',guideClick);
    root.addEventListener('dblclick',guideCategoryAction);
    root.addEventListener('contextmenu',guideCategoryAction);
    root.addEventListener('keydown',guideCategoryAction);
    root.addEventListener('input',guideInput);
    root.addEventListener('change',guideInput);
    root.addEventListener('submit',guideSubmit);
    root.addEventListener('dragstart',guideDrag);
    root.addEventListener('dragover',guideDrag);
    root.addEventListener('dragleave',guideDrag);
    root.addEventListener('drop',guideDrag);
    root.addEventListener('dragend',guideDrag);
  }
  if(guideView.active&&guideView.owner===currentUser.uid)return;
  if(guideView.owner!==currentUser.uid)guideReset(currentUser.uid);
  guideView.active=true;
  guideRefresh();
}

async function guideRefresh(){
  const epoch=++guideView.epoch;
  guideView.loading=true;
  guidePaint();
  try{
    const [spaces,positions,cases]=await Promise.all(['spaces','positions','cases'].map(kind=>guideList(kind)));
    if(epoch!==guideView.epoch||!guideView.active)return;
    guideView.data={spaces:guideOrder(spaces),positions:guideOrder(positions),cases:guideOrder(cases)};
    if(!spaces.some(item=>item.id===guideView.spaceId)){
      guideView.spaceId=guideView.data.spaces[0]?.id||'';
      guideView.positionId=null;
    }else if(guideView.positionId&&!positions.some(item=>item.id===guideView.positionId)){
      guideView.positionId=null;
    }
    if(guideView.caseId&&!cases.some(item=>item.id===guideView.caseId&&item.state==='ready')){
      guideRoot().querySelector('.dg-detail-dialog[open]')?.close();
    }
  }catch(error){
    if(epoch===guideView.epoch)guideView.message=guideError(error);
  }finally{
    if(epoch===guideView.epoch){
      guideView.loading=false;
      guidePaint();
    }
  }
}

function guideError(error){
  return error.code==='permission-denied'||error.code==='storage/unauthorized'
    ?'Firebase 拒絕存取，請確認設計指南的權限設定。'
    :error.message||'操作失敗，請再試一次。';
}

function guideNames(item){
  const {spaces,positions}=guideView.data;
  return [spaces.find(space=>space.id===item.spaceId)?.name,positions.find(position=>position.id===item.positionId)?.name].filter(Boolean);
}

function guideBadge(item){
  return '<span class="dg-level dg-level-'+escAttr(item.level)+'">'+escAttr(GUIDE_LEVELS[item.level]||'')+'</span>';
}

function guideButton(action,label,extra=''){
  return '<button type="button" class="btn btn-sm" data-guide="'+action+'" '+extra+'>'+escAttr(label)+'</button>';
}

function guideChildNavigation(){
  const {data,spaceId,positionId}=guideView;
  const activeSpaceIndex=data.spaces.findIndex(space=>space.id===spaceId);
  const positions=data.positions.filter(position=>position.spaceId===spaceId);
  if(activeSpaceIndex<0||!positions.length)return '';
  const admin=guideCanEdit();
  return '<div class="dg-nav-positions" role="group" aria-label="設計位置" style="grid-column:'+(activeSpaceIndex+1)+'">'+
    positions.map(position=>{
      const id=escAttr(position.id);
      const drag=admin?' draggable="true" data-guide-rank="positions" data-guide-id="'+id+'" data-guide-drop="positions"':'';
      return '<button type="button" class="dg-nav-item" data-guide="position" data-id="'+id+'" aria-pressed="'+(positionId===position.id)+'"'+drag+'>'+escAttr(position.name)+'</button>';
    }).join('')+'</div>';
}

function guideCategoryNavigation(){
  const {data,spaceId}=guideView;
  const actions=guideCanEdit()?'<div class="dg-category-actions">'+
    guideButton('newSpace','＋ 新增空間分類')+
    guideButton('newPosition','＋ 設計位置',spaceId?'':'disabled')+'</div>':'';
  return '<div class="dg-category-bar"><nav class="dg-nav" aria-label="設計指南分類">'+
    data.spaces.map(space=>'<button type="button" class="dg-nav-item" data-guide="space" data-id="'+escAttr(space.id)+'" aria-pressed="'+(spaceId===space.id)+'">'+escAttr(space.name)+'</button>').join('')+
    guideChildNavigation()+'</nav>'+actions+'</div>';
}

function guideImage(caseId,photoId,variant,alt){
  return '<div class="dg-image"><img alt="'+escAttr(alt)+'" data-guide-image="'+escAttr(photoId)+'" data-guide-case="'+escAttr(caseId)+'" data-variant="'+variant+'"><span class="dg-image-status">載入照片…</span></div>';
}

function guideClearImages(){
  for(const [key,value] of guideImageCache){
    if(value.url)URL.revokeObjectURL(value.url);
    guideImageCache.delete(key);
  }
}

function guideLoadImage(target){
  const {guideCase:caseId,guideImage:photoId,variant}=target.dataset;
  const key=[caseId,photoId,variant].join('/');
  let entry=guideImageCache.get(key);
  if(!entry){
    entry={};
    guideImageCache.set(key,entry);
    entry.promise=guidePhotoBlob(caseId,photoId,variant).then(blob=>{
      if(guideImageCache.get(key)!==entry)return '';
      entry.url=URL.createObjectURL(blob);
      for(const [oldKey,oldEntry] of guideImageCache){
        if(guideImageCache.size<=96)break;
        if(oldKey===key||!oldEntry.url)continue;
        guideImageCache.delete(oldKey);
        URL.revokeObjectURL(oldEntry.url);
      }
      return entry.url;
    },error=>{
      if(guideImageCache.get(key)===entry)guideImageCache.delete(key);
      throw error;
    });
  }else{
    guideImageCache.delete(key);
    guideImageCache.set(key,entry);
  }
  entry.promise.then(url=>{
    if(!target.isConnected||!url)return;
    target.src=url;
    target.parentElement.classList.add('has-image');
  }).catch(()=>{
    if(target.isConnected)target.parentElement.querySelector('.dg-image-status').textContent='照片暫時無法讀取';
  });
}

function guideWatchImages(container){
  container.querySelectorAll('[data-guide-image]').forEach(item=>guideImageObserver.observe(item.parentElement));
}

function guideCasePhotos(item){
  let request=guidePhotoLists.get(item);
  if(!request){
    request=guideList('photos',item.id)
      .then(photos=>photos.filter(photo=>photo.state==='ready').sort((a,b)=>a.order-b.order))
      .catch(error=>{guidePhotoLists.delete(item);throw error;});
    guidePhotoLists.set(item,request);
  }
  return request;
}

function guidePhotoNav(action,label,className=''){
  const count=action==='cardPhoto'?'<span class="dg-card-photo-count" aria-live="polite" aria-atomic="true"></span>':'';
  return '<div class="dg-photo-nav '+className+'" hidden>'+
    [-1,1].map(step=>'<button type="button" class="dg-photo-arrow" data-guide="'+action+'" data-step="'+step+
      '" aria-label="'+(step<0?'上一張':'下一張')+label+'">'+(step<0?'‹':'›')+'</button>').join('')+count+'</div>';
}

async function guidePrepareCardPhotos(card,id){
  const item=guideView.data?.cases.find(row=>row.id===id);
  if(!item)return;
  try{
    const photos=await guideCasePhotos(item);
    if(!card.isConnected||photos.length<2)return;
    const index=Math.max(0,photos.findIndex(photo=>photo.id===item.coverId));
    guideCardPhotoCount(card,index,photos.length);
    card.querySelector('.dg-card-photo-nav').hidden=false;
  }catch{}
}

function guideReplaceImage(image,caseId,photoId,variant,alt){
  const wrapper=image.parentElement;
  wrapper.insertAdjacentHTML('afterend',guideImage(caseId,photoId,variant,alt));
  const next=wrapper.nextElementSibling;
  guideImageObserver.unobserve(wrapper);
  wrapper.remove();
  guideLoadImage(next.querySelector('img'));
}

function guideCardPhotoCount(card,index,total){
  card.querySelector('.dg-card-photo-count').textContent=(index+1)+' / '+total;
}

async function guideStepCard(card,step){
  const item=guideView.data?.cases.find(row=>row.id===card.querySelector('.dg-card-open').dataset.id);
  if(!item)return;
  try{
    const photos=await guideCasePhotos(item);
    if(!card.isConnected||photos.length<2)return;
    const image=card.querySelector('.dg-card-open img');
    const index=Math.max(0,photos.findIndex(photo=>photo.id===image.dataset.guideImage));
    const nextIndex=(index+step+photos.length)%photos.length;
    guideReplaceImage(image,item.id,photos[nextIndex].id,'thumb','');
    guideCardPhotoCount(card,nextIndex,photos.length);
  }catch(error){guideMessage(guideError(error));}
}

function guideGallery(){
  const body=guideRoot().querySelector('[data-guide-gallery]');
  if(!body)return;
  const {data,spaceId,positionId,level}=guideView;
  const query=guideSearchText(guideView.query).trim().split(/\s+/).filter(Boolean);
  const ready=data.cases.filter(item=>{
    if(item.state!=='ready'||!item.coverId||(level&&item.level!==level))return false;
    if(query.length){
      const searchable=guideSearchText([item.title,...guideNames(item),item.description].join(' '));
      return query.every(word=>searchable.includes(word));
    }
    return (!spaceId||item.spaceId===spaceId)&&(!positionId||item.positionId===positionId);
  }).sort((a,b)=>(b.createdAt??0)-(a.createdAt??0));
  const heading=query.length?'搜尋結果':(data.positions.find(item=>item.id===positionId)?.name||data.spaces.find(item=>item.id===spaceId)?.name||'所有案例');
  const drafts=guideCanEdit()?data.cases.filter(item=>item.state!=='ready'):[];
  body.innerHTML='<div class="dg-results-heading"><h2>'+escAttr(heading)+'</h2><span aria-live="polite">'+ready.length+' 筆</span></div>'+
    (ready.length?'<div class="dg-card-grid">'+ready.map(item=>
      '<article class="dg-card"><button class="dg-card-open" type="button" data-guide="open" data-id="'+escAttr(item.id)+
        '" aria-label="'+escAttr(item.title)+'">'+guideImage(item.id,item.coverId,'thumb','')+
        '<span class="dg-card-info"><span class="dg-card-description">'+escAttr(item.description||'')+'</span>'+guideBadge(item)+'</span></button>'+
        guidePhotoNav('cardPhoto','預覽照片','dg-card-photo-nav')+'</article>'
    ).join('')+'</div>':'<div class="dg-state">找不到符合的案例。</div>')+
    (drafts.length?'<details class="dg-drafts"><summary>待處理案例（'+drafts.length+'）</summary>'+drafts.map(item=>'<div>'+escAttr(item.title)+' '+guideButton('cleanCase','清理','data-id="'+escAttr(item.id)+'"')+'</div>').join('')+'</details>':'');
  guideWatchImages(body);
}

function guidePaint(){
  const workspace=guideRoot()?.querySelector('.dg-workspace');
  if(!workspace||!guideView.active)return;
  guideImageObserver.disconnect();
  const {data,loading}=guideView;
  const notice=guideNotice();
  if(!data){workspace.innerHTML='<div class="card dg-state"><h1>設計指南</h1>'+notice+
    (loading?'<p>載入案例中…</p>':guideButton('refresh','重新載入'))+'</div>';return;}
  workspace.closest('#panel-design-guide').querySelector('.dg-category-menu')?.remove();
  const navScroll=workspace.querySelector('.dg-nav')?.scrollLeft;
  workspace.innerHTML='<header class="dg-header"><h1>設計指南</h1><div class="dg-header-actions">'+
    '<label class="dg-search"><span>搜尋案例</span><input type="search" data-guide-search placeholder="搜尋名稱、材料、尺寸或費用" value="'+escAttr(guideView.query)+'"></label>'+
    (guideCanEdit()?guideButton('newCase','＋ 新增案例','data-primary'):'')+'</div></header>'+notice+
    guideCategoryNavigation()+'<main class="dg-gallery"><div class="dg-controls">'+
    '<div class="dg-filters" aria-label="設計等級">'+[['','全部'],...Object.entries(GUIDE_LEVELS)].map(([value,label])=>guideButton('filter',label,'data-value="'+value+'" aria-pressed="'+(guideView.level===value)+'"')).join('')+'</div>'+
    '</div><div data-guide-gallery></div></main>';
  if(navScroll)workspace.querySelector('.dg-nav').scrollLeft=navScroll;
  guideGallery();
}

function guideResetCase(){
  Object.assign(guideView,{caseId:null,photos:[],photoIndex:0});
  guideView.photoEpoch++;
}

async function guideOpenCase(id,startPhotoId){
  const item=guideView.data?.cases.find(row=>row.id===id&&row.state==='ready');
  if(!item||!guideView.active)return;
  guideView.caseId=id;
  guideView.photos=[];
  guideView.photoIndex=0;
  const epoch=++guideView.photoEpoch;
  const content=guideDetail(item);
  let dialog=guideRoot().querySelector('.dg-detail-dialog[open]');
  if(dialog){
    dialog.setAttribute('aria-label',item.title);
    dialog.innerHTML=content;
    dialog.querySelector('.dg-detail-close').focus({preventScroll:true});
  }else{
    const scroll={left:window.scrollX,top:window.scrollY,behavior:'instant'};
    dialog=guideDialog('dg-detail-dialog',item.title,content);
    window.scrollTo(scroll);
    dialog.addEventListener('keydown',guidePhotoKey);
    dialog.addEventListener('close',()=>{
      if(guideRoot().querySelector('.dg-detail-dialog[open]'))return;
      guideResetCase();
      if(guideView.active)window.scrollTo(scroll);
    },{once:true});
  }
  guideWatchImages(dialog);
  try{
    const photos=await guideCasePhotos(item);
    if(epoch!==guideView.photoEpoch||!dialog.open)return;
    guideView.photos=photos;
    guideView.photoIndex=Math.max(0,photos.findIndex(photo=>photo.id===(startPhotoId||item.coverId)));
    guideUpdatePhotoArea(dialog,item);
    const lightbox=guideRoot().querySelector('.dg-lightbox[open]');
    if(lightbox)guideUpdatePhotoArea(lightbox,item);
  }catch(error){
    if(epoch===guideView.photoEpoch&&dialog.open)guideMessage(guideError(error));
  }
}

function guideDetail(item){
  const admin=guideCanEdit();
  let reference='';
  try{reference=guideSafeUrl(item.url);}catch{}
  return '<div class="dg-detail-toolbar">'+guideNotice()+
    '<button class="btn dg-detail-close" type="button" data-guide="closeDialog" aria-label="關閉案例" autofocus>×</button></div>'+
    '<div class="dg-detail-body"><div class="dg-detail-photos">'+guidePhotoArea(item,true)+'</div>'+
    '<section class="dg-detail-info"><header><div class="dg-detail-title"><h1>'+escAttr(item.title)+'</h1>'+guideBadge(item)+'</div>'+
    '<p class="dg-detail-path">'+escAttr(guideNames(item).join(' › '))+'</p></header>'+
    (item.description?'<section class="dg-description"><h2>詳細說明</h2><p>'+escAttr(item.description)+'</p></section>':'')+
    (reference?'<p class="dg-detail-reference"><a class="btn dg-reference" href="'+escAttr(reference)+'" target="_blank" rel="noopener noreferrer">查看參考網站 ↗</a></p>':'')+
    (admin?'<div class="dg-detail-actions">'+guideButton('editCase','編輯案例')+guideButton('deleteCase','刪除案例')+'</div>':'')+
    '</section></div>';
}

function guidePhotoArea(item,zoomable){
  const photo=guideView.photos[guideView.photoIndex];
  const image=guideImage(item.id,photo?.id||item.coverId,'full',photo?.name||item.title);
  return '<div class="dg-photo-stage">'+(zoomable?'<button class="dg-photo-zoom" type="button" data-guide="zoom" aria-label="放大照片">'+image+'</button>':image)+
    guidePhotoNav('stepPhoto','照片')+'</div><p class="dg-photo-count" aria-live="polite" hidden></p>';
}

function guideUpdatePhotoArea(dialog,item){
  const photo=guideView.photos[guideView.photoIndex];
  const image=dialog.querySelector('.dg-photo-stage img');
  const photoId=photo?.id||item.coverId;
  const name=photo?.name||item.title;
  if(image.dataset.guideImage!==photoId)guideReplaceImage(image,item.id,photoId,'full',name);
  else image.alt=name;
  const total=guideView.photos.length;
  dialog.querySelector('.dg-photo-nav').hidden=total<2;
  const count=dialog.querySelector('.dg-photo-count');
  count.hidden=total<2;
  count.textContent=total>1?(guideView.photoIndex+1)+' / '+total:'';
}

function guideNotice(){
  const {message}=guideView;
  return '<p class="dg-message" role="status"'+(message?'':' hidden')+'>'+escAttr(message)+'</p>';
}

function guideMessage(message){
  guideView.message=message;
  guideRoot()?.querySelectorAll('.dg-message').forEach(notice=>{
    notice.textContent=message;
    notice.hidden=!message;
  });
}

function guidePhotoStep(step){
  const length=guideView.photos.length;
  if(length<2)return;
  const item=guideView.data.cases.find(row=>row.id===guideView.caseId);
  guideView.photoIndex=(guideView.photoIndex+step+length)%length;
  guideRoot().querySelectorAll('.dg-detail-dialog[open], .dg-lightbox[open]').forEach(dialog=>guideUpdatePhotoArea(dialog,item));
}

function guidePhotoKey(event){
  if(!['ArrowLeft','ArrowRight'].includes(event.key)||guideView.photos.length<2)return;
  event.preventDefault();
  guidePhotoStep(event.key==='ArrowRight'?1:-1);
}

function guideOpenLightbox(){
  const item=guideView.data.cases.find(row=>row.id===guideView.caseId);
  const dialog=guideDialog('dg-lightbox','案例照片',
    '<form method="dialog" class="dg-dialog-actions"><button class="btn btn-sm" autofocus>關閉照片</button></form>'+
    guidePhotoArea(item,false));
  guideUpdatePhotoArea(dialog,item);
  guideWatchImages(dialog);
  dialog.addEventListener('keydown',guidePhotoKey);
}

function guideNavigate(action,id){
  const root=guideRoot();
  const nav=root.querySelector('.dg-nav');
  const oldSpaceId=guideView.spaceId;
  const scrollLeft=nav.scrollLeft;

  if(action==='space'){guideView.spaceId=id;guideView.positionId=null;}
  if(action==='position')guideView.positionId=guideView.positionId===id?null:id;
  guideView.query='';
  root.querySelector('[data-guide-search]').value='';

  // Keep category buttons mounted so a double-click reaches the same button.
  if(oldSpaceId!==guideView.spaceId){
    nav.querySelector('.dg-nav-positions')?.remove();
    nav.insertAdjacentHTML('beforeend',guideChildNavigation());
    nav.scrollLeft=scrollLeft;
  }
  nav.querySelectorAll('[data-guide="space"]').forEach(button=>
    button.setAttribute('aria-pressed',String(button.dataset.id===guideView.spaceId)));
  nav.querySelectorAll('.dg-nav-positions .dg-nav-item').forEach(button=>
    button.setAttribute('aria-pressed',String(button.dataset.id===guideView.positionId)));
  guideImageObserver.disconnect();
  guideGallery();
}

