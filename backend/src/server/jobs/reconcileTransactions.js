import "dotenv/config";
import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import connectDb from "../config/dbconnection.js";
import User from "../models/User.js";
import PreparedTransaction from "../models/PreparedTransaction.js";
import {
  classifyConfirmedReceipt, getNetworkConfig, getTokenContract, getTronWeb,
  verifyApprovalAllowance
} from "../services/tronService.js";
import { verifyVexaSwapOutput, getVexaSwapPoolInfo } from "../services/vexaSwapService.js";
import {
  verifyNativeTrxTransferEffect, verifyTrc20TransferEffect
} from "../services/transactionEffectVerifier.js";

const BATCH_SIZE = 200;
const MIN_AGE_MS = 30_000;
const STALE_BROADCAST_MS = 2 * 60_000;

async function reconcileOne(prepared, stats) {
  const config = getNetworkConfig(prepared.network);
  if (String(config.chainId) !== String(prepared.chainId)) {
    stats.configurationMismatch++;
    return;
  }
  const web = getTronWeb(prepared.network);
  const txID = String(prepared.txID).toLowerCase();
  const confirmed = await web.trx.getConfirmedTransaction(txID).catch(() => null);
  if (!confirmed?.txID) {
    const observed = await web.trx.getTransaction(txID).catch(() => null);
    if (observed?.txID) {
      await PreparedTransaction.updateOne(
        { _id: prepared._id, status: { $in: ["broadcasting", "broadcast_unknown"] } },
        { $set: { status: "submitted", failureReason: null } }
      );
      stats.observed++;
    } else if (prepared.status === "broadcasting" &&
      Date.now() - new Date(prepared.updatedAt).getTime() >= STALE_BROADCAST_MS) {
      await PreparedTransaction.updateOne(
        { _id: prepared._id, status: "broadcasting", updatedAt: prepared.updatedAt },
        { $set: { status: "broadcast_unknown", failureReason: "Broadcast response was not conclusive; reconciliation will continue by transaction ID" } }
      );
      stats.unknown++;
    } else {
      stats.notYetObserved++;
    }
    return;
  }
  if (String(confirmed.txID).toLowerCase() !== txID) {
    stats.providerMismatch++;
    return;
  }
  const info = await web.trx.getTransactionInfo(txID).catch(() => null);
  if (!info?.id || String(info.id).toLowerCase() !== txID) {
    stats.receiptUnavailable++;
    return;
  }
  const receiptResult = String(info.receipt?.result || confirmed.ret?.[0]?.contractRet || "").toUpperCase();
  let status = classifyConfirmedReceipt(receiptResult);
  if (status === "pending") {
    stats.pendingReceipt++;
    return;
  }
  if (status === "failed") {
    await finalize(prepared, info, "failed", receiptResult, stats);
    return;
  }

  let effect = null;
  if (prepared.action === "trx-transfer") {
    effect = verifyNativeTrxTransferEffect({
      transaction: confirmed, web, signerAddress: prepared.signerAddress,
      recipientAddress: prepared.operation?.recipientAddress,
      amountSun: prepared.operation?.amountSun
    });
  } else if (prepared.action === "approve") {
    try {
      const { contract } = await getTokenContract(prepared.contractAddress, prepared.network, { enforceAllowlist: false });
      effect = await verifyApprovalAllowance({
        contract, ownerAddress: prepared.signerAddress,
        spenderAddress: prepared.operation?.spenderAddress,
        expectedAllowanceRaw: prepared.operation?.amountRaw
      });
    } catch (error) {
      effect = { verified: false, reason: error.message || "Allowance read failed" };
    }
  } else if (["transfer", "token-withdraw", "transferFrom", "mint", "burn"].includes(prepared.action)) {
    effect = verifyTrc20TransferEffect({
      logs: info.log || [], web, contractAddress: prepared.contractAddress,
      fromAddress: prepared.operation?.fromAddress,
      toAddress: prepared.operation?.toAddress,
      amountRaw: prepared.operation?.amountRaw
    });
  } else if (prepared.action === "oracle-authorize-reporter") {
    try {
      const oracle = await web.contract([{
        constant: true, inputs: [{ name: "reporter", type: "address" }],
        name: "reporters", outputs: [{ name: "", type: "bool" }],
        stateMutability: "view", type: "function"
      }], prepared.contractAddress);
      const authorized = await oracle.reporters(prepared.signerAddress).call();
      effect = { verified: authorized === true || String(authorized).toLowerCase() === "true" };
    } catch (error) {
      effect = { verified: false, reason: error.message || "Reporter authorization read failed" };
    }
  } else if (prepared.action === "oracle-publish") {
    try {
      const oracle = await web.contract([{
        constant: true, inputs: [{ name: "token", type: "address" }],
        name: "getPrice",
        outputs: [
          { name: "answer", type: "int256" }, { name: "updatedAt", type: "uint256" },
          { name: "sourceCount", type: "uint16" }, { name: "sourceDigest", type: "bytes32" },
          { name: "stale", type: "bool" }
        ], stateMutability: "view", type: "function"
      }], prepared.contractAddress);
      const published = await oracle.getPrice(prepared.operation.tokenAddress).call();
      const answer = String(published?.answer ?? published?.[0] ?? "0");
      const updatedAt = String(published?.updatedAt ?? published?.[1] ?? "0");
      const sourceCount = String(published?.sourceCount ?? published?.[2] ?? "0");
      const sourceDigest = String(published?.sourceDigest ?? published?.[3] ?? "").toLowerCase();
      const stale = published?.stale ?? published?.[4] ?? true;
      effect = {
        verified: answer === String(prepared.operation.price) &&
          updatedAt === String(prepared.operation.observedAt) &&
          sourceCount === String(prepared.operation.sourceCount) &&
          sourceDigest === String(prepared.operation.sourceDigest).toLowerCase() &&
          !(stale === true || String(stale).toLowerCase() === "true"),
        answer, updatedAt, sourceCount, sourceDigest
      };
    } catch (error) {
      effect = { verified: false, reason: error.message || "Oracle publication state read failed" };
    }
  } else if (prepared.action.startsWith("vexaswap")) {
    try {
      if (prepared.action === "vexaswap") {
        effect = verifyVexaSwapOutput({
          logs: info.log || [], web, operation: prepared.operation,
          signerAddress: prepared.signerAddress
        });
      } else {
        const previous = prepared.operation || {};
        const pool = await getVexaSwapPoolInfo({
          tokenA: previous.tokenA, tokenB: previous.tokenB,
          signerAddress: prepared.signerAddress, network: prepared.network
        });
        if (prepared.action === "vexaswap-create-pool") {
          effect = { verified: pool.exists === true, poolAddress: pool.poolAddress || null };
        } else if (prepared.action === "vexaswap-add-liquidity") {
          const increased = pool.exists === true &&
            BigInt(pool.reserve0Raw) > BigInt(previous.reserve0Raw || "0") &&
            BigInt(pool.reserve1Raw) > BigInt(previous.reserve1Raw || "0") &&
            BigInt(pool.totalSupplyRaw) > BigInt(previous.totalSupplyRaw || "0");
          effect = { verified: increased, poolAddress: pool.poolAddress || null,
            reserve0Raw: pool.reserve0Raw || null, reserve1Raw: pool.reserve1Raw || null,
            liquiditySupplyRaw: pool.totalSupplyRaw || null };
        } else if (prepared.action === "vexaswap-remove-liquidity") {
          const decreased = pool.exists === true &&
            BigInt(pool.reserve0Raw) < BigInt(previous.reserve0Raw || "0") &&
            BigInt(pool.reserve1Raw) < BigInt(previous.reserve1Raw || "0") &&
            BigInt(pool.totalSupplyRaw) < BigInt(previous.totalSupplyRaw || "0");
          effect = { verified: decreased, poolAddress: pool.poolAddress || null,
            reserve0Raw: pool.reserve0Raw || null, reserve1Raw: pool.reserve1Raw || null,
            liquiditySupplyRaw: pool.totalSupplyRaw || null };
        }
      }
    } catch (error) {
      effect = { verified: false, reason: error.message || "VexaSwap effect read failed" };
    }
  } else {
    stats.specializedVerificationRequired++;
    return;
  }
  if (!effect?.verified) {
    stats.effectPending++;
    return;
  }
  await finalize(prepared, info, "confirmed", null, stats, effect);
}

