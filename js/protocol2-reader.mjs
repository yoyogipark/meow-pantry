import {BusinessRootLimitError, readBusinessSource} from './business-root.mjs';
import './authority-budget.js';
import {parseRawJSON} from './root-canonical.mjs';
import {hasSha256} from './sha256.mjs';

export const protocol2AuthorityReaderVersion = 1;

export const protocol2TrialBudget = Object.freeze({
  batchNodes: 16, batchBytes: 512 * 1024, valueBytes: 1024 * 1024,
  bytes: 8 * 1024 * 1024, records: 100000, references: 1024, depth: 8,
  markerBytes: 64 * 1024, floorBytes: 16
});

function budgetConfig(overrides) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new TypeError('Invalid protocol 2 reader budget');
  }
  const budget = {...protocol2TrialBudget, ...overrides};
  for (const key of Reflect.ownKeys(budget)) {
    if (!Object.hasOwn(protocol2TrialBudget, key) || !Number.isSafeInteger(budget[key]) ||
        budget[key] < (key === 'depth' ? 0 : 1)) {
      throw new RangeError('Invalid protocol 2 reader budget: ' + String(key));
    }
  }
  if (budget.markerBytes > 1024 * 1024 || budget.floorBytes < 8 || budget.floorBytes > 256) {
    throw new RangeError('Invalid protocol 2 authority budget range');
  }
  return budget;
}

class ReadFailure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function identity(marker) {
  const {protocolVersion, commitId, rootId, rootDigest} = marker ?? {};
  if (protocolVersion !== 2 || typeof commitId !== 'string' || !commitId ||
      typeof rootDigest !== 'string' || !/^[a-f0-9]{64}$/.test(rootDigest) || rootId !== 'r2-' + rootDigest) {
    throw new ReadFailure('integrity-error', 'Invalid protocol 2 marker');
  }
  return Object.freeze({commitId, rootId, rootDigest});
}

