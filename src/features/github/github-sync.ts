import type { Database, Asset, Category, SkillPackage, PackageFile, GitHubSource, SyncValue, SyncRecords, SyncDocument, SyncConfig, SyncSettings, LockOptions, EncryptedVault } from '../../core/types.js';
import { applyDatabaseChange, loadDatabase, isReadOnlyDatabase, CATEGORY_SCOPES, ASSET_TYPES, parseSkillMetadata, withDatabaseWriteLock, encryptSecretText, decryptSecretText, verifyPrivacyPassword } from '../../core/store.js';
import { getPackage, putPackage, deletePackage, assertPackageLimits } from '../../platform/package-store.js';
import { cleanupPackageCandidates } from '../skills/package-lifecycle.js';
import { restrictLocalStorage } from './github-auth.js';
import { parsePromptTemplate } from '../../core/prompt-template.js';

interface SyncOptions extends LockOptions { storage?: chrome.storage.LocalStorageArea; session?: chrome.storage.SessionStorageArea | null; fetchImpl?: typeof fetch; readPackage?: typeof getPackage; writePackage?: typeof putPackage; removePackage?: typeof deletePackage }


export const SYNC_CONFIG_KEY = 'futurecontext.github-sync';
export const SYNC_STATUS_KEY = 'futurecontext.github-sync-status';
export const PRIVATE_SYNC_SESSION_KEY = 'futurecontext.private-sync-session';
export const SYNC_FORMAT = 'futurecontext.library-sync';
export const SYNC_PATH = '.futurecontext/library.json';
const SYNC_LIMIT = 15 * 1024 * 1024;
const VAULT_ALGORITHM = 'AES-GCM/PBKDF2-SHA-256';
export const SYNC_ALARM = 'futurecontext.library-sync';
export const SYNC_DEBOUNCE_ALARM = 'futurecontext.library-sync-change';
const clone = <T>(value: T): T => structuredClone(value);
const canonical = (value) => { if (Array.isArray(value)) return value.map(canonical); if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])); return value; };
const same = (a, b) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
const string = (v, max = 10000000) => typeof v === 'string' && v.length <= max;
const validId = (v) => string(v, 256) && /^[\w.-]+$/.test(v);
const keys = (v, allowed) => Object.keys(v).every((key) => allowed.includes(key));
const pick = (v, fields) => Object.fromEntries(fields.filter((key) => v[key] !== undefined).map((key) => [key, clone(v[key])]));
const ASSET_FIELDS = ['id', 'type', 'privacy', 'title', 'content', 'categoryId', 'skillDescription', 'titleSource', 'categorySource', 'createdAt', 'updatedAt', 'pinned', 'templateEnabled'];
const PRIVATE_ASSET_FIELDS = ['id', 'type', 'privacy', 'title', 'content', 'createdAt', 'updatedAt', 'templateEnabled'];
const CATEGORY_FIELDS = ['id', 'scope', 'name', 'createdBy'];
const SOURCE_FIELDS = ['repository', 'directory', 'commit', 'ref', 'url', 'owner', 'repo', 'branch', 'defaultBranch'];
const FILE_FIELDS = ['path', 'size', 'encoding', 'content', 'contentType'];

