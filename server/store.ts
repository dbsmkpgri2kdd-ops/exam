import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type QuestionType = 'PG' | 'ESAY';
export type PackageQuestionMode = 'PG' | 'ESAY' | 'PG+ESAY';
export type DifficultyLevel = 'Mudah' | 'Sedang' | 'Sulit' | 'Campuran';
export type TeacherApprovalStatus = 'approved' | 'pending' | 'rejected';

export interface SchoolProfile {
  id: string;
  slug: string;
  name: string;
  npsn?: string;
  level?: string;
  address?: string;
  city?: string;
  phone?: string;
  email?: string;
  principalName?: string;
  logoUrl?: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  highCapacityMode?: boolean;
  targetClasses?: string[];
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DirectShareConfig {
  targetClasses: string[];
  date: string;
  duration: number;
  token: string;
  pin: string;
  camera: boolean;
  active: boolean;
  sharedAt: number;
}

export interface QuestionItem {
  id: string;
  type: QuestionType;
  question: string;
  options?: string[];
  answer: string;
  rubric?: string;
  explanation?: string;
  cognitiveLevel?: string;
  topicTag?: string;
  maxScore: number;
}

export interface QuestionPackage {
  id: string;
  schoolId?: string;
  schoolName?: string;
  teacherId: string;
  teacherName: string;
  teacherEmail: string;
  title: string;
  kelas: string;
  mapel: string;
  difficulty: DifficultyLevel;
  specificMaterial: string;
  questionMode: PackageQuestionMode;
  kkm: number;
  status: 'draft' | 'published';
  publishScope?: 'admin_scheduled' | 'daily_direct';
  directShare?: DirectShareConfig;
  questions: QuestionItem[];
  adoptedCount: number;
  adoptedExamIds: string[];
  createdAt: number;
  updatedAt: number;
  publishedAt?: number;
}

export interface TeacherAccount {
  id: string;
  name: string;
  email: string;
  nip?: string;
  subject: string;
  schoolId?: string;
  school?: string;
  approvalStatus?: TeacherApprovalStatus;
  approvedBy?: string;
  approvedAt?: number;
  rejectionReason?: string;
  active?: boolean;
  passwordHash: string;
  createdAt: number;
  updatedAt?: number;
}

export interface AdminManagerAccount {
  id: string;
  name: string;
  email: string;
  username?: string;
  schoolId?: string;
  schoolName?: string;
  schoolSlug?: string;
  createdByRole?: 'superadmin' | 'admin';
  createdByAdminId?: string;
  passwordHash: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SuperAdminAccount {
  username: string;
  name: string;
  passwordHash: string;
  createdAt: number;
  updatedAt: number;
}

export interface AnswerGrade {
  questionId: string;
  type: QuestionType;
  studentAnswer: string;
  isCorrect?: boolean;
  score: number;
  maxScore: number;
  feedback?: string;
  gradedBy?: 'auto' | 'teacher';
}

export interface StudentSubmission {
  id: string;
  schoolId?: string;
  schoolName?: string;
  packageId: string;
  packageTitle: string;
  mapel: string;
  kelas: string;
  examId?: string;
  studentId: string;
  studentName: string;
  studentNis?: string;
  studentClass: string;
  answers: AnswerGrade[];
  pgScore: number;
  pgMaxScore: number;
  essayScore: number;
  essayMaxScore: number;
  totalScore: number;
  overallFeedback: string;
  status: 'needs_review' | 'graded';
  submittedAt: number;
  gradedAt?: number;
  gradedByTeacherId?: string;
  gradedByTeacherName?: string;
}

export interface StoreData {
  schools: SchoolProfile[];
  teachers: TeacherAccount[];
  admins: AdminManagerAccount[];
  superAdmin?: SuperAdminAccount;
  packages: QuestionPackage[];
  submissions: StudentSubmission[];
  adminPasswordHash?: string;
  tokenSecret?: string;
  storeUpdatedAt?: number;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'exambro-store.json');

const DEFAULT_SUPABASE_URL = 'https://mmxwxeflojxrbakwjvsm.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1teHd4ZWZsb2p4cmJha3dqdnNtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNTg0OTQsImV4cCI6MjExMTgzNDQ5NH0.i7yhbENWU_nzWZ2hPjR614ZWa3Hz8wbzqjd1tr9SjqA';
const REMOTE_STORE_ID = 'portal_store_v1';

export function getDefaultSupabaseConfig(): { url: string; key: string } {
  const url = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY).trim();
  return { url, key };
}

function getSupabaseConfig(): { url: string; key: string } {
  return getDefaultSupabaseConfig();
}

function createEmptyStore(): StoreData {
  return {
    schools: [],
    teachers: [],
    admins: [],
    packages: [],
    submissions: [],
    storeUpdatedAt: 0,
  };
}

function normalizeStore(raw: Partial<StoreData> | null | undefined): StoreData {
  if (!raw || typeof raw !== 'object') return createEmptyStore();
  return {
    schools: Array.isArray(raw.schools) ? raw.schools : [],
    teachers: Array.isArray(raw.teachers) ? raw.teachers : [],
    admins: Array.isArray(raw.admins) ? raw.admins : [],
    superAdmin:
      raw.superAdmin && typeof raw.superAdmin.passwordHash === 'string'
        ? raw.superAdmin
        : undefined,
    packages: Array.isArray(raw.packages) ? raw.packages : [],
    submissions: Array.isArray(raw.submissions) ? raw.submissions : [],
    adminPasswordHash:
      typeof raw.adminPasswordHash === 'string' ? raw.adminPasswordHash : undefined,
    tokenSecret: typeof raw.tokenSecret === 'string' && raw.tokenSecret ? raw.tokenSecret : undefined,
    storeUpdatedAt: typeof raw.storeUpdatedAt === 'number' ? raw.storeUpdatedAt : 0,
  };
}

function hasMeaningfulData(store: StoreData): boolean {
  return (
    store.schools.length > 0 ||
    store.teachers.length > 0 ||
    store.admins.length > 0 ||
    Boolean(store.superAdmin) ||
    store.packages.length > 0 ||
    store.submissions.length > 0 ||
    Boolean(store.adminPasswordHash)
  );
}

let memoryStore: StoreData | null = null;
let fallbackTokenSecret = crypto.randomBytes(32).toString('hex');
let remoteSyncChain: Promise<void> = Promise.resolve();
let remoteRowExists: boolean | null = null;

function readLocalStore(): StoreData | null {
  try {
    if (!fs.existsSync(STORE_PATH)) return null;
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    return normalizeStore(JSON.parse(raw) as Partial<StoreData>);
  } catch (err) {
    console.warn('Local store read warning:', err);
    return null;
  }
}

function persistLocalStore(store: StoreData): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.error('Failed to persist local store:', err);
  }
}

