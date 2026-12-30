/**
 * Verify that the MongoDB connection is usable now, not merely that startup
 * connected successfully. Keep the health request bounded so a stalled
 * database cannot hang Render's readiness probe.
 */
export async function checkMongoReadiness(connection, timeoutMs = 1500) {
  if (connection?.readyState !== 1 || typeof connection?.db?.admin !== "function") {
    return false;
  }

  let timeoutId;
  try {
    const ping = connection.db.admin().ping();
    const timeout = new Promise(resolve => {
      timeoutId = setTimeout(() => resolve(null), Math.max(100, Number(timeoutMs) || 1500));
    });
    const result = await Promise.race([ping, timeout]);
    return result?.ok === 1;
  } catch {
    return false;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
