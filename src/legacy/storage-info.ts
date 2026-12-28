// 存储用了多少、各份副本是什么状态：给「查看数据来源」看。只读，不改任何数据。

import { legacyApp, type LegacyApp, type MirrorInfo, type StorageDiagnostics, type StorageUsage } from './globals';

/** 内嵌照片最多扫这么多个值，太多就写明没扫完。 */
const maxPayloadNodes = 50000;
const maxFields = 10;

const fieldLabels: Partial<Record<string, string>> = {
  items: '库存记录', logs: '喂养与护理记录', stockHistory: '库存历史', cats: '猫咪档案', weightRecords: '体重记录', medicalRecords: '就医记录', settings: '设置与档案照片',
  imageData: '旧版图片字段', images: '图片字段', image: '图片字段', profileAvatar: '档案照片', attachments: '附件字段', pdfData: 'PDF字段', data: '数据字段'
};

const byteSize = (text: string) => new Blob([text]).size;
const safeRevision = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const validSize = (size: unknown): size is number => typeof size === 'number' && Number.isSafeInteger(size) && size >= 0;
/** 只留异常的名字；读名字本身也可能出错。 */
function errorName(error: unknown): string {
  try {
    const name = (error as { name?: unknown } | null)?.name;
    return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(name) ? name : 'Error';
  } catch { return 'Error'; }
}

// ---- 用了多少 ----

/** 一条一条看过去；size 返回 null 表示这条不对，整次统计作废。 */
function sumRows(tx: IDBTransaction, store: string, size: (row: any) => number | null, done: (bytes: number, count: number) => void): void {
  const request = tx.objectStore(store).openCursor();
  let bytes = 0, count = 0;
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) { done(bytes, count); return; }
    const own = size(cursor.value);
    if (own === null) { tx.abort(); return; }
    bytes += own;
    count++;
    cursor.continue();
  };
  // 读取出错时浏览器会自己中止整次读取；这里再中止一次反而会抛错
}

function readStoreSizes({ Storage, IDB_CONFIG }: LegacyApp): Promise<Pick<StorageUsage, 'photoBytes' | 'photoCount' | 'attachmentBytes' | 'attachmentCount' | 'stagedBytes' | 'stagedPartCount'>> {
  return new Promise((resolve, reject) => {
    Storage.openIDB(db => {
      if (!db) { reject(new Error('无法读取 IndexedDB 容量统计。')); return; }
      const sizes = { photoBytes: 0, photoCount: 0, attachmentBytes: 0, attachmentCount: 0, stagedBytes: 0, stagedPartCount: 0 };
      let tx: IDBTransaction | undefined, remaining = 3;
      const finish = (part: Partial<typeof sizes>) => {
        Object.assign(sizes, part);
        if (--remaining === 0) resolve(sizes);
      };
      try {
        const opened = tx = db.transaction([IDB_CONFIG.PHOTOS, IDB_CONFIG.ATTACHMENTS, IDB_CONFIG.RESTORE_PARTS], 'readonly');
        opened.onabort = () => reject(opened.error || new Error('容量统计事务失败。'));
        opened.onerror = () => reject(opened.error || new Error('容量统计读取失败。'));
        sumRows(opened, IDB_CONFIG.PHOTOS, row => row && validSize(row.size) ? row.size : null, (photoBytes, photoCount) => finish({ photoBytes, photoCount }));
        sumRows(opened, IDB_CONFIG.ATTACHMENTS, row => row?.blob && validSize(row.blob.size) && row.byteSize === row.blob.size ? row.blob.size : null,
          (attachmentBytes, attachmentCount) => finish({ attachmentBytes, attachmentCount }));
        sumRows(opened, IDB_CONFIG.RESTORE_PARTS, row => row?.blob && validSize(row.blob.size) ? row.blob.size : null, (stagedBytes, stagedPartCount) => finish({ stagedBytes, stagedPartCount }));
      } catch (error) {
        if (!tx) { reject(error); return; }
        try { tx.abort(); } catch (abortError) { reject(error || abortError); }
      }
    });
  });
}

