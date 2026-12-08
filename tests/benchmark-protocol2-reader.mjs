import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readBusinessRoot} from '../js/business-root.mjs';
import {canonicalJSON, utf8} from '../js/root-canonical.mjs';
import {createProtocol2Reader} from '../js/protocol2-reader.mjs';
import {empty, fixture, subtle} from './protocol2-fixture.mjs';

const counts = [100, 1000, 5000, 10000, 20000, 50000];
const [size, mode] = process.argv.slice(2);
if (!mode) {
  const sizes = size === '--explore' ? [...counts, 100000] : counts;
  for (const count of sizes) {
    for (const reader of ['legacy', 'bounded']) {
      const child = spawnSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), String(count), reader],
        {stdio: 'inherit'});
      if (child.status !== 0) process.exit(child.status ?? 1);
    }
  }
} else {
  const count = Number(size);
  const rows = type => Array.from({length: count}, (_, i) => ({
    id: type + i, itemId: 'stock', amount: i % 100 / 7, date: '2026-12-01',
    note: '合成记录'.repeat(4)
  }));
  const state = {...empty(), items: [{id: 'stock', photoRefs: ['photo:sample']}],
    logs: rows('log'), stockHistory: rows('stock')};
  const f = await fixture();
  const root = await f.build(state);
  await f.publish(root, 'benchmark');
  let defaultStatus;
  if (mode === 'bounded') {
    const probe = await createProtocol2Reader(f.adapter, {subtle}).read();
    defaultStatus = probe.status + (probe.limit ? ':' + probe.limit : '');
    assert.equal(probe.status, count >= 5000 ? 'budget-exceeded' : 'complete');
  }

  global.gc?.();
  const mib = bytes => Number((bytes / 1024 / 1024).toFixed(2));
  const baseline = process.memoryUsage();
  let peakHeap = baseline.heapUsed, peakRss = baseline.rss;
  function sample() {
    const point = process.memoryUsage();
    peakHeap = Math.max(peakHeap, point.heapUsed);
    peakRss = Math.max(peakRss, point.rss);
  }
  let readBytes = 0, requests = 0, transactions = 0, digestBytes = 0;
  let parses = 0, rawWorkPeak = 0, maxBatchBytes = 0;
  const measuredCrypto = {async digest(algorithm, input) {
    digestBytes += input.byteLength;
    rawWorkPeak = Math.max(rawWorkPeak, readBytes + input.byteLength);
    sample();
    return subtle.digest(algorithm, input);
  }};
  const started = performance.now();
  let result, stats;
  if (mode === 'legacy') {
    result = await readBusinessRoot(async key => {
      requests++;
      transactions++;
      const [bytes] = await f.adapter.readBatch([key], new AbortController().signal);
      readBytes += bytes.length;
      maxBatchBytes = Math.max(maxBatchBytes, bytes.length);
      return bytes;
    }, root.rootId, {subtle: measuredCrypto, observe: {decode() { parses++; sample(); }}});
    stats = {readBytes, digestBytes, requests, transactions, parses, rawWorkPeak, maxBatchBytes,
      cacheBytes: readBytes};
    result = result.source;
  } else {
    const reader = createProtocol2Reader(f.adapter, {
      subtle: {async digest(algorithm, input) { sample(); return subtle.digest(algorithm, input); }},
      budget: {bytes: 64 * 1024 * 1024, records: 250000, references: 10000}
    });
    const read = await reader.read();
    assert.equal(read.status, 'complete', read.message);
    stats = read.stats;
    result = read.state;
  }
  sample();
  const elapsed = performance.now() - started;
  const heapAfterRead = process.memoryUsage().heapUsed;
  assert.equal(result.logs.length, count);
  assert.equal(result.stockHistory.length, count);
  // Compare all logical fields in small pieces, outside the measured interval.
  let businessBytes = 0;
  for (const key of ['items', 'logs', 'stockHistory']) {
    for (const [index, row] of result[key].entries()) {
      const text = canonicalJSON(row);
      assert.equal(text, canonicalJSON(state[key][index]));
      businessBytes += utf8(text).length;
    }
  }
  assert.equal(canonicalJSON(result.settings), canonicalJSON(state.settings));
  console.log(JSON.stringify({count, totalRecords: count * 2 + 2, mode, defaultStatus,
    canonicalBytes: root.stats.bytes, ...stats, businessBytes,
    ms: Number(elapsed.toFixed(1)), heapStartMiB: mib(baseline.heapUsed),
    heapAfterReadMiB: mib(heapAfterRead), sampledHeapMiB: mib(peakHeap), sampledRssMiB: mib(peakRss),
    processHighWaterRssMiB: mib(process.resourceUsage().maxRSS * 1024)}));
  f.db.close();
}
