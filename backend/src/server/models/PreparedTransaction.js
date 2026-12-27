import { Schema, model } from "mongoose";
const preparedTransactionSchema=new Schema({
 txID:{type:String,required:true,unique:true,index:true},userId:{type:Schema.Types.ObjectId,ref:"User",required:true,index:true},
 action:{type:String,enum:["transfer","token-withdraw","mint","burn","approve","transferFrom","trx-transfer","vexaswap","vexaswap-create-pool","vexaswap-add-liquidity","vexaswap-remove-liquidity"],required:true},
 network:{type:String,required:true},chainId:{type:String,required:true},signerAddress:{type:String,required:true},
 contractAddress:{type:String,default:null},operation:{type:Schema.Types.Mixed,default:null},signedTransaction:{type:Schema.Types.Mixed,default:null},status:{type:String,enum:["prepared","signing","signed","broadcasting","broadcast_unknown","submitted","confirmed","failed","rejected","expired"],default:"prepared"},
 blockNumber:{type:Number,default:null},blockTimeStamp:{type:Date,default:null},failureReason:{type:String,default:null},
 expiresAt:{type:Date,required:true,index:true}
},{timestamps:true});
export default model("PreparedTransaction",preparedTransactionSchema);
