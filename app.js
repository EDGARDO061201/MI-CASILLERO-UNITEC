// Mi Casillero UNITEC — Hardened Client Application Module
// Zero hardcoded secrets · Server-backed auth (/api/auth) · Strict CSP compliant

const TOTAL_LOCKERS = 40;
const LOAN_DURATION_MS = 3 * 60 * 60 * 1000;
const VALID_STATUSES = new Set(['available', 'occupied', 'expired']);
const STRICT_EMAIL_REGEX = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const FIELD_LIMITS = {
  nombre: 100,
  cuenta: 20,
  carrera: 80,
  correo: 120,
  telefono: 20
};

const timerNodes = new Map();

let dataProvider = 'local'; // 'supabase' | 'local'
let serverTimeOffsetMs = 0;

let lockers = createDefaultLockers();
let isLoggedIn = false;
let currentAdminUser = '';
let currentClientLocker = null;
let lastClientPassSignature = '';
let activeFilter = 'all';
let searchQuery = '';
let toastTimer = null;
let isSubmittingAuth = false;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function padLockerId(id) {
  return String(id).padStart(2, '0');
}

function serverNow() {
  return Date.now() + serverTimeOffsetMs;
}

function isValidEmail(email) {
  const trimmed = String(email ?? '').trim();
  return trimmed.length > 0 && trimmed.length <= FIELD_LIMITS.correo && STRICT_EMAIL_REGEX.test(trimmed);
}

function sanitizeText(value, maxLen) {
  return String(value ?? '').trim().slice(0, maxLen);
}

function createDefaultLockers() {
  const arr = [];
  for (let i = 1; i <= TOTAL_LOCKERS; i++) {
    arr.push({
      id: i,
      status: 'available',
      endTime: null,
      isCoach: i <= 5,
      nombre: null,
      cuenta: null,
      carrera: null,
      correo: null,
      telefono: null
    });
  }
  return arr;
}

function getEffectiveStatus(locker, now = serverNow()) {
  if (!locker) return 'available';
  if (locker.status === 'occupied' && !locker.isCoach && typeof locker.endTime === 'number' && locker.endTime <= now) {
    return 'expired';
  }
  return VALID_STATUSES.has(locker.status) ? locker.status : 'available';
}

// --- DOM References ---
const connBadge = document.getElementById('conn-status');
const connStatusText = document.getElementById('conn-status-text');
const logoutContainer = document.getElementById('logout-container');

const viewClient = document.getElementById('view-client');
const viewLogin = document.getElementById('view-login');
const viewAdmin = document.getElementById('view-admin');

const clientLookupForm = document.getElementById('client-lookup-form');
const clientLockerInput = document.getElementById('client-locker-input');
const clientInputError = document.getElementById('client-input-error');
const clientResult = document.getElementById('client-result');
const clientAnnounce = document.getElementById('client-announce');

const loginForm = document.getElementById('login-form');
const loginUserInput = document.getElementById('login-user');
const loginPassInput = document.getElementById('login-pass');
const loginError = document.getElementById('login-error');
const loginErrorText = document.getElementById('login-error-text');
const togglePassBtn = document.getElementById('toggle-pass');
const iconEyeShow = document.getElementById('icon-eye-show');
const iconEyeHide = document.getElementById('icon-eye-hide');

const adminUserName = document.getElementById('admin-user-name');
const lockersGrid = document.getElementById('lockers-grid');
const gridEmpty = document.getElementById('grid-empty');
const gridEmptyDesc = document.getElementById('grid-empty-desc');
const gridSummary = document.getElementById('grid-summary');
const adminSearchForm = document.getElementById('admin-search-form');
const adminSearchInput = document.getElementById('admin-search-input');
const btnClearSearch = document.getElementById('btn-clear-search');

const modalAssign = document.getElementById('modal-assign');
const assignForm = document.getElementById('assign-form');
const assignIdInput = document.getElementById('assign-id');
const assignTitle = document.getElementById('assign-title');
const assignDesc = document.getElementById('assign-desc');
const assignPolicyBadge = document.getElementById('assign-policy-badge');
const assignError = document.getElementById('assign-error');
const assignErrorText = document.getElementById('assign-error-text');
const assignNombre = document.getElementById('assign-nombre');
const assignCuenta = document.getElementById('assign-cuenta');
const assignCarrera = document.getElementById('assign-carrera');
const assignCorreo = document.getElementById('assign-correo');
const assignTelefono = document.getElementById('assign-telefono');

const modalFree = document.getElementById('modal-free');
const freeTitle = document.getElementById('free-title');
const freeForm = document.getElementById('free-form');
const freeIdInput = document.getElementById('free-id');
const freeIdText = document.getElementById('free-id-text');
const freeSummary = document.getElementById('free-summary');
const freeNotifyPanel = document.getElementById('free-notify-panel');
const notifyPanelHeadingText = document.getElementById('notify-panel-heading-text');
const notifyPanelDesc = document.getElementById('notify-panel-desc');
const btnNotifyWhatsapp = document.getElementById('btn-notify-whatsapp');
const btnNotifyWhatsappLabel = document.getElementById('btn-notify-whatsapp-label');
const btnNotifyEmail = document.getElementById('btn-notify-email');
const btnNotifyEmailLabel = document.getElementById('btn-notify-email-label');
const btnToggleContactEdit = document.getElementById('btn-toggle-contact-edit');
const notifyContactForm = document.getElementById('notify-contact-form');
const editCorreoInput = document.getElementById('edit-correo');
const editTelefonoInput = document.getElementById('edit-telefono');
const notifyAltRow = document.getElementById('notify-alt-row');
const btnNotifyWaWeb = document.getElementById('btn-notify-wa-web');
const btnNotifyGmail = document.getElementById('btn-notify-gmail');
const btnNotifyOutlook = document.getElementById('btn-notify-outlook');
const btnCopyReminder = document.getElementById('btn-copy-reminder');
const notifyFeedback = document.getElementById('notify-feedback');

const toastEl = document.getElementById('toast');

