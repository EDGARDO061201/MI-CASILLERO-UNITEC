# SECURITY.md — Arquitectura de Seguridad, Auditoría SAST / OWASP Top 10 y Guía Cloudflare + Vercel

Este documento resume las 5 capas de seguridad aplicadas a **Mi Casillero UNITEC**, el reporte de auditoría estática (**SAST**) frente al **OWASP Top 10:2021**, y la guía paso a paso para activar variables de entorno en Vercel, RLS en Supabase y protección perimetral en Cloudflare / Vercel WAF.

---

## 1. Matriz de Auditoría SAST — OWASP Top 10:2021 (Antes vs. Después)

| Categoría OWASP Top 10:2021 | Estado Inicial | Estado Actual | Arreglo implementado |
| :--- | :--- | :--- | :--- |
| **A01 Broken Access Control** | **CRÍTICO** | **MITIGADO** | Se eliminaron exportaciones globales `window.*`, se protegieron mutaciones admin en `app.js` y `/api/lockers.js` con sesión firmada `HttpOnly`, se ocultó PII (`correo`, `telefono`, `cuenta`, `nombre`) de la consulta pública de alumnos y se creó `supabase/schema.sql` con **RLS** por fila (`auth.uid() = holder_user_id` / `is_admin()`). |
| **A02 Cryptographic Failures** | **CRÍTICO** | **MITIGADO** | Se eliminaron las 8 contraseñas en ASCII reversible de `index.html` y la comparación en texto plano de `api.php`. `/api/auth.js` verifica hashes `scrypt` con `crypto.timingSafeEqual` y emite cookies firmadas HMAC-SHA256 (`__Host-unitec_session`, `HttpOnly`, `Secure`, `SameSite=Strict`) + cabecera **HSTS** (`preload`). |
| **A03 Injection** | **MEDIO** | **MITIGADO** | Se endureció la validación de correo (`STRICT_EMAIL_REGEX` sin `?`, `&`, `,`, `#`, `%`, `/`) para eliminar inyección de parámetros en `mailto:`, se usan nodos DOM seguros (`textContent`) en resúmenes/toasts y RPCs/PostgREST parametrizados en Supabase. |
| **A04 Insecure Design** | **ALTO** | **MITIGADO** | Se eliminó la escritura anónima de `'expired'` desde relojes de clientes hacia la BD; `/api/lockers.js` calcula vencimientos con reloj del servidor y exige `status=eq.available` al asignar (evita sobrescrituras); se añadieron límites `maxlength` en HTML, cliente y servidor + rate-limiting (5 intentos / 15 min) en `/api/auth.js`. |
| **A05 Security Misconfiguration** | **ALTO** | **MITIGADO** | Se eliminaron `api.php` y `conexion.php` (tenían usuario MySQL `root` sin contraseña); se extrajo `app.js` y se sustituyó `style="width:..."` por `<progress>` nativo para aplicar **CSP estricto sin `'unsafe-inline'`** en `vercel.json` y `_headers`, junto con HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` y `Permissions-Policy`. |
| **A06 Vulnerable & Outdated Components** | **MEDIO** | **MEJORADO** | Se actualizó la importación opcional de Firebase SDK de `10.12.2` a `11.6.0` (y con Supabase activo no se carga ningún SDK de terceros en el navegador). |
| **A07 Identification & Authentication Failures** | **CRÍTICO** | **MITIGADO** | Autenticación server-side en `/api/auth.js` con `scrypt`, comparación en tiempo constante (incluyendo hash dummy contra enumeración de usuarios), bloqueo temporal `429` y rotación obligatoria de contraseñas. |
| **A08 Software & Data Integrity Failures** | **ALTO** | **MITIGADO** | Mutaciones y cálculos de expiración controlados del lado servidor en `/api/lockers.js` + reglas estrictas en `supabase/schema.sql` y `database.rules.json`. |
| **A09 Security Logging & Monitoring** | **MEDIO** | **MITIGADO** | Logging estructurado JSON (`auditLog`) en `/api/auth.js` y `/api/lockers.js` + tabla append-only `public.audit_logs` en Supabase para logins fallidos/exitosos, asignaciones, ediciones de contacto y liberaciones. |
| **A10 Server-Side Request Forgery (SSRF)** | **APROBADO** | **APROBADO** | `/api/lockers.js` únicamente realiza peticiones hacia `SUPABASE_URL` definida en variables de entorno del servidor (nunca hacia URLs proporcionadas por el cliente). |

> **Acción urgente de rotación de contraseñas:** las 8 contraseñas anteriores (`admin123`, `pass123`, y las de personal que aparecían en el historial Git) deben considerarse comprometidas. Crea contraseñas nuevas y únicas al generar los hashes `scrypt` para `ADMIN_USERS`.

---

## 2. Configurar Variables de Entorno en Vercel (Cero secretos en el navegador)

Entra a **Vercel Dashboard → Tu Proyecto → Settings → Environment Variables** y agrega las siguientes variables marcadas como **Secret** (en *Production* y *Preview*):

### Paso A — Autenticación del Panel Administrador (obligatorio)
1. Genera `SESSION_SECRET` (en tu terminal):
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
2. Genera el hash `scrypt` para cada administrador (reemplaza la contraseña por una fuerte y única):
   ```bash
   node -e "const c=require('crypto'),s=c.randomBytes(16).toString('hex'),h=c.scryptSync(process.argv[1],Buffer.from(s,'hex'),32,{N:16384,r:8,p:1}).toString('hex');console.log('scrypt$'+s+'$'+h)" "TuContrasenaFuerte2026!"
   ```
3. Guarda `ADMIN_USERS` en Vercel como JSON válido:
   ```json
   {"Edgardo Lara":"scrypt$<salt>$<hash>","admin":"scrypt$<salt>$<hash>"}
   ```

### Paso B — Base de datos con RLS en Supabase (recomendado)
1. Crea un proyecto en [Supabase](https://supabase.com) y abre **SQL Editor**.
2. Ejecuta completo el archivo [`supabase/schema.sql`](./supabase/schema.sql). Esto crea:
   - Tablas `profiles`, `lockers` (con los 40 casilleros sembrados, `1–5` Coach) y `audit_logs`.
   - **Row-Level Security (RLS)** habilitado en todas las tablas (`auth.uid() = holder_user_id` para alumnos y `public.is_admin()` para administradores).
   - Funciones RPC públicas `get_locker_public_status` y `list_lockers_public_status` que devuelven solo estado y vigencia, **sin exponer PII**.
3. En Vercel, agrega las variables (tipo **Secret**):
   - `SUPABASE_URL` (`https://<tu-proyecto>.supabase.co`)
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (solo vive en el servidor `/api/lockers.js`, nunca en el navegador)
4. Haz un **Redeploy** en Vercel. El sistema detectará automáticamente `provider: "supabase"`.

