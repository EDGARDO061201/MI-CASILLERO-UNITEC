import { sendJson } from './_lib/session.js';

/**
 * GET /api/config
 * Returns strictly non-secret provider readiness derived from Vercel Environment Variables.
 * Zero secrets, tokens, or third-party SDK keys are ever exposed to the browser.
 */
export default function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Método no permitido.' }, { Allow: 'GET' });
  }

  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return sendJson(res, 200, { provider: 'supabase' });
  }

  return sendJson(res, 200, { provider: 'local' });
}
