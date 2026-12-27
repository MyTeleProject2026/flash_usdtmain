import test from "node:test";
import assert from "node:assert/strict";
import { verifyApprovalAllowance } from "../src/server/services/tronService.js";

function contractWithAllowance(value) {
  return {
    allowance: (owner, spender) => ({
      call: async () => {
        assert.equal(owner, "TOwner");
        assert.equal(spender, "TSpender");
        return value;
      }
    })
  };
}

test("approval is verified only when the on-chain allowance equals the prepared amount", async () => {
  const result = await verifyApprovalAllowance({
    contract: contractWithAllowance("2500000"),
    ownerAddress: "TOwner",
    spenderAddress: "TSpender",
    expectedAllowanceRaw: "2500000"
  });
  assert.deepEqual(result, {
    verified: true,
    expectedAllowanceRaw: "2500000",
    actualAllowanceRaw: "2500000"
  });
});

test("a successful receipt with a different allowance is not treated as a completed approval", async () => {
  const result = await verifyApprovalAllowance({
    contract: contractWithAllowance("100"),
    ownerAddress: "TOwner",
    spenderAddress: "TSpender",
    expectedAllowanceRaw: "2500000"
  });
  assert.equal(result.verified, false);
  assert.equal(result.actualAllowanceRaw, "100");
});

test("approval verification rejects missing or malformed prepared allowance data", async () => {
  await assert.rejects(
    () => verifyApprovalAllowance({
      contract: contractWithAllowance("0"),
      ownerAddress: "TOwner",
      spenderAddress: "TSpender",
      expectedAllowanceRaw: undefined
    }),
    /missing or invalid/
  );
});

test("approval verification requires a contract allowance method", async () => {
  await assert.rejects(
    () => verifyApprovalAllowance({
      contract: {},
      ownerAddress: "TOwner",
      spenderAddress: "TSpender",
      expectedAllowanceRaw: "0"
    }),
    /does not expose allowance/
  );
});
