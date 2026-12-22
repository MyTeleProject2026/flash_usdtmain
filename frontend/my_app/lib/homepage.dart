import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';

class HomeScreen extends StatefulWidget {
 const HomeScreen({super.key});
 @override State<HomeScreen> createState()=>_HomeScreenState();
}
class _HomeScreenState extends State<HomeScreen>{
 static const _baseUrl=String.fromEnvironment('API_BASE_URL',defaultValue:'https://flash-usdt-i41s.onrender.com');
 final _address=TextEditingController(),_contract=TextEditingController();
 Map<String,dynamic>? _token,_native,_history,_simulation;
 bool _loading=false,_connecting=false;
 String? _error;
 @override void didChangeDependencies(){super.didChangeDependencies();final wallet=context.read<authprovider>().walletAddress;if(_address.text.isEmpty&&wallet!=null)_address.text=wallet;}
 @override void dispose(){_address.dispose();_contract.dispose();super.dispose();}
 Future<Map<String,dynamic>> _get(String path,String token)async{
  final r=await http.get(Uri.parse('$_baseUrl$path'),headers:{'Authorization':'Bearer $token','Accept':'application/json'}).timeout(const Duration(seconds:30));
  final data=jsonDecode(r.body) as Map<String,dynamic>;
  if(r.statusCode<200||r.statusCode>=300)throw Exception(data['message']?.toString()??'Request failed (${r.statusCode})');
  return data;
 }
 Future<void> _connect()async{
  setState(()=>_connecting=true);
  try{
   final address=await context.read<authprovider>().connectWallet();
   if(!mounted)return;
   _address.text=address;
   ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Wallet connected. The public address is linked; no private key was shared.')));
   await _refresh();
  }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
  finally{if(mounted)setState(()=>_connecting=false);}
 }
 Future<void> _refresh()async{
  final auth=context.read<authprovider>(),address=_address.text.trim(),token=auth.token;
  if(token==null){setState(()=>_error='Please sign in again.');return;}
  if(address.isEmpty){setState(()=>_error='Connect a wallet or enter a public TRON address.');return;}
  setState((){_loading=true;_error=null;});
  try{
   final q={'address':address};
   if(_contract.text.trim().isNotEmpty)q['contractAddress']=_contract.text.trim();
   final tokenPath=Uri(path:'/api/token/balance',queryParameters:q).toString();
   final nativePath=Uri(path:'/api/token/native-balance',queryParameters:{'address':address}).toString();
   final historyPath=Uri(path:'/api/token/history',queryParameters:{'address':address,'limit':'15'}).toString();
   final results=await Future.wait([_get(nativePath,token),_get(historyPath,token)]);
   Map<String,dynamic>? tokenData;
   String? tokenError;
   try{tokenData=await _get(tokenPath,token);}catch(e){tokenError=e.toString().replaceFirst('Exception: ','');}
   if(!mounted)return;
   setState((){_native=results[0];_history=results[1];_token=tokenData;_error=tokenError;});
  }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
  finally{if(mounted)setState(()=>_loading=false);}
 }
 Future<void> _loadSimulation()async{
  final auth=context.read<authprovider>(),address=_address.text.trim(),token=auth.token;
  if(token==null||address.isEmpty){setState(()=>_error='Sign in and enter a public address to view simulation data.');return;}
  try{
   final data=await _get(Uri(path:'/api/token/simulation/balance',queryParameters:{'address':address}).toString(),token);
   if(mounted)setState(()=>_simulation=data);
  }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
 }
 Widget _line(String label,Object? value)=>Padding(padding:const EdgeInsets.symmetric(vertical:5),child:Row(mainAxisAlignment:MainAxisAlignment.spaceBetween,children:[Expanded(child:Text(label,style:const TextStyle(color:Colors.white70))),Flexible(child:Text(value?.toString()??'—',textAlign:TextAlign.right,style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w600)))]));
 @override Widget build(BuildContext context){
  final auth=context.watch<authprovider>();
  if(_address.text.isEmpty&&auth.walletAddress!=null)_address.text=auth.walletAddress!;
  final txs=(_history?['transactions'] as List? ?? []).cast<Map>();
  final tokenTxs=(_history?['tokenTransactions'] as List? ?? []).cast<Map>();
  return Scaffold(backgroundColor:const Color(0xFF110336),body:SafeArea(child:ListView(padding:const EdgeInsets.all(18),children:[
   Text('Hello, ${auth.name??'User'}',style:const TextStyle(color:Colors.white,fontSize:24,fontWeight:FontWeight.bold)),
   const SizedBox(height:6),const Text('TRON network dashboard',style:TextStyle(color:Colors.white70)),
   const SizedBox(height:18),
   OutlinedButton.icon(onPressed:_connecting?null:_connect,icon:const Icon(Icons.account_balance_wallet),label:Text(_connecting?'Waiting for TronLink…':auth.walletAddress==null?'Connect TronLink wallet':'Connected: ${auth.walletAddress}')),
   const SizedBox(height:12),
   TextField(controller:_address,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Public TRON address',labelStyle:TextStyle(color:Colors.white70),hintText:'T...',hintStyle:TextStyle(color:Colors.white38))),
   const SizedBox(height:10),
   TextField(controller:_contract,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'TRC20 contract address (optional)',labelStyle:TextStyle(color:Colors.white70),hintText:'Uses configured default if empty',hintStyle:TextStyle(color:Colors.white38))),
   const SizedBox(height:12),
   FilledButton(onPressed:_loading?null:_refresh,child:_loading?const SizedBox(width:18,height:18,child:CircularProgressIndicator(strokeWidth:2)):const Text('Refresh on-chain data')),
   if(_error!=null)Padding(padding:const EdgeInsets.only(top:10),child:Text(_error!,style:const TextStyle(color:Colors.redAccent))),
   if(_native!=null)Card(color:const Color(0xFF21124D),child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    const Text('Native TRX',style:TextStyle(color:Colors.white,fontSize:18,fontWeight:FontWeight.bold)),
    _line('Balance',_native!['trx']),_line('Network',_native!['network']),
    const Divider(color:Colors.white24),const Text('Bandwidth',style:TextStyle(color:Colors.white,fontWeight:FontWeight.bold)),
    _line('Free bandwidth used / limit','${_native!['bandwidth']?['freeNetUsed']??0} / ${_native!['bandwidth']?['freeNetLimit']??0}'),
    _line('Staked bandwidth used / limit','${_native!['bandwidth']?['netUsed']??0} / ${_native!['bandwidth']?['netLimit']??0}'),
    const Text('Energy',style:TextStyle(color:Colors.white,fontWeight:FontWeight.bold)),
    _line('Energy used / limit','${_native!['energy']?['energyUsed']??0} / ${_native!['energy']?['energyLimit']??0}'),
   ]))),
   if(_token!=null)Card(color:const Color(0xFF21124D),child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    const Text('TRC20 token balance',style:TextStyle(color:Colors.white,fontSize:18,fontWeight:FontWeight.bold)),
    Text('${_token!['name']} (${_token!['symbol']})',style:const TextStyle(color:Colors.white70)),
    Text('${_token!['balance']}',style:const TextStyle(color:Colors.white,fontSize:30,fontWeight:FontWeight.bold)),
    _line('Decimals',_token!['decimals']),_line('Contract',_token!['contractAddress']),_line('Raw units',_token!['rawBalance']),
   ]))),
   if(_simulation!=null)Card(color:const Color(0xFF3A2A00),child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    const Text('SIMULATION ONLY — NOT ON-CHAIN',style:TextStyle(color:Colors.amberAccent,fontWeight:FontWeight.bold)),
    Text('${_simulation!['balance']} ${_simulation!['symbol']}',style:const TextStyle(color:Colors.white,fontSize:24,fontWeight:FontWeight.bold)),
    Text(_simulation!['notice']?.toString()??'Simulated display value only.',style:const TextStyle(color:Colors.white70)),
   ]))),
   OutlinedButton(onPressed:_loadSimulation,child:const Text('Load separate simulation balance')),
   if(_history!=null)Card(color:const Color(0xFF21124D),child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    const Text('Recent confirmed transactions',style:TextStyle(color:Colors.white,fontSize:18,fontWeight:FontWeight.bold)),
    if(txs.isEmpty&&tokenTxs.isEmpty)const Text('No confirmed history returned for this address.',style:TextStyle(color:Colors.white70)),
    ...txs.take(8).map((tx)=>ListTile(dense:true,contentPadding:EdgeInsets.zero,title:Text(tx['txID']?.toString()??'TRX transaction',maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(color:Colors.white)),subtitle:Text('Block ${tx['blockNumber']??'—'} · ${tx['raw_data']?['contract']?[0]?['type']??'TRX'}',style:const TextStyle(color:Colors.white60)))),
    ...tokenTxs.take(8).map((tx)=>ListTile(dense:true,contentPadding:EdgeInsets.zero,title:Text('${tx['token_info']?['symbol']??'TRC20'} · ${tx['value']??''}',style:const TextStyle(color:Colors.white)),subtitle:Text('${tx['transaction_id']??''}',maxLines:1,overflow:TextOverflow.ellipsis,style:const TextStyle(color:Colors.white60)))),
   ]))),
   const Padding(padding:EdgeInsets.only(top:12),child:Text('All balances and history shown here are fetched from the selected TRON network. Simulated balances are not mixed with on-chain assets.',style:TextStyle(color:Colors.white60))),
   TextButton(onPressed:()=>auth.logout(),child:const Text('Sign out')),
  ])));
 }
}
