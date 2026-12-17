import {
  assertSameOrigin,
  auditLog,
  getAuthenticatedAdmin,
  getClientIp,
  parseJsonBody,
  sendJson
} from './_lib/session.js';

const TOTAL_LOCKERS = 40;
const LOAN_DURATION_MS = 3 * 60 * 60 * 1000;
const STRICT_EMAIL_REGEX = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  if (!url || !serviceKey) return null;
  return { url, serviceKey, anonKey };
}

async function supabaseFetch(cfg, path, { method = 'GET', key = cfg.serviceKey, body, headers = {} } = {}) {
  const res = await fetch(`${cfg.url}${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data };
}

function normalizePhone(rawPhone) {
  const digits = String(rawPhone ?? '').replace(/\D/g, '');
  let local = digits;
  if (digits.length === 13 && digits.startsWith('521')) local = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith('52')) local = digits.slice(2);
  const valid = local.length >= 10 && local.length <= 12;
  const display = local.length === 10
    ? `+52 ${local.slice(0, 2)} ${local.slice(2, 6)} ${local.slice(6)}`
    : local
      ? `+52 ${local}`
      : '';
  return { valid, display };
}

function mapRowToLocker(row) {
  const isCoach = Boolean(row.is_coach);
  let endTime = null;
  if (row.status === 'occupied') {
    endTime = isCoach ? 'infinity' : (row.end_time ? Date.parse(row.end_time) : null);
  }
  return {
    id: Number(row.id),
    isCoach,
    status: row.status,
    endTime,
    nombre: row.nombre ?? null,
    cuenta: row.cuenta ?? null,
    carrera: row.carrera ?? null,
    correo: row.correo ?? null,
    telefono: row.telefono ?? null
  };
}

async function writeAuditRow(cfg, { actor, action, lockerId, ip, metadata = {} }) {
  try {
    await supabaseFetch(cfg, '/rest/v1/audit_logs', {
      method: 'POST',
      body: {
        actor,
        action,
        locker_id: lockerId,
        ip_address: ip,
        metadata
      }
    });
  } catch {
    // Fallback to stdout structured log
  }
  auditLog(action, { actor, lockerId, ip });
}

export default async function handler(req, res) {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return sendJson(res, 503, {
      error: 'Configura SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en las variables de entorno de Vercel.'
    });
  }

  const now = Date.now();
  const ip = getClientIp(req);

  // --- GET: Public non-PII single locker lookup OR authenticated admin full list ---
  if (req.method === 'GET') {
    const queryId = req.query?.id;
    if (queryId !== undefined) {
      const rawId = String(queryId).trim();
      const lockerId = /^\d{1,2}$/.test(rawId) ? Number.parseInt(rawId, 10) : NaN;
      if (!Number.isInteger(lockerId) || lockerId < 1 || lockerId > TOTAL_LOCKERS) {
        return sendJson(res, 400, { error: 'Número de casillero inválido (1-40).' });
      }
      // Strictly non-PII public RPC/view (respects RLS; never exposes email/phone/account)
      const publicKey = cfg.anonKey || cfg.serviceKey;
      const result = await supabaseFetch(cfg, '/rest/v1/rpc/get_locker_public_status', {
        method: 'POST',
        key: publicKey,
        body: { p_locker_id: lockerId }
      });
      if (!result.ok) {
        return sendJson(res, 502, { error: 'No se pudo consultar el estado del casillero.' });
      }
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!row) {
        return sendJson(res, 404, { error: 'Casillero no encontrado.' });
      }
      return sendJson(res, 200, {
        serverTime: now,
        locker: mapRowToLocker(row)
      });
    }

    const session = getAuthenticatedAdmin(req);
    if (!session) {
      // Unauthenticated requests only receive non-PII public status
      const publicKey = cfg.anonKey || cfg.serviceKey;
      const result = await supabaseFetch(cfg, '/rest/v1/rpc/list_lockers_public_status', {
        method: 'POST',
        key: publicKey,
        body: {}
      });
      if (!result.ok) {
        return sendJson(res, 502, { error: 'No se pudo consultar la lista pública de casilleros.' });
      }
      const rows = Array.isArray(result.data) ? result.data : [];
      return sendJson(res, 200, {
        serverTime: now,
        lockers: rows.map(mapRowToLocker)
      });
    }

    const result = await supabaseFetch(cfg, '/rest/v1/lockers?select=*&order=id.asc');
    if (!result.ok) {
      return sendJson(res, 502, { error: 'No se pudo cargar el panel de casilleros.' });
    }
    const rows = Array.isArray(result.data) ? result.data : [];
    return sendJson(res, 200, {
      serverTime: now,
      lockers: rows.map(mapRowToLocker)
    });
  }

  // --- All mutating operations require valid HttpOnly admin session + same-origin ---
  if (!assertSameOrigin(req)) {
    return sendJson(res, 403, { error: 'Origen no autorizado.' });
  }

  const session = getAuthenticatedAdmin(req);
  if (!session) {
    return sendJson(res, 401, { error: 'Sesión de administrador requerida.' });
  }

  let body;
  try {
    body = await parseJsonBody(req, 8192);
  } catch (err) {
    return sendJson(res, err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: 'Cuerpo JSON inválido.' });
  }

  const rawBodyId = String(body.id ?? '').trim();
  const lockerId = /^\d{1,2}$/.test(rawBodyId) ? Number.parseInt(rawBodyId, 10) : NaN;
  if (!Number.isInteger(lockerId) || lockerId < 1 || lockerId > TOTAL_LOCKERS) {
    return sendJson(res, 400, { error: 'Número de casillero inválido (1-40).' });
  }

  // --- POST: Assign available locker (server-authoritative clock + occupancy guard) ---
  if (req.method === 'POST') {
    const nombre = String(body.nombre ?? '').trim().slice(0, 100);
    const cuenta = String(body.cuenta ?? '').trim().slice(0, 20);
    const carrera = String(body.carrera ?? '').trim().slice(0, 80);
    const correo = String(body.correo ?? '').trim().slice(0, 120);
    const phone = normalizePhone(body.telefono);

    if (!nombre || !cuenta || !carrera || !STRICT_EMAIL_REGEX.test(correo) || !phone.valid) {
      return sendJson(res, 400, { error: 'Datos del alumno incompletos o inválidos.' });
    }

    const isCoach = lockerId <= 5;
    const endTimeIso = isCoach ? null : new Date(now + LOAN_DURATION_MS).toISOString();

    const update = await supabaseFetch(
      cfg,
      `/rest/v1/lockers?id=eq.${lockerId}&status=eq.available`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: {
          status: 'occupied',
          end_time: endTimeIso,
          nombre,
          cuenta,
          carrera,
          correo,
          telefono: phone.display,
          assigned_by: session.sub,
          updated_at: new Date(now).toISOString()
        }
      }
    );

    if (!update.ok) {
      return sendJson(res, 502, { error: 'No se pudo asignar el casillero en Supabase.' });
    }
    const updatedRow = Array.isArray(update.data) ? update.data[0] : null;
    if (!updatedRow) {
      return sendJson(res, 409, { error: 'El casillero ya se encuentra ocupado.' });
    }

    await writeAuditRow(cfg, {
      actor: session.sub,
      action: 'locker_assigned',
      lockerId,
      ip,
      metadata: { isCoach }
    });

    return sendJson(res, 200, { serverTime: now, locker: mapRowToLocker(updatedRow) });
  }

  // --- PATCH: Update contact info (correo / telefono) on occupied/expired locker ---
  if (req.method === 'PATCH') {
    const patchBody = { updated_at: new Date(now).toISOString() };
    let hasContactField = false;
    if (body.correo) {
      const correo = String(body.correo).trim().slice(0, 120);
      if (!STRICT_EMAIL_REGEX.test(correo)) {
        return sendJson(res, 400, { error: 'Correo electrónico inválido.' });
      }
      patchBody.correo = correo;
      hasContactField = true;
    }
    if (body.telefono) {
      const phone = normalizePhone(body.telefono);
      if (!phone.valid) {
        return sendJson(res, 400, { error: 'Número telefónico inválido.' });
      }
      patchBody.telefono = phone.display;
      hasContactField = true;
    }

    if (!hasContactField) {
      return sendJson(res, 400, { error: 'Proporciona al menos correo o teléfono para actualizar.' });
    }

    const update = await supabaseFetch(
      cfg,
      `/rest/v1/lockers?id=eq.${lockerId}&status=neq.available`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: patchBody
      }
    );

    if (!update.ok || !Array.isArray(update.data) || !update.data[0]) {
      return sendJson(res, 400, { error: 'No se pudo actualizar el contacto del casillero.' });
    }

    await writeAuditRow(cfg, {
      actor: session.sub,
      action: 'locker_contact_updated',
      lockerId,
      ip
    });

    return sendJson(res, 200, { serverTime: now, locker: mapRowToLocker(update.data[0]) });
  }

  // --- DELETE: Free locker and wipe holder PII ---
  if (req.method === 'DELETE') {
    const update = await supabaseFetch(
      cfg,
      `/rest/v1/lockers?id=eq.${lockerId}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: {
          status: 'available',
          end_time: null,
          nombre: null,
          cuenta: null,
          carrera: null,
          correo: null,
          telefono: null,
          holder_user_id: null,
          assigned_by: null,
          updated_at: new Date(now).toISOString()
        }
      }
    );

    if (!update.ok || !Array.isArray(update.data) || !update.data[0]) {
      return sendJson(res, 502, { error: 'No se pudo liberar el casillero.' });
    }

    await writeAuditRow(cfg, {
      actor: session.sub,
      action: 'locker_freed',
      lockerId,
      ip
    });

    return sendJson(res, 200, { serverTime: now, locker: mapRowToLocker(update.data[0]) });
  }

  return sendJson(res, 405, { error: 'Método no permitido.' }, { Allow: 'GET, POST, PATCH, DELETE' });
}
