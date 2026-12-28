import { canonicalJSON, canonicalVersion, decodeCanonical, hashCanonical, parseRawJSON, sameBytes, utf8 } from './root-canonical.mjs';

const legacyModules = ['items', 'settings', 'logs', 'stockHistory'];
const modules = [...legacyModules, 'cats', 'weightRecords'];
const medicalModules = [...modules, 'medicalRecords'];
const rootFormat = {format: 'meow-pantry-root', formatVersion: 1, schemaVersion: 6, protocolVersion: 2, canonicalVersion};
const leafLimits = {
  items: [16 * 1024, 32], logs: [24 * 1024, 64], stockHistory: [24 * 1024, 64],
  cats: [16 * 1024, 32], weightRecords: [24 * 1024, 64], medicalRecords: [24 * 1024, 64]
};
const fanout = 32;
const fragmentLimit = 256 * 1024;
const digestPattern = /^[a-f0-9]{64}$/;
const limitsDefault = {depth: 12, references: 200000, records: 1000000, bytes: 128 * 1024 * 1024};
const handles = new WeakMap();
const fragmentDomain = module => 'fragment-' + module.replaceAll(/[A-Z]/g, letter => '-' + letter.toLowerCase());

function insist(condition, message) {
  if (!condition) throw new Error(message);
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, keys) {
  return object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function sourceModules(source) {
  if (exactKeys(source, medicalModules)) return medicalModules;
  if (exactKeys(source, modules)) return modules;
  if (exactKeys(source, legacyModules)) return legacyModules;
  return null;
}

function layoutLevels(node) {
  if (!node) return [];
  const levels = [];
  function visit(current) {
    const depth = current.children ? Math.max(...current.children.map(visit)) + 1 : 0;
    (levels[depth] ??= []).push(current);
    return depth;
  }
  visit(node);
  return levels;
}

// Keep old boundaries when surviving anchors remain ordered. Uncertain or reordered
// anchors take the safe rebuild path. New entries attach to their adjacent group.
function alignGroups(entries, oldGroups, oldEntries, newKey, oldKey = newKey) {
  const positions = new Map();
  let ordinal = 0;
  for (const group of oldGroups) {
    for (const entry of oldEntries(group)) {
      const key = oldKey(entry);
      if (positions.has(key)) return [{entries}];
      positions.set(key, {group, ordinal: ordinal++});
    }
  }
  const anchors = entries.map(entry => positions.get(newKey(entry)));
  let lastOrdinal = -1;
  for (const anchor of anchors) {
    if (!anchor) continue;
    if (anchor.ordinal <= lastOrdinal) return [{entries}];
    lastOrdinal = anchor.ordinal;
  }
  let group = anchors.find(Boolean)?.group;
  const result = [];
  let seenAnchor = false;
  entries.forEach((entry, index) => {
    if (anchors[index]) group = anchors[index].group;
    if (!result.length || result.at(-1).old !== group) {
      result.push({old: group, entries: [], prepend: Boolean(group && !seenAnchor && !anchors[index])});
    }
    if (anchors[index]) seenAnchor = true;
    result.at(-1).entries.push(entry);
  });
  return result;
}

function splitByLimit(entries, cost, maxBytes, maxCount, prepend) {
  const order = prepend ? entries.slice().reverse() : entries;
  const groups = [];
  let size = 0;
  for (const entry of order) {
    const bytes = cost(entry);
    if (!groups.length || size + bytes > maxBytes || groups.at(-1).length === maxCount) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1).push(entry);
    size += bytes;
  }
  return prepend ? groups.reverse().map(group => group.reverse()) : groups;
}

function metric(files, previous, digestTimeMs) {
  const sizes = [...files].map(([key, bytes]) => ({key, size: bytes.length}));
  const reused = sizes.filter(({key}) => previous?.has(key));
  return {
    records: sizes.length,
    roots: sizes.filter(({key}) => key.startsWith('root/')).length,
    segments: sizes.filter(({key}) => key.startsWith('segment/')).length,
    bytes: sizes.reduce((sum, {size}) => sum + size, 0),
    added: sizes.length - reused.length,
    reused: reused.length,
    addedBytes: sizes.filter(({key}) => !previous?.has(key)).reduce((sum, {size}) => sum + size, 0),
    digestTimeMs
  };
}

