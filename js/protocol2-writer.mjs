import {buildBusinessRoot, immutableEntries} from './business-root.mjs';
import {canonicalJSON, hashCanonical, parseRawJSON, utf8} from './root-canonical.mjs';
import {hasSha256} from './sha256.mjs';

export const protocol2WriterVersion = 1;
export const protocol2OperationalKeys = Object.freeze([
  'lastSavedAt', 'lastBackupDate', 'lastJsonExportAt', 'lastCompleteBackupAt', 'lastLightweightBackupAt',
  'unsavedChangesCount', 'schemaVersion', 'lsSlimMode'
]);

const modules = Object.freeze({
  items: 'meow_pantry_v1_data',
  settings: 'meow_pantry_v1_settings',
  logs: 'meow_pantry_v1_logs',
  stockHistory: 'meow_pantry_v1_stock_history'
});
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

function newId() {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto?.getRandomValues !== 'function') throw new Error('Secure commit ID generation unavailable');
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function businessSettings(settings) {
  return Object.fromEntries(Object.entries(settings).filter(([key]) => !protocol2OperationalKeys.includes(key)));
}

function jsonSnapshot(value, inArray = false) {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return inArray ? null : undefined;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map(entry => jsonSnapshot(entry, true));
  assert(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null,
    'Protocol 2 source contains a non-JSON object');
  const result = {};
  for (const key of Object.keys(value)) {
    const entry = jsonSnapshot(value[key]);
    if (entry !== undefined) result[key] = entry;
  }
  return result;
}

export function protocol2Mirror(source, commitId) {
  return {
    items: source.items.map(item => {
      const row = {...item};
      delete row.photoIds;
      delete row.images;
      delete row.imageData;
      delete row.image;
      return row;
    }),
    logs: source.logs,
    stockHistory: source.stockHistory,
    cats: source.cats ?? [],
    weightRecords: source.weightRecords ?? [],
    ...(Object.hasOwn(source, 'medicalRecords') ? {medicalRecords: source.medicalRecords} : {}),
    settings: {...source.settings, lsSlimMode: true},
    commitId
  };
}

function operationalSettings(settings) {
  return {
    lastSavedAt: Number.isSafeInteger(settings.lastSavedAt) && settings.lastSavedAt >= 0 ? settings.lastSavedAt : 0,
    lastBackupDate: typeof settings.lastBackupDate === 'string' ? settings.lastBackupDate : '',
    lastJsonExportAt: typeof settings.lastJsonExportAt === 'string' ? settings.lastJsonExportAt : '',
    lastCompleteBackupAt: typeof settings.lastCompleteBackupAt === 'string' ? settings.lastCompleteBackupAt : '',
    lastLightweightBackupAt: typeof settings.lastLightweightBackupAt === 'string' ? settings.lastLightweightBackupAt : '',
    unsavedChangesCount: Number.isSafeInteger(settings.unsavedChangesCount) && settings.unsavedChangesCount >= 0
      ? settings.unsavedChangesCount : 0,
    schemaVersion: Number.isSafeInteger(settings.schemaVersion) && settings.schemaVersion > 0
      ? settings.schemaVersion : 6,
    lsSlimMode: false
  };
}

async function sourceDigest(module, raw, subtle) {
  const domain = module === 'stockHistory' ? 'source-stock-history' : 'source-' + module;
  return hashCanonical(domain, utf8(raw), subtle);
}

async function seal(kind, field, payload, subtle) {
  const digest = await hashCanonical(kind, utf8(canonicalJSON(payload)), subtle);
  return {...payload, [field]: digest};
}

