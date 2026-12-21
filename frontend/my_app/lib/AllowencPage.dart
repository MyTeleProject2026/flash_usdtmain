import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';

class AllowancePage extends StatefulWidget {
  const AllowancePage({super.key});
  @override State<AllowancePage> createState()=>_AllowancePageState();
}
class _AllowancePageState extends State<AllowancePage> {
  static const _baseUrl=String.fromEnvironment('API_BASE_URL',defaultValue:'https://flash-usdt-2.onrender.com');
  final _owner=TextEditingController(),_spender=TextEditingController();
  Map<String,dynamic>? _data;bool _loading=false;String? _error;
  @override void dispose(){_owner.dispose();_spender.dispose();super.dispose();}
  Future<void> _check() async {
    final token=context.read<authprovider>().token;
    if(token==null){setState(()=>_error='Please sign in again.');return;}
    setState((){_loading=true;_error=null;});
    try{
      final uri=Uri.parse('$_baseUrl/api/token/allowance').replace(queryParameters:{'owner':_owner.text.trim(),'spender':_spender.text.trim()});
      final r=await http.get(uri,headers:{'Authorization':'Bearer $token'}).timeout(const Duration(seconds:25));
      final body=jsonDecode(r.body) as Map<String,dynamic>;
      if(r.statusCode!=200)throw Exception(body['message']?.toString()??'Allowance lookup failed');
      if(mounted)setState(()=>_data=body);
    }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
    finally{if(mounted)setState(()=>_loading=false);}
  }
  @override Widget build(BuildContext context)=>Scaffold(
    backgroundColor:const Color(0xFF110336),appBar:AppBar(title:const Text('Allowance lookup'),backgroundColor:const Color(0xFF29025A)),
    body:ListView(padding:const EdgeInsets.all(20),children:[
      const Text('Read the current on-chain allowance. This screen does not approve or change spending permissions.',style:TextStyle(color:Colors.white70)),
      const SizedBox(height:18),
      TextField(controller:_owner,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Token owner address',labelStyle:TextStyle(color:Colors.white70))),
      const SizedBox(height:12),
      TextField(controller:_spender,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Spender address',labelStyle:TextStyle(color:Colors.white70))),
      const SizedBox(height:16),
      FilledButton(onPressed:_loading?null:_check,child:_loading?const CircularProgressIndicator():const Text('Check allowance')),
      if(_error!=null)Text(_error!,style:const TextStyle(color:Colors.redAccent)),
      if(_data!=null)Card(color:const Color(0xFF21124D),child:Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Text('Allowance: ${_data!['allowance']}',style:const TextStyle(color:Colors.white,fontSize:22)),
        Text('Network: ${_data!['network']}',style:const TextStyle(color:Colors.white70)),
        Text('Contract: ${_data!['contractAddress']}',style:const TextStyle(color:Colors.white70)),
        Text('Raw units: ${_data!['rawAllowance']}',style:const TextStyle(color:Colors.white70)),
      ]))),
    ]),
  );
}
