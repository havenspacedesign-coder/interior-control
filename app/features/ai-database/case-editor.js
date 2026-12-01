import {HOUSE_TYPES,SCOPES,FILE_TYPES} from './model.js';
import {categoryModule} from './module-registry.js';
import {esc,date} from './ui-utils.js';
import {renderFile as fileMarkup} from './file-view.js';
import {renderAnalysis} from './analysis-client.js';
import {renderDesignCosts} from './design-cost.js';
const FILE_DISPLAY_ORDER=['drawing','quote','change','photo'];

function renderFileGroup(kind,files){
  const group=files.filter(file=>file.kind===kind);
  const photo=kind==='photo';
  const upload=photo||!group.length?`<label class="btn btn-sm">＋${photo?'上傳照片':'上傳 PDF'}
    <input type="file" data-upload="${kind}" ${photo?'multiple':''} accept="${photo?'image/jpeg,image/png,image/webp':'application/pdf,.pdf'}" hidden>
  </label>`:'';
  return `<section class="aidb-file-group">
    <div class="aidb-file-heading"><h3>${FILE_TYPES[kind]}${kind==='change'?'（選填）':''}</h3>${upload}</div>
    ${group.length?`<div class="${photo?'aidb-photo-grid':'aidb-document-list'}">${group.map(fileMarkup).join('')}</div>`:'<p class="aidb-muted aidb-small">尚未上傳</p>'}
  </section>`;
}
export function renderCaseContent(state,{selectedCategory,selectedCase,analysis,canManageDesignCosts=false}){
    const category=state.categories.find(c=>c.id===selectedCategory),project=state.cases.find(c=>c.id===selectedCase);
    if(!category)return '<section class="card aidb-empty">請選擇左側分類，或新增大分類。</section>';
    if(!categoryModule(category).supportsCases)return `<section class="card aidb-empty"><h2>${esc(category.name)}</h2><p>此分類的專屬內容尚未建立。</p></section>`;
    if(!project)return `<section class="card aidb-empty"><h2>${esc(category.name)}</h2><p>選擇左側案件，或新增第一筆案件資料。</p><button class="btn btn-p" data-action="case.create" data-id="${esc(category.id)}">＋新增案件</button></section>`;
    const files=state.files.filter(f=>f.caseId===project.id);
    return `<div class="aidb-case-heading"><div><h2>${esc(project.name)}</h2><span class="aidb-muted aidb-small">${project.updatedAt?'最後修改：'+date(project.updatedAt):''}</span></div><button class="btn btn-sm btn-danger" data-action="case.delete" data-id="${esc(project.id)}">刪除案件</button></div>${project.contentRevision>1?'<p class="aidb-update-note">案件資料更新後，可重新執行 AI 分析。</p>':''}
    <details class="card aidb-section" open><summary>1. 基本資料</summary><form id="aidb-case-form" data-case-id="${esc(project.id)}"><div class="aidb-form-grid"><label>案件名稱<input name="name" required maxlength="120" value="${esc(project.name)}"></label><label>室內實際坪數<input name="area" type="number" min="0" step="any" value="${project.area??''}"></label><label>工程總金額（新台幣）<input name="amount" type="number" min="0" step="any" value="${project.amount??''}"><small>完工實際結算金額，不含設計費。</small></label><label>案件年份<input name="year" type="number" min="1900" max="2200" step="1" value="${project.year??''}"></label><label>房屋類型<select name="houseType"><option value="">請選擇</option>${HOUSE_TYPES.map(type=>`<option ${project.houseType===type?'selected':''}>${type}</option>`).join('')}</select></label><label>官方網址<input name="url" type="url" placeholder="https://" value="${esc(project.url)}">${project.url?`<a href="${esc(project.url)}" target="_blank" rel="noopener noreferrer">開啟官方案例</a>`:''}</label><fieldset class="aidb-full"><legend>施工範圍（可複選）</legend><div class="aidb-scope">${SCOPES.map(scope=>`<label><input type="checkbox" name="scopes" value="${scope}" ${(project.scopes||[]).includes(scope)?'checked':''}>${scope}</label>`).join('')}</div></fieldset><label class="aidb-full">備註<textarea name="note" rows="4">${esc(project.note)}</textarea></label></div><div class="aidb-form-footer"><button class="btn btn-p" type="submit">儲存基本資料</button><span class="aidb-draft aidb-muted" aria-live="polite"></span></div></form></details>
    <details class="card aidb-section" open><summary>2. 案件檔案</summary><div class="aidb-section-body">${FILE_DISPLAY_ORDER.map(kind=>renderFileGroup(kind,files)).join('')}</div></details>
    <details class="card aidb-section" open><summary>3. AI 理解摘要</summary><div class="aidb-section-body">${renderAnalysis(analysis)}</div></details>
    <details class="card aidb-section" open><summary>4. AI 學習紀錄</summary><div class="aidb-section-body aidb-learning-list" data-learning-history></div></details>
    <details class="card aidb-section" open><summary>5. AI 待回答問題</summary><div class="aidb-section-body aidb-learning-list" data-learning-queue></div></details>
    ${canManageDesignCosts?renderDesignCosts(state.designCosts,project,files,state.designCostLoadError):''}`;
  }