async function fetchRemoteStore(): Promise<{ store: StoreData; updatedAt: number } | null> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return null;
  try {
    const res = await fetch(
      `${url}/rest/v1/settings?id=eq.${encodeURIComponent(REMOTE_STORE_ID)}&select=id,notes,updatedAt`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ id?: string; notes?: string | null; updatedAt?: number | null }>;
    if (!Array.isArray(rows) || rows.length === 0) {
      remoteRowExists = false;
      return null;
    }
    remoteRowExists = true;
    const row = rows[0];
    if (!row?.notes) return null;
    const parsed = normalizeStore(JSON.parse(row.notes) as Partial<StoreData>);
    const ts = Number(row.updatedAt) || parsed.storeUpdatedAt || 0;
    return { store: parsed, updatedAt: ts };
  } catch (err) {
    console.warn('Remote Supabase store load warning:', err);
    return null;
  }
}

async function pushRemoteStore(snapshotJson: string, updatedAt: number): Promise<void> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return;
  try {
    const patchRes = await fetch(
      `${url}/rest/v1/settings?id=eq.${encodeURIComponent(REMOTE_STORE_ID)}`,
      {
        method: 'PATCH',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({ notes: snapshotJson, updatedAt }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (patchRes.ok) {
      const updatedRows = (await patchRes.json()) as Array<{ id?: string }>;
      if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        remoteRowExists = true;
        return;
      }
    }

    const postRes = await fetch(`${url}/rest/v1/settings`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({ id: REMOTE_STORE_ID, notes: snapshotJson, updatedAt }),
      signal: AbortSignal.timeout(8000),
    });
    if (postRes.ok) {
      remoteRowExists = true;
    } else {
      const errText = await postRes.text().catch(() => '');
      console.warn('Supabase store POST warning:', postRes.status, errText);
    }
  } catch (err) {
    console.warn('Remote Supabase store sync warning:', err);
  }
}

function enqueueRemoteSync(store: StoreData): Promise<void> {
  const snapshotJson = JSON.stringify(store);
  const updatedAt = store.storeUpdatedAt || Date.now();
  const next = remoteSyncChain
    .then(() => pushRemoteStore(snapshotJson, updatedAt))
    .catch((err) => console.warn('Remote sync chain error:', err));
  remoteSyncChain = next;
  return next;
}

