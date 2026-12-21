import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override State<HomeScreen> createState()=>_HomeScreenState();
}
class _HomeScreenState extends State<HomeScreen> {
  static const _baseUrl=String.fromEnvironment('API_BASE_URL',defaultValue:'https://flash-usdt-2.onrender.com');
  final _address=TextEditingController();
  Map<String,dynamic>? _result;
  bool _loading=false;
  String? _error;
  @override void dispose(){_address.dispose();super.dispose();}
  Future<void> _loadBalance() async {
    final token=context.read<authprovider>().token;
    if(token==null){setState(()=>_error='Please sign in again.');return;}
    if(_address.text.trim().isEmpty){setState(()=>_error='Enter a public TRON address.');return;}
    setState((){_loading=true;_error=null;});
    try {
      final uri=Uri.parse('$_baseUrl/api/token/balance').replace(queryParameters:{'address':_address.text.trim()});
      final response=await http.get(uri,headers:{'Authorization':'Bearer $token'}).timeout(const Duration(seconds:25));
      final data=jsonDecode(response.body) as Map<String,dynamic>;
      if(response.statusCode!=200)throw Exception(data['message']?.toString()??'Balance lookup failed');
      if(!mounted)return;setState(()=>_result=data);
    } catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
    finally{if(mounted)setState(()=>_loading=false);}
  }
  @override Widget build(BuildContext context) {
    final auth=context.watch<authprovider>();
    return Scaffold(backgroundColor:const Color(0xFF110336),body:SafeArea(child:ListView(padding:const EdgeInsets.all(20),children:[
      Text('Hello, ${auth.name??'User'}',style:const TextStyle(color:Colors.white,fontSize:24,fontWeight:FontWeight.bold)),
      const SizedBox(height:8),
      const Text('TRON testnet token balance',style:TextStyle(color:Colors.white70)),
      const SizedBox(height:24),
      TextField(controller:_address,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Public TRON address',labelStyle:TextStyle(color:Colors.white70),hintText:'T...',hintStyle:TextStyle(color:Colors.white38),enabledBorder:OutlineInputBorder(borderSide:BorderSide(color:Colors.white38)),focusedBorder:OutlineInputBorder(borderSide:BorderSide(color:Colors.blue)))),
      const SizedBox(height:12),
      FilledButton(onPressed:_loading?null:_loadBalance,child:_loading?const CircularProgressIndicator():const Text('Verify on-chain balance')),
      if(_error!=null)Padding(padding:const EdgeInsets.only(top:12),child:Text(_error!,style:const TextStyle(color:Colors.redAccent))),
      if(_result!=null)Card(color:const Color(0xFF21124D),child:Padding(padding:const EdgeInsets.all(18),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Text('${_result!['name']} (${_result!['symbol']})',style:const TextStyle(color:Colors.white,fontSize:18,fontWeight:FontWeight.bold)),
        const SizedBox(height:8),
        Text('${_result!['balance']}',style:const TextStyle(color:Colors.white,fontSize:32,fontWeight:FontWeight.bold)),
        Text('Network: ${_result!['network']}',style:const TextStyle(color:Colors.white70)),
        Text('Contract: ${_result!['contractAddress']}',style:const TextStyle(color:Colors.white70)),
        Text('Address: ${_result!['address']}',style:const TextStyle(color:Colors.white70)),
        Text('Raw units: ${_result!['rawBalance']}',style:const TextStyle(color:Colors.white70)),
      ]))),
      const SizedBox(height:18),
      const Text('Balances are read from the configured on-chain contract. No sample balance is displayed as a real asset.',style:TextStyle(color:Colors.white60)),
      const SizedBox(height:12),
      TextButton(onPressed:()=>auth.logout(),child:const Text('Sign out')),
    ])));
  }
}