export async function buildBusinessRoot(source, {previous, subtle, allowMedicalRecords = false} = {}) {
  const activeModules = sourceModules(source);
  insist(activeModules && Reflect.ownKeys(source).length === activeModules.length,
    'Expected exactly four business modules (legacy), six profile modules, or seven medical modules');
  insist(activeModules !== medicalModules || allowMedicalRecords === true,
    'Medical module support is not enabled');
  const old = previous === undefined ? undefined : handles.get(previous);
  insist(previous === undefined || old, 'Invalid previous business root handle');
  const files = new Map();
  const trees = {};
  let digestTimeMs = 0;
  async function digest(kind, bytes) {
    const start = performance.now();
    try { return await hashCanonical(kind, bytes, subtle); }
    finally { digestTimeMs += performance.now() - start; }
  }
  async function store(kind, bytes, domain = kind) {
    const hash = await digest(domain, bytes);
    const key = (kind === 'root' ? 'root/' : 'segment/') + hash;
    const existing = files.get(key) ?? old?.files.get(key);
    insist(!existing || sameBytes(existing, bytes), 'Digest key has different bytes');
    files.set(key, existing ?? bytes);
    return hash;
  }
  function carry(node) {
    const key = 'segment/' + node.ref.digest;
    files.set(key, old.files.get(key));
    for (const key of node.fragments ?? []) files.set(key, old.files.get(key));
    return {...node, previous: node};
  }
  async function storeJSON(kind, text) {
    // Validate the complete wire representation with the reader's own parser.
    // A row or settings object can fit alone and exceed the limit once wrapped.
    parseRawJSON(text);
    const bytes = utf8(text);
    return {digest: await store(kind, bytes), byteSize: bytes.length};
  }
  async function emit(kind, module, count, fields, raw) {
    const text = raw ?? canonicalJSON({kind, module, ...fields});
    return {kind, count, ...await storeJSON(kind, text)};
  }
  async function large(kind, module, text, count) {
    // Fragment payloads are decoded after reassembly, without a JSON wrapper.
    parseRawJSON(text);
    const bytes = utf8(text);
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += fragmentLimit) {
      const chunk = bytes.slice(offset, offset + fragmentLimit);
      chunks.push({kind: 'fragment', digest: await store('fragment', chunk, fragmentDomain(module)),
        count: 0, byteSize: chunk.length});
    }
    const ref = await emit(kind, module, count, {chunks, valueDigest: await digest('value', bytes), valueSize: bytes.length});
    return {ref, fragments: chunks.map(chunk => 'segment/' + chunk.digest)};
  }
  function makeRow(record) {
    insist(object(record), 'Business rows must be JSON objects');
    const text = canonicalJSON(record);
    return {text, key: typeof record.id === 'string' ? 'id:' + record.id : 'json:' + text, size: utf8(text).length};
  }
  function readRows(rows) {
    // Validate the array envelope separately without serializing the whole module.
    insist(Array.isArray(rows) && Reflect.ownKeys(rows).length === rows.length + 1, 'Invalid business array');
    return Array.from({length: rows.length}, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(rows, String(index));
      insist(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'), 'Invalid business array index');
      return makeRow(descriptor.value);
    });
  }

  function checkPlanBudget() {
    let references = 0;
    let expandedBytes = 0;
    let count = 0;
    function visit(node, depth) {
      insist(depth <= limitsDefault.depth, 'Immutable index depth exceeded');
      references++;
      expandedBytes += node.ref.byteSize;
      for (const key of node.fragments ?? []) {
        references++;
        expandedBytes += files.get(key).length;
      }
      node.children?.forEach(child => visit(child, depth + 1));
    }
    for (const node of Object.values(trees)) {
      if (!node) continue;
      count += node.ref.count;
      visit(node, 0);
    }
    const storedBytes = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
    insist(references <= limitsDefault.references && count <= limitsDefault.records &&
      expandedBytes <= limitsDefault.bytes && storedBytes <= limitsDefault.bytes, 'Business root plan exceeds reader limits');
  }
  async function buildRows(module, entries) {
    if (!entries.length) return null;
    const oldLevels = layoutLevels(old?.trees[module]);
    const [byteLimit, countLimit] = leafLimits[module];
    const overhead = utf8(canonicalJSON({kind: 'leaf', module, records: []})).length;
    let nodes = [];
    for (const group of alignGroups(entries, oldLevels[0] ?? [], node => node.rows, row => row.key)) {
      // 没有上一次的分页可以对照时，也从最旧的一头开始切：新记录加在最前面，旧的页内容不变，不用重写。
      const chunks = splitByLimit(group.entries, row => row.size + 1, byteLimit - overhead + 1, countLimit, group.prepend || !group.old);
      for (const [index, chunk] of chunks.entries()) {
        const prior = group.old;
        const identity = index === (group.prepend ? chunks.length - 1 : 0) ? prior : undefined;
        if (prior && prior.rows.length === chunk.length && chunk.every((row, i) => row.text === prior.rows[i].text)) {
          nodes.push(carry(prior));
          continue;
        }
        const largeRow = chunk.length === 1 && chunk[0].size + overhead > byteLimit;
        let node;
        if (largeRow) node = await large('large-row', module, chunk[0].text, 1);
        else {
          const raw = '{"kind":"leaf","module":' + JSON.stringify(module) + ',"records":[' +
            chunk.map(row => row.text).join(',') + ']}';
          node = {ref: await emit('leaf', module, chunk.length, undefined, raw)};
        }
        nodes.push({...node, rows: chunk, previous: identity});
      }
    }
    for (let depth = 1; nodes.length > 1; depth++) {
      const parents = [];
      for (const group of alignGroups(nodes, oldLevels[depth] ?? [], node => node.children, node => node.previous, node => node)) {
        const chunks = splitByLimit(group.entries, () => 0, 0, fanout, group.prepend || !group.old);
        for (const [index, children] of chunks.entries()) {
          const prior = group.old;
          const previousNode = index === (group.prepend ? chunks.length - 1 : 0) ? prior : undefined;
          const count = children.reduce((sum, child) => sum + child.ref.count, 0);
          if (prior && prior.children.length === children.length &&
              children.every((child, i) => child.ref.digest === prior.children[i].ref.digest)) {
            parents.push({...carry(prior), children});
          } else {
            parents.push({children, previous: previousNode,
              ref: await emit('index', module, count, {children: children.map(node => node.ref)})});
          }
        }
      }
      if (parents.length === nodes.length) {
        // Sparse retained parents must not prevent the tree from contracting.
        const combined = [];
        for (const children of splitByLimit(nodes, () => 0, 0, fanout, false)) {
          combined.push({children, ref: await emit('index', module, children.reduce((n, node) => n + node.ref.count, 0),
            {children: children.map(node => node.ref)})});
        }
        nodes = combined;
      } else nodes = parents;
    }
    return nodes[0];
  }

  // Capture inputs synchronously before hashing yields, so callers cannot mutate a plan mid-build.
  const input = Object.fromEntries(activeModules.map(module => {
    const descriptor = Object.getOwnPropertyDescriptor(source, module);
    insist(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'), 'Invalid business module property');
    if (module === 'settings') {
      insist(object(descriptor.value), 'Expected a settings object');
      return [module, canonicalJSON(descriptor.value)];
    }
    return [module, readRows(descriptor.value)];
  }));
  for (const module of activeModules) {
    if (module !== 'settings') trees[module] = await buildRows(module, input[module]);
    else {
      const text = input.settings;
      const prior = old?.trees.settings;
      if (prior?.text === text) trees.settings = carry(prior);
      else if (utf8(text).length > fragmentLimit - 64) trees.settings = {...await large('large-settings', module, text, 1), text};
      else {
        const raw = '{"kind":"settings","module":"settings","value":' + text + '}';
        trees.settings = {ref: await emit('settings', module, 1, undefined, raw), text};
      }
    }
  }

  const root = {...rootFormat, modules: Object.fromEntries(activeModules.map(module => {
    const index = trees[module]?.ref ?? null;
    return [module, {count: index?.count ?? 0, index}];
  }))};
  const {digest: rootDigest} = await storeJSON('root', canonicalJSON(root));
  checkPlanBudget();
  return makeHandle(rootDigest, root, files, trees, old?.files, digestTimeMs);
}

