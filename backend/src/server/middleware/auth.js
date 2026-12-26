import jwt from "jsonwebtoken";
import User from "../models/User.js";

export default async function auth(req, res, next) {
  try {
    const [scheme, token] = String(req.headers.authorization || "").split(" ");
    if (scheme !== "Bearer" || !token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const payload = jwt.verify(token, process.env.JWT_SECRET, {
      issuer: "mtp-tron-api",
      audience: "mtp-tron-app"
    });
    // Controllers such as /api/auth/me and wallet operations require the
    // registered address. Keep the DB projection aligned with that contract.
    const user = await User.findById(payload.userId)
      .select("_id name email walletAddress");
    if (!user) {
      return res.status(401).json({ message: "Account no longer exists" });
    }

    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired session" });
  }
}
