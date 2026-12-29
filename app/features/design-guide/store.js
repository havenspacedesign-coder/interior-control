// Runtime-composed module. Design guide storage and transactions.
const DESIGN_GUIDE_PRODUCTION_ENABLED = true;
const GUIDE_COLLECTIONS = {
  spaces: 'designGuideSpaces', positions: 'designGuidePositions',
  cases: 'designGuideCases', photos: 'designGuidePhotos'
};
const GUIDE_LEVELS = {low:'低', medium:'中', high:'高'};
const GUIDE_MAX_PHOTOS = 5;
const GUIDE_MAX_PHOTO_BYTES = 15*1024*1024;
const GUIDE_PHOTO_TYPES = new Set(['image/jpeg','image/png','image/webp','image/avif','image/gif','image/bmp','image/x-ms-bmp','image/svg+xml']);
const GUIDE_SCALE = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function guideCanRead(){
  return !!currentUser && ['manager','admin','supervisor','staff'].includes(currentRole);
}

function guideCanEdit(){
  return guideCanRead() && isAdmin();
}

function guideRequireEdit(){
  if(!guideCanEdit())throw new Error('目前帳號只能瀏覽設計指南。');
}

function guideId(){
  return crypto.randomUUID();
}

function guideRankBetween(lower='',upper=''){
  if(upper&&lower>=upper)throw new Error('排序資料已變更，請重新載入。');
  let prefix='';
  for(let index=0;;index++){
    const low=lower[index]?GUIDE_SCALE.indexOf(lower[index]):0;
    const high=upper[index]?GUIDE_SCALE.indexOf(upper[index]):GUIDE_SCALE.length-1;
    if(high-low>1){
      return prefix+GUIDE_SCALE[Math.floor((low+high)/2)]+guideId().replaceAll('-','')+'V';
    }
    prefix+=GUIDE_SCALE[low];
    if(high>low)upper='';
  }
}

function guideOrder(items){
  return [...items].sort((a,b)=>a.rank===b.rank?a.id.localeCompare(b.id):(a.rank<b.rank?-1:1));
}

function guideSafeUrl(value){
  if(!value)return '';
  try{
    const parsed=new URL(value);
    if(['https:','http:'].includes(parsed.protocol))return parsed.href;
  }catch{}
  throw new Error('參考網址須以 http:// 或 https:// 開頭。');
}

function guideSearchText(value){
  return String(value??'').normalize('NFKC').toLowerCase().replace(/(?<=\d),(?=\d)/g,'');
}

