import mongoose from "mongoose";

const { Schema, model, models } = mongoose;

const oraclePublicationRequestSchema = new Schema({
  network: { type: String, required: true, lowercase: true, trim: true },
  tokenAddress: { type: String, required: true, lowercase: true, trim: true },
  tokenName: { type: String, default: null },
  tokenSymbol: { type: String, default: null },
  tokenDecimals: { type: Number, required: true, min: 0, max: 30 },
  requestedBy: [{ type: Schema.Types.ObjectId, ref: "User" }],
  requestCount: { type: Number, default: 1, min: 1 },
  status: {
    type: String,
    enum: ["pending_observation", "observing", "awaiting_reporter", "published", "rejected"],
    default: "pending_observation",
    index: true
  },
  lastRequestedAt: { type: Date, default: Date.now },
  lastCheckedAt: { type: Date, default: null },
  publishedAt: { type: Date, default: null },
  transactionId: { type: String, default: null },
  reason: { type: String, default: null }
}, { timestamps: true });

oraclePublicationRequestSchema.index({ network: 1, tokenAddress: 1 }, { unique: true });
oraclePublicationRequestSchema.index({ status: 1, lastRequestedAt: 1 });

export default models.OraclePublicationRequest ||
  model("OraclePublicationRequest", oraclePublicationRequestSchema);
