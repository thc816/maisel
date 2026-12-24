// Cloud storage for "Play with friends".
// Three back ends share one small interface (doc().get/set/delete/onSnapshot, collection().get):
//  - inside Claude, the artifact's shared database (claude.use("db"));
//  - on the game's own website, Firebase (Firestore + anonymous sign-in), set up in firebase-config.js;
//  - on localhost (or with ?mock), a stand-in that shares data between browser tabs,
//    so two tabs act like two devices for testing.
import FIREBASE_CONFIG from './firebase-config.js';

let cached;
export async function getCloud() {
  if (cached !== undefined) return cached;
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (local && /[?&]mock\b/.test(location.search)) {
    cached = { db: mockDb(), uid: mockUid(), real: false };
  } else if (window.claude?.use) {
    const timeout = new Promise(r => setTimeout(() => r(null), 20000));
    const [db, user] = await Promise.all([
      Promise.race([window.claude.use('db'), timeout]).catch(() => null),
      Promise.race([window.claude.use('user'), timeout]).catch(() => null),
    ]);
    const uid = user ? await user.id().catch(() => null) : null;
    cached = db && uid ? { db, uid, real: true } : null;
  } else if (FIREBASE_CONFIG?.apiKey) {
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000));
    cached = await Promise.race([firebaseCloud(FIREBASE_CONFIG), timeout]).catch(e => { console.warn('Firebase', e); return null; });
    if (!cached) { const c = cached; cached = undefined; return c; } // try again next time
  } else if (local) {
    cached = { db: mockDb(), uid: mockUid(), real: false };
  } else cached = null;
  return cached;
}

// ---------- Firebase ----------
// Firestore can't store arrays inside arrays (the board is a list of [x, y, tile]),
// so each document is kept as JSON text, plus the two fields the security rules check.
const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
// "devices" maps an extra device's ID to the player it belongs to; those devices may make moves too.
const pack = d => ({ j: JSON.stringify(d), uids: [...new Set([...(d.players || []).map(p => p.id), ...Object.keys(d.devices || {})])], status: d.status ?? null });
const unpack = raw => raw == null ? undefined : (typeof raw.j === 'string' ? JSON.parse(raw.j) : raw);

async function firebaseCloud(config) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js'),
  ]);
  const fapp = initializeApp(config);
  const auth = A.getAuth(fapp);
  await auth.authStateReady();
  if (!auth.currentUser) await A.signInAnonymously(auth);
  const fs = F.getFirestore(fapp);
  const wrap = s => ({ id: s.id, exists: s.exists(), data: () => unpack(s.data()), metadata: s.metadata });
  const docRef = path => {
    const ref = F.doc(fs, path);
    return {
      id: ref.id, path,
      get: async () => wrap(await F.getDoc(ref)),
      set: d => F.setDoc(ref, pack(d)),
      delete: () => F.deleteDoc(ref),
      acquire: async () => ({ acquired: true }),
      onSnapshot: (next, err) => F.onSnapshot(ref, { includeMetadataChanges: false }, s => next(wrap(s)), err),
      // Atomic read-change-write; Firestore retries it by itself if someone else wrote first.
      transact: mutate => F.runTransaction(fs, async tx => {
        const s = await tx.get(ref);
        if (!s.exists()) throw new Error('That game no longer exists.');
        const doc = structuredClone(unpack(s.data()));
        if (mutate(doc) === false) return { ok: false, doc };
        doc.updatedAt = Date.now();
        tx.set(ref, pack(doc));
        return { ok: true, doc };
      }),
    };
  };
  return {
    uid: auth.currentUser.uid, real: true, kind: 'firebase',
    db: {
      doc: docRef,
      collection: c => ({
        doc: id => docRef(c + '/' + id),
        get: async () => { const q = await F.getDocs(F.collection(fs, c)); return { docs: q.docs.map(wrap), size: q.size, empty: q.empty }; },
      }),
    },
  };
}

function mockUid() {
  let id = sessionStorage.getItem('sixfold.mockuid');
  if (!id) { id = 'u' + Math.random().toString(36).slice(2, 8); sessionStorage.setItem('sixfold.mockuid', id); }
  return id;
}

function mockDb() {
  const bc = new BroadcastChannel('sixfold-mockdb');
  const subs = new Map(); // path -> Set(cb)
  const read = p => { const v = localStorage.getItem('mockdb:' + p); return v ? JSON.parse(v) : undefined; };
  const snap = (p) => { const d = read(p); return { id: p.split('/').pop(), exists: d !== undefined, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } }; };
  const notify = p => { for (const cb of subs.get(p) || []) cb(snap(p)); };
  bc.onmessage = e => notify(e.data);
  const write = (p, d) => { if (d === undefined) localStorage.removeItem('mockdb:' + p); else localStorage.setItem('mockdb:' + p, JSON.stringify(d)); notify(p); bc.postMessage(p); };
  const docRef = p => ({
    id: p.split('/').pop(), path: p,
    get: async () => snap(p),
    set: async d => write(p, JSON.parse(JSON.stringify(d))),
    update: async d => { const cur = read(p); if (!cur) throw { code: 'invalid_argument' }; write(p, { ...cur, ...d }); },
    delete: async () => write(p, undefined),
    acquire: async () => ({ acquired: true }),
    onSnapshot(next) { if (!subs.has(p)) subs.set(p, new Set()); subs.get(p).add(next); setTimeout(() => next(snap(p)), 0); return () => subs.get(p).delete(next); },
  });
  return {
    doc: docRef,
    collection: c => ({
      doc: id => docRef(c + '/' + id),
      get: async () => {
        const docs = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k.startsWith('mockdb:' + c + '/') && k.slice(7 + c.length + 1).indexOf('/') < 0) docs.push(snap(k.slice(7)));
        }
        return { docs, size: docs.length, empty: !docs.length };
      },
    }),
  };
}

export const gamePath = code => 'games/' + code;
export const myIndex = (uid) => 'data/users/' + uid;

// Which player this device is in a game (its own ID, unless the game was carried over from another device)
export const playerIn = (doc, uid) => doc.devices?.[uid] ?? uid;

export function newCode(n = 5) {
  const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

// Read-check-write a game document under a short lease, so two devices never
// both commit a turn. mutate(state) returns false/throws to abort.
export async function transact(cloud, code, mutate) {
  const ref = cloud.db.doc(gamePath(code));
  if (ref.transact) return ref.transact(mutate);
  for (let attempt = 0; attempt < 4; attempt++) {
    const lease = await ref.acquire({ holder: cloud.uid, ttlMs: 8000 }).catch(() => ({ acquired: true }));
    if (!lease.acquired) { await new Promise(r => setTimeout(r, 600 + Math.random() * 600)); continue; }
    const snap = await ref.get();
    if (!snap.exists) throw new Error('That game no longer exists.');
    const doc = structuredClone(snap.data());
    const result = mutate(doc);
    if (result === false) return { ok: false, doc };
    doc.updatedAt = Date.now();
    await ref.set(doc);
    return { ok: true, doc };
  }
  throw new Error('The game is busy — please try again in a moment.');
}
