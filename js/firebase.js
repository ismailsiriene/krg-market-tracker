import { resolveImageSrc } from './idb.js';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

const FIREBASE_VERSION = '11.6.1';
const FIREBASE_LOAD_TIMEOUT_MS = 8000;

let fbApp = null;
let fbAuth = null;
let fbFs = null;

let app = null;
let auth = null;
let db = null;
let firebaseReady = false;
let initPromise = null;

export function getFirebaseAuth() {
  return auth;
}

export function getFirebaseDb() {
  return db;
}

export function isFirebaseReady() {
  return firebaseReady;
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function initFirebase() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const resp = await fetch('./firebase-applet-config.json', { cache: 'no-cache' });
      if (!resp.ok) {
        console.warn('firebase-applet-config.json not found; running in local-only mode.');
        return false;
      }
      const config = await resp.json();
      if (!config?.projectId || !config?.apiKey) return false;

      const [appMod, authMod, fsMod] = await withTimeout(
        Promise.all([
          import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
          import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`),
          import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`)
        ]),
        FIREBASE_LOAD_TIMEOUT_MS,
        'Firebase SDK load'
      );

      fbApp = appMod;
      fbAuth = authMod;
      fbFs = fsMod;

      app = fbApp.initializeApp(config);
      auth = fbAuth.getAuth(app);
      db = config.firestoreDatabaseId
        ? fbFs.getFirestore(app, config.firestoreDatabaseId)
        : fbFs.getFirestore(app);
      firebaseReady = true;
      return true;
    } catch (err) {
      console.warn('Firebase initialization skipped (running in local-only mode):', err);
      firebaseReady = false;
      return false;
    }
  })();
  return initPromise;
}

export function handleFirestoreError(error, operationType, path) {
  const u = auth?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid || null,
      email: u?.email || null,
      emailVerified: u?.emailVerified ?? null,
      isAnonymous: u?.isAnonymous ?? null,
      tenantId: u?.tenantId || null,
      providerInfo: (u?.providerData || []).map((p) => ({
        providerId: p.providerId || null,
        email: p.email || null
      }))
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGoogle() {
  if (!firebaseReady || !fbAuth || !auth) {
    throw new Error('Cloud sync is not available in this browser or network.');
  }
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return null;
  }
  const provider = new fbAuth.GoogleAuthProvider();
  const result = await fbAuth.signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutUser() {
  if (!firebaseReady || !fbAuth || !auth) return;
  await fbAuth.signOut(auth);
}

export function subscribeAuth(callback) {
  if (!firebaseReady || !fbAuth || !auth) {
    callback(null);
    return () => {};
  }
  return fbAuth.onAuthStateChanged(auth, callback);
}

export function subscribeCloudData(onLogs, onMappings, onError) {
  if (!firebaseReady || !fbFs || !db) return () => {};

  const logsQ = fbFs.query(
    fbFs.collection(db, 'returnLogs'),
    fbFs.orderBy('createdAt', 'desc')
  );
  const unsubLogs = fbFs.onSnapshot(
    logsQ,
    (snap) => {
      const items = [];
      snap.forEach((d) => items.push({ ...d.data(), id: d.id }));
      onLogs(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'returnLogs');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );

  const unsubMappings = fbFs.onSnapshot(
    fbFs.collection(db, 'brandMappings'),
    (snap) => {
      const map = {};
      snap.forEach((d) => {
        const data = d.data();
        if (data?.brandId && data?.distributor) {
          map[data.brandId] = data.distributor;
        }
      });
      onMappings(map);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'brandMappings');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );

  return () => {
    unsubLogs();
    unsubMappings();
  };
}

export async function cloudSaveBrandMapping(brandId, distributor) {
  const user = auth?.currentUser;
  if (!firebaseReady || !fbFs || !db || !user) return;
  const path = `brandMappings/${brandId}`;
  try {
    await fbFs.setDoc(fbFs.doc(db, 'brandMappings', brandId), {
      brandId,
      distributor,
      updatedByUid: user.uid,
      updatedAt: new Date().toISOString()
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function cloudCreateReturnLog(record) {
  const user = auth?.currentUser;
  if (!firebaseReady || !fbFs || !db || !user) return;
  const path = `returnLogs/${record.id}`;
  const resolvedPhoto = resolveImageSrc(record.photoDataUrl);
  const safePhoto = (resolvedPhoto && typeof resolvedPhoto === 'string' && resolvedPhoto.length <= 245000)
    ? resolvedPhoto
    : null;

  const payload = {
    id: record.id,
    type: record.type,
    status: 'pending',
    productId: record.productId,
    brandId: record.brandId,
    brandName: record.brandName,
    productName: record.productName,
    variantLabel: record.variantLabel,
    categoryName: record.categoryName,
    subCategoryName: record.subCategoryName,
    distributor: record.distributor,
    expiryDate: record.expiryDate || null,
    quantity: Number(record.quantity) || 0,
    unit: record.unit || 'pcs',
    damagedCount: Number(record.damagedCount) || 0,
    packSize: record.packSize ? Number(record.packSize) : null,
    unitPrice: Number(record.unitPrice) || 0,
    totalPrice: Number(record.totalPrice) || 0,
    currency: record.currency === 'USD' ? 'USD' : 'IQD',
    note: (record.note || '').slice(0, 500),
    photoDataUrl: safePhoto,
    ownerId: user.uid,
    ownerName: (user.displayName || 'Staff').slice(0, 120),
    createdAt: record.createdAt,
    resolvedAt: null,
    resolvedByUid: null
  };
  try {
    await fbFs.setDoc(fbFs.doc(db, 'returnLogs', record.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function cloudUpdateReturnLog(logId, patch) {
  const user = auth?.currentUser;
  if (!firebaseReady || !fbFs || !db || !user) return;
  const path = `returnLogs/${logId}`;
  try {
    await fbFs.updateDoc(fbFs.doc(db, 'returnLogs', logId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function cloudDeleteReturnLog(logId) {
  const user = auth?.currentUser;
  if (!firebaseReady || !fbFs || !db || !user) return;
  const path = `returnLogs/${logId}`;
  try {
    await fbFs.deleteDoc(fbFs.doc(db, 'returnLogs', logId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
