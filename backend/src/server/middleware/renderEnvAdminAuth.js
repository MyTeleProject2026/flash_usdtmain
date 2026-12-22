import { timingSafeEqual } from "node:crypto";

export default function renderEnvAdminAuth(req, res, next) {
  const expected = process.env.RENDER_ENV_MANAGER_TOKEN;
  if (!expected || expected.length < 32 || !process.env.RENDER_API_KEY) {
    return res.status(503).json({ message: "Render environment management is not configured on the server" });
  }

  const authorization = String(req.headers.authorization || "");
  const [scheme, supplied = ""] = authorization.split(" ");
  if (scheme !== "Bearer" || !supplied) {
    return res.status(401).json({ message: "Owner authorization required" });
  }

  const expectedBuffer = Buffer.from(expected, "utf8");
  const suppliedBuffer = Buffer.from(supplied, "utf8");
  if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    return res.status(401).json({ message: "Invalid owner authorization" });
  }

  return next();
}
