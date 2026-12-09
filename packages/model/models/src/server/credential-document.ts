// Document format and YAML AST editing adapted from deepseek-harness
// da0d9842537f4ce472691d53ad9467eaa5a0b0a8, packages/credentials/credentials-local/src/index.ts.
// See LICENSE.dsh in this directory.
import { readFileSync, lstatSync } from 'node:fs';
import { Document, isMap, isScalar, parseDocument, type YAMLError } from 'yaml';
import { writeAtomic } from '@mini-harness/platform/json';
import type { Credential } from '@earendil-works/pi-ai';

type CredentialRef = string;
type CredentialKey = string;
type CredentialRecord =
  | { kind: 'api-key'; key?: string; env?: Record<string, string> }
  | { kind: 'grant'; payload: unknown };

function credentialRef(value: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new Error('Invalid credential reference');
  return value;
}

function parseCredentialKey(value: string) {
  if (!/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(value)) throw new Error('Invalid credential record key');
  return value;
}

function describeYamlError(error: YAMLError): string {
  const at = error.linePos?.[0];
  const where = at === undefined ? '' : ` at line ${String(at.line)}, column ${String(at.col)}`;
  return `${error.code}${where}`;
}

/** The document layout this build reads and writes. */
export const DOCUMENT_VERSION = 1;

/** One parsed credentials document: the two key spaces it stores, keyed as written, plus the top-level keys it does not read. */
export interface CredentialsDocument {
  /** Reference entries, keyed by {@link CredentialRef}. */
  refs: Map<string, string>;
  /** Stored records, keyed by {@link CredentialKey}. */
  records: Map<string, CredentialRecord>;
  /** Top-level keys this build does not read; they stay on disk and resolve nothing. */
  ignoredKeys: string[];
}

/**
 * Parse one credentials document. Inside `refs` and `records` everything is
 * rejected rather than skipped — a key that is not addressable, a wrong-typed
 * value, an unknown record tag or field — because a silently ignored entry
 * reads as "the credential I stored has no effect"; an unversioned root is
 * rejected too. An unknown top-level key is returned in `ignoredKeys` for the
 * caller to report, so a foreign entry another tool wrote does not stop boot.
 * Duplicate keys surface as parser errors. An empty document is an empty store
 * and needs no version.
 * @param text - the document's text.
 * @param filename - absolute path, quoted in errors.
 * @returns the parsed references, records, and ignored top-level keys.
 */
export function parseCredentialsDocument(text: string, filename: string): CredentialsDocument {
  // `prettyErrors` is on only for `linePos`; `error.message` is never used,
  // because the parser quotes the offending source line and in this document
  // that line is a secret. Only the code and position leave this function, and
  // the same rule governs every other diagnostic here — a key name is safe to
  // print, a value is not.
  const document = parseDocument(text, { prettyErrors: true, uniqueKeys: true });
  if (document.errors.length > 0 || document.warnings.length > 0) {
    throw new Error(
      `credentials-local: invalid document at ${filename}: ${[...document.errors, ...document.warnings]
        .map(describeYamlError)
        .join('; ')}`,
    );
  }
  let root: unknown;
  try {
    root = document.toJS() ?? {};
  } catch {
    throw new Error(`credentials-local: invalid document at ${filename}`);
  }
  if (typeof root !== 'object' || root === null || Array.isArray(root)) {
    throw new TypeError(`credentials-local: ${filename} must be a mapping`);
  }
  const fields = root as Record<string, unknown>;
  const keys = Object.keys(fields);
  // An empty (or comment-only) document is the empty store and needs no
  // version: there is nothing in it a later layout could have meant.
  if (keys.length === 0) return { refs: new Map(), records: new Map(), ignoredKeys: [] };
  if (fields['version'] !== DOCUMENT_VERSION) {
    throw new Error(
      `credentials-local: ${filename} has an unsupported document version;` +
        ` this build reads version ${DOCUMENT_VERSION}`,
    );
  }
  return {
    refs: parseRefs(fields['refs'], filename),
    records: parseRecords(fields['records'], filename),
    ignoredKeys: keys.filter((key) => key !== 'version' && key !== 'refs' && key !== 'records'),
  };
}

function parseRefs(section: unknown, filename: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [key, value] of Object.entries(asSection(section, 'refs', filename))) {
    // credentialRef throws on anything that is not a POSIX identifier, which
    // is exactly the constraint a stored reference must satisfy to be
    // addressable through the seam.
    credentialRef(key);
    // The key name is quoted, never the value: a wrong-typed entry is still a
    // secret the user meant to store.
    if (typeof value !== 'string') {
      throw new TypeError(`credentials-local: the value for "${key}" in ${filename} must be a string`);
    }
    if (value.length === 0) {
      throw new Error(
        `credentials-local: the value for "${key}" in ${filename} is empty; remove the key instead`,
      );
    }
    entries.set(key, value);
  }
  return entries;
}

