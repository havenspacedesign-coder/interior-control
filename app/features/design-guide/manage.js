// Runtime-composed module. Design guide management dialogs and actions.
function guideDialog(className,label,content){
  const dialog=document.createElement('dialog');
  dialog.className='dg-dialog '+className;
  dialog.setAttribute('aria-label',label);
  dialog.innerHTML=content;
  dialog.addEventListener('cancel',event=>{if(guideView.busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{
    if(dialog.classList.contains('dg-case-dialog'))guideReleaseDraft();
    dialog.remove();
  },{once:true});
  guideRoot().append(dialog);
  dialog.showModal();
  return dialog;
}

function guideReleaseDraft(){
  if(!guideView.draft)return;
  guideView.draft.items.forEach(item=>{if(item.preview)URL.revokeObjectURL(item.preview);});
  guideView.draft=null;
}

function guideSpaceOptions(spaceId){
  return guideView.data.spaces.map(space=>'<option value="'+escAttr(space.id)+'"'+
    (spaceId===space.id?' selected':'')+'>'+escAttr(space.name)+'</option>').join('');
}

function guideOptions(spaceId,positionId){
  return '<option value="">—</option>'+guideView.data.positions.filter(item=>item.spaceId===spaceId)
    .map(item=>'<option value="'+escAttr(item.id)+'"'+(item.id===positionId?' selected':'')+'>'+escAttr(item.name)+'</option>').join('');
}

async function guideEditor(item){
  if(!guideView.data.spaces.length){
    guideMessage('請先建立一個空間分類，再新增案例。');return;
  }
  const allPhotos=item?await guideList('photos',item.id):[];
  if(!guideView.active)return;
  const items=allPhotos.filter(photo=>photo.state==='ready').sort((a,b)=>a.order-b.order);
  guideView.draft={original:item,items:[...items],existing:items,recovery:allPhotos.filter(photo=>
    photo.state==='deleting'||(photo.state==='staged'&&Date.now()-photo.createdAt>3600000))};
  const spaceId=item?.spaceId||guideView.spaceId||guideView.data.spaces[0].id;
  const positionId=item?item.positionId:guideView.positionId;
  const title=item?'編輯案例':'新增案例';
  const dialog=guideDialog('dg-case-dialog',title,'<form data-guide-form="case">'+
    '<h2>'+title+'</h2><div class="dg-form-grid">'+
    '<label class="dg-form-wide">案例名稱<input name="title" type="text" maxlength="120" required autofocus value="'+escAttr(item?.title||'')+'"></label>'+
    '<label class="dg-form-wide">參考網址<input name="url" type="url" maxlength="2048" value="'+escAttr(item?.url||'')+'"></label>'+
    '<section class="dg-photo-form dg-form-wide"><div class="dg-photo-form-header"><h3>案例照片</h3>'+
    '<p>最左邊是主照片。每張原圖最多 15 MB，共可選 '+GUIDE_MAX_PHOTOS+' 張。</p></div>'+
    '<div data-guide-draft-photos></div><label class="dg-file">加入照片<input type="file" name="photos" accept="image/*" multiple></label>'+
    (guideView.draft.recovery.length?'<p>有待清理的照片。 '+guideButton('cleanPhotos','清理未完成照片')+'</p>':'')+'</section>'+
    '<label>空間分類<select name="spaceId" aria-label="空間分類">'+guideSpaceOptions(spaceId)+'</select></label>'+
    '<label>設計位置（選填）<select name="positionId" aria-label="設計位置">'+guideOptions(spaceId,positionId)+'</select></label>'+
    '<label>設計等級<select name="level" aria-label="設計等級">'+Object.entries(GUIDE_LEVELS).map(([value,label])=>'<option value="'+value+'"'+((item?.level||'medium')===value?' selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
    '<label class="dg-form-wide">詳細說明<textarea name="description" rows="6" maxlength="40000" placeholder="例如材料、尺寸、做法與費用說明">\n'+escAttr(item?.description||'')+'</textarea></label>'+
    '</div><p class="dg-form-error" role="alert" hidden></p><div class="dg-dialog-actions">'+guideButton('closeDialog','取消')+
    '<button type="submit" class="btn btn-sm" data-primary>儲存案例</button></div></form>');
  guideDraftPhotos(dialog);
}

function guideDraftPhotos(dialog){
  const target=dialog.querySelector('[data-guide-draft-photos]');
  const items=guideView.draft.items;
  target.innerHTML=items.length?'<ol class="dg-photo-list">'+items.map((photo,index)=>'<li>'+
    (photo.preview?'<img class="dg-local-image" alt="" src="'+escAttr(photo.preview)+'">':guideImage(photo.caseId,photo.id,'thumb',''))+
    '<div class="dg-photo-caption"><strong title="'+escAttr(photo.name)+'">'+escAttr(photo.name)+'</strong><span>'+(index===0?'主照片':'補充照片')+'</span></div>'+
    '<span class="dg-rank-controls">'+guideButton('photoLeft','←','aria-label="照片左移" data-index="'+index+'"'+(!index?' disabled':''))+
    guideButton('photoRight','→','aria-label="照片右移" data-index="'+index+'"'+(index===items.length-1?' disabled':''))+
    guideButton('removePhoto','移除','data-index="'+index+'"')+'</span></li>').join('')+'</ol>':'';
  guideWatchImages(target);
}

function guideClassificationDialog(kind,item){
  const title=(item?'重新命名':'新增')+(kind==='spaces'?'空間分類':'設計位置');
  const dialog=guideDialog('dg-small-dialog',title,'<form data-guide-form="classification" data-kind="'+kind+'" data-id="'+escAttr(item?.id||'')+'">'+
    '<h2>'+title+'</h2>'+
    (kind==='positions'&&!item?'<label>空間分類<select name="spaceId" required>'+guideSpaceOptions(guideView.spaceId)+'</select></label>':'')+
    '<label>名稱<input name="name" type="text" maxlength="80" autofocus required value="'+escAttr(item?.name||'')+'"></label>'+
    '<p class="dg-form-error" role="alert" hidden></p><div class="dg-dialog-actions">'+guideButton('closeDialog','取消')+
    '<button type="submit" class="btn btn-sm" data-primary>儲存</button></div></form>');
  dialog.querySelector('input').select();
}

async function guideSaveClassification(form){
  guideRequireEdit();
  const name=form.elements.name.value.trim();
  if(!name||name.length>80)throw new Error('請輸入 1 至 80 個字的名稱。');
  const kind=form.dataset.kind,id=form.dataset.id;
  const spaceId=form.elements.spaceId?.value||guideView.data.positions.find(row=>row.id===id)?.spaceId;
  const rows=guideView.data[kind].filter(row=>kind==='spaces'||row.spaceId===spaceId);
  const rank=guideRankBetween(rows.at(-1)?.rank);
  const nextId=id||guideId();
  await guideTransaction(async tx=>{
    if(id){
      const row=await tx.get(kind,id);
      if(!row)throw new Error('分類已被移除。');
      tx.put(kind,{...row,name});
    }else if(kind==='spaces'){
      tx.put('spaces',{id:nextId,name,rank,positionCount:0,caseCount:0});
    }else{
      const space=await tx.get('spaces',spaceId);
      if(!space)throw new Error('找不到所屬的空間分類。');
      tx.put('spaces',{...space,positionCount:space.positionCount+1});
      tx.put('positions',{id:nextId,spaceId,name,rank,caseCount:0});
    }
  });
  guideView.spaceId=kind==='spaces'?nextId:spaceId;
  guideView.positionId=kind==='positions'?nextId:null;
  guideView.query='';
}

async function guideRemoveClassification(kind,id){
  guideRequireEdit();
  const selected=guideView.data[kind].find(row=>row.id===id);
  if(!selected)return;
  if(selected.positionCount||selected.caseCount)throw new Error('分類仍有設計位置或案例。請先移動或刪除其中的項目。');
  if(!confirm('確定刪除「'+selected.name+'」？'))return;
  await guideTransaction(async tx=>{
    const row=await tx.get(kind,id);
    if(!row)return;
    if(row.positionCount||row.caseCount)throw new Error('分類目前含有資料，無法刪除。');
    if(kind==='positions'){
      const space=await tx.get('spaces',row.spaceId);
      tx.put('spaces',{...space,positionCount:space.positionCount-1});
    }
    tx.delete(kind,id);
  });
  await guideRefresh();
}

function guideSiblings(kind,row){
  return guideView.data[kind].filter(item=>{
    if(kind==='positions')return item.spaceId===row.spaceId;
    return item.state==='ready'&&item.spaceId===row.spaceId&&item.positionId===row.positionId;
  });
}

async function guideReorder(kind,id,targetId,side){
  guideRequireEdit();
  const row=guideView.data[kind].find(item=>item.id===id);
  if(!row||targetId===id)return;
  const peers=guideSiblings(kind,row).filter(item=>item.id!==id);
  const at=peers.findIndex(item=>item.id===targetId);
  if(at<0)return;
  const index=at+(side==='after'?1:0);
  const before=peers[index-1],after=peers[index];
  const rank=guideRankBetween(before?.rank,after?.rank);
  await guideTransaction(async tx=>{
    const current=await tx.get(kind,id);
    if(!current||current.rank!==row.rank||current.spaceId!==row.spaceId||current.positionId!==row.positionId||
      (kind==='cases'&&current.state!=='ready'))throw new Error('項目已更新，請重新載入後再排序。');
    tx.put(kind,{...current,rank,...(kind==='cases'?{revision:current.revision+1}:{})});
  });
  await guideRefresh();
}

function guideDrag(event){
  if(!guideCanEdit())return;
  const handle=event.target.closest('[data-guide-rank]');
  const target=event.target.closest('[data-guide-drop]');
  if(event.type==='dragstart'&&handle){
    guideView.drag={kind:handle.dataset.guideRank,id:handle.dataset.guideId};
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/plain',handle.dataset.guideId);
    return;
  }
  if(event.type==='dragend'||event.type==='drop'){
    guideRoot().querySelectorAll('.dg-drop-target').forEach(el=>el.classList.remove('dg-drop-target'));
  }
  const state=guideView.drag;
  if(event.type==='dragend'){guideView.drag=null;return;}
  if(!state||!target||target.dataset.guideDrop!==state.kind)return;
  if(event.type==='dragleave'){
    if(!target.contains(event.relatedTarget))target.classList.remove('dg-drop-target');
    return;
  }
  event.preventDefault();
  if(event.type==='dragover'){target.classList.add('dg-drop-target');return;}
  if(event.type==='drop'){
    guideView.drag=null;
    const bounds=target.getBoundingClientRect();
    const after=event.clientX>=bounds.left+bounds.width/2;
    guideRun(()=>guideReorder(state.kind,state.id,target.dataset.id,after?'after':'before'));
  }
}

async function guideSaveCase(form){
  guideRequireEdit();
  const draft=guideView.draft;
  const values={
    title:form.elements.title.value.trim(),spaceId:form.elements.spaceId.value,positionId:form.elements.positionId.value||null,
    level:form.elements.level.value,description:form.elements.description.value,url:guideSafeUrl(form.elements.url.value.trim())
  };
  if(!values.title||values.title.length>120||values.description.length>40000||values.url.length>2048||!GUIDE_LEVELS[values.level])throw new Error('請確認案例名稱、等級及說明長度。');
  if(!draft.items.length)throw new Error('請加入至少一張照片。');
  if(draft.items.length>GUIDE_MAX_PHOTOS)throw new Error('照片最多 '+GUIDE_MAX_PHOTOS+' 張，請先移除多出的照片再儲存。');
  const former=draft.original;
  const moved=former&&(former.spaceId!==values.spaceId||former.positionId!==values.positionId);
  const first=guideView.data.cases.find(item=>item.spaceId===values.spaceId&&item.positionId===values.positionId&&item.state==='ready');
  const rank=!former||moved?guideRankBetween('',first?.rank):former.rank;
  const item=former||await guideCreateDraft(values,rank);
  const staged=[],ordered=[];
  try{
    for(const row of draft.items){
      if(!row.file){ordered.push(row);continue;}
      const result=await guideStagePhoto(item.id,row.file);
      staged.push(result.photo);
      if(result.failed)throw new Error('照片上傳未完成，請稍後再試。');
      ordered.push(result.photo);
    }
    const retained=new Set(ordered.map(photo=>photo.id));
    const removed=draft.existing.filter(photo=>!retained.has(photo.id));
    await guideCommitCase(item,values,rank,ordered,removed);
    const cleanup=await Promise.allSettled(removed.map(guideCleanPhoto));
    if(removed.length)guideClearImages();
    return {id:item.id,cleanupPending:cleanup.some(result=>result.status==='rejected')};
  }catch(error){
    const recovery=await Promise.allSettled(staged.map(guideCleanPhoto));
    if(!former){
      try{await guideDeleteCase(item);}catch{throw new Error(guideError(error)+' 可在圖庫的待處理案例中重試清理。');}
    }
    if(recovery.some(result=>result.status==='rejected'))throw new Error(guideError(error)+' 仍有未完成照片可在編輯頁清理。');
    throw error;
  }
}

function guideInput(event){
  const input=event.target;
  if(input.matches('[data-guide-search]')){
    guideView.query=input.value;
    guideGallery();
    return;
  }
  if(input.name==='spaceId'&&input.form?.dataset.guideForm==='case'){
    input.form.elements.positionId.innerHTML=guideOptions(input.value,null);
  }
  if(input.name==='photos'&&input.form?.dataset.guideForm==='case'){
    const draft=guideView.draft;
    const files=[...input.files];
    if(!files.length)return;
    input.value='';
    const error=input.form.querySelector('.dg-form-error');
    if(draft.items.length+files.length>GUIDE_MAX_PHOTOS||files.some(file=>!file.type.startsWith('image/')||file.size>15*1024*1024)){
      error.textContent='最多 '+GUIDE_MAX_PHOTOS+' 張，每張須為 15 MB 以內的圖片。';error.hidden=false;return;
    }
    error.hidden=true;
    draft.items.push(...files.map(file=>({name:file.name,file,preview:URL.createObjectURL(file)})));
    guideDraftPhotos(input.closest('dialog'));
  }
}

async function guideRun(action){
  if(guideView.busy)return;
  const root=guideRoot(),dialog=root.querySelector('.dg-case-dialog[open],.dg-small-dialog[open]');
  const errorBox=dialog?.querySelector('[role=alert]');
  if(errorBox)errorBox.hidden=true;
  guideView.busy=true;
  const enabled=dialog?[...dialog.querySelectorAll('button,input,textarea,select')].filter(el=>!el.disabled):[];
  // Start before disabling controls so the handler can read the submitted form.
  try{
    const running=action();
    enabled.forEach(el=>el.disabled=true);
    await running;
  }catch(error){
    if(errorBox){
      errorBox.textContent=guideError(error);errorBox.hidden=false;
    }else guideMessage(guideError(error));
  }finally{
    guideView.busy=false;
    enabled.forEach(el=>el.disabled=false);
  }
}

function guideSubmit(event){
  const form=event.target;
  if(!form.dataset.guideForm)return;
  event.preventDefault();
  guideRun(async()=>{
    const dialog=form.closest('dialog');
    if(form.dataset.guideForm==='classification'){
      await guideSaveClassification(form);
      dialog.close();
      await guideRefresh();
      return;
    }
    const {id,cleanupPending}=await guideSaveCase(form);
    dialog.close();
    guideView.message=cleanupPending?'案例已儲存，部分舊照片可在編輯頁重試清理。':'案例已儲存。';
    await guideRefresh();
    await guideOpenCase(id);
  });
}

function guideCategoryAction(event){
  if(!guideCanEdit()||guideView.busy)return;
  const button=event.target.closest('.dg-nav [data-guide="space"], .dg-nav [data-guide="position"]');
  if(!button)return;
  const kind=button.dataset.guide==='space'?'spaces':'positions';
  const item=guideView.data[kind].find(row=>row.id===button.dataset.id);
  if(!item)return;

  if(event.type==='dblclick'||event.key==='F2'){
    event.preventDefault();
    guideRoot().querySelector('.dg-category-menu')?.remove();
    guideClassificationDialog(kind,item);
    return;
  }
  if(event.type!=='contextmenu')return;
  event.preventDefault();
  guideRoot().querySelector('.dg-category-menu')?.remove();
  const menu=document.createElement('div');
  menu.className='dg-category-menu';
  menu.setAttribute('popover','auto');
  menu.innerHTML=guideButton('deleteCategory','刪除','data-kind="'+kind+'" data-id="'+escAttr(item.id)+'"');
  menu.addEventListener('toggle',change=>{if(change.newState==='closed')menu.remove();});
  guideRoot().append(menu);
  menu.showPopover();
  const bounds=button.getBoundingClientRect();
  const clickX=event.clientX||bounds.left;
  const clickY=event.clientY||bounds.bottom;
  menu.style.left=Math.max(0,Math.min(clickX,document.documentElement.clientWidth-menu.offsetWidth-8))+'px';
  menu.style.top=Math.max(0,Math.min(clickY,window.innerHeight-menu.offsetHeight-8))+'px';
  menu.querySelector('button').focus();
}

function guideClick(event){
  const button=event.target.closest('[data-guide]');
  if(!button||guideView.busy)return;
  const {guide:action,id,kind,value,index}=button.dataset;
  if(action==='space'||action==='position'){guideNavigate(action,id);return;}
  if(action==='filter'){guideView.level=value;guideRoot().querySelectorAll('[data-guide=filter]').forEach(control=>control.setAttribute('aria-pressed',String(control===button)));guideGallery();return;}
  if(action==='open'){guideOpenCase(id);return;}
  if(action==='refresh'){guideRefresh();return;}
  if(action==='back'){guideView.caseId=null;guideView.photoEpoch++;guidePaint();return;}
  if(action==='previousPhoto'||action==='nextPhoto'){guidePhotoStep(action==='nextPhoto'?1:-1);return;}
  if(action==='zoom'){
    const dialog=guideDialog('dg-lightbox','案例照片','');
    guidePaintLightbox(dialog);
    dialog.addEventListener('keydown',key=>{
      if(!['ArrowLeft','ArrowRight'].includes(key.key))return;
      key.preventDefault();guidePhotoStep(key.key==='ArrowRight'?1:-1);
    });
    return;
  }
  if(action==='closeDialog'){button.closest('dialog').close();return;}
  if(!guideCanEdit())return;
  const {data,caseId,draft}=guideView;
  const item=data.cases.find(row=>row.id===caseId);
  if(action==='newCase'||action==='editCase'){guideRun(()=>guideEditor(action==='editCase'?item:null));return;}
  if(action==='newSpace'||action==='newPosition'){
    guideClassificationDialog(action==='newSpace'?'spaces':'positions');
    return;
  }
  if(action==='deleteCategory'){
    button.closest('.dg-category-menu').remove();
    guideRun(()=>guideRemoveClassification(kind,id));
    return;
  }
  if(action==='deleteCase'||action==='cleanCase'){
    const selected=action==='deleteCase'?item:data.cases.find(row=>row.id===id);
    if(!selected||!confirm('確定移除「'+selected.title+'」？')||!confirm('再次確認：這筆案例及其照片將永久移除。'))return;
    guideRun(async()=>{
      await guideDeleteCase(selected);
      guideView.caseId=null;
      guideView.message='案例已移除。';
      await guideRefresh();
    });
    return;
  }
  if(action==='cleanPhotos'){
    if(!confirm('確定清理未完成或已移除的照片？'))return;
    const dialog=button.closest('dialog');
    guideRun(async()=>{
      for(const photo of draft.recovery)await guideCleanPhoto(photo);
      draft.recovery=[];
      dialog.querySelector('[data-guide=cleanPhotos]')?.parentElement.remove();
    });
    return;
  }
  if(action==='moveUp'||action==='moveDown'){
    const row=data[kind].find(entry=>entry.id===id);
    const peers=guideSiblings(kind,row);
    const offset=action==='moveUp'?-1:1;
    const neighbor=peers[peers.findIndex(entry=>entry.id===id)+offset];
    if(neighbor)guideRun(()=>guideReorder(kind,id,neighbor.id,offset<0?'before':'after'));
    return;
  }
  if(draft&&['photoLeft','photoRight','removePhoto'].includes(action)){
    const dialog=button.closest('dialog');
    const [photo]=draft.items.splice(Number(index),1);
    if(action==='removePhoto'){if(photo.preview)URL.revokeObjectURL(photo.preview);}
    else draft.items.splice(Number(index)+(action==='photoLeft'?-1:1),0,photo);
    guideDraftPhotos(dialog);
  }
}