// --- SVG Icons Helper ---
const ICONS = {
  unlock: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 7.4-2"></path></svg>`,
  clock: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><polyline points="12 7 12 12 15.5 14"></polyline></svg>`,
  infinity: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"></path></svg>`,
  alert: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`,
  arrowRight: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="13 6 19 12 13 18"></polyline></svg>`,
  info: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`
};

// --- Connection Indicator ---
function setConnectionState(state) {
  connBadge.classList.remove('conn-badge--live', 'conn-badge--local');
  if (state === 'live') {
    connBadge.classList.add('conn-badge--live');
    connStatusText.textContent = 'En vivo';
  } else if (state === 'local') {
    connBadge.classList.add('conn-badge--local');
    connStatusText.textContent = 'Modo local';
  } else {
    connStatusText.textContent = 'Conectando…';
  }
}

if (!navigator.onLine) {
  setConnectionState('local');
}

window.addEventListener('offline', () => setConnectionState('local'));
window.addEventListener('online', () => {
  if (connStatusText.textContent !== 'En vivo') {
    setConnectionState('connecting');
    if (dataProvider === 'supabase') {
      fetchLockersFromApi();
    }
  }
});

// --- Toast Feedback ---
function showToast(message, variant = 'success') {
  clearTimeout(toastTimer);
  toastEl.className = `toast toast--${variant}`;
  toastEl.textContent = '';

  const dot = document.createElement('span');
  dot.className = 'toast__dot';
  dot.setAttribute('aria-hidden', 'true');

  const text = document.createElement('span');
  text.textContent = String(message ?? '');

  toastEl.append(dot, text);

  requestAnimationFrame(() => {
    toastEl.classList.add('toast--visible');
  });
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('toast--visible');
  }, 3600);
}

// --- Data Hydration & Sync (Supabase API or Firebase via Server Env Config) ---
function hydrateLocker(defaultLocker, saved) {
  if (!saved || typeof saved !== 'object') return defaultLocker;
  const status = VALID_STATUSES.has(saved.status) ? saved.status : 'available';
  let endTime = null;
  if (status === 'occupied') {
    if (defaultLocker.isCoach) {
      endTime = 'infinity';
    } else if (typeof saved.endTime === 'number' && Number.isFinite(saved.endTime)) {
      endTime = saved.endTime;
    } else if (typeof saved.end_time === 'string') {
      const parsed = Date.parse(saved.end_time);
      if (Number.isFinite(parsed)) endTime = parsed;
    }
  }
  return {
    id: defaultLocker.id,
    isCoach: defaultLocker.isCoach,
    status,
    endTime,
    nombre: typeof saved.nombre === 'string' ? sanitizeText(saved.nombre, FIELD_LIMITS.nombre) : null,
    cuenta: saved.cuenta != null ? sanitizeText(saved.cuenta, FIELD_LIMITS.cuenta) : null,
    carrera: typeof saved.carrera === 'string' ? sanitizeText(saved.carrera, FIELD_LIMITS.carrera) : null,
    correo: typeof saved.correo === 'string' ? sanitizeText(saved.correo, FIELD_LIMITS.correo) : null,
    telefono: saved.telefono != null ? sanitizeText(saved.telefono, FIELD_LIMITS.telefono) : null
  };
}

async function fetchLockersFromApi() {
  if (dataProvider !== 'supabase') return;
  try {
    const res = await fetch('/api/lockers', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      setConnectionState('local');
      return;
    }
    const payload = await res.json();
    const list = Array.isArray(payload.lockers) ? payload.lockers : [];
    const byId = new Map(list.map(item => [Number(item.id), item]));
    lockers = createDefaultLockers().map(def => hydrateLocker(def, byId.get(def.id)));
    if (typeof payload.serverTime === 'number') {
      serverTimeOffsetMs = payload.serverTime - Date.now();
    }
    setConnectionState('live');
    renderGrid();
    updateClientViewIfActive(false);
  } catch {
    setConnectionState('local');
  }
}

async function fetchPublicLockerFromApi(id) {
  if (dataProvider !== 'supabase') return null;
  try {
    const res = await fetch(`/api/lockers?id=${encodeURIComponent(String(id))}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const payload = await res.json();
    if (typeof payload.serverTime === 'number') {
      serverTimeOffsetMs = payload.serverTime - Date.now();
    }
    if (payload.locker) {
      const idx = lockers.findIndex(l => l.id === id);
      if (idx !== -1) {
        lockers[idx] = hydrateLocker(lockers[idx], payload.locker);
        return lockers[idx];
      }
    }
  } catch {
    // Fallback to local state
  }
  return null;
}

async function persistLockerChange(action, locker) {
  if (dataProvider === 'supabase') {
    const method = action === 'free' ? 'DELETE' : action === 'contact' ? 'PATCH' : 'POST';
    const res = await fetch('/api/lockers', {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(locker)
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || 'No se pudo guardar el cambio en el servidor.');
    }
    const data = await res.json().catch(() => ({}));
    if (data.locker) {
      const idx = lockers.findIndex(l => l.id === locker.id);
      if (idx !== -1) {
        lockers[idx] = hydrateLocker(lockers[idx], data.locker);
      }
    }
  }
}

async function bootstrapRuntimeConfig() {
  try {
    const res = await fetch('/api/config', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      setConnectionState('local');
      return;
    }
    const cfg = await res.json();
    if (cfg.provider === 'supabase') {
      dataProvider = 'supabase';
      setConnectionState('live');
      await fetchLockersFromApi();
    } else {
      dataProvider = 'local';
      setConnectionState('local');
    }
  } catch {
    dataProvider = 'local';
    setConnectionState('local');
  }
}

async function restoreAdminSession() {
  try {
    const res = await fetch('/api/auth', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.authenticated && data.username) {
      isLoggedIn = true;
      currentAdminUser = String(data.username);
      adminUserName.textContent = currentAdminUser;
      logoutContainer.hidden = false;
      if (dataProvider === 'supabase') {
        await fetchLockersFromApi();
      }
    }
  } catch {
    // Offline or static preview without /api/auth
  }
}

// --- Navigation & Views ---
function switchTab(tab, moveFocus = false) {
  const navButtons = document.querySelectorAll('[data-tab]');
  navButtons.forEach(btn => {
    if (btn.dataset.tab === tab) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });

  viewClient.hidden = true;
  viewLogin.hidden = true;
  viewAdmin.hidden = true;

  if (tab === 'client') {
    viewClient.hidden = false;
    document.title = 'Mi Casillero UNITEC — Consulta tu casillero';
    clientLockerInput.value = '';
    clearClientError();
    currentClientLocker = null;
    lastClientPassSignature = '';
    clientResult.hidden = true;
    clientResult.innerHTML = '';
    if (moveFocus) {
      document.getElementById('client-heading').focus();
    }
  } else if (tab === 'admin') {
    if (isLoggedIn) {
      viewAdmin.hidden = false;
      document.title = 'Panel de Control — Mi Casillero UNITEC';
      if (dataProvider === 'supabase') {
        fetchLockersFromApi();
      }
      renderGrid();
      if (moveFocus) {
        document.getElementById('admin-heading').focus();
      }
    } else {
      viewLogin.hidden = false;
      document.title = 'Acceso Administrador — Mi Casillero UNITEC';
      hideLoginError();
      if (moveFocus) {
        loginUserInput.focus();
      }
    }
  }
}

// --- Authentication (Server-Side /api/auth + HttpOnly Signed Cookie) ---
function showLoginError(message, invalidFields = { user: true, pass: true }) {
  loginErrorText.textContent = message;
  loginError.hidden = false;
  loginUserInput.setAttribute('aria-invalid', String(Boolean(invalidFields.user)));
  loginPassInput.setAttribute('aria-invalid', String(Boolean(invalidFields.pass)));
}

function hideLoginError() {
  loginError.hidden = true;
  loginUserInput.setAttribute('aria-invalid', 'false');
  loginPassInput.setAttribute('aria-invalid', 'false');
}

