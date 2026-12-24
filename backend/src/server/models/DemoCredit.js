import { Schema, model } from "mongoose";

const demoCreditSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  network: { type: String, required: true, index: true },
  asset: { type: String, required: true },
  amountRaw: { type: String, required: true, match: /^\\d+$/ },
  decimals: { type: Number, required: true, min: 0, max: 30 },
  idempotencyKey: { type: String, required: true },
  label: { type: String, default: "Sandbox demo credit", maxlength: 80 }
}, { timestamps: true });

demoCreditSchema.index({ userId: 1, network: 1, asset: 1, idempotencyKey: 1 }, { unique: true });
export default model("DemoCredit", demoCreditSchema);
