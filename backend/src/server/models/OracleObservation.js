import mongoose from "mongoose";

const { Schema, model, models } = mongoose;

const oracleObservationSchema = new Schema({
  network: { type: String, required: true, lowercase: true, trim: true },
  tokenAddress: { type: String, required: true, lowercase: true, trim: true },
  poolAddress: { type: String, required: true, lowercase: true, trim: true },
  factoryAddress: { type: String, required: true, lowercase: true, trim: true },
  dex: { type: String, default: null },
  onChainVerified: { type: Boolean, required: true, default: false },
  marketSourceCount: { type: Number, required: true, default: 0 },
  marketPriceUsdt: { type: String, default: null },
  blockNumber: { type: Number, required: true },
  blockTimestamp: { type: Number, required: true },
  observedAt: { type: Date, required: true },
  cumulativePrice: { type: String, required: true },
  tokenIsToken0: { type: Boolean, required: true },
  tokenDecimals: { type: Number, required: true },
  quoteDecimals: { type: Number, required: true },
  reserveTokenRaw: { type: String, required: true },
  reserveUsdtRaw: { type: String, required: true },
  spotPriceUsdt: { type: String, required: true },
  twapFromPrevious: { type: String, default: null },
  twapWindowSeconds: { type: Number, default: null },
  policyVersion: { type: String, required: true, default: "v1" }
}, { timestamps: true });

oracleObservationSchema.index(
  { network: 1, tokenAddress: 1, poolAddress: 1, blockNumber: 1 },
  { unique: true }
);
oracleObservationSchema.index(
  { network: 1, tokenAddress: 1, poolAddress: 1, blockTimestamp: -1 }
);

export default models.OracleObservation || model("OracleObservation", oracleObservationSchema);
