# 設計指南 Firebase 規則變更提案

本文件供審閱。合併時以 Firebase 上目前生效的規則為基準，只加入下列設計指南範圍，保留既有規則。專案的 Storage Rules 位於測試審查資料夾，現場發布版本需另行核對。核可、套用並完成正式環境權限驗證後，再將設計指南的正式環境開關打開。

## Firestore

資料分四個集合，每個空間、位置、案例和照片各有一份文件。案例只存主照片 ID，照片資料及順序各自儲存。搜尋是已登入使用者下載可見案例後在瀏覽器執行。空間的直屬案例及位置分別計數，位置另有案例計數。建立、移動、刪除案例會在交易中更新相應計數。

在 `match /databases/{database}/documents` 中新增下列區塊，沿用現有 `isActiveMember()`、`isAdmin()`。另在既有通用遞迴規則的讀、寫條件各加上 `!isDesignGuideCollection(collection)`，避免較寬鬆的既有規則同時允許寫入。

```text
function isDesignGuideCollection(collection) {
  return collection in [
    'designGuideSpaces', 'designGuidePositions', 'designGuideCases', 'designGuidePhotos'
  ];
}

function designGuideName(data) {
  return data.name is string && data.name.size() > 0 && data.name.size() <= 80
    && data.rank is string && data.rank.size() > 0;
}

function designGuideDestination(data) {
  return data.spaceId is string
    && existsAfter(/databases/$(database)/documents/designGuideSpaces/$(data.spaceId))
    && (data.positionId == null || (data.positionId is string
      && getAfter(/databases/$(database)/documents/designGuidePositions/$(data.positionId)).data.spaceId == data.spaceId));
}

function designGuideCover(caseId, coverId) {
  let photo = getAfter(/databases/$(database)/documents/designGuidePhotos/$(coverId)).data;
  return photo.caseId == caseId && photo.state == 'ready';
}

function designGuideCase(caseId, data) {
  return data.keys().hasOnly([
    'id', 'title', 'description', 'url', 'level', 'spaceId', 'positionId',
    'state', 'coverId', 'rank', 'revision', 'createdAt'
  ]) && data.id == caseId
    && data.title is string && data.title.size() > 0 && data.title.size() <= 120
    && data.description is string && data.description.size() <= 40000
    && data.url is string && data.url.size() <= 2048
    && (data.url == '' || data.url.matches('https?://.+'))
    && data.level in ['low', 'medium', 'high']
    && data.state in ['draft', 'ready', 'deleting'] && data.rank is string && data.rank.size() > 0
    && data.revision is int && data.revision >= 0 && data.createdAt is int
    && designGuideDestination(data)
    && (data.state != 'ready' || (data.coverId is string && designGuideCover(caseId, data.coverId)));
}

function designGuidePhoto(photoId, data) {
  return data.keys().hasOnly(['id', 'caseId', 'name', 'state', 'order', 'createdAt'])
    && data.id == photoId && data.caseId is string && data.name is string && data.name.size() <= 140
    && data.state in ['staged', 'ready', 'deleting']
    && data.order is int && data.order >= 0 && data.order < 24 && data.createdAt is int;
}

match /designGuideSpaces/{id} {
  allow read: if isActiveMember();
  allow create, update: if isAdmin()
    && request.resource.data.keys().hasOnly(['id', 'name', 'rank', 'caseCount', 'positionCount'])
    && request.resource.data.id == id && designGuideName(request.resource.data)
    && request.resource.data.caseCount is int && request.resource.data.caseCount >= 0
    && request.resource.data.positionCount is int && request.resource.data.positionCount >= 0;
  allow delete: if isAdmin() && resource.data.caseCount == 0 && resource.data.positionCount == 0;
}

match /designGuidePositions/{id} {
  allow read: if isActiveMember();
  allow create, update: if isAdmin()
    && request.resource.data.keys().hasOnly(['id', 'spaceId', 'name', 'rank', 'caseCount'])
    && request.resource.data.id == id && designGuideName(request.resource.data)
    && request.resource.data.spaceId is string
    && existsAfter(/databases/$(database)/documents/designGuideSpaces/$(request.resource.data.spaceId))
    && (resource == null || request.resource.data.spaceId == resource.data.spaceId)
    && request.resource.data.caseCount is int && request.resource.data.caseCount >= 0;
  allow delete: if isAdmin() && resource.data.caseCount == 0;
}

match /designGuideCases/{id} {
  allow read: if isAdmin() || (isActiveMember() && resource.data.state == 'ready');
  allow create: if isAdmin() && designGuideCase(id, request.resource.data)
    && request.resource.data.state == 'draft' && request.resource.data.coverId == null;
  allow update: if isAdmin() && designGuideCase(id, request.resource.data)
    && request.resource.data.createdAt == resource.data.createdAt
    && request.resource.data.revision == resource.data.revision + 1
    && resource.data.state != 'deleting';
  allow delete: if isAdmin() && resource.data.state == 'deleting';
}

match /designGuidePhotos/{id} {
  allow read: if isAdmin() || (isActiveMember() && resource.data.state == 'ready');
  allow create: if isAdmin() && designGuidePhoto(id, request.resource.data)
    && request.resource.data.state == 'staged'
    && getAfter(/databases/$(database)/documents/designGuideCases/$(request.resource.data.caseId)).data.state in ['draft', 'ready'];
  allow update: if isAdmin() && designGuidePhoto(id, request.resource.data)
    && request.resource.data.caseId == resource.data.caseId
    && request.resource.data.createdAt == resource.data.createdAt
    && (request.resource.data.state == 'deleting' || (resource.data.state in ['staged', 'ready']
      && request.resource.data.state == 'ready'
      && getAfter(/databases/$(database)/documents/designGuideCases/$(request.resource.data.caseId)).data.state == 'ready'));
  allow delete: if isAdmin() && resource.data.state == 'deleting';
}
```

