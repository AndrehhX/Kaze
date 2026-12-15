import { createServer as createHttpServer } from "node:http";
import { appendFile, mkdir, readFile, stat } from "node:fs/promises";
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";

const scrypt = promisify(scryptCallback);
const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = path.join(APP_DIR, "index.html");
const LOGIN_PATH = path.join(APP_DIR, "login.html");
const MAX_BODY_BYTES = 16 * 1024;
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const failedLogins = new Map();

const workflowPolicies = Object.freeze({
  "build-web.yml": {
    inputs: new Set(["deploy"]),
    production: true,
  },
  "build-apk.yml": {
    inputs: new Set(["notes", "required", "deploy"]),
    production: true,
  },
});

function envConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const secret = env.ORUNEI_SESSION_SECRET || "";
  const passwordHash = env.ORUNEI_ADMIN_PASSWORD_HASH || "";
  const username = env.ORUNEI_ADMIN_USERNAME || "";
  if (production && (!secret || Buffer.byteLength(secret) < 32 || !passwordHash || !username)) {
    throw new Error("Falta configurar la autenticación de producción.");
  }
  if (!production && env.ORUNEI_DEV_AUTH !== "1" && (!secret || !passwordHash || !username)) {
    throw new Error("Configura ORUNEI_DEV_AUTH=1 solo para desarrollo local, o define credenciales de prueba.");
  }
  return {
    production,
    secret: secret || "local-development-only-secret-change-me",
    passwordHash,
    username,
    githubToken: env.ORUNEI_GITHUB_TOKEN || "",
    githubRepository: env.ORUNEI_GITHUB_REPOSITORY || "AndrehhX/Kaze",
    deploymentReady: env.ORUNEI_DEPLOYMENT_TARGET === "azure-private",
    cloudflareToken: env.CLOUDFLARE_API_TOKEN || "",
    cloudflareZoneId: env.CLOUDFLARE_ZONE_ID || "",
    cloudflareAccountId: env.CLOUDFLARE_ACCOUNT_ID || "",
    cloudflareWorkerName: env.CLOUDFLARE_WORKER_NAME || "orunei-stream",
    dataDir: env.ORUNEI_DATA_DIR || path.join(APP_DIR, ".local-data"),
    origin: env.ORUNEI_CONSOLE_ORIGIN || "",
  };
}

function json(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    ...headers,
  });
  res.end(body);
}

