import asyncHandler from "express-async-handler";
import WalletBackup from "../models/WalletBackup.js";

const decodeBase64 = value => {
  if (typeof value !== "string" || value.length === 0 || value.length > 12000 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  try { return Buffer.from(value, "base64"); } catch { return null; }
};

export const saveWalletBackup = asyncHandler(async (req, res) => {
  const { ciphertext, iv, salt, kdfIterations, version } = req.body || {};
  const encryptedBytes = decodeBase64(ciphertext);
  const ivBytes = decodeBase64(iv);
  const saltBytes = decodeBase64(salt);
  if (!encryptedBytes || encryptedBytes.length < 17 || encryptedBytes.length > 256 ||
      !ivBytes || ivBytes.length !== 12 ||
      !saltBytes || saltBytes.length !== 16 ||
      !Number.isInteger(kdfIterations) || kdfIterations < 100000 || kdfIterations > 2000000 ||
      version !== 1) {
    return res.status(400).json({ message: "Invalid encrypted wallet backup payload" });
  }
  const backup = await WalletBackup.findOneAndUpdate(
    { userId: req.user._id },
    { $set: { ciphertext, iv, salt, kdfIterations, version } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  ).select("version kdfIterations createdAt updatedAt");
  return res.status(200).json({ message: "Encrypted wallet backup saved", backup });
});

export const getWalletBackup = asyncHandler(async (req, res) => {
  const backup = await WalletBackup.findOne({ userId: req.user._id })
    .select("ciphertext iv salt kdfIterations version createdAt updatedAt").lean();
  if (!backup) return res.status(404).json({ message: "No wallet backup exists for this account" });
  return res.json({ backup });
});

export const deleteWalletBackup = asyncHandler(async (req, res) => {
  await WalletBackup.deleteOne({ userId: req.user._id });
  return res.json({ message: "Encrypted wallet backup deleted" });
});
