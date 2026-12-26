import { Schema, model } from "mongoose";

const customTokenSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  network: { type: String, required: true, trim: true },
  contractAddress: { type: String, required: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  symbol: { type: String, required: true, trim: true, maxlength: 32 },
  decimals: { type: Number, required: true, min: 0, max: 30 },
  source: { type: String, enum: ["onchain-inspected"], default: "onchain-inspected" }
}, { timestamps: true });

customTokenSchema.index({ userId: 1, network: 1, contractAddress: 1 }, { unique: true });

export default model("CustomToken", customTokenSchema);