async function readUsage(app: LegacyApp): Promise<StorageUsage> {
  const { state } = app, sizes = await readStoreSizes(app);
  const business = {
    items: state.items.map(item => {
      const { images: _images, imageData: _imageData, image: _image, ...row } = item as typeof item & { images?: unknown; imageData?: unknown; image?: unknown };
      return row;
    }),
    logs: state.logs, stockHistory: state.stockHistory, cats: state.cats || [], weightRecords: state.weightRecords || [], medicalRecords: state.medicalRecords || [], settings: state.settings
  };
  const quota = typeof navigator.storage?.estimate === 'function' ? await navigator.storage.estimate() : null;
  return {
    ...sizes,
    businessBytesEstimate: byteSize(JSON.stringify(business)),
    pendingCleanupBytes: sizes.stagedBytes,
    pendingCleanupCount: sizes.stagedPartCount,
    cleanupStatus: 'staged-only',
    browserUsageEstimate: quota && Number.isFinite(quota.usage) ? quota.usage! : null,
    browserQuotaEstimate: quota && Number.isFinite(quota.quota) ? quota.quota! : null
  };
}

// ---- 各份副本 ----

/** 内嵌的照片、PDF 有多少。 */
function inspectDataUrls(root: unknown): MirrorInfo['payloads'] {
  const totals = { count: 0, imageBytes: 0, pdfBytes: 0, otherBytes: 0, truncated: false }, stack: unknown[] = [root];
  let visited = 0;
  while (stack.length) {
    if (++visited > maxPayloadNodes) { totals.truncated = true; break; }
    const value = stack.pop();
    if (typeof value === 'string') {
      const match = /^data:(image\/[a-z0-9.+-]+|application\/pdf|application\/octet-stream);base64,/i.exec(value);
      if (!match) continue;
      const encoded = value.slice(match[0].length).replace(/\s/g, ''), type = match[1]!.toLowerCase();
      const bytes = Math.max(0, Math.floor(encoded.length * 3 / 4) - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0));
      totals.count++;
      totals[type.startsWith('image/') ? 'imageBytes' : type === 'application/pdf' ? 'pdfBytes' : 'otherBytes'] += bytes;
    } else if (value && typeof value === 'object') for (const key of Object.keys(value)) stack.push((value as Record<string, unknown>)[key]);
  }
  return totals;
}

function readLocalUsage(storage: globalThis.Storage): StorageDiagnostics['localStorage'] {
  try {
    if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') return { status: 'unsupported', bytes: null, keyCount: null, readErrorName: '' };
    const keyCount = storage.length;
    let bytes = 0;
    for (let index = 0; index < keyCount; index++) {
      const key = storage.key(index), value = key === null ? null : storage.getItem(key);
      if (key !== null) bytes += byteSize(key);
      if (value !== null) bytes += byteSize(value);
    }
    return { status: 'available', bytes, keyCount, readErrorName: '' };
  } catch (error) {
    return { status: 'read-error', bytes: null, keyCount: null, readErrorName: errorName(error) };
  }
}

function parseStored(raw: string): { status: 'valid'; value: Record<string, unknown>; raw: string } | { status: 'invalid'; problem: string; value: null; raw: string } {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { status: 'invalid', problem: 'parse', value: null, raw }; }
  return value && typeof value === 'object' && !Array.isArray(value) ? { status: 'valid', value: value as Record<string, unknown>, raw } : { status: 'invalid', problem: 'structure', value: null, raw };
}

