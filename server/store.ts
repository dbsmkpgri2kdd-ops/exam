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
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'exambro-store.json');

const RUNTIME_TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const DEFAULT_STORE: StoreData = {
  teachers: [],
  admins: [],
  packages: [],
  submissions: [],
};

let memoryStore: StoreData | null = null;

function ensureStoreLoaded(): StoreData {
  if (memoryStore) return memoryStore;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      memoryStore = {
        teachers: Array.isArray(parsed.teachers) ? parsed.teachers : [],
        admins: Array.isArray(parsed.admins) ? parsed.admins : [],
        superAdmin: parsed.superAdmin && typeof parsed.superAdmin.passwordHash === 'string' ? parsed.superAdmin : undefined,
        packages: Array.isArray(parsed.packages) ? parsed.packages : [],
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
        adminPasswordHash: typeof parsed.adminPasswordHash === 'string' ? parsed.adminPasswordHash : undefined,
      };
    } else {
      memoryStore = { ...DEFAULT_STORE, teachers: [], admins: [], packages: [], submissions: [] };
      persistStore(memoryStore);
    }
  } catch (err) {
    console.warn('Store load warning, initializing fresh store:', err);
    memoryStore = { ...DEFAULT_STORE, teachers: [], admins: [], packages: [], submissions: [] };
  }
  return memoryStore;
}

function persistStore(store: StoreData): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

export function getStore(): StoreData {
  return ensureStoreLoaded();
}

export function saveStore(): void {
  if (memoryStore) {
    persistStore(memoryStore);
  }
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
    .createHmac('sha256', RUNTIME_TOKEN_SECRET)
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const [data, sig] = token.split('.');
    if (!data || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', RUNTIME_TOKEN_SECRET)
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