async function login() {
  if (isSubmittingAuth) return;

  const user = sanitizeText(loginUserInput.value, 64);
  const pass = loginPassInput.value.trim().slice(0, 128);

  if (!user || !pass) {
    showLoginError('Ingresa tu usuario y contraseña para continuar.', {
      user: !user,
      pass: !pass
    });
    if (!user) {
      loginUserInput.focus();
    } else {
      loginPassInput.focus();
    }
    return;
  }

  isSubmittingAuth = true;
  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ username: user, password: pass })
    });

    const payload = await res.json().catch(() => ({}));

    if (res.ok && payload.authenticated) {
      isLoggedIn = true;
      currentAdminUser = String(payload.username || user);
      adminUserName.textContent = currentAdminUser;
      hideLoginError();
      loginUserInput.value = '';
      loginPassInput.value = '';
      resetPasswordVisibility();
      logoutContainer.hidden = false;
      if (dataProvider === 'supabase') {
        await fetchLockersFromApi();
      }
      switchTab('admin', true);
      showToast(`Sesión iniciada como ${currentAdminUser}.`, 'success');
      return;
    }

    if (res.status === 429) {
      showLoginError(
        payload.error || 'Demasiados intentos fallidos. Espera unos minutos antes de reintentar.',
        { user: false, pass: false }
      );
      return;
    }

    if (res.status === 503 || res.status === 404) {
      showLoginError(
        payload.error || 'Configura SESSION_SECRET y ADMIN_USERS en las variables de entorno de Vercel para iniciar sesión.',
        { user: false, pass: false }
      );
      return;
    }

    showLoginError(payload.error || 'Usuario o contraseña incorrectos. Verifica tus credenciales.', {
      user: true,
      pass: true
    });
    loginPassInput.focus();
    loginPassInput.select();
  } catch {
    showLoginError('No se pudo contactar al servidor de autenticación (/api/auth).', {
      user: false,
      pass: false
    });
  } finally {
    isSubmittingAuth = false;
  }
}

async function logout() {
  try {
    await fetch('/api/auth', { method: 'DELETE', credentials: 'same-origin' });
  } catch {
    // Clear local state even if offline
  }

  isLoggedIn = false;
  currentAdminUser = '';
  adminUserName.textContent = '—';
  logoutContainer.hidden = true;
  lockers = createDefaultLockers();
  lockersGrid.innerHTML = '';
  timerNodes.clear();
  activeFilter = 'all';
  searchQuery = '';
  adminSearchInput.value = '';
  btnClearSearch.hidden = true;
  syncFilterButtons();
  switchTab('client', true);
  if (dataProvider === 'supabase') {
    fetchLockersFromApi();
  }
  showToast('Sesión cerrada correctamente.', 'info');
}

function resetPasswordVisibility() {
  loginPassInput.type = 'password';
  togglePassBtn.setAttribute('aria-pressed', 'false');
  togglePassBtn.setAttribute('aria-label', 'Mostrar contraseña');
  iconEyeShow.removeAttribute('hidden');
  iconEyeHide.setAttribute('hidden', '');
}

// --- Time Formatting & Progress ---
function formatTime(endTimeMs, now = serverNow()) {
  if (endTimeMs === 'infinity') return 'Infinito';
  const diff = endTimeMs - now;
  if (diff <= 0) return '00:00:00';

  const totalSeconds = Math.floor(diff / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getRemainingPercent(endTimeMs, now = serverNow()) {
  if (!endTimeMs || endTimeMs === 'infinity') return 100;
  const remaining = Math.max(0, endTimeMs - now);
  return Math.min(100, Math.max(0, Math.round((remaining / LOAN_DURATION_MS) * 100)));
}

// --- Admin KPIs, Filters & Grid ---
function getLockerStats(now = serverNow()) {
  let available = 0;
  let occupied = 0;
  let expired = 0;
  let coachTotal = 0;
  let coachInUse = 0;

  for (const locker of lockers) {
    const eff = getEffectiveStatus(locker, now);
    if (eff === 'available') available++;
    else if (eff === 'occupied') occupied++;
    else if (eff === 'expired') expired++;

    if (locker.isCoach) {
      coachTotal++;
      if (eff !== 'available') coachInUse++;
    }
  }

  return { available, occupied, expired, coachTotal, coachInUse };
}

function updateKpisAndFilterCounts(now = serverNow()) {
  const stats = getLockerStats(now);

  document.getElementById('kpi-available').textContent = String(stats.available);
  document.getElementById('kpi-occupied').textContent = String(stats.occupied);
  document.getElementById('kpi-expired').textContent = String(stats.expired);
  document.getElementById('kpi-coach').textContent = `${stats.coachInUse}/${stats.coachTotal}`;

  const expiredCard = document.getElementById('kpi-expired-card');
  const expiredMeta = document.getElementById('kpi-expired-meta');
  if (stats.expired > 0) {
    expiredCard.classList.add('kpi-tile--alert');
    expiredMeta.textContent = stats.expired === 1 ? '1 requiere liberación' : `${stats.expired} requieren liberación`;
  } else {
    expiredCard.classList.remove('kpi-tile--alert');
    expiredMeta.textContent = 'Sin vencimientos';
  }

  document.getElementById('filter-count-all').textContent = String(TOTAL_LOCKERS);
  document.getElementById('filter-count-available').textContent = String(stats.available);
  document.getElementById('filter-count-occupied').textContent = String(stats.occupied);
  document.getElementById('filter-count-expired').textContent = String(stats.expired);
  document.getElementById('filter-count-coach').textContent = String(stats.coachTotal);
}

function syncFilterButtons() {
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.setAttribute('aria-pressed', String(btn.dataset.filter === activeFilter));
  });
}

function matchesSearch(locker, rawQuery) {
  if (!rawQuery) return true;
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const paddedId = padLockerId(locker.id);
  const rawId = String(locker.id);
  const coachText = locker.isCoach ? 'coach' : '';
  const haystack = [
    paddedId,
    rawId,
    `#${paddedId}`,
    `#${rawId}`,
    locker.nombre || '',
    locker.cuenta || '',
    locker.carrera || '',
    locker.correo || '',
    locker.telefono || '',
    coachText
  ].join(' ').toLowerCase();

  return haystack.includes(q);
}

function getFilteredLockers(now = serverNow()) {
  return lockers.filter(locker => {
    const eff = getEffectiveStatus(locker, now);
    if (activeFilter === 'available' && eff !== 'available') return false;
    if (activeFilter === 'occupied' && eff !== 'occupied') return false;
    if (activeFilter === 'expired' && eff !== 'expired') return false;
    if (activeFilter === 'coach' && !locker.isCoach) return false;
    return matchesSearch(locker, searchQuery);
  });
}