async function finalize(prepared, info, status, failureReason, stats, effect = null) {
  const set = {
    status,
    blockNumber: info.blockNumber ?? null,
    blockTimeStamp: info.blockTimeStamp ? new Date(info.blockTimeStamp) : null,
    failureReason
  };
  if (status === "confirmed" && effect?.amountRaw) {
    set["operation.actualTransferAmountRaw"] = effect.amountRaw;
    set["operation.transferEffectVerifiedAt"] = new Date();
  }
  if (status === "confirmed" && effect?.amountSun) {
    set["operation.actualAmountSun"] = effect.amountSun;
    set["operation.transferEffectVerifiedAt"] = new Date();
  }
  if (status === "confirmed" && effect?.amountOutRaw) {
    set["operation.actualAmountOutRaw"] = effect.amountOutRaw;
    set["operation.actualOutputVerifiedAt"] = new Date();
  }
  if (status === "confirmed" && effect?.poolAddress) {
    set["operation.poolAddress"] = effect.poolAddress;
  }
  if (status === "confirmed" && effect?.reserve0Raw) {
    set["operation.verifiedReserve0Raw"] = effect.reserve0Raw;
    set["operation.verifiedReserve1Raw"] = effect.reserve1Raw;
    set["operation.verifiedLiquiditySupplyRaw"] = effect.liquiditySupplyRaw;
  }
  if (status === "confirmed" && effect?.actualAllowanceRaw) {
    set["operation.actualAllowanceRaw"] = effect.actualAllowanceRaw;
    set["operation.allowanceEffectVerifiedAt"] = new Date();
  }
  const result = await PreparedTransaction.updateOne(
    { _id: prepared._id, status: { $in: ["broadcasting", "broadcast_unknown", "submitted"] } },
    { $set: set }
  );
  if (result.modifiedCount !== 1) return;
  if (status === "confirmed") {
    await User.updateOne(
      { _id: prepared.userId, "transactions.txID": { $ne: prepared.txID } },
      { $push: { transactions: {
        txID: prepared.txID, network: prepared.network,
        contractAddress: prepared.contractAddress || "native",
        status: "confirmed",
        timestamp: info.blockTimeStamp ? new Date(info.blockTimeStamp) : new Date()
      } } }
    );
    stats.confirmed++;
  } else {
    stats.failed++;
  }
}

