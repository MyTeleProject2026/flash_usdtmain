import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class VexaSwapScreen extends StatefulWidget {
  const VexaSwapScreen({super.key});
  @override State<VexaSwapScreen> createState()=>_VexaSwapScreenState();
}
class _VexaSwapScreenState extends State<VexaSwapScreen> {
  static const _canonicalUsdt='TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  final _amount=TextEditingController();
  final _recipient=TextEditingController();
  final _liquidityAmount0=TextEditingController();
  final _liquidityAmount1=TextEditingController();
  final _liquidityShares=TextEditingController();
  List<Map<String,dynamic>> _tokens=[];
  Map<String,dynamic>? _quote,_capabilities,_poolInfo;
  String? _from,_to,_error,_message,_quotedAmount;
  int _slippage=100;
  bool _busy=false,_approving=false,_swapping=false,_poolBusy=false;
  String addr(Map<String,dynamic>? t)=>t?['contractAddress']?.toString()??'';
  String symbol(Map<String,dynamic>? t)=>t?['symbol']?.toString()??'TOKEN';
  Map<String,dynamic>? token(String? a){for(final t in _tokens){if(addr(t)==a)return t;}return null;}
  Map<String,dynamic>? tokenByAddress(String? a){for(final t in _tokens){if(addr(t).toLowerCase()==(a??'').toLowerCase())return t;}return null;}
  int decimals(Map<String,dynamic>? t)=>int.tryParse(t?['decimals']?.toString()??'')??6;
  @override void initState(){super.initState();WidgetsBinding.instance.addPostFrameCallback((_)=>load());}
  @override void dispose(){_amount.dispose();_recipient.dispose();_liquidityAmount0.dispose();_liquidityAmount1.dispose();_liquidityShares.dispose();super.dispose();}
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
  Future<void> checkPool()async{
    final a=token(_from),b=token(_to);
    if(a==null||b==null)return;
    setState(()=>_poolBusy=true);
    try{
      final auth=context.read<authprovider>();
      final signer=auth.walletAddress;
      if(signer==null)throw Exception('Import or restore your wallet before checking your LP share balance.');
      final info=await auth.getVexaSwapPoolInfo(
        tokenA:addr(a),tokenB:addr(b),signerAddress:signer,
      );
      if(mounted)setState(()=>_poolInfo=info);
    }catch(e){
      if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));
    }finally{if(mounted)setState(()=>_poolBusy=false);}
  }

  Future<void> createPool()async{
    final a=token(_from),b=token(_to);
    if(a==null||b==null)return;
    setState(()=>_poolBusy=true);
    try{
      final auth=context.read<authprovider>();
      final result=await auth.executeTokenAction('vexaswap-create-pool',{
        'tokenA':addr(a),'tokenB':addr(b),
      });
      if(result['confirmed']!=true)throw Exception(result['message']??'Pool creation is not confirmed yet.');
      if(mounted)setState(()=>_message='VexaSwap pool creation confirmed. The empty pool is now registered on-chain.');
      await checkPool();
    }catch(e){
      if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));
    }finally{if(mounted)setState(()=>_poolBusy=false);}
  }

  Future<void> addLiquidity()async{
    final info=_poolInfo;
    if(info==null||info['exists']!=true)return;
    setState(()=>_poolBusy=true);
    try{
      final auth=context.read<authprovider>();
      final wallet=auth.walletAddress;
      if(wallet==null)throw Exception('Import or restore your wallet first.');
      final token0=tokenByAddress(info['token0']?.toString());
      final token1=tokenByAddress(info['token1']?.toString());
      if(token0==null||token1==null)throw Exception('Register both pool tokens in the wallet before adding liquidity.');
      final d0=await tokenDecimals(token0),d1=await tokenDecimals(token1);
      final amount0=authprovider.parseUnits(_liquidityAmount0.text.trim(),d0);
      final amount1=authprovider.parseUnits(_liquidityAmount1.text.trim(),d1);
      if(BigInt.parse(amount0)<=BigInt.zero||BigInt.parse(amount1)<=BigInt.zero)throw Exception('Enter positive amounts for both pool assets.');
      for(final item in [
        {'token':token0,'raw':amount0,'label':'first'},
        {'token':token1,'raw':amount1,'label':'second'},
      ]){
        final selected=item['token'] as Map<String,dynamic>;
        final raw=item['raw'] as String;
        var balanceRaw=BigInt.tryParse(selected['rawBalance']?.toString()??'');
        if(balanceRaw==null){
          final balance=await auth.getTokenBalance(wallet,contractAddress:addr(selected));
          balanceRaw=BigInt.tryParse(balance['rawBalance']?.toString()??'');
        }
        if(balanceRaw==null||balanceRaw<BigInt.parse(raw))throw Exception('Insufficient or unavailable balance for '+symbol(selected)+'.');
        final allowance=await auth.getTokenAllowance(wallet,info['poolAddress'].toString(),contractAddress:addr(selected));
        final allowanceRaw=BigInt.tryParse(allowance['rawAllowance']?.toString()??'0')??BigInt.zero;
        if(allowanceRaw<BigInt.parse(raw)){
          final approval=await auth.executeTokenAction('approve',{
            'contractAddress':addr(selected),'ownerAddress':wallet,
            'spenderAddress':info['poolAddress'],'amountRaw':raw,
          });
          if(approval['confirmed']!=true)throw Exception('Exact '+symbol(selected)+' pool approval is not confirmed yet.');
        }
      }
      final result=await auth.executeTokenAction('vexaswap-add-liquidity',{
        'tokenA':info['token0'],'tokenB':info['token1'],
        'amount0Raw':amount0,'amount1Raw':amount1,'slippageBps':_slippage,
      });
      if(result['confirmed']!=true||result['vexaSwapEffect']?['verified']!=true){
        throw Exception(result['message']??'Liquidity deposit has not been verified against updated pool reserves.');
      }
      if(mounted)setState(()=>_message='Liquidity deposit confirmed. The pool reserves and LP supply were verified on-chain.');
      await checkPool();
    }catch(e){
      if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));
    }finally{if(mounted)setState(()=>_poolBusy=false);}
  }

  Future<void> removeLiquidity()async{
    final info=_poolInfo;
    if(info==null||info['exists']!=true)return;
    setState(()=>_poolBusy=true);
    try{
      final auth=context.read<authprovider>();
      final wallet=auth.walletAddress;
      if(wallet==null)throw Exception('Import or restore your wallet first.');
      final liquidity=authprovider.parseUnits(_liquidityShares.text.trim(),18);
      final available=BigInt.tryParse(info['lpBalanceRaw']?.toString()??'0')??BigInt.zero;
      if(BigInt.parse(liquidity)<=BigInt.zero||BigInt.parse(liquidity)>available){
        throw Exception('Enter a positive LP amount no greater than your verified LP share balance.');
      }
      final result=await auth.executeTokenAction('vexaswap-remove-liquidity',{
        'tokenA':info['token0'],'tokenB':info['token1'],
        'liquidityRaw':liquidity,'slippageBps':_slippage,
      });
      if(result['confirmed']!=true||result['vexaSwapEffect']?['verified']!=true){
        throw Exception(result['message']??'LP withdrawal has not been verified against updated pool reserves.');
      }
      if(mounted)setState(()=>_message='LP withdrawal confirmed. Pool reserves and LP supply were verified on-chain.');
      await checkPool();
    }catch(e){
      if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));
    }finally{if(mounted)setState(()=>_poolBusy=false);}
  }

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
      if(_recipient.text.trim().isNotEmpty&&addr(b).toLowerCase()!=_canonicalUsdt.toLowerCase()){
        throw Exception('External recipient delivery requires the exact canonical TRON Tether USDT contract as the output token. Select canonical USDT before swapping.');
      }
      final fresh=await auth.getVexaSwapQuote(tokenIn:addr(a),tokenOut:addr(b),amountInRaw:raw,signerAddress:auth.walletAddress!);
      if(fresh['requiresApproval']==true)throw Exception('Router allowance is insufficient. Confirm the exact approval first.');
      final result=await auth.executeTokenAction('vexaswap',{'tokenIn':addr(a),'tokenOut':addr(b),'amountInRaw':raw,'minAmountOutRaw':minOut(fresh['amountOutRaw'].toString()),'slippageBps':_slippage});
      if(result['confirmed']==true&&result['actualAmountOutRaw']!=null){
        final actualRaw=result['actualAmountOutRaw'].toString();
        final received=formatRaw(actualRaw,await tokenDecimals(b));
        final swapHash=result['transactionHash']?.toString()??'';
        final recipient=_recipient.text.trim();
        if(recipient.isNotEmpty){
          if(addr(b).toLowerCase()!=_canonicalUsdt.toLowerCase()){
            throw Exception('External recipient delivery is enabled only for the canonical TRON Tether USDT contract. A custom token with a USDT symbol is not sufficient.');
          }
          if(mounted)setState(()=>_quote=null);
          final transfer=await auth.executeTokenAction('transfer',{
            'contractAddress':addr(b),
            'recipientAddress':recipient,
            'amountRaw':actualRaw,
          });
          if(transfer['confirmed']!=true||transfer['effectVerification']?['verified']!=true){
            throw Exception('The swap was confirmed and '+received+' USDT reached your wallet, but the separate recipient transfer is not yet confirmed and verified. Swap TX: '+swapHash+'. Transfer TX: '+(transfer['transactionHash']?.toString()??'not available'));
          }
          if(mounted)setState(()=>_message='Swap and external USDT transfer both confirmed. Actual amount sent: '+received+' USDT. Recipient: '+recipient+'. Swap TX: '+swapHash+'. Transfer TX: '+(transfer['transactionHash']?.toString()??''));
        }else if(mounted){
          setState(()=>_message='Confirmed swap. Actual received: '+received+' '+symbol(b)+'. TX: '+swapHash);
        }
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
      _poolInfo=null;
      _error=null;
    }),
  );
  @override Widget build(BuildContext context){
    final q=_quote,b=token(_to);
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
          TextField(controller:_recipient,style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Optional external TRON recipient',hintText:'Leave empty to keep the swap output in this wallet')),
          const SizedBox(height:6),
          const VexaNotice(message:'If a recipient is entered, VexaWallet first completes the swap, then sends the actual received canonical Tether USDT in a separate transaction. Both transactions must be confirmed. Custom tokens cannot be delivered as official USDT.'),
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
            if(!needsApproval)FilledButton.icon(onPressed:!canSwap||_swapping?null:swap,icon:const Icon(Icons.swap_horiz_rounded),label:Text(_swapping?'Signing and confirming…':(_recipient.text.trim().isEmpty?'Review and swap locally':'Review swap and send canonical USDT'))),
          ])),
        ],
        const SizedBox(height:18),
        const VexaSectionTitle('Liquidity pools',subtitle:'Create a token pair and add real on-chain reserves. Swaps are possible only after a pool is funded.'),
        VexaPanel(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          FilledButton.icon(
            onPressed:_poolBusy||_from==null||_to==null?null:checkPool,
            icon:_poolBusy?const SizedBox(width:16,height:16,child:CircularProgressIndicator(strokeWidth:2)):const Icon(Icons.water_drop_outlined),
            label:const Text('Check selected pair pool'),
          ),
          if(_poolInfo?['exists']!=true&&_poolInfo!=null)...[
            const SizedBox(height:10),
            const VexaNotice(message:'No pool exists for this pair yet. Creating a pool registers the pair only; it does not create reserves or guarantee a market price.'),
            const SizedBox(height:10),
            FilledButton.icon(
              onPressed:_poolBusy||_capabilities?['vexaswapPoolCreate']!=true?null:createPool,
              icon:const Icon(Icons.add_circle_outline_rounded),
              label:const Text('Create empty pool on-chain'),
            ),
          ],
          if(_poolInfo?['exists']==true)...[
            const SizedBox(height:12),
            VexaInfoRow(label:'Pool contract',value:_poolInfo?['poolAddress']?.toString()??'—',icon:Icons.account_tree_outlined),
            const SizedBox(height:8),
            VexaInfoRow(label:'Asset 0 reserve',value:formatRaw(_poolInfo?['reserve0Raw']?.toString()??'0',decimals(tokenByAddress(_poolInfo?['token0']?.toString())))+' '+symbol(tokenByAddress(_poolInfo?['token0']?.toString())),icon:Icons.water_outlined),
            const SizedBox(height:8),
            VexaInfoRow(label:'Asset 1 reserve',value:formatRaw(_poolInfo?['reserve1Raw']?.toString()??'0',decimals(tokenByAddress(_poolInfo?['token1']?.toString())))+' '+symbol(tokenByAddress(_poolInfo?['token1']?.toString())),icon:Icons.water_outlined),
            const SizedBox(height:8),
            VexaInfoRow(label:'Your LP shares',value:_poolInfo?['lpBalanceRaw']?.toString()??'Not loaded',icon:Icons.pie_chart_outline_rounded),
            const Divider(color:Colors.white12,height:22),
            const Text('ADD LIQUIDITY',style:TextStyle(color:VexaColors.cyan,fontSize:10,fontWeight:FontWeight.w700,letterSpacing:1)),
            const SizedBox(height:10),
            Text('Asset 0 · '+symbol(tokenByAddress(_poolInfo?['token0']?.toString())),style:const TextStyle(color:Colors.white,fontSize:11)),
            TextField(controller:_liquidityAmount0,keyboardType:const TextInputType.numberWithOptions(decimal:true),style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Asset 0 amount')),
            const SizedBox(height:10),
            Text('Asset 1 · '+symbol(tokenByAddress(_poolInfo?['token1']?.toString())),style:const TextStyle(color:Colors.white,fontSize:11)),
            TextField(controller:_liquidityAmount1,keyboardType:const TextInputType.numberWithOptions(decimal:true),style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'Asset 1 amount')),
            const SizedBox(height:12),
            const VexaNotice(message:'You will approve each exact token amount to the pool, then sign the liquidity deposit locally. LP shares represent a claim on pool reserves and carry market, volatility and smart-contract risk.'),
            const SizedBox(height:12),
            FilledButton.icon(
              onPressed:_poolBusy||_capabilities?['vexaswapLiquidity']!=true?null:addLiquidity,
              icon:_poolBusy?const SizedBox(width:16,height:16,child:CircularProgressIndicator(strokeWidth:2)):const Icon(Icons.add_chart_rounded),
              label:const Text('Approve and add liquidity'),
            ),
            const Divider(color:Colors.white12,height:24),
            const Text('REMOVE LIQUIDITY',style:TextStyle(color:VexaColors.cyan,fontSize:10,fontWeight:FontWeight.w700,letterSpacing:1)),
            const SizedBox(height:8),
            Text('LP balance: '+formatRaw(_poolInfo?['lpBalanceRaw']?.toString()??'0',18)+' VEXA-LP',style:const TextStyle(color:VexaColors.muted,fontSize:10)),
            TextField(controller:_liquidityShares,keyboardType:const TextInputType.numberWithOptions(decimal:true),style:const TextStyle(color:Colors.white),decoration:const InputDecoration(labelText:'LP shares to withdraw')),
            const SizedBox(height:12),
            FilledButton.icon(
              onPressed:_poolBusy||_capabilities?['vexaswapLiquidityWithdraw']!=true?null:removeLiquidity,
              icon:_poolBusy?const SizedBox(width:16,height:16,child:CircularProgressIndicator(strokeWidth:2)):const Icon(Icons.remove_circle_outline_rounded),
              label:const Text('Withdraw LP shares'),
            ),
          ],
        ])),
        if(_tokens.isEmpty&&!_busy)const VexaNotice(message:'No registered tokens. Add custom TRC-20 contracts from the Home screen first.'),
        if(_error!=null)Padding(padding:const EdgeInsets.only(top:12),child:VexaNotice(message:_error!,icon:Icons.error_outline_rounded,color:Colors.orangeAccent)),
        if(_message!=null)Padding(padding:const EdgeInsets.only(top:12),child:VexaNotice(message:_message!)),
        TextButton.icon(onPressed:_busy?null:load,icon:const Icon(Icons.refresh_rounded),label:const Text('Refresh token list')),
      ])),
    );
  }
}