function cleanPackage(record: SkillPackage) {
  if (!record) throw new Error('Skill 辅助文件缺失，请恢复文件包后重试同步。');
  return { files: record.files.map((file) => pick(file, FILE_FIELDS) as PackageFile) };
}
export async function libraryRecords(database: Database, readPackage = getPackage) {
  const records: SyncRecords = {};
  for (const category of database.categories) if (CATEGORY_SCOPES.includes(category.scope)) records[`category:${category.id}`] = { value: pick(category, CATEGORY_FIELDS) as SyncValue };
  for (const asset of database.assets) {
    if (asset.privacy !== 'normal' || !ASSET_TYPES.includes(asset.type)) continue;
    const value: SyncValue = pick(asset, ASSET_FIELDS) as SyncValue;
    if (asset.skillPackage?.packageId && asset.type === 'skill') {
      value.package = { ...cleanPackage(await readPackage(asset.skillPackage.packageId)), source: pick(asset.skillPackage.source ?? {}, SOURCE_FIELDS) as GitHubSource };
    }
    records[`asset:${asset.id}`] = { value };
  }
  return records;
}
function defaultSessionStorage(): chrome.storage.SessionStorageArea | null {
  return typeof chrome !== 'undefined' ? (chrome.storage?.session ?? null) : null;
}
export async function readPrivateSyncPassword(session = defaultSessionStorage()): Promise<string | null> {
  if (!session) return null;
  const stored = (await session.get(PRIVATE_SYNC_SESSION_KEY))[PRIVATE_SYNC_SESSION_KEY] as { password?: string } | undefined;
  return typeof stored?.password === 'string' && stored.password.length >= 6 ? stored.password : null;
}
export async function unlockPrivateSyncSession(password: string, { storage = chrome.storage.local, session = defaultSessionStorage() } = {}) {
  const database = await loadDatabase(storage);
  if (!await verifyPrivacyPassword(database, password)) throw new Error('隐私锁密码不正确。');
  if (!session) return { unlocked: false };
  await session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
  await session.set({ [PRIVATE_SYNC_SESSION_KEY]: { password: String(password), unlockedAt: Date.now() } });
  return { unlocked: true };
}
export async function clearPrivateSyncSession(session = defaultSessionStorage()) {
  if (session) await session.remove(PRIVATE_SYNC_SESSION_KEY);
  return { unlocked: false };
}
export function privateLibraryRecords(database: Database): SyncRecords {
  const records: SyncRecords = {};
  for (const asset of database.assets) {
    if (asset.privacy !== 'private' || asset.type !== 'aigc') continue;
    records[`asset:${asset.id}`] = { value: pick(asset, PRIVATE_ASSET_FIELDS) as SyncValue };
  }
  return records;
}
function invalid() { throw new Error('远端同步文件格式无效，未修改本地资料库。'); }
function validateEncryptedVault(vault: EncryptedVault) {
  if (!vault || typeof vault !== 'object' || Array.isArray(vault) || !keys(vault, ['algorithm', 'salt', 'iv', 'ciphertext'])) invalid();
  if (vault.algorithm !== VAULT_ALGORITHM) invalid();
  if (!string(vault.salt, 64) || !string(vault.iv, 64) || !string(vault.ciphertext, Math.ceil(SYNC_LIMIT * 1.5))) invalid();
  if (!vault.salt || !vault.iv || !vault.ciphertext) invalid();
  for (const part of [vault.salt, vault.iv, vault.ciphertext]) if (!/^[A-Za-z0-9+/=]+$/.test(part)) invalid();
}
function validatePrivatePayload(input: { version?: number; records?: SyncRecords }): SyncRecords {
  if (!input || input.version !== 1 || !keys(input, ['version', 'records']) || !input.records || typeof input.records !== 'object' || Array.isArray(input.records) || Object.keys(input.records).length > 10000) invalid();
  const records = clone(input.records);
  for (const [key, record] of Object.entries(records)) {
    const match = key.match(/^asset:([\w.-]{1,256})$/);
    if (!match || !record || !keys(record, ['value', 'deleted']) || (record.deleted !== true && !record.value) || (record.deleted && record.value)) invalid();
    if (record.deleted === true) continue;
    const v = record.value;
    if (!validId(v.id) || v.id !== match[1] || !keys(v, PRIVATE_ASSET_FIELDS) || v.type !== 'aigc' || v.privacy !== 'private') invalid();
    if (!string(v.title ?? '', 100000) || !string(v.content) || !v.content.trim()) invalid();
    for (const field of ['createdAt', 'updatedAt']) if (!Number.isFinite(v[field]) || v[field] < 0) invalid();
    if (v.templateEnabled !== undefined && typeof v.templateEnabled !== 'boolean') invalid();
    if (v.templateEnabled) { try { parsePromptTemplate(v.content); } catch { invalid(); } }
  }
  return records;
}
export async function encryptPrivateRecords(password: string, records: SyncRecords): Promise<EncryptedVault> {
  return encryptSecretText(password, JSON.stringify({ version: 1, records }));
}
export async function decryptPrivateRecords(password: string, vault: EncryptedVault): Promise<SyncRecords> {
  let plaintext: string;
  try { plaintext = await decryptSecretText(password, vault); }
  catch { throw new Error('私密库同步解密失败，请确认各设备的私密库密码一致。'); }
  let parsed: { version?: number; records?: SyncRecords };
  try { parsed = JSON.parse(plaintext); }
  catch { invalid(); }
  return validatePrivatePayload(parsed);
}
export function validateSyncDocument(input: SyncDocument): SyncDocument {
  if (!input || input.format !== SYNC_FORMAT || input.version !== 1 || !keys(input, ['format', 'version', 'records', 'privateVault']) || !input.records || typeof input.records !== 'object' || Array.isArray(input.records) || Object.keys(input.records).length > 20000) invalid();
  const document = clone(input);
  if (document.privateVault !== undefined) validateEncryptedVault(document.privateVault);
  for (const [key, record] of Object.entries(document.records)) {
    const match = key.match(/^(asset|category):([\w.-]{1,256})$/);
    if (!match || !record || !keys(record, ['value', 'deleted', 'withdrawn']) || (record.deleted !== true && !record.value) || (record.deleted && record.value)) invalid();
    if (record.deleted !== undefined && record.deleted !== true) invalid();
    if (record.withdrawn !== undefined && (record.withdrawn !== true || record.deleted !== true || match[1] !== 'asset')) invalid();
    if (record.deleted === true) continue;
    const v = record.value;
    if (!validId(v.id) || v.id !== match[2]) invalid();
    if (match[1] === 'category') {
      if (v.createdBy !== undefined && !['human', 'ai', 'proposal'].includes(v.createdBy)) invalid();
      if (!keys(v, CATEGORY_FIELDS) || !CATEGORY_SCOPES.includes(v.scope) || !string(v.name, 40) || !v.name.trim()) invalid();
    } else {
      if (!keys(v, [...ASSET_FIELDS, 'package']) || !ASSET_TYPES.includes(v.type) || v.privacy !== 'normal' || !string(v.title, 100000) || !string(v.content) || !v.content.trim() || (v.categoryId != null && !validId(v.categoryId))) invalid();
      for (const field of ['createdAt', 'updatedAt']) if (!Number.isFinite(v[field]) || v[field] < 0) invalid();
      if (v.skillDescription != null && !string(v.skillDescription, 100000)) invalid();
      if (v.titleSource != null && !['manual', 'none', 'ai'].includes(v.titleSource)) invalid();
      if (v.categorySource != null && !['manual', 'none', 'ai', 'proposal'].includes(v.categorySource)) invalid();
      if (v.pinned !== undefined && typeof v.pinned !== 'boolean') invalid();
      if (v.templateEnabled !== undefined && typeof v.templateEnabled !== 'boolean') invalid();
      if (v.templateEnabled) {
        if (!['generic', 'aigc', 'command'].includes(v.type)) invalid();
        try { parsePromptTemplate(v.content); } catch { invalid(); }
      }
      if (v.type === 'skill') { try { parseSkillMetadata(v.content); } catch { invalid(); } }
      if (v.package) {
        if (v.type !== 'skill' || !keys(v.package, ['files', 'source']) || !Array.isArray(v.package.files) || v.package.files.length > 2000 || !v.package.source || !keys(v.package.source, SOURCE_FIELDS)) invalid();
        if (Object.values(v.package.source).some((value) => !string(value, 2048))) invalid();
        const source = v.package.source;
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repository ?? '') || !string(source.directory, 1024) || !/^[a-fA-F0-9]{40}$/.test(source.commit ?? '') || !string(source.defaultBranch, 256) || !source.defaultBranch) invalid();
        const paths = new Set();
        for (const file of v.package.files) {
          if (!keys(file, FILE_FIELDS) || !string(file.path, 1024) || !file.path || file.path.startsWith('/') || file.path.includes('\\') || file.path.split('/').some((part) => !part || part === '.' || part === '..') || paths.has(file.path) || file.encoding !== 'base64' || !string(file.content) || !/^[A-Za-z0-9+/=\s]*$/.test(file.content) || !Number.isFinite(file.size) || file.size < 0) invalid();
          if (file.contentType !== undefined && !['text/plain', 'application/octet-stream'].includes(file.contentType)) invalid();
          paths.add(file.path);
          const bytes = decodeBytes(file.content).length;
          if (bytes !== file.size) invalid();
        }
        const skillFile = v.package.files.find((file) => file.path === 'SKILL.md');
        if (!skillFile || decode(skillFile.content).replace(/^\uFEFF/, '') !== v.content.replace(/^\uFEFF/, '')) invalid();
        try { assertPackageLimits(v.package.files); } catch { invalid(); }
      }
    }
  }
  return document;
}
function encode(text) { const bytes = new TextEncoder().encode(text); let result = ''; for (let i = 0; i < bytes.length; i += 32768) result += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(result); }
function decodeBytes(text) { return Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0)); }
function decode(text) { return new TextDecoder('utf-8', { fatal: true }).decode(decodeBytes(text)); }
function conflictId(id, record) { let a = 2166136261; let b = 5381; for (const c of JSON.stringify(canonical(record))) { a = Math.imul(a ^ c.charCodeAt(0), 16777619); b = Math.imul(b, 33) ^ c.charCodeAt(0); } return `${id.slice(0, 210)}.conflict-${(a >>> 0).toString(16)}-${(b >>> 0).toString(16)}`; }
export function mergeLibrary(local: SyncRecords, remote: SyncRecords, base: SyncRecords = {}, privateIds: string[] = []) {
  const records: SyncRecords = {}; const privateConflicts = []; let conflicts = 0;
  const withdrawn = new Set([...privateIds, ...Object.entries(remote).filter(([, r]) => r.withdrawn).map(([key]) => key.slice(6)), ...Object.entries(base).filter(([, r]) => r.withdrawn).map(([key]) => key.slice(6))]);
  const blocked = (key) => key.startsWith('asset:') && [...withdrawn].some((id) => key === `asset:${id}` || key.startsWith(`asset:${id}.conflict-`));
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[key] ?? (base[key] ? { deleted: true } : undefined);
    const r = remote[key]; const b = base[key];
    if (blocked(key)) {
      records[key] = { deleted: true, withdrawn: true };
      if (l?.value && !privateIds.includes(l.value.id) && !same(l, b)) { privateConflicts.push(clone(l.value)); conflicts += 1; }
      continue;
    }
    if (same(l, r) || same(r, b)) records[key] = clone(l ?? r);
    else if (same(l, b)) records[key] = clone(r ?? l);
    else if (!l) records[key] = clone(r);
    else if (!r) records[key] = clone(l);
    else {
      records[key] = clone(r.deleted ? r : l); conflicts += 1;
      if (r.deleted && l.value) {
        const id = conflictId(l.value.id, l); const copy = clone(l); copy.value.id = id;
        if (key.startsWith('asset:') && ['generic', 'command'].includes(copy.value.type)) copy.value.title = `${copy.value.title.slice(0, 99985)}（同步冲突）`;
        if (key.startsWith('category:')) copy.value.name = `${copy.value.name.slice(0, 29)}（同步冲突）`;
        records[`${key.split(':')[0]}:${id}`] = copy;
      }
      if (r.value) {
        const id = conflictId(r.value.id, r); const copy = clone(r);
        copy.value.id = id;
        if (key.startsWith('asset:') && ['generic', 'command'].includes(copy.value.type)) copy.value.title = `${copy.value.title.slice(0, 99985)}（同步冲突）`;
        if (key.startsWith('category:')) copy.value.name = `${copy.value.name.slice(0, 29)}（同步冲突）`;
        records[`${key.split(':')[0]}:${id}`] = copy;
      }
    }
  }
  // Remote versions of assets follow the preserved remote category version.
  for (const [key, remoteCategory] of Object.entries(remote)) {
    if (!key.startsWith('category:') || !remoteCategory.value || !local[key]?.value || same(local[key], remoteCategory) || same(local[key], base[key]) || same(remoteCategory, base[key])) continue;
    const copiedId = conflictId(remoteCategory.value.id, remoteCategory);
    for (const record of Object.values(records)) if (record.value?.categoryId === remoteCategory.value.id) {
      const remoteAsset = remote[`asset:${record.value.id}`];
      if (same(record, remoteAsset) || record.value.id.includes('.conflict-')) record.value.categoryId = copiedId;
    }
  }
  return { records: Object.fromEntries(Object.entries(records).filter(([, value]) => value)), conflicts, privateConflicts };
}
export function applyLibrary(database: Database, records: SyncRecords, privateConflicts: SyncValue[] = []) {
  const next = clone(database);
  const privateIds = database.assets.filter((a) => a.privacy === 'private').map((a) => a.id);
  for (const [key, record] of Object.entries(records)) {
    const [kind, id] = key.split(':');
    if (kind === 'asset' && privateIds.some((v) => id === v || id.startsWith(`${v}.conflict-`))) continue;
    const list: (Asset | Category)[] = kind === 'asset' ? next.assets : next.categories;
    const index = list.findIndex((v) => v.id === id);
    if (record.withdrawn) next.syncWithdrawals = [...new Set([...(next.syncWithdrawals ?? []), id])];
    if (record.deleted) { if (index >= 0) list.splice(index, 1); continue; }
    let value = clone(record.value);
    if (kind === 'asset') {
      const { package: pkg, ...asset } = value; value = { ...asset, useCount: (list[index] as Asset)?.useCount ?? 0, lastUsedAt: (list[index] as Asset)?.lastUsedAt ?? null, skillDelivery: (list[index] as Asset)?.skillDelivery };
      if (pkg) value.skillPackage = { packageId: packageIdFor(record.value), source: pkg.source, fileCount: pkg.files.length, totalSize: pkg.files.reduce((s, f) => s + f.size, 0) };
    } else value.createdAt = list[index]?.createdAt ?? 0;
    if (index >= 0) list[index] = value as Asset | Category; else list.push(value as Asset | Category);
  }
  for (const value of privateConflicts) {
    const id = conflictId(value.id, { privateConflict: value });
    if (value.type === 'aigc' && !next.assets.some((a) => a.id === id)) next.assets.push({ ...value, id, privacy: 'private', categoryId: null, pinned: false } as Asset);
  }
  for (const asset of next.assets) if (asset.privacy === 'normal' && asset.categoryId && !next.categories.some((c) => c.id === asset.categoryId && c.scope === (asset.type === 'aigc' ? 'aigc-normal' : asset.type))) asset.categoryId = null;
  return next;
}
export function mergePrivateLibrary(local: SyncRecords, remote: SyncRecords, base: SyncRecords = {}) {
  const records: SyncRecords = {}; let conflicts = 0;
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[key] ?? (base[key] ? { deleted: true as const } : undefined);
    const r = remote[key]; const b = base[key];
    if (same(l, r) || same(r, b)) records[key] = clone(l ?? r);
    else if (same(l, b)) records[key] = clone(r ?? l);
    else if (!l) records[key] = clone(r);
    else if (!r) records[key] = clone(l);
    else {
      records[key] = clone(r.deleted ? r : l); conflicts += 1;
      if (r.deleted && l.value) {
        const id = conflictId(l.value.id, l); const copy = clone(l); copy.value.id = id;
        records[`asset:${id}`] = copy;
      }
      if (r.value) {
        const id = conflictId(r.value.id, r); const copy = clone(r); copy.value.id = id;
        records[`asset:${id}`] = copy;
      }
    }
  }
  return { records: Object.fromEntries(Object.entries(records).filter(([, value]) => value)), conflicts };
}
export function applyPrivateLibrary(database: Database, records: SyncRecords) {
  const next = clone(database);
  for (const [key, record] of Object.entries(records)) {
    const id = key.slice(6);
    const index = next.assets.findIndex((asset) => asset.id === id);
    if (record.deleted) {
      if (index >= 0 && next.assets[index].privacy === 'private') next.assets.splice(index, 1);
      continue;
    }
    if (index >= 0 && next.assets[index].privacy !== 'private') continue;
    const existing = index >= 0 ? next.assets[index] : null;
    const value: Asset = { ...clone(record.value), title: record.value.title ?? '', categoryId: null, pinned: false, useCount: existing?.useCount ?? 0, lastUsedAt: existing?.lastUsedAt ?? null } as Asset;
    if (index >= 0) next.assets[index] = value; else next.assets.push(value);
  }
  return next;
}
function packageIdFor(asset) { return `sync-${conflictId(asset.id, asset.package)}`; }
export function removeSyncConfiguration(storage = chrome.storage.local, options = {}) {
  cancellation?.abort();
  return withDatabaseWriteLock(storage, async () => { await storage.remove(SYNC_CONFIG_KEY); await clearPrivateSyncSession(); await storage.set({ [SYNC_STATUS_KEY]: { state: 'idle', message: '同步设置与 Token 已移除' } }); return syncSettings(storage); }, options);
}
let active;
let cancellation;
export async function syncSettings(storage = chrome.storage.local, session = defaultSessionStorage()): Promise<SyncSettings> {
  const values = await storage.get([SYNC_CONFIG_KEY, SYNC_STATUS_KEY]); const config = (values[SYNC_CONFIG_KEY] ?? {}) as Partial<SyncConfig>;
  return { repository: config.repository ?? '', enabled: config.enabled === true, automatic: config.automatic !== false, includePrivate: config.includePrivate === true, privateUnlocked: Boolean(await readPrivateSyncPassword(session)), configured: Boolean(config.token), status: values[SYNC_STATUS_KEY] as SyncSettings['status'] ?? { state: 'idle', message: '尚未同步' } };
}
export function configureSync(input, storage = chrome.storage.local, options = {}) {
  cancellation?.abort();
  return withDatabaseWriteLock(storage, () => configureSyncUnlocked(input, storage), options);
}
function isWorkerUrl(value: string) { return /^https:\/\//i.test(value); }
function normalizeSyncTarget(raw: unknown) {
  const trimmed = String(raw ?? '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/+$/, '');
  if (isWorkerUrl(trimmed)) {
    let parsed: URL;
    try { parsed = new URL(trimmed); } catch { throw new Error('请输入有效的 https:// 同步地址或 owner/repo 格式的已有私有仓库。'); }
    if (parsed.protocol !== 'https:' || !parsed.hostname) throw new Error('同步地址必须使用 https://。');
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '').replace(/\/sync$/i, '')}`;
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) throw new Error('请输入 owner/repo 格式的已有私有仓库，或 https:// 同步地址。');
  return trimmed;
}
async function configureSyncUnlocked(input, storage) {
  cancellation?.abort();
  await restrictLocalStorage(storage);
  const stored = (await storage.get(SYNC_CONFIG_KEY))[SYNC_CONFIG_KEY] as SyncConfig ?? {} as Partial<SyncConfig>;
  const repository = normalizeSyncTarget(input.repository);
  const token = String(input.token || stored.token || '').trim();
  const validToken = isWorkerUrl(repository) ? /^\S{6,512}$/.test(token) : /^[A-Za-z0-9_]{1,512}$/.test(token);
  if (!validToken) throw new Error(isWorkerUrl(repository) ? '请输入至少 6 位的同步口令。' : '请输入专用 GitHub Token。');
  await storage.set({ [SYNC_CONFIG_KEY]: { repository, token, enabled: input.enabled === true, automatic: input.automatic !== false, includePrivate: input.includePrivate === true, generation: crypto.randomUUID() }, [SYNC_STATUS_KEY]: { state: 'idle', message: input.enabled ? '已保存，等待同步' : '同步已关闭' } });
  return syncSettings(storage);
}
export function runLibrarySync(options: SyncOptions = {}) {
  if (active) return active;
  active = performSync(options).finally(() => { active = null; }); return active;
}
async function performSync({ storage = chrome.storage.local, session = defaultSessionStorage(), fetchImpl = fetch, readPackage = getPackage, writePackage = putPackage, removePackage = deletePackage, locks }: SyncOptions = {}) {
  const config = (await storage.get(SYNC_CONFIG_KEY))[SYNC_CONFIG_KEY] as SyncConfig;
  if (!config?.enabled) return syncSettings(storage);
  cancellation = new AbortController(); const signal = cancellation.signal;
  const packageCandidates = new Set<string>();
  const assertCurrent = async () => { const latest = (await storage.get(SYNC_CONFIG_KEY))[SYNC_CONFIG_KEY] as SyncConfig; if (signal.aborted || !same(config, latest)) throw new Error('同步设置已变更，本次同步已取消。'); };
  const status = async (state, message, extra = {}) => { await assertCurrent(); await storage.set({ [SYNC_STATUS_KEY]: { state, message, ...extra } }); };
  const workerMode = isWorkerUrl(config.repository);
  const request = async (path: string, options: RequestInit = {}) => {
    await assertCurrent();
    const timer = setTimeout(() => cancellation?.abort(), 8000);
    try {
      const url = workerMode ? `${config.repository}${path}` : `https://api.github.com/repos/${config.repository}${path}`;
      const headers = workerMode
        ? { Authorization: `Bearer ${config.token}`, ...options.headers }
        : { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${config.token}`, ...options.headers };
      const response = await fetchImpl(url, { ...options, signal, redirect: 'error', headers });
      if (!response.ok) {
        const message = workerMode
          ? (response.status === 401 ? '同步口令不正确，请检查设置。' : `云同步失败（${response.status}），请检查同步地址与网络。`)
          : `GitHub 同步失败（${response.status}）。请检查网络、私有仓库和 Token 的 Contents 读写权限。`;
        const error = new Error(message) as Error & { status: number };
        error.status = response.status;
        throw error;
      }
      return await response.json();
    } finally { clearTimeout(timer); }
  };
  try {
    await status('syncing', '正在同步…');
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let remote: SyncDocument = { format: SYNC_FORMAT, version: 1, records: {} }; let sha;
      if (workerMode) {
        let data;
        try { data = await request('/sync'); } catch (error) { if (error.status !== 404) throw error; }
        if (data) {
          sha = data.etag;
          if (!string(sha, 128) || !/^[A-Za-z0-9._-]+$/.test(sha)) invalid();
          remote = validateSyncDocument(data.document);
        }
      } else {
        const repository = await request('');
        if (repository.private !== true || repository.owner?.type !== 'User') throw new Error('同步仅支持个人已有的私有仓库，未上传任何资料。');
        let file;
        try { file = await request(`/contents/${SYNC_PATH}`); } catch (error) { if (error.status !== 404) throw error; }
        if (file) {
          sha = file.sha;
          if (!string(sha, 128) || !/^[A-Za-z0-9]+$/.test(sha) || !Number.isFinite(file.size) || file.size < 0) invalid();
          if (file.size > SYNC_LIMIT) throw new Error('同步文件超过 15 MiB，请缩减资料库后重试。');
          const blob = file.content ? file : await request(`/git/blobs/${sha}`);
          if (!string(blob.content, Math.ceil(SYNC_LIMIT * 1.5))) invalid();
          const decoded = decode(blob.content);
          if (new TextEncoder().encode(decoded).length > SYNC_LIMIT) throw new Error('同步文件超过 15 MiB，请缩减资料库后重试。');
          remote = validateSyncDocument(JSON.parse(decoded));
        }
      }
      const database = await loadDatabase(storage);
      if (isReadOnlyDatabase(database)) throw new Error('资料库为只读，未进行同步。');
      const local = await libraryRecords(database, readPackage);
      const base = database.syncLedger?.repository === config.repository ? database.syncLedger.records : {};
      const merged = mergeLibrary(local, remote.records, base, [...(database.syncWithdrawals ?? []), ...database.assets.filter((a) => a.privacy === 'private').map((a) => a.id)]);
      const privatePassword = config.includePrivate ? await readPrivateSyncPassword(session) : null;
      const localPrivate = privateLibraryRecords(database);
      let mergedPrivate: { records: SyncRecords; conflicts: number } | null = null;
      let nextPrivateVault: EncryptedVault | undefined = remote.privateVault;
      if (config.includePrivate && privatePassword) {
        const remotePrivate = remote.privateVault ? await decryptPrivateRecords(privatePassword, remote.privateVault) : {};
        const basePrivate = database.syncLedger?.repository === config.repository ? (database.syncLedger.privateRecords ?? {}) : {};
        mergedPrivate = mergePrivateLibrary(localPrivate, remotePrivate, basePrivate);
        if (remote.privateVault && same(remotePrivate, mergedPrivate.records)) {
          nextPrivateVault = remote.privateVault;
        } else if (Object.keys(mergedPrivate.records).length > 0 || remote.privateVault) {
          nextPrivateVault = await encryptPrivateRecords(privatePassword, mergedPrivate.records);
        } else {
          nextPrivateVault = undefined;
        }
      }
      const privatePendingUnlock = Boolean(config.includePrivate && !privatePassword && (remote.privateVault || Object.keys(localPrivate).length > 0));
      const document = validateSyncDocument({ format: SYNC_FORMAT, version: 1, records: merged.records, ...(nextPrivateVault ? { privateVault: nextPrivateVault } : {}) });
      const payload = JSON.stringify(document);
      if (new TextEncoder().encode(payload).length > SYNC_LIMIT) throw new Error('同步文件超过 15 MiB（含 Skill 文件），本地保存仍可使用。');
      const needsUpload = !same(remote.records, merged.records) || !same(remote.privateVault ?? null, nextPrivateVault ?? null);
      try {
        await withDatabaseWriteLock(storage, async () => {
        // Recheck privacy immediately before each upload; retain ordinary Git history.
        const latestBeforeUpload = await loadDatabase(storage);
        if (latestBeforeUpload.revision !== database.revision) { const error = new Error('资料库正在编辑，请稍后重试同步。') as Error & {status: number}; error.status = 409; throw error; }
        if (workerMode) {
          if (needsUpload) await request('/sync', { method: 'PUT', body: JSON.stringify({ document, expectedEtag: sha ?? null }), headers: { 'Content-Type': 'application/json' } });
        } else {
          const verified = await request('');
          if (verified.private !== true || verified.owner?.type !== 'User') throw new Error('仓库已不是个人私有仓库，已停止上传。');
          if (needsUpload) await request(`/contents/${SYNC_PATH}`, { method: 'PUT', body: JSON.stringify({ message: 'Sync FutureContext normal library', content: encode(payload), ...(sha ? { sha } : {}) }), headers: { 'Content-Type': 'application/json' } });
        }
        }, { locks });
      } catch (error) { if ([409, 422].includes(error.status) && attempt < 2) continue; throw error; }
      await assertCurrent();
      let finalConflicts = merged.conflicts + (mergedPrivate?.conflicts ?? 0); let privateConflictCount = merged.privateConflicts.length;
      const saved = await applyDatabaseChange(async (latest) => {
        await assertCurrent();
        for (const asset of latest.assets) if (asset.skillPackage?.packageId) packageCandidates.add(asset.skillPackage.packageId);
        const current = await libraryRecords(latest, readPackage);
        const pulled = mergeLibrary(current, merged.records, local, [...(latest.syncWithdrawals ?? []), ...latest.assets.filter((a) => a.privacy === 'private').map((a) => a.id)]);
        finalConflicts += pulled.conflicts; privateConflictCount += pulled.privateConflicts.length;
        for (const record of Object.values(pulled.records)) if (record.value?.package) {
          const asset = record.value;
          if (latest.assets.some((item) => item.skillPackage?.packageId === packageIdFor(asset))) continue;
          packageCandidates.add(packageIdFor(asset));
          await writePackage({ id: packageIdFor(asset), files: asset.package.files, source: asset.package.source });
        }
        await assertCurrent();
        let next = applyLibrary(latest, pulled.records, [...merged.privateConflicts, ...pulled.privateConflicts]);
        let nextPrivateLedger = latest.syncLedger?.repository === config.repository ? latest.syncLedger.privateRecords : undefined;
        if (mergedPrivate) {
          const pulledPrivate = mergePrivateLibrary(privateLibraryRecords(latest), mergedPrivate.records, localPrivate);
          finalConflicts += pulledPrivate.conflicts;
          next = applyPrivateLibrary(next, pulledPrivate.records);
          nextPrivateLedger = mergedPrivate.records;
        }
        next.syncLedger = { repository: config.repository, records: merged.records, ...(nextPrivateLedger ? { privateRecords: nextPrivateLedger } : {}) };
        return same(next, latest) ? null : next;
      }, storage, { locks });
      if (!saved) throw new Error('资料库为只读，未应用远端资料。');
      const baseMessage = privateConflictCount ? '同步完成，撤回条目的离线编辑已保留到本机私密库' : finalConflicts ? `同步完成，已保留 ${finalConflicts} 项冲突副本` : '同步完成';
      await status('success', privatePendingUnlock ? `${baseMessage}（私密库待解锁同步）` : baseMessage, { lastSyncedAt: Date.now(), conflicts: finalConflicts });
      return syncSettings(storage, session);
    }
  } catch (error) {
    try { const latest = (await storage.get(SYNC_CONFIG_KEY))[SYNC_CONFIG_KEY] as SyncConfig; if (same(config, latest)) await storage.set({ [SYNC_STATUS_KEY]: { state: 'error', message: signal.aborted ? '同步已取消或网络超时，请重试；本地保存仍可使用。' : error.message } }); } catch { /* New config owns status. */ }
    throw error;
  } finally {
    await cleanupPackageCandidates([...packageCandidates], { storage, removePackage, locks });
    cancellation = null;
  }
}
export async function scheduleLibrarySync({ changed = false, storage = chrome.storage.local, alarms = chrome.alarms } = {}) {
  const config = (await storage.get(SYNC_CONFIG_KEY))[SYNC_CONFIG_KEY] as SyncConfig;
  if (config?.enabled && config.automatic !== false) {
    await alarms.create(changed ? SYNC_DEBOUNCE_ALARM : SYNC_ALARM, changed ? { delayInMinutes: 0.5 } : { periodInMinutes: 5 });
  } else { await alarms.clear(SYNC_ALARM); await alarms.clear(SYNC_DEBOUNCE_ALARM); }
}
export function relevantLibraryChange(oldValue, newValue, includePrivate = false) {
  const project = (db) => ({
    assets: (db?.assets ?? []).filter((a) => a.privacy === 'normal').map((a) => ({ ...pick(a, ASSET_FIELDS), skillPackage: a.skillPackage ? pick(a.skillPackage, ['packageId', 'source']) : null })),
    categories: (db?.categories ?? []).filter((c) => CATEGORY_SCOPES.includes(c.scope)).map((c) => pick(c, CATEGORY_FIELDS)),
    ...(includePrivate ? { privateAssets: (db?.assets ?? []).filter((a) => a.privacy === 'private' && a.type === 'aigc').map((a) => pick(a, PRIVATE_ASSET_FIELDS)) } : {})
  });
  return !same(project(oldValue), project(newValue));
}