function makeHandle(rootDigest, root, files, trees, previousFiles, digestTimeMs, source) {
  function discardBuildLinks(node) {
    if (!node) return;
    delete node.previous;
    node.children?.forEach(discardBuildLinks);
  }
  Object.values(trees).forEach(discardBuildLinks);
  const result = Object.freeze({
    rootId: 'r2-' + rootDigest, rootDigest,
    root: parseRawJSON(canonicalJSON(root)),
    stats: Object.freeze(metric(files, previousFiles, digestTimeMs)),
    ...(source ? {source} : {})
  });
  const reusedKeys = new Set(previousFiles ? [...files.keys()].filter(key => previousFiles.has(key)) : []);
  handles.set(result, {files, trees, reusedKeys});
  return result;
}

export function immutableEntries(handle) {
  const plan = handles.get(handle);
  insist(plan, 'Invalid business root handle');
  return [...plan.files].map(([key, bytes]) => [key, bytes.slice(), plan.reusedKeys.has(key)]);
}

export class BusinessRootLimitError extends Error {
  constructor(limit, message, scope = 'structure') {
    super(message);
    this.limit = limit;
    this.scope = scope;
  }
}

export async function readBusinessRoot(read, rootId, options) {
  return traverseBusinessRoot(read, rootId, options);
}

