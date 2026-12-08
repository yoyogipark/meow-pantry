import {IDBFactory} from 'fake-indexeddb';
import {webcrypto} from 'node:crypto';
import {buildBusinessRoot, immutableEntries} from '../js/business-root.mjs';
import {protocol2ReadonlyAdapter} from '../js/protocol2-reader.mjs';

export const subtle = webcrypto.subtle;
export const namespace = {store: 'kv', floorKey: 'test/floor', markerKey: 'test/marker', nodePrefix: 'test/nodes/'};
export const empty = () => ({items: [], settings: {}, logs: [], stockHistory: []});

export function transact(db, mode, start) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(namespace.store, mode);
    const result = start(tx.objectStore(namespace.store));
    tx.oncomplete = () => resolve(typeof result === 'function' ? result() : undefined);
    tx.onabort = () => reject(tx.error ?? new Error('Fixture transaction aborted'));
  });
}

export async function fixture() {
  const factory = new IDBFactory();
  const open = () => new Promise((resolve, reject) => {
    const request = factory.open('MeowPantryBoundedReadTests', 4);
    request.onupgradeneeded = () => request.result.createObjectStore(namespace.store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = await open();
  const marker = (root, commitId) => JSON.stringify({
    protocolVersion: 2, commitId, rootId: root.rootId, rootDigest: root.rootDigest
  });
  const publish = (root, commitId, connection = db, includeNodes = true) => transact(connection, 'readwrite', store => {
    if (includeNodes) for (const [key, bytes] of immutableEntries(root)) {
      const id = namespace.nodePrefix + key;
      const existing = store.getKey(id);
      existing.onsuccess = () => { if (existing.result === undefined) store.add(bytes, id); };
    }
    store.put(2, namespace.floorKey);
    store.put(marker(root, commitId), namespace.markerKey);
  });
  return {
    db, open, publish, marker, adapter: protocol2ReadonlyAdapter(db, namespace),
    build: value => buildBusinessRoot(value, {subtle}),
    capture: () => transact(db, 'readonly', store => {
      const keys = store.getAllKeys(), values = store.getAll();
      return () => keys.result.map((key, i) => [key, values.result[i]]);
    })
  };
}
