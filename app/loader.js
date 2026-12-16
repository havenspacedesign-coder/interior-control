import { mountAppShell } from './shared/shell.js';
import { MODULE_ORDER, FEATURE_MODULES, SHARED_MODULES } from './module-manifest.js';

const pageFeature = document.documentElement.dataset.appFeature || '';
const unifiedTestMode = pageFeature === 'test';
const requestedTestFeature = location.hash.replace(/^#/, '');
const feature = unifiedTestMode && (FEATURE_MODULES[requestedTestFeature] || requestedTestFeature === 'ai-database') ? requestedTestFeature : (unifiedTestMode ? 'home' : pageFeature);
window.__APP_FEATURE_TEST__ = feature;
window.__APP_UNIFIED_TEST__ = unifiedTestMode;
mountAppShell(unifiedTestMode ? '' : feature);

// Every production and focused-test page resolves shared data assets from the
// application root, regardless of the page's own directory.
const base = new URL('../', import.meta.url);
window.__APP_BASE_URL__ = base.href;

function createLocalFirebaseModules() {
  const ref = (...parts) => ({path:parts.filter(part => typeof part === 'string').join('/')});
  const emptySnapshot = {docs:[]};
  return [
    {initializeApp:() => ({})},
    {
      getFirestore:() => ({}), collection:ref, doc:ref,
      addDoc:async () => ({id:'local-test'}), updateDoc:async () => {}, deleteDoc:async () => {}, setDoc:async () => {},
      getDoc:async () => ({exists:() => false,data:() => undefined}), getDocs:async () => emptySnapshot,
      onSnapshot:() => () => {}, serverTimestamp:() => new Date().toISOString(),
      writeBatch:() => ({set:() => {},update:() => {},delete:() => {},commit:async () => {}}),
      runTransaction:async (_database, updateFunction) => updateFunction({get:async () => ({exists:() => false,data:() => undefined}),set:() => {},update:() => {},delete:() => {}}),
      query:value => value, where:() => ({})
    },
    {
      getAuth:() => ({}), GoogleAuthProvider:class {},
      signInWithPopup:async () => {}, signInWithRedirect:async () => {}, getRedirectResult:async () => null,
      signOut:async () => {}, onAuthStateChanged:() => () => {}
    },
    {
      getStorage:() => ({}), ref,
      uploadBytes:async () => ({}), getDownloadURL:async () => '', deleteObject:async () => {}
    }
  ];
}

const [firebaseApp, firestore, firebaseAuth, firebaseStorage] = unifiedTestMode
  ? createLocalFirebaseModules()
  : await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.9.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.9.0/firebase-firestore.js'),
      import('https://www.gstatic.com/firebasejs/11.9.0/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/11.9.0/firebase-storage.js')
    ]);

const requested = unifiedTestMode || !feature ? new Set(MODULE_ORDER) : new Set([...SHARED_MODULES, ...(FEATURE_MODULES[feature] || [])]);
const modulePaths = MODULE_ORDER.filter(path => requested.has(path));
if (unifiedTestMode) modulePaths.push('app/features/ai-database/test-integration.js');
else if (!feature) modulePaths.push('app/features/ai-database/production-integration.js');
if (unifiedTestMode || feature) modulePaths.push('app/test-bootstrap.js');

const sources = await Promise.all(modulePaths.map(async path => {
  const response = await fetch(new URL(path, base));
  if (!response.ok) throw new Error('無法載入模組：' + path);
  return '\n// # source: ' + path + '\n' + await response.text() + '\n';
}));

const bindings = {
  initializeApp:firebaseApp.initializeApp,
  getFirestore:firestore.getFirestore, collection:firestore.collection, doc:firestore.doc,
  fbAddDoc:firestore.addDoc, fbUpdateDoc:firestore.updateDoc, fbDeleteDoc:firestore.deleteDoc,
  fbSetDoc:firestore.setDoc, fbGetDoc:firestore.getDoc, onSnapshot:firestore.onSnapshot,
  getDocFromServer:firestore.getDocFromServer,
  serverTimestamp:firestore.serverTimestamp, fbGetDocs:firestore.getDocs, fbWriteBatch:firestore.writeBatch,
  fbRunTransaction:firestore.runTransaction, query:firestore.query, where:firestore.where,
  getAuth:firebaseAuth.getAuth, GoogleAuthProvider:firebaseAuth.GoogleAuthProvider,
  signInWithPopup:firebaseAuth.signInWithPopup, signInWithRedirect:firebaseAuth.signInWithRedirect,
  getRedirectResult:firebaseAuth.getRedirectResult, fbSignOut:firebaseAuth.signOut,
  onAuthStateChanged:firebaseAuth.onAuthStateChanged,
  getStorage:firebaseStorage.getStorage, storageRef:firebaseStorage.ref,
  aiDatabaseSdk:{fs:firestore,storageSdk:firebaseStorage},
  uploadBytes:firebaseStorage.uploadBytes, getDownloadURL:firebaseStorage.getDownloadURL,
  guideStorageGetBlob:firebaseStorage.getBlob,
  deleteObject:firebaseStorage.deleteObject
};
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
try {
  await new AsyncFunction(...Object.keys(bindings), sources.join('\n'))(...Object.values(bindings));
  document.documentElement.dataset.appReady = 'true';
} catch (error) {
  console.error('APP 模組載入失敗', error);
  document.body.innerHTML = '<main style="padding:24px;font-family:sans-serif"><h1>APP 載入失敗</h1><p>請查看瀏覽器 Console 取得詳細資訊。</p></main>';
}

if (!pageFeature && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js').catch(error => console.error('Service worker registration failed:', error)));
}
