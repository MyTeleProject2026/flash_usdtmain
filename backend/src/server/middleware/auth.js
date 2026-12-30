import jwt from "jsonwebtoken";
import User from "../models/User.js";

export default async function auth(req, res, next) {
  const authorization = String(req.headers.authorization || "").trim();
  const match = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!match) {
    return res.status(401).json({ message: "Authentication required" });
  }

  let payload;
  try {
    payload = jwt.verify(match[1], process.env.JWT_SECRET, {
      issuer: "mtp-tron-api",
      audience: "mtp-tron-app",
    });
  } catch {
    return res.status(401).json({ message: "Invalid or expired session" });
  }

  let user;
  try {
    user = await User.findById(payload.userId).select(
      "_id name email walletAddress customTokens",
    );
  } catch (error) {
    // A database outage is not an invalid user session. Delegate it to the
    // central error handler so the client receives a server error, not a
    // misleading 401 that causes the Flutter client to discard its session.
    return next(error);
  }

  if (!user) {
    return res.status(401).json({ message: "Account no longer exists" });
  }

  req.user = user;
  return next();
}