*(Si temporalmente prefieres seguir usando Firebase antes de migrar a Supabase, configura las variables `FIREBASE_*` indicadas en `.env.example` y despliega las reglas endurecidas de `database.rules.json` en tu consola de Firebase.)*

---

## 3. Cabeceras de Seguridad Activas (`vercel.json` y `_headers`)

Ya quedaron configuradas automáticamente en [`vercel.json`](./vercel.json) (y espejo en [`_headers`](./_headers) para Cloudflare Pages):

- **CSP (`Content-Security-Policy`)** sin `'unsafe-inline'` ni scripts de terceros:
  - `default-src 'self'`
  - `script-src 'self'`
  - `style-src 'self' https://fonts.googleapis.com`
  - `font-src 'self' https://fonts.gstatic.com`
  - `img-src 'self' data:`
  - `connect-src 'self'`
  - `frame-ancestors 'none'` · `object-src 'none'` · `base-uri 'self'` · `form-action 'self'` · `upgrade-insecure-requests`
- **HSTS (`Strict-Transport-Security`)**: `max-age=63072000; includeSubDomains; preload`
- **`X-Frame-Options: DENY`** · **`X-Content-Type-Options: nosniff`** · **`Referrer-Policy: strict-origin-when-cross-origin`** · **`Permissions-Policy`**
- **`Cache-Control: no-store, max-age=0`** en `/api/*`

---

## 4. Protección WAF y Bots Hoy (en `.vercel.app`) y con Dominio Propio en Cloudflare

### Hoy mismo en Vercel (sin dominio propio todavía)
1. En **Vercel Dashboard → Tu Proyecto → Firewall**:
   - Activa **Attack Challenge Mode** si detectas picos anómalos de tráfico.
   - Crea una regla de **Rate Limiting** sobre `/api/auth` (`POST`): máximo **5 solicitudes por minuto por IP** → acción `Deny` o `Challenge`.
   - Mantén activa la mitigación DDoS automática de Vercel (incluida en todos los planes).

### Cuando conectes un dominio propio detrás de Cloudflare
1. **Servidores de nombres (DNS)**:
   - Agrega tu dominio en Cloudflare y cambia los *Nameservers* en tu registrador a los asignados por Cloudflare.
   - Crea el registro DNS apuntando a Vercel (`CNAME` hacia `cname.vercel-dns.com` o `A` hacia `76.76.21.21`) con la nube naranja (**Proxied**) activada.
2. **HTTPS obligatorio y HSTS**:
   - En **SSL/TLS → Overview**: selecciona **Full (Strict)** (nunca *Flexible*).
   - En **SSL/TLS → Edge Certificates**: activa **Always Use HTTPS**, **Automatic HTTPS Rewrites**, **Minimum TLS Version: 1.2** y **HSTS** (2 años + `includeSubDomains` + `preload`).
3. **WAF (Cortafuegos Web)**:
   - En **Security → WAF → Managed rules**: activa **Cloudflare Managed Ruleset** y **Cloudflare OWASP Core Ruleset**.
   - En **Security → WAF → Rate limiting rules**: crea una regla para `URI Path equals /api/auth` y `Method equals POST` (límite **5 req / 1 min** por IP → **Block / Managed Challenge**).
4. **Protección contra Bots**:
   - En **Security → Bots**: activa **Bot Fight Mode** (plan gratuito) o **Super Bot Fight Mode** (Pro).
   - Opcional recomendado para el login: activa **Cloudflare Turnstile** (CAPTCHA invisible gratuito) en el formulario de `#login-form` verificando el token en `/api/auth.js` con `TURNSTILE_SECRET_KEY` en variables de entorno.