function renderGrid() {
  const now = serverNow();
  updateKpisAndFilterCounts(now);
  if (!isLoggedIn || viewAdmin.hidden) return;

  const activeTile = lockersGrid.contains(document.activeElement)
    ? document.activeElement.closest('[data-locker-id]')
    : null;
  const activeLockerId = activeTile ? activeTile.dataset.lockerId : null;

  const filtered = getFilteredLockers(now);

  gridSummary.textContent = filtered.length === TOTAL_LOCKERS
    ? `Mostrando ${TOTAL_LOCKERS} de ${TOTAL_LOCKERS} casilleros`
    : `Mostrando ${filtered.length} de ${TOTAL_LOCKERS} casilleros`;

  if (filtered.length === 0) {
    timerNodes.clear();
    lockersGrid.innerHTML = '';
    lockersGrid.hidden = true;
    gridEmpty.hidden = false;
    const trimmed = searchQuery.trim();
    gridEmptyDesc.textContent = trimmed
      ? `No hay coincidencias para "${trimmed}" con el filtro seleccionado.`
      : 'No hay casilleros en esta categoría por el momento.';
    return;
  }

  gridEmpty.hidden = true;
  lockersGrid.hidden = false;

  const html = filtered.map(locker => {
    const effStatus = getEffectiveStatus(locker, now);
    const num = padLockerId(locker.id);
    const coachBadge = locker.isCoach
      ? `<span class="locker-tile__coach">Coach</span>`
      : '';

    const safeNombre = escapeHtml(locker.nombre || '');
    const safeCuenta = escapeHtml(locker.cuenta || '');
    const safeCarrera = escapeHtml(locker.carrera || '');
    const subLine = [safeCuenta, safeCarrera].filter(Boolean).join(' · ');

    let statusHtml = '';
    let footHtml = '';
    let actionHint = '';

    if (effStatus === 'available') {
      statusHtml = `${ICONS.unlock}<span>Disponible</span>`;
      footHtml = `<div class="locker-tile__cta"><span>Asignar</span>${ICONS.arrowRight}</div>`;
      actionHint = 'Pulsar para asignar';
    } else if (effStatus === 'occupied') {
      const timerContent = locker.isCoach
        ? `${ICONS.infinity}<span class="visually-hidden">Ocupado, </span><span>Ilimitado</span>`
        : `${ICONS.clock}<span class="visually-hidden">Ocupado, tiempo restante </span><span class="locker-tile__timer" data-timer-id="${locker.id}">${formatTime(locker.endTime, now)}</span>`;
      statusHtml = timerContent;
      footHtml = `
        <div class="locker-tile__name" title="${safeNombre}">${safeNombre || 'Sin nombre'}</div>
        <div class="locker-tile__sub" title="${subLine}">${subLine || '—'}</div>
      `;
      actionHint = 'Pulsar para gestionar o liberar';
    } else {
      statusHtml = `${ICONS.alert}<span>Expirado</span>`;
      footHtml = `
        <div class="locker-tile__name" title="${safeNombre}">${safeNombre || 'Sin nombre'}</div>
        <div class="locker-tile__sub" title="${subLine}">${subLine || '—'}</div>
      `;
      actionHint = 'Pulsar para enviar recordatorio o liberar';
    }

    return `
      <button
        type="button"
        class="locker-tile locker-tile--${effStatus}"
        data-locker-id="${locker.id}"
      >
        <div class="locker-tile__head">
          <span class="locker-tile__num"><span class="visually-hidden">Casillero </span>${num}</span>
          ${coachBadge}
        </div>
        <div class="locker-tile__status">${statusHtml}</div>
        <div class="locker-tile__foot">${footHtml}</div>
        <span class="visually-hidden"> — ${actionHint}</span>
      </button>
    `;
  }).join('');

  lockersGrid.innerHTML = html;

  timerNodes.clear();
  lockersGrid.querySelectorAll('[data-timer-id]').forEach(el => {
    timerNodes.set(Number(el.dataset.timerId), el);
  });

  if (activeLockerId) {
    const restored = lockersGrid.querySelector(`[data-locker-id="${activeLockerId}"]`);
    if (restored) {
      restored.focus({ preventScroll: true });
    }
  }
}

// --- Dialogs (Native <dialog> + Light-Dismiss Fallback) ---
function setupDialogLightDismissFallback() {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) {
          dialog.close();
        }
      });
    }
  }
}

function clearAssignValidation() {
  assignError.hidden = true;
  [
    [assignNombre, 'assign-nombre-err'],
    [assignCuenta, 'assign-cuenta-err'],
    [assignCarrera, 'assign-carrera-err'],
    [assignCorreo, 'assign-correo-err'],
    [assignTelefono, 'assign-telefono-err']
  ].forEach(([input, errId]) => {
    input.setAttribute('aria-invalid', 'false');
    const errEl = document.getElementById(errId);
    errEl.hidden = true;
    errEl.textContent = '';
  });
}

function normalizeMexicoPhone(rawPhone) {
  const digits = String(rawPhone ?? '').replace(/\D/g, '');
  if (!digits) {
    return { local: '', waDigits: '', display: '', valid: false };
  }

  let local = digits;
  if (digits.length === 13 && digits.startsWith('521')) {
    local = digits.slice(3);
  } else if (digits.length === 12 && digits.startsWith('52')) {
    local = digits.slice(2);
  }

  const waDigits = `52${local}`;
  const display = local.length === 10
    ? `+52 ${local.slice(0, 2)} ${local.slice(2, 6)} ${local.slice(6)}`
    : `+52 ${local}`;

  return {
    local,
    waDigits,
    display,
    valid: local.length >= 10 && local.length <= 12
  };
}