function inspectMirror({ Storage, STORAGE_KEYS }: LegacyApp): { mirror: MirrorInfo; localStorage: StorageDiagnostics['localStorage'] } {
  const mirror: MirrorInfo = {
    status: 'unavailable', integrity: 'unavailable', revision: null, bytes: null, fieldBytes: [], payloads: { count: 0, imageBytes: 0, pdfBytes: 0, otherBytes: 0, truncated: false }, readErrorName: ''
  };
  try {
    const { localStorage } = globalThis, usage = readLocalUsage(localStorage), raw = localStorage.getItem(STORAGE_KEYS.LOCAL_STATE);
    if (raw === null) mirror.status = 'absent';
    else {
      mirror.bytes = byteSize(raw);
      const parsed = parseStored(raw);
      mirror.status = parsed.status;
      if (parsed.status === 'valid') {
        const { value } = parsed;
        mirror.integrity = Storage.inspectDataSource('state', parsed).status;
        mirror.revision = safeRevision((value.settings as { lastSavedAt?: unknown } | undefined)?.lastSavedAt);
        mirror.payloads = inspectDataUrls(value);
        mirror.fieldBytes = Object.keys(value).map(field => ({ label: fieldLabels[field] ?? '其他业务字段', bytes: byteSize(JSON.stringify(value[field])) }))
          .sort((left, right) => right.bytes - left.bytes).slice(0, maxFields);
      } else mirror.integrity = parsed.problem;
    }
    return { mirror, localStorage: usage };
  } catch (error) {
    mirror.status = 'read-error';
    mirror.readErrorName = errorName(error);
    return { mirror, localStorage: { status: 'read-error', bytes: null, keyCount: null, readErrorName: errorName(error) } };
  }
}

function inspectDatabase({ IDB_CONFIG, STORAGE_KEYS }: LegacyApp, database: IDBDatabase | null): Promise<{ status: string; revision: number | null; markerPresent: boolean | null }> {
  if (!database) return Promise.resolve({ status: 'not-open', revision: null, markerPresent: null });
  return new Promise(resolve => {
    const failed = () => resolve({ status: 'read-error', revision: null, markerPresent: null });
    try {
      const tx = database.transaction(IDB_CONFIG.STORE, 'readonly'), store = tx.objectStore(IDB_CONFIG.STORE);
      const settings = store.get(STORAGE_KEYS.SETTINGS), marker = store.get(STORAGE_KEYS.IDB_COMMIT);
      tx.oncomplete = () => resolve({
        status: settings.result && typeof settings.result === 'object' ? 'available' : 'settings-absent', revision: safeRevision(settings.result?.lastSavedAt), markerPresent: marker.result !== undefined
      });
      tx.onerror = tx.onabort = failed;
    } catch { failed(); }
  });
}

async function readDiagnostics(app: LegacyApp): Promise<StorageDiagnostics> {
  const { Storage } = app, { mirror, localStorage } = inspectMirror(app), primary = await inspectDatabase(app, Storage.readState().database);
  let usage: StorageUsage | null = null, usageErrorName = '';
  try { usage = await Storage.getStorageUsage(); } catch (error) { usageErrorName = errorName(error); }
  // 读的时候可能刚好保存完，版本号取最新的
  const { indexedRevision, memoryRevision, mirrorWrite } = Storage.readState();
  return {
    capturedAt: Date.now(),
    revisions: {
      indexedDBObserved: primary.revision, indexedDBStatus: primary.status, indexedDBMarkerPresent: primary.markerPresent,
      indexedDBValidatedInPage: safeRevision(indexedRevision), memory: safeRevision(memoryRevision), mirror: mirror.revision, mirrorIntegrity: mirror.integrity
    },
    mirrorWrite, mirror, localStorage, usage, usageErrorName
  };
}

export function installStorageInfo(): void {
  const app = legacyApp();
  app.Storage ??= {} as typeof app.Storage;
  Object.assign(app.Storage, { getStorageUsage: () => readUsage(app), getStorageDiagnostics: () => readDiagnostics(app) } satisfies Partial<typeof app.Storage>);
}