function guideIDBRequest(request){
  return new Promise((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

let guideLocalDatabase;
function guideOpenLocal(){
  if(!guideLocalDatabase){
    const opening=indexedDB.open('interior-control-design-guide-preview',2);
    opening.onupgradeneeded=event=>{
      const db=opening.result;
      const transaction=opening.transaction;
      const examples=[
        ['玄關',['鞋櫃','端景']],['客廳',['電視牆','沙發背牆']],['餐廳',['餐邊櫃']],['廚房',['廚具','中島吧台']],
        ['臥室',['床頭牆','衣櫃']],['浴室',[]],['展示櫃',[]],['屏風',[]]
      ];
      if(event.oldVersion===0){
        for(const key of [...Object.keys(GUIDE_COLLECTIONS),'images'])db.createObjectStore(key);
        examples.forEach(([name,positions],index)=>{
          const id=guideId();
          transaction.objectStore('spaces').put({id,name,rank:GUIDE_SCALE[index+1],positionCount:positions.length,caseCount:0},id);
          positions.forEach((label,order)=>{
            const positionId=guideId();
            transaction.objectStore('positions').put({id:positionId,spaceId:id,name:label,rank:GUIDE_SCALE[order+1],caseCount:0},positionId);
          });
        });
        return;
      }

      const spaces=transaction.objectStore('spaces');
      const request=spaces.getAll();
      request.onsuccess=()=>{
        const remaining=guideOrder(request.result);
        const defaults=examples.flatMap(([name])=>{
          const index=remaining.findIndex(row=>row.name===name);
          if(index>=0)return remaining.splice(index,1);
          if(name==='浴室')return [{id:guideId(),name,caseCount:0,positionCount:0}];
          return [];
        });
        let lastRank='';
        for(const space of [...defaults,...remaining]){
          lastRank=guideRankBetween(lastRank);
          spaces.put({...space,rank:lastRank},space.id);
        }
      };
    };
    guideLocalDatabase=guideIDBRequest(opening).then(database=>{
      database.onversionchange=()=>{
        database.close();
        guideLocalDatabase=null;
      };
      return database;
    });
    guideLocalDatabase.catch(()=>{guideLocalDatabase=null;});
  }
  return guideLocalDatabase;
}

async function guideLocalTransaction(keys,mode,work){
  const database=await guideOpenLocal();
  const transaction=database.transaction(keys,mode);
  const done=new Promise((resolve,reject)=>{
    transaction.oncomplete=resolve;
    transaction.onabort=()=>reject(transaction.error||new Error('本機資料未能儲存。'));
  });
  try{
    const result=await work(transaction);
    await done;
    return result;
  }catch(error){
    try{transaction.abort();}catch{}
    await done.catch(()=>{});
    throw error;
  }
}

function guideDocument(kind,id){
  return doc(db,GUIDE_COLLECTIONS[kind],id);
}

async function guideList(kind,caseId){
  if(!guideCanRead()||(!localTestMode&&!DESIGN_GUIDE_PRODUCTION_ENABLED))throw new Error('設計指南尚無讀取權限。');
  if(localTestMode){
    const rows=await guideLocalTransaction([kind],'readonly',tx=>guideIDBRequest(tx.objectStore(kind).getAll()));
    return caseId?rows.filter(item=>item.caseId===caseId):rows;
  }
  const ref=collection(db,GUIDE_COLLECTIONS[kind]);
  const filters=caseId?[where('caseId','==',caseId)]:[];
  if(!guideCanEdit()&&['cases','photos'].includes(kind))filters.push(where('state','==','ready'));
  const result=await getDocs(filters.length?query(ref,...filters):ref);
  return result.docs.map(item=>({...item.data(),id:item.id}));
}

async function guideListReadyPhotos(caseIds){
  if(!guideCanRead()||(!localTestMode&&!DESIGN_GUIDE_PRODUCTION_ENABLED))throw new Error('設計指南尚無讀取權限。');
  if(localTestMode){
    const wanted=new Set(caseIds);
    const photos=await guideLocalTransaction(['photos'],'readonly',tx=>guideIDBRequest(tx.objectStore('photos').getAll()));
    return photos.filter(photo=>photo.state==='ready'&&wanted.has(photo.caseId));
  }

  const photos=collection(db,GUIDE_COLLECTIONS.photos);
  try{
    const result=await getDocs(query(photos,where('caseId','in',caseIds),where('state','==','ready')));
    return result.docs.map(item=>({...item.data(),id:item.id}));
  }catch(error){
    // Keep the existing per-case read available for projects without a matching index.
    if(error.code!=='failed-precondition')throw error;
    const result=[];
    for(const id of caseIds){
      const rows=await guideList('photos',id);
      result.push(...rows.filter(photo=>photo.state==='ready'));
    }
    return result;
  }
}

async function guideTransaction(work){
  guideRequireEdit();
  if(localTestMode){
    return guideLocalTransaction(Object.keys(GUIDE_COLLECTIONS),'readwrite',tx=>work({
      get:(kind,id)=>guideIDBRequest(tx.objectStore(kind).get(id)),
      put:(kind,value)=>tx.objectStore(kind).put(value,value.id),
      delete:(kind,id)=>tx.objectStore(kind).delete(id)
    }));
  }
  if(!DESIGN_GUIDE_PRODUCTION_ENABLED)throw new Error('設計指南尚未在正式環境啟用。');
  return fbRunTransaction(db,tr=>work({
    get:async(kind,id)=>{
      const snapshot=await tr.get(guideDocument(kind,id));
      return snapshot.exists()?{...snapshot.data(),id}:undefined;
    },
    put:(kind,value)=>tr.set(guideDocument(kind,value.id),value),
    delete:(kind,id)=>tr.delete(guideDocument(kind,id))
  }));
}

function guidePhotoPath(caseId,photoId,variant){
  return ['designGuide',caseId,photoId,variant+'.webp'].join('/');
}

async function guidePhotoBlob(caseId,photoId,variant){
  if(!guideCanRead()||(!localTestMode&&!DESIGN_GUIDE_PRODUCTION_ENABLED))throw new Error('沒有照片讀取權限。');
  const path=guidePhotoPath(caseId,photoId,variant);
  if(!localTestMode)return guideStorageGetBlob(storageRef(storage,path),variant==='thumb'?300*1024:2*1024*1024);
  const file=await guideLocalTransaction(['images'],'readonly',tx=>guideIDBRequest(tx.objectStore('images').get(path)));
  if(!file)throw new Error('找不到照片。');
  return file;
}

async function guideWritePhotoFile(caseId,photoId,variant,blob){
  guideRequireEdit();
  const path=guidePhotoPath(caseId,photoId,variant);
  if(!localTestMode)return uploadBytes(storageRef(storage,path),blob,{contentType:'image/webp'});
  return guideLocalTransaction(['images'],'readwrite',tx=>tx.objectStore('images').put(blob,path));
}

async function guideRemovePhotoFile(caseId,photoId,variant){
  guideRequireEdit();
  const path=guidePhotoPath(caseId,photoId,variant);
  if(localTestMode)return guideLocalTransaction(['images'],'readwrite',tx=>tx.objectStore('images').delete(path));
  try{await deleteStorageObject(storageRef(storage,path));}
  catch(error){if(error.code!=='storage/object-not-found')throw error;}
}

function guidePhotoFileError(file){
  if(file.size>GUIDE_MAX_PHOTO_BYTES)return '超過單張照片 15 MB 的大小限制。';
  if(!GUIDE_PHOTO_TYPES.has(file.type))return '的格式不支援。HEIC 照片請先轉為 JPEG。';
  return '';
}

async function guideEncodePhoto(file){
  const error=guidePhotoFileError(file);
  if(error)throw new Error('「'+file.name+'」'+error);
  const image=await createImageBitmap(file);
  try{
    if(image.width*image.height>50000000)throw new Error('照片解析度過大，請先縮小後再上傳。');
    const encode=async(maximum,quality,limit)=>{
      const scale=Math.min(1,maximum/Math.max(image.width,image.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      const context=canvas.getContext('2d');
      if(!context)throw new Error('目前瀏覽器無法壓縮照片。');
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
      if(!blob||blob.type!=='image/webp'||blob.size>limit)throw new Error('照片壓縮失敗或檔案仍然過大，請先縮小後再上傳。');
      return blob;
    };
    const [full,thumb]=await Promise.all([encode(1800,.8,2*1024*1024),encode(560,.72,300*1024)]);
    return {full,thumb};
  }finally{image.close();}
}

async function guideStagePhoto(caseId,file){
  const images=await guideEncodePhoto(file);
  const photo={id:guideId(),caseId,name:file.name.slice(0,140),state:'staged',order:0,createdAt:Date.now()};
  await guideTransaction(async tx=>{
    const item=await tx.get('cases',caseId);
    if(!item||item.state==='deleting')throw new Error('案例已移除或正在清理。');
    tx.put('photos',photo);
  });
  const uploads=await Promise.allSettled(Object.entries(images).map(([variant,blob])=>guideWritePhotoFile(caseId,photo.id,variant,blob)));
  return {photo,failed:uploads.some(upload=>upload.status==='rejected')};
}

async function guideCleanPhoto(photo){
  const locked=await guideTransaction(async tx=>{
    const [stored,item]=await Promise.all([tx.get('photos',photo.id),tx.get('cases',photo.caseId)]);
    if(!stored)return false;
    if(stored.caseId!==photo.caseId)throw new Error('照片所屬案例有變更，請重新載入。');
    if(item?.state!=='deleting'&&stored.state==='ready')throw new Error('使用中的照片無法清理。');
    tx.put('photos',{...stored,state:'deleting'});
    return true;
  });
  if(!locked)return;
  // Keep the photo document until both objects are gone, so a failed cleanup can be retried.
  const deleted=await Promise.allSettled(['full','thumb'].map(variant=>guideRemovePhotoFile(photo.caseId,photo.id,variant)));
  const failed=deleted.find(result=>result.status==='rejected');
  if(failed)throw failed.reason;
  await guideTransaction(async tx=>{
    const stored=await tx.get('photos',photo.id);
    if(stored?.state==='deleting')tx.delete('photos',photo.id);
  });
}

async function guideDestination(tx,spaceId,positionId){
  const [space,position]=await Promise.all([
    tx.get('spaces',spaceId),positionId?tx.get('positions',positionId):undefined
  ]);
  if(!space||(positionId&&position?.spaceId!==spaceId))throw new Error('分類已變更，請重新選擇。');
  return position?{kind:'positions',row:position}:{kind:'spaces',row:space};
}

function guideChangeCaseCount(tx,destination,delta){
  tx.put(destination.kind,{...destination.row,caseCount:destination.row.caseCount+delta});
}

async function guideCreateDraft(values,rank){
  const item={...values,id:guideId(),rank,state:'draft',coverId:null,revision:0,createdAt:Date.now()};
  await guideTransaction(async tx=>{
    const destination=await guideDestination(tx,item.spaceId,item.positionId);
    guideChangeCaseCount(tx,destination,1);
    tx.put('cases',item);
  });
  return item;
}

async function guideCommitCase(original,values,rank,ordered,removed){
  return guideTransaction(async tx=>{
    const [item,photos,destination]=await Promise.all([
      tx.get('cases',original.id),
      Promise.all([...ordered,...removed].map(photo=>tx.get('photos',photo.id))),
      guideDestination(tx,values.spaceId,values.positionId)
    ]);
    if(!item||item.revision!==original.revision||item.state==='deleting')throw new Error('案例已由其他人更新，請重新開啟編輯。');
    if(photos.some((photo,index)=>!photo||photo.caseId!==item.id
      ||(index<ordered.length&&!['staged','ready'].includes(photo.state))))throw new Error('照片清單已變更，請重新開啟編輯。');
    if(item.spaceId!==values.spaceId||item.positionId!==values.positionId){
      const from=await guideDestination(tx,item.spaceId,item.positionId);
      guideChangeCaseCount(tx,from,-1);
      guideChangeCaseCount(tx,destination,1);
    }
    photos.forEach((photo,index)=>tx.put('photos',index<ordered.length?
      {...photo,state:'ready',order:index}:{...photo,state:'deleting'}));
    tx.put('cases',{...item,...values,rank,state:'ready',coverId:ordered[0].id,revision:item.revision+1});
  });
}

async function guideDeleteCase(target){
  await guideTransaction(async tx=>{
    const item=await tx.get('cases',target.id);
    if(!item)return;
    if(item.revision!==target.revision&&item.state!=='deleting')throw new Error('案例已由其他人更新，請重新確認。');
    if(item.state!=='deleting')tx.put('cases',{...item,state:'deleting',revision:item.revision+1});
  });
  const photos=await guideList('photos',target.id);
  for(const photo of photos)await guideCleanPhoto(photo);
  return guideTransaction(async tx=>{
    const item=await tx.get('cases',target.id);
    if(!item||item.state!=='deleting')return;
    const parent=await guideDestination(tx,item.spaceId,item.positionId);
    guideChangeCaseCount(tx,parent,-1);
    tx.delete('cases',item.id);
  });
}

