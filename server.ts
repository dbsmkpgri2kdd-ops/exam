import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import WordExtractor from 'word-extractor';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  AnswerGrade,
  AuthTokenPayload,
  DifficultyLevel,
  PackageQuestionMode,
  QuestionItem,
  QuestionPackage,
  SchoolProfile,
  StudentSubmission,
  getDefaultSupabaseConfig,
  getStore,
  hashPassword,
  initStore,
  refreshStoreFromRemote,
  checkSupabaseHealth,
  isSafeHttpUrl,
  isSupabaseServiceRoleJwt,
  isValidBelajarIdEmail,
  recalculateSubmissionScores,
  saveStoreAsync,
  signAuthToken,
  slugifySchool,
  verifyAuthToken,
  verifyPassword,
} from './server/store.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const isProd = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const teacherAiInFlight = new Set<string>();
const teacherAiUsageWindow = new Map<string, number[]>();
const AI_WINDOW_MS = 5 * 60 * 1000;
const AI_MAX_GENERATIONS_PER_WINDOW = 6;

function checkTeacherAiQuota(teacherKey: string): { allowed: true } | { allowed: false; status: number; error: string } {
  if (teacherAiInFlight.has(teacherKey)) {
    return {
      allowed: false,
      status: 429,
      error: 'Proses pembuatan soal AI Anda sebelumnya masih berjalan. Mohon tunggu hingga selesai.',
    };
  }
  const now = Date.now();
  const recent = (teacherAiUsageWindow.get(teacherKey) || []).filter((ts) => now - ts < AI_WINDOW_MS);
  teacherAiUsageWindow.set(teacherKey, recent);
  if (recent.length >= AI_MAX_GENERATIONS_PER_WINDOW) {
    const oldest = recent[0] || now;
    const waitSec = Math.max(10, Math.ceil((AI_WINDOW_MS - (now - oldest)) / 1000));
    return {
      allowed: false,
      status: 429,
      error: `Batas pemakaian wajar akun Anda tercapai sementara agar tidak mengganggu guru lain. Coba lagi dalam ${waitSec} detik.`,
    };
  }
  return { allowed: true };
}

function recordTeacherAiUsage(teacherKey: string): void {
  const now = Date.now();
  const recent = (teacherAiUsageWindow.get(teacherKey) || []).filter((ts) => now - ts < AI_WINDOW_MS);
  recent.push(now);
  teacherAiUsageWindow.set(teacherKey, recent);
}

function formatGeminiError(err: unknown, fallbackMessage: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  const upper = raw.toUpperCase();
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA') || upper.includes('RATE')) {
    return {
      status: 429,
      message: 'Kuota permintaan AI Gemini sedang padat atau mencapai batas sementara. Tunggu beberapa saat lalu coba lagi, atau tingkatkan kuota kunci API di Settings > Secrets.',
    };
  }
  if (upper.includes('PERMISSION_DENIED') || upper.includes('API_KEY_INVALID') || upper.includes('403') || upper.includes('400')) {
    return {
      status: 503,
      message: 'Konfigurasi kunci Gemini API pada Settings > Secrets belum valid atau tidak memiliki izin.',
    };
  }
  return {
    status: 500,
    message: raw || fallbackMessage,
  };
}

async function callGeminiWithRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = (err instanceof Error ? err.message : String(err || '')).toUpperCase();
      const isRetryable =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('TIMEOUT');
      if (!isRetryable || attempt >= maxAttempts) {
        throw err;
      }
      await sleep(1200 * Math.pow(2, attempt - 1));
    }
  }
  throw lastError;
}

const ANDROID_DIR = path.resolve(__dirname, 'android-native');
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const DIST_DIR = path.resolve(__dirname, 'dist');

interface AuthedRequest extends Request {
  auth?: AuthTokenPayload;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

async function requireTeacher(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const payload = token ? verifyAuthToken(token) : null;
  if (!payload || payload.role !== 'teacher') {
    return res.status(401).json({ error: 'Sesi guru tidak valid atau telah berakhir. Silakan login kembali.' });
  }
  const store = await refreshStoreFromRemote();
  const teacher = store.teachers.find((t) => t.id === payload.sub);
  if (!teacher) {
    return res.status(401).json({ error: 'Akun guru tidak ditemukan atau telah dihapus.' });
  }
  if (teacher.active === false) {
    return res.status(403).json({ error: 'Akun guru Anda sedang dinonaktifkan oleh Admin sekolah.' });
  }
  if (teacher.approvalStatus === 'pending') {
    return res.status(403).json({ error: 'Akun guru Anda masih menunggu persetujuan Admin Pengelola sekolah.' });
  }
  if (teacher.approvalStatus === 'rejected') {
    return res.status(403).json({ error: 'Pendaftaran akun guru Anda ditolak oleh Admin Pengelola sekolah.' });
  }
  if (teacher.schoolId) {
    const school = store.schools.find((s) => s.id === teacher.schoolId);
    if (school && school.active === false) {
      return res.status(403).json({ error: 'Sekolah Anda sedang dinonaktifkan oleh Admin Pemilik.' });
    }
  }
  req.auth = { ...payload, schoolId: teacher.schoolId || payload.schoolId };
  return next();
}

async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const payload = token ? verifyAuthToken(token) : null;
  if (!payload || (payload.role !== 'admin' && payload.role !== 'superadmin')) {
    return res.status(401).json({ error: 'Otorisasi Admin diperlukan untuk tindakan ini.' });
  }
  if (payload.role === 'admin' && payload.sub !== 'admin') {
    const store = await refreshStoreFromRemote();
    const admin = store.admins.find((a) => a.id === payload.sub);
    if (!admin) {
      return res.status(401).json({ error: 'Akun Admin Pengelola tidak ditemukan.' });
    }
    if (admin.active === false) {
      return res.status(403).json({ error: 'Akun Admin Pengelola Anda sedang dinonaktifkan.' });
    }
    if (admin.schoolId) {
      const school = store.schools.find((s) => s.id === admin.schoolId);
      if (school && school.active === false) {
        return res.status(403).json({ error: 'Sekolah Anda sedang dinonaktifkan oleh Admin Pemilik.' });
      }
    }
    const canAccessSettings = admin.createdByRole !== 'admin';
    req.auth = { ...payload, schoolId: admin.schoolId || payload.schoolId, canAccessSettings };
    return next();
  }
  req.auth = { ...payload, canAccessSettings: true };
  return next();
}

async function requirePrimaryAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  await requireAdmin(req, res, () => {
    if (req.auth?.role === 'superadmin' || req.auth?.canAccessSettings) {
      return next();
    }
    return res.status(403).json({
      error: 'Akses ditolak. Menu Setting hanya dapat dibuka oleh Admin Pengelola yang ditambahkan oleh Admin Pemilik aplikasi.',
    });
  });
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const payload = token ? verifyAuthToken(token) : null;
  if (!payload || payload.role !== 'superadmin') {
    return res.status(401).json({ error: 'Otorisasi Admin Pemilik (Super Admin) diperlukan.' });
  }
  req.auth = { ...payload, canAccessSettings: true };
  return next();
}

function sanitizeTargetClasses(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[\n,;]+/)
    : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const clean = String(item || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= 200) break;
  }
  return result;
}

function timingSafeTokenEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function toPublicSchool(school: SchoolProfile) {
  return {
    id: school.id,
    slug: school.slug,
    name: school.name,
    npsn: school.npsn || '',
    level: school.level || '',
    address: school.address || '',
    city: school.city || '',
    phone: school.phone || '',
    email: school.email || '',
    principalName: school.principalName || '',
    logoUrl: school.logoUrl || '',
    supabaseUrl: school.supabaseUrl,
    supabaseAnonKey: school.supabaseAnonKey,
    highCapacityMode: Boolean(school.highCapacityMode),
    targetClasses: Array.isArray(school.targetClasses) ? school.targetClasses : [],
    active: school.active !== false,
  };
}

function collectFilesRecursive(dir: string, baseDir: string = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === '.gradle' || entry.name === 'build') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursive(fullPath, baseDir));
    } else {
      files.push(path.relative(baseDir, fullPath).replace(/\\/g, '/'));
    }
  }
  return files.sort();
}

function isTextFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return [
    '.kt', '.java', '.xml', '.kts', '.gradle', '.properties',
    '.pro', '.md', '.yml', '.yaml', '.json', '.html', '.js', '.txt', '.example',
  ].includes(ext);
}

