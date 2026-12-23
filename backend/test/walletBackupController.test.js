import test, { mock } from "node:test";
import assert from "node:assert/strict";
import WalletBackup from "../src/server/models/WalletBackup.js";
import {
  saveWalletBackup,
  getWalletBackup,
  deleteWalletBackup,
} from "../src/server/controllers/walletBackupController.js";

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

const validPayload = {
  ciphertext: Buffer.alloc(32, 7).toString("base64"),
  iv: Buffer.alloc(12, 8).toString("base64"),
  salt: Buffer.alloc(16, 9).toString("base64"),
  kdfIterations: 310000,
  version: 1,
};

test("wallet backup save scopes the upsert to the authenticated user", async () => {
  const userId = "65a000000000000000000001";
  const safeBackup = { version: 1, kdfIterations: 310000 };
  const dbCall = mock.method(WalletBackup, "findOneAndUpdate", () => ({
    select: async () => safeBackup,
  }));

  try {
    const res = response();
    await saveWalletBackup({ user: { _id: userId }, body: validPayload }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.message, "Encrypted wallet backup saved");
    assert.deepEqual(dbCall.mock.calls[0].arguments[0], { userId });
    assert.equal(dbCall.mock.calls[0].arguments[1].$set.ciphertext, validPayload.ciphertext);
    assert.deepEqual(dbCall.mock.calls[0].arguments[2], {
      new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true,
    });
    assert.equal(res.body.backup, safeBackup);
  } finally {
    dbCall.mock.restore();
  }
});

test("wallet backup save rejects malformed encrypted payload before database access", async () => {
  const dbCall = mock.method(WalletBackup, "findOneAndUpdate", () => {
    throw new Error("database should not be called for invalid input");
  });

  try {
    const res = response();
    await saveWalletBackup({
      user: { _id: "65a000000000000000000001" },
      body: { ...validPayload, iv: "not-base64" },
    }, res);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.message, "Invalid encrypted wallet backup payload");
    assert.equal(dbCall.mock.callCount(), 0);
  } finally {
    dbCall.mock.restore();
  }
});

test("wallet backup retrieval is scoped to the authenticated user", async () => {
  const userId = "65a000000000000000000002";
  const encryptedBackup = { ...validPayload, userId };
  const dbCall = mock.method(WalletBackup, "findOne", () => ({
    select: () => ({ lean: async () => encryptedBackup }),
  }));

  try {
    const res = response();
    await getWalletBackup({ user: { _id: userId } }, res);

    assert.deepEqual(dbCall.mock.calls[0].arguments[0], { userId });
    assert.equal(res.body.backup, encryptedBackup);
  } finally {
    dbCall.mock.restore();
  }
});

test("wallet backup deletion is scoped to the authenticated user", async () => {
  const userId = "65a000000000000000000003";
  const dbCall = mock.method(WalletBackup, "deleteOne", async () => ({ deletedCount: 1 }));

  try {
    const res = response();
    await deleteWalletBackup({ user: { _id: userId } }, res);

    assert.deepEqual(dbCall.mock.calls[0].arguments[0], { userId });
    assert.equal(res.body.message, "Encrypted wallet backup deleted");
  } finally {
    dbCall.mock.restore();
  }
});


test("wallet backup save rejects invalid ciphertext, IV, salt, KDF rounds and version", async () => {
  const invalidPayloads = [
    { ...validPayload, ciphertext: Buffer.alloc(16, 1).toString("base64") },
    { ...validPayload, ciphertext: Buffer.alloc(257, 1).toString("base64") },
    { ...validPayload, iv: Buffer.alloc(11, 1).toString("base64") },
    { ...validPayload, salt: Buffer.alloc(15, 1).toString("base64") },
    { ...validPayload, kdfIterations: 99999 },
    { ...validPayload, kdfIterations: 2000001 },
    { ...validPayload, version: 2 },
  ];
  const dbCall = mock.method(WalletBackup, "findOneAndUpdate", () => {
    throw new Error("database should not be called for invalid input");
  });

  try {
    for (const body of invalidPayloads) {
      const res = response();
      await saveWalletBackup({ user: { _id: "65a000000000000000000004" }, body }, res);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.message, "Invalid encrypted wallet backup payload");
    }
    assert.equal(dbCall.mock.callCount(), 0);
  } finally {
    dbCall.mock.restore();
  }
});

test("wallet backup retrieval returns 404 when the account has no backup", async () => {
  const dbCall = mock.method(WalletBackup, "findOne", () => ({
    select: () => ({ lean: async () => null }),
  }));

  try {
    const res = response();
    await getWalletBackup({ user: { _id: "65a000000000000000000005" } }, res);
    assert.equal(res.statusCode, 404);
    assert.equal(res.body.message, "No wallet backup exists for this account");
  } finally {
    dbCall.mock.restore();
  }
});