export async function createProtocol2Publication(source, sourceMarkerText, rawValues, {
  subtle = globalThis.crypto?.subtle, commitId, parentCommitId, revision = 1, evidence
} = {}) {
  assert(hasSha256(subtle), 'SHA-256 implementation unavailable');
  assert(commitId === undefined || id(commitId), 'Invalid protocol 2 commit ID');
  const sourceMarker = parseRawJSON(sourceMarkerText);
  assert(sourceMarker && sourceMarker.protocolVersion === 1 && id(sourceMarker.commitId) &&
    /^[a-f0-9]{32}$/.test(sourceMarker.fingerprint), 'Invalid protocol 1 source marker');
  const idForCommit = commitId || newId();
  const parent = parentCommitId === undefined ? sourceMarker.commitId : parentCommitId;
  assert(id(parent) && parent !== idForCommit, 'Invalid protocol 2 parent commit');
  assert(Number.isSafeInteger(revision) && revision > 0, 'Invalid protocol 2 revision');

  const sourceKeyDigests = {};
  for (const [module, key] of Object.entries(modules)) {
    const raw = rawValues[module];
    assert(typeof raw === 'string', 'Missing exact protocol 1 source bytes: ' + module);
    const parsed = parseRawJSON(raw);
    assert(canonicalJSON(parsed) === canonicalJSON(source[module]), 'Protocol 1 source changed while preparing migration: ' + module);
    sourceKeyDigests[module] = await sourceDigest(module, raw, subtle);
  }

  const op = operationalSettings(source.settings);
  const currentSource = {
    ...source,
    cats: Array.isArray(source.cats) ? source.cats : [],
    weightRecords: Array.isArray(source.weightRecords) ? source.weightRecords : [],
    settings: {...source.settings, schemaVersion: 6}
  };
  const rootSource = {...currentSource, settings: businessSettings(currentSource.settings)};
  const root = await buildBusinessRoot(rootSource, {subtle, allowMedicalRecords: true});
  const mirror = protocol2Mirror(currentSource, idForCommit);
  const origin = {
    formatVersion: 1,
    firstCommitId: idForCommit,
    sourceMarker: sourceMarkerText,
    sourceKeyDigests
  };
  const sealedEvidence = evidence ?? await seal('migration-evidence', 'evidenceDigest', origin, subtle);
  assert(sealedEvidence.evidenceDigest && hash(sealedEvidence.evidenceDigest), 'Invalid protocol 2 migration evidence');
  const expectedProjection = await hashCanonical('projection', utf8(canonicalJSON(mirror)), subtle);
  const marker = {
    protocolVersion: 2,
    schemaVersion: 6,
    commitId: idForCommit,
    parentCommitId: parent,
    revision,
    rootId: root.rootId,
    rootDigest: root.rootDigest,
    migrationEvidenceDigest: sealedEvidence.evidenceDigest,
    operationalSettings: {...op, schemaVersion: 6},
    mirror: {
      expected: {commitId: idForCommit, projectionDigest: expectedProjection},
      previousObserved: null,
      legacyProof: {
        protocolVersion: 1,
        commitId: sourceMarker.commitId,
        fingerprint: sourceMarker.fingerprint
      }
    }
  };
  const sealedMarker = await seal('marker', 'markerDigest', marker, subtle);

  if (evidence) {
    assert(evidence.firstCommitId && evidence.sourceMarker && evidence.sourceKeyDigests &&
      hash(evidence.evidenceDigest), 'Invalid retained protocol 2 migration evidence');
  }

  return {
    root,
    rootEntries: immutableEntries(root),
    marker: sealedMarker,
    markerText: canonicalJSON(sealedMarker),
    mirror,
    evidence: sealedEvidence,
    evidenceText: canonicalJSON(sealedEvidence),
    sourceKeyDigests
  };
}

export async function createProtocol2Commit(source, previous, evidence, {
  subtle = globalThis.crypto?.subtle, commitId, previousProjection
} = {}) {
  assert(hasSha256(subtle), 'SHA-256 implementation unavailable');
  assert(previous?.marker?.protocolVersion === 2 && evidence?.evidenceDigest === previous.marker.migrationEvidenceDigest,
    'Missing verified protocol 2 parent authority');
  source = jsonSnapshot(source);
  assert(source && typeof source === 'object' && !Array.isArray(source), 'Invalid protocol 2 source');
  const idForCommit = commitId || newId();
  assert(id(idForCommit) && idForCommit !== previous.marker.commitId, 'Invalid protocol 2 commit ID');
  const op = operationalSettings(source.settings);
  const root = await buildBusinessRoot({...source, settings: businessSettings(source.settings)}, {subtle, allowMedicalRecords: true});
  const mirror = protocol2Mirror(source, idForCommit);
  const expectedProjection = await hashCanonical('projection', utf8(canonicalJSON(mirror)), subtle);
  const marker = {
    protocolVersion: 2,
    schemaVersion: 6,
    commitId: idForCommit,
    parentCommitId: previous.marker.commitId,
    revision: previous.marker.revision + 1,
    rootId: root.rootId,
    rootDigest: root.rootDigest,
    migrationEvidenceDigest: previous.marker.migrationEvidenceDigest,
    operationalSettings: op,
    mirror: {
      expected: {commitId: idForCommit, projectionDigest: expectedProjection},
      previousObserved: previousProjection ?? previous.marker.mirror.expected,
      legacyProof: previous.marker.mirror.legacyProof
    }
  };
  const sealedMarker = await seal('marker', 'markerDigest', marker, subtle);
  return {
    root,
    rootEntries: immutableEntries(root),
    marker: sealedMarker,
    markerText: canonicalJSON(sealedMarker),
    mirror,
    evidence,
    evidenceText: canonicalJSON(evidence)
  };
}