function buildReminderUrls(locker) {
  const num = padLockerId(locker.id);
  const nombre = (locker.nombre || 'estudiante').trim();
  const cuenta = (locker.cuenta || '—').trim();
  const carrera = (locker.carrera || '—').trim();
  const phone = normalizeMexicoPhone(locker.telefono);
  const email = sanitizeText(locker.correo, FIELD_LIMITS.correo);
  const emailValid = isValidEmail(email);

  const waMessage = `Hola ${nombre}, te escribimos de Mi Casillero UNITEC para recordarte que tu tiempo de préstamo del casillero #${num} ya se acabó. Por favor acude al mostrador para desocuparlo y entregar la llave. ¡Gracias!`;
  const emailSubject = `Recordatorio: Tu tiempo de casillero #${num} ya se acabó — Mi Casillero UNITEC`;
  const emailBody = [
    `Hola ${nombre},`,
    '',
    `Te recordamos desde Mi Casillero UNITEC que el tiempo de préstamo de tu casillero #${num} ya se acabó.`,
    '',
    'Datos de asignación:',
    `- Casillero: #${num}`,
    `- Titular: ${nombre}`,
    `- Número de cuenta: ${cuenta}`,
    `- Carrera: ${carrera}`,
    '',
    'Por favor acude al mostrador a la brevedad para desocuparlo y entregar la llave.',
    '',
    'Saludos,',
    'Mi Casillero UNITEC'
  ].join('\n');

  // STRICT_EMAIL_REGEX forbids ?, &, ,, #, %, / so mailto: address is safe without encoding @
  return {
    phone,
    email,
    emailValid,
    waMessage,
    waUrl: phone.valid
      ? `https://api.whatsapp.com/send?phone=${phone.waDigits}&text=${encodeURIComponent(waMessage)}`
      : '#',
    waWebUrl: phone.valid
      ? `https://web.whatsapp.com/send?phone=${phone.waDigits}&text=${encodeURIComponent(waMessage)}`
      : '#',
    mailtoUrl: emailValid
      ? `mailto:${email}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`
      : '#',
    gmailUrl: emailValid
      ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`
      : '#',
    outlookUrl: emailValid
      ? `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(email)}&subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`
      : '#'
  };
}

function setContactEditOpen(open) {
  notifyContactForm.hidden = !open;
  btnToggleContactEdit.setAttribute('aria-expanded', String(open));
  btnToggleContactEdit.textContent = open ? 'Ocultar edición' : 'Editar contacto';
}

function renderFreeSummary(locker) {
  const now = serverNow();
  const effStatus = getEffectiveStatus(locker, now);
  const num = padLockerId(locker.id);
  const statusLabel = effStatus === 'expired' ? 'Expirado' : 'Ocupado';
  const timeInfo = locker.isCoach
    ? '∞ Tiempo ilimitado (Coach)'
    : effStatus === 'expired'
      ? 'Tiempo concluido'
      : `${formatTime(locker.endTime, now)} restantes`;
  const formattedPhone = normalizeMexicoPhone(locker.telefono).display || locker.telefono || '—';

  const rows = [
    ['Casillero', `#${num}${locker.isCoach ? ' · Coach' : ''}`, true],
    ['Estado', statusLabel, false],
    ['Titular', locker.nombre || '—', false],
    ['Cuenta', locker.cuenta || '—', true],
    ['Carrera', locker.carrera || '—', false],
    ['Correo', locker.correo || '—', false],
    ['Teléfono', formattedPhone, true],
    ['Tiempo', timeInfo, true]
  ];

  freeSummary.textContent = '';
  for (const [label, value, isMono] of rows) {
    const row = document.createElement('div');
    row.className = 'dialog-summary-row';
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    if (isMono) dd.className = 'mono-num';
    dd.textContent = String(value);
    row.append(dt, dd);
    freeSummary.appendChild(row);
  }
}

function updateNotifyControls(locker, autoOpenEdit = false) {
  const { phone, email, emailValid, waMessage, waUrl, waWebUrl, mailtoUrl, gmailUrl, outlookUrl } = buildReminderUrls(locker);
  const isExpired = getEffectiveStatus(locker) === 'expired';

  notifyFeedback.hidden = true;
  notifyFeedback.textContent = '';

  freeNotifyPanel.classList.toggle('notify-panel--urgent', isExpired);
  notifyPanelHeadingText.textContent = isExpired
    ? 'Tiempo finalizado · Enviar recordatorio'
    : 'Recordar que su tiempo ya se acabó';
  notifyPanelDesc.textContent = !phone.valid && !emailValid
    ? 'Agrega el correo o teléfono (+52) del titular para habilitar los botones de envío.'
    : isExpired
      ? 'El préstamo venció. Envía el recordatorio por WhatsApp (+52) o correo al titular.'
      : 'Abre WhatsApp (+52) o tu correo con el mensaje de tiempo finalizado listo para enviar.';

  editCorreoInput.value = email;
  editTelefonoInput.value = phone.local || '';
  if (autoOpenEdit) {
    setContactEditOpen(!phone.valid || !emailValid);
  }

  if (phone.valid) {
    btnNotifyWhatsapp.href = waUrl;
    btnNotifyWhatsapp.removeAttribute('aria-disabled');
    btnNotifyWhatsapp.classList.remove('btn--disabled');
    btnNotifyWhatsapp.dataset.contactTarget = phone.display;
    btnNotifyWhatsappLabel.textContent = 'Enviar WhatsApp';
    btnNotifyWaWeb.href = waWebUrl;
    btnNotifyWaWeb.hidden = false;
  } else {
    btnNotifyWhatsapp.href = '#';
    btnNotifyWhatsapp.setAttribute('aria-disabled', 'true');
    btnNotifyWhatsapp.classList.add('btn--disabled');
    btnNotifyWhatsapp.dataset.contactTarget = '';
    btnNotifyWhatsappLabel.textContent = 'Sin teléfono';
    btnNotifyWaWeb.href = '#';
    btnNotifyWaWeb.hidden = true;
  }

  if (emailValid) {
    btnNotifyEmail.href = mailtoUrl;
    btnNotifyEmail.removeAttribute('aria-disabled');
    btnNotifyEmail.classList.remove('btn--disabled');
    btnNotifyEmail.dataset.contactTarget = email;
    btnNotifyEmailLabel.textContent = 'Enviar correo';
    btnNotifyGmail.href = gmailUrl;
    btnNotifyGmail.hidden = false;
    btnNotifyOutlook.href = outlookUrl;
    btnNotifyOutlook.hidden = false;
  } else {
    btnNotifyEmail.href = '#';
    btnNotifyEmail.setAttribute('aria-disabled', 'true');
    btnNotifyEmail.classList.add('btn--disabled');
    btnNotifyEmail.dataset.contactTarget = '';
    btnNotifyEmailLabel.textContent = 'Sin correo';
    btnNotifyGmail.href = '#';
    btnNotifyGmail.hidden = true;
    btnNotifyOutlook.href = '#';
    btnNotifyOutlook.hidden = true;
  }

  btnCopyReminder.dataset.message = waMessage;
  notifyAltRow.hidden = !(phone.valid || emailValid);
}

function handleLockerClick(id) {
  if (!isLoggedIn) return;
  const locker = lockers.find(l => l.id === id);
  if (!locker) return;

  const num = padLockerId(locker.id);
  const effStatus = getEffectiveStatus(locker);

  if (effStatus === 'available') {
    assignForm.reset();
    clearAssignValidation();
    assignIdInput.value = String(locker.id);
    assignTitle.textContent = `Asignar casillero ${num}`;

    if (locker.isCoach) {
      assignPolicyBadge.classList.add('dialog-policy-badge--coach');
      assignDesc.textContent = 'Casillero exclusivo Coach · Tiempo ilimitado';
    } else {
      assignPolicyBadge.classList.remove('dialog-policy-badge--coach');
      assignDesc.textContent = 'Casillero alumno regular · Préstamo de 3 horas';
    }

    modalAssign.showModal();
    assignNombre.focus();
  } else {
    freeIdInput.value = String(locker.id);
    freeIdText.textContent = `#${num}`;
    freeTitle.textContent = effStatus === 'expired'
      ? `Casillero ${num} · Expirado`
      : `Gestionar casillero ${num}`;

    renderFreeSummary(locker);
    updateNotifyControls(locker, true);

    modalFree.showModal();
    document.getElementById('btn-free-cancel').focus();
  }
}