在現有通用遞迴規則更新條件，保留其他項目的原條件：

```text
allow read: if !isDesignGuideCollection(collection) && collection != 'aiDbCases'
  && (isAiCollection(collection) ? isAdmin() : isActiveMember());
allow write: if !isDesignGuideCollection(collection)
  && !(collection in ['members', 'projects', 'meetingLogs', 'settings', 'checks', 'aiDbCases'])
  && (isAiCollection(collection) ? isAdmin() : isActiveMember());
```

## Cloud Storage

在目前發布的 `match /b/{bucket}/o` 內加入下列規則。若現有 Storage Rules 有允許員工或訪客存取所有路徑的通用規則，須排除 `designGuide` 後再套用。

```text
function designGuideRole() {
  let member = firestore.get(/databases/(default)/documents/members/$(request.auth.uid)).data;
  return member.get('status', 'active') == 'resigned' ? '' : member.role;
}

function designGuideStoredPhoto(photoId) {
  return firestore.get(/databases/(default)/documents/designGuidePhotos/$(photoId)).data;
}

match /designGuide/{caseId}/{photoId}/{fileName} {
  function photoHasState(allowed) {
    let photo = designGuideStoredPhoto(photoId);
    return photo.caseId == caseId && photo.state in allowed;
  }

  allow get: if request.auth != null && fileName in ['full.webp', 'thumb.webp']
    && ((designGuideRole() in ['admin', 'manager'] && photoHasState(['staged', 'ready', 'deleting']))
      || (designGuideRole() in ['staff', 'supervisor'] && photoHasState(['ready'])));
  allow create: if request.auth != null && designGuideRole() in ['admin', 'manager'] && photoHasState(['staged'])
    && request.resource.contentType == 'image/webp' && request.resource.size > 0
    && ((fileName == 'full.webp' && request.resource.size <= 2 * 1024 * 1024)
      || (fileName == 'thumb.webp' && request.resource.size <= 300 * 1024));
  allow delete: if request.auth != null && designGuideRole() in ['admin', 'manager']
    && fileName in ['full.webp', 'thumb.webp'] && photoHasState(['deleting']);
}
```

應用程式透過登入後的 SDK 讀取照片，需核對 Storage bucket 已允許正式站來源的 CORS GET。上傳時配置固定的原圖及縮圖路徑，Firestore 先記錄對應的照片文件。刪除時先將文件標為待清理，兩個物件都確認移除後才刪除文件。中途失敗可在管理介面重試。純本機預覽的 IndexedDB 只和本機瀏覽器共用，正式環境走 Firestore 及 Storage。