let lastRemoteFetchAt = 0;

function mergeNamedRecords<T extends { id: string; updatedAt?: number; createdAt?: number }>(
  base: T[],
  incoming: T[],
  preferIncoming: boolean
): T[] {
  const map = new Map<string, T>();
  for (const item of base) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of incoming) {
    if (!item || !item.id) continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
      continue;
    }
    const prevTs = prev.updatedAt || prev.createdAt || 0;
    const nextTs = item.updatedAt || item.createdAt || 0;
    if (nextTs > prevTs || (nextTs === prevTs && preferIncoming)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function mergeStores(local: StoreData, remote: StoreData, preferRemote: boolean): StoreData {
  const superAdmin =
    local.superAdmin && remote.superAdmin
      ? (remote.superAdmin.updatedAt || 0) >= (local.superAdmin.updatedAt || 0)
        ? remote.superAdmin
        : local.superAdmin
      : remote.superAdmin || local.superAdmin;

  const submissionsMap = new Map<string, StudentSubmission>();
  for (const s of local.submissions) {
    if (s && s.id) submissionsMap.set(s.id, s);
  }
  for (const s of remote.submissions) {
    if (!s || !s.id) continue;
    const prev = submissionsMap.get(s.id);
    if (!prev) {
      submissionsMap.set(s.id, s);
    } else {
      const prevTs = prev.gradedAt || prev.submittedAt || 0;
      const nextTs = s.gradedAt || s.submittedAt || 0;
      if (nextTs > prevTs || (nextTs === prevTs && preferRemote)) {
        submissionsMap.set(s.id, s);
      }
    }
  }

  return {
    schools: mergeNamedRecords(local.schools, remote.schools, preferRemote),
    teachers: mergeNamedRecords(local.teachers, remote.teachers, preferRemote),
    admins: mergeNamedRecords(local.admins, remote.admins, preferRemote),
    superAdmin,
    packages: mergeNamedRecords(local.packages, remote.packages, preferRemote),
    submissions: Array.from(submissionsMap.values()),
    adminPasswordHash: preferRemote
      ? remote.adminPasswordHash || local.adminPasswordHash
      : local.adminPasswordHash || remote.adminPasswordHash,
    tokenSecret: remote.tokenSecret || local.tokenSecret,
    storeUpdatedAt: Math.max(local.storeUpdatedAt || 0, remote.storeUpdatedAt || 0),
  };
}

export async function initStore(): Promise<StoreData> {
  const local = readLocalStore();
  const remote = await fetchRemoteStore();
  lastRemoteFetchAt = Date.now();

  let chosen: StoreData;
  let shouldSyncRemote = false;

  if (remote && !local) {
    chosen = remote.store;
  } else if (!remote && local) {
    chosen = local;
    shouldSyncRemote = hasMeaningfulData(local);
  } else if (remote && local) {
    const localTs = local.storeUpdatedAt || 0;
    const remoteTs = remote.updatedAt || remote.store.storeUpdatedAt || 0;
    const preferRemote = remoteTs >= localTs;
    chosen = mergeStores(local, remote.store, preferRemote);
    shouldSyncRemote = hasMeaningfulData(chosen) && localTs > remoteTs;
  } else {
    chosen = createEmptyStore();
  }

  if (!chosen.tokenSecret) {
    chosen.tokenSecret = process.env.SESSION_SECRET?.trim() || fallbackTokenSecret;
  }

  memoryStore = chosen;
  persistLocalStore(chosen);
  if (shouldSyncRemote) {
    await enqueueRemoteSync(chosen);
  }
  return memoryStore;
}

export async function refreshStoreFromRemote(force = false): Promise<StoreData> {
  const current = ensureStoreLoaded();
  const now = Date.now();
  if (!force && now - lastRemoteFetchAt < 2500) {
    return current;
  }
  lastRemoteFetchAt = now;
  const remote = await fetchRemoteStore();
  if (!remote) return current;

  const remoteTs = remote.updatedAt || remote.store.storeUpdatedAt || 0;
  const localTs = current.storeUpdatedAt || 0;
  if (remoteTs <= localTs && hasMeaningfulData(current)) {
    return current;
  }

  const merged = remoteTs > localTs && !hasMeaningfulData(current)
    ? remote.store
    : mergeStores(current, remote.store, remoteTs >= localTs);
  if (!merged.tokenSecret) {
    merged.tokenSecret = current.tokenSecret || process.env.SESSION_SECRET?.trim() || fallbackTokenSecret;
  }
  memoryStore = merged;
  persistLocalStore(merged);
  return memoryStore;
}

export async function checkSupabaseHealth(): Promise<{ connected: boolean; status?: number; error?: string }> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return { connected: false, error: 'Konfigurasi Supabase belum tersedia.' };
  try {
    const res = await fetch(`${url}/rest/v1/settings?select=id&limit=1`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { connected: false, status: res.status, error: `HTTP ${res.status}` };
    }
    return { connected: true, status: res.status };
  } catch (err) {
    return {
      connected: false,
      error: err instanceof Error ? err.message : 'Gagal terhubung ke Supabase',
    };
  }
}