async function confirmAssign() {
  if (!isLoggedIn) return;
  const id = parseInt(assignIdInput.value, 10);
  const locker = lockers.find(l => l.id === id);
  if (!locker) return;

  const nombre = sanitizeText(assignNombre.value, FIELD_LIMITS.nombre);
  const cuenta = sanitizeText(assignCuenta.value, FIELD_LIMITS.cuenta);
  const carrera = sanitizeText(assignCarrera.value, FIELD_LIMITS.carrera);
  const correo = sanitizeText(assignCorreo.value, FIELD_LIMITS.correo);
  const telefonoRaw = sanitizeText(assignTelefono.value, FIELD_LIMITS.telefono);
  const normalizedPhone = normalizeMexicoPhone(telefonoRaw);
  const emailValid = isValidEmail(correo);

  clearAssignValidation();

  const invalid = [];
  if (!nombre) {
    invalid.push(assignNombre);
    assignNombre.setAttribute('aria-invalid', 'true');
    const el = document.getElementById('assign-nombre-err');
    el.textContent = 'Ingresa el nombre completo.';
    el.hidden = false;
  }
  if (!cuenta) {
    invalid.push(assignCuenta);
    assignCuenta.setAttribute('aria-invalid', 'true');
    const el = document.getElementById('assign-cuenta-err');
    el.textContent = 'Ingresa el número de cuenta.';
    el.hidden = false;
  }
  if (!carrera) {
    invalid.push(assignCarrera);
    assignCarrera.setAttribute('aria-invalid', 'true');
    const el = document.getElementById('assign-carrera-err');
    el.textContent = 'Ingresa la carrera.';
    el.hidden = false;
  }
  if (!correo || !emailValid) {
    invalid.push(assignCorreo);
    assignCorreo.setAttribute('aria-invalid', 'true');
    const el = document.getElementById('assign-correo-err');
    el.textContent = !correo
      ? 'Ingresa el correo electrónico.'
      : 'Ingresa un correo electrónico válido (ej. alumno@my.unitec.edu.mx).';
    el.hidden = false;
  }
  if (!telefonoRaw || !normalizedPhone.valid) {
    invalid.push(assignTelefono);
    assignTelefono.setAttribute('aria-invalid', 'true');
    const el = document.getElementById('assign-telefono-err');
    el.textContent = !telefonoRaw
      ? 'Ingresa el número telefónico.'
      : 'Ingresa un número telefónico válido de al menos 10 dígitos.';
    el.hidden = false;
  }

  if (invalid.length > 0) {
    assignErrorText.textContent = 'Revisa los datos marcados antes de asignar el casillero.';
    assignError.hidden = false;
    invalid[0].focus();
    return;
  }

  const updated = {
    ...locker,
    status: 'occupied',
    nombre,
    cuenta,
    carrera,
    correo,
    telefono: normalizedPhone.display,
    endTime: locker.isCoach ? 'infinity' : serverNow() + LOAN_DURATION_MS
  };

  try {
    await persistLockerChange('assign', updated);
    Object.assign(locker, updated);
    modalAssign.close();
    renderGrid();
    updateClientViewIfActive(false);
    const assignedTile = lockersGrid.querySelector(`[data-locker-id="${locker.id}"]`);
    if (assignedTile) {
      assignedTile.focus({ preventScroll: true });
    } else {
      gridSummary.focus({ preventScroll: true });
    }
    showToast(`Casillero ${padLockerId(locker.id)} asignado a ${nombre}.`, 'success');
  } catch (err) {
    assignErrorText.textContent = err.message || 'No se pudo guardar la asignación.';
    assignError.hidden = false;
  }
}

async function confirmFree() {
  if (!isLoggedIn) return;
  const id = parseInt(freeIdInput.value, 10);
  const locker = lockers.find(l => l.id === id);
  if (!locker) return;

  const cleared = {
    ...locker,
    status: 'available',
    endTime: null,
    nombre: null,
    cuenta: null,
    carrera: null,
    correo: null,
    telefono: null
  };

  try {
    await persistLockerChange('free', cleared);
    Object.assign(locker, cleared);
    modalFree.close();
    renderGrid();
    updateClientViewIfActive(false);
    const freedTile = lockersGrid.querySelector(`[data-locker-id="${locker.id}"]`);
    if (freedTile) {
      freedTile.focus({ preventScroll: true });
    } else {
      gridSummary.focus({ preventScroll: true });
    }
    showToast(`Casillero ${padLockerId(locker.id)} liberado y disponible.`, 'info');
  } catch (err) {
    setNotifyFeedback(err.message || 'No se pudo liberar el casillero.');
  }
}

function closeModal(modalId) {
  const dialog = document.getElementById(modalId);
  if (dialog && dialog.open) {
    dialog.close();
  }
}

// --- Student Lookup ("Mi casillero" — PII Minimized for Public Privacy) ---
function showClientError(message) {
  clientInputError.textContent = message;
  clientInputError.hidden = false;
  clientLockerInput.setAttribute('aria-invalid', 'true');
}

function clearClientError() {
  clientInputError.textContent = '';
  clientInputError.hidden = true;
  clientLockerInput.setAttribute('aria-invalid', 'false');
}

function stepClientLocker(delta) {
  const current = parseInt(clientLockerInput.value.trim(), 10);
  let next;
  if (Number.isNaN(current)) {
    next = delta > 0 ? 1 : TOTAL_LOCKERS;
  } else {
    next = Math.min(TOTAL_LOCKERS, Math.max(1, current + delta));
  }
  clientLockerInput.value = padLockerId(next);
  clearClientError();
}

async function checkClientLocker() {
  const raw = clientLockerInput.value.trim();
  const id = parseInt(raw, 10);

  if (!/^\d{1,2}$/.test(raw) || Number.isNaN(id) || id < 1 || id > TOTAL_LOCKERS) {
    showClientError(`Ingresa un número de casillero válido entre 1 y ${TOTAL_LOCKERS}.`);
    clientLockerInput.focus();
    clientLockerInput.select();
    return;
  }

  clearClientError();
  clientLockerInput.value = padLockerId(id);
  currentClientLocker = id;
  if (dataProvider === 'supabase') {
    await fetchPublicLockerFromApi(id);
  }
  lastClientPassSignature = '';
  updateClientViewIfActive(true);
  clientResult.hidden = false;
}

function buildClientPassSignature(locker) {
  return [
    locker.id,
    getEffectiveStatus(locker),
    locker.isCoach,
    locker.endTime || ''
  ].join('|');
}

