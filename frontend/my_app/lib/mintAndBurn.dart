import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';
import 'package:my_app/vexa_ui.dart';

class SwapScreen extends StatefulWidget{
 const SwapScreen({super.key});
 @override State<SwapScreen> createState()=>_SwapScreenState();
}
class _SwapScreenState extends State<SwapScreen>{
 static const _actions=['transfer','trx-transfer','approve','transferFrom','mint','burn'];
 String _action='transfer';
 final _contract=TextEditingController(),_recipient=TextEditingController(),_owner=TextEditingController(),_spender=TextEditingController(),_amount=TextEditingController();
 bool _busy=false;String? _message;bool? _success;
 @override void dispose(){_contract.dispose();_recipient.dispose();_owner.dispose();_spender.dispose();_amount.dispose();super.dispose();}
 Future<void> _submit()async{
  final auth=context.read<authprovider>(),wallet=auth.walletAddress;
  if(wallet==null){setState(()=>_message='Connect TronLink on the Home tab first.');return;}
  if(_amount.text.trim().isEmpty||int.tryParse(_amount.text.trim())==null||int.parse(_amount.text.trim())<=0){setState(()=>_message='Enter a positive integer amount in the token smallest units.');return;}
  final args=<String,dynamic>{'contractAddress':_contract.text.trim().isEmpty?null:_contract.text.trim()};
  if(_action=='trx-transfer'){args['amountSun']=_amount.text.trim();}else{args['amountRaw']=_amount.text.trim();}
  if(_action=='transfer'||_action=='approve'||_action=='burn')args['ownerAddress']=wallet;
  if(_action=='transfer'||_action=='trx-transfer'||_action=='mint'||_action=='transferFrom')args['recipientAddress']=_recipient.text.trim();
  if(_action=='approve')args['spenderAddress']=_spender.text.trim();
  if(_action=='transferFrom'){args['ownerAddress']=_owner.text.trim();args['spenderAddress']=wallet;}
  setState(()=>_busy=true);_message=null;_success=null;
  try{
   final result=await auth.executeTokenAction(_action,args);
   if(!mounted)return;
   final confirmed=result['confirmed']==true;
   setState((){_success=confirmed;_message=confirmed?'Confirmed on-chain. Transaction: ${result['transactionHash']}':'Submitted but not yet confirmed. Transaction: ${result['transactionHash']}. ${result['message']??''}';});
  }catch(e){if(mounted)setState((){_success=false;_message=e.toString().replaceFirst('Exception: ','');});}
  finally{if(mounted)setState(()=>_busy=false);}
 }
 @override Widget build(BuildContext context){
  final wallet=context.watch<authprovider>().walletAddress;
  return Scaffold(backgroundColor:VexaColors.navy,appBar:AppBar(title:const Text('Token operations'),backgroundColor:VexaColors.deep,elevation:0,leading:const Padding(padding:EdgeInsets.all(10),child:VexaLogo(size:30))),
   body:VexaBackground(child:ListView(padding:const EdgeInsets.fromLTRB(18,18,18,30),children:[
    const VexaSectionTitle('Send & manage tokens',subtitle:'Prepare a transaction and confirm it in your connected wallet'),
    Text('Connected signer: ${wallet??'Not connected'}',style:const TextStyle(color:Colors.white70)),
    const SizedBox(height:14),
    DropdownButtonFormField<String>(value:_action,dropdownColor:const Color(0xFF102B49),decoration:const InputDecoration(labelText:'Operation',labelStyle:TextStyle(color:Colors.white70)),items:_actions.map((a)=>DropdownMenuItem(value:a,child:Text(a))).toList(),onChanged:_busy?null:(v)=>setState(()=>_action=v??'transfer')),
    const SizedBox(height:12),
    TextField(controller:_contract,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'TRC20 contract (optional)',labelStyle:TextStyle(color:Colors.white70))),
    if(_action=='transferFrom')TextField(controller:_owner,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Token owner address',labelStyle:TextStyle(color:Colors.white70))),
    if(_action=='transfer'||_action=='trx-transfer'||_action=='transferFrom'||_action=='mint')TextField(controller:_recipient,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Recipient address',labelStyle:TextStyle(color:Colors.white70))),
    if(_action=='approve')TextField(controller:_spender,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Spender address',labelStyle:TextStyle(color:Colors.white70))),
    TextField(controller:_amount,keyboardType:TextInputType.number,style:const TextStyle(color:Colors.white),decoration:InputDecoration(labelText:_action=='trx-transfer'?'Amount in SUN (1 TRX = 1,000,000 SUN)':'Amount in smallest token units (raw integer)',labelStyle:const TextStyle(color:Colors.white70))),
    const SizedBox(height:10),
    const Text('The wallet will show the transaction for your approval. TRX amounts use SUN. Mint requires contract mint permission; burn must be supported by the token; transferFrom requires allowance. Network confirmation is checked separately.',style:TextStyle(color:Colors.white60)),
    const SizedBox(height:16),
    FilledButton(onPressed:_busy?null:_submit,child:_busy?const CircularProgressIndicator():const Text('Prepare and sign with TronLink')),
    if(_message!=null)Padding(padding:const EdgeInsets.only(top:14),child:Text(_message!,style:TextStyle(color:_success==true?Colors.greenAccent:Colors.orangeAccent))),
   ])));
 }
}
