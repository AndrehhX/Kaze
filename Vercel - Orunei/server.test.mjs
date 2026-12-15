import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createConsoleServer, hashAdminPassword } from "./server.mjs";

async function withServer(run, options = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "orunei-console-test-"));
  const password = "una-contrasena-de-prueba-muy-larga";
  const env = {
    NODE_ENV: "production",
    ORUNEI_SESSION_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef",
    ORUNEI_ADMIN_USERNAME: "admin-test",
    ORUNEI_ADMIN_PASSWORD_HASH: await hashAdminPassword(password),
    ORUNEI_CONSOLE_ORIGIN: "https://console.example.test",
    ORUNEI_GITHUB_TOKEN: "test-token",
    ORUNEI_DATA_DIR: dataDir,
    ...options.env,
  };
  const server = createConsoleServer({ env, fetchImpl: options.fetchImpl || fetch });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await run({ base, password, env });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function login(base, password) {
  const response = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { origin: "https://console.example.test", "content-type": "application/json" },
    body: JSON.stringify({ username: "admin-test", password }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  return { response, cookie };
}

test("protege la consola y requiere sesión para acceder a la interfaz", async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(base, { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/login");
    const page = await fetch(`${base}/login`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Iniciar sesión/);
  });
});

test("acepta credenciales válidas y entrega una cookie HttpOnly y Secure", async () => {
  await withServer(async ({ base, password }) => {
    const { response, cookie } = await login(base, password);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie"), /HttpOnly/);
    assert.match(response.headers.get("set-cookie"), /Secure/);
    const session = await fetch(`${base}/api/session`, { headers: { cookie } });
    assert.equal((await session.json()).authenticated, true);
  });
});

test("rechaza login desde un origen ajeno y credenciales incorrectas", async () => {
  await withServer(async ({ base }) => {
    const badOrigin = await fetch(`${base}/api/login`, {
      method: "POST", headers: { origin: "https://attacker.test", "content-type": "application/json" },
      body: JSON.stringify({ username: "admin-test", password: "incorrecta" }),
    });
    assert.equal(badOrigin.status, 403);
    const wrongPassword = await login(base, "incorrecta");
    assert.equal(wrongPassword.response.status, 401);
  });
});

test("valida CSRF y limita las acciones a workflows aprobados", async () => {
  await withServer(async ({ base, password }) => {
    const { cookie } = await login(base, password);
    const sessionResponse = await fetch(`${base}/api/session`, { headers: { cookie } });
    const { csrfToken } = await sessionResponse.json();
    const rejected = await fetch(`${base}/api/github/dispatch`, {
      method: "POST", headers: { cookie, origin: "https://console.example.test", "content-type": "application/json", "x-csrf-token": "invalid" },
      body: JSON.stringify({ workflow: "build-web.yml", ref: "main", confirmProduction: true, inputs: { deploy: true } }),
    });
    assert.equal(rejected.status, 403);
    const acceptedByPolicy = await fetch(`${base}/api/github/dispatch`, {
      method: "POST", headers: { cookie, origin: "https://console.example.test", "content-type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify({ workflow: "unknown.yml", ref: "main", confirmProduction: true, inputs: {} }),
    });
    assert.equal(acceptedByPolicy.status, 400);
  }, { env: { ORUNEI_DEPLOYMENT_TARGET: "azure-private" } });
});

test("bloquea despliegues hasta validar el destino privado nuevo", async () => {
  await withServer(async ({ base, password }) => {
    const { cookie } = await login(base, password);
    const { csrfToken } = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
    const response = await fetch(`${base}/api/github/dispatch`, {
      method: "POST", headers: { cookie, origin: "https://console.example.test", "content-type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify({ workflow: "build-web.yml", ref: "main", confirmProduction: true, inputs: { deploy: true } }),
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /destino privado de Azure/);
  });
});

test("presenta ejecuciones de GitHub mediante campos permitidos", async () => {
  const fetchImpl = async (url) => {
    assert.match(String(url), /actions\/runs\?per_page=20$/);
    return new Response(JSON.stringify({ total_count: 1, workflow_runs: [{
      id: 42, name: "Build web", path: ".github/workflows/build-web.yml", status: "completed", conclusion: "success",
      head_branch: "main", head_sha: "abcdef1234567", html_url: "https://github.com/AndrehhX/Kaze/actions/runs/42",
      head_commit: { url: "https://api.github.com/repos/AndrehhX/Kaze/commits/abcdef1234567" }, created_at: "2026-12-14T12:00:00Z", updated_at: "2026-12-14T12:05:00Z", event: "workflow_dispatch",
      unexpected: "no debe exponerse",
    }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  await withServer(async ({ base, password }) => {
    const { cookie } = await login(base, password);
    const response = await fetch(`${base}/api/github/runs`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.runs[0].commit, "abcdef1");
    assert.equal("unexpected" in result.runs[0], false);
  }, { fetchImpl });
});

test("consulta métricas de zona y entrega solo agregados permitidos", async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(String(url), "https://api.cloudflare.com/client/v4/graphql");
    const payload = JSON.parse(init.body);
    assert.match(payload.query, /httpRequestsAdaptiveGroups/);
    assert.equal(payload.variables.zoneTag, "zone-test");
    return new Response(JSON.stringify({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [
      { count: 25, sum: { visits: 9, edgeResponseBytes: 1200 }, dimensions: { datetimeHour: "2026-12-14T12:00:00Z" }, unknown: "omit" },
      { count: 8, sum: { visits: 3, edgeResponseBytes: 400 }, dimensions: { datetimeHour: "2026-12-14T13:00:00Z" } },
    ] }] } } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  await withServer(async ({ base, password }) => {
    const { cookie } = await login(base, password);
    const response = await fetch(`${base}/api/cloudflare/analytics?days=1`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.requests, 33);
    assert.equal(data.visits, 12);
    assert.equal(data.edgeBytes, 1600);
    assert.equal("unknown" in data.series[0], false);
  }, { env: { CLOUDFLARE_API_TOKEN: "test-cf-token", CLOUDFLARE_ZONE_ID: "zone-test" }, fetchImpl });
});

test("no inventa métricas de Cloudflare si falta configuración", async () => {
  await withServer(async ({ base, password }) => {
    const { cookie } = await login(base, password);
    const response = await fetch(`${base}/api/cloudflare/analytics`, { headers: { cookie } });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "not_configured");
  });
});

test("consulta invocaciones del Worker con permisos de analítica de cuenta", async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(String(url), "https://api.cloudflare.com/client/v4/graphql");
    const payload = JSON.parse(init.body);
    assert.match(payload.query, /workersInvocationsAdaptive/);
    assert.equal(payload.variables.accountTag, "account-test");
    assert.equal(payload.variables.scriptName, "orunei-stream");
    return new Response(JSON.stringify({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: [
      { sum: { requests: 14, errors: 1, subrequests: 8 }, dimensions: { scriptName: "orunei-stream" } },
      { sum: { requests: 6, errors: 0, subrequests: 2 }, dimensions: { scriptName: "orunei-stream" } },
    ] }] } } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  await withServer(async ({ base, password }) => {
    const { cookie } = await login(base, password);
    const response = await fetch(`${base}/api/cloudflare/worker?hours=1`, { headers: { cookie } });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.requests, 20);
    assert.equal(data.errors, 1);
    assert.equal(data.subrequests, 10);
    assert.equal("scriptName" in data.series[0], false);
  }, { env: { CLOUDFLARE_API_TOKEN: "test-cf-token", CLOUDFLARE_ACCOUNT_ID: "account-test" }, fetchImpl });
});
