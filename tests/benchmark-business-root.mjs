import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { buildBusinessRoot } from '../js/business-root.mjs';
import { openIsolatedRootStore } from '../js/isolated-root-store.mjs';

const {subtle} = webcrypto;
const ms = elapsed => Number(elapsed.toFixed(1));
const mib = bytes => Number((bytes / 1024 / 1024).toFixed(2));
const history = (count, key) => Array.from({length: count}, (_, index) => ({
  id: key + '-' + index, itemId: 'batch-1', date: '2026-12-01',
  name: '合成商品', amount: '10g', note: '合成测试记录'.repeat(14), quantity: index % 100
}));

for (const [label, count, large] of [
  ['empty', 0, false], ['ordinary', 100, false], ['1000', 1000, false], ['10000', 10000, false],
  ['20000', 20000, false], ['50000', 50000, false], ['oversized', 10, true]
]) {
  const logs = history(count, 'log');
  if (large) logs[0].note = '🧪'.repeat(120000) + '\ud800';
  const data = {
    logs,
    stockHistory: history(count, 'history'),
    items: count ? [{id: 'batch-1', quantity: 10, photoIds: []}] : [],
    settings: large ? {profileAvatar: '中'.repeat(180000)} : count ? {warnDays: 60} : {}
  };
  const store = await openIsolatedRootStore(new IDBFactory());
  try {
    const before = process.memoryUsage();
    const start = performance.now();
    const initial = await buildBusinessRoot(data, {subtle});
    const build = ms(performance.now() - start);
    const afterBuild = process.memoryUsage();
    await store.persist(initial);
    const startRead = performance.now();
    const read = await store.read(initial.rootId, {subtle});
    const readMs = ms(performance.now() - startRead);
    const afterRead = process.memoryUsage();
    assert.equal(read.source.logs.length, count);
    assert.equal(read.source.stockHistory.length, count);
    if (large) assert.equal(read.source.logs[0].note, data.logs[0].note);
    const head = await buildBusinessRoot({...data, logs: [{id: 'new-log', amount: '10g'}, ...data.logs]},
      {subtle, previous: read});
    const checked = await store.persist(head);
    assert.equal(checked, head.stats.added);
    const middle = Math.floor(count / 2);
    const edited = await buildBusinessRoot({...data, logs: data.logs.map((row, index) =>
      index === middle ? {...row, amount: '11g'} : row)}, {subtle, previous: read});
    assert.equal(await store.persist(edited), edited.stats.added);
    if (count >= 1000) {
      assert.ok(head.stats.added <= 6);
      assert.ok(edited.stats.added <= 6);
    }
    console.log(JSON.stringify({
      label, recordsPerHistoryModule: count, buildMs: build, buildDigestMs: ms(initial.stats.digestTimeMs),
      roots: initial.stats.roots, segments: initial.stats.segments, canonicalBytes: initial.stats.bytes, readMs,
      headNewSegments: head.stats.added - Number(head.rootId !== initial.rootId),
      editNewSegments: edited.stats.added - Number(edited.rootId !== initial.rootId),
      headReusePercent: Number((100 * head.stats.reused / head.stats.records).toFixed(2)),
      editReusePercent: Number((100 * edited.stats.reused / edited.stats.records).toFixed(2)),
      heapBeforeMiB: mib(before.heapUsed), heapAfterBuildMiB: mib(afterBuild.heapUsed),
      heapAfterReadMiB: mib(afterRead.heapUsed), processHighWaterRssMiB: mib(process.resourceUsage().maxRSS * 1024)
    }));
  } finally { store.close(); }
}
