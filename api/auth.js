import {
  assertSameOrigin,
  auditLog,
  buildSessionCookie,
  createSessionToken,
  getAuthenticatedAdmin,
  getClientIp,
  parseJsonBody,
  sendJson,
  verifyScryptPassword
} from './_lib/session.js';

const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_MAX_FAILURES_PER_USER = 5;
const RATE_MAX_FAILURES_PER_IP = 15;
const MAX_BUCKET_ENTRIES = 1000;
const failureBuckets = new Map();

// Dummy valid scrypt hash used to equalize timing when a username does not exist
const DUMMY_SCRYPT_HASH =
  'scrypt$00112233445566778899aabbccddeeff$0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function pruneExpiredBuckets(now) {
  if (failureBuckets.size < MAX_BUCKET_ENTRIES) return;
  for (const [k, v] of failureBuckets.entries()) {
    if (now > v.resetAt) failureBuckets.delete(k);
  }
  if (failureBuckets.size >= MAX_BUCKET_ENTRIES) {
    const oldestKey = failureBuckets.keys().next().value;
    if (oldestKey !== undefined) failureBuckets.delete(oldestKey);
  }
}

function checkBucket(key, limit, now) {
  const entry = failureBuckets.get(key);
  if (!entry) return { blocked: false, retryAfterSec: 0 };
  if (now > entry.resetAt) {
    failureBuckets.delete(key);
    return { blocked: false, retryAfterSec: 0 };
  }
  if (entry.count >= limit) {
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function checkRateLimit(ip, username) {
  const now = Date.now();
  const userKey = `user::${String(username || '').toLowerCase().slice(0, 64)}`;
  const ipKey = `ip::${ip}`;
  const u = checkBucket(userKey, RATE_MAX_FAILURES_PER_USER, now);
  if (u.blocked) return u;
  return checkBucket(ipKey, RATE_MAX_FAILURES_PER_IP, now);
}

function recordFailure(ip, username) {
  const now = Date.now();
  pruneExpiredBuckets(now);
  for (const key of [`user::${String(username || '').toLowerCase().slice(0, 64)}`, `ip::${ip}`]) {
    const existing = failureBuckets.get(key);
    if (!existing || now > existing.resetAt) {
      failureBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    } else {
      existing.count += 1;
    }
  }
}

function clearUserFailures(username) {
  failureBuckets.delete(`user::${String(username || '').toLowerCase().slice(0, 64)}`);
}

function loadAdminUsersFromEnv() {
  const raw = process.env.ADMIN_USERS;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const session = getAuthenticatedAdmin(req);
    if (!session) {
      return sendJson(res, 200, { authenticated: false, username: null });
    }
    return sendJson(res, 200, { authenticated: true, username: session.sub });
  }

  if (req.method === 'DELETE') {
    if (!assertSameOrigin(req)) {
      return sendJson(res, 403, { error: 'Origen no autorizado.' });
    }
    const session = getAuthenticatedAdmin(req);
    if (session) {
      auditLog('admin_logout', { actor: session.sub, ip: getClientIp(req) });
    }
    return sendJson(
      res,
      200,
      { authenticated: false },
      { 'Set-Cookie': buildSessionCookie(req, '', true) }
    );
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Método no permitido.' }, { Allow: 'GET, POST, DELETE' });
  }

  if (!assertSameOrigin(req)) {
    return sendJson(res, 403, { error: 'Origen no autorizado.' });
  }

  const secret = process.env.SESSION_SECRET || '';
  const adminUsers = loadAdminUsersFromEnv();
  if (secret.length < 32 || !adminUsers) {
    return sendJson(res, 503, {
      error: 'Configura SESSION_SECRET (≥32 caracteres) y ADMIN_USERS (hashes scrypt) en las variables de entorno de Vercel.'
    });
  }

  let body;
  try {
    body = await parseJsonBody(req, 4096);
  } catch (err) {
    return sendJson(res, err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'Solicitud inválida.' });
  }

  const username = typeof body.username === 'string' ? body.username.trim().slice(0, 64) : '';
  const password = typeof body.password === 'string' ? body.password.trim().slice(0, 128) : '';

  if (!username || !password) {
    return sendJson(res, 400, { error: 'Ingresa tu usuario y contraseña.' });
  }

  const ip = getClientIp(req);
  const rate = checkRateLimit(ip, username);
  if (rate.blocked) {
    auditLog('admin_login_rate_limited', { username, ip });
    return sendJson(
      res,
      429,
      { error: 'Demasiados intentos fallidos. Espera 15 minutos antes de intentar de nuevo.' },
      { 'Retry-After': String(rate.retryAfterSec) }
    );
  }

  const normalizeUser = (u) =>
    String(u).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  const normalizedInput = normalizeUser(username);
  let matchedUser = null;
  let storedHash = null;
  for (const [key, value] of Object.entries(adminUsers)) {
    if (normalizeUser(key) === normalizedInput) {
      matchedUser = key;
      storedHash = value;
      break;
    }
  }

  // Constant-time check even when user does not exist
  const isValid = storedHash
    ? verifyScryptPassword(password, storedHash)
    : (verifyScryptPassword(password, DUMMY_SCRYPT_HASH), false);

  if (!isValid) {
    recordFailure(ip, username);
    auditLog('admin_login_failed', { username, ip });
    return sendJson(res, 401, { error: 'Usuario o contraseña incorrectos. Verifica tus credenciales.' });
  }

  const canonicalUser = matchedUser || username;
  clearUserFailures(username);
  const token = createSessionToken(canonicalUser, secret);
  auditLog('admin_login_success', { actor: canonicalUser, ip });

  return sendJson(
    res,
    200,
    { authenticated: true, username: canonicalUser },
    { 'Set-Cookie': buildSessionCookie(req, token, false) }
  );
}
