import crypto from 'node:crypto';

const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours

export function getCookieName(req) {
  const isProd = process.env.VERCEL_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https';
  return isProd ? '__Host-unitec_session' : 'unitec_session';
}

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify(payload));
}

export function assertSameOrigin(req) {
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin') {
    return false;
  }

  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin) {
    if (!host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  // Require at least one explicit same-origin signal (fail closed)
  return fetchSite === 'same-origin';
}

export function parseCookies(cookieHeader) {
  const out = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function signPayload(encodedPayload, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
}

export function createSessionToken(username, secret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: String(username),
    role: 'admin',
    iat: now,
    exp: now + SESSION_TTL_SECONDS
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string' || !secret || secret.length < 32) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = signPayload(encoded, secret);

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.sub !== 'string' || parsed.role !== 'admin') {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp <= now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getAuthenticatedAdmin(req) {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 32) return null;
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[getCookieName(req)];
  return verifySessionToken(token, secret);
}

export function buildSessionCookie(req, token, clear = false) {
  const name = getCookieName(req);
  const isSecure = name.startsWith('__Host-');
  const attrs = [
    `${name}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    clear ? 'Max-Age=0' : `Max-Age=${SESSION_TTL_SECONDS}`
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

/**
 * Verifies a password against a stored `scrypt$<saltHex>$<derivedHex>` hash
 * using constant-time comparison (OWASP A02/A07).
 */
export function verifyScryptPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]{32,}$/i.test(saltHex) || !/^[0-9a-f]{64,}$/i.test(hashHex)) return false;

  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const derived = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function parseJsonBody(req, maxBytes = 16384) {
  if (req.body !== undefined) {
    if (req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body)) {
      return Promise.resolve(req.body);
    }
    return Promise.reject(new Error('INVALID_JSON'));
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new Error('INVALID_JSON'));
        }
        resolve(parsed);
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function getClientIp(req) {
  const realIp = req.headers['x-real-ip'] || req.headers['x-vercel-forwarded-for'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function auditLog(event, details = {}) {
  console.info(JSON.stringify({
    ts: new Date().toISOString(),
    service: 'mi-casillero-unitec',
    event,
    ...details
  }));
}
