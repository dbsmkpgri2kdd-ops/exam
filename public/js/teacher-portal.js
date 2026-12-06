// PRIDA EXAMBRO 2026 - Teacher Portal, Admin Pengelola & Super Admin Management
(function () {
  let teacherToken = null;
  let teacherProfile = null;
  let adminServerToken = null;
  let superAdminToken = null;
  let superAdminProfile = null;

  let teacherPackages = [];
  let teacherSubmissions = [];
  let publishedForAdmin = [];
  let saSchools = [];
  let saDefaultSupabase = { url: '', anonKey: '' };
  let saTeachers = [];
  let saAdmins = [];
  let adminSchoolTeachers = [];
  let adminCoAdmins = [];
  let activeAdminSettingTab = 'teachers';
  let adminPortalSchoolContext = null;
  let teacherSchoolContext = null;

  let currentDraftPackageId = null;
  let currentDraftQuestions = [];
  let activeGradingSubId = null;
  let latestAnalyticsData = null;
  let currentAiSourceMode = 'topic';
  let uploadedWordFileName = '';

  window.setAdminServerToken = function (token) {
    adminServerToken = token || null;
  };
  window.getAdminServerToken = function () {
    return adminServerToken;
  };
  window.saveSchoolCapacityMode = async function (highCapacityMode) {
    if (!adminServerToken) return null;
    const data = await apiFetch(
      '/api/admin/school-capacity',
      {
        method: 'PUT',
        body: JSON.stringify({ highCapacityMode: Boolean(highCapacityMode) }),
      },
      adminServerToken
    );
    if (data && data.school) {
      adminPortalSchoolContext = data.school;
    }
    return data;
  };
  window.saveSchoolTargetClassesApi = async function (targetClasses) {
    if (!adminServerToken) return null;
    const data = await apiFetch(
      '/api/admin/school-classes',
      {
        method: 'PUT',
        body: JSON.stringify({ targetClasses }),
      },
      adminServerToken
    );
    if (data && data.school) {
      adminPortalSchoolContext = data.school;
      teacherSchoolContext = data.school;
    }
    return data;
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateShort(ts) {
    if (!ts) return '-';
    try {
      return new Date(ts).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return '-';
    }
  }

  function isBelajarIdEmail(email) {
    return /^[a-z0-9._%+-]+@([a-z0-9-]+\.)*belajar\.id$/i.test(String(email || '').trim());
  }

  function isSupabaseServiceRoleJwtClient(token) {
    try {
      const parts = String(token || '').trim().split('.');
      if (parts.length !== 3) return false;
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const payload = JSON.parse(atob(padded));
      return String(payload?.role || '').toLowerCase() === 'service_role';
    } catch {
      return false;
    }
  }

  function notify(msg, type = 'info') {
    if (typeof window.showNotify === 'function') {
      window.showNotify(msg, type);
    }
  }

  const REMOTE_API_ORIGIN = 'https://exam-prida.ai.studio';
  function resolveApiUrl(url) {
    if (/^https?:\/\//i.test(String(url || ''))) return url;
    const host = String(window.location.hostname || '').toLowerCase();
    const useRemote =
      window.location.protocol === 'file:' ||
      host === 'appassets.androidplatform.net' ||
      host === 'exam-prida.web.app' ||
      host === 'exam-prida.firebaseapp.com';
    return useRemote ? `${REMOTE_API_ORIGIN}${url}` : url;
  }

  function getAppPublicOrigin() {
    const host = String(window.location.hostname || '').toLowerCase();
    if (
      window.location.protocol === 'file:' ||
      host === 'appassets.androidplatform.net' ||
      host === 'exam-prida.web.app' ||
      host === 'exam-prida.firebaseapp.com'
    ) {
      return REMOTE_API_ORIGIN;
    }
    return window.location.origin;
  }

  function slugifySchoolLocal(input) {
    return String(input || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
  }

  function isSafeHttpUrlLocal(value) {
    return /^https?:\/\/.+/i.test(String(value || '').trim());
  }

  async function copyTextSafe(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      notify(successMsg || 'Link berhasil disalin!', 'success');
    } catch {
      notify('Salin manual link berikut: ' + text, 'info');
    }
  }

  async function apiFetch(url, options = {}, token = teacherToken) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(resolveApiUrl(url), Object.assign({}, options, { headers }));
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      throw new Error(
        'Server API backend tidak aktif di domain ini. Pastikan aplikasi dijalankan dengan server Node.js (npm start), bukan static hosting saja (seperti Firebase Hosting).'
      );
    }
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      throw new Error(`Respons server tidak valid (${res.status})`);
    }
    if (!res.ok) {
      throw new Error(data.error || `Permintaan gagal (${res.status})`);
    }
    return data;
  }

  // =========================================================================
  // 1. TEACHER AUTHENTICATION (LOGIN & REGISTER belajar.id)
  // =========================================================================
  window.toggleTeacherAuthMode = function (mode) {
    const isReg = mode === 'register';
    document.getElementById('teacher-login-form')?.classList.toggle('hidden-element', isReg);
    document.getElementById('teacher-register-form')?.classList.toggle('hidden-element', !isReg);
    const btnLogin = document.getElementById('btn-tab-teacher-login');
    const btnReg = document.getElementById('btn-tab-teacher-register');
    if (btnLogin && btnReg) {
      btnLogin.className = !isReg
        ? 'flex-1 py-2.5 text-xs font-bold rounded-lg bg-white text-indigo-700 shadow-sm'
        : 'flex-1 py-2.5 text-xs font-bold rounded-lg text-slate-500 hover:text-slate-800';
      btnReg.className = isReg
        ? 'flex-1 py-2.5 text-xs font-bold rounded-lg bg-white text-indigo-700 shadow-sm'
        : 'flex-1 py-2.5 text-xs font-bold rounded-lg text-slate-500 hover:text-slate-800';
    }
  };

  window.handleTeacherLogin = async function () {
    const emailEl = document.getElementById('teacher-login-email');
    const pwdEl = document.getElementById('teacher-login-pwd');
    const btn = document.getElementById('btn-teacher-login-submit');
    const email = (emailEl?.value || '').trim().toLowerCase();
    const password = pwdEl?.value || '';

    if (!isBelajarIdEmail(email)) {
      notify('Gunakan email resmi akun belajar.id (contoh: guru@guru.smk.belajar.id).', 'error');
      emailEl?.focus();
      return;
    }
    if (!password) {
      notify('Password wajib diisi.', 'error');
      pwdEl?.focus();
      return;
    }

    const activeSchool = window.__ACTIVE_SCHOOL__ || null;
    if (window.__REQUIRES_NPSN__ && !activeSchool) {
      notify('Silakan masukkan dan verifikasi NPSN sekolah Anda terlebih dahulu sebelum masuk.', 'error');
      document.getElementById('login-npsn-input')?.focus();
      return;
    }

    const activeSchoolSlug = activeSchool?.slug || window.__ACTIVE_PORTAL_SCHOOL_SLUG__ || '';

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memverifikasi...';
    }
    try {
      const data = await apiFetch(
        '/api/teacher/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            schoolId: activeSchool?.id || undefined,
            schoolSlug: activeSchoolSlug || undefined,
            npsn: activeSchool?.npsn || undefined,
          }),
        },
        null
      );
      if (data.school && typeof window.applySchoolSupabaseContext === 'function') {
        window.applySchoolSupabaseContext(data.school);
      }
      enterTeacherDashboard(data.token, data.teacher, data.school || null);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Masuk Dashboard Guru';
      }
    }
  };

  window.handleTeacherRegister = async function () {
    const nameEl = document.getElementById('teacher-reg-name');
    const emailEl = document.getElementById('teacher-reg-email');
    const subjectEl = document.getElementById('teacher-reg-subject');
    const nipEl = document.getElementById('teacher-reg-nip');
    const pwdEl = document.getElementById('teacher-reg-pwd');
    const pwdConfirmEl = document.getElementById('teacher-reg-pwd-confirm');
    const schoolEl = document.getElementById('teacher-reg-school');
    const pendingBannerEl = document.getElementById('teacher-reg-pending-banner');
    const btn = document.getElementById('btn-teacher-reg-submit');

    const name = (nameEl?.value || '').trim();
    const email = (emailEl?.value || '').trim().toLowerCase();
    const subject = (subjectEl?.value || '').trim() || 'Umum';
    const nip = (nipEl?.value || '').trim();
    const password = pwdEl?.value || '';
    const confirm = pwdConfirmEl?.value || '';
    const activeSchool = window.__ACTIVE_SCHOOL__ || null;
    const schoolId = activeSchool?.id || (schoolEl?.value || '').trim();
    const schoolSlug = activeSchool?.slug || window.__ACTIVE_PORTAL_SCHOOL_SLUG__ || '';
    const schoolNpsn = activeSchool?.npsn || '';

    if (window.__REQUIRES_NPSN__ && !activeSchool && !schoolId && !schoolSlug) {
      notify('Silakan masukkan dan verifikasi NPSN sekolah Anda terlebih dahulu sebelum mendaftar.', 'error');
      document.getElementById('login-npsn-input')?.focus();
      return;
    }
    if (name.length < 3) {
      notify('Nama lengkap guru minimal 3 karakter.', 'error');
      nameEl?.focus();
      return;
    }
    if (!isBelajarIdEmail(email)) {
      notify('Pendaftaran guru wajib menggunakan email belajar.id (misal: nama@guru.smk.belajar.id).', 'error');
      emailEl?.focus();
      return;
    }
    if (password.length < 6) {
      notify('Password minimal 6 karakter.', 'error');
      pwdEl?.focus();
      return;
    }
    if (password !== confirm) {
      notify('Konfirmasi password tidak cocok.', 'error');
      pwdConfirmEl?.focus();
      return;
    }

    if (pendingBannerEl) pendingBannerEl.classList.add('hidden-element');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Mendaftarkan Akun...';
    }
    try {
      const data = await apiFetch(
        '/api/teacher/register',
        {
          method: 'POST',
          body: JSON.stringify({
            name,
            email,
            subject,
            nip,
            password,
            schoolId: schoolId || undefined,
            schoolSlug: schoolSlug || undefined,
            npsn: schoolNpsn || undefined,
          }),
        },
        null
      );
      if (data.pendingApproval) {
        if (pwdEl) pwdEl.value = '';
        if (pwdConfirmEl) pwdConfirmEl.value = '';
        if (pendingBannerEl) {
          pendingBannerEl.textContent = data.message || 'Pendaftaran berhasil dikirim dan menunggu persetujuan Admin Pengelola sekolah Anda.';
          pendingBannerEl.classList.remove('hidden-element');
        }
        window.toggleTeacherAuthMode('login');
        const loginEmailEl = document.getElementById('teacher-login-email');
        if (loginEmailEl) loginEmailEl.value = email;
        notify(data.message || 'Pendaftaran menunggu persetujuan Admin sekolah.', 'success');
        return;
      }
      if (data.school && typeof window.applySchoolSupabaseContext === 'function') {
        window.applySchoolSupabaseContext(data.school);
      }
      notify('Registrasi akun guru belajar.id berhasil!', 'success');
      enterTeacherDashboard(data.token, data.teacher, data.school || null);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Daftar dengan belajar.id';
      }
    }
  };

  function getEffectiveSchoolTargetClasses() {
    const raw =
      (Array.isArray(teacherSchoolContext?.targetClasses) && teacherSchoolContext.targetClasses.length
        ? teacherSchoolContext.targetClasses
        : null) ||
      (Array.isArray(window.__ACTIVE_SCHOOL__?.targetClasses) && window.__ACTIVE_SCHOOL__.targetClasses.length
        ? window.__ACTIVE_SCHOOL__.targetClasses
        : null) ||
      (typeof window.getSchoolConfiguredClasses === 'function' ? window.getSchoolConfiguredClasses() : null) ||
      [];
    const seen = new Set();
    const out = [];
    raw.forEach((item) => {
      const clean = String(item || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(clean);
    });
    return out;
  }

  window.onTeacherKelasChange = function () {
    const sel = document.getElementById('t-ai-kelas')?.value || '';
    const customBox = document.getElementById('t-ai-kelas-custom-box');
    if (customBox) {
      customBox.classList.toggle('hidden-element', sel !== '__CUSTOM__');
    }
  };

  function getSelectedTeacherKelasValue() {
    const sel = document.getElementById('t-ai-kelas')?.value || '';
    if (sel === '__CUSTOM__') {
      return (document.getElementById('t-ai-kelas-custom')?.value || '').trim();
    }
    return sel.trim();
  }

  window.refreshTeacherClassSelectors = function () {
    const select = document.getElementById('t-ai-kelas');
    if (!select) return;
    const prev = select.value;
    const configured = getEffectiveSchoolTargetClasses();
    const defaults = [
      { value: 'X', label: 'Kelas X (SMA/SMK)' },
      { value: 'XI', label: 'Kelas XI (SMA/SMK)' },
      { value: 'XII', label: 'Kelas XII (SMA/SMK)' },
      { value: 'VII', label: 'Kelas VII (SMP)' },
      { value: 'VIII', label: 'Kelas VIII (SMP)' },
      { value: 'IX', label: 'Kelas IX (SMP)' },
      { value: 'VI', label: 'Kelas VI (SD)' },
    ];
    const items = configured.length > 0 ? configured.map((c) => ({ value: c, label: c })) : defaults;
    select.innerHTML =
      items.map((item) => `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`).join('') +
      '<option value="__CUSTOM__">Kelas Lainnya...</option>';
    if (prev && Array.from(select.options).some((o) => o.value === prev)) {
      select.value = prev;
    } else if (select.options.length > 0) {
      select.selectedIndex = 0;
    }
    window.onTeacherKelasChange();
  };

  function enterTeacherDashboard(token, teacher, school = null) {
    teacherToken = token;
    teacherProfile = teacher;
    teacherSchoolContext = school || window.__ACTIVE_SCHOOL__ || null;

    if (typeof window.syncOwnerAdProtection === 'function') {
      window.syncOwnerAdProtection(false);
    }
    if (typeof window.showPage === 'function') {
      window.showPage('teacher-page');
    }
    if (typeof window.syncNativeAdsVisibility === 'function') {
      window.syncNativeAdsVisibility();
    }

    const nameEl = document.getElementById('teacher-header-name');
    const emailEl = document.getElementById('teacher-header-email');
    const mapelEl = document.getElementById('teacher-header-subject');
    const schoolEl = document.getElementById('teacher-header-school');
    if (nameEl) nameEl.textContent = teacher.name;
    if (emailEl) emailEl.textContent = teacher.email;
    if (mapelEl) mapelEl.textContent = teacher.subject || 'Guru Mata Pelajaran';
    if (schoolEl) schoolEl.textContent = teacher.school ? `Sekolah: ${teacher.school}` : '';

    const mapelSelect = document.getElementById('t-ai-mapel');
    if (mapelSelect && teacher.subject) {
      const match = Array.from(mapelSelect.options).find(
        (o) => o.value.toLowerCase() === teacher.subject.toLowerCase()
      );
      if (match) mapelSelect.value = match.value;
    }

    window.refreshTeacherClassSelectors();
    if (!teacherSchoolContext || !Array.isArray(teacherSchoolContext.targetClasses)) {
      apiFetch('/api/teacher/me')
        .then((me) => {
          if (me && me.school) {
            teacherSchoolContext = me.school;
            if (typeof window.applySchoolSupabaseContext === 'function') {
              window.applySchoolSupabaseContext(me.school);
            }
            window.refreshTeacherClassSelectors();
          }
        })
        .catch(() => {});
    }

    window.switchTeacherTab('bank');
    loadTeacherPackages();
    loadTeacherSubmissions();
  }

  window.logoutTeacher = async function () {
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm('Keluar dari Dashboard Guru?', 'Keluar Akun Guru')
      : true;
    if (!ok) return;
    teacherToken = null;
    teacherProfile = null;
    teacherSchoolContext = null;
    teacherPackages = [];
    teacherSubmissions = [];
    currentDraftPackageId = null;
    currentDraftQuestions = [];
    if (typeof window.showPage === 'function') {
      window.showPage('login-page');
    }
    if (typeof window.setRole === 'function') {
      window.setRole('teacher');
    }
  };

  // =========================================================================
  // 2. TEACHER DASHBOARD NAVIGATION & TAB SWITCHING
  // =========================================================================
  window.toggleTeacherSidebar = function () {
    const sidebar = document.getElementById('teacher-sidebar');
    const overlay = document.getElementById('teacher-sidebar-overlay');
    if (!sidebar || !overlay) return;
    if (window.innerWidth < 1024) {
      const isOpen = sidebar.classList.contains('translate-x-0');
      sidebar.classList.toggle('translate-x-0', !isOpen);
      sidebar.classList.toggle('-translate-x-full', isOpen);
      overlay.classList.toggle('hidden', isOpen);
    }
  };

  window.switchTeacherTab = function (tab) {
    ['bank', 'grading', 'analytics'].forEach((t) => {
      document.getElementById(`teacher-section-${t}`)?.classList.toggle('hidden-element', t !== tab);
      const btn = document.getElementById(`teacher-tab-${t}`);
      if (btn) {
        btn.classList.toggle('sidebar-active', t === tab);
      }
    });
    const titles = {
      bank: 'Bank Soal & AI Generator',
      grading: 'Sistem Penilaian & Umpan Balik',
      analytics: 'Analisis Hasil & Laporan',
    };
    const titleEl = document.getElementById('teacher-page-title');
    if (titleEl) titleEl.textContent = titles[tab] || 'Dashboard Guru';

    if (window.innerWidth < 1024) {
      const sidebar = document.getElementById('teacher-sidebar');
      if (sidebar && sidebar.classList.contains('translate-x-0')) {
        window.toggleTeacherSidebar();
      }
    }

    if (tab === 'grading') {
      loadTeacherSubmissions();
    } else if (tab === 'analytics') {
      loadTeacherAnalytics();
    }

    if (typeof window.syncNativeAdsVisibility === 'function') {
      window.syncNativeAdsVisibility();
    }
  };

  // =========================================================================
  // 3. MODULE 1: AI QUESTION GENERATOR, EDITOR & PUBLISH SOAL
  // =========================================================================
  window.onTeacherMapelChange = function () {
    const sel = document.getElementById('t-ai-mapel')?.value || '';
    const customBox = document.getElementById('t-ai-mapel-custom-box');
    if (customBox) {
      customBox.classList.toggle('hidden-element', sel !== '__CUSTOM__');
    }
  };

  window.onTeacherQuestionTypeChange = function () {
    const qType = document.getElementById('t-ai-qtype')?.value || 'PG';
    const splitBox = document.getElementById('t-ai-mix-split');
    const countLabel = document.getElementById('t-ai-count-label');
    const countInput = document.getElementById('t-ai-count');

    if (splitBox) {
      splitBox.classList.toggle('hidden-element', qType !== 'PG+ESAY');
    }

    const maxTotal = qType === 'PG' ? 50 : qType === 'ESAY' ? 20 : 70;
    if (countLabel) {
      countLabel.textContent =
        qType === 'PG'
          ? 'Jumlah Butir Soal PG (Maks 50)'
          : qType === 'ESAY'
          ? 'Jumlah Butir Soal Esay (Maks 20)'
          : 'Total Soal PG + Esay (Maks 70)';
    }
    if (countInput) {
      countInput.max = String(maxTotal);
      const cur = Number(countInput.value || 10);
      if (cur > maxTotal) countInput.value = String(maxTotal);
      if (cur < 1) countInput.value = '1';
    }
    syncMixCounts();
  };

  function syncMixCounts() {
    const qType = document.getElementById('t-ai-qtype')?.value || 'PG';
    const maxTotal = qType === 'PG' ? 50 : qType === 'ESAY' ? 20 : 70;
    const total = Math.max(1, Math.min(maxTotal, Number(document.getElementById('t-ai-count')?.value || 10)));
    if (qType === 'PG+ESAY') {
      const pgEl = document.getElementById('t-ai-pg-count');
      const esEl = document.getElementById('t-ai-essay-count');
      if (pgEl && esEl) {
        let es = Math.min(20, Math.max(1, Math.floor(total * 0.3)));
        let pg = Math.min(50, Math.max(1, total - es));
        if (pg + es < total) {
          es = Math.min(20, Math.max(1, total - pg));
        }
        pgEl.value = String(pg);
        esEl.value = String(es);
      }
    }
  }

  window.onMixSplitChange = function () {
    const pgEl = document.getElementById('t-ai-pg-count');
    const esEl = document.getElementById('t-ai-essay-count');
    const countInput = document.getElementById('t-ai-count');
    if (!pgEl || !esEl) return;
    const pg = Math.max(1, Math.min(50, Number(pgEl.value || 1)));
    const es = Math.max(1, Math.min(20, Number(esEl.value || 1)));
    if (Number(pgEl.value) > 50) pgEl.value = '50';
    if (Number(esEl.value) > 20) esEl.value = '20';
    if (countInput) countInput.value = String(pg + es);
  };

  window.onTotalCountChange = function () {
    syncMixCounts();
  };

  function getSelectedMapelValue() {
    const sel = document.getElementById('t-ai-mapel')?.value || '';
    if (sel === '__CUSTOM__') {
      return (document.getElementById('t-ai-mapel-custom')?.value || '').trim();
    }
    return sel;
  }

  window.switchTeacherAiSourceMode = function (mode) {
    const validMode = mode === 'text' ? 'text' : mode === 'word' ? 'word' : 'topic';
    currentAiSourceMode = validMode;

    const btnMap = {
      topic: document.getElementById('t-ai-mode-btn-topic'),
      text: document.getElementById('t-ai-mode-btn-text'),
      word: document.getElementById('t-ai-mode-btn-word'),
    };
    const activeCls = 'px-3 py-1.5 text-xs font-bold rounded-md bg-white text-indigo-700 shadow-sm transition-all';
    const inactiveCls = 'px-3 py-1.5 text-xs font-bold rounded-md text-slate-600 hover:text-slate-900 transition-all';
    Object.keys(btnMap).forEach((k) => {
      if (btnMap[k]) btnMap[k].className = k === validMode ? activeCls : inactiveCls;
    });

    document.getElementById('t-ai-source-topic-panel')?.classList.toggle('hidden-element', validMode !== 'topic');
    document.getElementById('t-ai-source-text-panel')?.classList.toggle('hidden-element', validMode !== 'text');
    document.getElementById('t-ai-source-word-panel')?.classList.toggle('hidden-element', validMode !== 'word');
    document.getElementById('t-ai-source-action-wrap')?.classList.toggle('hidden-element', validMode === 'topic');
    document.getElementById('t-ai-focus-note-wrap')?.classList.toggle('hidden-element', validMode === 'topic');

    window.onTeacherSourceActionChange();
  };

  window.updatePasteTextStats = function () {
    const text = (document.getElementById('t-ai-paste-text')?.value || '').trim();
    const chars = text.length;
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const statsEl = document.getElementById('t-ai-paste-stats');
    if (statsEl) statsEl.textContent = `${words} kata · ${chars} karakter`;
  };

  window.clearTeacherAiSourceText = function () {
    const el = document.getElementById('t-ai-paste-text');
    if (el) el.value = '';
    window.updatePasteTextStats();
  };

  window.onTeacherSourceActionChange = function () {
    const action = document.getElementById('t-ai-source-action')?.value || 'auto';
    const extractWrap = document.getElementById('t-ai-extract-all-wrap');
    const isExtract = currentAiSourceMode !== 'topic' && action === 'extract';
    if (extractWrap) {
      extractWrap.classList.toggle('hidden-element', !isExtract);
    }
    if (!isExtract) {
      const cb = document.getElementById('t-ai-extract-all');
      if (cb) cb.checked = false;
    }
    window.onTeacherExtractAllToggle();
  };

  window.onTeacherExtractAllToggle = function () {
    const action = document.getElementById('t-ai-source-action')?.value || 'auto';
    const extractAll =
      currentAiSourceMode !== 'topic' &&
      action === 'extract' &&
      Boolean(document.getElementById('t-ai-extract-all')?.checked);

    const countInput = document.getElementById('t-ai-count');
    const pgInput = document.getElementById('t-ai-pg-count');
    const esInput = document.getElementById('t-ai-essay-count');
    if (countInput) countInput.disabled = extractAll;
    if (pgInput) pgInput.disabled = extractAll;
    if (esInput) esInput.disabled = extractAll;
  };

  window.onWordDragOver = function (e) {
    e.preventDefault();
    e.stopPropagation();
    const dz = document.getElementById('t-ai-word-dropzone');
    if (dz) {
      dz.classList.add('border-indigo-500', 'bg-indigo-50/40');
    }
  };

  window.onWordDragLeave = function (e) {
    e.preventDefault();
    e.stopPropagation();
    const dz = document.getElementById('t-ai-word-dropzone');
    if (dz) {
      dz.classList.remove('border-indigo-500', 'bg-indigo-50/40');
    }
  };

  window.onWordDrop = function (e) {
    e.preventDefault();
    e.stopPropagation();
    window.onWordDragLeave(e);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleWordFileUpload(file);
  };

  window.onWordFileInputChange = function (input) {
    const file = input?.files?.[0];
    if (file) handleWordFileUpload(file);
  };

  window.clearTeacherAiWordFile = function () {
    uploadedWordFileName = '';
    const fileInput = document.getElementById('t-ai-word-file');
    if (fileInput) fileInput.value = '';
    const textEl = document.getElementById('t-ai-word-text');
    if (textEl) textEl.value = '';
    document.getElementById('t-ai-word-preview-wrap')?.classList.add('hidden-element');
    document.getElementById('t-ai-word-dropzone')?.classList.remove('hidden-element');
  };

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Gagal membaca file dari perangkat.'));
      reader.readAsDataURL(file);
    });
  }

  async function handleWordFileUpload(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['doc', 'docx', 'rtf', 'txt'].includes(ext)) {
      notify('Format file tidak didukung. Pilih file Word (.docx / .doc), .rtf, atau .txt.', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      notify('Ukuran file terlalu besar. Maksimal 10 MB.', 'error');
      return;
    }

    const loader = document.getElementById('t-ai-word-loader');
    const previewWrap = document.getElementById('t-ai-word-preview-wrap');
    loader?.classList.remove('hidden-element');

    try {
      const base64Data = await readFileAsDataUrl(file);
      const data = await apiFetch('/api/ai/extract-document', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          base64Data,
        }),
      });

      uploadedWordFileName = data.fileName || file.name;
      const textEl = document.getElementById('t-ai-word-text');
      const infoEl = document.getElementById('t-ai-word-file-info');
      if (textEl) textEl.value = data.text || '';
      if (infoEl) {
        infoEl.textContent = `${uploadedWordFileName} (${data.format || ext.toUpperCase()}) · ${data.wordCount || 0} kata · ${data.charCount || 0} karakter${data.truncated ? ' (dipotong 80rb karakter)' : ''}`;
      }
      previewWrap?.classList.remove('hidden-element');
      document.getElementById('t-ai-word-dropzone')?.classList.add('hidden-element');

      const titleInput = document.getElementById('t-pkg-title');
      if (titleInput && !titleInput.value.trim()) {
        titleInput.value = file.name.replace(/\.[^.]+$/, '').slice(0, 60);
      }

      notify(`Teks dari dokumen "${file.name}" berhasil diekstrak (${data.wordCount || 0} kata). Klik Generate Soal AI untuk memproses.`, 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      loader?.classList.add('hidden-element');
    }
  }

  window.generateTeacherAIQuestions = async function () {
    const kelas = getSelectedTeacherKelasValue();
    const mapel = getSelectedMapelValue();
    const difficulty = document.getElementById('t-ai-difficulty')?.value || 'Sedang';
    const specificMaterial =
      currentAiSourceMode === 'topic'
        ? (document.getElementById('t-ai-materi')?.value || '').trim()
        : (document.getElementById('t-ai-focus-note')?.value || '').trim();
    const sourceText =
      currentAiSourceMode === 'text'
        ? (document.getElementById('t-ai-paste-text')?.value || '').trim()
        : currentAiSourceMode === 'word'
        ? (document.getElementById('t-ai-word-text')?.value || '').trim()
        : '';
    const sourceAction = document.getElementById('t-ai-source-action')?.value || 'auto';
    const extractAllFromSource =
      currentAiSourceMode !== 'topic' &&
      sourceAction === 'extract' &&
      Boolean(document.getElementById('t-ai-extract-all')?.checked);

    const questionType = document.getElementById('t-ai-qtype')?.value || 'PG';
    const maxTotal = questionType === 'PG' ? 50 : questionType === 'ESAY' ? 20 : 70;
    const count = Math.max(1, Math.min(maxTotal, Number(document.getElementById('t-ai-count')?.value || 10)));
    const pgCount = Math.max(1, Math.min(50, Number(document.getElementById('t-ai-pg-count')?.value || 10)));
    const essayCount = Math.max(1, Math.min(20, Number(document.getElementById('t-ai-essay-count')?.value || 5)));

    if (!kelas) {
      notify('Pilih kelas terlebih dahulu.', 'error');
      return;
    }
    if (!mapel) {
      notify('Pilih atau isi mata pelajaran terlebih dahulu.', 'error');
      return;
    }
    if (currentAiSourceMode === 'text' && sourceText.length < 20) {
      notify('Tempel teks materi atau soal minimal 20 karakter terlebih dahulu.', 'error');
      document.getElementById('t-ai-paste-text')?.focus();
      return;
    }
    if (currentAiSourceMode === 'word' && sourceText.length < 20) {
      notify('Unggah dokumen Word (.doc / .docx) terlebih dahulu hingga teks terbaca.', 'error');
      return;
    }

    const btn = document.getElementById('btn-t-generate-ai');
    const loader = document.getElementById('t-ai-loader');
    if (btn) btn.disabled = true;
    loader?.classList.remove('hidden-element');

    try {
      const payload = {
        kelas,
        mapel,
        difficulty,
        specificMaterial,
        sourceMode: currentAiSourceMode,
        sourceText: currentAiSourceMode === 'topic' ? undefined : sourceText,
        sourceAction: currentAiSourceMode === 'topic' ? undefined : sourceAction,
        extractAllFromSource,
        questionType,
        count: questionType === 'PG+ESAY' ? pgCount + essayCount : count,
        pgCount: questionType === 'PG+ESAY' ? pgCount : undefined,
        essayCount: questionType === 'PG+ESAY' ? essayCount : undefined,
      };
      const data = await apiFetch('/api/ai/generate-questions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const generated = Array.isArray(data.questions) ? data.questions : [];
      if (generated.length === 0) {
        throw new Error('AI tidak mengembalikan butir soal.');
      }

      currentDraftQuestions = generated;
      const titleInput = document.getElementById('t-pkg-title');
      if (titleInput && !titleInput.value.trim()) {
        if (currentAiSourceMode === 'word' && uploadedWordFileName) {
          titleInput.value = uploadedWordFileName.replace(/\.[^.]+$/, '').slice(0, 60);
        } else {
          titleInput.value = specificMaterial
            ? `${mapel} · ${specificMaterial.slice(0, 42)}`
            : `Evaluasi ${mapel} Kelas ${kelas}`;
        }
      }
      renderDraftQuestionEditor();
      notify(`${generated.length} butir soal berhasil dibuat AI! Periksa lalu klik Simpan Draft atau Publish Soal.`, 'success');
      if (typeof window.showAdMobRewardedInterstitial === 'function') {
        window.showAdMobRewardedInterstitial();
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
      loader?.classList.add('hidden-element');
    }
  };

  window.addManualQuestion = function (type) {
    const qType = type === 'ESAY' ? 'ESAY' : 'PG';
    const newItem = {
      id: `q_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: qType,
      question: '',
      options: qType === 'PG' ? ['A. ', 'B. ', 'C. ', 'D. '] : [],
      answer: qType === 'PG' ? 'A' : '',
      rubric: qType === 'ESAY' ? 'Kriteria: ketepatan konsep (50%), kelengkapan uraian (50%).' : '',
      explanation: '',
      maxScore: qType === 'ESAY' ? 20 : 10,
    };
    currentDraftQuestions.push(newItem);
    renderDraftQuestionEditor();
  };

  window.updateDraftQuestionField = function (idx, field, value) {
    if (!currentDraftQuestions[idx]) return;
    currentDraftQuestions[idx][field] = field === 'maxScore' ? Number(value) || 10 : value;
  };

  window.updateDraftOption = function (qIdx, optIdx, value) {
    if (!currentDraftQuestions[qIdx]) return;
    if (!Array.isArray(currentDraftQuestions[qIdx].options)) {
      currentDraftQuestions[qIdx].options = ['A. ', 'B. ', 'C. ', 'D. '];
    }
    const prefix = String.fromCharCode(65 + optIdx) + '. ';
    const cleaned = value.replace(/^[A-E]\.\s*/i, '');
    currentDraftQuestions[qIdx].options[optIdx] = prefix + cleaned;
  };

  window.removeDraftQuestion = function (idx) {
    currentDraftQuestions.splice(idx, 1);
    renderDraftQuestionEditor();
  };

  window.resetDraftEditor = function () {
    currentDraftPackageId = null;
    currentDraftQuestions = [];
    const titleEl = document.getElementById('t-pkg-title');
    if (titleEl) titleEl.value = '';
    const materiEl = document.getElementById('t-ai-materi');
    if (materiEl) materiEl.value = '';
    const focusEl = document.getElementById('t-ai-focus-note');
    if (focusEl) focusEl.value = '';
    renderDraftQuestionEditor();
  };

  function renderDraftQuestionEditor() {
    const container = document.getElementById('t-draft-editor-list');
    const summaryEl = document.getElementById('t-draft-summary');
    const actionsBar = document.getElementById('t-draft-actions-bar');
    if (!container) return;

    const pgCount = currentDraftQuestions.filter((q) => q.type === 'PG').length;
    const essayCount = currentDraftQuestions.filter((q) => q.type === 'ESAY').length;

    if (summaryEl) {
      summaryEl.textContent = currentDraftQuestions.length
        ? `${currentDraftQuestions.length} Butir Soal (${pgCount} PG · ${essayCount} Esay)`
        : 'Belum ada butir soal di editor';
    }
    if (actionsBar) {
      actionsBar.classList.toggle('hidden-element', currentDraftQuestions.length === 0);
    }

    if (currentDraftQuestions.length === 0) {
      container.innerHTML = `
        <div class="border border-dashed border-slate-200 rounded-xl p-10 text-center bg-slate-50/50">
          <p class="text-sm font-semibold text-slate-700 mb-1">Editor Paket Soal Masih Kosong</p>
          <p class="text-xs text-slate-500">Gunakan form Generator AI di atas atau tambahkan soal secara manual.</p>
        </div>`;
      return;
    }

    container.innerHTML = currentDraftQuestions
      .map((q, idx) => {
        const isEssay = q.type === 'ESAY';
        const optionsHtml = !isEssay
          ? `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5 mt-3">
              ${(q.options || ['A. ', 'B. ', 'C. ', 'D. '])
                .map((opt, oIdx) => {
                  const letter = String.fromCharCode(65 + oIdx);
                  const cleanText = String(opt).replace(/^[A-E][\.\)]\s*/i, '');
                  return `
                    <div class="flex items-center gap-2">
                      <span class="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-bold flex items-center justify-center shrink-0">${letter}</span>
                      <input
                        type="text"
                        value="${escapeHtml(cleanText)}"
                        oninput="updateDraftOption(${idx}, ${oIdx}, this.value)"
                        placeholder="Opsi ${letter}"
                        class="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:border-indigo-500"
                      />
                    </div>
                  `;
                })
                .join('')}
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Kunci Jawaban PG</label>
                <select
                  onchange="updateDraftQuestionField(${idx}, 'answer', this.value)"
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-emerald-700 outline-none focus:border-indigo-500"
                >
                  ${['A', 'B', 'C', 'D', 'E']
                    .slice(0, Math.max(4, (q.options || []).length))
                    .map(
                      (ltr) =>
                        `<option value="${ltr}" ${String(q.answer).toUpperCase().startsWith(ltr) ? 'selected' : ''}>Jawaban ${ltr}</option>`
                    )
                    .join('')}
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Pembahasan Singkat</label>
                <input
                  type="text"
                  value="${escapeHtml(q.explanation || '')}"
                  oninput="updateDraftQuestionField(${idx}, 'explanation', this.value)"
                  placeholder="Alasan jawaban benar..."
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          `
          : `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Kunci / Model Jawaban Uraian</label>
                <textarea
                  rows="2"
                  oninput="updateDraftQuestionField(${idx}, 'answer', this.value)"
                  placeholder="Tuliskan poin kunci jawaban esay..."
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:border-indigo-500"
                >${escapeHtml(q.answer || '')}</textarea>
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Rubrik Penskoran Esay</label>
                <textarea
                  rows="2"
                  oninput="updateDraftQuestionField(${idx}, 'rubric', this.value)"
                  placeholder="Pedoman penilaian guru..."
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 outline-none focus:border-indigo-500"
                >${escapeHtml(q.rubric || '')}</textarea>
              </div>
            </div>
          `;

        return `
          <div class="bg-white border border-slate-200 rounded-xl p-5">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
              <div class="flex items-center gap-2 text-xs text-slate-500 font-medium">
                <span class="font-mono font-bold text-indigo-700">No. ${idx + 1}</span>
                <span aria-hidden="true">·</span>
                <span class="font-semibold text-slate-800">${isEssay ? 'Esay / Uraian' : 'Pilihan Ganda'}</span>
                ${q.cognitiveLevel ? `<span aria-hidden="true">·</span><span>${escapeHtml(q.cognitiveLevel)}</span>` : ''}
                ${q.topicTag ? `<span aria-hidden="true">·</span><span>${escapeHtml(q.topicTag)}</span>` : ''}
              </div>
              <div class="flex items-center gap-3">
                <label class="flex items-center gap-1.5 text-xs text-slate-600">
                  <span>Bobot:</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value="${Number(q.maxScore) || 10}"
                    oninput="updateDraftQuestionField(${idx}, 'maxScore', this.value)"
                    class="w-14 px-2 py-1 bg-slate-50 border border-slate-200 rounded-md font-mono text-xs text-center font-bold text-slate-800"
                  />
                </label>
                <button
                  type="button"
                  onclick="removeDraftQuestion(${idx})"
                  class="text-xs font-semibold text-rose-600 hover:text-rose-700 px-2 py-1 rounded hover:bg-rose-50 transition-colors"
                >
                  Hapus
                </button>
              </div>
            </div>

            <textarea
              rows="2"
              oninput="updateDraftQuestionField(${idx}, 'question', this.value)"
              placeholder="Tulis pertanyaan butir soal..."
              class="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
            >${escapeHtml(q.question)}</textarea>

            ${optionsHtml}
          </div>
        `;
      })
      .join('');
  }

  window.saveTeacherPackage = async function (publishNow, publishScope = 'admin_scheduled', opts = {}) {
    const kelas = getSelectedTeacherKelasValue();
    const mapel = getSelectedMapelValue();
    const difficulty = document.getElementById('t-ai-difficulty')?.value || 'Sedang';
    const specificMaterial =
      currentAiSourceMode === 'topic'
        ? (document.getElementById('t-ai-materi')?.value || '').trim()
        : (document.getElementById('t-ai-focus-note')?.value || '').trim() ||
          (currentAiSourceMode === 'word' && uploadedWordFileName ? `Dokumen: ${uploadedWordFileName}` : 'Materi Teks Guru');
    const questionMode = document.getElementById('t-ai-qtype')?.value || 'PG';
    const kkm = Number(document.getElementById('t-pkg-kkm')?.value || 75);
    const title = (document.getElementById('t-pkg-title')?.value || '').trim() || `${mapel} · Kelas ${kelas}`;

    if (!kelas || !mapel) {
      notify('Kelas dan Mata Pelajaran wajib dipilih.', 'error');
      return null;
    }
    if (currentDraftQuestions.length === 0) {
      notify('Tambahkan atau generate minimal 1 butir soal terlebih dahulu.', 'error');
      return null;
    }

    try {
      const data = await apiFetch('/api/teacher/packages', {
        method: 'POST',
        body: JSON.stringify({
          id: currentDraftPackageId || undefined,
          title,
          kelas,
          mapel,
          difficulty,
          specificMaterial,
          questionMode,
          kkm,
          publish: Boolean(publishNow),
          publishScope: publishNow ? (publishScope === 'daily_direct' ? 'daily_direct' : 'admin_scheduled') : undefined,
          questions: currentDraftQuestions,
        }),
      });

      currentDraftPackageId = data.package.id;
      if (!opts.keepEditor) {
        notify(
          publishNow
            ? 'Paket soal berhasil di-PUBLISH ke Admin! Admin dapat mengambil soal ini untuk ujian terjadwal.'
            : 'Paket soal berhasil disimpan sebagai Draft.',
          'success'
        );
        window.resetDraftEditor();
      }
      await loadTeacherPackages();
      if (publishNow && !opts.silent && typeof window.showAdMobDashboardInterstitial === 'function') {
        window.showAdMobDashboardInterstitial();
      }
      return data.package;
    } catch (err) {
      notify(err.message, 'error');
      return null;
    }
  };

  async function loadTeacherPackages() {
    if (!teacherToken) return;
    try {
      const data = await apiFetch('/api/teacher/packages');
      teacherPackages = Array.isArray(data.packages) ? data.packages : [];
      renderTeacherPackagesList();
      populatePackageSelectors();
    } catch (err) {
      console.warn('Load teacher packages error:', err);
    }
  }

  window.renderTeacherPackagesList = function () {
    const listEl = document.getElementById('t-saved-packages-list');
    if (!listEl) return;

    const filterStatus = document.getElementById('t-pkg-filter-status')?.value || 'all';
    const query = (document.getElementById('t-pkg-search')?.value || '').trim().toLowerCase();

    const filtered = teacherPackages.filter((p) => {
      const isDaily = p.status === 'published' && p.publishScope === 'daily_direct';
      const isAdminPub = p.status === 'published' && !isDaily;
      if (filterStatus === 'daily_direct' && !isDaily) return false;
      if (filterStatus === 'published' && !isAdminPub) return false;
      if (filterStatus === 'draft' && p.status !== 'draft') return false;
      if (query) {
        const hay = `${p.title} ${p.mapel} ${p.kelas} ${p.specificMaterial} ${(p.directShare?.targetClasses || []).join(' ')}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="border border-dashed border-slate-200 rounded-xl p-8 text-center bg-slate-50/50">
          <p class="text-sm font-semibold text-slate-700">Belum Ada Bank Soal</p>
          <p class="text-xs text-slate-500 mt-1">Soal yang Anda simpan, bagikan sebagai Ulangan Harian, atau publish ke Admin akan tampil di sini.</p>
        </div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((p) => {
        const isPub = p.status === 'published';
        const isDaily = isPub && p.publishScope === 'daily_direct';
        const isDailyActive = isDaily && p.directShare?.active !== false;
        const pgCnt = p.questions.filter((q) => q.type === 'PG').length;
        const esCnt = p.questions.filter((q) => q.type === 'ESAY').length;

        const statusText = isDaily
          ? (isDailyActive ? 'ULANGAN HARIAN · AKTIF KE SISWA' : 'ULANGAN HARIAN · NONAKTIF')
          : (isPub ? 'PUBLISH ADMIN (Ujian Terjadwal)' : 'DRAFT');
        const statusCls = isDaily
          ? (isDailyActive ? 'text-indigo-700' : 'text-slate-500')
          : (isPub ? 'text-emerald-700' : 'text-amber-700');

        const dailyMeta = isDaily && p.directShare
          ? `
            <p class="text-[11px] text-indigo-800 bg-indigo-50/80 border border-indigo-100 rounded-lg px-3 py-1.5 mt-2">
              Target Kelas: <strong>${escapeHtml((p.directShare.targetClasses || []).join(', ') || p.kelas)}</strong>
              · Token: <strong class="font-mono">${escapeHtml(p.directShare.token)}</strong>
              · PIN: <strong class="font-mono">${escapeHtml(p.directShare.pin)}</strong>
              · ${Number(p.directShare.duration) || 60} Menit
              ${p.directShare.date ? ` · Tgl ${escapeHtml(p.directShare.date)}` : ''}
            </p>`
          : '';

        return `
          <div class="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                <span class="font-bold ${statusCls}">${statusText}</span>
                <span aria-hidden="true">·</span>
                <span>Kelas ${escapeHtml(p.kelas)}</span>
                <span aria-hidden="true">·</span>
                <span>${escapeHtml(p.mapel)}</span>
                <span aria-hidden="true">·</span>
                <span class="font-mono">${pgCnt} PG / ${esCnt} Esay</span>
                <span aria-hidden="true">·</span>
                <span>${escapeHtml(p.difficulty)}</span>
              </div>
              <h4 class="text-base font-bold text-slate-900 truncate">${escapeHtml(p.title)}</h4>
              ${dailyMeta}
              <p class="text-xs text-slate-500 mt-1.5">
                Diambil Admin: <strong class="font-mono text-slate-800">${p.adoptedCount || 0}x</strong>
                <span class="mx-1.5" aria-hidden="true">·</span>
                Jawaban Masuk: <strong class="font-mono text-slate-800">${p.submissionCount || 0}</strong>
                ${p.pendingGradingCount ? `<span class="mx-1.5" aria-hidden="true">·</span><span class="text-amber-700 font-semibold">${p.pendingGradingCount} perlu dinilai</span>` : ''}
                <span class="mx-1.5" aria-hidden="true">·</span>
                Diperbarui ${formatDateShort(p.updatedAt)}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onclick="editTeacherPackage('${p.id}')"
                class="px-3.5 py-2 text-xs font-semibold border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Edit Soal
              </button>
              <button
                type="button"
                onclick="openTeacherDailyShareModal('${p.id}')"
                class="px-3.5 py-2 text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors"
              >
                ${isDaily ? 'Atur Ulangan Harian' : 'Bagikan Langsung (UH)'}
              </button>
              ${
                isDaily
                  ? `<button
                      type="button"
                      onclick="toggleTeacherDailyActive('${p.id}', ${!isDailyActive})"
                      class="px-3.5 py-2 text-xs font-bold rounded-lg transition-colors ${
                        isDailyActive
                          ? 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }"
                    >
                      ${isDailyActive ? 'Nonaktifkan UH' : 'Aktifkan UH'}
                    </button>`
                  : ''
              }
              <button
                type="button"
                onclick="togglePublishTeacherPackage('${p.id}', ${!(isPub && !isDaily)})"
                class="px-3.5 py-2 text-xs font-bold rounded-lg transition-colors ${
                  isPub && !isDaily
                    ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                }"
              >
                ${isPub && !isDaily ? 'Tarik ke Draft' : 'Publish ke Admin'}
              </button>
              <button
                type="button"
                onclick="deleteTeacherPackage('${p.id}')"
                class="px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
              >
                Hapus
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  };

  window.editTeacherPackage = function (pkgId) {
    const pkg = teacherPackages.find((p) => p.id === pkgId);
    if (!pkg) return;
    currentDraftPackageId = pkg.id;
    currentDraftQuestions = JSON.parse(JSON.stringify(pkg.questions || []));

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setVal('t-pkg-title', pkg.title);
    setVal('t-ai-difficulty', pkg.difficulty);
    setVal('t-ai-materi', pkg.specificMaterial || '');
    setVal('t-ai-qtype', pkg.questionMode || 'PG');
    setVal('t-pkg-kkm', String(pkg.kkm || 75));
    window.onTeacherQuestionTypeChange();

    const kelasSelect = document.getElementById('t-ai-kelas');
    if (kelasSelect) {
      const opt = Array.from(kelasSelect.options).find((o) => o.value === pkg.kelas);
      if (opt) {
        kelasSelect.value = pkg.kelas;
        document.getElementById('t-ai-kelas-custom-box')?.classList.add('hidden-element');
      } else {
        kelasSelect.value = '__CUSTOM__';
        document.getElementById('t-ai-kelas-custom-box')?.classList.remove('hidden-element');
        setVal('t-ai-kelas-custom', pkg.kelas || '');
      }
    }

    const pgCnt = (pkg.questions || []).filter((q) => q.type === 'PG').length;
    const esCnt = (pkg.questions || []).filter((q) => q.type === 'ESAY').length;
    setVal('t-ai-count', String(Math.max(1, (pkg.questions || []).length)));
    if (pkg.questionMode === 'PG+ESAY') {
      setVal('t-ai-pg-count', String(Math.max(1, pgCnt)));
      setVal('t-ai-essay-count', String(Math.max(1, esCnt)));
    }

    const mapelSelect = document.getElementById('t-ai-mapel');
    if (mapelSelect) {
      const opt = Array.from(mapelSelect.options).find((o) => o.value === pkg.mapel);
      if (opt) {
        mapelSelect.value = pkg.mapel;
        document.getElementById('t-ai-mapel-custom-box')?.classList.add('hidden-element');
      } else {
        mapelSelect.value = '__CUSTOM__';
        document.getElementById('t-ai-mapel-custom-box')?.classList.remove('hidden-element');
        setVal('t-ai-mapel-custom', pkg.mapel);
      }
    }

    renderDraftQuestionEditor();
    document.getElementById('t-draft-editor-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  window.togglePublishTeacherPackage = async function (pkgId, publishState) {
    try {
      await apiFetch(`/api/teacher/packages/${encodeURIComponent(pkgId)}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          publish: publishState,
          publishScope: publishState ? 'admin_scheduled' : undefined,
        }),
      });
      notify(
        publishState
          ? 'Soal dipublish ke Admin! Admin kini dapat mengambil paket soal ini untuk Ujian Terjadwal.'
          : 'Paket soal dikembalikan ke status Draft.',
        'success'
      );
      await loadTeacherPackages();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // --- BAGIKAN LANGSUNG ULANGAN HARIAN (TANPA PERSETUJUAN ADMIN) ---
  function buildDailyShareClassPool(selectedClasses = []) {
    const configured = getEffectiveSchoolTargetClasses();
    const defaults = configured.length > 0
      ? configured
      : [
          'X.1', 'X.2', 'X.3', 'XI.1', 'XI.2', 'XI.3', 'XII.1', 'XII.2', 'XII.3',
          'X', 'XI', 'XII', 'VII', 'VIII', 'IX', 'VI',
        ];
    const seen = new Set();
    const pool = [];
    [...defaults, ...selectedClasses].forEach((cls) => {
      const clean = String(cls || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      pool.push(clean);
    });
    return pool;
  }

  function renderDailyShareClassCheckboxes(selectedClasses = []) {
    const container = document.getElementById('t-daily-class-container');
    if (!container) return;
    const pool = buildDailyShareClassPool(selectedClasses);
    const selectedSet = new Set(selectedClasses.map((c) => String(c).trim().toLowerCase()));
    container.innerHTML = pool
      .map(
        (cls) => `
          <label class="flex items-center gap-2 bg-white px-2.5 py-2 rounded-lg border border-slate-200 cursor-pointer hover:border-indigo-400">
            <input type="checkbox" name="t-daily-kelas" value="${escapeHtml(cls)}" ${selectedSet.has(cls.toLowerCase()) ? 'checked' : ''} class="w-4 h-4 accent-indigo-600 shrink-0">
            <span class="text-xs font-bold text-slate-700 truncate">${escapeHtml(cls)}</span>
          </label>
        `
      )
      .join('');
  }

  window.toggleDailyClassSelection = function (checked) {
    document.querySelectorAll('input[name="t-daily-kelas"]').forEach((cb) => {
      cb.checked = Boolean(checked);
    });
  };

  window.addCustomDailyClassOption = function () {
    const input = document.getElementById('t-daily-custom-class');
    const container = document.getElementById('t-daily-class-container');
    if (!input || !container) return;
    const clean = String(input.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!clean) {
      notify('Tulis nama kelas terlebih dahulu.', 'error');
      input.focus();
      return;
    }
    const existing = Array.from(document.querySelectorAll('input[name="t-daily-kelas"]')).find(
      (cb) => cb.value.toLowerCase() === clean.toLowerCase()
    );
    if (existing) {
      existing.checked = true;
    } else {
      container.insertAdjacentHTML(
        'beforeend',
        `<label class="flex items-center gap-2 bg-white px-2.5 py-2 rounded-lg border border-indigo-300 cursor-pointer">
          <input type="checkbox" name="t-daily-kelas" value="${escapeHtml(clean)}" checked class="w-4 h-4 accent-indigo-600 shrink-0">
          <span class="text-xs font-bold text-indigo-700 truncate">${escapeHtml(clean)}</span>
        </label>`
      );
    }
    input.value = '';
  };

  window.randomizeDailyShareToken = function () {
    const el = document.getElementById('t-daily-token');
    if (el) {
      el.value = ('UH' + Math.random().toString(36).substring(2, 6)).toUpperCase();
    }
  };

  window.openTeacherDailyShareFromEditor = async function () {
    const saved = await window.saveTeacherPackage(false, undefined, { keepEditor: true, silent: true });
    if (!saved) return;
    window.openTeacherDailyShareModal(saved.id, true);
  };

  window.openTeacherDailyShareModal = function (pkgId, resetEditorAfterShare = false) {
    const pkg = teacherPackages.find((p) => p.id === pkgId);
    if (!pkg) return;

    const idEl = document.getElementById('t-daily-pkg-id');
    const titleLabel = document.getElementById('t-daily-pkg-title-label');
    const dateEl = document.getElementById('t-daily-date');
    const durEl = document.getElementById('t-daily-duration');
    const tokenEl = document.getElementById('t-daily-token');
    const pinEl = document.getElementById('t-daily-pin');
    const activeEl = document.getElementById('t-daily-active');
    const camEl = document.getElementById('t-daily-camera');

    const ds = pkg.directShare || {};
    const initialClasses = Array.isArray(ds.targetClasses) && ds.targetClasses.length > 0
      ? ds.targetClasses
      : getEffectiveSchoolTargetClasses().filter((c) => {
          const base = String(pkg.kelas || '').toLowerCase();
          return c.toLowerCase() === base || c.toLowerCase().startsWith(base + '.') || c.toLowerCase().startsWith(base + ' ');
        });
    if (initialClasses.length === 0 && pkg.kelas) {
      initialClasses.push(pkg.kelas);
    }

    if (idEl) {
      idEl.value = pkg.id;
      idEl.dataset.resetEditor = resetEditorAfterShare ? '1' : '0';
    }
    if (titleLabel) titleLabel.textContent = `${pkg.title} · ${pkg.mapel}`;
    if (dateEl) dateEl.value = ds.date || new Date().toISOString().slice(0, 10);
    if (durEl) durEl.value = String(ds.duration || 60);
    if (tokenEl) tokenEl.value = ds.token || ('UH' + Math.random().toString(36).substring(2, 6)).toUpperCase();
    if (pinEl) pinEl.value = ds.pin || '1234';
    if (activeEl) activeEl.checked = ds.active !== false;
    if (camEl) {
      const highCap = Boolean((teacherSchoolContext || window.__ACTIVE_SCHOOL__)?.highCapacityMode);
      camEl.checked = highCap ? false : Boolean(ds.camera);
    }

    renderDailyShareClassCheckboxes(initialClasses);
    if (typeof window.openModal === 'function') window.openModal('modal-teacher-daily-share');
  };

  window.submitTeacherDailyShare = async function () {
    const idEl = document.getElementById('t-daily-pkg-id');
    const pkgId = idEl?.value || '';
    const shouldResetEditor = idEl?.dataset?.resetEditor === '1';
    if (!pkgId) return;

    const targetClasses = Array.from(document.querySelectorAll('input[name="t-daily-kelas"]:checked')).map((cb) => cb.value);
    const date = (document.getElementById('t-daily-date')?.value || '').trim();
    const duration = Number(document.getElementById('t-daily-duration')?.value || 60);
    const token = (document.getElementById('t-daily-token')?.value || '').trim().toUpperCase();
    const pin = (document.getElementById('t-daily-pin')?.value || '').trim();
    const active = Boolean(document.getElementById('t-daily-active')?.checked);
    const camera = Boolean(document.getElementById('t-daily-camera')?.checked);
    const btn = document.getElementById('btn-submit-daily-share');

    if (targetClasses.length === 0) {
      notify('Pilih minimal 1 target kelas siswa untuk Ulangan Harian.', 'error');
      return;
    }
    if (!/^[A-Z0-9_-]{3,16}$/.test(token)) {
      notify('Token masuk siswa harus 3-16 karakter (huruf/angka).', 'error');
      document.getElementById('t-daily-token')?.focus();
      return;
    }
    if (pin.length < 3) {
      notify('PIN Pengawas minimal 3 karakter.', 'error');
      document.getElementById('t-daily-pin')?.focus();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Membagikan...';
    }
    try {
      await apiFetch(`/api/teacher/packages/${encodeURIComponent(pkgId)}/share-daily`, {
        method: 'POST',
        body: JSON.stringify({
          targetClasses,
          date,
          duration,
          token,
          pin,
          active,
          camera,
        }),
      });
      if (typeof window.closeModal === 'function') window.closeModal('modal-teacher-daily-share');
      if (shouldResetEditor) {
        window.resetDraftEditor();
      }
      notify(
        active
          ? `Ulangan Harian berhasil dibagikan langsung ke ${targetClasses.length} kelas (Token: ${token}) tanpa persetujuan Admin!`
          : 'Pengaturan Ulangan Harian disimpan (status Nonaktif).',
        'success'
      );
      await loadTeacherPackages();
      if (active && typeof window.showAdMobDashboardInterstitial === 'function') {
        window.showAdMobDashboardInterstitial();
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Bagikan ke Siswa Sekarang';
      }
    }
  };

  window.toggleTeacherDailyActive = async function (pkgId, nextActive) {
    try {
      await apiFetch(`/api/teacher/packages/${encodeURIComponent(pkgId)}/daily-toggle`, {
        method: 'POST',
        body: JSON.stringify({ active: Boolean(nextActive) }),
      });
      notify(
        nextActive
          ? 'Ulangan Harian diaktifkan dan kembali tampil untuk siswa.'
          : 'Ulangan Harian dinonaktifkan sementara.',
        'success'
      );
      await loadTeacherPackages();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.deleteTeacherPackage = async function (pkgId) {
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm('Hapus paket soal ini dari Bank Soal Anda?', 'Hapus Paket Soal')
      : true;
    if (!ok) return;
    try {
      await apiFetch(`/api/teacher/packages/${encodeURIComponent(pkgId)}`, { method: 'DELETE' });
      notify('Paket soal dihapus.', 'success');
      if (currentDraftPackageId === pkgId) window.resetDraftEditor();
      await loadTeacherPackages();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  function populatePackageSelectors() {
    const gradeSelect = document.getElementById('t-grade-pkg-filter');
    const analyticsSelect = document.getElementById('t-analytics-pkg-select');
    const optionsHtml =
      '<option value="">Semua Paket Soal</option>' +
      teacherPackages
        .map((p) => `<option value="${p.id}">${escapeHtml(p.title)} (${escapeHtml(p.kelas)})</option>`)
        .join('');

    if (gradeSelect) {
      const prev = gradeSelect.value;
      gradeSelect.innerHTML = optionsHtml;
      gradeSelect.value = prev;
    }
    if (analyticsSelect) {
      const prevA = analyticsSelect.value;
      analyticsSelect.innerHTML =
        (teacherPackages.length ? '' : '<option value="">Belum ada paket soal</option>') +
        teacherPackages
          .map((p) => `<option value="${p.id}">${escapeHtml(p.title)} · Kelas ${escapeHtml(p.kelas)}</option>`)
          .join('');
      if (prevA && teacherPackages.some((p) => p.id === prevA)) {
        analyticsSelect.value = prevA;
      } else if (teacherPackages[0]) {
        analyticsSelect.value = teacherPackages[0].id;
      }
    }
  }

  // =========================================================================
  // 4. MODULE 2: SISTEM PENILAIAN & UMPAN BALIK
  // =========================================================================
  async function loadTeacherSubmissions() {
    if (!teacherToken) return;
    try {
      const pkgId = document.getElementById('t-grade-pkg-filter')?.value || '';
      const qs = pkgId ? `?packageId=${encodeURIComponent(pkgId)}` : '';
      const data = await apiFetch(`/api/teacher/submissions${qs}`);
      teacherSubmissions = Array.isArray(data.submissions) ? data.submissions : [];
      renderGradingList();
    } catch (err) {
      console.warn('Load submissions error:', err);
    }
  }
  window.loadTeacherSubmissions = loadTeacherSubmissions;

  window.renderGradingList = function () {
    const listEl = document.getElementById('t-grading-list');
    const statsEl = document.getElementById('t-grading-stats');
    if (!listEl) return;

    const statusFilter = document.getElementById('t-grade-status-filter')?.value || 'all';
    const search = (document.getElementById('t-grade-search')?.value || '').trim().toLowerCase();

    const needsReview = teacherSubmissions.filter((s) => s.status === 'needs_review').length;
    const gradedCount = teacherSubmissions.filter((s) => s.status === 'graded').length;

    if (statsEl) {
      statsEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Lembar Jawaban</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${teacherSubmissions.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Perlu Koreksi Esay</p>
          <p class="text-2xl font-bold font-mono text-amber-600 mt-1">${needsReview}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Sudah Dinilai & Umpan Balik</p>
          <p class="text-2xl font-bold font-mono text-emerald-600 mt-1">${gradedCount}</p>
        </div>
      `;
    }

    const filtered = teacherSubmissions.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (search) {
        const hay = `${s.studentName} ${s.studentNis || ''} ${s.studentClass} ${s.packageTitle}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="border border-dashed border-slate-200 rounded-xl p-10 text-center bg-slate-50/50">
          <p class="text-sm font-semibold text-slate-700">Belum Ada Jawaban Siswa</p>
          <p class="text-xs text-slate-500 mt-1">Setelah soal dipublish, diambil oleh Admin, dan dikerjakan siswa, lembar jawaban akan masuk ke sini.</p>
        </div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((s) => {
        const isGraded = s.status === 'graded';
        return `
          <div class="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                <span class="font-bold ${isGraded ? 'text-emerald-700' : 'text-amber-700'}">
                  ${isGraded ? 'Sudah Dinilai' : 'Perlu Penilaian'}
                </span>
                <span aria-hidden="true">·</span>
                <span>${escapeHtml(s.studentClass)}</span>
                <span aria-hidden="true">·</span>
                <span>${escapeHtml(s.packageTitle)}</span>
                <span aria-hidden="true">·</span>
                <span>${formatDateShort(s.submittedAt)}</span>
              </div>
              <h4 class="text-sm font-bold text-slate-900">${escapeHtml(s.studentName)} ${s.studentNis ? `(${escapeHtml(s.studentNis)})` : ''}</h4>
              <p class="text-xs text-slate-500 mt-1 font-mono">
                PG: ${s.pgScore}/${s.pgMaxScore} · Esay: ${s.essayScore}/${s.essayMaxScore} · Nilai Akhir: <strong class="text-slate-900">${s.totalScore}</strong>
              </p>
            </div>
            <button
              type="button"
              onclick="openGradingDetail('${s.id}')"
              class="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors shrink-0 whitespace-nowrap"
            >
              Nilai &amp; Umpan Balik
            </button>
          </div>
        `;
      })
      .join('');
  };

  window.openGradingDetail = function (subId) {
    const sub = teacherSubmissions.find((s) => s.id === subId);
    if (!sub) return;
    activeGradingSubId = sub.id;

    const pkg = teacherPackages.find((p) => p.id === sub.packageId);
    const panel = document.getElementById('t-grading-detail-panel');
    const body = document.getElementById('t-grading-detail-body');
    if (!panel || !body) return;

    document.getElementById('t-grade-student-title').textContent = `${sub.studentName} (${sub.studentClass})`;
    document.getElementById('t-grade-student-meta').textContent = `${sub.packageTitle} · Nilai Saat Ini: ${sub.totalScore} / 100`;

    body.innerHTML = sub.answers
      .map((ans, idx) => {
        const q = pkg?.questions.find((item) => item.id === ans.questionId) || {};
        const isEssay = ans.type === 'ESAY';
        return `
          <div class="border border-slate-200 rounded-xl p-5 bg-white">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100 text-xs">
              <div class="flex items-center gap-2 text-slate-500 font-medium">
                <span class="font-mono font-bold text-indigo-700">Soal ${idx + 1}</span>
                <span aria-hidden="true">·</span>
                <span>${isEssay ? 'Esay / Uraian' : 'Pilihan Ganda'}</span>
                <span aria-hidden="true">·</span>
                <span class="font-mono">Maks ${ans.maxScore} poin</span>
              </div>
              ${
                !isEssay
                  ? `<span class="font-bold ${ans.isCorrect ? 'text-emerald-700' : 'text-rose-700'}">
                      ${ans.isCorrect ? 'Benar (Otomatis)' : 'Salah (Otomatis)'} · Kunci: ${escapeHtml(q.answer || '-')}
                    </span>`
                  : `<button
                      type="button"
                      onclick="aiAssistGradeEssay('${sub.id}', '${ans.questionId}', ${idx})"
                      id="btn-ai-grade-${idx}"
                      class="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg transition-colors"
                    >
                      Bantu Nilai AI
                    </button>`
              }
            </div>

            <p class="text-sm font-semibold text-slate-900 mb-3">${escapeHtml(q.question || 'Pertanyaan')}</p>

            <div class="grid grid-cols-1 ${isEssay ? 'md:grid-cols-2' : ''} gap-3 mb-4">
              <div class="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <p class="text-[11px] font-semibold text-slate-500 mb-1">Jawaban Siswa</p>
                <p class="text-xs text-slate-800 whitespace-pre-wrap">${escapeHtml(ans.studentAnswer || '(Tidak dijawab)')}</p>
              </div>
              ${
                isEssay
                  ? `<div class="bg-emerald-50/50 border border-emerald-200 rounded-lg p-3">
                      <p class="text-[11px] font-semibold text-emerald-700 mb-1">Kunci Jawaban &amp; Rubrik</p>
                      <p class="text-xs text-slate-800 whitespace-pre-wrap">${escapeHtml(q.answer || '-')}</p>
                      ${q.rubric ? `<p class="text-[11px] text-slate-500 mt-1.5">Rubrik: ${escapeHtml(q.rubric)}</p>` : ''}
                    </div>`
                  : ''
              }
            </div>

            <div class="grid grid-cols-1 md:grid-cols-4 gap-3 items-start">
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Skor Butir (0 - ${ans.maxScore})</label>
                <input
                  type="number"
                  min="0"
                  max="${ans.maxScore}"
                  step="0.5"
                  id="grade-score-${ans.questionId}"
                  value="${ans.score}"
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-sm font-bold text-slate-900"
                />
              </div>
              <div class="md:col-span-3">
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Umpan Balik Butir Soal (Opsional)</label>
                <input
                  type="text"
                  id="grade-fb-${ans.questionId}"
                  value="${escapeHtml(ans.feedback || '')}"
                  placeholder="Catatan khusus untuk jawaban siswa pada nomor ini..."
                  class="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800"
                />
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    const overallEl = document.getElementById('t-grade-overall-feedback');
    if (overallEl) overallEl.value = sub.overallFeedback || '';

    panel.classList.remove('hidden-element');
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  window.closeGradingDetail = function () {
    activeGradingSubId = null;
    document.getElementById('t-grading-detail-panel')?.classList.add('hidden-element');
  };

  window.applyFeedbackTemplate = function (text) {
    const el = document.getElementById('t-grade-overall-feedback');
    if (!el) return;
    el.value = el.value.trim() ? `${el.value.trim()} ${text}` : text;
  };

  window.aiAssistGradeEssay = async function (subId, questionId, idx) {
    const sub = teacherSubmissions.find((s) => s.id === subId);
    const pkg = teacherPackages.find((p) => p.id === sub?.packageId);
    const ans = sub?.answers.find((a) => a.questionId === questionId);
    const q = pkg?.questions.find((item) => item.id === questionId);
    if (!ans || !q) return;

    const btn = document.getElementById(`btn-ai-grade-${idx}`);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menganalisis...';
    }
    try {
      const data = await apiFetch('/api/ai/grade-essay', {
        method: 'POST',
        body: JSON.stringify({
          question: q.question,
          referenceAnswer: q.answer,
          rubric: q.rubric || '',
          studentAnswer: ans.studentAnswer,
          maxScore: ans.maxScore,
        }),
      });
      const scoreEl = document.getElementById(`grade-score-${questionId}`);
      const fbEl = document.getElementById(`grade-fb-${questionId}`);
      if (scoreEl) scoreEl.value = String(data.suggestedScore ?? 0);
      if (fbEl) fbEl.value = data.feedback || '';
      notify('Saran skor dan umpan balik AI diterapkan. Silakan tinjau lalu simpan.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Bantu Nilai AI';
      }
    }
  };

  window.saveSubmissionGrade = async function () {
    if (!activeGradingSubId) return;
    const sub = teacherSubmissions.find((s) => s.id === activeGradingSubId);
    if (!sub) return;

    const grades = sub.answers.map((ans) => ({
      questionId: ans.questionId,
      score: Number(document.getElementById(`grade-score-${ans.questionId}`)?.value ?? ans.score),
      feedback: document.getElementById(`grade-fb-${ans.questionId}`)?.value || '',
    }));
    const overallFeedback = document.getElementById('t-grade-overall-feedback')?.value || '';

    const btn = document.getElementById('btn-save-grade');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }
    try {
      const data = await apiFetch(`/api/teacher/submissions/${encodeURIComponent(sub.id)}/grade`, {
        method: 'PUT',
        body: JSON.stringify({ grades, overallFeedback }),
      });
      notify(`Nilai akhir (${data.submission.totalScore}) & umpan balik berhasil dikirim ke siswa.`, 'success');
      window.closeGradingDetail();
      await loadTeacherSubmissions();
      await loadTeacherPackages();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Simpan Nilai & Kirim Umpan Balik';
      }
    }
  };

  // =========================================================================
  // 5. MODULE 3: ANALISIS HASIL DAN LAPORAN
  // =========================================================================
  async function loadTeacherAnalytics() {
    if (!teacherToken) return;
    const pkgId = document.getElementById('t-analytics-pkg-select')?.value || '';
    const kkm = Number(document.getElementById('t-analytics-kkm')?.value || 75);
    try {
      const qs = new URLSearchParams();
      if (pkgId) qs.set('packageId', pkgId);
      if (Number.isFinite(kkm) && kkm > 0) qs.set('kkm', String(kkm));
      const data = await apiFetch(`/api/teacher/analytics?${qs.toString()}`);
      latestAnalyticsData = data;
      renderAnalyticsDashboard(data);
    } catch (err) {
      console.warn('Analytics error:', err);
    }
  }
  window.loadTeacherAnalytics = loadTeacherAnalytics;

  function renderAnalyticsDashboard(data) {
    const s = data.summary || {};
    const kpiEl = document.getElementById('t-analytics-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-5">
          <p class="text-xs text-slate-500">Total Peserta</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${s.totalParticipants || 0}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-5">
          <p class="text-xs text-slate-500">Rata-Rata Nilai</p>
          <p class="text-2xl font-bold font-mono text-indigo-700 mt-1">${s.averageScore ?? 0}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-5">
          <p class="text-xs text-slate-500">Tertinggi / Terendah</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${s.highestScore ?? 0} / ${s.lowestScore ?? 0}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-5">
          <p class="text-xs text-slate-500">Ketuntasan (KKM ≥ ${data.kkm})</p>
          <p class="text-2xl font-bold font-mono text-emerald-700 mt-1">${s.passRate ?? 0}%</p>
        </div>
      `;
    }

    const distEl = document.getElementById('t-analytics-distribution');
    if (distEl) {
      const dist = data.distribution || [];
      const maxCount = Math.max(1, ...dist.map((d) => d.count));
      distEl.innerHTML = dist
        .map((d) => {
          const pct = Math.round((d.count / maxCount) * 100);
          return `
            <div class="space-y-1">
              <div class="flex justify-between text-xs">
                <span class="font-mono text-slate-700 font-semibold">${d.label}</span>
                <span class="font-mono text-slate-500">${d.count} siswa</span>
              </div>
              <div class="h-3 bg-slate-100 rounded-full overflow-hidden">
                <div class="h-full bg-indigo-600 rounded-full transition-all" style="width: ${pct}%"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }

    const clsEl = document.getElementById('t-analytics-classes');
    if (clsEl) {
      const classes = data.classBreakdown || [];
      clsEl.innerHTML =
        classes.length === 0
          ? '<p class="text-xs text-slate-500 py-4 text-center">Belum ada data kelas peserta.</p>'
          : classes
              .map(
                (c) => `
                <div class="flex items-center justify-between py-2.5 border-b border-slate-100 last:border-0 text-xs">
                  <div>
                    <span class="font-bold text-slate-900">${escapeHtml(c.kelas)}</span>
                    <span class="text-slate-400 ml-2 font-mono">${c.count} siswa</span>
                  </div>
                  <div class="text-right font-mono">
                    <span class="font-bold text-indigo-700">Rata: ${c.averageScore}</span>
                    <span class="text-emerald-700 ml-3">Tuntas: ${c.passRate}%</span>
                  </div>
                </div>`
              )
              .join('');
    }

    const itemBody = document.getElementById('t-analytics-items-body');
    if (itemBody) {
      const items = data.itemAnalysis || [];
      itemBody.innerHTML =
        items.length === 0
          ? '<tr><td colspan="5" class="py-6 text-center text-xs text-slate-500">Pilih paket soal untuk melihat analisis butir soal.</td></tr>'
          : items
              .map((it) => {
                const distStr =
                  it.type === 'PG' && Object.keys(it.distractorCounts || {}).length > 0
                    ? Object.entries(it.distractorCounts)
                        .map(([k, v]) => `${k}:${v}`)
                        .join(' · ')
                    : '-';
                const catColor =
                  it.difficultyCategory === 'Mudah'
                    ? 'text-emerald-700'
                    : it.difficultyCategory === 'Sedang'
                    ? 'text-indigo-700'
                    : it.difficultyCategory === 'Sukar'
                    ? 'text-rose-700'
                    : 'text-slate-400';
                return `
                  <tr class="hover:bg-slate-50 text-xs">
                    <td class="px-4 py-3 font-mono font-bold text-slate-700">#${it.index}</td>
                    <td class="px-4 py-3 font-semibold text-slate-600">${it.type}</td>
                    <td class="px-4 py-3 text-slate-800 max-w-md truncate">${escapeHtml(it.question)}</td>
                    <td class="px-4 py-3 font-mono text-right font-bold ${catColor}">${it.accuracyPct}% (${it.difficultyCategory})</td>
                    <td class="px-4 py-3 font-mono text-slate-500">${escapeHtml(distStr)}</td>
                  </tr>
                `;
              })
              .join('');
    }

    const rowsBody = document.getElementById('t-analytics-students-body');
    if (rowsBody) {
      const rows = data.studentRows || [];
      rowsBody.innerHTML =
        rows.length === 0
          ? '<tr><td colspan="7" class="py-6 text-center text-xs text-slate-500">Belum ada nilai peserta pada paket soal ini.</td></tr>'
          : rows
              .map(
                (r) => `
                <tr class="hover:bg-slate-50 text-xs">
                  <td class="px-4 py-3 font-mono text-slate-500">${escapeHtml(r.studentNis)}</td>
                  <td class="px-4 py-3 font-bold text-slate-900">${escapeHtml(r.studentName)}</td>
                  <td class="px-4 py-3 text-slate-600">${escapeHtml(r.studentClass)}</td>
                  <td class="px-4 py-3 font-mono text-right">${r.pgScore}/${r.pgMaxScore}</td>
                  <td class="px-4 py-3 font-mono text-right">${r.essayScore}/${r.essayMaxScore}</td>
                  <td class="px-4 py-3 font-mono text-right font-bold text-slate-900">${r.totalScore}</td>
                  <td class="px-4 py-3 font-semibold ${r.passed ? 'text-emerald-700' : 'text-rose-700'}">
                    ${r.passed ? 'Tuntas' : 'Remedial'}
                  </td>
                </tr>`
              )
              .join('');
    }
  }

  window.exportAnalyticsCsv = function () {
    if (!latestAnalyticsData || !Array.isArray(latestAnalyticsData.studentRows) || latestAnalyticsData.studentRows.length === 0) {
      notify('Belum ada data nilai untuk diekspor ke CSV.', 'info');
      return;
    }
    const headers = ['NIS', 'Nama Siswa', 'Kelas', 'Paket Soal', 'Skor PG', 'Skor Esay', 'Nilai Akhir', 'Status KKM', 'Umpan Balik Guru'];
    const lines = [headers.join(',')];
    for (const r of latestAnalyticsData.studentRows) {
      const cols = [
        r.studentNis,
        r.studentName,
        r.studentClass,
        r.packageTitle,
        `${r.pgScore}/${r.pgMaxScore}`,
        `${r.essayScore}/${r.essayMaxScore}`,
        r.totalScore,
        r.passed ? 'Tuntas' : 'Remedial',
        r.overallFeedback || '',
      ].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`);
      lines.push(cols.join(','));
    }
    const csv = '\uFEFF' + lines.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `laporan-nilai-prida-${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    if (typeof window.showAdMobDashboardInterstitial === 'function') {
      window.showAdMobDashboardInterstitial();
    }
  };

  window.printAnalyticsReport = function () {
    window.print();
  };

  // =========================================================================
  // 6. ADMIN BRIDGE: AMBIL SOAL DIPUBLISH GURU -> JADWALKAN KE SISWA
  // =========================================================================
  window.loadAdminTeacherBank = async function () {
    const container = document.getElementById('admin-teacher-bank-list');
    const authBox = document.getElementById('admin-teacher-auth-box');
    if (!container) return;

    if (!adminServerToken) {
      try {
        const status = await apiFetch('/api/admin/auth-status', {}, null);
        if (authBox) {
          authBox.classList.remove('hidden-element');
          const claimWrap = document.getElementById('admin-server-claim-wrap');
          const loginWrap = document.getElementById('admin-server-login-wrap');
          claimWrap?.classList.toggle('hidden-element', status.configured);
          loginWrap?.classList.toggle('hidden-element', !status.configured);
        }
        container.innerHTML = '';
        return;
      } catch (err) {
        container.innerHTML = `<div class="p-6 text-xs text-rose-600 font-semibold">${escapeHtml(err.message)}</div>`;
        return;
      }
    }

    authBox?.classList.add('hidden-element');
    container.innerHTML = '<div class="p-8 text-center text-xs text-slate-500 font-semibold">Memuat soal terpublikasi dari guru...</div>';
    try {
      const data = await apiFetch('/api/admin/published-packages', {}, adminServerToken);
      publishedForAdmin = Array.isArray(data.packages) ? data.packages : [];
      const badge = document.getElementById('admin-teacher-bank-badge');
      if (badge) badge.textContent = String(publishedForAdmin.length);
      renderAdminTeacherBank();
    } catch (err) {
      if (err.message.includes('Otorisasi Admin')) {
        adminServerToken = null;
        window.loadAdminTeacherBank();
        return;
      }
      container.innerHTML = `<div class="p-6 text-xs text-rose-600 font-semibold">${escapeHtml(err.message)}</div>`;
    }
  };

  window.submitAdminServerClaim = async function () {
    const pwd = document.getElementById('admin-server-claim-pwd')?.value || '';
    if (pwd.length < 6) {
      notify('Password server admin minimal 6 karakter.', 'error');
      return;
    }
    try {
      const data = await apiFetch(
        '/api/admin/claim',
        { method: 'POST', body: JSON.stringify({ password: pwd }) },
        null
      );
      adminServerToken = data.token;
      notify('Password admin server berhasil ditetapkan.', 'success');
      window.loadAdminTeacherBank();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.submitAdminServerLogin = async function () {
    const pwd = document.getElementById('admin-server-login-pwd')?.value || '';
    if (!pwd) {
      notify('Masukkan password server admin.', 'error');
      return;
    }
    try {
      const email = (window.user && window.user.email) ? window.user.email : '';
      const data = await apiFetch(
        '/api/admin/login',
        { method: 'POST', body: JSON.stringify({ email, password: pwd }) },
        null
      );
      adminServerToken = data.token;
      window.loadAdminTeacherBank();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.renderAdminTeacherBank = function () {
    const container = document.getElementById('admin-teacher-bank-list');
    if (!container) return;
    const q = (document.getElementById('admin-teacher-bank-search')?.value || '').trim().toLowerCase();

    const filtered = publishedForAdmin.filter((p) => {
      if (!q) return true;
      return `${p.title} ${p.mapel} ${p.kelas} ${p.teacherName} ${p.teacherEmail}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="bg-white border border-dashed border-slate-200 rounded-2xl p-10 text-center">
          <p class="text-sm font-bold text-slate-700">Belum Ada Soal Dipublish Guru</p>
          <p class="text-xs text-slate-500 mt-1">Guru dapat masuk dengan akun belajar.id, membuat soal AI/manual, lalu menekan tombol Publish Soal.</p>
        </div>`;
      return;
    }

    container.innerHTML = filtered
      .map((p) => {
        const pgCnt = p.questions.filter((item) => item.type === 'PG').length;
        const esCnt = p.questions.filter((item) => item.type === 'ESAY').length;
        return `
          <div class="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                <span class="font-bold text-indigo-700">${escapeHtml(p.mapel)}</span>
                <span aria-hidden="true">·</span>
                <span>Kelas ${escapeHtml(p.kelas)}</span>
                <span aria-hidden="true">·</span>
                <span class="font-mono">${pgCnt} PG / ${esCnt} Esay</span>
                <span aria-hidden="true">·</span>
                <span>${escapeHtml(p.difficulty)}</span>
              </div>
              <h4 class="text-base font-extrabold text-slate-900">${escapeHtml(p.title)}</h4>
              <p class="text-xs text-slate-500 mt-1">
                Guru: <strong class="text-slate-700">${escapeHtml(p.teacherName)}</strong> (${escapeHtml(p.teacherEmail)})
                <span class="mx-1.5" aria-hidden="true">·</span>
                Dipublish ${formatDateShort(p.publishedAt || p.updatedAt)}
                <span class="mx-1.5" aria-hidden="true">·</span>
                Status: <strong class="text-emerald-700">${p.adoptedCount > 0 ? `Sudah Diambil (${p.adoptedCount}x)` : 'Siap Diambil'}</strong>
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onclick="previewTeacherPkgForAdmin('${p.id}')"
                class="px-4 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl transition-colors"
              >
                Pratinjau Soal
              </button>
              <button
                type="button"
                onclick="adoptTeacherPkgToExam('${p.id}')"
                class="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-colors"
              >
                Ambil &amp; Bagikan ke Siswa
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  };

  window.previewTeacherPkgForAdmin = function (pkgId) {
    const pkg = publishedForAdmin.find((p) => p.id === pkgId);
    if (!pkg) return;
    const modal = document.getElementById('modal-admin-preview-pkg');
    const titleEl = document.getElementById('admin-preview-pkg-title');
    const bodyEl = document.getElementById('admin-preview-pkg-body');
    if (!modal || !bodyEl) return;
    if (titleEl) titleEl.textContent = `${pkg.title} · ${pkg.teacherName}`;

    bodyEl.innerHTML = pkg.questions
      .map(
        (q, i) => `
        <div class="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
          <p class="text-xs font-bold text-indigo-700 mb-1">No. ${i + 1} · ${q.type} · ${q.maxScore} poin</p>
          <p class="text-sm font-semibold text-slate-900 mb-2">${escapeHtml(q.question)}</p>
          ${
            q.type === 'PG' && Array.isArray(q.options)
              ? `<ul class="space-y-1 text-xs text-slate-600 mb-2">${q.options.map((o) => `<li>${escapeHtml(o)}</li>`).join('')}</ul>`
              : ''
          }
          <p class="text-xs font-bold text-emerald-700">Kunci: ${escapeHtml(q.answer)}</p>
        </div>`
      )
      .join('');

    modal.classList.remove('hidden-element');
  };

  window.adoptTeacherPkgToExam = async function (pkgId) {
    if (!adminServerToken) {
      notify('Otorisasi Admin server diperlukan.', 'error');
      return;
    }
    try {
      const data = await apiFetch(
        `/api/admin/adopt-package/${encodeURIComponent(pkgId)}`,
        { method: 'POST', body: JSON.stringify({}) },
        adminServerToken
      );
      const pkg = data.package;

      // Switch to Exam Management tab & open modal pre-filled with CBT link
      if (typeof window.switchTab === 'function') {
        window.switchTab('exam');
      }
      if (typeof window.openExamModal === 'function') {
        window.openExamModal();
      }

      setTimeout(() => {
        const setVal = (id, v) => {
          const el = document.getElementById(id);
          if (el) el.value = v;
        };
        setVal('ex-mapel', pkg.title || pkg.mapel);
        setVal('ex-link', data.cbtPath);
        setVal('ex-token', Math.random().toString(36).substring(2, 8).toUpperCase());
        setVal('ex-date', new Date().toISOString().slice(0, 10));
        const activeCb = document.getElementById('ex-active');
        if (activeCb) activeCb.checked = true;

        // Auto-select matching classes in class-checkbox-container
        const checkboxes = document.querySelectorAll('input[name="target-kelas"]');
        const pkgKelasUpper = String(pkg.kelas || '').toUpperCase();
        checkboxes.forEach((cb) => {
          const val = String(cb.value || '').toUpperCase();
          if (val === pkgKelasUpper || val.startsWith(pkgKelasUpper + '.') || val.startsWith(pkgKelasUpper + ' ')) {
            cb.checked = true;
          }
        });
      }, 300);

      notify('Paket soal guru berhasil diambil! Atur Target Kelas, Token, lalu klik Simpan Paket untuk dibagikan ke siswa.', 'success');
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // =========================================================================
  // 7. STUDENT VIEW: HASIL & UMPAN BALIK GURU
  // =========================================================================
  window.loadStudentFeedbackResults = async function () {
    const listEl = document.getElementById('student-feedback-list');
    if (!listEl) return;
    const u = (typeof window.getExambroCurrentUser === 'function' ? window.getExambroCurrentUser() : window.user) || {};
    if (!u.id && !u.nama) {
      listEl.innerHTML = '<div class="p-6 text-center text-xs text-slate-500">Silakan login sebagai siswa terlebih dahulu.</div>';
      return;
    }

    listEl.innerHTML = '<div class="p-6 text-center text-xs text-slate-500">Memuat hasil penilaian guru...</div>';
    try {
      const qs = new URLSearchParams();
      if (u.id) qs.set('studentId', u.id);
      if (u.nama) qs.set('studentName', u.nama);
      const data = await apiFetch(`/api/student/submissions?${qs.toString()}`, {}, null);
      const subs = Array.isArray(data.submissions) ? data.submissions : [];

      if (subs.length === 0) {
        listEl.innerHTML = `
          <div class="bg-white border border-dashed border-slate-200 rounded-2xl p-8 text-center">
            <p class="text-sm font-bold text-slate-700">Belum Ada Riwayat Ujian CBT</p>
            <p class="text-xs text-slate-500 mt-1">Nilai dan umpan balik dari guru akan tampil setelah Anda mengerjakan ujian CBT.</p>
          </div>`;
        return;
      }

      listEl.innerHTML = subs
        .map((s) => {
          const graded = s.status === 'graded';
          return `
            <div class="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p class="text-xs text-slate-500">${escapeHtml(s.mapel)} · ${escapeHtml(s.teacherName)} · ${formatDateShort(s.submittedAt)}</p>
                  <h4 class="text-base font-bold text-slate-900">${escapeHtml(s.packageTitle)}</h4>
                </div>
                <div class="text-right">
                  <p class="text-xs font-bold ${graded ? 'text-emerald-700' : 'text-amber-700'}">
                    ${graded ? 'Sudah Dinilai Guru' : 'Menunggu Penilaian Esay'}
                  </p>
                  <p class="text-2xl font-extrabold font-mono text-indigo-700">${s.totalScore}</p>
                </div>
              </div>
              ${
                s.overallFeedback
                  ? `<div class="bg-indigo-50/60 border border-indigo-100 rounded-xl p-3.5 text-xs text-slate-800">
                      <span class="font-bold text-indigo-900">Umpan Balik Guru:</span> ${escapeHtml(s.overallFeedback)}
                    </div>`
                  : ''
              }
              ${
                graded && Array.isArray(s.itemFeedbacks) && s.itemFeedbacks.length > 0
                  ? `<details class="text-xs">
                      <summary class="cursor-pointer font-bold text-indigo-600">Lihat Rincian Skor &amp; Umpan Balik Per Soal</summary>
                      <div class="mt-3 space-y-2">
                        ${s.itemFeedbacks
                          .map(
                            (it) => `
                            <div class="p-3 bg-slate-50 rounded-xl border border-slate-200">
                              <div class="flex justify-between font-bold text-slate-700 mb-1">
                                <span>No. ${it.no} (${it.type})</span>
                                <span class="font-mono">${it.score} / ${it.maxScore}</span>
                              </div>
                              <p class="text-slate-600 mb-1">${escapeHtml(it.question)}</p>
                              ${it.feedback ? `<p class="text-indigo-700 font-medium">Catatan Guru: ${escapeHtml(it.feedback)}</p>` : ''}
                            </div>`
                          )
                          .join('')}
                      </div>
                    </details>`
                  : ''
              }
            </div>
          `;
        })
        .join('');
    } catch (err) {
      listEl.innerHTML = `<div class="p-6 text-xs text-rose-600 font-semibold">${escapeHtml(err.message)}</div>`;
    }
  };

  // =========================================================================
  // 8. PORTAL LOGIN ADMIN TERPISAH (ADMIN PENGELOLA & SUPER ADMIN PEMILIK)
  // =========================================================================
  function renderAdminPortalSchoolBanner() {
    const banner = document.getElementById('adm-mgr-school-banner');
    const nameEl = document.getElementById('adm-mgr-school-name');
    const metaEl = document.getElementById('adm-mgr-school-meta');
    if (!banner) return;
    if (adminPortalSchoolContext) {
      if (nameEl) nameEl.textContent = adminPortalSchoolContext.name;
      if (metaEl) {
        const bits = [
          adminPortalSchoolContext.level,
          adminPortalSchoolContext.npsn ? `NPSN ${adminPortalSchoolContext.npsn}` : '',
          adminPortalSchoolContext.city,
        ].filter(Boolean);
        metaEl.textContent = bits.join(' · ') || adminPortalSchoolContext.slug;
      }
      banner.classList.remove('hidden-element');
    } else {
      banner.classList.add('hidden-element');
    }
  }

  window.openAdminPortalLogin = async function (initialRole = 'admin', schoolSlugOverride = '') {
    if (typeof window.showPage === 'function') {
      window.showPage('admin-login-page');
    }
    const routingSlug =
      typeof window.getInitialPortalRouting === 'function'
        ? window.getInitialPortalRouting().schoolSlug
        : '';
    const slug = String(schoolSlugOverride || routingSlug || window.__ACTIVE_PORTAL_SCHOOL_SLUG__ || '')
      .trim()
      .toLowerCase();

    if (slug) {
      try {
        const res = await apiFetch(`/api/schools/public/${encodeURIComponent(slug)}`, {}, null);
        adminPortalSchoolContext = res.school || null;
        if (adminPortalSchoolContext && typeof window.applySchoolSupabaseContext === 'function') {
          window.applySchoolSupabaseContext(adminPortalSchoolContext);
        }
      } catch (err) {
        adminPortalSchoolContext = null;
        notify(err.message || 'Link sekolah tidak ditemukan.', 'error');
      }
    } else {
      adminPortalSchoolContext = null;
    }
    renderAdminPortalSchoolBanner();
    window.toggleAdminPortalRole(initialRole === 'superadmin' ? 'superadmin' : 'admin');
  };

  window.backToPublicLogin = function () {
    const slug = adminPortalSchoolContext?.slug || window.__ACTIVE_PORTAL_SCHOOL_SLUG__ || '';
    if (window.location.pathname.includes('/admin') || window.location.hash === '#admin') {
      try {
        window.history.replaceState({}, '', slug ? `/?school=${encodeURIComponent(slug)}` : '/');
      } catch {
        window.location.hash = '';
      }
    }
    if (typeof window.showPage === 'function') {
      window.showPage('login-page');
    }
    if (typeof window.setRole === 'function') {
      window.setRole('student');
    }
  };

  async function refreshSuperAdminAuthUI() {
    const box = document.getElementById('superadmin-login-box');
    const existingErr = document.getElementById('superadmin-backend-warning');
    if (existingErr) existingErr.remove();
    try {
      const status = await apiFetch('/api/superadmin/auth-status', {}, null);
      const claimForm = document.getElementById('superadmin-claim-form');
      const signinForm = document.getElementById('superadmin-signin-form');
      const configured = Boolean(status.configured);
      claimForm?.classList.toggle('hidden-element', configured);
      signinForm?.classList.toggle('hidden-element', !configured);
      if (configured && status.username) {
        const userEl = document.getElementById('sa-login-username');
        if (userEl && !userEl.value) userEl.value = status.username;
      }
    } catch (err) {
      console.warn('Superadmin status error:', err);
      if (box) {
        const warn = document.createElement('div');
        warn.id = 'superadmin-backend-warning';
        warn.className = 'bg-rose-50 border border-rose-200 rounded-xl p-3 text-[11px] text-rose-800 font-medium';
        warn.textContent = err?.message || 'Tidak dapat terhubung ke server backend API.';
        box.prepend(warn);
      }
    }
  }

  window.toggleAdminPortalRole = function (role) {
    const isOwner = role === 'superadmin';
    const tabMgr = document.getElementById('adm-portal-tab-manager');
    const tabOwn = document.getElementById('adm-portal-tab-owner');
    const activeCls = 'py-2.5 text-xs font-bold rounded-lg bg-white text-indigo-700 shadow-sm transition-all';
    const inactiveCls = 'py-2.5 text-xs font-bold rounded-lg text-slate-500 hover:text-slate-800 transition-all';
    if (tabMgr) tabMgr.className = !isOwner ? activeCls : inactiveCls;
    if (tabOwn) tabOwn.className = isOwner ? activeCls : inactiveCls;

    document.getElementById('admin-manager-login-box')?.classList.toggle('hidden-element', isOwner);
    document.getElementById('superadmin-login-box')?.classList.toggle('hidden-element', !isOwner);

    if (isOwner) {
      refreshSuperAdminAuthUI();
    }
  };

  window.handleAdminManagerLogin = async function () {
    const emailEl = document.getElementById('adm-mgr-email');
    const pwdEl = document.getElementById('adm-mgr-pwd');
    const btn = document.getElementById('btn-adm-mgr-login');
    const email = (emailEl?.value || '').trim().toLowerCase();
    const password = pwdEl?.value || '';

    if (!isBelajarIdEmail(email)) {
      notify('Login Admin Pengelola wajib menggunakan email resmi belajar.id (contoh: nama@guru.smk.belajar.id).', 'error');
      emailEl?.focus();
      return;
    }
    if (!password) {
      notify('Password Admin Pengelola wajib diisi.', 'error');
      pwdEl?.focus();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memverifikasi...';
    }
    try {
      const data = await apiFetch(
        '/api/admin/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            schoolSlug: adminPortalSchoolContext?.slug || undefined,
            schoolId: adminPortalSchoolContext?.id || undefined,
          }),
        },
        null
      );
      if (pwdEl) pwdEl.value = '';
      if (data.school) {
        adminPortalSchoolContext = data.school;
        teacherSchoolContext = data.school;
      }
      if (typeof window.enterAdminManagerDashboard === 'function') {
        window.enterAdminManagerDashboard(data.admin, data.token, data.school || null);
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Masuk Dashboard Pengelola';
      }
    }
  };

  window.logoutAdminManager = async function () {
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm('Keluar dari Dashboard Admin Pengelola?', 'Keluar Sistem')
      : true;
    if (!ok) return;
    adminServerToken = null;
    publishedForAdmin = [];
    adminSchoolTeachers = [];
    adminCoAdmins = [];
    activeAdminSettingTab = 'teachers';
    window.adminCanAccessSettings = false;
    if (typeof window.syncOwnerAdProtection === 'function') {
      window.syncOwnerAdProtection(false);
    }
    const slug = window.user?.schoolSlug || adminPortalSchoolContext?.slug || '';
    window.openAdminPortalLogin('admin', slug);
  };

  window.handleSuperAdminClaim = async function () {
    const nameEl = document.getElementById('sa-claim-name');
    const userEl = document.getElementById('sa-claim-username');
    const pwdEl = document.getElementById('sa-claim-pwd');
    const confirmEl = document.getElementById('sa-claim-pwd-confirm');
    const btn = document.getElementById('btn-sa-claim');

    const name = (nameEl?.value || '').trim() || 'Admin Pemilik';
    const username = (userEl?.value || '').trim().toLowerCase();
    const password = pwdEl?.value || '';
    const confirm = confirmEl?.value || '';

    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      notify('Username Super Admin harus 3-32 karakter (huruf, angka, titik, garis bawah, atau hubung).', 'error');
      userEl?.focus();
      return;
    }
    if (password.length < 6) {
      notify('Password Super Admin minimal 6 karakter.', 'error');
      pwdEl?.focus();
      return;
    }
    if (password !== confirm) {
      notify('Konfirmasi password tidak cocok.', 'error');
      confirmEl?.focus();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Mengaktifkan...';
    }
    try {
      const data = await apiFetch(
        '/api/superadmin/claim',
        {
          method: 'POST',
          body: JSON.stringify({ name, username, password }),
        },
        null
      );
      if (pwdEl) pwdEl.value = '';
      if (confirmEl) confirmEl.value = '';
      notify('Akun Admin Pemilik (Super Admin) berhasil diaktifkan!', 'success');
      enterSuperAdminDashboard(data.token, data.user);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Aktifkan & Masuk Super Admin';
      }
    }
  };

  window.handleSuperAdminLogin = async function () {
    const userEl = document.getElementById('sa-login-username');
    const pwdEl = document.getElementById('sa-login-pwd');
    const btn = document.getElementById('btn-sa-login');

    const username = (userEl?.value || '').trim().toLowerCase();
    const password = pwdEl?.value || '';
    if (!password) {
      notify('Password Super Admin wajib diisi.', 'error');
      pwdEl?.focus();
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memverifikasi...';
    }
    try {
      const data = await apiFetch(
        '/api/superadmin/login',
        {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        },
        null
      );
      if (pwdEl) pwdEl.value = '';
      enterSuperAdminDashboard(data.token, data.user);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Masuk Dashboard Super Admin';
      }
    }
  };

  function enterSuperAdminDashboard(token, profile) {
    superAdminToken = token;
    superAdminProfile = profile;
    if (typeof window.showPage === 'function') {
      window.showPage('superadmin-page');
    }
    if (typeof window.syncOwnerAdProtection === 'function') {
      window.syncOwnerAdProtection(true);
    }
    const headerName = document.getElementById('sa-header-name');
    if (headerName) headerName.textContent = profile?.name || 'Admin Pemilik';

    window.switchSuperAdminTab('schools');
    loadSuperAdminSchools();
    loadSuperAdminAdmins();
    loadSuperAdminTeachers();
  }

  window.logoutSuperAdmin = async function () {
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm('Keluar dari Dashboard Admin Pemilik (Super Admin)?', 'Keluar Super Admin')
      : true;
    if (!ok) return;
    superAdminToken = null;
    superAdminProfile = null;
    saSchools = [];
    saTeachers = [];
    saAdmins = [];
    if (typeof window.syncOwnerAdProtection === 'function') {
      window.syncOwnerAdProtection(false);
    }
    window.openAdminPortalLogin('superadmin');
  };

  // =========================================================================
  // 9. SUPER ADMIN DASHBOARD (SEKOLAH, SUPABASE, CRUD ADMIN, CRUD GURU & SETTING)
  // =========================================================================
  window.toggleSuperAdminSidebar = function () {
    const sidebar = document.getElementById('superadmin-sidebar');
    const overlay = document.getElementById('superadmin-sidebar-overlay');
    if (!sidebar || !overlay) return;
    if (window.innerWidth < 1024) {
      const isOpen = sidebar.classList.contains('translate-x-0');
      sidebar.classList.toggle('translate-x-0', !isOpen);
      sidebar.classList.toggle('-translate-x-full', isOpen);
      overlay.classList.toggle('hidden', isOpen);
    }
  };

  window.switchSuperAdminTab = function (tab) {
    ['schools', 'teachers', 'admins', 'setting'].forEach((t) => {
      const secId = t === 'setting' ? 'section-setting' : `sa-section-${t}`;
      document.getElementById(secId)?.classList.toggle('hidden-element', t !== tab);
      const btn = document.getElementById(`sa-tab-${t}`);
      if (btn) {
        btn.className =
          t === tab
            ? 'w-full flex items-center justify-between px-4 py-3 rounded-xl text-xs font-bold bg-indigo-600 text-white transition-all'
            : 'w-full flex items-center justify-between px-4 py-3 rounded-xl text-xs font-bold text-slate-300 hover:bg-slate-800 transition-all';
      }
    });

    const titles = {
      schools: 'Kelola Sekolah & Link Khusus Admin',
      teachers: 'Kelola Pengguna Guru',
      admins: 'Kelola Admin Pengelola Sekolah',
      setting: 'Setting Sistem & Distribusi APK',
    };
    const titleEl = document.getElementById('sa-page-title');
    if (titleEl) titleEl.textContent = titles[tab] || 'Super Admin';

    if (window.innerWidth < 1024) {
      const sidebar = document.getElementById('superadmin-sidebar');
      if (sidebar && sidebar.classList.contains('translate-x-0')) {
        window.toggleSuperAdminSidebar();
      }
    }

    if (tab === 'schools') {
      loadSuperAdminSchools();
    } else if (tab === 'teachers') {
      loadSuperAdminSchools();
      loadSuperAdminTeachers();
    } else if (tab === 'admins') {
      loadSuperAdminSchools();
      loadSuperAdminAdmins();
    } else if (tab === 'setting' && typeof window.populateSettingFields === 'function') {
      window.populateSettingFields();
    }
  };

  function populateSaSchoolSelects() {
    const optsSchool = saSchools
      .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}${s.city ? ' (' + escapeHtml(s.city) + ')' : ''}</option>`)
      .join('');

    const adminSchoolSel = document.getElementById('sa-admin-school');
    if (adminSchoolSel) {
      const prev = adminSchoolSel.value;
      adminSchoolSel.innerHTML = `<option value="">${saSchools.length > 0 ? 'Pilih Sekolah...' : 'Belum ada sekolah (buat di menu Kelola Sekolah)'}</option>${optsSchool}`;
      if (prev) adminSchoolSel.value = prev;
    }

    const teacherSchoolSel = document.getElementById('sa-teacher-school');
    if (teacherSchoolSel) {
      const prev = teacherSchoolSel.value;
      teacherSchoolSel.innerHTML = `<option value="">(Tanpa Sekolah / Umum)</option>${optsSchool}`;
      if (prev) teacherSchoolSel.value = prev;
    }

    ['sa-admin-school-filter', 'sa-teacher-school-filter'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const prev = el.value;
      el.innerHTML = `<option value="">Semua Sekolah</option>${optsSchool}`;
      if (prev) el.value = prev;
    });
  }

  // --- CRUD SEKOLAH & SUPABASE PER SEKOLAH ---
  async function loadSuperAdminSchools() {
    if (!superAdminToken) return;
    try {
      const data = await apiFetch('/api/superadmin/schools', {}, superAdminToken);
      saSchools = Array.isArray(data.schools) ? data.schools : [];
      if (data.defaultSupabase) {
        saDefaultSupabase = data.defaultSupabase;
      }
      const badge = document.getElementById('sa-badge-schools');
      if (badge) badge.textContent = String(saSchools.length);
      populateSaSchoolSelects();
      window.renderSuperAdminSchools();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  window.renderSuperAdminSchools = function () {
    const listEl = document.getElementById('sa-schools-list');
    const statsEl = document.getElementById('sa-school-stats');
    if (!listEl) return;

    const activeCount = saSchools.filter((s) => s.active !== false).length;
    const customSupabaseCount = saSchools.filter(
      (s) => s.supabaseUrl && saDefaultSupabase.url && s.supabaseUrl !== saDefaultSupabase.url
    ).length;
    const totalPendingTeachers = saSchools.reduce((acc, s) => acc + (s.pendingTeacherCount || 0), 0);

    if (statsEl) {
      statsEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Sekolah</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${saSchools.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Sekolah Aktif</p>
          <p class="text-2xl font-bold font-mono text-emerald-600 mt-1">${activeCount}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Supabase Khusus Sekolah</p>
          <p class="text-2xl font-bold font-mono text-indigo-700 mt-1">${customSupabaseCount}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Guru Menunggu Persetujuan</p>
          <p class="text-2xl font-bold font-mono text-amber-600 mt-1">${totalPendingTeachers}</p>
        </div>
      `;
    }

    const q = (document.getElementById('sa-school-search')?.value || '').trim().toLowerCase();
    const filtered = saSchools.filter((s) => {
      if (!q) return true;
      return `${s.name} ${s.slug} ${s.npsn || ''} ${s.city || ''} ${s.level || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-2">
          <p class="text-sm font-bold text-slate-800">Belum Ada Profil Sekolah</p>
          <p class="text-xs text-slate-500">Klik tombol "+ Tambah Sekolah" untuk mendaftarkan sekolah lengkap dengan setting Supabase dan link khusus Admin Pengelola.</p>
        </div>
      `;
      return;
    }

    const origin = getAppPublicOrigin();
    listEl.innerHTML = filtered
      .map((s) => {
        const adminLink = `${origin}/admin?school=${encodeURIComponent(s.slug)}`;
        const portalLink = `${origin}/?school=${encodeURIComponent(s.slug)}`;
        const isCustomSb = s.supabaseUrl && saDefaultSupabase.url && s.supabaseUrl !== saDefaultSupabase.url;
        let sbHost = s.supabaseUrl || '-';
        try {
          sbHost = new URL(s.supabaseUrl).hostname;
        } catch {}
        const safeLogo = isSafeHttpUrlLocal(s.logoUrl) ? s.logoUrl : '';

        return `
          <div class="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
            <div class="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div class="flex items-start gap-4 min-w-0">
                ${
                  safeLogo
                    ? `<img src="${escapeHtml(safeLogo)}" alt="Logo" class="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0">`
                    : `<div class="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-700 font-black text-base flex items-center justify-center border border-indigo-100 shrink-0">${escapeHtml((s.name || 'S').slice(0, 2).toUpperCase())}</div>`
                }
                <div class="min-w-0 space-y-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <h4 class="text-lg font-extrabold text-slate-900">${escapeHtml(s.name)}</h4>
                    <span class="px-2 py-0.5 rounded-md text-[10px] font-bold ${s.active !== false ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}">
                      ${s.active !== false ? 'Aktif' : 'Nonaktif'}
                    </span>
                    <span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">${escapeHtml(s.level || 'SMK')}</span>
                    ${
                      isCustomSb
                        ? '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700">Supabase Khusus</span>'
                        : '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-500">Supabase Default</span>'
                    }
                    ${
                      s.highCapacityMode
                        ? '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Mode Massal (&gt;200 User)</span>'
                        : '<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Mode Normal (Fitur Penuh)</span>'
                    }
                  </div>
                  <p class="text-xs text-slate-500">
                    ${s.npsn ? `NPSN: <strong class="font-mono text-slate-700">${escapeHtml(s.npsn)}</strong> · ` : ''}
                    ${s.city ? `${escapeHtml(s.city)} · ` : ''}
                    ${s.principalName ? `Kepsek: ${escapeHtml(s.principalName)} · ` : ''}
                    Supabase: <span class="font-mono text-slate-700">${escapeHtml(sbHost)}</span>
                  </p>
                  ${
                    s.address || s.email || s.phone
                      ? `<p class="text-[11px] text-slate-400">${[s.address, s.email, s.phone].filter(Boolean).map(escapeHtml).join(' · ')}</p>`
                      : ''
                  }
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2 shrink-0">
                <button type="button" data-sa-action="add-admin-school" data-id="${escapeHtml(s.id)}" class="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-xl transition-colors">+ Admin Sekolah</button>
                <button type="button" data-sa-action="edit-school" data-id="${escapeHtml(s.id)}" class="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors">Edit &amp; Supabase</button>
                <button type="button" data-sa-action="delete-school" data-id="${escapeHtml(s.id)}" class="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-bold rounded-xl transition-colors">Hapus</button>
              </div>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div class="bg-slate-50 rounded-xl px-3.5 py-2.5 border border-slate-100">
                <p class="text-[10px] font-bold text-slate-500 uppercase">Admin Sekolah</p>
                <p class="text-base font-extrabold font-mono text-slate-900">${s.adminCount || 0}</p>
              </div>
              <div class="bg-slate-50 rounded-xl px-3.5 py-2.5 border border-slate-100">
                <p class="text-[10px] font-bold text-slate-500 uppercase">Guru Sekolah</p>
                <p class="text-base font-extrabold font-mono text-slate-900">${s.teacherCount || 0}</p>
              </div>
              <div class="bg-slate-50 rounded-xl px-3.5 py-2.5 border border-slate-100">
                <p class="text-[10px] font-bold text-slate-500 uppercase">Guru Pending</p>
                <p class="text-base font-extrabold font-mono text-amber-600">${s.pendingTeacherCount || 0}</p>
              </div>
              <div class="bg-slate-50 rounded-xl px-3.5 py-2.5 border border-slate-100">
                <p class="text-[10px] font-bold text-slate-500 uppercase">Paket Soal CBT</p>
                <p class="text-base font-extrabold font-mono text-indigo-700">${s.packageCount || 0}</p>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div class="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3 flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-[10px] font-extrabold text-indigo-700 uppercase">Link Khusus Admin Pengelola</p>
                  <p class="text-xs font-mono text-slate-800 truncate mt-0.5">${escapeHtml(adminLink)}</p>
                </div>
                <button type="button" data-sa-action="copy-admin-link" data-slug="${escapeHtml(s.slug)}" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold rounded-lg shrink-0">Salin Link</button>
              </div>
              <div class="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-[10px] font-extrabold text-emerald-700 uppercase">Link Portal Siswa &amp; Guru</p>
                  <p class="text-xs font-mono text-slate-800 truncate mt-0.5">${escapeHtml(portalLink)}</p>
                </div>
                <button type="button" data-sa-action="copy-portal-link" data-slug="${escapeHtml(s.slug)}" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg shrink-0">Salin Link</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-sa-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-sa-action');
        const id = btn.getAttribute('data-id') || '';
        const slug = btn.getAttribute('data-slug') || '';
        if (action === 'edit-school') window.openSaSchoolModal(id);
        else if (action === 'delete-school') window.deleteSaSchool(id);
        else if (action === 'add-admin-school') window.openSaAdminModal(null, id);
        else if (action === 'copy-admin-link') {
          copyTextSafe(`${origin}/admin?school=${encodeURIComponent(slug)}`, 'Link khusus Admin Pengelola sekolah disalin!');
        } else if (action === 'copy-portal-link') {
          copyTextSafe(`${origin}/?school=${encodeURIComponent(slug)}`, 'Link portal Siswa & Guru sekolah disalin!');
        }
      });
    });
  };

  window.onSaSchoolNameInput = function () {
    const editId = document.getElementById('sa-school-edit-id')?.value || '';
    if (editId) return;
    const name = document.getElementById('sa-school-name')?.value || '';
    const slugEl = document.getElementById('sa-school-slug');
    if (slugEl) slugEl.value = slugifySchoolLocal(name);
  };

  window.fillDefaultSupabaseInSchoolModal = function () {
    const urlEl = document.getElementById('sa-school-supabase-url');
    const keyEl = document.getElementById('sa-school-supabase-key');
    const defUrl = saDefaultSupabase.url || 'https://mmxwxeflojxrbakwjvsm.supabase.co';
    const defKey = saDefaultSupabase.anonKey || '';
    if (urlEl) urlEl.value = defUrl;
    if (keyEl && defKey) keyEl.value = defKey;
    const statusEl = document.getElementById('sa-school-supabase-status');
    if (statusEl) {
      statusEl.textContent = 'Default diisi';
      statusEl.className = 'text-[11px] font-bold text-slate-600';
    }
  };

  window.testSaSchoolSupabase = async function () {
    const url = (document.getElementById('sa-school-supabase-url')?.value || '').trim();
    const key = (document.getElementById('sa-school-supabase-key')?.value || '').trim();
    const statusEl = document.getElementById('sa-school-supabase-status');
    if (!url.startsWith('https://') || !key) {
      notify('Isi Supabase Project URL (https://...) dan Anon Key terlebih dahulu.', 'error');
      return;
    }
    try {
      const testClient = window.supabase.createClient(url, key);
      const { error } = await testClient.from('settings').select('id').limit(1);
      if (error) throw error;
      if (statusEl) {
        statusEl.textContent = 'Terhubung ✓';
        statusEl.className = 'text-[11px] font-bold text-emerald-600';
      }
      notify('Koneksi Supabase sekolah berhasil terhubung!', 'success');
    } catch (e) {
      if (statusEl) {
        statusEl.textContent = 'Gagal ✕';
        statusEl.className = 'text-[11px] font-bold text-rose-600';
      }
      notify('Gagal terhubung ke Supabase sekolah: ' + (e.message || e), 'error');
    }
  };

  window.openSaSchoolModal = function (schoolId = null) {
    const s = schoolId ? saSchools.find((item) => item.id === schoolId) : null;
    document.getElementById('sa-school-edit-id').value = s ? s.id : '';
    document.getElementById('sa-school-name').value = s ? s.name : '';
    document.getElementById('sa-school-slug').value = s ? s.slug : '';
    document.getElementById('sa-school-level').value = s ? (s.level || 'SMK') : 'SMK';
    document.getElementById('sa-school-npsn').value = s ? (s.npsn || '') : '';
    document.getElementById('sa-school-city').value = s ? (s.city || '') : '';
    document.getElementById('sa-school-principal').value = s ? (s.principalName || '') : '';
    document.getElementById('sa-school-email').value = s ? (s.email || '') : '';
    document.getElementById('sa-school-phone').value = s ? (s.phone || '') : '';
    document.getElementById('sa-school-address').value = s ? (s.address || '') : '';
    document.getElementById('sa-school-logo').value = s ? (s.logoUrl || '') : '';
    document.getElementById('sa-school-supabase-url').value = s ? s.supabaseUrl : (saDefaultSupabase.url || '');
    document.getElementById('sa-school-supabase-key').value = s ? s.supabaseAnonKey : (saDefaultSupabase.anonKey || '');
    const targetClassesEl = document.getElementById('sa-school-target-classes');
    if (targetClassesEl) {
      targetClassesEl.value = s && Array.isArray(s.targetClasses) ? s.targetClasses.join(', ') : '';
    }
    const highCapEl = document.getElementById('sa-school-high-capacity');
    if (highCapEl) highCapEl.checked = Boolean(s && s.highCapacityMode);
    const activeEl = document.getElementById('sa-school-active');
    if (activeEl) activeEl.checked = s ? s.active !== false : true;
    const statusEl = document.getElementById('sa-school-supabase-status');
    if (statusEl) statusEl.textContent = '';

    const titleEl = document.getElementById('modal-sa-school-title');
    if (titleEl) titleEl.textContent = s ? 'Edit Profil & Supabase Sekolah' : 'Tambah Profil Sekolah';
    if (typeof window.openModal === 'function') window.openModal('modal-sa-school');
  };

  window.saveSaSchool = async function () {
    const editId = document.getElementById('sa-school-edit-id')?.value || '';
    const name = (document.getElementById('sa-school-name')?.value || '').trim();
    const slug = slugifySchoolLocal(document.getElementById('sa-school-slug')?.value || name);
    const level = document.getElementById('sa-school-level')?.value || 'SMK';
    const npsn = (document.getElementById('sa-school-npsn')?.value || '').replace(/\s+/g, '').trim();
    const city = (document.getElementById('sa-school-city')?.value || '').trim();
    const principalName = (document.getElementById('sa-school-principal')?.value || '').trim();
    const email = (document.getElementById('sa-school-email')?.value || '').trim().toLowerCase();
    const phone = (document.getElementById('sa-school-phone')?.value || '').trim();
    const address = (document.getElementById('sa-school-address')?.value || '').trim();
    const logoUrl = (document.getElementById('sa-school-logo')?.value || '').trim();
    const supabaseUrl = (document.getElementById('sa-school-supabase-url')?.value || '').trim();
    const supabaseAnonKey = (document.getElementById('sa-school-supabase-key')?.value || '').trim();
    const targetClassesRaw = document.getElementById('sa-school-target-classes')?.value || '';
    const targetClasses = targetClassesRaw
      .split(/[\n,;]+/)
      .map((c) => c.trim().replace(/\s+/g, ' ').slice(0, 40))
      .filter(Boolean);
    const highCapacityMode = Boolean(document.getElementById('sa-school-high-capacity')?.checked);
    const active = Boolean(document.getElementById('sa-school-active')?.checked);
    const btn = document.getElementById('btn-sa-save-school');

    if (name.length < 3) {
      notify('Nama sekolah minimal 3 karakter.', 'error');
      return;
    }
    if (slug.length < 3) {
      notify('Kode slug sekolah minimal 3 karakter.', 'error');
      return;
    }
    if (!/^[A-Za-z0-9]{4,20}$/.test(npsn)) {
      notify('NPSN sekolah wajib diisi (4–20 karakter/angka, contoh: 20321849).', 'error');
      document.getElementById('sa-school-npsn')?.focus();
      return;
    }
    if (!supabaseUrl.startsWith('https://') || !supabaseAnonKey) {
      notify('Supabase Project URL (https://...) dan Anon Public Key wajib diisi.', 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }
    try {
      const payload = {
        name,
        slug,
        level,
        npsn,
        city,
        principalName,
        email,
        phone,
        address,
        logoUrl,
        supabaseUrl,
        supabaseAnonKey,
        targetClasses,
        highCapacityMode,
        active,
      };
      if (editId) {
        await apiFetch(
          `/api/superadmin/schools/${encodeURIComponent(editId)}`,
          { method: 'PUT', body: JSON.stringify(payload) },
          superAdminToken
        );
        notify('Profil & setting Supabase sekolah berhasil diperbarui.', 'success');
      } else {
        await apiFetch(
          '/api/superadmin/schools',
          { method: 'POST', body: JSON.stringify(payload) },
          superAdminToken
        );
        notify('Sekolah baru & link khusus Admin Pengelola berhasil dibuat!', 'success');
      }
      if (typeof window.closeModal === 'function') window.closeModal('modal-sa-school');
      await loadSuperAdminSchools();
      await loadSuperAdminAdmins();
      await loadSuperAdminTeachers();
      if (typeof window.refreshPublicSchoolsList === 'function') {
        window.refreshPublicSchoolsList(window.__ACTIVE_PORTAL_SCHOOL_SLUG__ || '');
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Simpan Sekolah';
      }
    }
  };

  window.deleteSaSchool = async function (schoolId) {
    const s = saSchools.find((item) => item.id === schoolId);
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm(`Hapus sekolah "${s?.name || ''}"? Tautan sekolah pada admin dan guru terkait akan dilepas.`, 'Hapus Sekolah')
      : true;
    if (!ok) return;
    try {
      await apiFetch(`/api/superadmin/schools/${encodeURIComponent(schoolId)}`, { method: 'DELETE' }, superAdminToken);
      notify('Sekolah berhasil dihapus.', 'success');
      await loadSuperAdminSchools();
      await loadSuperAdminAdmins();
      await loadSuperAdminTeachers();
      if (typeof window.refreshPublicSchoolsList === 'function') {
        window.refreshPublicSchoolsList(window.__ACTIVE_PORTAL_SCHOOL_SLUG__ || '');
      }
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // --- CRUD PENGGUNA GURU (SUPER ADMIN) ---
  async function loadSuperAdminTeachers() {
    if (!superAdminToken) return;
    try {
      const data = await apiFetch('/api/superadmin/teachers', {}, superAdminToken);
      saTeachers = Array.isArray(data.teachers) ? data.teachers : [];
      const badge = document.getElementById('sa-badge-teachers');
      if (badge) badge.textContent = String(saTeachers.length);
      window.renderSuperAdminTeachers();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  window.renderSuperAdminTeachers = function () {
    const tbody = document.getElementById('sa-teachers-tbody');
    const statsEl = document.getElementById('sa-teacher-stats');
    if (!tbody) return;

    const totalPkg = saTeachers.reduce((acc, t) => acc + (t.packageCount || 0), 0);
    const pendingCount = saTeachers.filter((t) => t.approvalStatus === 'pending').length;

    if (statsEl) {
      statsEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Akun Guru</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${saTeachers.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Menunggu Persetujuan Admin</p>
          <p class="text-2xl font-bold font-mono text-amber-600 mt-1">${pendingCount}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Paket Soal Dibuat</p>
          <p class="text-2xl font-bold font-mono text-emerald-600 mt-1">${totalPkg}</p>
        </div>
      `;
    }

    const q = (document.getElementById('sa-teacher-search')?.value || '').trim().toLowerCase();
    const schoolFilter = document.getElementById('sa-teacher-school-filter')?.value || '';
    const filtered = saTeachers.filter((t) => {
      if (schoolFilter && t.schoolId !== schoolFilter) return false;
      if (!q) return true;
      return `${t.name} ${t.email} ${t.subject} ${t.school || ''} ${t.nip || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="px-5 py-10 text-center text-xs text-slate-500">Belum ada akun guru yang sesuai.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((t) => {
        const st = t.approvalStatus || 'approved';
        const stCls =
          st === 'pending'
            ? 'text-amber-700 bg-amber-50'
            : st === 'rejected'
            ? 'text-rose-700 bg-rose-50'
            : 'text-emerald-700 bg-emerald-50';
        const stLbl = st === 'pending' ? 'Menunggu' : st === 'rejected' ? 'Ditolak' : 'Disetujui';
        return `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="px-5 py-3.5 font-bold text-slate-900">${escapeHtml(t.name)}</td>
          <td class="px-5 py-3.5 font-mono text-indigo-700">${escapeHtml(t.email)}</td>
          <td class="px-5 py-3.5 text-slate-700 font-semibold">${escapeHtml(t.school || 'Umum')}</td>
          <td class="px-5 py-3.5 text-slate-600">${escapeHtml(t.subject || 'Umum')}</td>
          <td class="px-5 py-3.5"><span class="px-2 py-0.5 rounded-md font-bold text-[11px] ${stCls}">${stLbl}</span></td>
          <td class="px-5 py-3.5 text-center font-mono font-bold text-slate-700">${t.packageCount || 0}</td>
          <td class="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
            <button type="button" data-sa-t-action="edit" data-id="${escapeHtml(t.id)}" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors">Edit</button>
            <button type="button" data-sa-t-action="delete" data-id="${escapeHtml(t.id)}" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-lg transition-colors">Hapus</button>
          </td>
        </tr>
      `;
      })
      .join('');

    tbody.querySelectorAll('[data-sa-t-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id') || '';
        const action = btn.getAttribute('data-sa-t-action');
        if (action === 'edit') window.openSaTeacherModal(id);
        else if (action === 'delete') window.deleteSaTeacher(id);
      });
    });
  };

  window.openSaTeacherModal = function (teacherId = null) {
    populateSaSchoolSelects();
    const t = teacherId ? saTeachers.find((item) => item.id === teacherId) : null;
    document.getElementById('sa-teacher-edit-id').value = t ? t.id : '';
    document.getElementById('sa-teacher-school').value = t ? (t.schoolId || '') : '';
    document.getElementById('sa-teacher-name').value = t ? t.name : '';
    document.getElementById('sa-teacher-email').value = t ? t.email : '';
    document.getElementById('sa-teacher-subject').value = t ? (t.subject || '') : '';
    document.getElementById('sa-teacher-nip').value = t ? (t.nip || '') : '';
    document.getElementById('sa-teacher-approval').value = t ? (t.approvalStatus || 'approved') : 'approved';
    document.getElementById('sa-teacher-pwd').value = '';

    const titleEl = document.getElementById('modal-sa-teacher-title');
    const pwdLabelEl = document.getElementById('sa-teacher-pwd-label');
    if (titleEl) titleEl.textContent = t ? 'Edit Akun Guru' : 'Tambah Akun Guru';
    if (pwdLabelEl) {
      pwdLabelEl.textContent = t
        ? 'Password Baru (Opsional)'
        : 'Password Awal (Min. 6)';
    }
    if (typeof window.openModal === 'function') window.openModal('modal-sa-teacher');
  };

  window.saveSaTeacher = async function () {
    const editId = document.getElementById('sa-teacher-edit-id')?.value || '';
    const schoolId = document.getElementById('sa-teacher-school')?.value || '';
    const name = (document.getElementById('sa-teacher-name')?.value || '').trim();
    const email = (document.getElementById('sa-teacher-email')?.value || '').trim().toLowerCase();
    const subject = (document.getElementById('sa-teacher-subject')?.value || '').trim() || 'Umum';
    const nip = (document.getElementById('sa-teacher-nip')?.value || '').trim();
    const approvalStatus = document.getElementById('sa-teacher-approval')?.value || 'approved';
    const password = document.getElementById('sa-teacher-pwd')?.value || '';
    const btn = document.getElementById('btn-sa-save-teacher');

    if (name.length < 3) {
      notify('Nama lengkap guru minimal 3 karakter.', 'error');
      return;
    }
    if (!isBelajarIdEmail(email)) {
      notify('Email guru wajib menggunakan domain belajar.id.', 'error');
      return;
    }
    if (!editId && password.length < 6) {
      notify('Password awal guru minimal 6 karakter.', 'error');
      return;
    }
    if (editId && password && password.length < 6) {
      notify('Password baru guru minimal 6 karakter.', 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }
    try {
      const payload = { name, email, subject, nip, schoolId, approvalStatus };
      if (password) payload.password = password;

      if (editId) {
        await apiFetch(
          `/api/superadmin/teachers/${encodeURIComponent(editId)}`,
          { method: 'PUT', body: JSON.stringify(payload) },
          superAdminToken
        );
        notify('Data pengguna guru berhasil diperbarui.', 'success');
      } else {
        await apiFetch(
          '/api/superadmin/teachers',
          { method: 'POST', body: JSON.stringify(payload) },
          superAdminToken
        );
        notify('Akun guru baru berhasil ditambahkan.', 'success');
      }
      if (typeof window.closeModal === 'function') window.closeModal('modal-sa-teacher');
      await loadSuperAdminTeachers();
      await loadSuperAdminSchools();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Simpan Guru';
      }
    }
  };

  window.deleteSaTeacher = async function (teacherId) {
    const t = saTeachers.find((item) => item.id === teacherId);
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm(`Hapus akun guru "${t?.name || ''}" (${t?.email || ''})?`, 'Hapus Pengguna Guru')
      : true;
    if (!ok) return;
    try {
      await apiFetch(`/api/superadmin/teachers/${encodeURIComponent(teacherId)}`, { method: 'DELETE' }, superAdminToken);
      notify('Akun guru berhasil dihapus.', 'success');
      await loadSuperAdminTeachers();
      await loadSuperAdminSchools();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // --- CRUD ADMIN PENGELOLA (SUPER ADMIN) ---
  async function loadSuperAdminAdmins() {
    if (!superAdminToken) return;
    try {
      const data = await apiFetch('/api/superadmin/admins', {}, superAdminToken);
      saAdmins = Array.isArray(data.admins) ? data.admins : [];
      const badge = document.getElementById('sa-badge-admins');
      if (badge) badge.textContent = String(saAdmins.length);
      window.renderSuperAdminAdmins();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  window.renderSuperAdminAdmins = function () {
    const tbody = document.getElementById('sa-admins-tbody');
    const statsEl = document.getElementById('sa-admin-stats');
    if (!tbody) return;

    const activeCount = saAdmins.filter((a) => a.active !== false).length;
    const inactiveCount = saAdmins.length - activeCount;

    if (statsEl) {
      statsEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Admin Pengelola</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${saAdmins.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Akun Aktif</p>
          <p class="text-2xl font-bold font-mono text-emerald-600 mt-1">${activeCount}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Akun Nonaktif</p>
          <p class="text-2xl font-bold font-mono text-amber-600 mt-1">${inactiveCount}</p>
        </div>
      `;
    }

    const q = (document.getElementById('sa-admin-search')?.value || '').trim().toLowerCase();
    const schoolFilter = document.getElementById('sa-admin-school-filter')?.value || '';
    const filtered = saAdmins.filter((a) => {
      if (schoolFilter && a.schoolId !== schoolFilter) return false;
      if (!q) return true;
      return `${a.name} ${a.email || ''} ${a.schoolName || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="px-5 py-10 text-center text-xs text-slate-500">Belum ada akun Admin Pengelola. Klik "+ Tambah Admin Pengelola" untuk membuat.</td></tr>';
      return;
    }

    const origin = getAppPublicOrigin();
    tbody.innerHTML = filtered
      .map(
        (a) => `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="px-5 py-3.5 font-bold text-slate-900">
            ${escapeHtml(a.name)}
            ${
              a.createdByRole === 'admin'
                ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-bold">Pengelola Lain</span>'
                : '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">Utama</span>'
            }
          </td>
          <td class="px-5 py-3.5 font-mono text-indigo-700">${escapeHtml(a.email || '')}</td>
          <td class="px-5 py-3.5">
            <span class="font-semibold text-slate-800">${escapeHtml(a.schoolName || 'Belum Ditautkan')}</span>
            ${
              a.schoolSlug
                ? `<button type="button" data-sa-adm-action="copy-link" data-slug="${escapeHtml(a.schoolSlug)}" class="ml-2 text-[10px] font-bold text-indigo-600 hover:underline">Salin Link</button>`
                : ''
            }
          </td>
          <td class="px-5 py-3.5">
            <span class="font-bold ${a.active !== false ? 'text-emerald-700' : 'text-amber-700'}">
              ${a.active !== false ? 'Aktif' : 'Nonaktif'}
            </span>
          </td>
          <td class="px-5 py-3.5 text-slate-500">${formatDateShort(a.updatedAt || a.createdAt)}</td>
          <td class="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
            <button type="button" data-sa-adm-action="edit" data-id="${escapeHtml(a.id)}" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors">Edit</button>
            <button type="button" data-sa-adm-action="delete" data-id="${escapeHtml(a.id)}" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-lg transition-colors">Hapus</button>
          </td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('[data-sa-adm-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-sa-adm-action');
        const id = btn.getAttribute('data-id') || '';
        const slug = btn.getAttribute('data-slug') || '';
        if (action === 'edit') window.openSaAdminModal(id);
        else if (action === 'delete') window.deleteSaAdmin(id);
        else if (action === 'copy-link') {
          copyTextSafe(`${origin}/admin?school=${encodeURIComponent(slug)}`, 'Link khusus Admin Pengelola sekolah disalin!');
        }
      });
    });
  };

  window.openSaAdminModal = function (adminId = null, preselectSchoolId = '') {
    populateSaSchoolSelects();
    const a = adminId ? saAdmins.find((item) => item.id === adminId) : null;
    document.getElementById('sa-admin-edit-id').value = a ? a.id : '';
    document.getElementById('sa-admin-school').value = a ? (a.schoolId || '') : (preselectSchoolId || '');
    document.getElementById('sa-admin-name').value = a ? a.name : '';
    document.getElementById('sa-admin-email').value = a ? (a.email || '') : '';
    document.getElementById('sa-admin-pwd').value = '';
    const activeEl = document.getElementById('sa-admin-active');
    if (activeEl) activeEl.checked = a ? a.active !== false : true;

    const titleEl = document.getElementById('modal-sa-admin-title');
    const pwdLabelEl = document.getElementById('sa-admin-pwd-label');
    if (titleEl) titleEl.textContent = a ? 'Edit Admin Pengelola' : 'Tambah Admin Pengelola Sekolah';
    if (pwdLabelEl) {
      pwdLabelEl.textContent = a
        ? 'Password Baru (Kosongkan jika tidak diubah)'
        : 'Password Login (Min. 6 karakter)';
    }
    if (typeof window.openModal === 'function') window.openModal('modal-sa-admin');
  };

  window.saveSaAdmin = async function () {
    const editId = document.getElementById('sa-admin-edit-id')?.value || '';
    const schoolId = (document.getElementById('sa-admin-school')?.value || '').trim();
    const name = (document.getElementById('sa-admin-name')?.value || '').trim();
    const email = (document.getElementById('sa-admin-email')?.value || '').trim().toLowerCase();
    const password = document.getElementById('sa-admin-pwd')?.value || '';
    const active = Boolean(document.getElementById('sa-admin-active')?.checked);
    const btn = document.getElementById('btn-sa-save-admin');

    if (saSchools.length > 0 && !schoolId) {
      notify('Pilih sekolah yang dikelola oleh Admin ini.', 'error');
      return;
    }
    if (name.length < 2) {
      notify('Nama Admin Pengelola minimal 2 karakter.', 'error');
      return;
    }
    if (!isBelajarIdEmail(email)) {
      notify('Email Admin Pengelola wajib menggunakan akun resmi belajar.id (contoh: nama@guru.smk.belajar.id).', 'error');
      return;
    }
    if (!editId && password.length < 6) {
      notify('Password Admin Pengelola minimal 6 karakter.', 'error');
      return;
    }
    if (editId && password && password.length < 6) {
      notify('Password baru minimal 6 karakter.', 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }
    try {
      const payload = { name, email, active, schoolId };
      if (password) payload.password = password;

      if (editId) {
        await apiFetch(
          `/api/superadmin/admins/${encodeURIComponent(editId)}`,
          { method: 'PUT', body: JSON.stringify(payload) },
          superAdminToken
        );
        notify('Data Admin Pengelola berhasil diperbarui.', 'success');
      } else {
        await apiFetch(
          '/api/superadmin/admins',
          { method: 'POST', body: JSON.stringify(payload) },
          superAdminToken
        );
        notify('Admin Pengelola sekolah berhasil ditambahkan.', 'success');
      }
      if (typeof window.closeModal === 'function') window.closeModal('modal-sa-admin');
      await loadSuperAdminAdmins();
      await loadSuperAdminSchools();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Simpan Admin';
      }
    }
  };

  window.deleteSaAdmin = async function (adminId) {
    const a = saAdmins.find((item) => item.id === adminId);
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm(`Hapus akun Admin Pengelola "${a?.name || ''}" (${a?.email || ''})?`, 'Hapus Admin Pengelola')
      : true;
    if (!ok) return;
    try {
      await apiFetch(`/api/superadmin/admins/${encodeURIComponent(adminId)}`, { method: 'DELETE' }, superAdminToken);
      notify('Akun Admin Pengelola berhasil dihapus.', 'success');
      await loadSuperAdminAdmins();
      await loadSuperAdminSchools();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // =========================================================================
  // 10. ADMIN PENGELOLA: KELOLA GURU SEKOLAH & PERSETUJUAN AKUN GURU
  // =========================================================================
  window.copyCurrentSchoolPortalLinks = function () {
    const slug = window.user?.schoolSlug || adminPortalSchoolContext?.slug || '';
    if (!slug) return;
    const url = `${getAppPublicOrigin()}/?school=${encodeURIComponent(slug)}`;
    copyTextSafe(url, 'Link Portal Siswa & Guru sekolah Anda berhasil disalin!');
  };

  window.loadAdminSchoolTeachers = async function () {
    if (!adminServerToken || !window.adminCanAccessSettings) return;
    try {
      const data = await apiFetch('/api/admin/teachers', {}, adminServerToken);
      adminSchoolTeachers = Array.isArray(data.teachers) ? data.teachers : [];
      const pendingCnt = adminSchoolTeachers.filter((t) => t.approvalStatus === 'pending').length;
      const badge = document.getElementById('admin-pending-teacher-badge');
      if (badge) {
        badge.textContent = String(pendingCnt);
        badge.classList.toggle('hidden-element', pendingCnt === 0);
      }
      const subBadge = document.getElementById('admin-setting-pending-count');
      if (subBadge) {
        subBadge.textContent = String(pendingCnt);
        subBadge.classList.toggle('hidden-element', pendingCnt === 0);
      }
      window.renderAdminSchoolTeachers();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.renderAdminSchoolTeachers = function () {
    const tbody = document.getElementById('admin-school-teachers-tbody');
    const statsEl = document.getElementById('admin-school-teacher-stats');
    const pendingCard = document.getElementById('admin-pending-teachers-card');
    const pendingList = document.getElementById('admin-pending-teachers-list');
    const subtitleEl = document.getElementById('admin-school-teachers-subtitle');
    if (!tbody) return;

    const schoolName = window.user?.schoolName || '';
    if (subtitleEl && schoolName) {
      subtitleEl.textContent = `Khusus mengelola dan menyetujui pendaftaran akun guru untuk ${schoolName}.`;
    }

    const pendingTeachers = adminSchoolTeachers.filter((t) => t.approvalStatus === 'pending');
    const approvedCount = adminSchoolTeachers.filter((t) => t.approvalStatus !== 'pending' && t.approvalStatus !== 'rejected' && t.active !== false).length;

    if (statsEl) {
      statsEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Guru Sekolah</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${adminSchoolTeachers.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Menunggu Persetujuan</p>
          <p class="text-2xl font-bold font-mono text-amber-600 mt-1">${pendingTeachers.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Guru Aktif &amp; Disetujui</p>
          <p class="text-2xl font-bold font-mono text-emerald-600 mt-1">${approvedCount}</p>
        </div>
      `;
    }

    if (pendingCard && pendingList) {
      pendingCard.classList.toggle('hidden-element', pendingTeachers.length === 0);
      if (pendingTeachers.length > 0) {
        pendingList.innerHTML = pendingTeachers
          .map(
            (t) => `
            <div class="bg-white border border-amber-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="min-w-0">
                <p class="text-xs font-extrabold text-slate-900">${escapeHtml(t.name)}</p>
                <p class="text-[11px] font-mono text-indigo-700 truncate">${escapeHtml(t.email)}</p>
                <p class="text-[11px] text-slate-500">Mapel: ${escapeHtml(t.subject || 'Umum')}${t.nip ? ` · NIP: ${escapeHtml(t.nip)}` : ''} · Daftar ${formatDateShort(t.createdAt)}</p>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <button type="button" data-adm-t-action="approve" data-id="${escapeHtml(t.id)}" class="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition-colors">Setujui</button>
                <button type="button" data-adm-t-action="reject" data-id="${escapeHtml(t.id)}" class="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg transition-colors">Tolak</button>
              </div>
            </div>
          `
          )
          .join('');
        pendingList.querySelectorAll('[data-adm-t-action]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const action = btn.getAttribute('data-adm-t-action');
            const id = btn.getAttribute('data-id') || '';
            if (action === 'approve') window.approveAdminTeacher(id);
            else if (action === 'reject') window.rejectAdminTeacher(id);
          });
        });
      }
    }

    const q = (document.getElementById('admin-teacher-search')?.value || '').trim().toLowerCase();
    const filtered = adminSchoolTeachers.filter((t) => {
      if (!q) return true;
      return `${t.name} ${t.email} ${t.subject} ${t.nip || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="px-5 py-10 text-center text-xs text-slate-500">Belum ada guru terdaftar di sekolah Anda.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((t) => {
        const st = t.approvalStatus || 'approved';
        const stCls =
          st === 'pending'
            ? 'text-amber-700 bg-amber-50'
            : st === 'rejected'
            ? 'text-rose-700 bg-rose-50'
            : t.active === false
            ? 'text-slate-600 bg-slate-100'
            : 'text-emerald-700 bg-emerald-50';
        const stLbl =
          st === 'pending'
            ? 'Menunggu'
            : st === 'rejected'
            ? 'Ditolak'
            : t.active === false
            ? 'Nonaktif'
            : 'Aktif';
        return `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="px-5 py-3.5 font-bold text-slate-900">${escapeHtml(t.name)}</td>
          <td class="px-5 py-3.5 font-mono text-indigo-700">${escapeHtml(t.email)}</td>
          <td class="px-5 py-3.5 text-slate-700">${escapeHtml(t.subject || 'Umum')}</td>
          <td class="px-5 py-3.5"><span class="px-2 py-0.5 rounded-md font-bold text-[11px] ${stCls}">${stLbl}</span></td>
          <td class="px-5 py-3.5 text-center font-mono font-bold text-slate-700">${t.packageCount || 0}</td>
          <td class="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
            ${st !== 'approved' ? `<button type="button" data-adm-t-action="approve" data-id="${escapeHtml(t.id)}" class="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold rounded-lg transition-colors">Setujui</button>` : ''}
            <button type="button" data-adm-t-action="edit" data-id="${escapeHtml(t.id)}" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors">Edit</button>
            <button type="button" data-adm-t-action="delete" data-id="${escapeHtml(t.id)}" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-lg transition-colors">Hapus</button>
          </td>
        </tr>
      `;
      })
      .join('');

    tbody.querySelectorAll('[data-adm-t-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-adm-t-action');
        const id = btn.getAttribute('data-id') || '';
        if (action === 'approve') window.approveAdminTeacher(id);
        else if (action === 'edit') window.openAdminTeacherModal(id);
        else if (action === 'delete') window.deleteAdminTeacher(id);
      });
    });
  };

  window.openAdminTeacherModal = function (teacherId = null) {
    const t = teacherId ? adminSchoolTeachers.find((item) => item.id === teacherId) : null;
    document.getElementById('admin-teacher-edit-id').value = t ? t.id : '';
    document.getElementById('admin-teacher-name').value = t ? t.name : '';
    document.getElementById('admin-teacher-email').value = t ? t.email : '';
    document.getElementById('admin-teacher-subject').value = t ? (t.subject || '') : '';
    document.getElementById('admin-teacher-nip').value = t ? (t.nip || '') : '';
    document.getElementById('admin-teacher-pwd').value = '';
    const activeEl = document.getElementById('admin-teacher-active');
    if (activeEl) activeEl.checked = t ? t.active !== false : true;
    const activeWrap = document.getElementById('admin-teacher-active-wrap');
    if (activeWrap) activeWrap.classList.toggle('hidden-element', !t);

    const titleEl = document.getElementById('modal-admin-teacher-title');
    const pwdLabelEl = document.getElementById('admin-teacher-pwd-label');
    if (titleEl) titleEl.textContent = t ? 'Edit Guru Sekolah' : 'Tambah Guru Sekolah';
    if (pwdLabelEl) {
      pwdLabelEl.textContent = t
        ? 'Password Baru (Kosongkan jika tidak diubah)'
        : 'Password Awal (Min. 6 karakter)';
    }
    if (typeof window.openModal === 'function') window.openModal('modal-admin-teacher');
  };

  window.saveAdminTeacher = async function () {
    const editId = document.getElementById('admin-teacher-edit-id')?.value || '';
    const name = (document.getElementById('admin-teacher-name')?.value || '').trim();
    const email = (document.getElementById('admin-teacher-email')?.value || '').trim().toLowerCase();
    const subject = (document.getElementById('admin-teacher-subject')?.value || '').trim() || 'Umum';
    const nip = (document.getElementById('admin-teacher-nip')?.value || '').trim();
    const password = document.getElementById('admin-teacher-pwd')?.value || '';
    const active = Boolean(document.getElementById('admin-teacher-active')?.checked);
    const btn = document.getElementById('btn-admin-save-teacher');

    if (name.length < 3) {
      notify('Nama lengkap guru minimal 3 karakter.', 'error');
      return;
    }
    if (!isBelajarIdEmail(email)) {
      notify('Email guru wajib menggunakan domain belajar.id.', 'error');
      return;
    }
    if (!editId && password.length < 6) {
      notify('Password awal guru minimal 6 karakter.', 'error');
      return;
    }
    if (editId && password && password.length < 6) {
      notify('Password baru guru minimal 6 karakter.', 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }
    try {
      const payload = { name, email, subject, nip };
      if (editId) payload.active = active;
      if (password) payload.password = password;

      if (editId) {
        await apiFetch(
          `/api/admin/teachers/${encodeURIComponent(editId)}`,
          { method: 'PUT', body: JSON.stringify(payload) },
          adminServerToken
        );
        notify('Data guru sekolah berhasil diperbarui.', 'success');
      } else {
        await apiFetch(
          '/api/admin/teachers',
          { method: 'POST', body: JSON.stringify(payload) },
          adminServerToken
        );
        notify('Akun guru sekolah berhasil ditambahkan dan langsung aktif.', 'success');
      }
      if (typeof window.closeModal === 'function') window.closeModal('modal-admin-teacher');
      await window.loadAdminSchoolTeachers();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Simpan Guru';
      }
    }
  };

  window.approveAdminTeacher = async function (teacherId) {
    const t = adminSchoolTeachers.find((item) => item.id === teacherId);
    try {
      await apiFetch(
        `/api/admin/teachers/${encodeURIComponent(teacherId)}/approve`,
        { method: 'POST', body: JSON.stringify({}) },
        adminServerToken
      );
      notify(`Akun guru ${t?.name || ''} disetujui dan siap digunakan untuk login.`, 'success');
      await window.loadAdminSchoolTeachers();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.rejectAdminTeacher = async function (teacherId) {
    const t = adminSchoolTeachers.find((item) => item.id === teacherId);
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm(`Tolak pendaftaran guru "${t?.name || ''}" (${t?.email || ''})?`, 'Tolak Pendaftaran Guru')
      : true;
    if (!ok) return;
    try {
      await apiFetch(
        `/api/admin/teachers/${encodeURIComponent(teacherId)}/reject`,
        { method: 'POST', body: JSON.stringify({ reason: 'Ditolak oleh Admin Pengelola sekolah.' }) },
        adminServerToken
      );
      notify('Pendaftaran guru ditolak.', 'info');
      await window.loadAdminSchoolTeachers();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.deleteAdminTeacher = async function (teacherId) {
    const t = adminSchoolTeachers.find((item) => item.id === teacherId);
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm(`Hapus akun guru "${t?.name || ''}" (${t?.email || ''}) dari sekolah Anda?`, 'Hapus Guru Sekolah')
      : true;
    if (!ok) return;
    try {
      await apiFetch(`/api/admin/teachers/${encodeURIComponent(teacherId)}`, { method: 'DELETE' }, adminServerToken);
      notify('Akun guru sekolah berhasil dihapus.', 'success');
      await window.loadAdminSchoolTeachers();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // =========================================================================
  // 11. ADMIN PENGELOLA UTAMA: MENU SETTING (CO-ADMIN, SUPABASE & PANDUAN)
  // =========================================================================
  const ADMIN_SETTING_TABS = ['teachers', 'coadmins', 'classes', 'supabase', 'guide'];

  window.switchAdminSettingTab = function (tab) {
    if (!window.adminCanAccessSettings) {
      notify('Akses ditolak. Menu Setting hanya dapat dibuka oleh Admin Pengelola yang ditambahkan oleh Admin Pemilik aplikasi.', 'error');
      return;
    }
    const target = ADMIN_SETTING_TABS.includes(tab) ? tab : 'teachers';
    activeAdminSettingTab = target;

    const activeBtnCls = 'px-4 py-2.5 rounded-xl text-xs font-extrabold bg-indigo-600 text-white transition-all flex items-center gap-2';
    const inactiveBtnCls = 'px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-all flex items-center gap-2';

    ADMIN_SETTING_TABS.forEach((key) => {
      const panel = document.getElementById(`setting-panel-${key}`);
      const btn = document.getElementById(`adm-set-tab-${key}`);
      if (panel) panel.classList.toggle('hidden-element', key !== target);
      if (btn) btn.className = key === target ? activeBtnCls : inactiveBtnCls;
    });

    if (target === 'teachers') {
      window.loadAdminSchoolTeachers();
    } else if (target === 'coadmins') {
      window.loadAdminCoAdmins();
    } else if (target === 'classes' && typeof window.renderAdminSchoolClassesUI === 'function') {
      window.renderAdminSchoolClassesUI();
    } else if (target === 'supabase') {
      window.populateAdminSupabaseFields();
    }
  };

  window.loadAdminSchoolSettings = async function () {
    if (!adminServerToken || !window.adminCanAccessSettings) return;
    const subtitleEl = document.getElementById('admin-school-settings-subtitle');
    const schoolName = window.user?.schoolName || adminPortalSchoolContext?.name || '';
    if (subtitleEl && schoolName) {
      subtitleEl.textContent = `Kelola akun guru, admin pengelola lain, target kelas, koneksi Supabase ${schoolName}, dan panduan lengkap aplikasi.`;
    }
    window.switchAdminSettingTab(activeAdminSettingTab || 'teachers');
    window.loadAdminCoAdmins();
    window.populateAdminSupabaseFields();
    if (typeof window.renderAdminSchoolClassesUI === 'function') {
      window.renderAdminSchoolClassesUI();
    }
  };

  window.loadAdminCoAdmins = async function () {
    if (!adminServerToken || !window.adminCanAccessSettings) return;
    try {
      const data = await apiFetch('/api/admin/co-admins', {}, adminServerToken);
      adminCoAdmins = Array.isArray(data.admins) ? data.admins : [];
      window.renderAdminCoAdmins();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.renderAdminCoAdmins = function () {
    const tbody = document.getElementById('admin-coadmins-tbody');
    const statsEl = document.getElementById('admin-coadmin-stats');
    if (!tbody) return;

    const primaryCount = adminCoAdmins.filter((a) => a.isPrimary).length;
    const coAdminList = adminCoAdmins.filter((a) => !a.isPrimary);
    const activeCoCount = coAdminList.filter((a) => a.active !== false).length;

    if (statsEl) {
      statsEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Admin Utama (Dari Pemilik)</p>
          <p class="text-2xl font-bold font-mono text-indigo-700 mt-1">${primaryCount}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Admin Pengelola Lain</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${coAdminList.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Admin Pengelola Lain Aktif</p>
          <p class="text-2xl font-bold font-mono text-emerald-600 mt-1">${activeCoCount}</p>
        </div>
      `;
    }

    const q = (document.getElementById('admin-coadmin-search')?.value || '').trim().toLowerCase();
    const filtered = adminCoAdmins.filter((a) => {
      if (!q) return true;
      return `${a.name} ${a.email || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="px-5 py-10 text-center text-xs text-slate-500">Belum ada akun Admin Pengelola lain. Klik "+ Tambah Admin Pengelola" untuk menambahkan proktor atau operator sekolah.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((a) => {
        const isPrimary = Boolean(a.isPrimary);
        const accessBadge = isPrimary
          ? '<span class="px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 font-bold text-[11px]">Admin Utama (Akses Penuh + Setting)</span>'
          : '<span class="px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 font-bold text-[11px]">Admin Pengelola Lain (Tanpa Setting)</span>';
        const statusBadge = a.active !== false
          ? '<span class="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold text-[11px]">Aktif</span>'
          : '<span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-bold text-[11px]">Nonaktif</span>';
        const actionsHtml = isPrimary
          ? '<span class="text-[11px] font-semibold text-slate-400 italic">Dikelola Admin Pemilik</span>'
          : `
            <button type="button" data-coadm-action="edit" data-id="${escapeHtml(a.id)}" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors">Edit</button>
            <button type="button" data-coadm-action="delete" data-id="${escapeHtml(a.id)}" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-lg transition-colors">Hapus</button>
          `;

        return `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="px-5 py-3.5 font-bold text-slate-900">
            ${escapeHtml(a.name)}
            ${a.isSelf ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-extrabold">Anda</span>' : ''}
          </td>
          <td class="px-5 py-3.5 font-mono text-indigo-700">${escapeHtml(a.email || '')}</td>
          <td class="px-5 py-3.5">${accessBadge}</td>
          <td class="px-5 py-3.5">${statusBadge}</td>
          <td class="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">${actionsHtml}</td>
        </tr>
      `;
      })
      .join('');

    tbody.querySelectorAll('[data-coadm-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-coadm-action');
        const id = btn.getAttribute('data-id') || '';
        if (action === 'edit') window.openAdminCoAdminModal(id);
        else if (action === 'delete') window.deleteAdminCoAdmin(id);
      });
    });
  };

  window.openAdminCoAdminModal = function (adminId = null) {
    if (!window.adminCanAccessSettings) {
      notify('Hanya Admin Utama yang dapat menambahkan atau mengubah Admin Pengelola lain.', 'error');
      return;
    }
    const target = adminId ? adminCoAdmins.find((item) => item.id === adminId) : null;
    if (target && target.isPrimary) {
      notify('Akun Admin Utama yang dibuat oleh Admin Pemilik tidak dapat diubah di sini.', 'error');
      return;
    }

    document.getElementById('admin-coadmin-edit-id').value = target ? target.id : '';
    document.getElementById('admin-coadmin-name').value = target ? target.name : '';
    document.getElementById('admin-coadmin-email').value = target ? (target.email || '') : '';
    document.getElementById('admin-coadmin-pwd').value = '';
    const activeEl = document.getElementById('admin-coadmin-active');
    if (activeEl) activeEl.checked = target ? target.active !== false : true;

    const titleEl = document.getElementById('modal-admin-coadmin-title');
    const pwdLabelEl = document.getElementById('admin-coadmin-pwd-label');
    if (titleEl) {
      titleEl.textContent = target ? 'Edit Admin Pengelola Lain' : 'Tambah Admin Pengelola Lain';
    }
    if (pwdLabelEl) {
      pwdLabelEl.textContent = target
        ? 'Password Baru (Kosongkan jika tidak diubah)'
        : 'Password Login (Min. 6 karakter)';
    }

    if (typeof window.openModal === 'function') window.openModal('modal-admin-coadmin');
  };

  window.saveAdminCoAdmin = async function () {
    if (!window.adminCanAccessSettings) return;
    const editId = document.getElementById('admin-coadmin-edit-id')?.value || '';
    const name = (document.getElementById('admin-coadmin-name')?.value || '').trim();
    const email = (document.getElementById('admin-coadmin-email')?.value || '').trim().toLowerCase();
    const password = document.getElementById('admin-coadmin-pwd')?.value || '';
    const active = Boolean(document.getElementById('admin-coadmin-active')?.checked);
    const btn = document.getElementById('btn-admin-save-coadmin');

    if (name.length < 2) {
      notify('Nama Admin Pengelola lain minimal 2 karakter.', 'error');
      return;
    }
    if (!isBelajarIdEmail(email)) {
      notify('Email Admin Pengelola wajib menggunakan akun resmi belajar.id.', 'error');
      return;
    }
    if (!editId && password.length < 6) {
      notify('Password awal minimal 6 karakter.', 'error');
      return;
    }
    if (editId && password && password.length < 6) {
      notify('Password baru minimal 6 karakter.', 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }
    try {
      const payload = { name, email, active };
      if (password) payload.password = password;

      if (editId) {
        await apiFetch(
          `/api/admin/co-admins/${encodeURIComponent(editId)}`,
          { method: 'PUT', body: JSON.stringify(payload) },
          adminServerToken
        );
        notify('Data Admin Pengelola lain berhasil diperbarui.', 'success');
      } else {
        await apiFetch(
          '/api/admin/co-admins',
          { method: 'POST', body: JSON.stringify(payload) },
          adminServerToken
        );
        notify('Akun Admin Pengelola lain berhasil ditambahkan (tanpa akses menu Setting).', 'success');
      }
      if (typeof window.closeModal === 'function') window.closeModal('modal-admin-coadmin');
      await window.loadAdminCoAdmins();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Simpan Admin';
      }
    }
  };

  window.deleteAdminCoAdmin = async function (adminId) {
    if (!window.adminCanAccessSettings) return;
    const target = adminCoAdmins.find((item) => item.id === adminId);
    if (target && target.isPrimary) {
      notify('Akun Admin Utama tidak dapat dihapus dari menu Setting.', 'error');
      return;
    }
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm(`Hapus akun Admin Pengelola lain "${target?.name || ''}" (${target?.email || ''})?`, 'Hapus Admin Pengelola Lain')
      : true;
    if (!ok) return;

    try {
      await apiFetch(`/api/admin/co-admins/${encodeURIComponent(adminId)}`, { method: 'DELETE' }, adminServerToken);
      notify('Akun Admin Pengelola lain berhasil dihapus.', 'success');
      await window.loadAdminCoAdmins();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  window.populateAdminSupabaseFields = function () {
    const urlEl = document.getElementById('admin-supabase-url');
    const keyEl = document.getElementById('admin-supabase-key');
    const statusEl = document.getElementById('admin-supabase-status');
    const activeSchool = window.__ACTIVE_SCHOOL__ || adminPortalSchoolContext || null;

    const defUrl = typeof DEFAULT_SUPABASE_URL !== 'undefined'
      ? DEFAULT_SUPABASE_URL
      : 'https://mmxwxeflojxrbakwjvsm.supabase.co';
    const defKey = typeof DEFAULT_SUPABASE_ANON_KEY !== 'undefined'
      ? DEFAULT_SUPABASE_ANON_KEY
      : '';

    const currentUrl =
      (activeSchool && activeSchool.supabaseUrl) ||
      (typeof SUPABASE_URL !== 'undefined' ? SUPABASE_URL : '') ||
      localStorage.getItem('prida_supabase_url') ||
      defUrl;

    const currentKey =
      (activeSchool && activeSchool.supabaseAnonKey) ||
      (typeof SUPABASE_ANON_KEY !== 'undefined' ? SUPABASE_ANON_KEY : '') ||
      localStorage.getItem('prida_supabase_anon_key') ||
      defKey;

    if (urlEl) urlEl.value = currentUrl;
    if (keyEl) keyEl.value = currentKey;
    if (statusEl) {
      const isCustom = Boolean(currentUrl && currentUrl !== defUrl);
      statusEl.textContent = isCustom ? 'Memakai Supabase Khusus Sekolah' : 'Memakai Supabase Default';
      statusEl.className = isCustom ? 'text-xs font-bold text-indigo-700' : 'text-xs font-bold text-slate-500';
    }
  };

  window.fillAdminDefaultSupabase = function () {
    const urlEl = document.getElementById('admin-supabase-url');
    const keyEl = document.getElementById('admin-supabase-key');
    const statusEl = document.getElementById('admin-supabase-status');
    const defUrl = typeof DEFAULT_SUPABASE_URL !== 'undefined'
      ? DEFAULT_SUPABASE_URL
      : 'https://mmxwxeflojxrbakwjvsm.supabase.co';
    const defKey = typeof DEFAULT_SUPABASE_ANON_KEY !== 'undefined'
      ? DEFAULT_SUPABASE_ANON_KEY
      : '';

    if (urlEl) urlEl.value = defUrl;
    if (keyEl && defKey) keyEl.value = defKey;
    if (statusEl) {
      statusEl.textContent = 'Default diisi (klik Simpan untuk menerapkan)';
      statusEl.className = 'text-xs font-bold text-slate-600';
    }
  };

  window.testAdminSchoolSupabase = async function () {
    const url = (document.getElementById('admin-supabase-url')?.value || '').trim().replace(/\/+$/, '');
    const key = (document.getElementById('admin-supabase-key')?.value || '').trim();
    const statusEl = document.getElementById('admin-supabase-status');

    if (!url.startsWith('https://') || !key) {
      notify('Isi Supabase Project URL (https://...) dan Anon Public Key terlebih dahulu.', 'error');
      return;
    }
    if (isSupabaseServiceRoleJwtClient(key)) {
      notify('Jangan masukkan kunci rahasia service_role! Gunakan Supabase Anon Public Key.', 'error');
      return;
    }

    if (statusEl) {
      statusEl.textContent = 'Menguji koneksi...';
      statusEl.className = 'text-xs font-bold text-indigo-600';
    }
    try {
      const testClient = window.supabase.createClient(url, key);
      const { error } = await testClient.from('settings').select('id').limit(1);
      if (error) throw error;
      if (statusEl) {
        statusEl.textContent = 'Terhubung ✓';
        statusEl.className = 'text-xs font-bold text-emerald-600';
      }
      notify('Koneksi Supabase sekolah berhasil terhubung!', 'success');
    } catch (e) {
      if (statusEl) {
        statusEl.textContent = 'Gagal ✕';
        statusEl.className = 'text-xs font-bold text-rose-600';
      }
      notify('Gagal terhubung ke Supabase sekolah: ' + (e.message || e), 'error');
    }
  };

  window.saveAdminSchoolSupabase = async function () {
    if (!window.adminCanAccessSettings || !adminServerToken) return;
    const url = (document.getElementById('admin-supabase-url')?.value || '').trim().replace(/\/+$/, '');
    const key = (document.getElementById('admin-supabase-key')?.value || '').trim();
    const statusEl = document.getElementById('admin-supabase-status');
    const btn = document.getElementById('btn-save-admin-supabase');

    if (!url.startsWith('https://') || !key) {
      notify('Supabase Project URL (https://...) dan Anon Public Key wajib diisi.', 'error');
      return;
    }
    if (isSupabaseServiceRoleJwtClient(key)) {
      notify('Jangan masukkan kunci rahasia service_role! Gunakan Supabase Anon Public Key.', 'error');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
    }
    try {
      const data = await apiFetch(
        '/api/admin/school-supabase',
        {
          method: 'PUT',
          body: JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key }),
        },
        adminServerToken
      );

      if (data.school) {
        adminPortalSchoolContext = data.school;
        teacherSchoolContext = data.school;
        if (typeof window.applySchoolSupabaseContext === 'function') {
          window.applySchoolSupabaseContext(data.school);
        }
      } else {
        localStorage.setItem('prida_supabase_url', url);
        localStorage.setItem('prida_supabase_anon_key', key);
        if (typeof window.applySchoolSupabaseContext === 'function') {
          window.applySchoolSupabaseContext({ supabaseUrl: url, supabaseAnonKey: key });
        }
      }

      if (statusEl) {
        statusEl.textContent = 'Tersimpan ✓';
        statusEl.className = 'text-xs font-bold text-emerald-600';
      }
      notify('Setting Supabase sekolah berhasil disimpan dan langsung aktif!', 'success');

      if (typeof window.syncAdminData === 'function') window.syncAdminData();
      if (typeof window.syncAdminStudentData === 'function') window.syncAdminStudentData();
      if (typeof window.syncSpecialSettings === 'function') window.syncSpecialSettings();
      if (typeof window.loadSheetConfig === 'function') window.loadSheetConfig();
      if (typeof window.loadKelas === 'function') window.loadKelas();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Simpan Setting Supabase';
      }
    }
  };
})();
