import { Schema, model } from "mongoose";

const walletBackupSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
  ciphertext: { type: String, required: true, maxlength: 12000 },
  iv: { type: String, required: true, maxlength: 64 },
  salt: { type: String, required: true, maxlength: 128 },
  kdfIterations: { type: Number, required: true, min: 100000, max: 2000000 },
  version: { type: Number, required: true, enum: [1] }
}, { timestamps: true, versionKey: false });

export default model("WalletBackup", walletBackupSchema);