function updateClientViewIfActive(forceRender = false) {
  if (!currentClientLocker || viewClient.hidden) return;

  const locker = lockers.find(l => l.id === currentClientLocker);
  if (!locker) return;

  const now = serverNow();
  const effStatus = getEffectiveStatus(locker, now);
  const signature = buildClientPassSignature(locker);
  const num = padLockerId(locker.id);

  if (!forceRender && signature === lastClientPassSignature) {
    updateClientPassTimersInPlace(locker, now);
    return;
  }

  lastClientPassSignature = signature;

  const coachPill = locker.isCoach
    ? `<span class="coach-pill">Coach</span>`
    : '';

  if (effStatus === 'available') {
    clientResult.innerHTML = `
      <article class="status-pass status-pass--available" aria-label="Estado del casillero ${num}">
        <div class="pass-head">
          <div class="pass-id-group">
            <span class="pass-kicker">Casillero</span>
            <div class="pass-number-row">
              <span class="pass-number">${num}</span>
              ${coachPill}
            </div>
          </div>
          <span class="status-pill status-pill--available">${ICONS.unlock}<span>Disponible</span></span>
        </div>
        <div class="pass-body">
          <div class="pass-available-msg">
            ${ICONS.info}
            <div>
              <h2 class="pass-available-title">Actualmente sin asignar</h2>
              <p class="pass-available-desc">${locker.isCoach
                ? 'Este casillero es exclusivo para Coach (tiempo ilimitado). Solicita su asignación en mostrador.'
                : 'Este casillero está disponible para préstamo estándar de 3 horas. Acude al mostrador para solicitarlo.'}</p>
            </div>
          </div>
        </div>
      </article>
    `;
    clientAnnounce.textContent = `Casillero ${num}: actualmente disponible sin asignar.`;
  } else if (effStatus === 'occupied') {
    const pct = getRemainingPercent(locker.endTime, now);
    const lowTimeClass = !locker.isCoach && (locker.endTime - now) < (15 * 60 * 1000)
      ? ' progress-native--low'
      : '';

    const timerSection = locker.isCoach
      ? `
        <div class="pass-timer-block">
          <div class="pass-timer-header">
            <span class="pass-timer-label">Vigencia del préstamo</span>
          </div>
          <div class="pass-timer-value pass-timer-value--coach">
            ${ICONS.infinity}
            <span>Tiempo ilimitado</span>
          </div>
        </div>
      `
      : `
        <div class="pass-timer-block">
          <div class="pass-timer-header">
            <span class="pass-timer-label">Tiempo restante</span>
            <span class="pass-timer-pct mono-num" data-client-pct>${pct}%</span>
          </div>
          <div class="pass-timer-value" data-client-timer>${formatTime(locker.endTime, now)}</div>
          <progress
            class="progress-native${lowTimeClass}"
            max="100"
            value="${pct}"
            aria-label="Porcentaje de tiempo restante de 3 horas"
            data-client-progress
          >${pct}%</progress>
        </div>
      `;

    clientResult.innerHTML = `
      <article class="status-pass status-pass--occupied" aria-label="Pase del casillero ${num}">
        <div class="pass-head">
          <div class="pass-id-group">
            <span class="pass-kicker">Tu casillero</span>
            <div class="pass-number-row">
              <span class="pass-number">${num}</span>
              ${coachPill}
            </div>
          </div>
          <span class="status-pill status-pill--occupied">${ICONS.clock}<span>Ocupado</span></span>
        </div>
        <div class="pass-body">
          <dl class="pass-meta">
            <div class="pass-meta-row">
              <dt>Modalidad</dt>
              <dd>${locker.isCoach ? 'Exclusivo Coach' : 'Préstamo estándar (3 h)'}</dd>
            </div>
            <div class="pass-meta-row">
              <dt>Privacidad</dt>
              <dd>Datos personales protegidos en mostrador</dd>
            </div>
          </dl>
          ${timerSection}
        </div>
      </article>
    `;
    clientAnnounce.textContent = locker.isCoach
      ? `Casillero ${num}, Coach, ocupado, tiempo ilimitado.`
      : `Casillero ${num}, ocupado, tiempo restante ${formatTime(locker.endTime, now)}.`;
  } else {
    clientResult.innerHTML = `
      <article class="status-pass status-pass--expired" aria-label="Alerta de casillero ${num} expirado">
        <div class="pass-head">
          <div class="pass-id-group">
            <span class="pass-kicker">Tu casillero</span>
            <div class="pass-number-row">
              <span class="pass-number">${num}</span>
              ${coachPill}
            </div>
          </div>
          <span class="status-pill status-pill--expired">${ICONS.alert}<span>Expirado</span></span>
        </div>
        <div class="pass-body">
          <div class="pass-expired-notice" role="alert">
            ${ICONS.alert}
            <div>
              <h2 class="pass-expired-title">Tiempo de préstamo expirado</h2>
              <p class="pass-expired-desc">Tu periodo de 3 horas ha concluido. Por favor desocupa el casillero y entrega la llave en el mostrador para liberarlo.</p>
            </div>
          </div>
        </div>
      </article>
    `;
    clientAnnounce.textContent = `Casillero ${num}: tiempo expirado. Por favor desocupa el casillero.`;
  }
}

function updateClientPassTimersInPlace(locker, now = serverNow()) {
  if (!locker || getEffectiveStatus(locker, now) !== 'occupied' || locker.isCoach || !locker.endTime) return;
  const timerEl = clientResult.querySelector('[data-client-timer]');
  const progressEl = clientResult.querySelector('[data-client-progress]');
  const pctEl = clientResult.querySelector('[data-client-pct]');

  const formatted = formatTime(locker.endTime, now);
  const pct = getRemainingPercent(locker.endTime, now);

  if (timerEl) timerEl.textContent = formatted;
  if (pctEl) pctEl.textContent = `${pct}%`;
  if (progressEl) {
    progressEl.value = pct;
    progressEl.textContent = `${pct}%`;
    const isLow = (locker.endTime - now) < (15 * 60 * 1000);
    progressEl.classList.toggle('progress-native--low', isLow);
  }
}

// --- Reloj Global (Read-only UI Tick — Never mutates shared DB from anonymous clocks) ---
setInterval(() => {
  let statusTransitioned = false;
  const now = serverNow();

  for (const locker of lockers) {
    if (locker.status === 'occupied' && !locker.isCoach && typeof locker.endTime === 'number') {
      const diff = locker.endTime - now;
      if (diff <= 0) {
        if (timerNodes.has(locker.id)) {
          statusTransitioned = true;
        }
        if (currentClientLocker === locker.id) {
          statusTransitioned = true;
        }
      } else if (isLoggedIn && !viewAdmin.hidden) {
        const timerEl = timerNodes.get(locker.id);
        if (timerEl) {
          timerEl.textContent = formatTime(locker.endTime, now);
        }
      }
    }
  }

  if (statusTransitioned) {
    renderGrid();
    updateClientViewIfActive(false);
  } else if (currentClientLocker && !viewClient.hidden) {
    const activeLocker = lockers.find(l => l.id === currentClientLocker);
    updateClientPassTimersInPlace(activeLocker, now);
  }
}, 1000);

// --- Event Listeners ---
document.querySelectorAll('[data-tab]').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab, true));
});

document.getElementById('btn-logout').addEventListener('click', logout);
document.getElementById('btn-back-client').addEventListener('click', () => switchTab('client', true));

document.getElementById('btn-step-dec').addEventListener('click', () => stepClientLocker(-1));
document.getElementById('btn-step-inc').addEventListener('click', () => stepClientLocker(1));

clientLockerInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    stepClientLocker(1);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    stepClientLocker(-1);
  }
});

