import type { PracticeScope } from '../../../core/practiceScope';
import type { MaterialChunkPlan, MaterialInterruptedReason, MaterialTaskError, MaterialTaskOptions, MaterialWarning } from '../types';
import type { MaterialChunkResult } from '../engine/results';

export type MaterialTaskStage = 'outline' | 'quiz' | 'notes';
export type StoredTaskStatus = 'ready' | 'running' | 'paused_error' | 'aborted' | 'interrupted' | 'completed';

export interface MaterialTaskCheckpoint {
  schemaVersion: 1;
  promptVersion: string;
  id: string;
  options: MaterialTaskOptions;
  plan: MaterialChunkPlan;
  warnings: Array<{ fileName: string; code: MaterialWarning }>;
  status: StoredTaskStatus;
  createdAt: number;
  updatedAt: number;
  outline?: string[];
  segments: MaterialChunkResult[];
  completedChunks: number;
  interruptedReason?: MaterialInterruptedReason;
  lastError?: MaterialTaskError;
}

export interface TaskPersistence {
  has(scope: PracticeScope): Promise<boolean>;
  load(scope: PracticeScope): Promise<MaterialTaskCheckpoint | null>;
  save(task: MaterialTaskCheckpoint): Promise<void>;
  clear(scope: PracticeScope): Promise<void>;
  getMode(): 'indexeddb' | 'memory';
}

const STORE_NAME = 'checkpoints';

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open('quizhub-material-import', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Material task database is blocked.'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

export function createTaskPersistence(factory?: IDBFactory | null): TaskPersistence {
  const memory = new Map<PracticeScope, MaterialTaskCheckpoint>();
  let fallback = factory === null;
  let database: Promise<IDBDatabase> | undefined;

  function getFactory() {
    try {
      return factory ?? globalThis.indexedDB;
    } catch {
      return undefined;
    }
  }

  async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
    if (fallback) return undefined;
    try {
      const idb = getFactory();
      if (!idb) {
        fallback = true;
        return undefined;
      }
      const db = await (database ??= openDatabase(idb));
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const request = run(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error ?? request.error);
        tx.onerror = () => reject(tx.error ?? request.error);
      });
    } catch {
      fallback = true;
      void database?.then((db) => db.close(), () => undefined);
      return undefined;
    }
  }

  return {
    getMode: () => fallback || !getFactory() ? 'memory' : 'indexeddb',
    async has(scope) {
      const key = await transaction('readonly', (store) => store.getKey(scope));
      return fallback ? memory.has(scope) : key !== undefined;
    },
    async load(scope) {
      const stored = await transaction<MaterialTaskCheckpoint | undefined>('readonly', (store) => store.get(scope));
      if (stored?.schemaVersion === 1) memory.set(scope, stored);
      else if (!fallback) memory.delete(scope);
      return structuredClone(memory.get(scope) ?? null);
    },
    async save(task) {
      const scope = task.options.scope;
      memory.set(scope, structuredClone(task));
      await transaction('readwrite', (store) => store.put(task, scope));
    },
    async clear(scope) {
      memory.delete(scope);
      await transaction('readwrite', (store) => store.delete(scope));
    },
  };
}

export const materialTaskPersistence = createTaskPersistence();