// Shares all format and integrity checks with the reusable build handle reader.
export async function readBusinessSource(read, rootId, options) {
  return traverseBusinessRoot(read, rootId, {...options, retain: false});
}

async function traverseBusinessRoot(read, rootId, {
  subtle, limits = {}, retain = true, budget = {}, observe = {}, allowMedicalRecords = false
} = {}) {
  insist(typeof rootId === 'string' && /^r2-[a-f0-9]{64}$/.test(rootId), 'Invalid root ID');
  const allowed = {...limitsDefault, ...limits};
  for (const key of Object.keys(allowed)) {
    insist(Object.hasOwn(limitsDefault, key) && Number.isSafeInteger(allowed[key]) &&
      allowed[key] >= 0 && allowed[key] <= limitsDefault[key], 'Invalid business root limit');
  }
  const files = new Map();
  const domains = new Map();
  const active = new Set();
  const trees = {};
  const source = {};
  let bytesRead = 0;
  let fetchedBytes = 0;
  let expandedBytes = 0;
  let references = 0;
  let recordCount = 0;
  let digestTimeMs = 0;

  function within(limit, amount, message) {
    if (amount > allowed[limit]) throw new BusinessRootLimitError(limit, message);
    if (amount > (budget[limit] ?? Infinity)) throw new BusinessRootLimitError(limit, message, 'resource');
  }

  function decode(bytes) {
    observe.decode?.(bytes.length);
    return decodeCanonical(bytes);
  }

  function expand(size) {
    expandedBytes += size;
    within('bytes', expandedBytes, 'Business root expansion byte limit exceeded');
  }
  async function get(key, kind, digest, size, siblings) {
    if (!files.has(key)) {
      const input = await read(key, size, siblings);
      insist(input instanceof Uint8Array, 'Missing immutable record: ' + key);
      const known = domains.get(key);
      insist((!known || (known.kind === kind && known.size === input.length)) &&
        (size === undefined || input.length === size), 'Immutable reference type or length mismatch');
      if (!known) bytesRead += input.length;
      within('bytes', bytesRead, 'Business root byte limit exceeded');
      fetchedBytes += input.length;
      if (fetchedBytes > (budget.bytes ?? Infinity)) {
        throw new BusinessRootLimitError('bytes', 'Business root fetched byte budget exceeded', 'resource');
      }
      // Keep the hashed byte snapshot and the parsed byte snapshot identical.
      const bytes = retain ? new Uint8Array(input) : input;
      const start = performance.now();
      insist(await hashCanonical(kind, bytes, subtle, observe.digest) === digest, 'Immutable record digest mismatch');
      digestTimeMs += performance.now() - start;
      domains.set(key, {kind, size: bytes.length});
      if (!retain) return bytes;
      files.set(key, bytes);
    }
    const bytes = files.get(key);
    insist(domains.get(key).kind === kind && (size === undefined || bytes.length === size), 'Immutable reference type or length mismatch');
    return bytes;
  }
  function reference(ref) {
    insist(exactKeys(ref, ['kind', 'digest', 'count', 'byteSize']) && typeof ref.kind === 'string' &&
      typeof ref.digest === 'string' && digestPattern.test(ref.digest) &&
      Number.isSafeInteger(ref.count) && ref.count >= 0 &&
      Number.isSafeInteger(ref.byteSize) && ref.byteSize > 0, 'Invalid immutable reference');
    within('references', ++references, 'Business root reference limit exceeded');
    return 'segment/' + ref.digest;
  }

  async function loadValue(value, expectedKind) {
    insist(Array.isArray(value.chunks) && value.chunks.length > 0 && typeof value.valueDigest === 'string' &&
      digestPattern.test(value.valueDigest) && Number.isSafeInteger(value.valueSize) &&
      value.valueSize > 0 && value.valueSize <= allowed.bytes, 'Invalid large value descriptor');
    if (value.valueSize > (budget.valueBytes ?? Infinity)) {
      throw new BusinessRootLimitError('valueBytes', 'Large value exceeds reassembly budget', 'resource');
    }
    expand(value.valueSize);
    let declaredSize = 0;
    const fragments = [];
    for (const ref of value.chunks) {
      const key = reference(ref);
      declaredSize += ref.byteSize;
      insist(ref.kind === 'fragment' && ref.count === 0 && ref.byteSize <= fragmentLimit &&
        declaredSize <= value.valueSize, 'Invalid immutable fragment');
      fragments.push(key);
    }
    insist(declaredSize === value.valueSize, 'Incomplete immutable fragments');
    // The lean reader verifies actual fragment sizes and digests before joining.
    const verified = [];
    let bytes = retain ? new Uint8Array(value.valueSize) : undefined;
    let offset = 0;
    for (const [index, ref] of value.chunks.entries()) {
      const siblings = function* () {
        for (let i = index + 1; i < value.chunks.length; i++) {
          yield {key: fragments[i], size: value.chunks[i].byteSize};
        }
      };
      const fragment = await get(fragments[index], fragmentDomain(value.module), ref.digest, ref.byteSize, siblings);
      if (retain) bytes.set(fragment, offset);
      else {
        verified.push(fragment);
        observe.fragments?.(offset + fragment.length);
      }
      offset += ref.byteSize;
    }
    if (!retain) {
      observe.fragments?.(value.valueSize * 2);
      bytes = new Uint8Array(value.valueSize);
      offset = 0;
      for (const fragment of verified) {
        bytes.set(fragment, offset);
        offset += fragment.length;
      }
      verified.length = 0;
      observe.fragments?.(bytes.length);
    }
    const start = performance.now();
    insist(await hashCanonical('value', bytes, subtle, observe.digest) === value.valueDigest, 'Large value digest mismatch');
    digestTimeMs += performance.now() - start;
    const decoded = decode(bytes);
    observe.fragments?.(0);
    insist(object(decoded), 'Invalid large ' + expectedKind);
    return {decoded, fragments};
  }

  async function visit(module, ref, depth, output, siblings) {
    const key = reference(ref);
    insist(!active.has(key), 'Cyclic immutable reference');
    within('depth', depth, 'Immutable index depth exceeded');
    const settings = module === 'settings';
    const kinds = settings ? ['settings', 'large-settings'] : ['index', 'leaf', 'large-row'];
    insist(kinds.includes(ref.kind) && ref.count > 0, 'Unexpected immutable segment type');
    if (ref.kind === 'leaf') {
      insist(ref.byteSize <= leafLimits[module][0] && ref.count <= leafLimits[module][1],
        'Invalid immutable leaf or count');
    }
    if (ref.kind === 'settings') insist(ref.byteSize <= fragmentLimit, 'Invalid settings segment');
    active.add(key);
    try {
      expand(ref.byteSize);
      const value = decode(await get(key, ref.kind, ref.digest, ref.byteSize, siblings));
      insist(object(value) && value.module === module && value.kind === ref.kind, 'Immutable segment type or module mismatch');
      if (ref.kind === 'index') {
        insist(exactKeys(value, ['kind', 'module', 'children']) && Array.isArray(value.children) &&
          value.children.length > 0 && value.children.length <= fanout, 'Invalid immutable index');
        const children = [];
        let count = 0;
        for (const [index, child] of value.children.entries()) {
          const siblings = function* () {
            if (child.kind !== 'leaf') return;
            const remaining = Math.min(allowed.references, budget.references ?? Infinity) - references;
            for (let i = index + 1; i < value.children.length && i - index <= remaining; i++) {
              const next = value.children[i];
              if (next?.kind !== 'leaf' || !digestPattern.test(next.digest) ||
                  !Number.isSafeInteger(next.byteSize) || next.byteSize <= 0 ||
                  next.byteSize > leafLimits[module][0]) break;
              yield {key: 'segment/' + next.digest, size: next.byteSize};
            }
          };
          const node = await visit(module, child, depth + 1, output, siblings);
          if (retain) children.push(node);
          count += node.ref.count;
        }
        insist(count === ref.count, 'Immutable index count mismatch');
        return {ref, children};
      }
      recordCount += ref.count;
      within('records', recordCount, 'Business root record limit exceeded');
      if (ref.kind === 'leaf') {
        insist(exactKeys(value, ['kind', 'module', 'records']) && Array.isArray(value.records) &&
          value.records.length === ref.count && value.records.every(object), 'Invalid immutable leaf or count');
        for (const record of value.records) output.push(record);
        if (!retain) return {ref};
        return {ref, rows: value.records.map(record => {
          const text = canonicalJSON(record);
          return {text, key: typeof record.id === 'string' ? 'id:' + record.id : 'json:' + text};
        })};
      }
      insist(ref.count === 1, 'Invalid singleton segment count');
      let decoded, fragments;
      if (ref.kind === 'settings') {
        insist(exactKeys(value, ['kind', 'module', 'value']) && object(value.value), 'Invalid settings segment');
        decoded = value.value;
      } else {
        insist(exactKeys(value, ['kind', 'module', 'chunks', 'valueDigest', 'valueSize']), 'Invalid fragmented segment');
        ({decoded, fragments} = await loadValue(value, ref.kind));
      }
      output.push(decoded);
      if (!retain) return {ref};
      const text = canonicalJSON(decoded);
      return settings ? {ref, text, fragments} :
        {ref, fragments, rows: [{text, key: typeof decoded.id === 'string' ? 'id:' + decoded.id : 'json:' + text}]};
    } finally { active.delete(key); }
  }

  const rootDigest = rootId.slice(3);
  const root = decode(await get('root/' + rootDigest, 'root', rootDigest));
  const activeModules = object(root.modules) ? Object.keys(root.modules) : [];
  const supportedModules = (allowMedicalRecords === true && exactKeys(root.modules, medicalModules)) ||
    exactKeys(root.modules, modules) || exactKeys(root.modules, legacyModules);
  insist(exactKeys(root, [...Object.keys(rootFormat), 'modules']) &&
    Object.entries(rootFormat).every(([key, value]) => root[key] === value) && supportedModules,
  'Invalid business root format or missing module');
  let declaredRecords = 0;
  for (const module of activeModules) {
    const entry = root.modules[module];
    insist(exactKeys(entry, ['count', 'index']) && Number.isSafeInteger(entry.count) &&
      entry.count >= 0 && entry.count <= allowed.records, 'Invalid module descriptor');
    declaredRecords += entry.count;
    if (!retain) within('records', declaredRecords, 'Business root record limit exceeded');
    const output = [];
    if (entry.count) {
      trees[module] = await visit(module, entry.index, 0, output);
      insist(trees[module].ref.count === entry.count && output.length === entry.count, 'Business module count mismatch');
    } else insist(entry.index === null && module !== 'settings', 'Invalid empty module');
    if (module === 'settings') insist(output.length === 1, 'Expected one settings object');
    source[module] = module === 'settings' ? output[0] : output;
  }
  if (!retain) return source;
  return makeHandle(rootDigest, root, files, trees, undefined, digestTimeMs, source);
}