clientLockerInput.addEventListener('input', () => {
  const digitsOnly = clientLockerInput.value.replace(/\D/g, '').slice(0, 2);
  if (clientLockerInput.value !== digitsOnly) {
    clientLockerInput.value = digitsOnly;
  }
  if (!clientInputError.hidden) {
    clearClientError();
  }
});

clientLookupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  checkClientLocker();
});

loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  login();
});

[loginUserInput, loginPassInput].forEach(input => {
  input.addEventListener('input', () => {
    if (!loginError.hidden) hideLoginError();
  });
});

togglePassBtn.addEventListener('click', () => {
  const showing = loginPassInput.type === 'text';
  loginPassInput.type = showing ? 'password' : 'text';
  togglePassBtn.setAttribute('aria-pressed', String(!showing));
  togglePassBtn.setAttribute('aria-label', showing ? 'Mostrar contraseña' : 'Ocultar contraseña');
  iconEyeShow.toggleAttribute('hidden', !showing);
  iconEyeHide.toggleAttribute('hidden', showing);
});

document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    activeFilter = btn.dataset.filter;
    syncFilterButtons();
    renderGrid();
  });
});

adminSearchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  searchQuery = adminSearchInput.value;
  btnClearSearch.hidden = searchQuery.length === 0;
  renderGrid();
});

adminSearchInput.addEventListener('input', () => {
  searchQuery = adminSearchInput.value;
  btnClearSearch.hidden = searchQuery.length === 0;
  renderGrid();
});

btnClearSearch.addEventListener('click', () => {
  adminSearchInput.value = '';
  searchQuery = '';
  btnClearSearch.hidden = true;
  renderGrid();
  adminSearchInput.focus();
});

document.getElementById('btn-reset-filters').addEventListener('click', () => {
  activeFilter = 'all';
  searchQuery = '';
  adminSearchInput.value = '';
  btnClearSearch.hidden = true;
  syncFilterButtons();
  renderGrid();
  adminSearchInput.focus();
});

lockersGrid.addEventListener('click', (e) => {
  const tile = e.target.closest('[data-locker-id]');
  if (!tile) return;
  const id = parseInt(tile.dataset.lockerId, 10);
  if (!Number.isNaN(id)) {
    handleLockerClick(id);
  }
});

document.querySelectorAll('[data-close-dialog]').forEach(btn => {
  btn.addEventListener('click', () => closeModal(btn.dataset.closeDialog));
});

[assignNombre, assignCuenta, assignCarrera, assignCorreo, assignTelefono].forEach(input => {
  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') === 'true') {
      input.setAttribute('aria-invalid', 'false');
      const errId = input.getAttribute('aria-describedby');
      if (errId) {
        const errEl = document.getElementById(errId);
        if (errEl) {
          errEl.hidden = true;
          errEl.textContent = '';
        }
      }
    }
    if (!assignError.hidden) {
      assignError.hidden = true;
    }
  });
});

assignForm.addEventListener('submit', (e) => {
  e.preventDefault();
  confirmAssign();
});

freeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  confirmFree();
});

function setNotifyFeedback(message) {
  notifyFeedback.textContent = message;
  notifyFeedback.hidden = false;
}

btnToggleContactEdit.addEventListener('click', () => {
  const willOpen = notifyContactForm.hidden;
  setContactEditOpen(willOpen);
  if (willOpen) {
    editCorreoInput.focus();
  }
});

notifyContactForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!isLoggedIn) return;
  const id = parseInt(freeIdInput.value, 10);
  const locker = lockers.find(l => l.id === id);
  if (!locker) return;

  const correo = sanitizeText(editCorreoInput.value, FIELD_LIMITS.correo);
  const telefonoRaw = sanitizeText(editTelefonoInput.value, FIELD_LIMITS.telefono);
  const normalizedPhone = normalizeMexicoPhone(telefonoRaw);
  const emailValid = !correo || isValidEmail(correo);

  if (!correo && !telefonoRaw) {
    setNotifyFeedback('Ingresa al menos un correo electrónico o un número telefónico de 10 dígitos.');
    editCorreoInput.focus();
    return;
  }
  if (correo && !emailValid) {
    setNotifyFeedback('Ingresa un correo electrónico válido (ej. alumno@my.unitec.edu.mx).');
    editCorreoInput.focus();
    return;
  }
  if (telefonoRaw && !normalizedPhone.valid) {
    setNotifyFeedback('Ingresa un número telefónico válido de al menos 10 dígitos.');
    editTelefonoInput.focus();
    return;
  }

  const updated = {
    ...locker,
    correo: correo || locker.correo,
    telefono: telefonoRaw ? normalizedPhone.display : locker.telefono
  };

  try {
    await persistLockerChange('contact', updated);
    Object.assign(locker, updated);
    renderFreeSummary(locker);
    updateNotifyControls(locker, false);
    setContactEditOpen(false);
    updateClientViewIfActive(false);
    setNotifyFeedback('Contacto guardado. Ya puedes enviar WhatsApp o correo.');
  } catch (err) {
    setNotifyFeedback(err.message || 'No se pudo actualizar el contacto.');
  }
});

btnNotifyWhatsapp.addEventListener('click', (e) => {
  if (btnNotifyWhatsapp.getAttribute('aria-disabled') === 'true') {
    e.preventDefault();
    setContactEditOpen(true);
    editTelefonoInput.focus();
    setNotifyFeedback('Agrega un número telefónico (+52) y presiona «Guardar contacto» para enviar WhatsApp.');
    return;
  }
  const target = btnNotifyWhatsapp.dataset.contactTarget || '+52';
  setNotifyFeedback(`Abriendo WhatsApp para ${target}…`);
});

btnNotifyEmail.addEventListener('click', (e) => {
  if (btnNotifyEmail.getAttribute('aria-disabled') === 'true') {
    e.preventDefault();
    setContactEditOpen(true);
    editCorreoInput.focus();
    setNotifyFeedback('Agrega un correo electrónico y presiona «Guardar contacto» para enviar el aviso.');
    return;
  }
  const target = btnNotifyEmail.dataset.contactTarget || 'el titular';
  setNotifyFeedback(`Abriendo app de correo para ${target}… Si no abre, usa «Abrir en Gmail» o «Abrir en Outlook».`);
});

btnCopyReminder.addEventListener('click', async () => {
  const msg = btnCopyReminder.dataset.message || '';
  if (!msg) return;
  try {
    await navigator.clipboard.writeText(msg);
    setNotifyFeedback('Mensaje copiado al portapapeles.');
  } catch {
    setNotifyFeedback('No se pudo copiar automáticamente; usa WhatsApp, Gmail u Outlook.');
  }
});

modalAssign.addEventListener('close', () => {
  modalAssign.returnValue = '';
  clearAssignValidation();
});

modalFree.addEventListener('close', () => {
  modalFree.returnValue = '';
});

setupDialogLightDismissFallback();

// --- Bootstrap ---
switchTab('client');
Promise.all([bootstrapRuntimeConfig(), restoreAdminSession()]);