function cookieMap(header = "") {
  return Object.fromEntries(header.split(";").map((part) => {
    const index = part.indexOf("=");
    if (index < 0) return ["", ""];
    return [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }).filter(([key]) => key));
}

function sign(value, secret) {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function createSession(username, secret, now = Date.now()) {
  const payload = {
    sub: username,
    exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS,
    csrf: randomBytes(24).toString("base64url"),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: `${body}.${sign(body, secret)}`, payload };
}

function verifySession(token, secret, now = Date.now()) {
  if (!token || token.length > 2048) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra) return null;
  const expected = Buffer.from(sign(body, secret));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.sub || !payload.csrf || !Number.isFinite(payload.exp) || payload.exp <= Math.floor(now / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function passwordMatches(password, encodedHash) {
  if (typeof password !== "string" || password.length < 1 || password.length > 1024) return false;
  const [scheme, salt, digest] = encodedHash.split("$");
  if (scheme !== "scrypt" || !salt || !digest) return false;
  let expected;
  try {
    expected = Buffer.from(digest, "base64url");
    if (expected.length !== 64) return false;
    const actual = await scrypt(password, Buffer.from(salt, "base64url"), 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function hashAdminPassword(password, salt = randomBytes(16)) {
  if (typeof password !== "string" || password.length < 16 || password.length > 1024) {
    throw new Error("La contraseña debe tener al menos 16 caracteres.");
  }
  const digest = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${Buffer.from(salt).toString("base64url")}$${digest.toString("base64url")}`;
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Cuerpo demasiado grande."), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("JSON inválido."), { status: 400 });
  }
}

function originAllowed(req, config) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (config.origin) return origin === config.origin;
  try {
    const parsed = new URL(origin);
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function clientKey(req) {
  // The app is designed to listen on loopback behind Cloudflare Tunnel.
  // Trust this header only after that private-origin deployment is in place.
  return String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "unknown").slice(0, 64);
}

function isLoginBlocked(key, now = Date.now()) {
  const entry = failedLogins.get(key);
  if (!entry) return false;
  if (entry.until <= now) {
    failedLogins.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(key, now = Date.now()) {
  if (failedLogins.size >= 10_000 && !failedLogins.has(key)) {
    for (const [candidate, entry] of failedLogins) {
      if (entry.until <= now) failedLogins.delete(candidate);
      if (failedLogins.size < 10_000) break;
    }
    if (failedLogins.size >= 10_000) failedLogins.delete(failedLogins.keys().next().value);
  }
  const prior = failedLogins.get(key);
  if (!prior || prior.until <= now) {
    failedLogins.set(key, { count: 1, until: now + LOGIN_WINDOW_MS });
  } else {
    prior.count += 1;
  }
}

function clearLoginFailures(key) {
  failedLogins.delete(key);
}

function sessionCookie(token, production) {
  return `orunei_console_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}${production ? "; Secure" : ""}`;
}

function clearSessionCookie(production) {
  return `orunei_console_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${production ? "; Secure" : ""}`;
}

async function audit(config, entry) {
  await mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  const pathName = path.join(config.dataDir, "audit.jsonl");
  await appendFile(pathName, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
}

async function githubRequest(config, pathname, init = {}, fetchImpl = fetch) {
  if (!config.githubToken) throw Object.assign(new Error("GitHub aún no está conectado."), { status: 503, code: "not_configured" });
  const response = await fetchImpl(`https://api.github.com${pathname}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${config.githubToken}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "Orunei-Console",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok && response.status !== 204) {
    const error = Object.assign(new Error("GitHub no pudo completar la solicitud."), { status: 502, providerStatus: response.status });
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

async function cloudflareAnalytics(config, days, now, fetchImpl) {
  if (!config.cloudflareToken || !config.cloudflareZoneId) {
    throw Object.assign(new Error("Cloudflare Analytics no está configurado en el servidor."), { status: 503, code: "not_configured" });
  }
  const end = new Date(now());
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  const query = "query OruneiZoneAnalytics($zoneTag: string, $start: Time, $end: Time){viewer{zones(filter:{zoneTag:$zoneTag}){httpRequestsAdaptiveGroups(limit:1000,filter:{datetime_geq:$start,datetime_lt:$end}){count sum{edgeResponseBytes,visits} dimensions{datetimeHour}}}}}";
  const response = await fetchImpl("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${config.cloudflareToken}`, accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { zoneTag: config.cloudflareZoneId, start: start.toISOString(), end: end.toISOString() } }),
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.errors?.length) {
    const error = Object.assign(new Error("Cloudflare Analytics no pudo devolver las métricas."), { status: 502, code: "provider_error" });
    throw error;
  }
  const buckets = result.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups;
  if (!Array.isArray(buckets)) throw Object.assign(new Error("Cloudflare devolvió una respuesta inesperada."), { status: 502, code: "provider_error" });
  return {
    periodDays: days,
    start: start.toISOString(),
    end: end.toISOString(),
    requests: buckets.reduce((sum, bucket) => sum + (Number(bucket.count) || 0), 0),
    visits: buckets.reduce((sum, bucket) => sum + (Number(bucket.sum?.visits) || 0), 0),
    edgeBytes: buckets.reduce((sum, bucket) => sum + (Number(bucket.sum?.edgeResponseBytes) || 0), 0),
    series: buckets.map((bucket) => ({ hour: bucket.dimensions?.datetimeHour || null, requests: Number(bucket.count) || 0 })),
    updatedAt: end.toISOString(),
    source: "Cloudflare GraphQL Analytics",
  };
}

async function cloudflareWorkerAnalytics(config, hours, now, fetchImpl) {
  if (!config.cloudflareToken || !config.cloudflareAccountId) {
    throw Object.assign(new Error("Cloudflare Workers Analytics no está configurado en el servidor."), { status: 503, code: "not_configured" });
  }
  const end = new Date(now());
  const start = new Date(end.getTime() - hours * 60 * 60 * 1000);
  const query = "query OruneiWorkerAnalytics($accountTag: string, $start: string, $end: string, $scriptName: string){viewer{accounts(filter:{accountTag:$accountTag}){workersInvocationsAdaptive(limit:100,filter:{scriptName:$scriptName,datetime_geq:$start,datetime_leq:$end}){sum{requests,errors,subrequests} quantiles{cpuTimeP50,cpuTimeP99} dimensions{scriptName}}}}}";
  const response = await fetchImpl("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${config.cloudflareToken}`, accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { accountTag: config.cloudflareAccountId, start: start.toISOString(), end: end.toISOString(), scriptName: config.cloudflareWorkerName } }),
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.errors?.length) {
    throw Object.assign(new Error("Cloudflare Workers Analytics no pudo devolver las métricas."), { status: 502, code: "provider_error" });
  }
  const buckets = result.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!Array.isArray(buckets)) throw Object.assign(new Error("Cloudflare devolvió una respuesta inesperada."), { status: 502, code: "provider_error" });
  return {
    worker: config.cloudflareWorkerName,
    periodHours: hours,
    start: start.toISOString(),
    end: end.toISOString(),
    requests: buckets.reduce((sum, bucket) => sum + (Number(bucket.sum?.requests) || 0), 0),
    errors: buckets.reduce((sum, bucket) => sum + (Number(bucket.sum?.errors) || 0), 0),
    subrequests: buckets.reduce((sum, bucket) => sum + (Number(bucket.sum?.subrequests) || 0), 0),
    series: buckets.map((bucket) => ({ time: bucket.dimensions?.datetime || null, status: bucket.dimensions?.status || null, requests: Number(bucket.sum?.requests) || 0, errors: Number(bucket.sum?.errors) || 0 })),
    updatedAt: end.toISOString(),
    source: "Cloudflare GraphQL Workers Analytics",
  };
}

function safeRun(run) {
  return {
    id: run.id,
    name: run.name,
    workflow: run.path?.split("/").at(-1) || null,
    status: run.status,
    conclusion: run.conclusion,
    branch: run.head_branch,
    commit: run.head_sha?.slice(0, 7) || null,
    commitUrl: run.head_commit?.url || null,
    url: run.html_url,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    event: run.event,
  };
}

function integrationStates(config, env) {
  return {
    github: { connected: Boolean(config.githubToken), canDeploy: Boolean(config.githubToken && config.deploymentReady), source: "GitHub Actions" },
    azure: { connected: Boolean(env.AZURE_SUBSCRIPTION_ID), source: "Azure Resource Manager" },
    cloudflare: { connected: Boolean(config.cloudflareToken && config.cloudflareZoneId), workerAnalyticsConfigured: Boolean(config.cloudflareToken && config.cloudflareAccountId), source: "Cloudflare GraphQL Analytics" },
    umami: { connected: Boolean(env.UMAMI_API_URL && env.UMAMI_API_TOKEN), source: "Umami" },
  };
}

function setSecurityHeaders(res, production) {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "same-origin");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("content-security-policy", "default-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
  if (production) res.setHeader("strict-transport-security", "max-age=31536000; includeSubDomains");
}

async function serveFile(res, filePath, type, production) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return json(res, 404, { error: "No encontrado." });
    const data = await readFile(filePath);
    res.writeHead(200, {
      "content-type": type,
      "content-length": data.length,
      "cache-control": production ? "no-store" : "no-cache",
      "x-content-type-options": "nosniff",
    });
    res.end(data);
  } catch {
    json(res, 404, { error: "No encontrado." });
  }
}

export function createConsoleServer({ env = process.env, now = () => Date.now(), fetchImpl = fetch } = {}) {
  const config = envConfig(env);
  const server = createHttpServer(async (req, res) => {
    setSecurityHeaders(res, config.production);
    const url = new URL(req.url || "/", "http://localhost");
    const cookies = cookieMap(req.headers.cookie || "");
    const session = verifySession(cookies.orunei_console_session, config.secret, now());

    try {
      if (req.method === "GET" && url.pathname === "/api/health") {
        return json(res, 200, { status: "ok", time: new Date(now()).toISOString() });
      }
      if (req.method === "GET" && url.pathname === "/favicon.ico") {
        res.writeHead(204, { "cache-control": "public, max-age=86400" });
        return res.end();
      }

      if (req.method === "POST" && url.pathname === "/api/login") {
        if (!originAllowed(req, config)) return json(res, 403, { error: "Origen no permitido." });
        const key = clientKey(req);
        if (isLoginBlocked(key, now())) return json(res, 429, { error: "Demasiados intentos. Espera 15 minutos." }, { "retry-after": "900" });
        const body = await readJson(req);
        const validUser = typeof body.username === "string" && body.username === config.username;
        const validPassword = await passwordMatches(body.password, config.passwordHash);
        if (!validUser || !validPassword) {
          recordLoginFailure(key, now());
          return json(res, 401, { error: "Usuario o contraseña incorrectos." });
        }
        clearLoginFailures(key);
        const created = createSession(config.username, config.secret, now());
        return json(res, 200, { authenticated: true, username: config.username }, { "set-cookie": sessionCookie(created.token, config.production) });
      }

      if (req.method === "GET" && url.pathname === "/api/session") {
        return json(res, 200, session ? { authenticated: true, username: session.sub, csrfToken: session.csrf } : { authenticated: false });
      }

      if (req.method === "POST" && url.pathname === "/api/logout") {
        if (!session) return json(res, 401, { error: "Sesión requerida." });
        if (!originAllowed(req, config) || req.headers["x-csrf-token"] !== session.csrf) return json(res, 403, { error: "Solicitud no permitida." });
        return json(res, 200, { authenticated: false }, { "set-cookie": clearSessionCookie(config.production) });
      }

      if (url.pathname.startsWith("/api/")) {
        if (!session) return json(res, 401, { error: "Inicia sesión para continuar." });
        if (req.method === "GET" && url.pathname === "/api/integrations") {
          return json(res, 200, { providers: integrationStates(config, env), updatedAt: new Date(now()).toISOString() });
        }
        if (req.method === "GET" && url.pathname === "/api/github/runs") {
          try {
            const requestedLimit = Number(url.searchParams.get("limit") || 20);
            const limit = Number.isFinite(requestedLimit) ? Math.min(50, Math.max(1, Math.floor(requestedLimit))) : 20;
            const result = await githubRequest(config, `/repos/${config.githubRepository}/actions/runs?per_page=${limit}`, {}, fetchImpl);
            if (!Array.isArray(result.workflow_runs)) throw Object.assign(new Error("GitHub devolvió una respuesta inesperada."), { status: 502 });
            return json(res, 200, { runs: result.workflow_runs.map(safeRun), total: result.total_count, updatedAt: new Date(now()).toISOString() });
          } catch (error) {
            return json(res, error.status || 502, { error: error.message, code: error.code || "provider_error" });
          }
        }
        if (req.method === "GET" && url.pathname === "/api/cloudflare/analytics") {
          const requestedDays = Number(url.searchParams.get("days") || 7);
          const days = [1, 7, 30].includes(requestedDays) ? requestedDays : 7;
          try {
            return json(res, 200, await cloudflareAnalytics(config, days, now, fetchImpl));
          } catch (error) {
            return json(res, error.status || 502, { error: error.message, code: error.code || "provider_error" });
          }
        }
        if (req.method === "GET" && url.pathname === "/api/cloudflare/worker") {
          const requestedHours = Number(url.searchParams.get("hours") || 24);
          const hours = [1, 24, 168].includes(requestedHours) ? requestedHours : 24;
          try {
            return json(res, 200, await cloudflareWorkerAnalytics(config, hours, now, fetchImpl));
          } catch (error) {
            return json(res, error.status || 502, { error: error.message, code: error.code || "provider_error" });
          }
        }
        if (req.method === "POST" && url.pathname === "/api/github/dispatch") {
          if (!originAllowed(req, config) || req.headers["x-csrf-token"] !== session.csrf) return json(res, 403, { error: "Solicitud no permitida." });
          if (!config.deploymentReady) return json(res, 503, { error: "El despliegue está bloqueado hasta validar el destino privado de Azure." }, { "cache-control": "no-store" });
          const body = await readJson(req);
          const policy = workflowPolicies[body.workflow];
          if (!policy || body.ref !== "main" || body.confirmProduction !== true) return json(res, 400, { error: "Confirma un despliegue de producción en la rama main." });
          const inputs = body.inputs && typeof body.inputs === "object" && !Array.isArray(body.inputs) ? body.inputs : {};
          if (Object.keys(inputs).some((key) => !policy.inputs.has(key))) return json(res, 400, { error: "Entrada de workflow no permitida." });
          if (body.workflow === "build-web.yml" && inputs.deploy !== true) return json(res, 400, { error: "El workflow debe compilar y desplegar." });
          if (body.workflow === "build-apk.yml" && (inputs.deploy !== true || typeof inputs.notes !== "string" || !inputs.notes.trim() || inputs.notes.length > 240 || (inputs.required !== undefined && typeof inputs.required !== "boolean"))) return json(res, 400, { error: "La publicación necesita notas de hasta 240 caracteres y opciones válidas." });
          const apiPath = `/repos/${config.githubRepository}/actions/workflows/${body.workflow}/dispatches`;
          try {
            await audit(config, { at: new Date(now()).toISOString(), actor: session.sub, action: "github.workflow_dispatch", workflow: body.workflow, ref: "main", result: "requested" });
            await githubRequest(config, apiPath, { method: "POST", body: JSON.stringify({ ref: "main", inputs }) }, fetchImpl);
            try {
            await audit(config, { at: new Date(now()).toISOString(), actor: session.sub, action: "github.workflow_dispatch", workflow: body.workflow, ref: "main", result: "accepted" });
            } catch (auditError) {
              process.stderr.write(`No se pudo registrar el resultado del despliegue: ${auditError.message}\n`);
            }
            return json(res, 202, { accepted: true, workflow: body.workflow, ref: "main", message: "GitHub Actions recibió el despliegue." });
          } catch (error) {
            try {
              await audit(config, { at: new Date(now()).toISOString(), actor: session.sub, action: "github.workflow_dispatch", workflow: body.workflow, ref: "main", result: "failed", providerStatus: error.providerStatus || null });
            } catch (auditError) {
              process.stderr.write(`No se pudo registrar el fallo del despliegue: ${auditError.message}\n`);
            }
            return json(res, error.status || 502, { error: error.message, code: error.code || "provider_error" });
          }
        }
        return json(res, 404, { error: "Ruta API no encontrada." });
      }

      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        if (!session) {
          res.writeHead(302, { location: "/login", "cache-control": "no-store" });
          return res.end();
        }
        return serveFile(res, INDEX_PATH, "text/html; charset=utf-8", config.production);
      }
      if (req.method === "GET" && url.pathname === "/login") return serveFile(res, LOGIN_PATH, "text/html; charset=utf-8", config.production);
      return json(res, 404, { error: "No encontrado." });
    } catch (error) {
      return json(res, error.status || 500, { error: error.status ? error.message : "Error interno." });
    }
  });
  return server;
}

function start() {
  const host = "127.0.0.1";
  const port = Number(process.env.PORT || 8080);
  const server = createConsoleServer();
  server.listen(port, host, () => process.stdout.write(`Orunei Console escuchando en ${host}:${port}\n`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start();
