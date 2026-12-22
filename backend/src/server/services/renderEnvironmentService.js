const RENDER_API_BASE = "https://api.render.com/v1";
const SERVICE_ID = "srv-dcktci29lscs73af1ju0";

// These bootstrap credentials must be rotated in the Render Dashboard so the
// management endpoint cannot accidentally revoke its own access.
const PROTECTED_KEYS = new Set(["RENDER_API_KEY", "RENDER_ENV_MANAGER_TOKEN"]);

class RenderEnvironmentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getApiKey() {
  const apiKey = process.env.RENDER_API_KEY;
  if (!apiKey) throw new RenderEnvironmentError(503, "Render API access is not configured");
  return apiKey;
}

async function renderRequest(path, options = {}) {
  const response = await fetch(`${RENDER_API_BASE}${path}`, {
    method: options.method || "GET",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${getApiKey()}`,
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" })
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    // Do not forward Render's response body: it may contain configuration data.
    const status = response.status === 401 || response.status === 403 ? 502
      : response.status === 404 ? 404
      : response.status === 429 ? 503
      : response.status >= 500 ? 502 : 400;
    throw new RenderEnvironmentError(status, `Render API request failed (HTTP ${response.status})`);
  }

  if (response.status === 204) return null;
  return response.json();
}

function validateKey(key) {
  if (typeof key !== "string" || !/^[A-Z_][A-Z0-9_]{0,127}$/.test(key)) {
    throw new RenderEnvironmentError(400, "Environment variable name is invalid");
  }
  if (PROTECTED_KEYS.has(key)) {
    throw new RenderEnvironmentError(403, "Bootstrap credentials must be changed in the Render Dashboard");
  }
  return key;
}

async function startDeploy() {
  const deploy = await renderRequest(`/services/${SERVICE_ID}/deploys`, { method: "POST", body: {} });
  return deploy?.id || deploy?.deploy?.id || null;
}

export async function listRenderEnvironmentVariables() {
  const rows = [];
  let cursor;
  for (let page = 0; page < 20; page += 1) {
    const query = new URLSearchParams({ limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const result = await renderRequest(`/services/${SERVICE_ID}/env-vars?${query.toString()}`);
    const batch = Array.isArray(result) ? result : [];
    rows.push(...batch);
    const nextCursor = batch.at(-1)?.cursor;
    if (!nextCursor || nextCursor === cursor || batch.length === 0) break;
    cursor = nextCursor;
  }

  return rows
    .map(({ envVar }) => envVar)
    .filter(item => item && typeof item.key === "string")
    .map(item => ({ key: item.key, configured: typeof item.value === "string", masked: true }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

export async function setRenderEnvironmentVariable(rawKey, value) {
  const key = validateKey(rawKey);
  if (typeof value !== "string" || value.length > 32768) {
    throw new RenderEnvironmentError(400, "Environment variable value must be text up to 32 KB");
  }
  await renderRequest(`/services/${SERVICE_ID}/env-vars/${encodeURIComponent(key)}`, {
    method: "PUT",
    body: { value }
  });
  console.info("Render environment variable updated", { serviceId: SERVICE_ID, key });
  const deployId = await startDeploy();
  return { key, updated: true, deployId };
}

export async function deleteRenderEnvironmentVariable(rawKey) {
  const key = validateKey(rawKey);
  await renderRequest(`/services/${SERVICE_ID}/env-vars/${encodeURIComponent(key)}`, {
    method: "DELETE"
  });
  console.info("Render environment variable deleted", { serviceId: SERVICE_ID, key });
  const deployId = await startDeploy();
  return { key, deleted: true, deployId };
}

export { RenderEnvironmentError };
