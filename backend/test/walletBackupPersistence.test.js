import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import WalletBackup from "../src/server/models/WalletBackup.js";

test("MongoDB persists encrypted wallet backups without mixing user records", async (t) => {
  const uri = process.env.MONGODB_TEST_URI;
  if (!uri) {
    t.skip("MONGODB_TEST_URI is not configured; CI supplies an isolated MongoDB service.");
    return;
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await WalletBackup.deleteMany({});
    const firstUser = new mongoose.Types.ObjectId();
    const secondUser = new mongoose.Types.ObjectId();
    const encrypted = {
      ciphertext: Buffer.alloc(32, 7).toString("base64"),
      iv: Buffer.alloc(12, 8).toString("base64"),
      salt: Buffer.alloc(16, 9).toString("base64"),
      kdfIterations: 310000,
      version: 1,
    };

    await WalletBackup.create({ userId: firstUser, ...encrypted });
    await WalletBackup.create({
      userId: secondUser,
      ...encrypted,
      ciphertext: Buffer.alloc(48, 3).toString("base64"),
    });

    const firstRead = await WalletBackup.findOne({ userId: firstUser }).lean();
    const secondRead = await WalletBackup.findOne({ userId: secondUser }).lean();
    assert.equal(firstRead.ciphertext, encrypted.ciphertext);
    assert.equal(firstRead.iv, encrypted.iv);
    assert.equal(firstRead.salt, encrypted.salt);
    assert.equal(firstRead.kdfIterations, encrypted.kdfIterations);
    assert.notEqual(firstRead.ciphertext, secondRead.ciphertext);
    assert.equal(await WalletBackup.countDocuments(), 2);

    const replacement = {
      ...encrypted,
      ciphertext: Buffer.alloc(64, 4).toString("base64"),
    };
    const updated = await WalletBackup.findOneAndUpdate(
      { userId: firstUser },
      { $set: replacement },
      { new: true, upsert: true, runValidators: true },
    ).lean();
    assert.equal(updated.ciphertext, replacement.ciphertext);
    assert.equal(await WalletBackup.countDocuments({ userId: firstUser }), 1);

    await WalletBackup.deleteOne({ userId: firstUser });
    assert.equal(await WalletBackup.findOne({ userId: firstUser }), null);
    assert.ok(await WalletBackup.findOne({ userId: secondUser }));
  } finally {
    await WalletBackup.deleteMany({});
    await mongoose.disconnect();
  }
});
