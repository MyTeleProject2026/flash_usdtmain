import { Schema, model } from "mongoose";
const walletRequestSchema = new Schema({
 actionId:{type:String,required:true,unique:true,index:true}, userId:{type:Schema.Types.ObjectId,ref:"User",required:true,index:true},
 action:{type:String,enum:["login","sign"],required:true}, network:{type:String,required:true}, chainId:{type:String,required:true},
 signerAddress:{type:String,default:null}, txID:{type:String,default:null}, preparedTransactionId:{type:Schema.Types.ObjectId,ref:"PreparedTransaction",default:null}, method:{type:String,default:null},
 callback:{type:Schema.Types.Mixed,default:null}, callbackTokenHash:{type:String,required:true,select:false}, status:{type:String,enum:["pending","callback_received","expired"],default:"pending"},
 expiresAt:{type:Date,required:true,index:{expires:0}}
},{timestamps:true});
export default model("WalletRequest",walletRequestSchema);