// The adapter reads a whole batch in one readonly transaction and returns owned
// snapshots only after completion. Superseded pages are deleted after a grace
// period (see sweepOldPages in storage.js). A read that outlives it, such as one
// suspended with its page, finds a page missing: if the marker has moved on, that
// is a changed baseline to retry, not damage.
export function createProtocol2Reader(adapter, {
  budget: overrides = {}, subtle = globalThis.crypto?.subtle, retries = 1
} = {}) {
  const budget = budgetConfig(overrides);
  if (!Number.isSafeInteger(retries) || retries < 0 || retries > 3) {
    throw new RangeError('Invalid protocol 2 reader retry count');
  }
  let generation = 0;
  let current;

  function invalidate() {
    generation++;
    current?.abort();
    current = undefined;
  }

  async function read({signal} = {}) {
    invalidate();
    const attemptGeneration = generation;
    const controller = new AbortController();
    current = controller;
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, {once: true});
    if (signal?.aborted) cancel();
    function check() {
      if (attemptGeneration !== generation) throw new ReadFailure('stale', 'Read generation replaced');
      if (controller.signal.aborted) throw new ReadFailure('cancelled', 'Read cancelled');
    }
    const stats = {
      transactions: 0, requests: 0, readBytes: 0, digestBytes: 0, parses: 0,
      maxBatchBytes: 0, rawWorkPeak: 0, cacheBytes: 0, attempts: 0,
      backingReadBytes: 0, maxBatchBackingBytes: 0, maxBatchBuffers: 0,
      initialAuthorityBytes: 0, finalAuthorityBytes: 0, authorityBytesExact: true, authorityParses: 0,
      totalReadBytes: 0, retryReadBytes: 0, authorityPeakBytes: 0, authorityPeakCodeUnits: 0,
      combinedWorkPeakBytes: 0, attemptUsage: [], leaseReleaseErrors: []
    };

    async function lookup(keys, authority = false) {
      check();
      stats.transactions++;
      stats.requests += authority && adapter.verifyAuthority ? 3 : keys.length;
      let values;
      try {
        values = authority ? await adapter.readAuthority(controller.signal)
          : await adapter.readBatch(keys, controller.signal);
      } catch (error) {
        check();
        throw new ReadFailure('database-error', error?.message ?? String(error));
      }
      check();
      return values;
    }

    async function readAttempt() {
      const attempt = {graphBytes: 0, backingBytes: 0, initialAuthorityBytes: 0, finalAuthorityBytes: 0};
      stats.attemptUsage.push(attempt);
      let lease, completed = false;
      const pending = new Map();
      let pendingBytes = 0, currentBytes = 0, fragmentBytes = 0, capturedBytes = 0, capturedUnits = 0;
      function peak(extra = 0, backing = false) {
        const graph = pendingBytes + currentBytes + fragmentBytes + extra;
        if (!backing) stats.rawWorkPeak = Math.max(stats.rawWorkPeak, graph);
        stats.combinedWorkPeakBytes = Math.max(stats.combinedWorkPeakBytes, capturedBytes + graph);
      }

      async function readAuthority(phase) {
        const values = await lookup(['floor', 'marker'], true);
        const counter = globalThis.MeowAuthorityBudget;
        let floor, marker, evidence;
        try {
          if (counter?.version !== 1 || typeof counter.checkedSize !== 'function' || counter.isCompatible?.() !== true) throw new TypeError('Authority budget dependency unavailable');
          floor = counter.checkedSize(values[0], budget.floorBytes);
          marker = counter.checkedSize(values[1], budget.markerBytes);
          evidence = adapter.verifyAuthority ? counter.checkedSize(values[2], budget.markerBytes) : {bytes: 0, units: 0, exact: true};
        } catch (error) {
          throw new ReadFailure('dependency-unavailable', error?.message ?? String(error));
        }
        const bytes = floor.bytes + marker.bytes + evidence.bytes;
        const field = phase + 'AuthorityBytes';
        attempt[field] += bytes;
        stats[field] += bytes;
        stats.totalReadBytes += bytes;
        if (stats.attempts > 1) stats.retryReadBytes += bytes;
        stats.authorityBytesExact &&= floor.exact && marker.exact && evidence.exact;
        stats.authorityPeakBytes = Math.max(stats.authorityPeakBytes, capturedBytes + bytes);
        stats.authorityPeakCodeUnits = Math.max(stats.authorityPeakCodeUnits, capturedUnits + floor.units + marker.units + evidence.units);
        stats.combinedWorkPeakBytes = Math.max(stats.combinedWorkPeakBytes, capturedBytes + bytes);
        if (floor.bytes > budget.floorBytes || marker.bytes > budget.markerBytes || evidence.bytes > budget.markerBytes) {
          const limit = floor.bytes > budget.floorBytes ? 'floorBytes'
            : marker.bytes > budget.markerBytes ? 'markerBytes' : 'evidenceBytes';
          throw new BusinessRootLimitError(limit, 'Authority metadata exceeds ' + limit + ' budget (' + phase + ')', 'resource');
        }
        if (values[0] !== 2 || typeof values[1] !== 'string') {
          throw new ReadFailure('integrity-error', 'Protocol 2 authority floor or marker missing or incompatible');
        }
        if (phase === 'initial') {
          capturedBytes = bytes;
          capturedUnits = floor.units + marker.units + evidence.units;
        }
        return values;
      }

      async function confirmBaseline() {
        const final = await readAuthority('final');
        if (final[0] !== captured[0] || final[1] !== captured[1] || final[2] !== captured[2]) {
          throw new ReadFailure('baseline-changed', 'Authority changed during verification');
        }
      }

      const captured = await readAuthority('initial');
      stats.authorityParses++;
      const marker = parseRawJSON(captured[1]);
      const root = identity(marker);
      const digestSubtle = typeof subtle?.digest === 'function' ? {
        async digest(algorithm, input) {
          check();
          stats.digestBytes += input.byteLength;
          peak(input.byteLength);
          let hash;
          try { hash = await subtle.digest(algorithm, input); }
          catch (error) { throw new ReadFailure('crypto-unavailable', error?.message ?? String(error)); }
          check();
          return hash;
        }
      } : null;
      const verified = adapter.verifyAuthority ? await adapter.verifyAuthority(marker, captured[2], subtle) : undefined;
      const authority = verified ? {...verified, markerText: captured[1], evidenceText: captured[2]} : undefined;
      check();
      try {
        if (adapter.acquireRootLease) {
          try {
            lease = await adapter.acquireRootLease(root, captured, controller.signal);
          } catch (error) {
            check();
            throw new ReadFailure('lease-acquire-error', error?.message ?? String(error));
          }
          check();
          if (!lease) throw new ReadFailure('lease-invalidated', 'Root lease could not be acquired for captured authority');
        }
        const state = await readBusinessSource(async (key, size, siblings) => {
          check();
          currentBytes = 0;
          if (!pending.has(key)) {
            pending.clear();
            pendingBytes = 0;
            if (size > budget.batchBytes) {
              throw new BusinessRootLimitError('batchBytes', 'Node exceeds batch byte budget', 'resource');
            }
            const batch = new Map([[key, size]]);
            let declared = size ?? budget.batchBytes;
            for (const sibling of siblings?.() ?? []) {
              if (batch.size >= budget.batchNodes || declared + sibling.size > budget.batchBytes) break;
              if (batch.has(sibling.key)) continue;
              batch.set(sibling.key, sibling.size);
              declared += sibling.size;
            }
            const values = await lookup([...batch.keys()]);
            let actual = 0, backing = 0, noncompact = false;
            const buffers = new Set();
            for (const bytes of values) {
              if (!ArrayBuffer.isView(bytes) && !(bytes instanceof ArrayBuffer)) continue;
              if (bytes instanceof Uint8Array) actual += bytes.byteLength;
              const buffer = ArrayBuffer.isView(bytes) ? bytes.buffer : bytes;
              if (!buffers.has(buffer)) {
                buffers.add(buffer);
                backing += buffer.byteLength;
              }
              if (bytes instanceof Uint8Array && (!(buffer instanceof ArrayBuffer) ||
                  bytes.byteOffset !== 0 || bytes.byteLength !== buffer.byteLength)) noncompact = true;
            }
            if (!Number.isSafeInteger(actual) || !Number.isSafeInteger(backing)) {
              throw new BusinessRootLimitError('batchBytes', 'Batch byte cost exceeds safe integer range', 'resource');
            }
            stats.readBytes += actual;
            stats.backingReadBytes += backing;
            stats.totalReadBytes += backing;
            if (stats.attempts > 1) stats.retryReadBytes += backing;
            attempt.graphBytes += actual;
            attempt.backingBytes += backing;
            stats.maxBatchBytes = Math.max(stats.maxBatchBytes, actual);
            stats.maxBatchBackingBytes = Math.max(stats.maxBatchBackingBytes, backing);
            stats.maxBatchBuffers = Math.max(stats.maxBatchBuffers, buffers.size);
            peak(actual);
            peak(backing, true);
            if (noncompact && backing > budget.batchBytes) {
              throw new BusinessRootLimitError('batchBytes', 'Returned backing buffers exceed batch budget', 'resource');
            }
            let index = 0;
            for (const [batchKey, expected] of batch) {
              const bytes = values[index++];
              if (bytes === undefined) await confirmBaseline();
              if (!(bytes instanceof Uint8Array) || (expected !== undefined && expected !== bytes.byteLength)) {
                throw new ReadFailure('integrity-error', 'Missing immutable bytes or invalid length: ' + batchKey);
              }
              pending.set(batchKey, bytes);
            }
            if (noncompact) throw new ReadFailure('integrity-error', 'Noncompact immutable byte view');
            if (backing > budget.batchBytes || actual > budget.batchBytes) {
              throw new BusinessRootLimitError('batchBytes', 'Returned bytes exceed batch budget', 'resource');
            }
            if (attempt.graphBytes > budget.bytes || attempt.backingBytes > budget.bytes) {
              throw new BusinessRootLimitError('bytes', 'Fetched graph bytes exceed read budget', 'resource');
            }
            pendingBytes = actual;
          }
          const bytes = pending.get(key);
          pending.delete(key);
          currentBytes = bytes.byteLength;
          pendingBytes -= currentBytes;
          return bytes;
        }, root.rootId, {
          budget,
          subtle: digestSubtle,
          allowMedicalRecords: true,
          observe: {
            digest(bytes, extraBytes) {
              if (digestSubtle) return;
              check();
              stats.digestBytes += bytes;
              peak(extraBytes);
            },
            decode() { stats.parses++; },
            fragments(size) {
              fragmentBytes = size;
              currentBytes = 0;
              peak();
            }
          }
        });
        pending.clear();
        await confirmBaseline();
        completed = true;
        return {root, state, authority};
      } finally {
        pending.clear();
        if (lease) {
          try {
            await lease.release();
          } catch (error) {
            const message = error?.message ?? String(error);
            stats.leaseReleaseErrors.push({attempt: stats.attempts, message});
            // Preserve the primary failure, including cancellation and invalidation.
            // The adapter owns any retained pin; there is no implicit release retry.
            if (completed) throw new ReadFailure('lease-release-error', message);
          }
        }
      }
    }

    try {
      check();
      if (!hasSha256(subtle)) throw new ReadFailure('crypto-unavailable', 'SHA-256 implementation unavailable');
      for (let i = 0; i <= retries; i++) {
        stats.attempts++;
        try {
          const {root, state, authority} = await readAttempt();
          check();
          return {
            status: 'complete', ...root, state, ...(authority === undefined ? {} : {authority}), generation: attemptGeneration, stats,
            isCurrent: () => attemptGeneration === generation && !signal?.aborted
          };
        } catch (error) {
          check();
          if (!['baseline-changed', 'lease-invalidated'].includes(error.status) || i === retries) throw error;
        }
      }
    } catch (error) {
      if (error instanceof BusinessRootLimitError) {
        return {status: error.scope === 'resource' ? 'budget-exceeded' : 'structure-limit',
          limit: error.limit, message: error.message, stats};
      }
      return {status: error.status ?? 'integrity-error', message: error.message, stats};
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (current === controller) current = undefined;
    }
  }

  return {read, invalidate};
}

// Does not open, upgrade, or write a database. Callers supply an already-open
// connection and explicit namespace. An adapter is bound to one connection.
export function protocol2ReadonlyAdapter(db, {store, floorKey, markerKey, nodePrefix, evidenceKey}) {
  function batch(keys, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('Read cancelled'));
        return;
      }
      const tx = db.transaction(store, 'readonly');
      const cancel = () => {
        try { tx.abort(); } catch { /* The transaction already finished. */ }
      };
      signal.addEventListener('abort', cancel, {once: true});
      let requests, cause;
      tx.onabort = () => {
        signal.removeEventListener('abort', cancel);
        reject(cause ?? tx.error ?? new Error('Read transaction aborted'));
      };
      tx.oncomplete = () => {
        signal.removeEventListener('abort', cancel);
        resolve(requests.map(request => request.result));
      };
      try {
        const records = tx.objectStore(store);
        requests = keys.map(key => records.get(key));
      } catch (error) {
        cause = error;
        cancel();
      }
    });
  }

  return {
    readAuthority: signal => batch(evidenceKey ? [floorKey, markerKey, evidenceKey] : [floorKey, markerKey], signal),
    readBatch: (keys, signal) => batch(keys.map(key => nodePrefix + key), signal)
  };
}
