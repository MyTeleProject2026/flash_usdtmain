import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class VexaSwapScreen extends StatefulWidget {
  const VexaSwapScreen({super.key});
  @override State<VexaSwapScreen> createState()=>_VexaSwapScreenState();
}
class _VexaSwapScreenState extends State<VexaSwapScreen> {
  final _amount=TextEditingController();
  List<Map<String,dynamic>> _tokens=[];
  Map<String,dynamic>? _quote,_capabilities;
  String? _from,_to,_error,_message,_quotedAmount;
  int _slippage=100;
  bool _busy=false,_approving=false,_swapping=false;
  String addr(Map<String,dynamic>? t)=>t?['contractAddress']?.toString()??'';
  String symbol(Map<String,dynamic>? t)=>t?['symbol']?.toString()??'TOKEN';
  Map<String,dynamic>? token(String? a){for(final t in _tokens){if(addr(t)==a)return t;}return null;}
  int decimals(Map<String,dynamic>? t)=>int.tryParse(t?['decimals']?.toString()??'')??6;
  @override void initState(){super.initState();WidgetsBinding.instance.addPostFrameCallback((_)=>load());}
  @override void dispose(){_amount.dispose();super.dispose();}
  Future<void> load()async{
    setState(()=>_busy=true);
    try{
      final auth=context.read<authprovider>();
      final values=await Future.wait([auth.getConfiguredTokens(),auth.getSavedCustomTokens(network:auth.selectedNetwork),auth.getWalletCapabilities()]);
      final all=<Map<String,dynamic>>[...(values[0] as List<Map<String,dynamic>>),...(values[1] as List<Map<String,dynamic>>)];
      final seen=<String>{};
      final tokens=all.where((t)=>addr(t).isNotEmpty&&seen.add(addr(t).toLowerCase())).toList();
      if(!mounted)return;
      setState((){
        _tokens=tokens;_capabilities=values[2] as Map<String,dynamic>;
        _from??=tokens.isEmpty?null:addr(tokens.first);
        if(_to==null&&tokens.length>1){
          Map<String,dynamic>? stable;
          for(final t in tokens){if(symbol(t).toUpperCase()=='USDT'){stable=t;break;}}
          _to=addr(stable??tokens[1]);
        }
      });
    }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<int> tokenDecimals(Map<String,dynamic>? t)async{
    final d=int.tryParse(t?['decimals']?.toString()??'');
    if(d!=null&&d>=0&&d<=30)return d;
    return context.read<authprovider>().getTokenDecimals(contractAddress:addr(t));
  }
  String formatRaw(String raw,int d){
    final n=BigInt.parse(raw),scale=BigInt.from(10).pow(d);
    var f=(n%scale).toString().padLeft(d,'0');
    while(f.endsWith('0')&&f.isNotEmpty){f=f.substring(0,f.length-1);}
    return f.isEmpty?(n~/scale).toString():'${n~/scale}.$f';
  }
  String minOut(String raw)=>(BigInt.parse(raw)*BigInt.from(10000-_slippage)~/BigInt.from(10000)).toString();
  Future<void> quote()async{
    final a=token(_from),b=token(_to);
    if(a==null||b==null){setState(()=>_error='Select two registered token contracts.');return;}
    if(addr(a).toLowerCase()==addr(b).toLowerCase()){setState(()=>_error='Choose two different tokens.');return;}
    setState(()=>_busy=true);
    try{
      final auth=context.read<authprovider>(),wallet=auth.walletAddress;
      if(wallet==null)throw Exception('Import or restore your wallet first.');
      final d=await tokenDecimals(a),raw=authprovider.parseUnits(_amount.text.trim(),d);
      if(BigInt.parse(raw)<=BigInt.zero)throw Exception('Enter an amount greater than zero.');
      BigInt? available=BigInt.tryParse(a['rawBalance']?.toString()??'');
      if(available==null){
        final balance=await auth.getTokenBalance(wallet,contractAddress:addr(a));
        available=BigInt.tryParse(balance['rawBalance']?.toString()??'');
      }
      if(available==null)throw Exception('The input-token balance is unavailable. Refresh the token registry before swapping.');
      if(available<BigInt.parse(raw))throw Exception('Insufficient '+symbol(a)+' balance.');
      final q=await auth.getVexaSwapQuote(tokenIn:addr(a),tokenOut:addr(b),amountInRaw:raw,signerAddress:wallet);
      if(!mounted)return;
      setState(() {
        _quote=q;
        _quotedAmount=_amount.text.trim();
        _error=null;
        _message=null;
      });
    }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> approve()async{
    final a=token(_from),q=_quote;if(a==null||q==null)return;
    setState(()=>_approving=true);
    try{
      if(_quotedAmount!=_amount.text.trim())throw Exception('Amount changed. Request a new quote.');
      final auth=context.read<authprovider>(),d=await tokenDecimals(a);
      final raw=authprovider.parseUnits(_amount.text.trim(),d);
      final result=await auth.executeTokenAction('approve',{'contractAddress':addr(a),'ownerAddress':auth.walletAddress,'spenderAddress':q['routerAddress'],'amountRaw':raw});
      if(result['confirmed']!=true)throw Exception(result['message']??'Approval is not confirmed yet.');
      if(mounted)setState(()=>_message='Exact router approval confirmed. Refreshing quote and allowance.');
      await quote();
    }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
    finally{if(mounted)setState(()=>_approving=false);}
  }
  Future<void> swap()async{
    final a=token(_from),b=token(_to),q=_quote;if(a==null||b==null||q==null)return;
    setState(()=>_swapping=true);
    try{
      if(_quotedAmount!=_amount.text.trim())throw Exception('Amount changed. Request a new quote.');
      final auth=context.read<authprovider>(),d=await tokenDecimals(a);
      final raw=authprovider.parseUnits(_amount.text.trim(),d);
      final fresh=await auth.getVexaSwapQuote(tokenIn:addr(a),tokenOut:addr(b),amountInRaw:raw,signerAddress:auth.walletAddress!);
      if(fresh['requiresApproval']==true)throw Exception('Router allowance is insufficient. Confirm the exact approval first.');
      final result=await auth.executeTokenAction('vexaswap',{'tokenIn':addr(a),'tokenOut':addr(b),'amountInRaw':raw,'minAmountOutRaw':minOut(fresh['amountOutRaw'].toString()),'slippageBps':_slippage});
      if(result['confirmed']==true&&result['actualAmountOutRaw']!=null){
        final received=formatRaw(result['actualAmountOutRaw'].toString(),await tokenDecimals(b));
        if(mounted)setState(()=>_message='Confirmed swap. Actual received: '+received+' '+symbol(b)+'. TX: '+(result['transactionHash']?.toString()??''));
        _quote=null;await load();
      }else if(mounted)setState(()=>_message='Swap submitted but actual output is not yet receipt-verified. Do not count the quote as received funds. TX: '+(result['transactionHash']?.toString()??''));
    }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
    finally{if(mounted)setState(()=>_swapping=false);}
  }
  Widget selector(String label,String? value,ValueChanged<String?> changed)=>DropdownButtonFormField<String>(
    value:value,isExpanded:true,dropdownColor:VexaColors.panel,decoration:InputDecoration(labelText:label),
    items:_tokens.map((t)=>DropdownMenuItem(value:addr(t),child:Text(symbol(t)+' · '+(t['name']?.toString()??'Token'),overflow:TextOverflow.ellipsis))).toList(),
    onChanged:_busy?null:(v)=>setState(() {
      changed(v);
      _quote=null;
      _error=null;
    }),
  );
  @override Widget build(BuildContext context){
    final q=_quote,a=token(_from),b=token(_to);
    final output=q==null||b==null?'—':formatRaw(q['amountOutRaw'].toString(),decimals(b));
    final minimum=q==null||b==null?'—':formatRaw(minOut(q['amountOutRaw'].toString()),decimals(b));
    final needsApproval=q?['requiresApproval']==true;
    final canSwap=_capabilities?['vexaswapSwap']==true;
    return Scaffold(
      backgroundColor:VexaColors.navy,
      appBar:AppBar(title:const Text('VexaSwap'),backgroundColor:VexaColors.deep),
      body:VexaBackground(child:ListView(padding:const EdgeInsets.all(18),children:[
        const VexaPageIntro(icon:Icons.currency_exchange_rounded,title:'Swap TRC-20 tokens',subtitle:'VexaWallet-owned pools. Quotes are calculated from on-chain reserves and actual pool liquidity.'),
        if(_capabilities?['vexaswapEnabled']!=true)const VexaNotice(message:'VexaSwap contracts are not configured on the active network. Quotes and swaps remain unavailable until factory/router deployment and verification.',color:Colors.orangeAccent),
        VexaPanel(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          selector('Pay token',_from,(v)=>_from=v),const SizedBox(height:12),
          TextField(controller:_amount,style:const TextStyle(color:Colors.white),keyboardType:const TextInputType.numberWithOptions(decimal:true),onChanged:(_){if(_quote!=null)setState(()=>_quote=null);},decoration:const InputDecoration(labelText:'Amount')),
          const SizedBox(height:12),selector('Receive token',_to,(v)=>_to=v),
          const SizedBox(height:12),
          DropdownButtonFormField<int>(value:_slippage,dropdownColor:VexaColors.panel,decoration:const InputDecoration(labelText:'Slippage tolerance'),items:const [50,100,300,500].map((v)=>DropdownMenuItem(value:v,child:Text('${v/100}%'))).toList(),onChanged:(v){if(v!=null)setState(() {
              _slippage=v;
              _quote=null;
            });}),
          const SizedBox(height:14),
          FilledButton.icon(onPressed:_busy||_tokens.length<2?null:quote,icon:const Icon(Icons.calculate_outlined),label:Text(_busy?'Loading…':'Get on-chain quote')),
        ])),
        if(q!=null)...[
          const SizedBox(height:14),
          VexaPanel(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            const Text('VEXASWAP POOL QUOTE',style:TextStyle(color:VexaColors.cyan,fontWeight:FontWeight.w700)),
            const SizedBox(height:12),
            VexaInfoRow(label:'Estimated output',value:output+' '+symbol(b),icon:Icons.call_received_rounded),
            const SizedBox(height:8),VexaInfoRow(label:'Minimum output',value:minimum+' '+symbol(b),icon:Icons.shield_outlined),
            const SizedBox(height:8),VexaInfoRow(label:'Route hops',value:q['hops'].toString(),icon:Icons.route_rounded),
            const SizedBox(height:8),VexaInfoRow(label:'Pool fee',value:'0.30% per hop',icon:Icons.water_drop_outlined),
            const SizedBox(height:8),VexaInfoRow(label:'Router allowance',value:needsApproval?'Approval required':'Sufficient',icon:Icons.verified_user_outlined),
            const SizedBox(height:12),
            const VexaNotice(message:'An external USD market quote is not a redemption promise. Only a solidified transaction receipt and verified output-token transfer prove the amount received.'),
            const SizedBox(height:12),
            if(needsApproval)FilledButton.icon(onPressed:_approving||_swapping?null:approve,icon:const Icon(Icons.verified_user_outlined),label:Text(_approving?'Approving…':'Approve exact input amount')),
            if(!needsApproval)FilledButton.icon(onPressed:!canSwap||_swapping?null:swap,icon:const Icon(Icons.swap_horiz_rounded),label:Text(_swapping?'Signing and confirming…':'Review and swap locally')),
          ])),
        ],
        if(_tokens.isEmpty&&!_busy)const VexaNotice(message:'No registered tokens. Add custom TRC-20 contracts from the Home screen first.'),
        if(_error!=null)Padding(padding:const EdgeInsets.only(top:12),child:VexaNotice(message:_error!,icon:Icons.error_outline_rounded,color:Colors.orangeAccent)),
        if(_message!=null)Padding(padding:const EdgeInsets.only(top:12),child:VexaNotice(message:_message!)),
        TextButton.icon(onPressed:_busy?null:load,icon:const Icon(Icons.refresh_rounded),label:const Text('Refresh token list')),
      ])),
    );
  }
}