function sanitizeQuestions(rawQuestions: unknown[]): QuestionItem[] {
  return rawQuestions
    .map((item, idx): QuestionItem | null => {
      if (!item || typeof item !== 'object') return null;
      const q = item as Record<string, unknown>;
      const type = String(q.type || 'PG').toUpperCase() === 'ESAY' ? 'ESAY' : 'PG';
      const question = String(q.question || '').trim();
      if (!question) return null;
      const options =
        type === 'PG' && Array.isArray(q.options)
          ? q.options.map((o) => String(o || '').trim()).filter(Boolean).slice(0, 5)
          : undefined;
      const maxScore = Number(q.maxScore) > 0 ? Math.min(100, Number(q.maxScore)) : type === 'ESAY' ? 20 : 10;
      return {
        id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q_${crypto.randomUUID().slice(0, 8)}_${idx + 1}`,
        type,
        question,
        options,
        answer: String(q.answer || (type === 'PG' ? 'A' : '')).trim(),
        rubric: type === 'ESAY' ? String(q.rubric || '').trim() : undefined,
        explanation: String(q.explanation || '').trim(),
        cognitiveLevel: String(q.cognitiveLevel || '').trim() || undefined,
        topicTag: String(q.topicTag || '').trim() || undefined,
        maxScore,
      };
    })
    .filter((item): item is QuestionItem => item !== null);
}

function setNoCacheHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
}

function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripRtfText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\{\\[^{}]*\}/g, ' ')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .trim();
}

async function extractTextFromDocxXmlFallback(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const xmlFiles = Object.keys(zip.files)
    .filter((name) => /^word\/(document|header\d+|footer\d+)\.xml$/i.test(name))
    .sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)));

  const parts: string[] = [];
  for (const fileName of xmlFiles) {
    const file = zip.file(fileName);
    if (!file) continue;
    const xml = await file.async('string');
    const withBreaks = xml
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<w:tab[^>]*\/>/g, '\t')
      .replace(/<\/w:tc>/g, ' | ')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
    if (withBreaks.trim()) {
      parts.push(withBreaks.trim());
    }
  }
  return normalizeExtractedText(parts.join('\n\n'));
}

async function extractTextFromWordBuffer(fileName: string, buffer: Buffer): Promise<{ text: string; format: string }> {
  const ext = path.extname(fileName).toLowerCase();

  if (ext === '.docx') {
    let text = '';
    try {
      const result = await mammoth.extractRawText({ buffer });
      text = normalizeExtractedText(result.value || '');
    } catch {
      text = '';
    }
    if (!text) {
      text = await extractTextFromDocxXmlFallback(buffer);
    }
    return { text, format: 'DOCX' };
  }

  if (ext === '.doc') {
    const extractor = new WordExtractor();
    const doc = await extractor.extract(buffer);
    const body = doc.getBody() || '';
    const headers = typeof doc.getHeaders === 'function' ? doc.getHeaders() || '' : '';
    const text = normalizeExtractedText([headers, body].filter(Boolean).join('\n\n'));
    return { text, format: 'DOC' };
  }

  if (ext === '.rtf') {
    const raw = buffer.toString('utf-8');
    return { text: normalizeExtractedText(stripRtfText(raw)), format: 'RTF' };
  }

  if (ext === '.txt') {
    return { text: normalizeExtractedText(buffer.toString('utf-8')), format: 'TXT' };
  }

  throw new Error('Format file tidak didukung. Gunakan file Microsoft Word (.doc / .docx), .rtf, atau .txt.');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  const ALLOWED_ORIGINS = new Set([
    'https://exam-prida.ai.studio',
    'https://exam-prida.web.app',
    'https://exam-prida.firebaseapp.com',
    'https://appassets.androidplatform.net',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);

  app.use('/api', (req, res, next) => {
    const origin = String(req.headers.origin || '').trim();
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  // Hydrate store from Supabase + local cache on startup
  await initStore();

  app.get('/api/health', async (_req, res) => {
    const store = await refreshStoreFromRemote();
    const supabase = await checkSupabaseHealth();
    return res.status(supabase.connected ? 200 : 503).json({
      ok: supabase.connected,
      database: {
        supabaseConnected: supabase.connected,
        supabaseStatus: supabase.status,
        supabaseError: supabase.error,
        portalStore: {
          schools: store.schools.length,
          teachers: store.teachers.length,
          admins: store.admins.length,
          superAdminConfigured: Boolean(store.superAdmin || process.env.SUPER_ADMIN_PASSWORD?.trim()),
          packages: store.packages.length,
          submissions: store.submissions.length,
        },
      },
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // =========================================================================
  // 0. PUBLIC SCHOOL GATEWAY & NPSN-VERIFIED ROUTING CONFIG
  // =========================================================================
  const npsnLookupAttempts = new Map<string, number[]>();
  const NPSN_LOOKUP_WINDOW_MS = 5 * 60 * 1000;
  const NPSN_LOOKUP_MAX_PER_WINDOW = 20;

  function normalizeNpsn(raw: unknown): string {
    return String(raw || '').replace(/\s+/g, '').trim();
  }

  function isValidNpsnFormat(npsn: string): boolean {
    return /^[A-Za-z0-9]{4,20}$/.test(npsn);
  }

  function checkNpsnLookupRateLimit(req: Request): boolean {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    const recent = (npsnLookupAttempts.get(ip) || []).filter((ts) => now - ts < NPSN_LOOKUP_WINDOW_MS);
    if (recent.length >= NPSN_LOOKUP_MAX_PER_WINDOW) {
      npsnLookupAttempts.set(ip, recent);
      return false;
    }
    recent.push(now);
    npsnLookupAttempts.set(ip, recent);
    return true;
  }

  app.get('/api/schools/public', async (_req, res) => {
    const store = await refreshStoreFromRemote();
    const activeCount = store.schools.filter((s) => s.active !== false).length;
    return res.json({
      requiresNpsn: activeCount > 0,
      schoolCount: activeCount,
    });
  });

  app.post('/api/schools/lookup-npsn', async (req, res) => {
    if (!checkNpsnLookupRateLimit(req)) {
      return res.status(429).json({
        error: 'Terlalu banyak percobaan pencarian NPSN. Silakan tunggu beberapa menit sebelum mencoba lagi.',
      });
    }
    const npsn = normalizeNpsn(req.body?.npsn);
    if (!isValidNpsnFormat(npsn)) {
      return res.status(400).json({
        error: 'Masukkan NPSN sekolah yang valid (4–20 karakter huruf/angka, contoh: 20321849).',
      });
    }
    const store = await refreshStoreFromRemote();
    const school = store.schools.find(
      (s) => normalizeNpsn(s.npsn).toLowerCase() === npsn.toLowerCase()
    );
    if (!school) {
      return res.status(404).json({
        error: 'Sekolah dengan NPSN tersebut tidak ditemukan. Periksa kembali NPSN sekolah Anda.',
      });
    }
    if (school.active === false) {
      return res.status(403).json({
        error: 'Portal sekolah ini sedang dinonaktifkan oleh Admin Pemilik.',
      });
    }
    return res.json({ school: toPublicSchool(school) });
  });

  app.get('/api/schools/public/:slug', async (req, res) => {
    const store = await refreshStoreFromRemote();
    const slugOrId = String(req.params.slug || '').trim().toLowerCase();
    const school = store.schools.find(
      (s) => s.slug.toLowerCase() === slugOrId || s.id.toLowerCase() === slugOrId
    );
    if (!school) {
      return res.status(404).json({ error: 'Sekolah tidak ditemukan.' });
    }
    if (school.active === false) {
      return res.status(403).json({ error: 'Portal sekolah ini sedang dinonaktifkan oleh Admin Pemilik.' });
    }
    return res.json({ school: toPublicSchool(school) });
  });

  // =========================================================================
  // 1. TEACHER AUTHENTICATION (belajar.id)
  // =========================================================================
  app.post('/api/teacher/register', async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const subject = String(req.body?.subject || '').trim() || 'Umum';
      const nip = String(req.body?.nip || '').trim();
      const schoolIdInput = String(req.body?.schoolId || '').trim();
      const schoolSlugInput = String(req.body?.schoolSlug || '').trim().toLowerCase();
      const npsnInput = normalizeNpsn(req.body?.npsn);
      const schoolNameFallback = String(req.body?.school || '').trim();

      if (name.length < 3) {
        return res.status(400).json({ error: 'Nama lengkap guru minimal 3 karakter.' });
      }
      if (!isValidBelajarIdEmail(email)) {
        return res.status(400).json({
          error: 'Pendaftaran khusus menggunakan email resmi belajar.id (contoh: nama@guru.smk.belajar.id atau nama@belajar.id).',
        });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'Password minimal 6 karakter.' });
      }

      const store = await refreshStoreFromRemote(true);
      const existing = store.teachers.find((t) => t.email === email);
      if (existing) {
        if (existing.approvalStatus === 'pending') {
          return res.status(409).json({
            error: 'Email belajar.id ini sudah terdaftar dan masih menunggu persetujuan Admin Pengelola sekolah.',
          });
        }
        return res.status(409).json({ error: 'Email belajar.id ini sudah terdaftar. Silakan masuk (Login).' });
      }

      let matchedSchool: SchoolProfile | undefined;
      if (schoolIdInput || schoolSlugInput || npsnInput) {
        matchedSchool = store.schools.find(
          (s) =>
            (schoolIdInput && s.id === schoolIdInput) ||
            (schoolSlugInput && s.slug.toLowerCase() === schoolSlugInput) ||
            (npsnInput && normalizeNpsn(s.npsn).toLowerCase() === npsnInput.toLowerCase())
        );
        if (!matchedSchool) {
          return res.status(400).json({ error: 'Sekolah dengan NPSN/kode tersebut tidak ditemukan.' });
        }
        if (matchedSchool.active === false) {
          return res.status(403).json({ error: 'Pendaftaran untuk sekolah ini sedang ditutup oleh Admin Pemilik.' });
        }
      } else if (store.schools.some((s) => s.active !== false)) {
        return res.status(400).json({ error: 'Silakan cari dan verifikasi NPSN sekolah Anda terlebih dahulu sebelum mendaftar.' });
      }

      const hasSchoolAdmins = matchedSchool
        ? store.admins.some((a) => a.active !== false && a.schoolId === matchedSchool!.id)
        : store.admins.some((a) => a.active !== false);
      const needsApproval = Boolean(matchedSchool) || hasSchoolAdmins;
      const now = Date.now();

      const teacher = {
        id: `guru_${crypto.randomUUID().slice(0, 12)}`,
        name,
        email,
        nip: nip || undefined,
        subject,
        schoolId: matchedSchool?.id,
        school: matchedSchool?.name || schoolNameFallback || undefined,
        approvalStatus: needsApproval ? ('pending' as const) : ('approved' as const),
        active: true,
        passwordHash: hashPassword(password),
        createdAt: now,
        updatedAt: now,
      };

      store.teachers.push(teacher);
      await saveStoreAsync();

      if (needsApproval) {
        return res.status(201).json({
          pendingApproval: true,
          schoolName: teacher.school || 'Sekolah Terdaftar',
          message: `Pendaftaran akun guru berhasil dikirim ke ${teacher.school || 'sekolah Anda'}. Akun dapat digunakan setelah disetujui oleh Admin Pengelola sekolah.`,
        });
      }

      const token = signAuthToken({
        sub: teacher.id,
        role: 'teacher',
        email: teacher.email,
        name: teacher.name,
        schoolId: teacher.schoolId,
      });

      return res.status(201).json({
        token,
        teacher: {
          id: teacher.id,
          name: teacher.name,
          email: teacher.email,
          nip: teacher.nip,
          subject: teacher.subject,
          schoolId: teacher.schoolId,
          school: teacher.school,
        },
        school: matchedSchool ? toPublicSchool(matchedSchool) : undefined,
      });
    } catch (err) {
      console.error('Teacher register error:', err);
      return res.status(500).json({ error: 'Gagal mendaftarkan akun guru.' });
    }
  });

  app.post('/api/teacher/login', async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const schoolSlugInput = String(req.body?.schoolSlug || '').trim().toLowerCase();
      const schoolIdInput = String(req.body?.schoolId || '').trim();
      const npsnInput = normalizeNpsn(req.body?.npsn);

      if (!isValidBelajarIdEmail(email)) {
        return res.status(400).json({
          error: 'Gunakan email akun belajar.id Anda untuk login guru.',
        });
      }
      if (!password) {
        return res.status(400).json({ error: 'Password wajib diisi.' });
      }

      const store = await refreshStoreFromRemote();
      const hasActiveSchools = store.schools.some((s) => s.active !== false);
      let requestedSchool: SchoolProfile | undefined;
      if (schoolSlugInput || schoolIdInput || npsnInput) {
        requestedSchool = store.schools.find(
          (s) =>
            (schoolIdInput && s.id === schoolIdInput) ||
            (schoolSlugInput && s.slug.toLowerCase() === schoolSlugInput) ||
            (npsnInput && normalizeNpsn(s.npsn).toLowerCase() === npsnInput.toLowerCase())
        );
        if (!requestedSchool) {
          return res.status(404).json({ error: 'Sekolah dengan NPSN/kode tersebut tidak ditemukan.' });
        }
        if (requestedSchool.active === false) {
          return res.status(403).json({ error: 'Portal sekolah ini sedang dinonaktifkan oleh Admin Pemilik.' });
        }
      } else if (hasActiveSchools) {
        return res.status(400).json({
          error: 'Silakan masukkan dan verifikasi NPSN sekolah Anda terlebih dahulu sebelum login.',
        });
      }

      const teacher = store.teachers.find((t) => t.email === email);
      if (!teacher || !verifyPassword(password, teacher.passwordHash)) {
        return res.status(401).json({ error: 'Email belajar.id atau password salah.' });
      }
      if (teacher.active === false) {
        return res.status(403).json({ error: 'Akun guru Anda sedang dinonaktifkan oleh Admin sekolah.' });
      }
      if (teacher.approvalStatus === 'pending') {
        return res.status(403).json({
          error: `Akun Anda masih menunggu persetujuan Admin Pengelola ${teacher.school || 'sekolah Anda'}.`,
        });
      }
      if (teacher.approvalStatus === 'rejected') {
        return res.status(403).json({
          error: teacher.rejectionReason
            ? `Pendaftaran akun guru ditolak: ${teacher.rejectionReason}`
            : 'Pendaftaran akun guru Anda ditolak oleh Admin Pengelola sekolah.',
        });
      }

      if (requestedSchool) {
        if (!teacher.schoolId || teacher.schoolId !== requestedSchool.id) {
          return res.status(403).json({
            error: teacher.schoolId
              ? `Akun guru Anda terdaftar di ${teacher.school || 'sekolah lain'}, bukan di ${requestedSchool.name}.`
              : `Akun guru Anda belum ditautkan ke sekolah ${requestedSchool.name}. Hubungi Admin Pengelola sekolah Anda.`,
          });
        }
      }

      const teacherSchool = teacher.schoolId
        ? store.schools.find((s) => s.id === teacher.schoolId)
        : undefined;
      if (teacherSchool && teacherSchool.active === false) {
        return res.status(403).json({ error: 'Portal sekolah Anda sedang dinonaktifkan oleh Admin Pemilik.' });
      }

      const token = signAuthToken({
        sub: teacher.id,
        role: 'teacher',
        email: teacher.email,
        name: teacher.name,
        schoolId: teacher.schoolId,
      });

      return res.json({
        token,
        teacher: {
          id: teacher.id,
          name: teacher.name,
          email: teacher.email,
          nip: teacher.nip,
          subject: teacher.subject,
          schoolId: teacher.schoolId,
          school: teacherSchool?.name || teacher.school,
        },
        school: teacherSchool ? toPublicSchool(teacherSchool) : undefined,
      });
    } catch (err) {
      console.error('Teacher login error:', err);
      return res.status(500).json({ error: 'Gagal melakukan login guru.' });
    }
  });

  app.get('/api/teacher/me', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const teacher = store.teachers.find((t) => t.id === req.auth?.sub);
    if (!teacher) {
      return res.status(404).json({ error: 'Akun guru tidak ditemukan.' });
    }
    const teacherSchool = teacher.schoolId
      ? store.schools.find((s) => s.id === teacher.schoolId)
      : undefined;
    return res.json({
      teacher: {
        id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        nip: teacher.nip,
        subject: teacher.subject,
        schoolId: teacher.schoolId || '',
        school: teacherSchool?.name || teacher.school,
      },
      school: teacherSchool ? toPublicSchool(teacherSchool) : undefined,
    });
  });

  // =========================================================================
  // 2. SERVER-SIDE GEMINI AI QUESTION GENERATOR & ESSAY GRADING ASSISTANT
  // =========================================================================
  app.post('/api/ai/extract-document', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const fileName = String(req.body?.fileName || '').trim();
      const base64DataRaw = String(req.body?.base64Data || '').trim();
      if (!fileName || !base64DataRaw) {
        return res.status(400).json({ error: 'File dokumen Word tidak valid atau kosong.' });
      }

      const base64Clean = base64DataRaw.includes(',') ? base64DataRaw.split(',').pop() || '' : base64DataRaw;
      const buffer = Buffer.from(base64Clean, 'base64');
      if (buffer.length === 0) {
        return res.status(400).json({ error: 'Isi file dokumen kosong.' });
      }
      if (buffer.length > 10 * 1024 * 1024) {
        return res.status(400).json({ error: 'Ukuran file maksimal 10 MB.' });
      }

      const { text, format } = await extractTextFromWordBuffer(fileName, buffer);
      if (!text || text.length < 10) {
        return res.status(422).json({
          error:
            'Tidak ditemukan teks yang dapat dibaca pada file ini. Pastikan dokumen Word berisi teks (bukan gambar hasil scan) dan tidak terkunci password.',
        });
      }

      const trimmedText = text.slice(0, 80000);
      const wordCount = trimmedText.split(/\s+/).filter(Boolean).length;

      return res.json({
        fileName,
        format,
        text: trimmedText,
        charCount: trimmedText.length,
        wordCount,
        truncated: text.length > 80000,
      });
    } catch (err: unknown) {
      console.error('Extract document error:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal membaca dokumen Word. Pastikan file berformat .doc atau .docx yang tidak rusak.';
      return res.status(400).json({ error: message });
    }
  });

  app.post('/api/ai/generate-questions', requireTeacher, async (req: AuthedRequest, res) => {
    const teacherKey = (req.auth?.email || req.auth?.sub || 'teacher').toLowerCase();
    const quota = checkTeacherAiQuota(teacherKey);
    if (quota.allowed === false) {
      return res.status(quota.status).json({ error: quota.error });
    }
    teacherAiInFlight.add(teacherKey);
    try {
      // Support legacy { topic, count }, topic-based, copy-paste text, and Word/Doc extraction
      const kelas = String(req.body?.kelas || '').trim();
      const mapel = String(req.body?.mapel || req.body?.topic || '').trim();
      const difficulty = String(req.body?.difficulty || 'Sedang').trim();
      const specificMaterial = String(req.body?.specificMaterial || '').trim();
      const sourceModeRaw = String(req.body?.sourceMode || 'topic').trim().toLowerCase();
      const sourceMode: 'topic' | 'text' | 'word' =
        sourceModeRaw === 'text' ? 'text' : sourceModeRaw === 'word' ? 'word' : 'topic';
      const sourceTextRaw = String(req.body?.sourceText || '').trim();
      const sourceText = sourceTextRaw.slice(0, 80000);
      const sourceActionRaw = String(req.body?.sourceAction || 'auto').trim().toLowerCase();
      const sourceAction: 'auto' | 'generate' | 'extract' =
        sourceActionRaw === 'generate' ? 'generate' : sourceActionRaw === 'extract' ? 'extract' : 'auto';
      const extractAllFromSource = Boolean(req.body?.extractAllFromSource);

      const questionTypeRaw = String(req.body?.questionType || 'PG').trim().toUpperCase();
      const questionType: PackageQuestionMode =
        questionTypeRaw === 'ESAY'
          ? 'ESAY'
          : questionTypeRaw === 'PG+ESAY'
          ? 'PG+ESAY'
          : 'PG';

      const maxAllowedTotal = questionType === 'PG' ? 50 : questionType === 'ESAY' ? 20 : 70;
      const rawCount = Number(req.body?.count || 5);
      const count = Math.min(maxAllowedTotal, Math.max(1, Number.isFinite(rawCount) ? Math.round(rawCount) : 5));

      let pgCount = 0;
      let essayCount = 0;
      if (questionType === 'PG') {
        pgCount = Math.min(50, Math.max(1, count));
      } else if (questionType === 'ESAY') {
        essayCount = Math.min(20, Math.max(1, count));
      } else {
        if (req.body?.pgCount !== undefined || req.body?.essayCount !== undefined) {
          pgCount = Math.min(50, Math.max(1, Number(req.body.pgCount) || 1));
          essayCount = Math.min(20, Math.max(1, Number(req.body.essayCount) || 1));
        } else {
          essayCount = Math.min(20, Math.max(1, Math.floor(count * 0.3)));
          pgCount = Math.min(50, Math.max(1, count - essayCount));
        }
      }

      if (!mapel && sourceMode === 'topic') {
        return res.status(400).json({ error: 'Mata pelajaran atau topik materi wajib diisi.' });
      }
      if ((sourceMode === 'text' || sourceMode === 'word') && sourceText.length < 20) {
        return res.status(400).json({
          error:
            sourceMode === 'word'
              ? 'Isi dokumen Word kosong atau terlalu singkat (minimal 20 karakter).'
              : 'Teks yang ditempel terlalu singkat (minimal 20 karakter).',
        });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY belum dikonfigurasi di Settings > Secrets.',
        });
      }

      const resolvedMapel = mapel || 'Umum';
      const levelContext = kelas ? `Kelas ${kelas}` : 'Sekolah Menengah (SMA/SMK/SMP)';
      const materialContext =
        sourceMode === 'topic'
          ? specificMaterial
            ? `Materi spesifik yang wajib diujikan: "${specificMaterial}".`
            : 'Cakup kompetensi inti kurikulum terbaru (Kurikulum Merdeka) untuk mata pelajaran dan jenjang kelas tersebut.'
          : specificMaterial
          ? `Fokus tambahan dari guru: "${specificMaterial}".`
          : '';

      const difficultyGuide =
        difficulty === 'Mudah'
          ? 'Mudah (LOTS: C1 Mengingat - C2 Memahami, konsep dasar jelas).'
          : difficulty === 'Sulit'
          ? 'Sulit (HOTS: C4 Menganalisis - C6 Mencipta, berbasis studi kasus/kontekstual dan penalaran kritis).'
          : difficulty === 'Campuran'
          ? 'Campuran proporsional antara Mudah (C1-C2), Sedang (C3), dan Sulit HOTS (C4-C5).'
          : 'Sedang (MOTS: C3 Menerapkan, aplikasi konsep pada masalah nyata).';

      const sourceInstruction =
        sourceMode === 'topic'
          ? ''
          : sourceAction === 'generate'
          ? 'INSTRUKSI SUMBER TEKS/DOKUMEN: Susun butir soal BARU yang seluruh fakta, konsep, dan konteksnya bersumber akurat dari TEKS SUMBER di bawah ini.'
          : sourceAction === 'extract'
          ? 'INSTRUKSI EKSTRAKSI SOAL: Ekstrak dan rapikan butir-butir soal yang sudah ada di dalam TEKS SUMBER di bawah ini menjadi format ujian terstruktur. Pertahankan inti pertanyaan/opsi dari teks asli, perbaiki penomoran/opsi (A., B., C., D./E.), dan lengkapi kunci jawaban, pembahasan, serta rubrik penilaian jika belum tersedia pada teks sumber.'
          : 'INSTRUKSI DETEKSI CERDAS SUMBER: Periksa isi TEKS SUMBER di bawah ini. Jika teks sudah berupa daftar pertanyaan/soal ujian, ekstrak & rapikan soal-soal tersebut ke format JSON terstruktur (lengkapi kunci jawaban, pembahasan, & rubrik bila kosong); jika teks berupa materi bacaan/modul/artikel, buatlah butir soal baru yang akurat berdasarkan teks tersebut.';

      const sourceBlock =
        sourceMode === 'topic'
          ? ''
          : `\n=== AWAL TEKS SUMBER (${sourceMode === 'word' ? 'DOKUMEN WORD' : 'COPY-PASTE TEKS'}) ===\n${sourceText}\n=== AKHIR TEKS SUMBER ===`;

      const questionSchema = {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            type: {
              type: Type.STRING,
              description: 'Jenis soal: PG atau ESAY.',
            },
            question: {
              type: Type.STRING,
              description: 'Teks pertanyaan soal ujian yang jelas dan bebas ambiguitas.',
            },
            options: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Daftar opsi jawaban (A., B., C., D.) untuk PG, atau [] untuk ESAY.',
            },
            answer: {
              type: Type.STRING,
              description: 'Huruf kunci jawaban (A/B/C/D/E) untuk PG, atau jawaban uraian ideal untuk ESAY.',
            },
            rubric: {
              type: Type.STRING,
              description: 'Pedoman penskoran / rubrik penilaian khusus soal ESAY.',
            },
            explanation: {
              type: Type.STRING,
              description: 'Pembahasan singkat mengapa jawaban tersebut benar.',
            },
            cognitiveLevel: {
              type: Type.STRING,
              description: 'Level kognitif Taksonomi Bloom (C1-C6).',
            },
            topicTag: {
              type: Type.STRING,
              description: 'Sub-topik materi singkat.',
            },
            maxScore: {
              type: Type.NUMBER,
              description: 'Bobot skor maksimal butir soal.',
            },
          },
          required: ['type', 'question', 'answer'],
        },
      };

      // Special single-pass extraction when teacher requests extracting all questions found in pasted text / Word file
      if (sourceMode !== 'topic' && sourceAction === 'extract' && extractAllFromSource) {
        const typeFilterGuide =
          questionType === 'PG'
            ? 'Konversi atau ekstrak soal bertipe Pilihan Ganda (type: "PG") dengan 4-5 opsi (A., B., C., D./E.) dan kunci jawaban huruf tunggal (A/B/C/D/E). Maksimal 50 soal.'
            : questionType === 'ESAY'
            ? 'Konversi atau ekstrak soal bertipe Esay / Uraian (type: "ESAY") dengan options [], kunci jawaban uraian ideal pada answer, dan rubric penskoran. Maksimal 20 soal.'
            : 'Ekstrak semua soal PG (type: "PG", maks 50) dan Esay (type: "ESAY", maks 20) sesuai jenis soal yang ada pada teks sumber.';

        const extractPrompt = [
          `Susun dan ekstrak seluruh butir soal dari teks/dokumen berikut dalam Bahasa Indonesia.`,
          `Mata Pelajaran: ${resolvedMapel}`,
          `Sasaran Jenjang: ${levelContext}`,
          `Tingkat Kesulitan Referensi: ${difficultyGuide}`,
          materialContext,
          sourceInstruction,
          typeFilterGuide,
          `Setiap soal wajib menyertakan cognitiveLevel (misal C2, C3, C4), topicTag (sub-topik singkat), explanation (pembahasan ringkas), dan maxScore (10 untuk PG, 20 untuk ESAY).`,
          sourceBlock,
        ]
          .filter(Boolean)
          .join('\n');

        const response = await callGeminiWithRetry(() =>
          getGeminiClient().models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: extractPrompt,
            config: {
              systemInstruction:
                'Anda adalah pakar evaluasi pembelajaran dan parser soal ujian Kurikulum Merdeka Indonesia. Selalu kembalikan JSON array valid sesuai skema tanpa teks tambahan di luar JSON.',
              responseMimeType: 'application/json',
              responseSchema: questionSchema,
            },
          })
        );

        const parsed = JSON.parse((response.text ?? '[]').trim());
        let sanitized = sanitizeQuestions(Array.isArray(parsed) ? parsed : []);
        if (questionType === 'PG') {
          sanitized = sanitized.map((q) => ({ ...q, type: 'PG' as const })).slice(0, 50);
        } else if (questionType === 'ESAY') {
          sanitized = sanitized.map((q) => ({ ...q, type: 'ESAY' as const })).slice(0, 20);
        } else {
          const pgPart = sanitized.filter((q) => q.type === 'PG').slice(0, 50);
          const esPart = sanitized.filter((q) => q.type === 'ESAY').slice(0, 20);
          sanitized = [...pgPart, ...esPart];
        }
        recordTeacherAiUsage(teacherKey);
        return res.json({ questions: sanitized });
      }

      const splitIntoBatches = (total: number, maxPerBatch: number): number[] => {
        if (total <= 0) return [];
        const numBatches = Math.ceil(total / maxPerBatch);
        const base = Math.floor(total / numBatches);
        const rem = total % numBatches;
        return Array.from({ length: numBatches }, (_, i) => base + (i < rem ? 1 : 0));
      };

      const generateBatch = async (
        batchType: 'PG' | 'ESAY',
        batchCount: number,
        batchIdx: number,
        totalBatches: number
      ): Promise<QuestionItem[]> => {
        const typeInstruction =
          batchType === 'PG'
            ? `Buat tepat ${batchCount} soal bertipe Pilihan Ganda (type: "PG") dengan 4 atau 5 opsi jawaban (berawalan A., B., C., D. atau A. sampai E.) dan kunci jawaban huruf tunggal (A/B/C/D/E).`
            : `Buat tepat ${batchCount} soal bertipe Esay / Uraian (type: "ESAY") dengan options berupa array kosong [], kunci jawaban uraian ideal pada field answer, dan pedoman penskoran terperinci pada field rubric.`;

        const batchNote =
          totalBatches > 1
            ? `Ini adalah paket bagian ${batchIdx + 1} dari ${totalBatches} untuk tipe ${batchType}. Variasikan konteks kasus, sudut pandang, dan sub-topik agar tidak ada soal yang sama atau mirip dengan bagian lain.`
            : '';

        const prompt = [
          `Susun paket soal ujian resmi dalam Bahasa Indonesia.`,
          `Mata Pelajaran: ${resolvedMapel}`,
          `Sasaran Jenjang: ${levelContext}`,
          `Tingkat Kesulitan: ${difficultyGuide}`,
          materialContext,
          sourceInstruction,
          typeInstruction,
          batchNote,
          `Setiap soal wajib menyertakan cognitiveLevel (misal C2, C3, C4), topicTag (sub-topik singkat), explanation (pembahasan pedagogis ringkas), dan maxScore (${batchType === 'ESAY' ? 20 : 10}).`,
          sourceBlock,
        ]
          .filter(Boolean)
          .join('\n');

        const response = await callGeminiWithRetry(() =>
          getGeminiClient().models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              systemInstruction:
                'Anda adalah pakar evaluasi pembelajaran dan penyusun soal ujian Kurikulum Merdeka Indonesia. Selalu kembalikan JSON array valid sesuai skema tanpa teks tambahan di luar JSON.',
              responseMimeType: 'application/json',
              responseSchema: questionSchema,
            },
          })
        );

        const parsed = JSON.parse((response.text ?? '[]').trim());
        const sanitized = sanitizeQuestions(Array.isArray(parsed) ? parsed : []);
        return sanitized.map((q) => ({ ...q, type: batchType }));
      };

      const pgBatches = splitIntoBatches(pgCount, 18);
      const essayBatches = splitIntoBatches(essayCount, 10);

      // Run batches sequentially with brief spacing to avoid bursting Gemini rate limits
      const pgResults: QuestionItem[][] = [];
      for (let i = 0; i < pgBatches.length; i++) {
        if (i > 0) await sleep(400);
        pgResults.push(await generateBatch('PG', pgBatches[i], i, pgBatches.length));
      }

      const essayResults: QuestionItem[][] = [];
      for (let i = 0; i < essayBatches.length; i++) {
        if (i > 0 || pgResults.length > 0) await sleep(400);
        essayResults.push(await generateBatch('ESAY', essayBatches[i], i, essayBatches.length));
      }

      const questions = [
        ...pgResults.flat().slice(0, pgCount),
        ...essayResults.flat().slice(0, essayCount),
      ];

      recordTeacherAiUsage(teacherKey);
      return res.json({ questions });
    } catch (err: unknown) {
      console.error('Gemini generate-questions error:', err);
      const formatted = formatGeminiError(err, 'Gagal membuat soal AI.');
      return res.status(formatted.status).json({ error: formatted.message });
    } finally {
      teacherAiInFlight.delete(teacherKey);
    }
  });

  app.post('/api/ai/grade-essay', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const question = String(req.body?.question || '').trim();
      const referenceAnswer = String(req.body?.referenceAnswer || '').trim();
      const rubric = String(req.body?.rubric || '').trim();
      const studentAnswer = String(req.body?.studentAnswer || '').trim();
      const maxScore = Math.max(1, Number(req.body?.maxScore || 20));

      if (!question) {
        return res.status(400).json({ error: 'Pertanyaan soal wajib disertakan.' });
      }
      if (!studentAnswer) {
        return res.json({
          suggestedScore: 0,
          feedback: 'Siswa belum menuliskan jawaban pada butir soal esay ini.',
        });
      }
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: 'GEMINI_API_KEY belum dikonfigurasi di Settings > Secrets.',
        });
      }

      const prompt = [
        `Evaluasi jawaban esay siswa berikut ini secara objektif dan konstruktif.`,
        `Pertanyaan: ${question}`,
        `Kunci Jawaban Acuan: ${referenceAnswer || '(Tidak disediakan, nilai berdasarkan ketepatan konsep ilmiah)'}`,
        `Rubrik Penskoran: ${rubric || 'Nilai ketepatan konsep, kelengkapan argumen, dan kejelasan uraian.'}`,
        `Skor Maksimal: ${maxScore}`,
        `Jawaban Siswa: "${studentAnswer}"`,
        `Berikan suggestedScore berupa angka antara 0 sampai ${maxScore} dan feedback membangun dalam Bahasa Indonesia (2-3 kalimat) yang langsung menyapa siswa.`,
      ].join('\n');

      const response = await callGeminiWithRetry(() =>
        getGeminiClient().models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction:
              'Anda adalah asisten penilaian guru Indonesia yang adil, teliti, dan suportif.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                suggestedScore: {
                  type: Type.NUMBER,
                  description: `Skor rekomendasi antara 0 hingga ${maxScore}.`,
                },
                feedback: {
                  type: Type.STRING,
                  description: 'Umpan balik konstruktif dalam Bahasa Indonesia.',
                },
              },
              required: ['suggestedScore', 'feedback'],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        suggestedScore?: number;
        feedback?: string;
      };
      const score = Math.max(0, Math.min(maxScore, Math.round((Number(parsed.suggestedScore) || 0) * 10) / 10));
      return res.json({
        suggestedScore: score,
        feedback: String(parsed.feedback || 'Jawaban telah dievaluasi.').trim(),
      });
    } catch (err: unknown) {
      console.error('Gemini grade-essay error:', err);
      const formatted = formatGeminiError(err, 'Gagal menganalisis jawaban esay.');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // =========================================================================
  // 3. TEACHER QUESTION BANKS & PUBLISH WORKFLOW
  // =========================================================================
  app.get('/api/teacher/packages', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const teacherId = req.auth!.sub;
    const packages = store.packages
      .filter((p) => p.teacherId === teacherId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((p) => {
        const subs = store.submissions.filter((s) => s.packageId === p.id);
        const pendingCount = subs.filter((s) => s.status === 'needs_review').length;
        return {
          ...p,
          submissionCount: subs.length,
          pendingGradingCount: pendingCount,
        };
      });
    return res.json({ packages });
  });

  app.post('/api/teacher/packages', requireTeacher, async (req: AuthedRequest, res) => {
    try {
      const store = await refreshStoreFromRemote(true);
      const teacher = store.teachers.find((t) => t.id === req.auth!.sub);
      if (!teacher) {
        return res.status(404).json({ error: 'Akun guru tidak ditemukan.' });
      }

      const id = String(req.body?.id || '').trim();
      const mapel = String(req.body?.mapel || '').trim();
      const kelas = String(req.body?.kelas || '').trim();
      const title = String(req.body?.title || '').trim() || `${mapel} · ${kelas}`;
      const difficulty = (String(req.body?.difficulty || 'Sedang').trim() as DifficultyLevel) || 'Sedang';
      const specificMaterial = String(req.body?.specificMaterial || '').trim();
      const questionModeRaw = String(req.body?.questionMode || 'PG').toUpperCase();
      const questionMode: PackageQuestionMode =
        questionModeRaw === 'ESAY' ? 'ESAY' : questionModeRaw === 'PG+ESAY' ? 'PG+ESAY' : 'PG';
      const kkm = Math.min(100, Math.max(1, Number(req.body?.kkm) || 75));
      const publishNow = Boolean(req.body?.publish);
      const requestedScope = req.body?.publishScope === 'daily_direct' ? 'daily_direct' : 'admin_scheduled';
      const rawQuestions = Array.isArray(req.body?.questions) ? req.body.questions : [];
      const questions = sanitizeQuestions(rawQuestions);

      if (!mapel || !kelas) {
        return res.status(400).json({ error: 'Kelas dan Mata Pelajaran wajib diisi.' });
      }
      if (questions.length === 0) {
        return res.status(400).json({ error: 'Minimal harus ada 1 butir soal di dalam paket.' });
      }

      const now = Date.now();
      if (id) {
        const idx = store.packages.findIndex((p) => p.id === id && p.teacherId === teacher.id);
        if (idx === -1) {
          return res.status(404).json({ error: 'Paket soal tidak ditemukan.' });
        }
        const existing = store.packages[idx];
        const nextStatus: 'draft' | 'published' = publishNow ? 'published' : existing.status;
        const nextScope: 'admin_scheduled' | 'daily_direct' | undefined = publishNow
          ? requestedScope
          : existing.publishScope;
        const updated: QuestionPackage = {
          ...existing,
          title,
          kelas,
          mapel,
          difficulty,
          specificMaterial,
          questionMode,
          kkm,
          questions,
          status: nextStatus,
          publishScope: nextScope,
          updatedAt: now,
          publishedAt: nextStatus === 'published' ? existing.publishedAt || now : existing.publishedAt,
        };
        store.packages[idx] = updated;
        await saveStoreAsync();
        return res.json({ package: updated });
      }

      const created: QuestionPackage = {
        id: `pkg_${crypto.randomUUID().slice(0, 12)}`,
        schoolId: teacher.schoolId,
        schoolName: teacher.school,
        teacherId: teacher.id,
        teacherName: teacher.name,
        teacherEmail: teacher.email,
        title,
        kelas,
        mapel,
        difficulty,
        specificMaterial,
        questionMode,
        kkm,
        status: publishNow ? 'published' : 'draft',
        publishScope: publishNow ? requestedScope : undefined,
        questions,
        adoptedCount: 0,
        adoptedExamIds: [],
        createdAt: now,
        updatedAt: now,
        publishedAt: publishNow ? now : undefined,
      };

      store.packages.unshift(created);
      await saveStoreAsync();
      return res.status(201).json({ package: created });
    } catch (err) {
      console.error('Save teacher package error:', err);
      return res.status(500).json({ error: 'Gagal menyimpan bank soal.' });
    }
  });

  app.post('/api/teacher/packages/:id/publish', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const pkg = store.packages.find((p) => p.id === req.params.id && p.teacherId === req.auth!.sub);
    if (!pkg) {
      return res.status(404).json({ error: 'Paket soal tidak ditemukan.' });
    }
    if (pkg.questions.length === 0) {
      return res.status(400).json({ error: 'Tidak dapat mempublish paket yang belum memiliki butir soal.' });
    }
    const desired = req.body?.publish !== undefined ? Boolean(req.body.publish) : pkg.status !== 'published';
    pkg.status = desired ? 'published' : 'draft';
    if (desired) {
      pkg.publishScope = 'admin_scheduled';
    } else if (pkg.directShare) {
      pkg.directShare.active = false;
    }
    pkg.updatedAt = Date.now();
    if (desired && !pkg.publishedAt) {
      pkg.publishedAt = Date.now();
    }
    await saveStoreAsync();
    return res.json({ package: pkg });
  });

  app.post('/api/teacher/packages/:id/share-daily', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const pkg = store.packages.find((p) => p.id === req.params.id && p.teacherId === req.auth!.sub);
    if (!pkg) {
      return res.status(404).json({ error: 'Paket soal tidak ditemukan.' });
    }
    if (pkg.questions.length === 0) {
      return res.status(400).json({ error: 'Tidak dapat membagikan paket yang belum memiliki butir soal.' });
    }

    const targetClasses = sanitizeTargetClasses(req.body?.targetClasses);
    if (targetClasses.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 kelas target untuk Ulangan Harian.' });
    }

    const rawDate = String(req.body?.date || '').trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : new Date().toISOString().slice(0, 10);
    const rawDuration = Number(req.body?.duration);
    const duration = Number.isFinite(rawDuration) ? Math.min(300, Math.max(5, Math.round(rawDuration))) : 60;
    const token = String(req.body?.token || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    if (token.length < 3 || token.length > 16) {
      return res.status(400).json({ error: 'Token Ulangan Harian wajib 3–16 karakter (huruf/angka).' });
    }
    const pin = String(req.body?.pin || '1234').trim().slice(0, 16) || '1234';
    if (pin.length < 3) {
      return res.status(400).json({ error: 'PIN pengawas minimal 3 karakter.' });
    }
    const camera = Boolean(req.body?.camera);
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : true;

    const now = Date.now();
    pkg.status = 'published';
    pkg.publishScope = 'daily_direct';
    pkg.publishedAt = pkg.publishedAt || now;
    pkg.directShare = {
      targetClasses,
      date,
      duration,
      token,
      pin,
      camera,
      active,
      sharedAt: now,
    };
    pkg.updatedAt = now;
    await saveStoreAsync();
    return res.json({ package: pkg });
  });

  app.post('/api/teacher/packages/:id/daily-toggle', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const pkg = store.packages.find((p) => p.id === req.params.id && p.teacherId === req.auth!.sub);
    if (!pkg) {
      return res.status(404).json({ error: 'Paket soal tidak ditemukan.' });
    }
    if (!pkg.directShare) {
      return res.status(400).json({ error: 'Paket ini belum pernah dibagikan sebagai Ulangan Harian.' });
    }
    const nextActive = req.body?.active !== undefined ? Boolean(req.body.active) : !pkg.directShare.active;
    pkg.directShare.active = nextActive;
    if (nextActive) {
      pkg.status = 'published';
      pkg.publishScope = 'daily_direct';
    }
    pkg.updatedAt = Date.now();
    await saveStoreAsync();
    return res.json({ package: pkg });
  });

  app.delete('/api/teacher/packages/:id', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const idx = store.packages.findIndex((p) => p.id === req.params.id && p.teacherId === req.auth!.sub);
    if (idx === -1) {
      return res.status(404).json({ error: 'Paket soal tidak ditemukan.' });
    }
    store.packages.splice(idx, 1);
    await saveStoreAsync();
    return res.json({ ok: true });
  });

  // =========================================================================
  // 4. TEACHER GRADING, FEEDBACK & ANALYTICS
  // =========================================================================
  app.get('/api/teacher/submissions', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const teacherId = req.auth!.sub;
    const teacherPackageIds = new Set(store.packages.filter((p) => p.teacherId === teacherId).map((p) => p.id));
    const packageFilter = String(req.query.packageId || '').trim();

    const submissions = store.submissions
      .filter((s) => teacherPackageIds.has(s.packageId) && (!packageFilter || s.packageId === packageFilter))
      .sort((a, b) => b.submittedAt - a.submittedAt);

    return res.json({ submissions });
  });

  app.put('/api/teacher/submissions/:id/grade', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const teacher = store.teachers.find((t) => t.id === req.auth!.sub);
    if (!teacher) {
      return res.status(404).json({ error: 'Akun guru tidak ditemukan.' });
    }

    const sub = store.submissions.find((s) => s.id === req.params.id);
    if (!sub) {
      return res.status(404).json({ error: 'Data jawaban siswa tidak ditemukan.' });
    }

    const pkg = store.packages.find((p) => p.id === sub.packageId && p.teacherId === teacher.id);
    if (!pkg) {
      return res.status(403).json({ error: 'Anda tidak memiliki akses menilai paket soal ini.' });
    }

    const gradesInput = Array.isArray(req.body?.grades) ? req.body.grades : [];
    const gradeMap = new Map<string, { score?: number; feedback?: string }>();
    for (const g of gradesInput) {
      if (g && typeof g.questionId === 'string') {
        gradeMap.set(g.questionId, {
          score: g.score !== undefined ? Number(g.score) : undefined,
          feedback: typeof g.feedback === 'string' ? g.feedback.trim() : undefined,
        });
      }
    }

    for (const ans of sub.answers) {
      const update = gradeMap.get(ans.questionId);
      if (update) {
        if (update.score !== undefined && Number.isFinite(update.score)) {
          ans.score = Math.max(0, Math.min(ans.maxScore, update.score));
          ans.gradedBy = 'teacher';
        }
        if (update.feedback !== undefined) {
          ans.feedback = update.feedback;
        }
      }
    }

    sub.overallFeedback = String(req.body?.overallFeedback ?? sub.overallFeedback ?? '').trim();
    sub.gradedAt = Date.now();
    sub.gradedByTeacherId = teacher.id;
    sub.gradedByTeacherName = teacher.name;

    recalculateSubmissionScores(sub);
    // Once teacher explicitly submits grading review, mark graded
    sub.status = 'graded';
    await saveStoreAsync();

    return res.json({ submission: sub });
  });

  app.get('/api/teacher/analytics', requireTeacher, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const teacherId = req.auth!.sub;
    const teacherPackages = store.packages.filter((p) => p.teacherId === teacherId);
    const packageId = String(req.query.packageId || '').trim();
    const kelasFilter = String(req.query.kelas || '').trim();
    const kkmOverride = Number(req.query.kkm);

    const targetPackages = packageId
      ? teacherPackages.filter((p) => p.id === packageId)
      : teacherPackages;
    const targetPackageIds = new Set(targetPackages.map((p) => p.id));

    const submissions = store.submissions.filter(
      (s) =>
        targetPackageIds.has(s.packageId) &&
        (!kelasFilter || s.studentClass.toLowerCase() === kelasFilter.toLowerCase())
    );

    const activePkg = packageId ? teacherPackages.find((p) => p.id === packageId) : targetPackages[0];
    const kkm = Number.isFinite(kkmOverride) && kkmOverride > 0 ? kkmOverride : activePkg?.kkm || 75;

    const totalParticipants = submissions.length;
    const scores = submissions.map((s) => s.totalScore);
    const averageScore =
      totalParticipants > 0
        ? Math.round((scores.reduce((acc, v) => acc + v, 0) / totalParticipants) * 10) / 10
        : 0;
    const highestScore = totalParticipants > 0 ? Math.max(...scores) : 0;
    const lowestScore = totalParticipants > 0 ? Math.min(...scores) : 0;
    const passedCount = submissions.filter((s) => s.totalScore >= kkm).length;
    const passRate = totalParticipants > 0 ? Math.round((passedCount / totalParticipants) * 1000) / 10 : 0;
    const pendingReviewCount = submissions.filter((s) => s.status === 'needs_review').length;

    const brackets = [
      { label: '0 - 49', min: 0, max: 49.99, count: 0 },
      { label: '50 - 64', min: 50, max: 64.99, count: 0 },
      { label: '65 - 74', min: 65, max: 74.99, count: 0 },
      { label: '75 - 84', min: 75, max: 84.99, count: 0 },
      { label: '85 - 100', min: 85, max: 100, count: 0 },
    ];
    for (const sc of scores) {
      const b = brackets.find((item) => sc >= item.min && sc <= item.max);
      if (b) b.count += 1;
    }

    const classMap = new Map<string, { kelas: string; count: number; total: number; passed: number }>();
    for (const s of submissions) {
      const cls = s.studentClass || 'Umum';
      const entry = classMap.get(cls) || { kelas: cls, count: 0, total: 0, passed: 0 };
      entry.count += 1;
      entry.total += s.totalScore;
      if (s.totalScore >= kkm) entry.passed += 1;
      classMap.set(cls, entry);
    }
    const classBreakdown = Array.from(classMap.values())
      .map((c) => ({
        kelas: c.kelas,
        count: c.count,
        averageScore: Math.round((c.total / c.count) * 10) / 10,
        passRate: Math.round((c.passed / c.count) * 1000) / 10,
      }))
      .sort((a, b) => a.kelas.localeCompare(b.kelas));

    // Item analysis for activePkg (or chosen packageId)
    const itemAnalysis = (activePkg ? activePkg.questions : []).map((q, idx) => {
      const relatedAnswers = submissions
        .filter((s) => s.packageId === activePkg!.id)
        .map((s) => s.answers.find((a) => a.questionId === q.id))
        .filter((a): a is AnswerGrade => Boolean(a));

      const attemptCount = relatedAnswers.length;
      const avgRatio =
        attemptCount > 0
          ? relatedAnswers.reduce((acc, a) => acc + (a.maxScore > 0 ? a.score / a.maxScore : 0), 0) / attemptCount
          : 0;
      const accuracyPct = Math.round(avgRatio * 1000) / 10;
      const difficultyCategory =
        attemptCount === 0
          ? 'Belum Ada Data'
          : accuracyPct >= 70
          ? 'Mudah'
          : accuracyPct >= 30
          ? 'Sedang'
          : 'Sukar';

      const distractorCounts: Record<string, number> = {};
      if (q.type === 'PG') {
        for (const a of relatedAnswers) {
          const letter = (a.studentAnswer || '-').trim().toUpperCase().charAt(0) || '-';
          distractorCounts[letter] = (distractorCounts[letter] || 0) + 1;
        }
      }

      return {
        index: idx + 1,
        questionId: q.id,
        type: q.type,
        question: q.question,
        answer: q.answer,
        maxScore: q.maxScore,
        attemptCount,
        accuracyPct,
        difficultyCategory,
        distractorCounts,
      };
    });

    return res.json({
      kkm,
      summary: {
        totalParticipants,
        averageScore,
        highestScore,
        lowestScore,
        passedCount,
        passRate,
        pendingReviewCount,
      },
      distribution: brackets.map(({ label, count }) => ({ label, count })),
      classBreakdown,
      itemAnalysis,
      studentRows: submissions.map((s) => ({
        id: s.id,
        studentId: s.studentId,
        studentName: s.studentName,
        studentNis: s.studentNis || '-',
        studentClass: s.studentClass,
        packageTitle: s.packageTitle,
        pgScore: s.pgScore,
        pgMaxScore: s.pgMaxScore,
        essayScore: s.essayScore,
        essayMaxScore: s.essayMaxScore,
        totalScore: s.totalScore,
        passed: s.totalScore >= kkm,
        status: s.status,
        overallFeedback: s.overallFeedback,
        submittedAt: s.submittedAt,
      })),
    });
  });

  // =========================================================================
  // 5. ADMIN PENGELOLA & SUPER ADMIN (PEMILIK) AUTHENTICATION + CRUD
  // =========================================================================
  app.get('/api/admin/auth-status', async (_req, res) => {
    const store = await refreshStoreFromRemote();
    const hasEnv = Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim());
    const hasClaimed = Boolean(store.adminPasswordHash);
    const hasManagers = store.admins.some((a) => a.active !== false);
    return res.json({
      configured: hasEnv || hasClaimed || hasManagers,
      hasManagers,
      source: hasManagers ? 'managers' : hasEnv ? 'env' : hasClaimed ? 'claimed' : 'unclaimed',
    });
  });

  app.post('/api/admin/claim', async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim()) {
      return res.status(409).json({ error: 'Password admin sudah dikonfigurasi di server.' });
    }
    if (store.adminPasswordHash || store.admins.length > 0) {
      return res.status(409).json({ error: 'Akun admin pengelola sudah dikonfigurasi.' });
    }
    const password = String(req.body?.password || '');
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password admin minimal 6 karakter.' });
    }
    store.adminPasswordHash = hashPassword(password);
    await saveStoreAsync();
    const token = signAuthToken({ sub: 'admin', role: 'admin', username: 'admin', name: 'Administrator', canAccessSettings: true });
    return res.status(201).json({
      token,
      admin: { id: 'admin', username: 'admin', name: 'Administrator', role: 'admin', createdByRole: 'superadmin', canAccessSettings: true },
    });
  });

  app.post('/api/admin/login', async (req, res) => {
    const store = await refreshStoreFromRemote();
    const email = String(req.body?.email || req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const schoolSlugInput = String(req.body?.schoolSlug || '').trim().toLowerCase();
    const schoolIdInput = String(req.body?.schoolId || '').trim();

    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({
        error: 'Login Admin Pengelola wajib menggunakan email resmi belajar.id (contoh: nama@guru.smk.belajar.id atau nama@admin.smk.belajar.id).',
      });
    }
    if (!password) {
      return res.status(400).json({ error: 'Password admin wajib diisi.' });
    }

    let requestedSchool: SchoolProfile | undefined;
    if (schoolSlugInput || schoolIdInput) {
      requestedSchool = store.schools.find(
        (s) =>
          (schoolIdInput && s.id === schoolIdInput) ||
          (schoolSlugInput && s.slug.toLowerCase() === schoolSlugInput)
      );
      if (!requestedSchool) {
        return res.status(404).json({ error: 'Link khusus sekolah tidak ditemukan atau sudah tidak berlaku.' });
      }
      if (requestedSchool.active === false) {
        return res.status(403).json({ error: 'Portal sekolah ini sedang dinonaktifkan oleh Admin Pemilik.' });
      }
    }

    // 1. Check managed Admin Pengelola accounts created by Super Admin or Primary Admin
    if (store.admins.length > 0) {
      const manager = store.admins.find(
        (a) => (a.email || a.username || '').toLowerCase() === email
      );
      if (manager) {
        if (!manager.active) {
          return res.status(403).json({ error: 'Akun Admin Pengelola ini sedang dinonaktifkan oleh Admin sekolah atau Super Admin.' });
        }
        if (!verifyPassword(password, manager.passwordHash)) {
          return res.status(401).json({ error: 'Email belajar.id atau password Admin Pengelola tidak cocok.' });
        }
        if (requestedSchool && manager.schoolId !== requestedSchool.id) {
          return res.status(403).json({
            error: `Akun Admin Pengelola Anda terdaftar untuk ${manager.schoolName || 'sekolah lain'}, bukan ${requestedSchool.name}.`,
          });
        }
        const managerSchool = manager.schoolId
          ? store.schools.find((s) => s.id === manager.schoolId)
          : undefined;
        if (managerSchool && managerSchool.active === false) {
          return res.status(403).json({ error: 'Sekolah Anda sedang dinonaktifkan oleh Admin Pemilik.' });
        }
        const resolvedEmail = manager.email || email;
        const createdByRole = manager.createdByRole || 'superadmin';
        const canAccessSettings = createdByRole !== 'admin';
        const token = signAuthToken({
          sub: manager.id,
          role: 'admin',
          email: resolvedEmail,
          name: manager.name,
          schoolId: manager.schoolId,
          canAccessSettings,
        });
        return res.json({
          token,
          admin: {
            id: manager.id,
            email: resolvedEmail,
            name: manager.name,
            role: 'admin',
            schoolId: manager.schoolId,
            schoolName: managerSchool?.name || manager.schoolName || '',
            schoolSlug: managerSchool?.slug || manager.schoolSlug || '',
            createdByRole,
            canAccessSettings,
          },
          school: managerSchool ? toPublicSchool(managerSchool) : undefined,
        });
      }
    }

    // 2. Fallback to env ADMIN_PASSWORD or legacy claimed adminPasswordHash ONLY if no managed admins exist
    const envPass = process.env.ADMIN_PASSWORD?.trim();
    if (store.admins.length === 0) {
      if (envPass) {
        const a = Buffer.from(password);
        const b = Buffer.from(envPass);
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          const token = signAuthToken({ sub: 'admin', role: 'admin', email, name: 'Admin Pengelola', canAccessSettings: true });
          return res.json({
            token,
            admin: { id: 'admin', email, name: 'Admin Pengelola', role: 'admin', createdByRole: 'superadmin', canAccessSettings: true },
          });
        }
      } else if (store.adminPasswordHash && verifyPassword(password, store.adminPasswordHash)) {
        const token = signAuthToken({ sub: 'admin', role: 'admin', email, name: 'Admin Pengelola', canAccessSettings: true });
        return res.json({
          token,
          admin: { id: 'admin', email, name: 'Admin Pengelola', role: 'admin', createdByRole: 'superadmin', canAccessSettings: true },
        });
      } else {
        return res.status(409).json({
          error: 'Belum ada akun Admin Pengelola. Silakan login sebagai Admin Pemilik (Super Admin) untuk membuat akun Admin Pengelola sekolah dengan email belajar.id.',
          needsSuperAdminSetup: true,
        });
      }
    }

    return res.status(401).json({ error: 'Email belajar.id atau password Admin Pengelola salah.' });
  });

  app.get('/api/admin/me', requireAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const school = req.auth?.schoolId
      ? store.schools.find((s) => s.id === req.auth!.schoolId)
      : undefined;
    const manager = req.auth?.sub !== 'admin' ? store.admins.find((a) => a.id === req.auth!.sub) : undefined;
    const createdByRole = manager?.createdByRole || 'superadmin';
    const canAccessSettings = req.auth?.role === 'superadmin' || Boolean(req.auth?.canAccessSettings);
    return res.json({
      admin: {
        id: req.auth!.sub,
        email: req.auth!.email || req.auth!.username || '',
        name: req.auth!.name,
        role: req.auth!.role,
        schoolId: req.auth!.schoolId || '',
        schoolName: school?.name || '',
        schoolSlug: school?.slug || '',
        createdByRole,
        canAccessSettings,
      },
      school: school ? toPublicSchool(school) : undefined,
    });
  });

  // --- SUPER ADMIN (ADMIN PEMILIK) AUTH ---
  app.get('/api/superadmin/auth-status', async (_req, res) => {
    const store = await refreshStoreFromRemote();
    const hasEnv = Boolean(process.env.SUPER_ADMIN_PASSWORD && process.env.SUPER_ADMIN_PASSWORD.trim());
    const hasClaimed = Boolean(store.superAdmin);
    return res.json({
      configured: hasClaimed || hasEnv,
      source: hasClaimed ? 'claimed' : hasEnv ? 'env' : 'unclaimed',
      username: store.superAdmin?.username || 'superadmin',
    });
  });

  app.post('/api/superadmin/claim', async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const envPass = process.env.SUPER_ADMIN_PASSWORD?.trim();
    if (envPass) {
      return res.status(409).json({ error: 'Password Super Admin sudah dikonfigurasi di server.' });
    }
    if (store.superAdmin) {
      return res.status(409).json({ error: 'Akun Admin Pemilik (Super Admin) sudah pernah ditetapkan.' });
    }
    const name = String(req.body?.name || 'Admin Pemilik').trim();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (name.length < 2) {
      return res.status(400).json({ error: 'Nama Admin Pemilik minimal 2 karakter.' });
    }
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      return res.status(400).json({ error: 'Username Super Admin harus 3-32 karakter (huruf, angka, titik, garis bawah, atau hubung).' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password Super Admin minimal 6 karakter.' });
    }

    const now = Date.now();
    store.superAdmin = {
      name,
      username,
      passwordHash: hashPassword(password),
      createdAt: now,
      updatedAt: now,
    };
    await saveStoreAsync();

    const token = signAuthToken({
      sub: 'superadmin',
      role: 'superadmin',
      username,
      name,
    });
    return res.status(201).json({
      token,
      user: { id: 'superadmin', username, name, role: 'superadmin' },
    });
  });

  app.post('/api/superadmin/login', async (req, res) => {
    const store = await refreshStoreFromRemote();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!password) {
      return res.status(400).json({ error: 'Password Super Admin wajib diisi.' });
    }

    const envPass = process.env.SUPER_ADMIN_PASSWORD?.trim();

    if (store.superAdmin) {
      const userMatch = !username || username === store.superAdmin.username.toLowerCase();
      const storedMatch = verifyPassword(password, store.superAdmin.passwordHash);
      const envMatch = envPass
        ? (() => {
            const a = Buffer.from(password);
            const b = Buffer.from(envPass);
            return a.length === b.length && crypto.timingSafeEqual(a, b);
          })()
        : false;
      if (userMatch && (storedMatch || envMatch)) {
        const token = signAuthToken({
          sub: 'superadmin',
          role: 'superadmin',
          username: store.superAdmin.username,
          name: store.superAdmin.name,
        });
        return res.json({
          token,
          user: {
            id: 'superadmin',
            username: store.superAdmin.username,
            name: store.superAdmin.name,
            role: 'superadmin',
          },
        });
      }
      return res.status(401).json({ error: 'Username atau password Super Admin tidak cocok.' });
    }

    if (envPass) {
      const a = Buffer.from(password);
      const b = Buffer.from(envPass);
      const userMatch = !username || username === 'superadmin';
      if (userMatch && a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const displayName = 'Admin Pemilik';
        const displayUsername = username || 'superadmin';
        const token = signAuthToken({
          sub: 'superadmin',
          role: 'superadmin',
          username: displayUsername,
          name: displayName,
        });
        return res.json({
          token,
          user: { id: 'superadmin', username: displayUsername, name: displayName, role: 'superadmin' },
        });
      }
      return res.status(401).json({ error: 'Username atau password Super Admin tidak cocok.' });
    }

    return res.status(409).json({
      error: 'Akun Admin Pemilik (Super Admin) belum diaktifkan.',
      needsClaim: true,
    });
  });

  app.get('/api/superadmin/me', requireSuperAdmin, (req: AuthedRequest, res) => {
    return res.json({
      user: {
        id: 'superadmin',
        username: req.auth!.username || 'superadmin',
        name: req.auth!.name,
        role: 'superadmin',
      },
    });
  });

  // --- SUPER ADMIN CRUD: SEKOLAH (PROFIL LENGKAP & SUPABASE PER SEKOLAH) ---
  app.get('/api/superadmin/schools', requireSuperAdmin, async (_req, res) => {
    const store = await refreshStoreFromRemote();
    const defaults = getDefaultSupabaseConfig();
    const schools = store.schools
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((s) => ({
        ...s,
        adminCount: store.admins.filter((a) => a.schoolId === s.id).length,
        teacherCount: store.teachers.filter((t) => t.schoolId === s.id && t.approvalStatus !== 'rejected').length,
        pendingTeacherCount: store.teachers.filter((t) => t.schoolId === s.id && t.approvalStatus === 'pending').length,
        packageCount: store.packages.filter((p) => p.schoolId === s.id).length,
      }));
    return res.json({
      schools,
      defaultSupabase: {
        url: defaults.url,
        anonKey: defaults.key,
      },
    });
  });

  app.post('/api/superadmin/schools', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const defaults = getDefaultSupabaseConfig();
    const name = String(req.body?.name || '').trim();
    const rawSlug = String(req.body?.slug || '').trim();
    const slug = slugifySchool(rawSlug || name);
    const npsn = normalizeNpsn(req.body?.npsn);
    const level = String(req.body?.level || '').trim() || 'SMK';
    const address = String(req.body?.address || '').trim();
    const city = String(req.body?.city || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const principalName = String(req.body?.principalName || '').trim();
    const logoUrl = String(req.body?.logoUrl || '').trim();
    const supabaseUrl = (String(req.body?.supabaseUrl || '').trim() || defaults.url).replace(/\/+$/, '');
    const supabaseAnonKey = String(req.body?.supabaseAnonKey || '').trim() || defaults.key;
    const highCapacityMode = Boolean(req.body?.highCapacityMode);
    const targetClasses = sanitizeTargetClasses(req.body?.targetClasses);
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : true;

    if (name.length < 3) {
      return res.status(400).json({ error: 'Nama sekolah minimal 3 karakter.' });
    }
    if (slug.length < 3) {
      return res.status(400).json({ error: 'Kode/slug link sekolah minimal 3 karakter huruf atau angka.' });
    }
    if (!isValidNpsnFormat(npsn)) {
      return res.status(400).json({ error: 'NPSN sekolah wajib diisi (4–20 karakter huruf/angka, contoh: 20321849).' });
    }
    if (store.schools.some((s) => s.slug.toLowerCase() === slug)) {
      return res.status(409).json({ error: `Slug link "${slug}" sudah dipakai sekolah lain. Gunakan kode slug yang berbeda.` });
    }
    if (store.schools.some((s) => normalizeNpsn(s.npsn).toLowerCase() === npsn.toLowerCase())) {
      return res.status(409).json({ error: `NPSN "${npsn}" sudah terdaftar pada sekolah lain.` });
    }
    if (logoUrl && !isSafeHttpUrl(logoUrl)) {
      return res.status(400).json({ error: 'URL logo sekolah harus diawali http:// atau https://.' });
    }
    if (!supabaseUrl.startsWith('https://')) {
      return res.status(400).json({ error: 'Supabase Project URL sekolah harus diawali https://.' });
    }
    if (!supabaseAnonKey) {
      return res.status(400).json({ error: 'Supabase Anon Key sekolah wajib diisi.' });
    }
    if (isSupabaseServiceRoleJwt(supabaseAnonKey)) {
      return res.status(400).json({ error: 'Jangan masukkan kunci rahasia service_role! Gunakan Supabase Anon Public Key.' });
    }

    const now = Date.now();
    const school: SchoolProfile = {
      id: `sch_${crypto.randomUUID().slice(0, 10)}`,
      slug,
      name,
      npsn: npsn || undefined,
      level,
      address: address || undefined,
      city: city || undefined,
      phone: phone || undefined,
      email: email || undefined,
      principalName: principalName || undefined,
      logoUrl: logoUrl || undefined,
      supabaseUrl,
      supabaseAnonKey,
      highCapacityMode,
      targetClasses,
      active,
      createdAt: now,
      updatedAt: now,
    };

    store.schools.unshift(school);
    await saveStoreAsync();

    return res.status(201).json({
      school: {
        ...school,
        adminCount: 0,
        teacherCount: 0,
        pendingTeacherCount: 0,
        packageCount: 0,
      },
    });
  });

  app.put('/api/superadmin/schools/:id', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const school = store.schools.find((s) => s.id === req.params.id);
    if (!school) {
      return res.status(404).json({ error: 'Profil sekolah tidak ditemukan.' });
    }

    const name = String(req.body?.name ?? school.name).trim();
    const slug = slugifySchool(String(req.body?.slug ?? school.slug));
    const npsn = normalizeNpsn(req.body?.npsn ?? (school.npsn || ''));
    const level = String(req.body?.level ?? (school.level || 'SMK')).trim() || 'SMK';
    const address = String(req.body?.address ?? (school.address || '')).trim();
    const city = String(req.body?.city ?? (school.city || '')).trim();
    const phone = String(req.body?.phone ?? (school.phone || '')).trim();
    const email = String(req.body?.email ?? (school.email || '')).trim().toLowerCase();
    const principalName = String(req.body?.principalName ?? (school.principalName || '')).trim();
    const logoUrl = String(req.body?.logoUrl ?? (school.logoUrl || '')).trim();
    const supabaseUrl = String(req.body?.supabaseUrl ?? school.supabaseUrl).trim().replace(/\/+$/, '');
    const supabaseAnonKey = String(req.body?.supabaseAnonKey ?? school.supabaseAnonKey).trim();
    const highCapacityMode =
      req.body?.highCapacityMode !== undefined ? Boolean(req.body.highCapacityMode) : Boolean(school.highCapacityMode);
    const hasTargetClassesInput = req.body?.targetClasses !== undefined;
    const targetClasses = hasTargetClassesInput
      ? sanitizeTargetClasses(req.body?.targetClasses)
      : Array.isArray(school.targetClasses)
      ? school.targetClasses
      : [];
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : school.active;

    if (name.length < 3) {
      return res.status(400).json({ error: 'Nama sekolah minimal 3 karakter.' });
    }
    if (slug.length < 3) {
      return res.status(400).json({ error: 'Kode/slug link sekolah minimal 3 karakter.' });
    }
    if (!isValidNpsnFormat(npsn)) {
      return res.status(400).json({ error: 'NPSN sekolah wajib diisi (4–20 karakter huruf/angka, contoh: 20321849).' });
    }
    if (store.schools.some((s) => s.id !== school.id && s.slug.toLowerCase() === slug)) {
      return res.status(409).json({ error: `Slug link "${slug}" sudah dipakai sekolah lain.` });
    }
    if (store.schools.some((s) => s.id !== school.id && normalizeNpsn(s.npsn).toLowerCase() === npsn.toLowerCase())) {
      return res.status(409).json({ error: `NPSN "${npsn}" sudah terdaftar pada sekolah lain.` });
    }
    if (logoUrl && !isSafeHttpUrl(logoUrl)) {
      return res.status(400).json({ error: 'URL logo sekolah harus diawali http:// atau https://.' });
    }
    if (!supabaseUrl.startsWith('https://')) {
      return res.status(400).json({ error: 'Supabase Project URL sekolah harus diawali https://.' });
    }
    if (!supabaseAnonKey) {
      return res.status(400).json({ error: 'Supabase Anon Key sekolah wajib diisi.' });
    }
    if (isSupabaseServiceRoleJwt(supabaseAnonKey)) {
      return res.status(400).json({ error: 'Jangan masukkan kunci rahasia service_role! Gunakan Supabase Anon Public Key.' });
    }

    school.name = name;
    school.slug = slug;
    school.npsn = npsn || undefined;
    school.level = level;
    school.address = address || undefined;
    school.city = city || undefined;
    school.phone = phone || undefined;
    school.email = email || undefined;
    school.principalName = principalName || undefined;
    school.logoUrl = logoUrl || undefined;
    school.supabaseUrl = supabaseUrl;
    school.supabaseAnonKey = supabaseAnonKey;
    school.highCapacityMode = highCapacityMode;
    school.targetClasses = targetClasses;
    school.active = active;
    school.updatedAt = Date.now();

    for (const adm of store.admins) {
      if (adm.schoolId === school.id) {
        adm.schoolName = school.name;
        adm.schoolSlug = school.slug;
      }
    }
    for (const t of store.teachers) {
      if (t.schoolId === school.id) {
        t.school = school.name;
      }
    }
    for (const pkg of store.packages) {
      if (pkg.schoolId === school.id) {
        pkg.schoolName = school.name;
      }
    }

    await saveStoreAsync();

    return res.json({
      school: {
        ...school,
        adminCount: store.admins.filter((a) => a.schoolId === school.id).length,
        teacherCount: store.teachers.filter((t) => t.schoolId === school.id && t.approvalStatus !== 'rejected').length,
        pendingTeacherCount: store.teachers.filter((t) => t.schoolId === school.id && t.approvalStatus === 'pending').length,
        packageCount: store.packages.filter((p) => p.schoolId === school.id).length,
      },
    });
  });

  app.delete('/api/superadmin/schools/:id', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const idx = store.schools.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Sekolah tidak ditemukan.' });
    }
    const removed = store.schools[idx];
    store.schools.splice(idx, 1);
    for (const adm of store.admins) {
      if (adm.schoolId === removed.id) {
        adm.schoolId = undefined;
        adm.schoolName = undefined;
        adm.schoolSlug = undefined;
      }
    }
    for (const t of store.teachers) {
      if (t.schoolId === removed.id) {
        t.schoolId = undefined;
      }
    }
    await saveStoreAsync();
    return res.json({ ok: true });
  });

  // --- SUPER ADMIN CRUD: PENGGUNA GURU ---
  app.get('/api/superadmin/teachers', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote();
    const schoolIdFilter = String(req.query.schoolId || '').trim();
    const teachers = store.teachers
      .filter((t) => !schoolIdFilter || t.schoolId === schoolIdFilter)
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((t) => {
        const sch = t.schoolId ? store.schools.find((s) => s.id === t.schoolId) : undefined;
        return {
          id: t.id,
          name: t.name,
          email: t.email,
          nip: t.nip || '',
          subject: t.subject,
          schoolId: t.schoolId || '',
          school: sch?.name || t.school || '',
          approvalStatus: t.approvalStatus || 'approved',
          active: t.active !== false,
          createdAt: t.createdAt,
          packageCount: store.packages.filter((p) => p.teacherId === t.id).length,
        };
      });
    return res.json({ teachers });
  });

  app.post('/api/superadmin/teachers', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const subject = String(req.body?.subject || '').trim() || 'Umum';
    const nip = String(req.body?.nip || '').trim();
    const schoolId = String(req.body?.schoolId || '').trim();
    const password = String(req.body?.password || '');

    if (name.length < 3) {
      return res.status(400).json({ error: 'Nama lengkap guru minimal 3 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({ error: 'Email guru wajib menggunakan domain belajar.id.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password awal guru minimal 6 karakter.' });
    }
    if (store.teachers.some((t) => t.email.toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id ini sudah terdaftar.' });
    }

    const school = schoolId ? store.schools.find((s) => s.id === schoolId) : undefined;
    if (schoolId && !school) {
      return res.status(400).json({ error: 'Sekolah yang dipilih tidak ditemukan.' });
    }

    const now = Date.now();
    const teacher = {
      id: `guru_${crypto.randomUUID().slice(0, 12)}`,
      name,
      email,
      nip: nip || undefined,
      subject,
      schoolId: school?.id,
      school: school?.name || undefined,
      approvalStatus: 'approved' as const,
      approvedBy: 'Super Admin',
      approvedAt: now,
      active: true,
      passwordHash: hashPassword(password),
      createdAt: now,
      updatedAt: now,
    };
    store.teachers.unshift(teacher);
    await saveStoreAsync();

    return res.status(201).json({
      teacher: {
        id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        nip: teacher.nip || '',
        subject: teacher.subject,
        schoolId: teacher.schoolId || '',
        school: teacher.school || '',
        approvalStatus: teacher.approvalStatus,
        active: true,
        createdAt: teacher.createdAt,
        packageCount: 0,
      },
    });
  });

  app.put('/api/superadmin/teachers/:id', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const teacher = store.teachers.find((t) => t.id === req.params.id);
    if (!teacher) {
      return res.status(404).json({ error: 'Akun guru tidak ditemukan.' });
    }

    const name = String(req.body?.name ?? teacher.name).trim();
    const email = String(req.body?.email ?? teacher.email).trim().toLowerCase();
    const subject = String(req.body?.subject ?? teacher.subject).trim() || 'Umum';
    const nip = String(req.body?.nip ?? (teacher.nip || '')).trim();
    const schoolIdInput = req.body?.schoolId !== undefined ? String(req.body.schoolId || '').trim() : teacher.schoolId || '';
    const approvalStatusInput = req.body?.approvalStatus ? String(req.body.approvalStatus) : teacher.approvalStatus || 'approved';
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : teacher.active !== false;
    const password = String(req.body?.password || '');

    if (name.length < 3) {
      return res.status(400).json({ error: 'Nama lengkap guru minimal 3 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({ error: 'Email guru wajib menggunakan domain belajar.id.' });
    }
    if (store.teachers.some((t) => t.id !== teacher.id && t.email.toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id ini sudah digunakan akun guru lain.' });
    }
    if (password && password.length < 6) {
      return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    }

    const school = schoolIdInput ? store.schools.find((s) => s.id === schoolIdInput) : undefined;
    if (schoolIdInput && !school) {
      return res.status(400).json({ error: 'Sekolah yang dipilih tidak ditemukan.' });
    }

    teacher.name = name;
    teacher.email = email;
    teacher.subject = subject;
    teacher.nip = nip || undefined;
    teacher.schoolId = school?.id;
    teacher.school = school?.name || undefined;
    if (['approved', 'pending', 'rejected'].includes(approvalStatusInput)) {
      teacher.approvalStatus = approvalStatusInput as 'approved' | 'pending' | 'rejected';
    }
    teacher.active = active;
    teacher.updatedAt = Date.now();
    if (password) {
      teacher.passwordHash = hashPassword(password);
    }

    for (const pkg of store.packages) {
      if (pkg.teacherId === teacher.id) {
        pkg.teacherName = teacher.name;
        pkg.teacherEmail = teacher.email;
        pkg.schoolId = teacher.schoolId;
        pkg.schoolName = teacher.school;
      }
    }
    await saveStoreAsync();

    return res.json({
      teacher: {
        id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        nip: teacher.nip || '',
        subject: teacher.subject,
        schoolId: teacher.schoolId || '',
        school: teacher.school || '',
        approvalStatus: teacher.approvalStatus || 'approved',
        active: teacher.active !== false,
        createdAt: teacher.createdAt,
        packageCount: store.packages.filter((p) => p.teacherId === teacher.id).length,
      },
    });
  });

  app.delete('/api/superadmin/teachers/:id', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const idx = store.teachers.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Akun guru tidak ditemukan.' });
    }
    store.teachers.splice(idx, 1);
    await saveStoreAsync();
    return res.json({ ok: true });
  });

  // --- SUPER ADMIN CRUD: ADMIN PENGELOLA (TERKAIT SEKOLAH) ---
  app.get('/api/superadmin/admins', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote();
    const schoolIdFilter = String(req.query.schoolId || '').trim();
    const admins = store.admins
      .filter((a) => !schoolIdFilter || a.schoolId === schoolIdFilter)
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((a) => {
        const sch = a.schoolId ? store.schools.find((s) => s.id === a.schoolId) : undefined;
        return {
          id: a.id,
          name: a.name,
          email: a.email || a.username || '',
          schoolId: a.schoolId || '',
          schoolName: sch?.name || a.schoolName || '',
          schoolSlug: sch?.slug || a.schoolSlug || '',
          createdByRole: a.createdByRole || 'superadmin',
          active: a.active !== false,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        };
      });
    return res.json({ admins });
  });

  app.post('/api/superadmin/admins', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || req.body?.username || '').trim().toLowerCase();
    const schoolId = String(req.body?.schoolId || '').trim();
    const password = String(req.body?.password || '');
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : true;

    if (name.length < 2) {
      return res.status(400).json({ error: 'Nama Admin Pengelola minimal 2 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({
        error: 'Email Admin Pengelola wajib menggunakan akun resmi belajar.id (contoh: nama@guru.smk.belajar.id atau nama@admin.smk.belajar.id).',
      });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password Admin Pengelola minimal 6 karakter.' });
    }
    if (store.admins.some((a) => (a.email || a.username || '').toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id Admin Pengelola ini sudah terdaftar.' });
    }

    const school = schoolId ? store.schools.find((s) => s.id === schoolId) : undefined;
    if (store.schools.length > 0 && !school) {
      return res.status(400).json({ error: 'Pilih sekolah yang dikelola oleh Admin Pengelola ini.' });
    }

    const now = Date.now();
    const admin = {
      id: `adm_${crypto.randomUUID().slice(0, 12)}`,
      name,
      email,
      schoolId: school?.id,
      schoolName: school?.name,
      schoolSlug: school?.slug,
      createdByRole: 'superadmin' as const,
      passwordHash: hashPassword(password),
      active,
      createdAt: now,
      updatedAt: now,
    };
    store.admins.unshift(admin);
    await saveStoreAsync();

    return res.status(201).json({
      admin: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        schoolId: admin.schoolId || '',
        schoolName: admin.schoolName || '',
        schoolSlug: admin.schoolSlug || '',
        createdByRole: 'superadmin',
        active: admin.active,
        createdAt: admin.createdAt,
        updatedAt: admin.updatedAt,
      },
    });
  });

  app.put('/api/superadmin/admins/:id', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const admin = store.admins.find((a) => a.id === req.params.id);
    if (!admin) {
      return res.status(404).json({ error: 'Akun Admin Pengelola tidak ditemukan.' });
    }

    const name = String(req.body?.name ?? admin.name).trim();
    const email = String(req.body?.email ?? req.body?.username ?? admin.email ?? admin.username ?? '')
      .trim()
      .toLowerCase();
    const schoolIdInput = req.body?.schoolId !== undefined ? String(req.body.schoolId || '').trim() : admin.schoolId || '';
    const password = String(req.body?.password || '');
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : admin.active;

    if (name.length < 2) {
      return res.status(400).json({ error: 'Nama Admin Pengelola minimal 2 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({ error: 'Email Admin Pengelola wajib menggunakan domain belajar.id.' });
    }
    if (store.admins.some((a) => a.id !== admin.id && (a.email || a.username || '').toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id ini sudah digunakan Admin Pengelola lain.' });
    }
    if (password && password.length < 6) {
      return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    }

    const school = schoolIdInput ? store.schools.find((s) => s.id === schoolIdInput) : undefined;
    if (schoolIdInput && !school) {
      return res.status(400).json({ error: 'Sekolah yang dipilih tidak ditemukan.' });
    }

    admin.name = name;
    admin.email = email;
    admin.schoolId = school?.id;
    admin.schoolName = school?.name;
    admin.schoolSlug = school?.slug;
    admin.active = active;
    admin.updatedAt = Date.now();
    if (password) {
      admin.passwordHash = hashPassword(password);
    }
    await saveStoreAsync();

    return res.json({
      admin: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        schoolId: admin.schoolId || '',
        schoolName: admin.schoolName || '',
        schoolSlug: admin.schoolSlug || '',
        active: admin.active,
        createdAt: admin.createdAt,
        updatedAt: admin.updatedAt,
      },
    });
  });

  app.delete('/api/superadmin/admins/:id', requireSuperAdmin, async (req, res) => {
    const store = await refreshStoreFromRemote(true);
    const idx = store.admins.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Akun Admin Pengelola tidak ditemukan.' });
    }
    store.admins.splice(idx, 1);
    await saveStoreAsync();
    return res.json({ ok: true });
  });

  // --- ADMIN PENGELOLA: SCOPED TO OWN SCHOOL ONLY ---
  app.get('/api/admin/school-info', requireAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const schoolId = req.auth!.schoolId;
    const school = schoolId ? store.schools.find((s) => s.id === schoolId) : undefined;
    const canAccessSettings = req.auth!.role === 'superadmin' || Boolean(req.auth!.canAccessSettings);
    const pendingTeachers = canAccessSettings
      ? store.teachers.filter((t) =>
          schoolId ? t.schoolId === schoolId && t.approvalStatus === 'pending' : t.approvalStatus === 'pending'
        ).length
      : 0;
    return res.json({
      school: school ? toPublicSchool(school) : null,
      pendingTeachers,
      canAccessSettings,
    });
  });

  app.put('/api/admin/school-capacity', requireAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const highCapacityMode = Boolean(req.body?.highCapacityMode);
    const requestedSchoolId = String(req.body?.schoolId || '').trim();
    const targetSchoolId =
      req.auth!.role === 'superadmin' && requestedSchoolId ? requestedSchoolId : req.auth!.schoolId;

    if (!targetSchoolId) {
      return res.json({ ok: true, highCapacityMode, school: null });
    }

    const school = store.schools.find((s) => s.id === targetSchoolId);
    if (!school) {
      return res.status(404).json({ error: 'Profil sekolah tidak ditemukan.' });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && school.id !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat mengubah mode kapasitas sekolah Anda sendiri.' });
    }

    school.highCapacityMode = highCapacityMode;
    school.updatedAt = Date.now();
    await saveStoreAsync();

    return res.json({
      ok: true,
      highCapacityMode: Boolean(school.highCapacityMode),
      school: toPublicSchool(school),
    });
  });

  // --- MENU SETTING (KHUSUS ADMIN PENGELOLA UTAMA YANG DITAMBAHKAN ADMIN PEMILIK) ---
  app.put('/api/admin/school-classes', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const targetClasses = sanitizeTargetClasses(req.body?.targetClasses);
    const requestedSchoolId = String(req.body?.schoolId || '').trim();
    const targetSchoolId =
      req.auth!.role === 'superadmin' && requestedSchoolId ? requestedSchoolId : req.auth!.schoolId;

    if (!targetSchoolId) {
      return res.json({ ok: true, targetClasses, school: null });
    }

    const school = store.schools.find((s) => s.id === targetSchoolId);
    if (!school) {
      return res.status(404).json({ error: 'Profil sekolah tidak ditemukan.' });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && school.id !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat mengatur daftar kelas sekolah Anda sendiri.' });
    }

    school.targetClasses = targetClasses;
    school.updatedAt = Date.now();
    await saveStoreAsync();

    return res.json({
      ok: true,
      targetClasses: school.targetClasses,
      school: toPublicSchool(school),
    });
  });

  app.put('/api/admin/school-supabase', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const supabaseUrl = String(req.body?.supabaseUrl || '').trim().replace(/\/+$/, '');
    const supabaseAnonKey = String(req.body?.supabaseAnonKey || '').trim();
    const requestedSchoolId = String(req.body?.schoolId || '').trim();
    const targetSchoolId =
      req.auth!.role === 'superadmin' && requestedSchoolId ? requestedSchoolId : req.auth!.schoolId;

    if (!supabaseUrl.startsWith('https://') || !isSafeHttpUrl(supabaseUrl)) {
      return res.status(400).json({ error: 'Supabase Project URL harus berupa URL https:// yang valid.' });
    }
    if (!supabaseAnonKey) {
      return res.status(400).json({ error: 'Supabase Anon Public Key wajib diisi.' });
    }
    if (isSupabaseServiceRoleJwt(supabaseAnonKey)) {
      return res.status(400).json({ error: 'Jangan masukkan kunci rahasia service_role! Gunakan Supabase Anon Public Key.' });
    }

    if (!targetSchoolId) {
      return res.json({
        ok: true,
        localOnly: true,
        supabaseUrl,
        supabaseAnonKey,
        school: null,
      });
    }

    const school = store.schools.find((s) => s.id === targetSchoolId);
    if (!school) {
      return res.status(404).json({ error: 'Profil sekolah tidak ditemukan.' });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && school.id !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat mengubah konfigurasi Supabase sekolah Anda sendiri.' });
    }

    school.supabaseUrl = supabaseUrl;
    school.supabaseAnonKey = supabaseAnonKey;
    school.updatedAt = Date.now();
    await saveStoreAsync();

    return res.json({
      ok: true,
      school: toPublicSchool(school),
    });
  });

  // --- CRUD ADMIN PENGELOLA LAIN (CO-ADMIN SEKOLAH, HANYA ADMIN UTAMA) ---
  app.get('/api/admin/co-admins', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const schoolId = req.auth!.schoolId;
    if (req.auth!.role === 'admin' && store.schools.length > 0 && !schoolId) {
      return res.json({ admins: [], schoolMissing: true });
    }
    const admins = store.admins
      .filter((a) => {
        if (schoolId) return a.schoolId === schoolId;
        return req.auth!.role === 'superadmin' || !a.schoolId;
      })
      .slice()
      .sort((a, b) => {
        const aPrimary = a.createdByRole !== 'admin' ? 0 : 1;
        const bPrimary = b.createdByRole !== 'admin' ? 0 : 1;
        if (aPrimary !== bPrimary) return aPrimary - bPrimary;
        return b.createdAt - a.createdAt;
      })
      .map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email || a.username || '',
        schoolId: a.schoolId || '',
        schoolName: a.schoolName || '',
        createdByRole: a.createdByRole || 'superadmin',
        isPrimary: a.createdByRole !== 'admin',
        isSelf: a.id === req.auth!.sub,
        active: a.active !== false,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      }));
    return res.json({ admins });
  });

  app.post('/api/admin/co-admins', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const schoolId = req.auth!.schoolId;
    if (req.auth!.role === 'admin' && store.schools.length > 0 && !schoolId) {
      return res.status(403).json({
        error: 'Akun Admin Anda belum ditautkan ke sekolah mana pun oleh Admin Pemilik.',
      });
    }

    const school = schoolId ? store.schools.find((s) => s.id === schoolId) : undefined;
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : true;

    if (name.length < 2) {
      return res.status(400).json({ error: 'Nama Admin Pengelola lain minimal 2 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({
        error: 'Email Admin Pengelola wajib menggunakan akun resmi belajar.id.',
      });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password awal minimal 6 karakter.' });
    }
    if (store.admins.some((a) => (a.email || a.username || '').toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id ini sudah terdaftar sebagai Admin Pengelola.' });
    }

    const now = Date.now();
    const coAdmin = {
      id: `adm_${crypto.randomUUID().slice(0, 12)}`,
      name,
      email,
      schoolId: school?.id,
      schoolName: school?.name,
      schoolSlug: school?.slug,
      createdByRole: 'admin' as const,
      createdByAdminId: req.auth!.sub,
      passwordHash: hashPassword(password),
      active,
      createdAt: now,
      updatedAt: now,
    };
    store.admins.unshift(coAdmin);
    await saveStoreAsync();

    return res.status(201).json({
      admin: {
        id: coAdmin.id,
        name: coAdmin.name,
        email: coAdmin.email,
        schoolId: coAdmin.schoolId || '',
        schoolName: coAdmin.schoolName || '',
        createdByRole: 'admin',
        isPrimary: false,
        isSelf: false,
        active: coAdmin.active,
        createdAt: coAdmin.createdAt,
        updatedAt: coAdmin.updatedAt,
      },
    });
  });

  app.put('/api/admin/co-admins/:id', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const target = store.admins.find((a) => a.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'Akun Admin Pengelola lain tidak ditemukan.' });
    }
    if (target.createdByRole !== 'admin') {
      return res.status(403).json({
        error: 'Akun Admin Utama yang ditambahkan Admin Pemilik hanya dapat diubah oleh Admin Pemilik.',
      });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && target.schoolId !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat mengelola admin dari sekolah Anda sendiri.' });
    }

    const name = String(req.body?.name ?? target.name).trim();
    const email = String(req.body?.email ?? target.email ?? '').trim().toLowerCase();
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : target.active !== false;
    const password = String(req.body?.password || '');

    if (name.length < 2) {
      return res.status(400).json({ error: 'Nama Admin Pengelola minimal 2 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({ error: 'Email wajib menggunakan akun resmi belajar.id.' });
    }
    if (store.admins.some((a) => a.id !== target.id && (a.email || a.username || '').toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id ini sudah digunakan akun Admin Pengelola lain.' });
    }
    if (password && password.length < 6) {
      return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    }

    target.name = name;
    target.email = email;
    target.active = active;
    target.updatedAt = Date.now();
    if (password) {
      target.passwordHash = hashPassword(password);
    }
    await saveStoreAsync();

    return res.json({
      admin: {
        id: target.id,
        name: target.name,
        email: target.email,
        schoolId: target.schoolId || '',
        schoolName: target.schoolName || '',
        createdByRole: target.createdByRole || 'admin',
        isPrimary: false,
        isSelf: false,
        active: target.active,
        createdAt: target.createdAt,
        updatedAt: target.updatedAt,
      },
    });
  });

  app.delete('/api/admin/co-admins/:id', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const idx = store.admins.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Akun Admin Pengelola lain tidak ditemukan.' });
    }
    const target = store.admins[idx];
    if (target.createdByRole !== 'admin') {
      return res.status(403).json({
        error: 'Akun Admin Utama yang ditambahkan Admin Pemilik tidak dapat dihapus dari menu Setting.',
      });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && target.schoolId !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat menghapus admin dari sekolah Anda sendiri.' });
    }
    store.admins.splice(idx, 1);
    await saveStoreAsync();
    return res.json({ ok: true });
  });

  app.get('/api/admin/teachers', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const schoolId = req.auth!.schoolId;
    if (req.auth!.role === 'admin' && !schoolId && store.schools.length > 0) {
      return res.json({ teachers: [], schoolMissing: true });
    }
    const teachers = store.teachers
      .filter((t) => {
        if (schoolId) return t.schoolId === schoolId;
        return req.auth!.role === 'superadmin' || !t.schoolId;
      })
      .slice()
      .sort((a, b) => {
        const aPending = a.approvalStatus === 'pending' ? 0 : 1;
        const bPending = b.approvalStatus === 'pending' ? 0 : 1;
        if (aPending !== bPending) return aPending - bPending;
        return b.createdAt - a.createdAt;
      })
      .map((t) => ({
        id: t.id,
        name: t.name,
        email: t.email,
        nip: t.nip || '',
        subject: t.subject,
        schoolId: t.schoolId || '',
        school: t.school || '',
        approvalStatus: t.approvalStatus || 'approved',
        rejectionReason: t.rejectionReason || '',
        active: t.active !== false,
        createdAt: t.createdAt,
        packageCount: store.packages.filter((p) => p.teacherId === t.id).length,
      }));
    return res.json({ teachers });
  });

  app.post('/api/admin/teachers', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const schoolId = req.auth!.schoolId;
    if (req.auth!.role === 'admin' && store.schools.length > 0 && !schoolId) {
      return res.status(403).json({
        error: 'Akun Admin Pengelola Anda belum ditautkan ke sekolah mana pun oleh Admin Pemilik.',
      });
    }

    const school = schoolId ? store.schools.find((s) => s.id === schoolId) : undefined;
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const subject = String(req.body?.subject || '').trim() || 'Umum';
    const nip = String(req.body?.nip || '').trim();
    const password = String(req.body?.password || '');

    if (name.length < 3) {
      return res.status(400).json({ error: 'Nama lengkap guru minimal 3 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({ error: 'Email guru wajib menggunakan akun resmi belajar.id.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password awal guru minimal 6 karakter.' });
    }
    if (store.teachers.some((t) => t.email.toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id ini sudah terdaftar.' });
    }

    const now = Date.now();
    const teacher = {
      id: `guru_${crypto.randomUUID().slice(0, 12)}`,
      name,
      email,
      nip: nip || undefined,
      subject,
      schoolId: school?.id,
      school: school?.name || undefined,
      approvalStatus: 'approved' as const,
      approvedBy: req.auth!.email || req.auth!.name,
      approvedAt: now,
      active: true,
      passwordHash: hashPassword(password),
      createdAt: now,
      updatedAt: now,
    };
    store.teachers.unshift(teacher);
    await saveStoreAsync();

    return res.status(201).json({
      teacher: {
        id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        nip: teacher.nip || '',
        subject: teacher.subject,
        schoolId: teacher.schoolId || '',
        school: teacher.school || '',
        approvalStatus: teacher.approvalStatus,
        active: true,
        createdAt: teacher.createdAt,
        packageCount: 0,
      },
    });
  });

  app.put('/api/admin/teachers/:id', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const teacher = store.teachers.find((t) => t.id === req.params.id);
    if (!teacher) {
      return res.status(404).json({ error: 'Akun guru tidak ditemukan.' });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && teacher.schoolId !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat mengelola akun guru dari sekolah Anda sendiri.' });
    }
    if (req.auth!.role === 'admin' && !req.auth!.schoolId && teacher.schoolId) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengelola guru sekolah lain.' });
    }

    const name = String(req.body?.name ?? teacher.name).trim();
    const email = String(req.body?.email ?? teacher.email).trim().toLowerCase();
    const subject = String(req.body?.subject ?? teacher.subject).trim() || 'Umum';
    const nip = String(req.body?.nip ?? (teacher.nip || '')).trim();
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : teacher.active !== false;
    const password = String(req.body?.password || '');

    if (name.length < 3) {
      return res.status(400).json({ error: 'Nama lengkap guru minimal 3 karakter.' });
    }
    if (!isValidBelajarIdEmail(email)) {
      return res.status(400).json({ error: 'Email guru wajib menggunakan domain belajar.id.' });
    }
    if (store.teachers.some((t) => t.id !== teacher.id && t.email.toLowerCase() === email)) {
      return res.status(409).json({ error: 'Email belajar.id ini sudah digunakan akun guru lain.' });
    }
    if (password && password.length < 6) {
      return res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
    }

    teacher.name = name;
    teacher.email = email;
    teacher.subject = subject;
    teacher.nip = nip || undefined;
    teacher.active = active;
    teacher.updatedAt = Date.now();
    if (password) {
      teacher.passwordHash = hashPassword(password);
    }

    for (const pkg of store.packages) {
      if (pkg.teacherId === teacher.id) {
        pkg.teacherName = teacher.name;
        pkg.teacherEmail = teacher.email;
      }
    }
    await saveStoreAsync();

    return res.json({
      teacher: {
        id: teacher.id,
        name: teacher.name,
        email: teacher.email,
        nip: teacher.nip || '',
        subject: teacher.subject,
        schoolId: teacher.schoolId || '',
        school: teacher.school || '',
        approvalStatus: teacher.approvalStatus || 'approved',
        active: teacher.active !== false,
        createdAt: teacher.createdAt,
        packageCount: store.packages.filter((p) => p.teacherId === teacher.id).length,
      },
    });
  });

  app.post('/api/admin/teachers/:id/approve', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const teacher = store.teachers.find((t) => t.id === req.params.id);
    if (!teacher) {
      return res.status(404).json({ error: 'Pendaftar guru tidak ditemukan.' });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && teacher.schoolId !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat menyetujui guru dari sekolah Anda sendiri.' });
    }
    if (req.auth!.role === 'admin' && !req.auth!.schoolId && teacher.schoolId) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menyetujui guru sekolah lain.' });
    }

    teacher.approvalStatus = 'approved';
    teacher.active = true;
    teacher.rejectionReason = undefined;
    teacher.approvedBy = req.auth!.email || req.auth!.name;
    teacher.approvedAt = Date.now();
    teacher.updatedAt = Date.now();
    await saveStoreAsync();
    return res.json({ ok: true, approvalStatus: 'approved' });
  });

  app.post('/api/admin/teachers/:id/reject', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const teacher = store.teachers.find((t) => t.id === req.params.id);
    if (!teacher) {
      return res.status(404).json({ error: 'Pendaftar guru tidak ditemukan.' });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId && teacher.schoolId !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat menolak pendaftar guru dari sekolah Anda sendiri.' });
    }
    if (req.auth!.role === 'admin' && !req.auth!.schoolId && teacher.schoolId) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menolak guru sekolah lain.' });
    }

    const reason = String(req.body?.reason || '').trim();
    teacher.approvalStatus = 'rejected';
    teacher.rejectionReason = reason || undefined;
    teacher.updatedAt = Date.now();
    await saveStoreAsync();
    return res.json({ ok: true, approvalStatus: 'rejected' });
  });

  app.delete('/api/admin/teachers/:id', requirePrimaryAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const idx = store.teachers.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Akun guru tidak ditemukan.' });
    }
    const teacher = store.teachers[idx];
    if (req.auth!.role === 'admin' && req.auth!.schoolId && teacher.schoolId !== req.auth!.schoolId) {
      return res.status(403).json({ error: 'Anda hanya dapat menghapus guru dari sekolah Anda sendiri.' });
    }
    if (req.auth!.role === 'admin' && !req.auth!.schoolId && teacher.schoolId) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menghapus guru sekolah lain.' });
    }
    store.teachers.splice(idx, 1);
    await saveStoreAsync();
    return res.json({ ok: true });
  });

  app.get('/api/admin/published-packages', requireAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote();
    const schoolId = req.auth!.schoolId;
    const published = store.packages
      .filter((p) => {
        if (p.status !== 'published' || p.publishScope === 'daily_direct') return false;
        if (req.auth!.role === 'superadmin') return true;
        if (schoolId) {
          if (p.schoolId) return p.schoolId === schoolId;
          const pkgTeacher = store.teachers.find((t) => t.id === p.teacherId);
          return pkgTeacher?.schoolId === schoolId;
        }
        return !p.schoolId;
      })
      .sort((a, b) => (b.publishedAt || b.updatedAt) - (a.publishedAt || a.updatedAt));
    return res.json({ packages: published });
  });

  app.post('/api/admin/adopt-package/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const store = await refreshStoreFromRemote(true);
    const pkg = store.packages.find(
      (p) => p.id === req.params.id && p.status === 'published' && p.publishScope !== 'daily_direct'
    );
    if (!pkg) {
      return res.status(404).json({ error: 'Paket soal terpublikasi untuk Admin tidak ditemukan.' });
    }
    if (req.auth!.role === 'admin' && req.auth!.schoolId) {
      const pkgTeacher = store.teachers.find((t) => t.id === pkg.teacherId);
      const pkgSchoolId = pkg.schoolId || pkgTeacher?.schoolId;
      if (pkgSchoolId !== req.auth!.schoolId) {
        return res.status(403).json({ error: 'Anda hanya dapat mengambil paket soal dari guru sekolah Anda sendiri.' });
      }
    }

    const examId = String(req.body?.examId || '').trim();
    pkg.adoptedCount = (pkg.adoptedCount || 0) + 1;
    if (examId && !pkg.adoptedExamIds.includes(examId)) {
      pkg.adoptedExamIds.push(examId);
    }
    pkg.updatedAt = Date.now();
    await saveStoreAsync();

    return res.json({
      package: pkg,
      cbtPath: `/cbt-exam.html?packageId=${encodeURIComponent(pkg.id)}`,
    });
  });

  // =========================================================================
  // 6. STUDENT CBT EXAM RUNNER, DIRECT DAILY EXAMS & SUBMISSIONS
  // =========================================================================
  app.get('/api/student/daily-exams', async (req, res) => {
    const store = await refreshStoreFromRemote();
    const schoolId = String(req.query.schoolId || '').trim();
    const kelas = String(req.query.kelas || '').trim().toLowerCase();

    if (store.schools.length > 0 && !schoolId) {
      return res.json({ exams: [] });
    }

    const exams = store.packages
      .filter((p) => {
        if (p.status !== 'published' || p.publishScope !== 'daily_direct') return false;
        if (!p.directShare || p.directShare.active !== true) return false;
        const teacher = store.teachers.find((t) => t.id === p.teacherId);
        const pkgSchoolId = p.schoolId || teacher?.schoolId;
        if (store.schools.length > 0 && pkgSchoolId !== schoolId) return false;
        if (schoolId && pkgSchoolId && pkgSchoolId !== schoolId) return false;
        if (kelas) {
          const matchesClass = p.directShare.targetClasses.some(
            (c) => String(c || '').trim().toLowerCase() === kelas
          );
          if (!matchesClass) return false;
        }
        return true;
      })
      .sort((a, b) => (b.directShare?.sharedAt || b.updatedAt) - (a.directShare?.sharedAt || a.updatedAt))
      .map((p) => {
        const teacher = store.teachers.find((t) => t.id === p.teacherId);
        const pkgSchoolId = p.schoolId || teacher?.schoolId;
        const school = pkgSchoolId ? store.schools.find((s) => s.id === pkgSchoolId) : undefined;
        return {
          id: p.id,
          title: p.title,
          mapel: p.mapel,
          teacherName: p.teacherName,
          questionCount: p.questions.length,
          questionMode: p.questionMode,
          kelas: p.directShare!.targetClasses,
          date: p.directShare!.date,
          duration: p.directShare!.duration,
          camera: school?.highCapacityMode ? false : Boolean(p.directShare!.camera),
        };
      });

    return res.json({ exams });
  });

  app.post('/api/student/daily-exams/:id/verify-token', async (req, res) => {
    const store = await refreshStoreFromRemote();
    const pkg = store.packages.find(
      (p) =>
        p.id === req.params.id &&
        p.status === 'published' &&
        p.publishScope === 'daily_direct' &&
        p.directShare?.active === true
    );
    if (!pkg || !pkg.directShare) {
      return res.status(404).json({ error: 'Ulangan harian tidak ditemukan atau sedang dinonaktifkan.' });
    }

    const schoolId = String(req.body?.schoolId || '').trim();
    const studentClass = String(req.body?.studentClass || '').trim().toLowerCase();
    const inputToken = String(req.body?.token || '').trim().toUpperCase();

    const teacher = store.teachers.find((t) => t.id === pkg.teacherId);
    const pkgSchoolId = pkg.schoolId || teacher?.schoolId;
    if (store.schools.length > 0 && (!schoolId || pkgSchoolId !== schoolId)) {
      return res.status(403).json({ error: 'Ulangan harian ini bukan milik sekolah Anda.' });
    }
    if (pkgSchoolId && schoolId && pkgSchoolId !== schoolId) {
      return res.status(403).json({ error: 'Ulangan harian ini bukan milik sekolah Anda.' });
    }

    if (
      !studentClass ||
      !pkg.directShare.targetClasses.some((c) => String(c || '').trim().toLowerCase() === studentClass)
    ) {
      return res.status(403).json({ error: 'Kelas Anda tidak termasuk dalam target Ulangan Harian ini.' });
    }

    if (!inputToken || !timingSafeTokenEqual(inputToken, pkg.directShare.token.trim().toUpperCase())) {
      return res.status(401).json({ error: 'Token Ulangan Harian salah!' });
    }

    const school = pkgSchoolId ? store.schools.find((s) => s.id === pkgSchoolId) : undefined;
    return res.json({
      ok: true,
      examId: `daily_${pkg.id}`,
      packageId: pkg.id,
      mapel: pkg.title || pkg.mapel,
      duration: pkg.directShare.duration,
      camera: school?.highCapacityMode ? false : Boolean(pkg.directShare.camera),
      pin: pkg.directShare.pin,
      cbtPath: `/cbt-exam.html?packageId=${encodeURIComponent(pkg.id)}`,
    });
  });

  app.get('/api/cbt/packages/:id', async (req, res) => {
    const store = await refreshStoreFromRemote();
    const pkg = store.packages.find((p) => p.id === req.params.id && p.status === 'published');
    if (!pkg) {
      return res.status(404).json({ error: 'Paket soal ujian belum dipublish atau tidak ditemukan.' });
    }
    if (pkg.publishScope === 'daily_direct' && pkg.directShare && pkg.directShare.active === false) {
      return res.status(403).json({ error: 'Ulangan harian ini sedang dinonaktifkan oleh guru.' });
    }

    // Never leak answer keys, rubrics, or explanations to student exam runner
    return res.json({
      package: {
        id: pkg.id,
        title: pkg.title,
        mapel: pkg.mapel,
        kelas: pkg.kelas,
        teacherName: pkg.teacherName,
        questionMode: pkg.questionMode,
        questions: pkg.questions.map((q) => ({
          id: q.id,
          type: q.type,
          question: q.question,
          options: q.options || [],
          maxScore: q.maxScore,
        })),
      },
    });
  });

  app.post('/api/submissions', async (req, res) => {
    try {
      const store = await refreshStoreFromRemote(true);
      const packageId = String(req.body?.packageId || '').trim();
      const studentId = String(req.body?.studentId || '').trim() || `std_${crypto.randomUUID().slice(0, 8)}`;
      const studentName = String(req.body?.studentName || '').trim() || 'Peserta Ujian';
      const studentNis = String(req.body?.studentNis || '').trim();
      const studentClass = String(req.body?.studentClass || '').trim() || 'Umum';
      const examId = String(req.body?.examId || '').trim() || undefined;
      const responsesMap = (req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {}) as Record<
        string,
        string
      >;

      const pkg = store.packages.find((p) => p.id === packageId && p.status === 'published');
      if (!pkg) {
        return res.status(404).json({ error: 'Paket soal tidak ditemukan.' });
      }

      const gradedAnswers: AnswerGrade[] = pkg.questions.map((q) => {
        const rawAns = String(responsesMap[q.id] ?? '').trim();
        if (q.type === 'PG') {
          const studentLetter = rawAns.toUpperCase().charAt(0);
          const keyLetter = q.answer.trim().toUpperCase().charAt(0);
          const isCorrect = Boolean(studentLetter && keyLetter && studentLetter === keyLetter);
          return {
            questionId: q.id,
            type: 'PG',
            studentAnswer: rawAns,
            isCorrect,
            score: isCorrect ? q.maxScore : 0,
            maxScore: q.maxScore,
            gradedBy: 'auto',
          };
        }
        return {
          questionId: q.id,
          type: 'ESAY',
          studentAnswer: rawAns,
          score: 0,
          maxScore: q.maxScore,
          gradedBy: undefined,
        };
      });

      const submission: StudentSubmission = {
        id: `sub_${crypto.randomUUID().slice(0, 12)}`,
        schoolId: pkg.schoolId,
        schoolName: pkg.schoolName,
        packageId: pkg.id,
        packageTitle: pkg.title,
        mapel: pkg.mapel,
        kelas: pkg.kelas,
        examId,
        studentId,
        studentName,
        studentNis: studentNis || undefined,
        studentClass,
        answers: gradedAnswers,
        pgScore: 0,
        pgMaxScore: 0,
        essayScore: 0,
        essayMaxScore: 0,
        totalScore: 0,
        overallFeedback: '',
        status: 'needs_review',
        submittedAt: Date.now(),
      };

      recalculateSubmissionScores(submission);
      store.submissions.unshift(submission);
      await saveStoreAsync();

      return res.status(201).json({
        submission: {
          id: submission.id,
          status: submission.status,
          pgScore: submission.pgScore,
          pgMaxScore: submission.pgMaxScore,
          hasEssay: submission.essayMaxScore > 0,
          totalScore: submission.totalScore,
          submittedAt: submission.submittedAt,
        },
      });
    } catch (err) {
      console.error('Submit CBT error:', err);
      return res.status(500).json({ error: 'Gagal menyimpan jawaban ujian.' });
    }
  });

  app.get('/api/student/submissions', async (req, res) => {
    const store = await refreshStoreFromRemote();
    const studentId = String(req.query.studentId || '').trim();
    const studentName = String(req.query.studentName || '').trim().toLowerCase();

    if (!studentId && !studentName) {
      return res.status(400).json({ error: 'Identitas siswa diperlukan.' });
    }

    const list = store.submissions
      .filter(
        (s) =>
          (studentId && s.studentId === studentId) ||
          (studentName && s.studentName.trim().toLowerCase() === studentName)
      )
      .sort((a, b) => b.submittedAt - a.submittedAt)
      .map((s) => {
        const pkg = store.packages.find((p) => p.id === s.packageId);
        return {
          id: s.id,
          packageId: s.packageId,
          packageTitle: s.packageTitle,
          mapel: s.mapel,
          teacherName: pkg?.teacherName || s.gradedByTeacherName || 'Guru Mata Pelajaran',
          status: s.status,
          pgScore: s.pgScore,
          pgMaxScore: s.pgMaxScore,
          essayScore: s.essayScore,
          essayMaxScore: s.essayMaxScore,
          totalScore: s.totalScore,
          overallFeedback: s.overallFeedback,
          submittedAt: s.submittedAt,
          gradedAt: s.gradedAt,
          itemFeedbacks:
            s.status === 'graded'
              ? s.answers.map((a, idx) => {
                  const q = pkg?.questions.find((item) => item.id === a.questionId);
                  return {
                    no: idx + 1,
                    type: a.type,
                    question: q?.question || '',
                    studentAnswer: a.studentAnswer,
                    score: a.score,
                    maxScore: a.maxScore,
                    isCorrect: a.isCorrect,
                    feedback: a.feedback || '',
                  };
                })
              : [],
        };
      });

    return res.json({ submissions: list });
  });

  // =========================================================================
  // 7. EXISTING ANDROID STUDIO & ASSET ROUTES
  // =========================================================================
  app.get('/api/android/files', (_req, res) => {
    try {
      const relFiles = collectFilesRecursive(ANDROID_DIR);
      const files = relFiles.map((rel) => {
        const full = path.join(ANDROID_DIR, rel);
        const stat = fs.statSync(full);
        const text = isTextFile(rel);
        return {
          path: rel,
          size: stat.size,
          isText: text,
          content: text && stat.size < 260000 ? fs.readFileSync(full, 'utf-8') : null,
        };
      });
      res.json({ root: 'android-native', count: files.length, files });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to list Android files';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/android/download-zip', async (_req, res) => {
    try {
      const zip = new JSZip();
      const relFiles = collectFilesRecursive(ANDROID_DIR);
      for (const rel of relFiles) {
        const full = path.join(ANDROID_DIR, rel);
        zip.file(`prida-exambro-android/${rel}`, fs.readFileSync(full));
      }

      const webAssetsDir = 'prida-exambro-android/app/src/main/assets/web';
      const exambroPath = path.join(PUBLIC_DIR, 'exambro.html');
      if (fs.existsSync(exambroPath)) {
        zip.file(`${webAssetsDir}/index.html`, fs.readFileSync(exambroPath));
      }
      for (const assetName of ['manifest.json', 'sw.js', 'cbt-exam.html']) {
        const p = path.join(PUBLIC_DIR, assetName);
        if (fs.existsSync(p)) zip.file(`${webAssetsDir}/${assetName}`, fs.readFileSync(p));
      }
      const teacherPortalJs = path.join(PUBLIC_DIR, 'js', 'teacher-portal.js');
      if (fs.existsSync(teacherPortalJs)) {
        zip.file(`${webAssetsDir}/js/teacher-portal.js`, fs.readFileSync(teacherPortalJs));
      }
      const iconsDir = path.join(PUBLIC_DIR, 'icons');
      if (fs.existsSync(iconsDir)) {
        for (const icon of fs.readdirSync(iconsDir)) {
          const iconPath = path.join(iconsDir, icon);
          if (fs.statSync(iconPath).isFile()) {
            zip.file(`${webAssetsDir}/icons/${icon}`, fs.readFileSync(iconPath));
          }
        }
      }

      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="prida-exambro-native-android-admob.zip"'
      );
      res.send(buffer);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to generate ZIP';
      res.status(500).json({ error: message });
    }
  });

  // Static PWA assets (.well-known, icons, screenshots, manifest.json, sw.js, cbt-exam.html, js/*)
  app.use(
    express.static(PUBLIC_DIR, {
      index: false,
      setHeaders: (res, filePath) => {
        const lower = filePath.toLowerCase();
        if (
          lower.endsWith('.html') ||
          lower.endsWith('.js') ||
          lower.endsWith('.css') ||
          lower.endsWith('.json')
        ) {
          setNoCacheHeaders(res);
        }
      },
    })
  );

  // Serve polished Exambro PWA at root '/', Admin portal '/admin', and school-scoped routes '/s/:slug'
  app.get(['/', '/admin', '/s/:slug', '/s/:slug/admin'], (_req, res) => {
    const exambroFile = path.join(PUBLIC_DIR, 'exambro.html');
    if (fs.existsSync(exambroFile)) {
      setNoCacheHeaders(res);
      return res.sendFile(exambroFile);
    }
    return res.status(404).send('Exambro app not found.');
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(DIST_DIR, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.toLowerCase().endsWith('.html')) {
            setNoCacheHeaders(res);
          }
        },
      })
    );
    app.get('/android-studio', (_req, res) => {
      setNoCacheHeaders(res);
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
    app.get('*', (_req, res) => {
      setNoCacheHeaders(res);
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PRIDA EXAMBRO Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