export async function runTransactionReconciliation() {
  const cutoff = new Date(Date.now() - MIN_AGE_MS);
  const records = await PreparedTransaction.find({
    status: { $in: ["broadcasting", "broadcast_unknown", "submitted"] },
    updatedAt: { $lte: cutoff }
  }).sort({ updatedAt: 1 }).limit(BATCH_SIZE).lean();
  const stats = {
    scanned: records.length, confirmed: 0, failed: 0, observed: 0,
    unknown: 0, notYetObserved: 0, pendingReceipt: 0, receiptUnavailable: 0,
    effectPending: 0, specializedVerificationRequired: 0,
    configurationMismatch: 0, providerMismatch: 0, errors: 0
  };
  for (const record of records) {
    try {
      await reconcileOne(record, stats);
    } catch (error) {
      stats.errors++;
      console.error(JSON.stringify({
        event: "transaction_reconciliation_error",
        txID: record.txID, network: record.network,
        message: error.message || "Unknown reconciliation error"
      }));
    }
  }
  console.log(JSON.stringify({ event: "transaction_reconciliation_complete", ...stats }));
  return stats;
}

async function main() {
  await connectDb();
  try {
    const stats = await runTransactionReconciliation();
    if (stats.errors > 0 && stats.confirmed === 0 && stats.failed === 0) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(async error => {
    console.error(JSON.stringify({ event: "transaction_reconciliation_fatal", message: error.message }));
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
  });
}