function ensureStoreLoaded(): StoreData {
  if (memoryStore) return memoryStore;
  const local = readLocalStore();
  memoryStore = local || createEmptyStore();
  if (!memoryStore.tokenSecret) {
    memoryStore.tokenSecret = process.env.SESSION_SECRET?.trim() || fallbackTokenSecret;
  }
  if (!local) {
    persistLocalStore(memoryStore);
  }
  return memoryStore;
}

function getTokenSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) return envSecret;
  const store = ensureStoreLoaded();
  if (!store.tokenSecret) {
    store.tokenSecret = fallbackTokenSecret;
  }
  return store.tokenSecret;
}

export function getStore(): StoreData {
  return ensureStoreLoaded();
}

export function saveStore(): void {
  const store = ensureStoreLoaded();
  store.storeUpdatedAt = Date.now();
  if (!store.tokenSecret) {
    store.tokenSecret = process.env.SESSION_SECRET?.trim() || fallbackTokenSecret;
  }
  persistLocalStore(store);
  void enqueueRemoteSync(store);
}

export async function saveStoreAsync(): Promise<void> {
  const store = ensureStoreLoaded();
  store.storeUpdatedAt = Date.now();
  if (!store.tokenSecret) {
    store.tokenSecret = process.env.SESSION_SECRET?.trim() || fallbackTokenSecret;
  }
  persistLocalStore(store);
  await enqueueRemoteSync(store);
}

export function isValidBelajarIdEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@([a-z0-9-]+\.)*belajar\.id$/.test(normalized);
}

export function slugifySchool(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function isSafeHttpUrl(raw: string): boolean {
  const val = String(raw || '').trim();
  if (!val) return false;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSupabaseServiceRoleJwt(key: string): boolean {
  try {
    const parts = String(key || '').trim().split('.');
    if (parts.length !== 3) return false;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as { role?: string };
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export interface AuthTokenPayload {
  sub: string;
  role: 'teacher' | 'admin' | 'superadmin';
  email?: string;
  username?: string;
  name: string;
  schoolId?: string;
  canAccessSettings?: boolean;
  exp: number;
}

export function signAuthToken(payload: Omit<AuthTokenPayload, 'exp'>, ttlMs = 1000 * 60 * 60 * 24): string {
  const fullPayload: AuthTokenPayload = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const data = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const [data, sig] = token.split('.');
    if (!data || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', getTokenSecret())
      .update(data)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as AuthTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function recalculateSubmissionScores(sub: StudentSubmission): StudentSubmission {
  let pgScore = 0;
  let pgMaxScore = 0;
  let essayScore = 0;
  let essayMaxScore = 0;
  let hasUngradedEssay = false;

  for (const ans of sub.answers) {
    const maxS = Number(ans.maxScore) > 0 ? Number(ans.maxScore) : 10;
    const valS = Math.max(0, Math.min(maxS, Number(ans.score) || 0));
    ans.maxScore = maxS;
    ans.score = valS;
    if (ans.type === 'PG') {
      pgScore += valS;
      pgMaxScore += maxS;
    } else {
      essayScore += valS;
      essayMaxScore += maxS;
      if (ans.gradedBy !== 'teacher') {
        hasUngradedEssay = true;
      }
    }
  }

  const totalEarned = pgScore + essayScore;
  const totalMax = pgMaxScore + essayMaxScore;
  const totalScore = totalMax > 0 ? Math.round((totalEarned / totalMax) * 1000) / 10 : 0;

  sub.pgScore = Math.round(pgScore * 10) / 10;
  sub.pgMaxScore = Math.round(pgMaxScore * 10) / 10;
  sub.essayScore = Math.round(essayScore * 10) / 10;
  sub.essayMaxScore = Math.round(essayMaxScore * 10) / 10;
  sub.totalScore = totalScore;
  sub.status = hasUngradedEssay ? 'needs_review' : 'graded';
  return sub;
}