/** Admit a `records` section: `<scope>/<id>` keys over tagged record mappings. */
function parseRecords(section: unknown, filename: string): Map<string, CredentialRecord> {
  const entries = new Map<string, CredentialRecord>();
  for (const [key, value] of Object.entries(asSection(section, 'records', filename))) {
    parseCredentialKey(key);
    entries.set(key, parseRecord(key, value, filename));
  }
  return entries;
}

function asSection(section: unknown, name: string, filename: string): Record<string, unknown> {
  if (section === undefined || section === null) return {};
  if (typeof section !== 'object' || Array.isArray(section)) {
    throw new TypeError(`credentials-local: "${name}" in ${filename} must be a mapping`);
  }
  return section as Record<string, unknown>;
}

/** Admit one record entry, rejecting an unknown tag or field rather than dropping it. */
function parseRecord(key: string, value: unknown, filename: string): CredentialRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`credentials-local: record "${key}" in ${filename} must be a mapping`);
  }
  const fields = value as Record<string, unknown>;
  const kind = fields['kind'];
  if (kind === 'api-key') {
    assertFields(key, fields, ['kind', 'key', 'env'], filename);
    const apiKey = fields['key'];
    if (apiKey !== undefined && (typeof apiKey !== 'string' || apiKey.length === 0)) {
      throw new TypeError(`credentials-local: record "${key}" in ${filename} has a non-string or empty key`);
    }
    const env = parseRecordEnv(key, fields['env'], filename);
    return {
      kind: 'api-key',
      ...(apiKey === undefined ? {} : { key: apiKey }),
      ...(env === undefined ? {} : { env }),
    };
  }
  if (kind === 'grant') {
    assertFields(key, fields, ['kind', 'payload'], filename);
    if (!('payload' in fields)) {
      throw new Error(`credentials-local: record "${key}" in ${filename} has no payload`);
    }
    assertJsonValue(`record "${key}" payload in ${filename}`, fields['payload'], new Set());
    return { kind: 'grant', payload: fields['payload'] };
  }
  if (kind === undefined) throw new Error(`credentials-local: record "${key}" in ${filename} has no kind`);
  throw new Error(`credentials-local: record "${key}" in ${filename} has an unknown kind`);
}

/** Reject a field the tag does not define, so a typo is not silently dropped. */
function assertFields(
  key: string,
  fields: Record<string, unknown>,
  allowed: string[],
  filename: string,
): void {
  for (const field of Object.keys(fields)) {
    if (!allowed.includes(field)) {
      throw new Error(`credentials-local: record "${key}" in ${filename} has unknown field "${field}"`);
    }
  }
}

/** Admit an api-key record's provider environment: POSIX names over non-empty strings. */
function parseRecordEnv(key: string, env: unknown, filename: string): Record<string, string> | undefined {
  if (env === undefined) return undefined;
  if (typeof env !== 'object' || env === null || Array.isArray(env)) {
    throw new TypeError(`credentials-local: record "${key}" in ${filename} has a non-mapping env`);
  }
  const parsed: Record<string, string> = {};
  for (const [name, value] of Object.entries(env as Record<string, unknown>)) {
    credentialRef(name);
    if (typeof value !== 'string' || value.length === 0) {
      throw new TypeError(
        `credentials-local: record "${key}" env "${name}" in ${filename} must be a non-empty string`,
      );
    }
    parsed[name] = value;
  }
  return parsed;
}

/**
 * Reject a payload that cannot survive a JSON round trip, on the way in and on
 * the way out. The seam promises owners their payload comes back exactly as
 * written, and both directions can break that: a document may spell `.inf` or
 * an alias cycle, and an owner may hand over a `Date`, a class instance, or a
 * `bigint` that this document has no faithful spelling for. Neither the value
 * nor any nested value is quoted in a diagnostic.
 * @param where - the subject named in a diagnostic, already free of any value.
 * @param value - the payload or nested value to admit.
 * @param seen - objects on the current path, for cycle detection.
 * @throws TypeError naming `where` when the value cannot round-trip.
 */
function assertJsonValue(where: string, value: unknown, seen: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return;
    throw new TypeError(`credentials-local: ${where} holds a non-finite number`);
  }
  if (typeof value === 'object') {
    if (seen.has(value)) throw new TypeError(`credentials-local: ${where} is cyclic`);
    if (Object.getPrototypeOf(value) === Object.prototype || Array.isArray(value)) {
      seen.add(value);
      for (const nested of Object.values(value)) assertJsonValue(where, nested, seen);
      seen.delete(value);
      return;
    }
  }
  throw new TypeError(`credentials-local: ${where} holds a value JSON cannot represent`);
}

/**
 * The comment-preserving mutable tree one edit renders from. Editing the
 * parsed document rather than rebuilding it keeps comments and the formatting
 * of every untouched entry; an absent document starts a fresh one.
 * @param text - the current document text, `undefined` while the file is absent.
 * @returns the tree to edit, carrying this build's version stamp.
 */
