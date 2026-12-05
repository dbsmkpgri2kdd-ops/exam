import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type QuestionType = 'PG' | 'ESAY';
export type PackageQuestionMode = 'PG' | 'ESAY' | 'PG+ESAY';
export type DifficultyLevel = 'Mudah' | 'Sedang' | 'Sulit' | 'Campuran';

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
  school?: string;
  passwordHash: string;
  createdAt: number;
}

export interface AdminManagerAccount {
  id: string;
  name: string;
  email: string;
  username?: string;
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

function getSupabaseConfig(): { url: string; key: string } {
  const url = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY).trim();
  return { url, key };
}

function createEmptyStore(): StoreData {
  return {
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
    if (remoteRowExists === null) {
      const checkRes = await fetch(
        `${url}/rest/v1/settings?id=eq.${encodeURIComponent(REMOTE_STORE_ID)}&select=id`,
        {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(6000),
        }
      );
      if (checkRes.ok) {
        const rows = (await checkRes.json()) as Array<{ id?: string }>;
        remoteRowExists = Array.isArray(rows) && rows.length > 0;
      }
    }

    if (remoteRowExists) {
      const patchRes = await fetch(
        `${url}/rest/v1/settings?id=eq.${encodeURIComponent(REMOTE_STORE_ID)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({ notes: snapshotJson, updatedAt }),
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!patchRes.ok) {
        console.warn('Supabase store PATCH warning:', patchRes.status);
      }
    } else {
      const postRes = await fetch(`${url}/rest/v1/settings`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({ id: REMOTE_STORE_ID, notes: snapshotJson, updatedAt }),
        signal: AbortSignal.timeout(8000),
      });
      if (postRes.ok) {
        remoteRowExists = true;
      } else {
        console.warn('Supabase store POST warning:', postRes.status);
      }
    }
  } catch (err) {
    console.warn('Remote Supabase store sync warning:', err);
  }
}

function scheduleRemoteSync(store: StoreData): void {
  const snapshotJson = JSON.stringify(store);
  const updatedAt = store.storeUpdatedAt || Date.now();
  remoteSyncChain = remoteSyncChain
    .then(() => pushRemoteStore(snapshotJson, updatedAt))
    .catch((err) => console.warn('Remote sync chain error:', err));
}

export async function initStore(): Promise<StoreData> {
  const local = readLocalStore();
  const remote = await fetchRemoteStore();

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
    if (!hasMeaningfulData(local) && hasMeaningfulData(remote.store)) {
      chosen = remote.store;
    } else if (hasMeaningfulData(local) && !hasMeaningfulData(remote.store)) {
      chosen = local;
      shouldSyncRemote = true;
    } else if (remoteTs >= localTs) {
      chosen = remote.store;
    } else {
      chosen = local;
      shouldSyncRemote = true;
    }
  } else {
    chosen = createEmptyStore();
  }

  if (!chosen.tokenSecret) {
    chosen.tokenSecret = process.env.SESSION_SECRET?.trim() || fallbackTokenSecret;
  }

  memoryStore = chosen;
  persistLocalStore(chosen);
  if (shouldSyncRemote) {
    scheduleRemoteSync(chosen);
  }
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
  scheduleRemoteSync(store);
}

export function isValidBelajarIdEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@([a-z0-9-]+\.)*belajar\.id$/.test(normalized);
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
