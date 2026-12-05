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
  let saTeachers = [];
  let saAdmins = [];

  let currentDraftPackageId = null;
  let currentDraftQuestions = [];
  let activeGradingSubId = null;
  let latestAnalyticsData = null;
  let currentAiSourceMode = 'topic';
  let uploadedWordFileName = '';

  window.setAdminServerToken = function (token) {
    adminServerToken = token || null;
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

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Memverifikasi...';
    }
    try {
      const data = await apiFetch(
        '/api/teacher/login',
        {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        },
        null
      );
      enterTeacherDashboard(data.token, data.teacher);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'MASUK DASHBOARD GURU';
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
    const btn = document.getElementById('btn-teacher-reg-submit');

    const name = (nameEl?.value || '').trim();
    const email = (emailEl?.value || '').trim().toLowerCase();
    const subject = (subjectEl?.value || '').trim() || 'Umum';
    const nip = (nipEl?.value || '').trim();
    const password = pwdEl?.value || '';
    const confirm = pwdConfirmEl?.value || '';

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

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Mendaftarkan Akun...';
    }
    try {
      const data = await apiFetch(
        '/api/teacher/register',
        {
          method: 'POST',
          body: JSON.stringify({ name, email, subject, nip, password }),
        },
        null
      );
      notify('Registrasi akun guru belajar.id berhasil!', 'success');
      enterTeacherDashboard(data.token, data.teacher);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'DAFTAR DENGAN BELAJAR.ID';
      }
    }
  };

  function enterTeacherDashboard(token, teacher) {
    teacherToken = token;
    teacherProfile = teacher;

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
    if (nameEl) nameEl.textContent = teacher.name;
    if (emailEl) emailEl.textContent = teacher.email;
    if (mapelEl) mapelEl.textContent = teacher.subject || 'Guru Mata Pelajaran';

    const mapelSelect = document.getElementById('t-ai-mapel');
    if (mapelSelect && teacher.subject) {
      const match = Array.from(mapelSelect.options).find(
        (o) => o.value.toLowerCase() === teacher.subject.toLowerCase()
      );
      if (match) mapelSelect.value = match.value;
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
    const kelas = (document.getElementById('t-ai-kelas')?.value || '').trim();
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

  window.saveTeacherPackage = async function (publishNow) {
    const kelas = (document.getElementById('t-ai-kelas')?.value || '').trim();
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
      return;
    }
    if (currentDraftQuestions.length === 0) {
      notify('Tambahkan atau generate minimal 1 butir soal terlebih dahulu.', 'error');
      return;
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
          questions: currentDraftQuestions,
        }),
      });

      currentDraftPackageId = data.package.id;
      notify(
        publishNow
          ? 'Paket soal berhasil di-PUBLISH! Admin sekarang dapat mengambil soal ini untuk dibagikan ke siswa.'
          : 'Paket soal berhasil disimpan sebagai Draft.',
        'success'
      );
      window.resetDraftEditor();
      await loadTeacherPackages();
      if (publishNow && typeof window.showAdMobDashboardInterstitial === 'function') {
        window.showAdMobDashboardInterstitial();
      }
    } catch (err) {
      notify(err.message, 'error');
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
      if (filterStatus !== 'all' && p.status !== filterStatus) return false;
      if (query) {
        const hay = `${p.title} ${p.mapel} ${p.kelas} ${p.specificMaterial}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="border border-dashed border-slate-200 rounded-xl p-8 text-center bg-slate-50/50">
          <p class="text-sm font-semibold text-slate-700">Belum Ada Bank Soal</p>
          <p class="text-xs text-slate-500 mt-1">Soal yang Anda simpan atau publish akan tampil di sini.</p>
        </div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((p) => {
        const isPub = p.status === 'published';
        const pgCnt = p.questions.filter((q) => q.type === 'PG').length;
        const esCnt = p.questions.filter((q) => q.type === 'ESAY').length;
        return `
          <div class="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                <span class="font-bold ${isPub ? 'text-emerald-700' : 'text-amber-700'}">
                  ${isPub ? 'PUBLISHED (Siap Diambil Admin)' : 'DRAFT'}
                </span>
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
              <p class="text-xs text-slate-500 mt-1">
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
                onclick="togglePublishTeacherPackage('${p.id}', ${!isPub})"
                class="px-3.5 py-2 text-xs font-bold rounded-lg transition-colors ${
                  isPub
                    ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                }"
              >
                ${isPub ? 'Tarik ke Draft' : 'Publish Soal'}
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
    setVal('t-ai-kelas', pkg.kelas);
    setVal('t-ai-difficulty', pkg.difficulty);
    setVal('t-ai-materi', pkg.specificMaterial || '');
    setVal('t-ai-qtype', pkg.questionMode || 'PG');
    setVal('t-pkg-kkm', String(pkg.kkm || 75));
    window.onTeacherQuestionTypeChange();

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
        body: JSON.stringify({ publish: publishState }),
      });
      notify(
        publishState
          ? 'Soal dipublish! Admin kini dapat mengambil paket soal ini.'
          : 'Paket soal dikembalikan ke status Draft.',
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
  window.openAdminPortalLogin = function (initialRole = 'admin') {
    if (typeof window.showPage === 'function') {
      window.showPage('admin-login-page');
    }
    window.toggleAdminPortalRole(initialRole === 'superadmin' ? 'superadmin' : 'admin');
  };

  window.backToPublicLogin = function () {
    if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
      try {
        window.history.replaceState({}, '', '/');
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
          body: JSON.stringify({ email, password }),
        },
        null
      );
      if (pwdEl) pwdEl.value = '';
      if (typeof window.enterAdminManagerDashboard === 'function') {
        window.enterAdminManagerDashboard(data.admin, data.token);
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
    if (typeof window.syncOwnerAdProtection === 'function') {
      window.syncOwnerAdProtection(false);
    }
    window.openAdminPortalLogin('admin');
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

    window.switchSuperAdminTab('teachers');
    loadSuperAdminTeachers();
    loadSuperAdminAdmins();
  }

  window.logoutSuperAdmin = async function () {
    const ok = typeof window.showConfirm === 'function'
      ? await window.showConfirm('Keluar dari Dashboard Admin Pemilik (Super Admin)?', 'Keluar Super Admin')
      : true;
    if (!ok) return;
    superAdminToken = null;
    superAdminProfile = null;
    saTeachers = [];
    saAdmins = [];
    if (typeof window.syncOwnerAdProtection === 'function') {
      window.syncOwnerAdProtection(false);
    }
    window.openAdminPortalLogin('superadmin');
  };

  // =========================================================================
  // 9. SUPER ADMIN DASHBOARD (CRUD GURU, CRUD ADMIN PENGELOLA & SETTING)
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
    ['teachers', 'admins', 'setting'].forEach((t) => {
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
      teachers: 'Kelola Pengguna Guru',
      admins: 'Kelola Admin Pengelola',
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

    if (tab === 'teachers') {
      loadSuperAdminTeachers();
    } else if (tab === 'admins') {
      loadSuperAdminAdmins();
    } else if (tab === 'setting' && typeof window.populateSettingFields === 'function') {
      window.populateSettingFields();
    }
  };

  // --- CRUD PENGGUNA GURU ---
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
    const uniqueMapel = new Set(saTeachers.map((t) => (t.subject || 'Umum').trim()).filter(Boolean)).size;

    if (statsEl) {
      statsEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Akun Guru</p>
          <p class="text-2xl font-bold font-mono text-slate-900 mt-1">${saTeachers.length}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Variasi Mata Pelajaran</p>
          <p class="text-2xl font-bold font-mono text-indigo-700 mt-1">${uniqueMapel}</p>
        </div>
        <div class="bg-white border border-slate-200 rounded-xl p-4">
          <p class="text-xs text-slate-500">Total Paket Soal Dibuat</p>
          <p class="text-2xl font-bold font-mono text-emerald-600 mt-1">${totalPkg}</p>
        </div>
      `;
    }

    const q = (document.getElementById('sa-teacher-search')?.value || '').trim().toLowerCase();
    const filtered = saTeachers.filter((t) => {
      if (!q) return true;
      return `${t.name} ${t.email} ${t.subject} ${t.nip || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="px-5 py-10 text-center text-xs text-slate-500">Belum ada akun guru yang sesuai.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map(
        (t) => `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="px-5 py-3.5 font-bold text-slate-900">${escapeHtml(t.name)}</td>
          <td class="px-5 py-3.5 font-mono text-indigo-700">${escapeHtml(t.email)}</td>
          <td class="px-5 py-3.5 text-slate-700">${escapeHtml(t.subject || 'Umum')}</td>
          <td class="px-5 py-3.5 font-mono text-slate-500">${escapeHtml(t.nip || '-')}</td>
          <td class="px-5 py-3.5 text-center font-mono font-bold text-slate-700">${t.packageCount || 0}</td>
          <td class="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
            <button type="button" onclick="openSaTeacherModal('${t.id}')" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors">Edit</button>
            <button type="button" onclick="deleteSaTeacher('${t.id}')" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-lg transition-colors">Hapus</button>
          </td>
        </tr>
      `
      )
      .join('');
  };

  window.openSaTeacherModal = function (teacherId = null) {
    const t = teacherId ? saTeachers.find((item) => item.id === teacherId) : null;
    document.getElementById('sa-teacher-edit-id').value = t ? t.id : '';
    document.getElementById('sa-teacher-name').value = t ? t.name : '';
    document.getElementById('sa-teacher-email').value = t ? t.email : '';
    document.getElementById('sa-teacher-subject').value = t ? (t.subject || '') : '';
    document.getElementById('sa-teacher-nip').value = t ? (t.nip || '') : '';
    document.getElementById('sa-teacher-pwd').value = '';

    const titleEl = document.getElementById('modal-sa-teacher-title');
    const pwdLabelEl = document.getElementById('sa-teacher-pwd-label');
    if (titleEl) titleEl.textContent = t ? 'Edit Akun Guru' : 'Tambah Akun Guru';
    if (pwdLabelEl) {
      pwdLabelEl.textContent = t
        ? 'Password Baru (Kosongkan jika tidak diubah)'
        : 'Password Awal (Min. 6 karakter)';
    }
    if (typeof window.openModal === 'function') window.openModal('modal-sa-teacher');
  };

  window.saveSaTeacher = async function () {
    const editId = document.getElementById('sa-teacher-edit-id')?.value || '';
    const name = (document.getElementById('sa-teacher-name')?.value || '').trim();
    const email = (document.getElementById('sa-teacher-email')?.value || '').trim().toLowerCase();
    const subject = (document.getElementById('sa-teacher-subject')?.value || '').trim() || 'Umum';
    const nip = (document.getElementById('sa-teacher-nip')?.value || '').trim();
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
      const payload = { name, email, subject, nip };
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
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  // --- CRUD ADMIN PENGELOLA ---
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
    const filtered = saAdmins.filter((a) => {
      if (!q) return true;
      return `${a.name} ${a.email || ''}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="px-5 py-10 text-center text-xs text-slate-500">Belum ada akun Admin Pengelola. Klik "+ Tambah Admin Pengelola" untuk membuat.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map(
        (a) => `
        <tr class="hover:bg-slate-50 transition-colors">
          <td class="px-5 py-3.5 font-bold text-slate-900">${escapeHtml(a.name)}</td>
          <td class="px-5 py-3.5 font-mono text-indigo-700">${escapeHtml(a.email || '')}</td>
          <td class="px-5 py-3.5">
            <span class="font-bold ${a.active !== false ? 'text-emerald-700' : 'text-amber-700'}">
              ${a.active !== false ? 'Aktif' : 'Nonaktif'}
            </span>
          </td>
          <td class="px-5 py-3.5 text-slate-500">${formatDateShort(a.updatedAt || a.createdAt)}</td>
          <td class="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
            <button type="button" onclick="openSaAdminModal('${a.id}')" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition-colors">Edit</button>
            <button type="button" onclick="deleteSaAdmin('${a.id}')" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold rounded-lg transition-colors">Hapus</button>
          </td>
        </tr>
      `
      )
      .join('');
  };

  window.openSaAdminModal = function (adminId = null) {
    const a = adminId ? saAdmins.find((item) => item.id === adminId) : null;
    document.getElementById('sa-admin-edit-id').value = a ? a.id : '';
    document.getElementById('sa-admin-name').value = a ? a.name : '';
    document.getElementById('sa-admin-email').value = a ? (a.email || '') : '';
    document.getElementById('sa-admin-pwd').value = '';
    const activeEl = document.getElementById('sa-admin-active');
    if (activeEl) activeEl.checked = a ? a.active !== false : true;

    const titleEl = document.getElementById('modal-sa-admin-title');
    const pwdLabelEl = document.getElementById('sa-admin-pwd-label');
    if (titleEl) titleEl.textContent = a ? 'Edit Admin Pengelola' : 'Tambah Admin Pengelola';
    if (pwdLabelEl) {
      pwdLabelEl.textContent = a
        ? 'Password Baru (Kosongkan jika tidak diubah)'
        : 'Password Login (Min. 6 karakter)';
    }
    if (typeof window.openModal === 'function') window.openModal('modal-sa-admin');
  };

  window.saveSaAdmin = async function () {
    const editId = document.getElementById('sa-admin-edit-id')?.value || '';
    const name = (document.getElementById('sa-admin-name')?.value || '').trim();
    const email = (document.getElementById('sa-admin-email')?.value || '').trim().toLowerCase();
    const password = document.getElementById('sa-admin-pwd')?.value || '';
    const active = Boolean(document.getElementById('sa-admin-active')?.checked);
    const btn = document.getElementById('btn-sa-save-admin');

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
      const payload = { name, email, active };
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
        notify('Admin Pengelola baru berhasil ditambahkan.', 'success');
      }
      if (typeof window.closeModal === 'function') window.closeModal('modal-sa-admin');
      await loadSuperAdminAdmins();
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
    } catch (err) {
      notify(err.message, 'error');
    }
  };
})();
