import { immutableEntries, readBusinessRoot } from './business-root.mjs';
import { sameBytes } from './root-canonical.mjs';

const databaseName = 'MeowPantryBusinessRootTests';
const storeName = 'kv';
const prefix = 'test-only/mp2/';

// Intentionally owns a separate database. No production connection or name can be passed in.
export function openIsolatedRootStore(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, 4);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(storeFor(request.result));
  });
}

function storeFor(db) {
  function transact(mode, begin) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      let value, cause;
      function abort(error) {
        cause = error;
        tx.abort();
      }
      tx.onabort = () => reject(cause ?? tx.error ?? new Error('Immutable transaction aborted'));
      tx.oncomplete = () => resolve(value);
      try {
        begin(tx.objectStore(storeName), result => { value = result; }, abort);
      } catch (error) { abort(error); }
    });
  }

  return {
    close: () => db.close(),
    persist(root) {
      const entries = immutableEntries(root);
      return transact('readwrite', (store, done, abort) => {
        let inserted = 0;
        const rootRequest = store.get(prefix + 'root/' + root.rootDigest);
        for (const [key, bytes, reused] of entries) {
          const request = store.get(prefix + key);
          request.onsuccess = () => {
            if (request.result === undefined) {
              if (reused || rootRequest.result !== undefined) {
                abort(new Error('Missing immutable dependency: ' + key));
                return;
              }
              try {
                store.add(bytes, prefix + key);
                done(++inserted);
              } catch (error) { abort(error); }
            } else if (!sameBytes(request.result, bytes)) {
              abort(new Error('Immutable key has different stored bytes: ' + key));
            }
          };
        }
        done(0);
      });
    },
    read(rootId, options) {
      return readBusinessRoot(key => transact('readonly', (store, done) => {
        const request = store.get(prefix + key);
        request.onsuccess = () => done(request.result);
      }), rootId, options);
    }
  };
}
