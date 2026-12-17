// Real IndexedDB offline storage for Coach PWA session registers and queued attendance writes

const DB_NAME = 'orion_coach_offline_db';
const DB_VERSION = 1;
const STORE_REGISTERS = 'session_registers';
const STORE_QUEUE = 'attendance_queue';

export interface QueuedAttendanceItem {
  clientUuid: string;
  sessionId: number;
  swimmerId: number;
  swimmerName: string;
  status: 'present' | 'absent' | 'excused' | 'late';
  recordedAt: string;
}

export interface CachedRegisterBundle {
  key: string;
  downloadedAt: string;
  payload: unknown;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_REGISTERS)) {
        db.createObjectStore(STORE_REGISTERS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'clientUuid' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineRegisterBundle(payload: unknown): Promise<CachedRegisterBundle> {
  const db = await openDb();
  const bundle: CachedRegisterBundle = {
    key: 'today_workspace',
    downloadedAt: new Date().toISOString(),
    payload,
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_REGISTERS, 'readwrite');
    tx.objectStore(STORE_REGISTERS).put(bundle);
    tx.oncomplete = () => resolve(bundle);
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadOfflineRegisterBundle(): Promise<CachedRegisterBundle | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_REGISTERS, 'readonly');
    const req = tx.objectStore(STORE_REGISTERS).get('today_workspace');
    req.onsuccess = () => resolve((req.result as CachedRegisterBundle) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueAttendanceUpdate(item: QueuedAttendanceItem): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getQueuedAttendance(): Promise<QueuedAttendanceItem[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => resolve((req.result as QueuedAttendanceItem[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function clearQueuedAttendance(uuids: string[]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_QUEUE);
    for (const id of uuids) {
      store.delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
