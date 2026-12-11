import * as readerModule from './protocol2-reader.mjs';
import {canonicalJSON, hashCanonical, parseRawJSON, utf8} from './root-canonical.mjs';

// Resource interfaces are versioned independently of the persisted protocol.
export const authorityInterfaceVersion = 1;
const verifiedResults = new WeakSet();

export function isVerifiedAuthority(result) {
  return verifiedResults.has(result);
}

const id = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const projection = value => object(value) && id(value.commitId) && hash(value.projectionDigest);

async function verifyDigest(kind, digest, payload, subtle) {
  const digestSubtle = typeof subtle?.digest === 'function' ? {
    async digest(algorithm, input) {
      try { return await subtle.digest(algorithm, input); }
      catch (cause) {
        throw Object.assign(new Error('Could not verify protocol 2 authority with Web Crypto', {cause}),
          {status: 'crypto-unavailable'});
      }
    }
  } : subtle;
  const actual = await hashCanonical(kind, utf8(canonicalJSON(payload)), digestSubtle);
  if (actual !== digest) throw new Error('Invalid protocol 2 ' + kind + ' digest');
}

async function verifyAuthority(marker, evidenceText, subtle) {
  const {markerDigest, ...payload} = marker;
  const {schemaVersion, commitId, parentCommitId, revision, operationalSettings, mirror, migrationEvidenceDigest} = payload;
  if (schemaVersion !== 6 || !id(commitId) || !id(parentCommitId) || commitId === parentCommitId ||
      !count(revision) || revision === 0 || !hash(markerDigest) || !hash(migrationEvidenceDigest) ||
      !object(operationalSettings) || !count(operationalSettings.lastSavedAt) ||
      typeof operationalSettings.lastBackupDate !== 'string' ||
      typeof operationalSettings.lastJsonExportAt !== 'string' ||
      !(operationalSettings.lastCompleteBackupAt === undefined ||
        typeof operationalSettings.lastCompleteBackupAt === 'string') ||
      !(operationalSettings.lastLightweightBackupAt === undefined ||
        typeof operationalSettings.lastLightweightBackupAt === 'string') ||
      !count(operationalSettings.unsavedChangesCount) ||
      !object(mirror) || !projection(mirror.expected) || mirror.expected.commitId !== commitId ||
      !(mirror.previousObserved === null || projection(mirror.previousObserved)) ||
      !object(mirror.legacyProof) || mirror.legacyProof.protocolVersion !== 1 ||
      !id(mirror.legacyProof.commitId) || !fingerprint(mirror.legacyProof.fingerprint)) {
    throw new Error('Incomplete protocol 2 commit marker');
  }
  if (typeof evidenceText !== 'string') throw new Error('Missing protocol 2 publication evidence');
  const evidence = parseRawJSON(evidenceText);
  if (!object(evidence)) throw new Error('Invalid protocol 2 publication evidence');
  const {evidenceDigest, ...origin} = evidence;
  if (origin.formatVersion !== 1 || !id(origin.firstCommitId) || evidenceDigest !== migrationEvidenceDigest ||
      !object(origin.sourceKeyDigests) ||
      !['items', 'settings', 'logs', 'stockHistory'].every(key => hash(origin.sourceKeyDigests[key])) ||
      typeof origin.sourceMarker !== 'string' || !Number.isSafeInteger(operationalSettings.schemaVersion) ||
      ![5, 6].includes(operationalSettings.schemaVersion) || operationalSettings.lsSlimMode !== false) {
    throw new Error('Invalid protocol 2 publication evidence');
  }
  const source = parseRawJSON(origin.sourceMarker);
  if (!object(source) || source.protocolVersion !== 1 ||
      source.commitId !== mirror.legacyProof.commitId || source.fingerprint !== mirror.legacyProof.fingerprint ||
      !(source.parentCommitId === null || id(source.parentCommitId)) ||
      !(source.mirrorCommitId === null || id(source.mirrorCommitId)) ||
      !(source.mirrorFingerprint === null || fingerprint(source.mirrorFingerprint)) ||
      (source.mirrorCommitId === null) !== (source.mirrorFingerprint === null) ||
      !(source.legacyLocalFingerprint === null || fingerprint(source.legacyLocalFingerprint)) ||
      !(source.legacySplitFingerprint === null || fingerprint(source.legacySplitFingerprint)) ||
      origin.firstCommitId === source.commitId ||
      (commitId === origin.firstCommitId ? parentCommitId !== source.commitId : parentCommitId === source.commitId)) {
    throw new Error('Protocol 2 publication evidence contradicts the commit marker');
  }
  await verifyDigest('marker', markerDigest, payload, subtle);
  await verifyDigest('migration-evidence', evidenceDigest, origin, subtle);
  return {
    marker,
    evidence: {
      firstCommitId: origin.firstCommitId,
      digest: evidenceDigest,
      sourceMarker: origin.sourceMarker,
      sourceKeyDigests: origin.sourceKeyDigests,
      evidenceDigest,
      record: evidence
    },
    firstCommitId: origin.firstCommitId
  };
}

export function createAuthorityReader(db, {store, markerKey, subtle, budget}) {
  if (readerModule.protocol2AuthorityReaderVersion !== authorityInterfaceVersion ||
      typeof readerModule.protocol2ReadonlyAdapter !== 'function' ||
      typeof readerModule.createProtocol2Reader !== 'function') {
    return {async read() { return {status: 'module-incompatible'}; }};
  }
  const adapter = readerModule.protocol2ReadonlyAdapter(db, {
    store, markerKey, floorKey: 'mp2/authority-floor',
    evidenceKey: 'mp2/migration/p1-evidence', nodePrefix: 'mp2/'
  });
  const reader = readerModule.createProtocol2Reader({...adapter, verifyAuthority}, {subtle, budget});
  return {
    async read(options) {
      const result = await reader.read(options);
      if (result.status === 'complete') {
        if (!result.authority?.evidence) return {status: 'module-incompatible'};
        verifiedResults.add(result);
      }
      return result;
    }
  };
}