function mutableDocument(text: string | undefined): Document {
  // `text` only ever caches content that parsed successfully, so this re-parse
  // for the mutable comment-preserving tree cannot fail. `intAsBigInt` keeps an
  // integer beyond 2^53 in a foreign top-level entry exact when re-serialized.
  const document = text === undefined ? new Document({}) : parseDocument(text, { intAsBigInt: true });
  // Stamped on every edit so a document this provider creates is readable by
  // the same parser that admitted the one it edits; an existing stamp is
  // rewritten to the identical value.
  document.setIn(['version'], DOCUMENT_VERSION);
  return document;
}

export function renderRef(text: string | undefined, ref: CredentialRef, value: string | undefined): string {
  const document = mutableDocument(text);
  if (value === undefined) deleteSectionEntry(document, 'refs', ref);
  else document.setIn(['refs', ref], value);
  return document.toString();
}

/**
 * Render the next document text with one record written or deleted. The record
 * node is replaced wholesale rather than edited field by field: records are
 * machine-written, so there is no hand formatting inside one to preserve.
 * @param text - the current document text, `undefined` while the file is absent.
 * @param key - the record to write.
 * @param record - the new record, or `undefined` to delete it.
 * @returns the text to persist.
 */
export function renderRecord(
  text: string | undefined,
  key: CredentialKey,
  record: CredentialRecord | undefined,
): string {
  const document = mutableDocument(text);
  if (record === undefined) deleteSectionEntry(document, 'records', key);
  else document.setIn(['records', key], record);
  return document.toString();
}

/**
 * Remove one entry from a section, taking its annotation with it. A comment
 * block written above a section's first entry annotates that entry, but the
 * parser attaches it to the section's map rather than to the pair — leaving it
 * behind would move it onto whichever entry became first, which reads as an
 * annotation of a credential nobody wrote it for.
 * @param document - the mutable tree being edited.
 * @param section - the section holding the entry.
 * @param key - the entry to remove.
 */
function deleteSectionEntry(document: Document, section: 'refs' | 'records', key: string): void {
  const map: unknown = document.get(section, true);
  /* v8 ignore next -- both callers render a delete only for an entry they just
     found in the parsed snapshot, so the section it lives in is always a map;
     the guard is what narrows `get`'s `unknown`. */
  if (isMap(map)) {
    const first = map.items[0];
    /* v8 ignore next -- a map that holds the entry has a first item, and the
       parser admits only scalar keys, so only the identity test can be false. */
    if (first !== undefined && isScalar(first.key) && first.key.value === key) {
      map.commentBefore = null;
    }
  }
  document.deleteIn([section, key]);
}

const prefix = 'llm-pi-ai/';

function toPiCredential(record: CredentialRecord): Credential {
  if (record.kind === 'grant') return record.payload as Credential;
  return {
    type: 'api_key',
    ...(record.key === undefined ? {} : { key: record.key }),
    ...(record.env === undefined ? {} : { env: { ...record.env } }),
  };
}

function toRecord(credential: Credential): CredentialRecord {
  if (credential.type === 'api_key') {
    return {
      kind: 'api-key',
      ...(credential.key === undefined ? {} : { key: credential.key }),
      ...(credential.env === undefined ? {} : { env: { ...credential.env } }),
    };
  }
  return { kind: 'grant', payload: JSON.parse(JSON.stringify(credential)) };
}

/** The credential document is separate from the declarative Profile. */
export class CredentialDocument {
  private snapshot: CredentialsDocument;

  constructor(private readonly filename: string) {
    this.snapshot = this.load().data;
  }

  private load() {
    const info = lstatSync(this.filename, { throwIfNoEntry: false });
    if (!info) return { text: undefined, data: parseCredentialsDocument('', this.filename) };
    if (!info.isFile() || info.nlink !== 1 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
      throw new Error('Credential document must be an owner-only regular file: ' + this.filename);
    const text = readFileSync(this.filename, 'utf8');
    return { text, data: parseCredentialsDocument(text, this.filename) };
  }

  reload() {
    this.snapshot = this.load().data;
  }

  resolve(ref: string) {
    return this.snapshot.refs.get(ref) ?? process.env[ref];
  }

  values(): Record<string, Credential> {
    return Object.fromEntries(
      [...this.snapshot.records].flatMap(([key, record]) =>
        key.startsWith(prefix) ? [[key.slice(prefix.length), toPiCredential(record)]] : [],
      ),
    );
  }

  write(id: string, credential: Credential | null) {
    const key = parseCredentialKey(prefix + id);
    const { text, data: previous } = this.load();
    if (credential === null && !previous.records.has(key)) {
      this.snapshot = previous;
      return;
    }
    const next = renderRecord(text, key, credential === null ? undefined : toRecord(credential));
    const data = parseCredentialsDocument(next, this.filename);
    writeAtomic(this.filename, next);
    this.snapshot = data;
  }
}
