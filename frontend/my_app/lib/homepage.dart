import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';
import 'package:my_app/vexa_ui.dart';

class HomeScreen extends StatefulWidget {
 const HomeScreen({super.key, this.onNavigate, this.onOpenOperation});
 final ValueChanged<int>? onNavigate;
 final ValueChanged<String>? onOpenOperation;
 @override State<HomeScreen> createState()=>_HomeScreenState();
}
class _HomeScreenState extends State<HomeScreen>{
 static const _baseUrl=String.fromEnvironment('API_BASE_URL',defaultValue:'https://vexawallet-server.onrender.com');
 final _address=TextEditingController(),_contract=TextEditingController();
 Map<String,dynamic>? _token,_native,_history,_capabilities;
 List<Map<String,dynamic>> _tokens=[],_customTokens=[],_networks=[];
 bool _loading=false,_connectingWallet=false,_customTokenRegistrationEnabled=false;
 String? _error;
 @override void didChangeDependencies(){super.didChangeDependencies();final wallet=context.read<authprovider>().walletAddress;if(_address.text.isEmpty&&wallet!=null)_address.text=wallet;
  final selected=context.read<authprovider>().selectedTokenContract;
  if(_contract.text.isEmpty&&selected!=null)_contract.text=selected;}
 @override void dispose(){_address.dispose();_contract.dispose();super.dispose();}
 Future<Map<String,dynamic>> _get(String path,String token)async{
  var uri=Uri.parse('$_baseUrl$path');
  final selectedNetwork=context.read<authprovider>().selectedNetwork;
  if(uri.path.startsWith('/api/token/')&&uri.path!='/api/token/network'&&selectedNetwork!=null){
   uri=uri.replace(queryParameters:{...uri.queryParameters,'network':selectedNetwork});
  }
  final r=await http.get(uri,headers:{'Authorization':'Bearer $token','Accept':'application/json'}).timeout(const Duration(seconds:30));
  Map<String,dynamic> data={};
  if(r.body.trim().isNotEmpty){
   try{
    final decoded=jsonDecode(r.body);
    if(decoded is Map<String,dynamic>){data=decoded;}
    else if(r.statusCode>=200&&r.statusCode<300){throw Exception('The API returned an unexpected response format.');}
   }on FormatException{
    final type=r.headers['content-type']??'';
    final detail=type.contains('text/html')
      ? 'The API returned an HTML page instead of JSON. Check the Render backend URL and service status.'
      : 'The API returned an invalid JSON response (HTTP ${r.statusCode}).';
    throw Exception(detail);
   }
  }
  if(r.statusCode<200||r.statusCode>=300){
   throw Exception(data['message']?.toString()??'API request failed (HTTP ${r.statusCode}).');
  }
  return data;
 }
 Future<void> _connectWallet() async {
  if (_connectingWallet) return;
  setState(() { _connectingWallet = true; _error = null; });
  try {
   await context.read<authprovider>().connectWallet();
   if (!mounted) return;
   if (_address.text.isEmpty) _address.text = context.read<authprovider>().walletAddress ?? '';
   await _refresh();
  } catch (e) {
   if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
  } finally {
   if (mounted) setState(() => _connectingWallet = false);
  }
 }
 Future<void> _refresh()async{
  final auth=context.read<authprovider>(),address=_address.text.trim(),token=auth.token;
  if(token==null){setState(()=>_error='Please sign in again.');return;}
  if(address.isEmpty){setState(()=>_error='Connect a wallet or enter a public TRON address.');return;}
  setState(() { _loading = true; _error = null; });
  try{
   final networkInfo=await auth.getNetworkConfiguration();
   final configuredNetworks=(networkInfo['availableNetworks'] as List? ?? const [])
     .whereType<Map>().map((item)=>Map<String,dynamic>.from(item)).toList(growable:false);
   final enabledNetworks=configuredNetworks.where((item)=>item['enabled']==true&&item['network']?.toString().isNotEmpty==true).toList();
   final savedNetwork=auth.selectedNetwork;
   final selectedIsEnabled=enabledNetworks.any((item)=>item['network']?.toString()==savedNetwork);
   final defaultNetwork=networkInfo['network']?.toString();
   final nextNetwork=selectedIsEnabled?savedNetwork:
     (enabledNetworks.any((item)=>item['network']?.toString()==defaultNetwork)
       ?defaultNetwork
       :(enabledNetworks.isNotEmpty?enabledNetworks.first['network']?.toString():null));
   if(nextNetwork==null||nextNetwork.isEmpty){
    throw Exception('No enabled network profile is available. Configure TRON_NETWORK_ENABLED and at least one enabled TRON_NETWORKS_JSON profile in Render.');
   }
   if(savedNetwork!=nextNetwork){
    await auth.selectNetwork(nextNetwork);
    if(!mounted)return;
    setState((){
     _networks=configuredNetworks;
     if(savedNetwork!=null){
      _contract.clear();
      _token=null;_native=null;_history=null;_tokens=[];_customTokens=[];
     }
    });
    await _refresh();
    return;
   }
   if(!mounted)return;
   setState(()=>_networks=configuredNetworks);
   final q={'address':address};
   if(_contract.text.trim().isNotEmpty)q['contractAddress']=_contract.text.trim();
   final tokenPath=Uri(path:'/api/token/balance',queryParameters:q).toString();
   final nativePath=Uri(path:'/api/token/native-balance',queryParameters:{'address':address}).toString();
   final historyPath=Uri(path:'/api/token/history',queryParameters:{'address':address,'limit':'15'}).toString();
   final failures=<String>[];
   Future<Map<String,dynamic>?> loadSection(String label,String path) async {
    try {
     return await _get(path,token);
    } catch(e) {
     failures.add('$label: ${e.toString().replaceFirst('Exception: ','')}');
     return null;
    }
   }
   // Keep dashboard sections independent: a history-provider outage must not
   // hide a successfully fetched native or TRC20 balance (and vice versa).
   final results=await Future.wait([
    loadSection('TRX and resources',nativePath),
    loadSection('Recent activity',historyPath),
    loadSection('TRC20 balance',tokenPath),
    loadSection('Configured tokens','/api/token/tokens'),
    loadSection('Wallet permissions','/api/token/capabilities'),
   ]);
   final savedCustomTokens=await auth.getSavedCustomTokens(network:auth.selectedNetwork);
   if(!mounted)return;
   var needsDefaultTokenRefresh=false;
   setState(() {
    _native=results[0]??_native;
    _history=results[1]??_history;
    _token=results[2]??_token;
    if(results[3]!=null){
     final configured=results[3]!['tokens'];
     if(configured is List)_tokens=configured.whereType<Map>().map((item)=>Map<String,dynamic>.from(item)).toList(growable:false);
     _customTokenRegistrationEnabled=results[3]!['customTokenRegistrationEnabled']==true;
    }
    _capabilities=results[4]??_capabilities;
    _customTokens=savedCustomTokens;
    if(_contract.text.trim().isEmpty&&auth.selectedTokenContract==null){
     final options=[..._tokens,..._customTokens].where((item)=>item['available']!=false).toList();
     final first=options.isEmpty?null:options.first;
     final firstAddress=first?['contractAddress']?.toString();
     if(firstAddress!=null&&firstAddress.isNotEmpty){_contract.text=firstAddress;needsDefaultTokenRefresh=true;}
    }
    _error=failures.isEmpty?null:failures.join('\n');
   });
   if(needsDefaultTokenRefresh){
    await auth.selectTokenContract(_contract.text);
    await _refresh();
    return;
   }
  }catch(e){if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));}
  finally{if(mounted)setState(()=>_loading=false);}
 }
 Future<void> _addCustomToken() async {
  final auth=context.read<authprovider>();
  final address=_contract.text.trim();
  if(address.isEmpty){setState(()=>_error='Enter a TRC-20 contract address first.');return;}
  setState(()=>_loading=true);
  try{
   final metadata=await auth.addCustomToken(address);
   if(!mounted)return;
   setState((){
    _error=null;
    _contract.text=metadata['contractAddress']?.toString()??address;
    context.read<authprovider>().selectTokenContract(_contract.text);
   });
   await _refresh();
  }catch(e){
   if(mounted)setState(()=>_error=e.toString().replaceFirst('Exception: ',''));
  }finally{
   if(mounted)setState(()=>_loading=false);
  }
 }
 bool _canRead(String flag)=>_capabilities==null||_capabilities![flag]==true;
 bool _canTokenWrite(String flag)=>_capabilities==null||
   (_capabilities!['writes']==true&&_capabilities!['tokenWrite']==true&&_capabilities![flag]==true);
 bool _canNativeWrite()=>_capabilities==null||
   (_capabilities!['writes']==true&&_capabilities!['nativeWrite']==true&&_capabilities!['trxTransfer']==true);
 Widget _line(String label,Object? value)=>Padding(padding:const EdgeInsets.symmetric(vertical:5),child:Row(mainAxisAlignment:MainAxisAlignment.spaceBetween,children:[Expanded(child:Text(label,style:const TextStyle(color:Colors.white70))),Flexible(child:Text(value?.toString()??'—',textAlign:TextAlign.right,style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w600)))]));
 String _formatAmount(String value) {
  final parts=value.split('.');
  final whole=parts.first.replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+(?!\d))'),(m)=>m[1]!+',');
  return parts.length>1?whole+'.'+parts[1]:whole;
 }
 String _formatUsd(Object? value) {
  if(value==null)return 'Not configured';
  final raw=value.toString().replaceFirst(r'
 @override Widget build(BuildContext context){
  final auth=context.watch<authprovider>();
  final tokenOptions=<String,Map<String,dynamic>>{};
  for(final item in [..._tokens,..._customTokens]){
    final address=item['contractAddress']?.toString()??'';
    if(address.isNotEmpty)tokenOptions.putIfAbsent(address.toLowerCase(),()=>item);
  }
  final availableTokens=tokenOptions.values.toList(growable:false);
  if(_address.text.isEmpty&&auth.walletAddress!=null)_address.text=auth.walletAddress!;
  final txs=(_history?['transactions'] as List? ?? []).cast<Map>();
  final tokenTxs=(_history?['tokenTransactions'] as List? ?? []).cast<Map>();
  final tokenBalance=_token?['balance']?.toString() ?? '—';
  final marketPrice=_token?['marketPriceUsd'];
  final usdValue=_token?['usdValue'];
  final symbol=_token?['symbol']?.toString() ?? 'TOKEN';
  return Scaffold(
    backgroundColor: VexaColors.navy,
    body: VexaBackground(child: SafeArea(child: RefreshIndicator(
      color: VexaColors.cyan, backgroundColor: VexaColors.panel, onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.fromLTRB(18, 14, 18, 110), children: [
        Row(children: [
          const VexaLogo(size: 46), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('VexaWallet', style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
            Text('Welcome back, ${auth.name ?? 'User'}', style: const TextStyle(color: VexaColors.muted, fontSize: 12)),
          ])),
          IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded, color: VexaColors.cyan)),
          IconButton(
            tooltip: 'Transaction history',
            onPressed: () => widget.onNavigate?.call(4),
            icon: const Icon(Icons.receipt_long_outlined, color: VexaColors.muted),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          VexaStatusBadge(
            label: auth.walletAddress == null ? 'Wallet not connected' : 'Wallet connected',
            icon: auth.walletAddress == null ? Icons.link_off_rounded : Icons.link_rounded,
            color: auth.walletAddress == null ? Colors.orangeAccent : VexaColors.green,
          ),
          if (auth.walletAddress == null)
            TextButton.icon(
              onPressed: _connectingWallet || _capabilities?['walletConnect'] == false ? null : _connectWallet,
              icon: _connectingWallet
                  ? const SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.link_rounded, size: 16),
              label: Text(_connectingWallet ? 'Connecting' : 'Connect'),
            ),
          const Spacer(),
          if (_loading) const Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2)),
            SizedBox(width: 7),
            Text('Updating', style: TextStyle(color: VexaColors.muted, fontSize: 11)),
          ]),
        ]),
        const SizedBox(height: 14),
        if (_networks.where((item)=>item['enabled']==true).length > 1) ...[
          DropdownButtonFormField<String>(
            value: _networks.any((item)=>item['enabled']==true&&item['network']?.toString()==auth.selectedNetwork)
                ? auth.selectedNetwork : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Active network',
              helperText: 'Only networks enabled by the platform operator can be selected.',
              prefixIcon: Icon(Icons.hub_outlined),
            ),
            items: _networks.where((item)=>item['enabled']==true).map((item){
              final network=item['network']?.toString()??'';
              final chain=item['chainId']?.toString();
              return DropdownMenuItem<String>(value:network,child:Text(chain==null||chain.isEmpty?network:'$network · $chain',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:_loading?null:(value)async{
              if(value==null)return;
              await auth.selectNetwork(value);
              if(!mounted)return;
              setState((){
                _contract.clear();
                _token=null;_native=null;_history=null;_tokens=[];_customTokens=[];
                _error=null;
              });
              await _refresh();
            },
          ),
          const SizedBox(height:10),
        ],
        if (availableTokens.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: availableTokens.any((item)=>item['available']!=false&&item['contractAddress']?.toString()==_contract.text.trim())
                ? _contract.text.trim() : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Configured token contracts',
              helperText: 'Choose a token configured by the platform operator.',
              prefixIcon: Icon(Icons.token_rounded),
            ),
            items: availableTokens.where((item)=>item['available']!=false).map((item){
              final address=item['contractAddress']?.toString()??'';
              final symbol=item['symbol']?.toString()??'TOKEN';
              return DropdownMenuItem<String>(value:address,child:Text('$symbol · ${address.length>12?address.substring(0,8)+'…'+address.substring(address.length-4):address}',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:(value){_contract.text=value??'';context.read<authprovider>().selectTokenContract(value);if(!_loading)_refresh();},
          ),
          const SizedBox(height:10),
        ],
        TextField(
          controller: _contract,
          style: const TextStyle(color: Colors.white),
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(
            labelText: 'TRC20 token contract (optional)',
            helperText: 'Leave blank to use the default token. Verify the contract on the selected network.',
            prefixIcon: Icon(Icons.token_rounded),
            labelStyle: TextStyle(color: Colors.white70),
            helperStyle: TextStyle(color: VexaColors.muted, fontSize: 10),
          ),
          onSubmitted: (_) => _loading ? null : _refresh(),
        ),
        if(_customTokenRegistrationEnabled)
          Align(alignment: Alignment.centerRight, child: TextButton.icon(
            onPressed: _loading ? null : _addCustomToken,
            icon: const Icon(Icons.add_circle_outline, size: 16),
            label: const Text('Add and verify token'),
          ))
        else
          const Align(alignment: Alignment.centerRight, child: Text(
            'Custom token registration is restricted by the operator.',
            style: TextStyle(color: VexaColors.muted,fontSize:10),
          )),
        const SizedBox(height: 18),
        VexaPanel(
          padding: const EdgeInsets.all(20),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF1269B5), Color(0xFF0B3F78), Color(0xFF09213F)]),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Text('ON-CHAIN TOKEN BALANCE', style: TextStyle(color: Color(0xFFD5EEFF), fontSize: 11, letterSpacing: 1.2, fontWeight: FontWeight.w700)),
              const Spacer(), Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: Colors.white.withOpacity(.12), borderRadius: BorderRadius.circular(20)), child: Text((_token?['network'] ?? _native?['network'] ?? auth.selectedNetwork ?? 'Network not loaded').toString().toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700))),
            ]),
            const SizedBox(height: 15),
            Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
              const VexaLogo(size: 38), const SizedBox(width: 12),
              Expanded(child: Text(_formatAmount(tokenBalance)+' '+symbol, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.7))),
            ]),
            const SizedBox(height: 7),
            Text(_token == null ? 'Refresh to load your on-chain token balance' : 'Verified TRC20 token balance · live network data', style: const TextStyle(color: Color(0xFFC2E5FF), fontSize: 11)),
            const SizedBox(height: 14),
            Container(padding: const EdgeInsets.all(13), decoration: BoxDecoration(color: Colors.black.withOpacity(.16), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.white12)),
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('USD BALANCE', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: 1, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(_formatUsd(usdValue), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
                ])),
                Container(width: 1, height: 38, color: Colors.white24), const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('PRICE PER TOKEN', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: .7, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(marketPrice == null ? 'Not configured' : _formatPrice(marketPrice)+' USD', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w700)),
                ])),
              ])),
            if (_token != null && marketPrice == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_token?['priceUnavailableReason']?.toString() ?? 'No reliable market price is currently available for this contract. Its on-chain token balance remains valid.', style: const TextStyle(color: Color(0xFFFFD28A), fontSize: 10))),
            const SizedBox(height: 18),
            Row(children: [
              Expanded(child: FilledButton.icon(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.sync_rounded, size: 17), label: const Text('Refresh'))),
              const SizedBox(width: 10),
              Expanded(child: OutlinedButton.icon(onPressed: () => widget.onNavigate?.call(1), icon: const Icon(Icons.swap_horiz_rounded, size: 17), label: const Text('Transfer'), style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white54)))),
            ]),
          ]),
        ),
        if (_capabilities != null && _capabilities!['writes'] != true)
          const Padding(padding: EdgeInsets.only(top: 12), child: VexaNotice(
            message: 'Transaction writing is disabled by the operator configuration. Balance and history reads can remain available independently.',
            icon: Icons.lock_outline_rounded,
          )),
        if (_error != null) Padding(
          padding: const EdgeInsets.only(top: 12),
          child: VexaNotice(message: _error!, icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        ),
        const SizedBox(height: 18),
        const VexaSectionTitle('Quick actions', subtitle: 'Open each wallet function directly'),
        Row(children: [
          _actionTile(Icons.arrow_upward_rounded, 'Send', 'Token', () => widget.onOpenOperation?.call('send'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.swap_horiz_rounded, 'Transfer', 'Token', () => widget.onOpenOperation?.call('transfer'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.verified_user_outlined, 'Approve', 'Spender', () => widget.onOpenOperation?.call('approve'), enabled:_canTokenWrite('approve')),
          const SizedBox(width: 10),
          _actionTile(Icons.account_balance_wallet_outlined, 'Allowance', 'View', () => widget.onNavigate?.call(2), enabled:_canRead('allowanceRead')),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.add_circle_outline, 'Mint', 'Token', () => widget.onOpenOperation?.call('mint'), enabled:_canTokenWrite('mint')),
          const SizedBox(width: 10),
          _actionTile(Icons.local_fire_department_outlined, 'Burn', 'Token', () => widget.onOpenOperation?.call('burn'), enabled:_canTokenWrite('burn')),
          const SizedBox(width: 10),
          _actionTile(Icons.call_split_rounded, 'Transfer', 'From', () => widget.onOpenOperation?.call('transferFrom'), enabled:_canTokenWrite('transferFrom')),
          const SizedBox(width: 10),
          _actionTile(Icons.currency_exchange_rounded, 'Send TRX', 'Native', () => widget.onOpenOperation?.call('trx-transfer'), enabled:_canNativeWrite()),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.account_balance_wallet_outlined, 'Withdraw', 'Token', () => widget.onOpenOperation?.call('withdraw'), enabled:_canTokenWrite('tokenWithdraw')),
          const SizedBox(width: 10),
          _actionTile(Icons.receipt_long_outlined, 'History', 'Records', () => widget.onNavigate?.call(4)),
          const SizedBox(width: 10),
          _actionTile(Icons.lock_outline_rounded, 'Backup', 'Wallet', () => widget.onNavigate?.call(3)),
          const SizedBox(width: 10),
          const Expanded(child: SizedBox()),
        ]),
        const SizedBox(height: 20),
        const VexaSectionTitle('Wallet resources', subtitle: 'Live TRON account resources'),
        VexaPanel(child: Column(children: [
          _resourceRow('TRX balance', '${_native?['trx'] ?? '—'} TRX', Icons.currency_exchange_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Free bandwidth', '${_native?['bandwidth']?['freeNetUsed'] ?? 0} / ${_native?['bandwidth']?['freeNetLimit'] ?? 0}', Icons.speed_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Energy', '${_native?['energy']?['energyUsed'] ?? 0} / ${_native?['energy']?['energyLimit'] ?? 0}', Icons.bolt_rounded),
        ])),
        const SizedBox(height: 20),
        const VexaSectionTitle('Recent activity', subtitle: 'Latest transactions returned by the selected network'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (_history == null) const VexaNotice(
            message: 'Refresh your wallet to load recent on-chain activity.',
            icon: Icons.history_rounded,
          ),
          if (_history != null && txs.isEmpty && tokenTxs.isEmpty) const VexaNotice(
            message: 'No recent transactions were returned for this address.',
            icon: Icons.inbox_outlined,
          ),
          ...txs.take(5).map((tx) => _transactionRow(tx['txID']?.toString() ?? 'TRX transaction', 'Block ${tx['blockNumber'] ?? '—'}', Icons.currency_exchange_rounded)),
          ...tokenTxs.take(5).map((tx) => _transactionRow('${tx['token_info']?['symbol'] ?? 'TRC20'} transfer', 'ID: ${tx['transaction_id'] ?? '—'}', Icons.token_rounded)),
        ])),
        const SizedBox(height: 16),
        const Text('Your keys remain under your wallet security controls. Verify network and transaction details before signing.', textAlign: TextAlign.center, style: TextStyle(color: VexaColors.muted, fontSize: 10)),
        TextButton(onPressed: () => auth.logout(), child: const Text('Sign out', style: TextStyle(color: VexaColors.muted))),
      ]),
    ))),
  );
 }
 Widget _actionTile(IconData icon, String title, String subtitle, VoidCallback onTap,{bool enabled=true}) => Expanded(child: InkWell(
   borderRadius: BorderRadius.circular(18), onTap: enabled?onTap:null,
   child: VexaPanel(padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 5), child: Column(children: [
     Icon(icon, color: enabled?VexaColors.cyan:VexaColors.muted, size: 22), const SizedBox(height: 7),
     Text(title, style: TextStyle(color: enabled?Colors.white:VexaColors.muted, fontSize: 11, fontWeight: FontWeight.w700)),
     Text(enabled?subtitle:'Disabled by operator', style: const TextStyle(color: VexaColors.muted, fontSize: 9)),
   ])),
  ));
 Widget _resourceRow(String label, String value, IconData icon) => Row(children: [
   Icon(icon, color: VexaColors.cyan, size: 19), const SizedBox(width: 10),
   Expanded(child: Text(label, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
   Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
 ]);
 Widget _transactionRow(String title, String subtitle, IconData icon) => Padding(
   padding: const EdgeInsets.symmetric(vertical: 7),
   child: Row(children: [
     Container(width: 34, height: 34, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(11)), child: Icon(icon, color: VexaColors.cyan, size: 17)),
     const SizedBox(width: 10),
     Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
       Text(title, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis),
       Text(subtitle, style: const TextStyle(color: VexaColors.muted, fontSize: 9), maxLines: 1, overflow: TextOverflow.ellipsis),
     ])),
     const Icon(Icons.chevron_right_rounded, color: VexaColors.muted, size: 18),
   ]),
 );
}
, '');
  final parts=raw.split('.');
  final whole=parts.first.replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+(?!\d))'),(m)=>m[1]!+',');
  final cents=parts.length>1?parts[1].padRight(2,'0').substring(0,2):'00';
  return r'
 @override Widget build(BuildContext context){
  final auth=context.watch<authprovider>();
  final tokenOptions=<String,Map<String,dynamic>>{};
  for(final item in [..._tokens,..._customTokens]){
    final address=item['contractAddress']?.toString()??'';
    if(address.isNotEmpty)tokenOptions.putIfAbsent(address.toLowerCase(),()=>item);
  }
  final availableTokens=tokenOptions.values.toList(growable:false);
  if(_address.text.isEmpty&&auth.walletAddress!=null)_address.text=auth.walletAddress!;
  final txs=(_history?['transactions'] as List? ?? []).cast<Map>();
  final tokenTxs=(_history?['tokenTransactions'] as List? ?? []).cast<Map>();
  final tokenBalance=_token?['balance']?.toString() ?? '—';
  final marketPrice=_token?['marketPriceUsd'];
  final usdValue=_token?['usdValue'];
  final symbol=_token?['symbol']?.toString() ?? 'TOKEN';
  return Scaffold(
    backgroundColor: VexaColors.navy,
    body: VexaBackground(child: SafeArea(child: RefreshIndicator(
      color: VexaColors.cyan, backgroundColor: VexaColors.panel, onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.fromLTRB(18, 14, 18, 110), children: [
        Row(children: [
          const VexaLogo(size: 46), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('VexaWallet', style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
            Text('Welcome back, ${auth.name ?? 'User'}', style: const TextStyle(color: VexaColors.muted, fontSize: 12)),
          ])),
          IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded, color: VexaColors.cyan)),
          IconButton(
            tooltip: 'Transaction history',
            onPressed: () => widget.onNavigate?.call(4),
            icon: const Icon(Icons.receipt_long_outlined, color: VexaColors.muted),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          VexaStatusBadge(
            label: auth.walletAddress == null ? 'Wallet not connected' : 'Wallet connected',
            icon: auth.walletAddress == null ? Icons.link_off_rounded : Icons.link_rounded,
            color: auth.walletAddress == null ? Colors.orangeAccent : VexaColors.green,
          ),
          if (auth.walletAddress == null)
            TextButton.icon(
              onPressed: _connectingWallet || _capabilities?['walletConnect'] == false ? null : _connectWallet,
              icon: _connectingWallet
                  ? const SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.link_rounded, size: 16),
              label: Text(_connectingWallet ? 'Connecting' : 'Connect'),
            ),
          const Spacer(),
          if (_loading) const Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2)),
            SizedBox(width: 7),
            Text('Updating', style: TextStyle(color: VexaColors.muted, fontSize: 11)),
          ]),
        ]),
        const SizedBox(height: 14),
        if (_networks.where((item)=>item['enabled']==true).length > 1) ...[
          DropdownButtonFormField<String>(
            value: _networks.any((item)=>item['enabled']==true&&item['network']?.toString()==auth.selectedNetwork)
                ? auth.selectedNetwork : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Active network',
              helperText: 'Only networks enabled by the platform operator can be selected.',
              prefixIcon: Icon(Icons.hub_outlined),
            ),
            items: _networks.where((item)=>item['enabled']==true).map((item){
              final network=item['network']?.toString()??'';
              final chain=item['chainId']?.toString();
              return DropdownMenuItem<String>(value:network,child:Text(chain==null||chain.isEmpty?network:'$network · $chain',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:_loading?null:(value)async{
              if(value==null)return;
              await auth.selectNetwork(value);
              if(!mounted)return;
              setState((){
                _contract.clear();
                _token=null;_native=null;_history=null;_tokens=[];_customTokens=[];
                _error=null;
              });
              await _refresh();
            },
          ),
          const SizedBox(height:10),
        ],
        if (availableTokens.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: availableTokens.any((item)=>item['available']!=false&&item['contractAddress']?.toString()==_contract.text.trim())
                ? _contract.text.trim() : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Configured token contracts',
              helperText: 'Choose a token configured by the platform operator.',
              prefixIcon: Icon(Icons.token_rounded),
            ),
            items: availableTokens.where((item)=>item['available']!=false).map((item){
              final address=item['contractAddress']?.toString()??'';
              final symbol=item['symbol']?.toString()??'TOKEN';
              return DropdownMenuItem<String>(value:address,child:Text('$symbol · ${address.length>12?address.substring(0,8)+'…'+address.substring(address.length-4):address}',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:(value){_contract.text=value??'';context.read<authprovider>().selectTokenContract(value);if(!_loading)_refresh();},
          ),
          const SizedBox(height:10),
        ],
        TextField(
          controller: _contract,
          style: const TextStyle(color: Colors.white),
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(
            labelText: 'TRC20 token contract (optional)',
            helperText: 'Leave blank to use the default token. Verify the contract on the selected network.',
            prefixIcon: Icon(Icons.token_rounded),
            labelStyle: TextStyle(color: Colors.white70),
            helperStyle: TextStyle(color: VexaColors.muted, fontSize: 10),
          ),
          onSubmitted: (_) => _loading ? null : _refresh(),
        ),
        if(_customTokenRegistrationEnabled)
          Align(alignment: Alignment.centerRight, child: TextButton.icon(
            onPressed: _loading ? null : _addCustomToken,
            icon: const Icon(Icons.add_circle_outline, size: 16),
            label: const Text('Add and verify token'),
          ))
        else
          const Align(alignment: Alignment.centerRight, child: Text(
            'Custom token registration is restricted by the operator.',
            style: TextStyle(color: VexaColors.muted,fontSize:10),
          )),
        const SizedBox(height: 18),
        VexaPanel(
          padding: const EdgeInsets.all(20),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF1269B5), Color(0xFF0B3F78), Color(0xFF09213F)]),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Text('ON-CHAIN TOKEN BALANCE', style: TextStyle(color: Color(0xFFD5EEFF), fontSize: 11, letterSpacing: 1.2, fontWeight: FontWeight.w700)),
              const Spacer(), Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: Colors.white.withOpacity(.12), borderRadius: BorderRadius.circular(20)), child: Text((_native?['network'] ?? 'Network not loaded').toString().toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700))),
            ]),
            const SizedBox(height: 15),
            Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
              const VexaLogo(size: 38), const SizedBox(width: 12),
              Expanded(child: Text(_formatAmount(tokenBalance)+' '+symbol, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.7))),
            ]),
            const SizedBox(height: 7),
            Text(_token == null ? 'Refresh to load your on-chain token balance' : 'Verified TRC20 token balance · live network data', style: const TextStyle(color: Color(0xFFC2E5FF), fontSize: 11)),
            const SizedBox(height: 14),
            Container(padding: const EdgeInsets.all(13), decoration: BoxDecoration(color: Colors.black.withOpacity(.16), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.white12)),
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('USD BALANCE', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: 1, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(_formatUsd(usdValue), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
                ])),
                Container(width: 1, height: 38, color: Colors.white24), const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('PRICE PER TOKEN', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: .7, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(marketPrice == null ? 'Not configured' : _formatUsd(marketPrice)+' USD', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w700)),
                ])),
              ])),
            if (_token != null && marketPrice == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_token?['priceUnavailableReason']?.toString() ?? 'No reliable market price is currently available for this contract. Its on-chain token balance remains valid.', style: const TextStyle(color: Color(0xFFFFD28A), fontSize: 10))),
            const SizedBox(height: 18),
            Row(children: [
              Expanded(child: FilledButton.icon(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.sync_rounded, size: 17), label: const Text('Refresh'))),
              const SizedBox(width: 10),
              Expanded(child: OutlinedButton.icon(onPressed: () => widget.onNavigate?.call(1), icon: const Icon(Icons.swap_horiz_rounded, size: 17), label: const Text('Transfer'), style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white54)))),
            ]),
          ]),
        ),
        if (_capabilities != null && _capabilities!['writes'] != true)
          const Padding(padding: EdgeInsets.only(top: 12), child: VexaNotice(
            message: 'Transaction writing is disabled by the operator configuration. Balance and history reads can remain available independently.',
            icon: Icons.lock_outline_rounded,
          )),
        if (_error != null) Padding(
          padding: const EdgeInsets.only(top: 12),
          child: VexaNotice(message: _error!, icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        ),
        const SizedBox(height: 18),
        const VexaSectionTitle('Quick actions', subtitle: 'Open each wallet function directly'),
        Row(children: [
          _actionTile(Icons.arrow_upward_rounded, 'Send', 'Token', () => widget.onOpenOperation?.call('send'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.swap_horiz_rounded, 'Transfer', 'Token', () => widget.onOpenOperation?.call('transfer'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.verified_user_outlined, 'Approve', 'Spender', () => widget.onOpenOperation?.call('approve'), enabled:_canTokenWrite('approve')),
          const SizedBox(width: 10),
          _actionTile(Icons.account_balance_wallet_outlined, 'Allowance', 'View', () => widget.onNavigate?.call(2), enabled:_canRead('allowanceRead')),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.add_circle_outline, 'Mint', 'Token', () => widget.onOpenOperation?.call('mint'), enabled:_canTokenWrite('mint')),
          const SizedBox(width: 10),
          _actionTile(Icons.local_fire_department_outlined, 'Burn', 'Token', () => widget.onOpenOperation?.call('burn'), enabled:_canTokenWrite('burn')),
          const SizedBox(width: 10),
          _actionTile(Icons.call_split_rounded, 'Transfer', 'From', () => widget.onOpenOperation?.call('transferFrom'), enabled:_canTokenWrite('transferFrom')),
          const SizedBox(width: 10),
          _actionTile(Icons.currency_exchange_rounded, 'Send TRX', 'Native', () => widget.onOpenOperation?.call('trx-transfer'), enabled:_canNativeWrite()),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.account_balance_wallet_outlined, 'Withdraw', 'Token', () => widget.onOpenOperation?.call('withdraw'), enabled:_canTokenWrite('tokenWithdraw')),
          const SizedBox(width: 10),
          _actionTile(Icons.receipt_long_outlined, 'History', 'Records', () => widget.onNavigate?.call(4)),
          const SizedBox(width: 10),
          _actionTile(Icons.lock_outline_rounded, 'Backup', 'Wallet', () => widget.onNavigate?.call(3)),
          const SizedBox(width: 10),
          const Expanded(child: SizedBox()),
        ]),
        const SizedBox(height: 20),
        const VexaSectionTitle('Wallet resources', subtitle: 'Live TRON account resources'),
        VexaPanel(child: Column(children: [
          _resourceRow('TRX balance', '${_native?['trx'] ?? '—'} TRX', Icons.currency_exchange_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Free bandwidth', '${_native?['bandwidth']?['freeNetUsed'] ?? 0} / ${_native?['bandwidth']?['freeNetLimit'] ?? 0}', Icons.speed_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Energy', '${_native?['energy']?['energyUsed'] ?? 0} / ${_native?['energy']?['energyLimit'] ?? 0}', Icons.bolt_rounded),
        ])),
        const SizedBox(height: 20),
        const VexaSectionTitle('Recent activity', subtitle: 'Latest transactions returned by the selected network'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (_history == null) const VexaNotice(
            message: 'Refresh your wallet to load recent on-chain activity.',
            icon: Icons.history_rounded,
          ),
          if (_history != null && txs.isEmpty && tokenTxs.isEmpty) const VexaNotice(
            message: 'No recent transactions were returned for this address.',
            icon: Icons.inbox_outlined,
          ),
          ...txs.take(5).map((tx) => _transactionRow(tx['txID']?.toString() ?? 'TRX transaction', 'Block ${tx['blockNumber'] ?? '—'}', Icons.currency_exchange_rounded)),
          ...tokenTxs.take(5).map((tx) => _transactionRow('${tx['token_info']?['symbol'] ?? 'TRC20'} transfer', 'ID: ${tx['transaction_id'] ?? '—'}', Icons.token_rounded)),
        ])),
        const SizedBox(height: 16),
        const Text('Your keys remain under your wallet security controls. Verify network and transaction details before signing.', textAlign: TextAlign.center, style: TextStyle(color: VexaColors.muted, fontSize: 10)),
        TextButton(onPressed: () => auth.logout(), child: const Text('Sign out', style: TextStyle(color: VexaColors.muted))),
      ]),
    ))),
  );
 }
 Widget _actionTile(IconData icon, String title, String subtitle, VoidCallback onTap,{bool enabled=true}) => Expanded(child: InkWell(
   borderRadius: BorderRadius.circular(18), onTap: enabled?onTap:null,
   child: VexaPanel(padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 5), child: Column(children: [
     Icon(icon, color: enabled?VexaColors.cyan:VexaColors.muted, size: 22), const SizedBox(height: 7),
     Text(title, style: TextStyle(color: enabled?Colors.white:VexaColors.muted, fontSize: 11, fontWeight: FontWeight.w700)),
     Text(enabled?subtitle:'Disabled by operator', style: const TextStyle(color: VexaColors.muted, fontSize: 9)),
   ])),
  ));
 Widget _resourceRow(String label, String value, IconData icon) => Row(children: [
   Icon(icon, color: VexaColors.cyan, size: 19), const SizedBox(width: 10),
   Expanded(child: Text(label, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
   Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
 ]);
 Widget _transactionRow(String title, String subtitle, IconData icon) => Padding(
   padding: const EdgeInsets.symmetric(vertical: 7),
   child: Row(children: [
     Container(width: 34, height: 34, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(11)), child: Icon(icon, color: VexaColors.cyan, size: 17)),
     const SizedBox(width: 10),
     Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
       Text(title, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis),
       Text(subtitle, style: const TextStyle(color: VexaColors.muted, fontSize: 9), maxLines: 1, overflow: TextOverflow.ellipsis),
     ])),
     const Icon(Icons.chevron_right_rounded, color: VexaColors.muted, size: 18),
   ]),
 );
}
+whole+'.'+cents;
 }
 String _formatPrice(Object? value) {
  if(value==null)return 'Not configured';
  final parts=value.toString().replaceFirst(r'
 @override Widget build(BuildContext context){
  final auth=context.watch<authprovider>();
  final tokenOptions=<String,Map<String,dynamic>>{};
  for(final item in [..._tokens,..._customTokens]){
    final address=item['contractAddress']?.toString()??'';
    if(address.isNotEmpty)tokenOptions.putIfAbsent(address.toLowerCase(),()=>item);
  }
  final availableTokens=tokenOptions.values.toList(growable:false);
  if(_address.text.isEmpty&&auth.walletAddress!=null)_address.text=auth.walletAddress!;
  final txs=(_history?['transactions'] as List? ?? []).cast<Map>();
  final tokenTxs=(_history?['tokenTransactions'] as List? ?? []).cast<Map>();
  final tokenBalance=_token?['balance']?.toString() ?? '—';
  final marketPrice=_token?['marketPriceUsd'];
  final usdValue=_token?['usdValue'];
  final symbol=_token?['symbol']?.toString() ?? 'TOKEN';
  return Scaffold(
    backgroundColor: VexaColors.navy,
    body: VexaBackground(child: SafeArea(child: RefreshIndicator(
      color: VexaColors.cyan, backgroundColor: VexaColors.panel, onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.fromLTRB(18, 14, 18, 110), children: [
        Row(children: [
          const VexaLogo(size: 46), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('VexaWallet', style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
            Text('Welcome back, ${auth.name ?? 'User'}', style: const TextStyle(color: VexaColors.muted, fontSize: 12)),
          ])),
          IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded, color: VexaColors.cyan)),
          IconButton(
            tooltip: 'Transaction history',
            onPressed: () => widget.onNavigate?.call(4),
            icon: const Icon(Icons.receipt_long_outlined, color: VexaColors.muted),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          VexaStatusBadge(
            label: auth.walletAddress == null ? 'Wallet not connected' : 'Wallet connected',
            icon: auth.walletAddress == null ? Icons.link_off_rounded : Icons.link_rounded,
            color: auth.walletAddress == null ? Colors.orangeAccent : VexaColors.green,
          ),
          if (auth.walletAddress == null)
            TextButton.icon(
              onPressed: _connectingWallet || _capabilities?['walletConnect'] == false ? null : _connectWallet,
              icon: _connectingWallet
                  ? const SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.link_rounded, size: 16),
              label: Text(_connectingWallet ? 'Connecting' : 'Connect'),
            ),
          const Spacer(),
          if (_loading) const Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2)),
            SizedBox(width: 7),
            Text('Updating', style: TextStyle(color: VexaColors.muted, fontSize: 11)),
          ]),
        ]),
        const SizedBox(height: 14),
        if (_networks.where((item)=>item['enabled']==true).length > 1) ...[
          DropdownButtonFormField<String>(
            value: _networks.any((item)=>item['enabled']==true&&item['network']?.toString()==auth.selectedNetwork)
                ? auth.selectedNetwork : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Active network',
              helperText: 'Only networks enabled by the platform operator can be selected.',
              prefixIcon: Icon(Icons.hub_outlined),
            ),
            items: _networks.where((item)=>item['enabled']==true).map((item){
              final network=item['network']?.toString()??'';
              final chain=item['chainId']?.toString();
              return DropdownMenuItem<String>(value:network,child:Text(chain==null||chain.isEmpty?network:'$network · $chain',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:_loading?null:(value)async{
              if(value==null)return;
              await auth.selectNetwork(value);
              if(!mounted)return;
              setState((){
                _contract.clear();
                _token=null;_native=null;_history=null;_tokens=[];_customTokens=[];
                _error=null;
              });
              await _refresh();
            },
          ),
          const SizedBox(height:10),
        ],
        if (availableTokens.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: availableTokens.any((item)=>item['available']!=false&&item['contractAddress']?.toString()==_contract.text.trim())
                ? _contract.text.trim() : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Configured token contracts',
              helperText: 'Choose a token configured by the platform operator.',
              prefixIcon: Icon(Icons.token_rounded),
            ),
            items: availableTokens.where((item)=>item['available']!=false).map((item){
              final address=item['contractAddress']?.toString()??'';
              final symbol=item['symbol']?.toString()??'TOKEN';
              return DropdownMenuItem<String>(value:address,child:Text('$symbol · ${address.length>12?address.substring(0,8)+'…'+address.substring(address.length-4):address}',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:(value){_contract.text=value??'';context.read<authprovider>().selectTokenContract(value);if(!_loading)_refresh();},
          ),
          const SizedBox(height:10),
        ],
        TextField(
          controller: _contract,
          style: const TextStyle(color: Colors.white),
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(
            labelText: 'TRC20 token contract (optional)',
            helperText: 'Leave blank to use the default token. Verify the contract on the selected network.',
            prefixIcon: Icon(Icons.token_rounded),
            labelStyle: TextStyle(color: Colors.white70),
            helperStyle: TextStyle(color: VexaColors.muted, fontSize: 10),
          ),
          onSubmitted: (_) => _loading ? null : _refresh(),
        ),
        if(_customTokenRegistrationEnabled)
          Align(alignment: Alignment.centerRight, child: TextButton.icon(
            onPressed: _loading ? null : _addCustomToken,
            icon: const Icon(Icons.add_circle_outline, size: 16),
            label: const Text('Add and verify token'),
          ))
        else
          const Align(alignment: Alignment.centerRight, child: Text(
            'Custom token registration is restricted by the operator.',
            style: TextStyle(color: VexaColors.muted,fontSize:10),
          )),
        const SizedBox(height: 18),
        VexaPanel(
          padding: const EdgeInsets.all(20),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF1269B5), Color(0xFF0B3F78), Color(0xFF09213F)]),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Text('ON-CHAIN TOKEN BALANCE', style: TextStyle(color: Color(0xFFD5EEFF), fontSize: 11, letterSpacing: 1.2, fontWeight: FontWeight.w700)),
              const Spacer(), Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: Colors.white.withOpacity(.12), borderRadius: BorderRadius.circular(20)), child: Text((_native?['network'] ?? 'Network not loaded').toString().toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700))),
            ]),
            const SizedBox(height: 15),
            Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
              const VexaLogo(size: 38), const SizedBox(width: 12),
              Expanded(child: Text(_formatAmount(tokenBalance)+' '+symbol, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.7))),
            ]),
            const SizedBox(height: 7),
            Text(_token == null ? 'Refresh to load your on-chain token balance' : 'Verified TRC20 token balance · live network data', style: const TextStyle(color: Color(0xFFC2E5FF), fontSize: 11)),
            const SizedBox(height: 14),
            Container(padding: const EdgeInsets.all(13), decoration: BoxDecoration(color: Colors.black.withOpacity(.16), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.white12)),
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('USD BALANCE', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: 1, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(_formatUsd(usdValue), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
                ])),
                Container(width: 1, height: 38, color: Colors.white24), const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('PRICE PER TOKEN', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: .7, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(marketPrice == null ? 'Not configured' : _formatUsd(marketPrice)+' USD', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w700)),
                ])),
              ])),
            if (_token != null && marketPrice == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_token?['priceUnavailableReason']?.toString() ?? 'No reliable market price is currently available for this contract. Its on-chain token balance remains valid.', style: const TextStyle(color: Color(0xFFFFD28A), fontSize: 10))),
            const SizedBox(height: 18),
            Row(children: [
              Expanded(child: FilledButton.icon(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.sync_rounded, size: 17), label: const Text('Refresh'))),
              const SizedBox(width: 10),
              Expanded(child: OutlinedButton.icon(onPressed: () => widget.onNavigate?.call(1), icon: const Icon(Icons.swap_horiz_rounded, size: 17), label: const Text('Transfer'), style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white54)))),
            ]),
          ]),
        ),
        if (_capabilities != null && _capabilities!['writes'] != true)
          const Padding(padding: EdgeInsets.only(top: 12), child: VexaNotice(
            message: 'Transaction writing is disabled by the operator configuration. Balance and history reads can remain available independently.',
            icon: Icons.lock_outline_rounded,
          )),
        if (_error != null) Padding(
          padding: const EdgeInsets.only(top: 12),
          child: VexaNotice(message: _error!, icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        ),
        const SizedBox(height: 18),
        const VexaSectionTitle('Quick actions', subtitle: 'Open each wallet function directly'),
        Row(children: [
          _actionTile(Icons.arrow_upward_rounded, 'Send', 'Token', () => widget.onOpenOperation?.call('send'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.swap_horiz_rounded, 'Transfer', 'Token', () => widget.onOpenOperation?.call('transfer'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.verified_user_outlined, 'Approve', 'Spender', () => widget.onOpenOperation?.call('approve'), enabled:_canTokenWrite('approve')),
          const SizedBox(width: 10),
          _actionTile(Icons.account_balance_wallet_outlined, 'Allowance', 'View', () => widget.onNavigate?.call(2), enabled:_canRead('allowanceRead')),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.add_circle_outline, 'Mint', 'Token', () => widget.onOpenOperation?.call('mint'), enabled:_canTokenWrite('mint')),
          const SizedBox(width: 10),
          _actionTile(Icons.local_fire_department_outlined, 'Burn', 'Token', () => widget.onOpenOperation?.call('burn'), enabled:_canTokenWrite('burn')),
          const SizedBox(width: 10),
          _actionTile(Icons.call_split_rounded, 'Transfer', 'From', () => widget.onOpenOperation?.call('transferFrom'), enabled:_canTokenWrite('transferFrom')),
          const SizedBox(width: 10),
          _actionTile(Icons.currency_exchange_rounded, 'Send TRX', 'Native', () => widget.onOpenOperation?.call('trx-transfer'), enabled:_canNativeWrite()),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.account_balance_wallet_outlined, 'Withdraw', 'Token', () => widget.onOpenOperation?.call('withdraw'), enabled:_canTokenWrite('tokenWithdraw')),
          const SizedBox(width: 10),
          _actionTile(Icons.receipt_long_outlined, 'History', 'Records', () => widget.onNavigate?.call(4)),
          const SizedBox(width: 10),
          _actionTile(Icons.lock_outline_rounded, 'Backup', 'Wallet', () => widget.onNavigate?.call(3)),
          const SizedBox(width: 10),
          const Expanded(child: SizedBox()),
        ]),
        const SizedBox(height: 20),
        const VexaSectionTitle('Wallet resources', subtitle: 'Live TRON account resources'),
        VexaPanel(child: Column(children: [
          _resourceRow('TRX balance', '${_native?['trx'] ?? '—'} TRX', Icons.currency_exchange_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Free bandwidth', '${_native?['bandwidth']?['freeNetUsed'] ?? 0} / ${_native?['bandwidth']?['freeNetLimit'] ?? 0}', Icons.speed_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Energy', '${_native?['energy']?['energyUsed'] ?? 0} / ${_native?['energy']?['energyLimit'] ?? 0}', Icons.bolt_rounded),
        ])),
        const SizedBox(height: 20),
        const VexaSectionTitle('Recent activity', subtitle: 'Latest transactions returned by the selected network'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (_history == null) const VexaNotice(
            message: 'Refresh your wallet to load recent on-chain activity.',
            icon: Icons.history_rounded,
          ),
          if (_history != null && txs.isEmpty && tokenTxs.isEmpty) const VexaNotice(
            message: 'No recent transactions were returned for this address.',
            icon: Icons.inbox_outlined,
          ),
          ...txs.take(5).map((tx) => _transactionRow(tx['txID']?.toString() ?? 'TRX transaction', 'Block ${tx['blockNumber'] ?? '—'}', Icons.currency_exchange_rounded)),
          ...tokenTxs.take(5).map((tx) => _transactionRow('${tx['token_info']?['symbol'] ?? 'TRC20'} transfer', 'ID: ${tx['transaction_id'] ?? '—'}', Icons.token_rounded)),
        ])),
        const SizedBox(height: 16),
        const Text('Your keys remain under your wallet security controls. Verify network and transaction details before signing.', textAlign: TextAlign.center, style: TextStyle(color: VexaColors.muted, fontSize: 10)),
        TextButton(onPressed: () => auth.logout(), child: const Text('Sign out', style: TextStyle(color: VexaColors.muted))),
      ]),
    ))),
  );
 }
 Widget _actionTile(IconData icon, String title, String subtitle, VoidCallback onTap,{bool enabled=true}) => Expanded(child: InkWell(
   borderRadius: BorderRadius.circular(18), onTap: enabled?onTap:null,
   child: VexaPanel(padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 5), child: Column(children: [
     Icon(icon, color: enabled?VexaColors.cyan:VexaColors.muted, size: 22), const SizedBox(height: 7),
     Text(title, style: TextStyle(color: enabled?Colors.white:VexaColors.muted, fontSize: 11, fontWeight: FontWeight.w700)),
     Text(enabled?subtitle:'Disabled by operator', style: const TextStyle(color: VexaColors.muted, fontSize: 9)),
   ])),
  ));
 Widget _resourceRow(String label, String value, IconData icon) => Row(children: [
   Icon(icon, color: VexaColors.cyan, size: 19), const SizedBox(width: 10),
   Expanded(child: Text(label, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
   Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
 ]);
 Widget _transactionRow(String title, String subtitle, IconData icon) => Padding(
   padding: const EdgeInsets.symmetric(vertical: 7),
   child: Row(children: [
     Container(width: 34, height: 34, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(11)), child: Icon(icon, color: VexaColors.cyan, size: 17)),
     const SizedBox(width: 10),
     Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
       Text(title, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis),
       Text(subtitle, style: const TextStyle(color: VexaColors.muted, fontSize: 9), maxLines: 1, overflow: TextOverflow.ellipsis),
     ])),
     const Icon(Icons.chevron_right_rounded, color: VexaColors.muted, size: 18),
   ]),
 );
}
, '').split('.');
  final whole=parts.first.replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+(?!\d))'),(m)=>m[1]!+',');
  var fraction=parts.length>1?parts[1]:'';
  if(fraction.length>8)fraction=fraction.substring(0,8);
  fraction=fraction.replaceFirst(RegExp(r'0+
 @override Widget build(BuildContext context){
  final auth=context.watch<authprovider>();
  final tokenOptions=<String,Map<String,dynamic>>{};
  for(final item in [..._tokens,..._customTokens]){
    final address=item['contractAddress']?.toString()??'';
    if(address.isNotEmpty)tokenOptions.putIfAbsent(address.toLowerCase(),()=>item);
  }
  final availableTokens=tokenOptions.values.toList(growable:false);
  if(_address.text.isEmpty&&auth.walletAddress!=null)_address.text=auth.walletAddress!;
  final txs=(_history?['transactions'] as List? ?? []).cast<Map>();
  final tokenTxs=(_history?['tokenTransactions'] as List? ?? []).cast<Map>();
  final tokenBalance=_token?['balance']?.toString() ?? '—';
  final marketPrice=_token?['marketPriceUsd'];
  final usdValue=_token?['usdValue'];
  final symbol=_token?['symbol']?.toString() ?? 'TOKEN';
  return Scaffold(
    backgroundColor: VexaColors.navy,
    body: VexaBackground(child: SafeArea(child: RefreshIndicator(
      color: VexaColors.cyan, backgroundColor: VexaColors.panel, onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.fromLTRB(18, 14, 18, 110), children: [
        Row(children: [
          const VexaLogo(size: 46), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('VexaWallet', style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
            Text('Welcome back, ${auth.name ?? 'User'}', style: const TextStyle(color: VexaColors.muted, fontSize: 12)),
          ])),
          IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded, color: VexaColors.cyan)),
          IconButton(
            tooltip: 'Transaction history',
            onPressed: () => widget.onNavigate?.call(4),
            icon: const Icon(Icons.receipt_long_outlined, color: VexaColors.muted),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          VexaStatusBadge(
            label: auth.walletAddress == null ? 'Wallet not connected' : 'Wallet connected',
            icon: auth.walletAddress == null ? Icons.link_off_rounded : Icons.link_rounded,
            color: auth.walletAddress == null ? Colors.orangeAccent : VexaColors.green,
          ),
          if (auth.walletAddress == null)
            TextButton.icon(
              onPressed: _connectingWallet || _capabilities?['walletConnect'] == false ? null : _connectWallet,
              icon: _connectingWallet
                  ? const SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.link_rounded, size: 16),
              label: Text(_connectingWallet ? 'Connecting' : 'Connect'),
            ),
          const Spacer(),
          if (_loading) const Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2)),
            SizedBox(width: 7),
            Text('Updating', style: TextStyle(color: VexaColors.muted, fontSize: 11)),
          ]),
        ]),
        const SizedBox(height: 14),
        if (_networks.where((item)=>item['enabled']==true).length > 1) ...[
          DropdownButtonFormField<String>(
            value: _networks.any((item)=>item['enabled']==true&&item['network']?.toString()==auth.selectedNetwork)
                ? auth.selectedNetwork : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Active network',
              helperText: 'Only networks enabled by the platform operator can be selected.',
              prefixIcon: Icon(Icons.hub_outlined),
            ),
            items: _networks.where((item)=>item['enabled']==true).map((item){
              final network=item['network']?.toString()??'';
              final chain=item['chainId']?.toString();
              return DropdownMenuItem<String>(value:network,child:Text(chain==null||chain.isEmpty?network:'$network · $chain',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:_loading?null:(value)async{
              if(value==null)return;
              await auth.selectNetwork(value);
              if(!mounted)return;
              setState((){
                _contract.clear();
                _token=null;_native=null;_history=null;_tokens=[];_customTokens=[];
                _error=null;
              });
              await _refresh();
            },
          ),
          const SizedBox(height:10),
        ],
        if (availableTokens.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: availableTokens.any((item)=>item['available']!=false&&item['contractAddress']?.toString()==_contract.text.trim())
                ? _contract.text.trim() : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Configured token contracts',
              helperText: 'Choose a token configured by the platform operator.',
              prefixIcon: Icon(Icons.token_rounded),
            ),
            items: availableTokens.where((item)=>item['available']!=false).map((item){
              final address=item['contractAddress']?.toString()??'';
              final symbol=item['symbol']?.toString()??'TOKEN';
              return DropdownMenuItem<String>(value:address,child:Text('$symbol · ${address.length>12?address.substring(0,8)+'…'+address.substring(address.length-4):address}',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:(value){_contract.text=value??'';context.read<authprovider>().selectTokenContract(value);if(!_loading)_refresh();},
          ),
          const SizedBox(height:10),
        ],
        TextField(
          controller: _contract,
          style: const TextStyle(color: Colors.white),
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(
            labelText: 'TRC20 token contract (optional)',
            helperText: 'Leave blank to use the default token. Verify the contract on the selected network.',
            prefixIcon: Icon(Icons.token_rounded),
            labelStyle: TextStyle(color: Colors.white70),
            helperStyle: TextStyle(color: VexaColors.muted, fontSize: 10),
          ),
          onSubmitted: (_) => _loading ? null : _refresh(),
        ),
        if(_customTokenRegistrationEnabled)
          Align(alignment: Alignment.centerRight, child: TextButton.icon(
            onPressed: _loading ? null : _addCustomToken,
            icon: const Icon(Icons.add_circle_outline, size: 16),
            label: const Text('Add and verify token'),
          ))
        else
          const Align(alignment: Alignment.centerRight, child: Text(
            'Custom token registration is restricted by the operator.',
            style: TextStyle(color: VexaColors.muted,fontSize:10),
          )),
        const SizedBox(height: 18),
        VexaPanel(
          padding: const EdgeInsets.all(20),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF1269B5), Color(0xFF0B3F78), Color(0xFF09213F)]),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Text('ON-CHAIN TOKEN BALANCE', style: TextStyle(color: Color(0xFFD5EEFF), fontSize: 11, letterSpacing: 1.2, fontWeight: FontWeight.w700)),
              const Spacer(), Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: Colors.white.withOpacity(.12), borderRadius: BorderRadius.circular(20)), child: Text((_native?['network'] ?? 'Network not loaded').toString().toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700))),
            ]),
            const SizedBox(height: 15),
            Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
              const VexaLogo(size: 38), const SizedBox(width: 12),
              Expanded(child: Text(_formatAmount(tokenBalance)+' '+symbol, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.7))),
            ]),
            const SizedBox(height: 7),
            Text(_token == null ? 'Refresh to load your on-chain token balance' : 'Verified TRC20 token balance · live network data', style: const TextStyle(color: Color(0xFFC2E5FF), fontSize: 11)),
            const SizedBox(height: 14),
            Container(padding: const EdgeInsets.all(13), decoration: BoxDecoration(color: Colors.black.withOpacity(.16), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.white12)),
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('USD BALANCE', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: 1, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(_formatUsd(usdValue), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
                ])),
                Container(width: 1, height: 38, color: Colors.white24), const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('PRICE PER TOKEN', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: .7, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(marketPrice == null ? 'Not configured' : _formatUsd(marketPrice)+' USD', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w700)),
                ])),
              ])),
            if (_token != null && marketPrice == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_token?['priceUnavailableReason']?.toString() ?? 'No reliable market price is currently available for this contract. Its on-chain token balance remains valid.', style: const TextStyle(color: Color(0xFFFFD28A), fontSize: 10))),
            const SizedBox(height: 18),
            Row(children: [
              Expanded(child: FilledButton.icon(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.sync_rounded, size: 17), label: const Text('Refresh'))),
              const SizedBox(width: 10),
              Expanded(child: OutlinedButton.icon(onPressed: () => widget.onNavigate?.call(1), icon: const Icon(Icons.swap_horiz_rounded, size: 17), label: const Text('Transfer'), style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white54)))),
            ]),
          ]),
        ),
        if (_capabilities != null && _capabilities!['writes'] != true)
          const Padding(padding: EdgeInsets.only(top: 12), child: VexaNotice(
            message: 'Transaction writing is disabled by the operator configuration. Balance and history reads can remain available independently.',
            icon: Icons.lock_outline_rounded,
          )),
        if (_error != null) Padding(
          padding: const EdgeInsets.only(top: 12),
          child: VexaNotice(message: _error!, icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        ),
        const SizedBox(height: 18),
        const VexaSectionTitle('Quick actions', subtitle: 'Open each wallet function directly'),
        Row(children: [
          _actionTile(Icons.arrow_upward_rounded, 'Send', 'Token', () => widget.onOpenOperation?.call('send'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.swap_horiz_rounded, 'Transfer', 'Token', () => widget.onOpenOperation?.call('transfer'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.verified_user_outlined, 'Approve', 'Spender', () => widget.onOpenOperation?.call('approve'), enabled:_canTokenWrite('approve')),
          const SizedBox(width: 10),
          _actionTile(Icons.account_balance_wallet_outlined, 'Allowance', 'View', () => widget.onNavigate?.call(2), enabled:_canRead('allowanceRead')),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.add_circle_outline, 'Mint', 'Token', () => widget.onOpenOperation?.call('mint'), enabled:_canTokenWrite('mint')),
          const SizedBox(width: 10),
          _actionTile(Icons.local_fire_department_outlined, 'Burn', 'Token', () => widget.onOpenOperation?.call('burn'), enabled:_canTokenWrite('burn')),
          const SizedBox(width: 10),
          _actionTile(Icons.call_split_rounded, 'Transfer', 'From', () => widget.onOpenOperation?.call('transferFrom'), enabled:_canTokenWrite('transferFrom')),
          const SizedBox(width: 10),
          _actionTile(Icons.currency_exchange_rounded, 'Send TRX', 'Native', () => widget.onOpenOperation?.call('trx-transfer'), enabled:_canNativeWrite()),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.account_balance_wallet_outlined, 'Withdraw', 'Token', () => widget.onOpenOperation?.call('withdraw'), enabled:_canTokenWrite('tokenWithdraw')),
          const SizedBox(width: 10),
          _actionTile(Icons.receipt_long_outlined, 'History', 'Records', () => widget.onNavigate?.call(4)),
          const SizedBox(width: 10),
          _actionTile(Icons.lock_outline_rounded, 'Backup', 'Wallet', () => widget.onNavigate?.call(3)),
          const SizedBox(width: 10),
          const Expanded(child: SizedBox()),
        ]),
        const SizedBox(height: 20),
        const VexaSectionTitle('Wallet resources', subtitle: 'Live TRON account resources'),
        VexaPanel(child: Column(children: [
          _resourceRow('TRX balance', '${_native?['trx'] ?? '—'} TRX', Icons.currency_exchange_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Free bandwidth', '${_native?['bandwidth']?['freeNetUsed'] ?? 0} / ${_native?['bandwidth']?['freeNetLimit'] ?? 0}', Icons.speed_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Energy', '${_native?['energy']?['energyUsed'] ?? 0} / ${_native?['energy']?['energyLimit'] ?? 0}', Icons.bolt_rounded),
        ])),
        const SizedBox(height: 20),
        const VexaSectionTitle('Recent activity', subtitle: 'Latest transactions returned by the selected network'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (_history == null) const VexaNotice(
            message: 'Refresh your wallet to load recent on-chain activity.',
            icon: Icons.history_rounded,
          ),
          if (_history != null && txs.isEmpty && tokenTxs.isEmpty) const VexaNotice(
            message: 'No recent transactions were returned for this address.',
            icon: Icons.inbox_outlined,
          ),
          ...txs.take(5).map((tx) => _transactionRow(tx['txID']?.toString() ?? 'TRX transaction', 'Block ${tx['blockNumber'] ?? '—'}', Icons.currency_exchange_rounded)),
          ...tokenTxs.take(5).map((tx) => _transactionRow('${tx['token_info']?['symbol'] ?? 'TRC20'} transfer', 'ID: ${tx['transaction_id'] ?? '—'}', Icons.token_rounded)),
        ])),
        const SizedBox(height: 16),
        const Text('Your keys remain under your wallet security controls. Verify network and transaction details before signing.', textAlign: TextAlign.center, style: TextStyle(color: VexaColors.muted, fontSize: 10)),
        TextButton(onPressed: () => auth.logout(), child: const Text('Sign out', style: TextStyle(color: VexaColors.muted))),
      ]),
    ))),
  );
 }
 Widget _actionTile(IconData icon, String title, String subtitle, VoidCallback onTap,{bool enabled=true}) => Expanded(child: InkWell(
   borderRadius: BorderRadius.circular(18), onTap: enabled?onTap:null,
   child: VexaPanel(padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 5), child: Column(children: [
     Icon(icon, color: enabled?VexaColors.cyan:VexaColors.muted, size: 22), const SizedBox(height: 7),
     Text(title, style: TextStyle(color: enabled?Colors.white:VexaColors.muted, fontSize: 11, fontWeight: FontWeight.w700)),
     Text(enabled?subtitle:'Disabled by operator', style: const TextStyle(color: VexaColors.muted, fontSize: 9)),
   ])),
  ));
 Widget _resourceRow(String label, String value, IconData icon) => Row(children: [
   Icon(icon, color: VexaColors.cyan, size: 19), const SizedBox(width: 10),
   Expanded(child: Text(label, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
   Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
 ]);
 Widget _transactionRow(String title, String subtitle, IconData icon) => Padding(
   padding: const EdgeInsets.symmetric(vertical: 7),
   child: Row(children: [
     Container(width: 34, height: 34, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(11)), child: Icon(icon, color: VexaColors.cyan, size: 17)),
     const SizedBox(width: 10),
     Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
       Text(title, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis),
       Text(subtitle, style: const TextStyle(color: VexaColors.muted, fontSize: 9), maxLines: 1, overflow: TextOverflow.ellipsis),
     ])),
     const Icon(Icons.chevron_right_rounded, color: VexaColors.muted, size: 18),
   ]),
 );
}
),'');
  if(fraction.length<2)fraction=fraction.padRight(2,'0');
  return r'
 @override Widget build(BuildContext context){
  final auth=context.watch<authprovider>();
  final tokenOptions=<String,Map<String,dynamic>>{};
  for(final item in [..._tokens,..._customTokens]){
    final address=item['contractAddress']?.toString()??'';
    if(address.isNotEmpty)tokenOptions.putIfAbsent(address.toLowerCase(),()=>item);
  }
  final availableTokens=tokenOptions.values.toList(growable:false);
  if(_address.text.isEmpty&&auth.walletAddress!=null)_address.text=auth.walletAddress!;
  final txs=(_history?['transactions'] as List? ?? []).cast<Map>();
  final tokenTxs=(_history?['tokenTransactions'] as List? ?? []).cast<Map>();
  final tokenBalance=_token?['balance']?.toString() ?? '—';
  final marketPrice=_token?['marketPriceUsd'];
  final usdValue=_token?['usdValue'];
  final symbol=_token?['symbol']?.toString() ?? 'TOKEN';
  return Scaffold(
    backgroundColor: VexaColors.navy,
    body: VexaBackground(child: SafeArea(child: RefreshIndicator(
      color: VexaColors.cyan, backgroundColor: VexaColors.panel, onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.fromLTRB(18, 14, 18, 110), children: [
        Row(children: [
          const VexaLogo(size: 46), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('VexaWallet', style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
            Text('Welcome back, ${auth.name ?? 'User'}', style: const TextStyle(color: VexaColors.muted, fontSize: 12)),
          ])),
          IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded, color: VexaColors.cyan)),
          IconButton(
            tooltip: 'Transaction history',
            onPressed: () => widget.onNavigate?.call(4),
            icon: const Icon(Icons.receipt_long_outlined, color: VexaColors.muted),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          VexaStatusBadge(
            label: auth.walletAddress == null ? 'Wallet not connected' : 'Wallet connected',
            icon: auth.walletAddress == null ? Icons.link_off_rounded : Icons.link_rounded,
            color: auth.walletAddress == null ? Colors.orangeAccent : VexaColors.green,
          ),
          if (auth.walletAddress == null)
            TextButton.icon(
              onPressed: _connectingWallet || _capabilities?['walletConnect'] == false ? null : _connectWallet,
              icon: _connectingWallet
                  ? const SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.link_rounded, size: 16),
              label: Text(_connectingWallet ? 'Connecting' : 'Connect'),
            ),
          const Spacer(),
          if (_loading) const Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2)),
            SizedBox(width: 7),
            Text('Updating', style: TextStyle(color: VexaColors.muted, fontSize: 11)),
          ]),
        ]),
        const SizedBox(height: 14),
        if (_networks.where((item)=>item['enabled']==true).length > 1) ...[
          DropdownButtonFormField<String>(
            value: _networks.any((item)=>item['enabled']==true&&item['network']?.toString()==auth.selectedNetwork)
                ? auth.selectedNetwork : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Active network',
              helperText: 'Only networks enabled by the platform operator can be selected.',
              prefixIcon: Icon(Icons.hub_outlined),
            ),
            items: _networks.where((item)=>item['enabled']==true).map((item){
              final network=item['network']?.toString()??'';
              final chain=item['chainId']?.toString();
              return DropdownMenuItem<String>(value:network,child:Text(chain==null||chain.isEmpty?network:'$network · $chain',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:_loading?null:(value)async{
              if(value==null)return;
              await auth.selectNetwork(value);
              if(!mounted)return;
              setState((){
                _contract.clear();
                _token=null;_native=null;_history=null;_tokens=[];_customTokens=[];
                _error=null;
              });
              await _refresh();
            },
          ),
          const SizedBox(height:10),
        ],
        if (availableTokens.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: availableTokens.any((item)=>item['available']!=false&&item['contractAddress']?.toString()==_contract.text.trim())
                ? _contract.text.trim() : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Configured token contracts',
              helperText: 'Choose a token configured by the platform operator.',
              prefixIcon: Icon(Icons.token_rounded),
            ),
            items: availableTokens.where((item)=>item['available']!=false).map((item){
              final address=item['contractAddress']?.toString()??'';
              final symbol=item['symbol']?.toString()??'TOKEN';
              return DropdownMenuItem<String>(value:address,child:Text('$symbol · ${address.length>12?address.substring(0,8)+'…'+address.substring(address.length-4):address}',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:(value){_contract.text=value??'';context.read<authprovider>().selectTokenContract(value);if(!_loading)_refresh();},
          ),
          const SizedBox(height:10),
        ],
        TextField(
          controller: _contract,
          style: const TextStyle(color: Colors.white),
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(
            labelText: 'TRC20 token contract (optional)',
            helperText: 'Leave blank to use the default token. Verify the contract on the selected network.',
            prefixIcon: Icon(Icons.token_rounded),
            labelStyle: TextStyle(color: Colors.white70),
            helperStyle: TextStyle(color: VexaColors.muted, fontSize: 10),
          ),
          onSubmitted: (_) => _loading ? null : _refresh(),
        ),
        if(_customTokenRegistrationEnabled)
          Align(alignment: Alignment.centerRight, child: TextButton.icon(
            onPressed: _loading ? null : _addCustomToken,
            icon: const Icon(Icons.add_circle_outline, size: 16),
            label: const Text('Add and verify token'),
          ))
        else
          const Align(alignment: Alignment.centerRight, child: Text(
            'Custom token registration is restricted by the operator.',
            style: TextStyle(color: VexaColors.muted,fontSize:10),
          )),
        const SizedBox(height: 18),
        VexaPanel(
          padding: const EdgeInsets.all(20),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF1269B5), Color(0xFF0B3F78), Color(0xFF09213F)]),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Text('ON-CHAIN TOKEN BALANCE', style: TextStyle(color: Color(0xFFD5EEFF), fontSize: 11, letterSpacing: 1.2, fontWeight: FontWeight.w700)),
              const Spacer(), Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: Colors.white.withOpacity(.12), borderRadius: BorderRadius.circular(20)), child: Text((_native?['network'] ?? 'Network not loaded').toString().toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700))),
            ]),
            const SizedBox(height: 15),
            Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
              const VexaLogo(size: 38), const SizedBox(width: 12),
              Expanded(child: Text(_formatAmount(tokenBalance)+' '+symbol, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.7))),
            ]),
            const SizedBox(height: 7),
            Text(_token == null ? 'Refresh to load your on-chain token balance' : 'Verified TRC20 token balance · live network data', style: const TextStyle(color: Color(0xFFC2E5FF), fontSize: 11)),
            const SizedBox(height: 14),
            Container(padding: const EdgeInsets.all(13), decoration: BoxDecoration(color: Colors.black.withOpacity(.16), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.white12)),
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('USD BALANCE', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: 1, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(_formatUsd(usdValue), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
                ])),
                Container(width: 1, height: 38, color: Colors.white24), const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('PRICE PER TOKEN', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: .7, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(marketPrice == null ? 'Not configured' : _formatUsd(marketPrice)+' USD', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w700)),
                ])),
              ])),
            if (_token != null && marketPrice == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_token?['priceUnavailableReason']?.toString() ?? 'No reliable market price is currently available for this contract. Its on-chain token balance remains valid.', style: const TextStyle(color: Color(0xFFFFD28A), fontSize: 10))),
            const SizedBox(height: 18),
            Row(children: [
              Expanded(child: FilledButton.icon(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.sync_rounded, size: 17), label: const Text('Refresh'))),
              const SizedBox(width: 10),
              Expanded(child: OutlinedButton.icon(onPressed: () => widget.onNavigate?.call(1), icon: const Icon(Icons.swap_horiz_rounded, size: 17), label: const Text('Transfer'), style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white54)))),
            ]),
          ]),
        ),
        if (_capabilities != null && _capabilities!['writes'] != true)
          const Padding(padding: EdgeInsets.only(top: 12), child: VexaNotice(
            message: 'Transaction writing is disabled by the operator configuration. Balance and history reads can remain available independently.',
            icon: Icons.lock_outline_rounded,
          )),
        if (_error != null) Padding(
          padding: const EdgeInsets.only(top: 12),
          child: VexaNotice(message: _error!, icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        ),
        const SizedBox(height: 18),
        const VexaSectionTitle('Quick actions', subtitle: 'Open each wallet function directly'),
        Row(children: [
          _actionTile(Icons.arrow_upward_rounded, 'Send', 'Token', () => widget.onOpenOperation?.call('send'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.swap_horiz_rounded, 'Transfer', 'Token', () => widget.onOpenOperation?.call('transfer'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.verified_user_outlined, 'Approve', 'Spender', () => widget.onOpenOperation?.call('approve'), enabled:_canTokenWrite('approve')),
          const SizedBox(width: 10),
          _actionTile(Icons.account_balance_wallet_outlined, 'Allowance', 'View', () => widget.onNavigate?.call(2), enabled:_canRead('allowanceRead')),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.add_circle_outline, 'Mint', 'Token', () => widget.onOpenOperation?.call('mint'), enabled:_canTokenWrite('mint')),
          const SizedBox(width: 10),
          _actionTile(Icons.local_fire_department_outlined, 'Burn', 'Token', () => widget.onOpenOperation?.call('burn'), enabled:_canTokenWrite('burn')),
          const SizedBox(width: 10),
          _actionTile(Icons.call_split_rounded, 'Transfer', 'From', () => widget.onOpenOperation?.call('transferFrom'), enabled:_canTokenWrite('transferFrom')),
          const SizedBox(width: 10),
          _actionTile(Icons.currency_exchange_rounded, 'Send TRX', 'Native', () => widget.onOpenOperation?.call('trx-transfer'), enabled:_canNativeWrite()),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.account_balance_wallet_outlined, 'Withdraw', 'Token', () => widget.onOpenOperation?.call('withdraw'), enabled:_canTokenWrite('tokenWithdraw')),
          const SizedBox(width: 10),
          _actionTile(Icons.receipt_long_outlined, 'History', 'Records', () => widget.onNavigate?.call(4)),
          const SizedBox(width: 10),
          _actionTile(Icons.lock_outline_rounded, 'Backup', 'Wallet', () => widget.onNavigate?.call(3)),
          const SizedBox(width: 10),
          const Expanded(child: SizedBox()),
        ]),
        const SizedBox(height: 20),
        const VexaSectionTitle('Wallet resources', subtitle: 'Live TRON account resources'),
        VexaPanel(child: Column(children: [
          _resourceRow('TRX balance', '${_native?['trx'] ?? '—'} TRX', Icons.currency_exchange_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Free bandwidth', '${_native?['bandwidth']?['freeNetUsed'] ?? 0} / ${_native?['bandwidth']?['freeNetLimit'] ?? 0}', Icons.speed_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Energy', '${_native?['energy']?['energyUsed'] ?? 0} / ${_native?['energy']?['energyLimit'] ?? 0}', Icons.bolt_rounded),
        ])),
        const SizedBox(height: 20),
        const VexaSectionTitle('Recent activity', subtitle: 'Latest transactions returned by the selected network'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (_history == null) const VexaNotice(
            message: 'Refresh your wallet to load recent on-chain activity.',
            icon: Icons.history_rounded,
          ),
          if (_history != null && txs.isEmpty && tokenTxs.isEmpty) const VexaNotice(
            message: 'No recent transactions were returned for this address.',
            icon: Icons.inbox_outlined,
          ),
          ...txs.take(5).map((tx) => _transactionRow(tx['txID']?.toString() ?? 'TRX transaction', 'Block ${tx['blockNumber'] ?? '—'}', Icons.currency_exchange_rounded)),
          ...tokenTxs.take(5).map((tx) => _transactionRow('${tx['token_info']?['symbol'] ?? 'TRC20'} transfer', 'ID: ${tx['transaction_id'] ?? '—'}', Icons.token_rounded)),
        ])),
        const SizedBox(height: 16),
        const Text('Your keys remain under your wallet security controls. Verify network and transaction details before signing.', textAlign: TextAlign.center, style: TextStyle(color: VexaColors.muted, fontSize: 10)),
        TextButton(onPressed: () => auth.logout(), child: const Text('Sign out', style: TextStyle(color: VexaColors.muted))),
      ]),
    ))),
  );
 }
 Widget _actionTile(IconData icon, String title, String subtitle, VoidCallback onTap,{bool enabled=true}) => Expanded(child: InkWell(
   borderRadius: BorderRadius.circular(18), onTap: enabled?onTap:null,
   child: VexaPanel(padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 5), child: Column(children: [
     Icon(icon, color: enabled?VexaColors.cyan:VexaColors.muted, size: 22), const SizedBox(height: 7),
     Text(title, style: TextStyle(color: enabled?Colors.white:VexaColors.muted, fontSize: 11, fontWeight: FontWeight.w700)),
     Text(enabled?subtitle:'Disabled by operator', style: const TextStyle(color: VexaColors.muted, fontSize: 9)),
   ])),
  ));
 Widget _resourceRow(String label, String value, IconData icon) => Row(children: [
   Icon(icon, color: VexaColors.cyan, size: 19), const SizedBox(width: 10),
   Expanded(child: Text(label, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
   Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
 ]);
 Widget _transactionRow(String title, String subtitle, IconData icon) => Padding(
   padding: const EdgeInsets.symmetric(vertical: 7),
   child: Row(children: [
     Container(width: 34, height: 34, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(11)), child: Icon(icon, color: VexaColors.cyan, size: 17)),
     const SizedBox(width: 10),
     Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
       Text(title, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis),
       Text(subtitle, style: const TextStyle(color: VexaColors.muted, fontSize: 9), maxLines: 1, overflow: TextOverflow.ellipsis),
     ])),
     const Icon(Icons.chevron_right_rounded, color: VexaColors.muted, size: 18),
   ]),
 );
}
+whole+'.'+fraction;
 }
 @override Widget build(BuildContext context){
  final auth=context.watch<authprovider>();
  final tokenOptions=<String,Map<String,dynamic>>{};
  for(final item in [..._tokens,..._customTokens]){
    final address=item['contractAddress']?.toString()??'';
    if(address.isNotEmpty)tokenOptions.putIfAbsent(address.toLowerCase(),()=>item);
  }
  final availableTokens=tokenOptions.values.toList(growable:false);
  if(_address.text.isEmpty&&auth.walletAddress!=null)_address.text=auth.walletAddress!;
  final txs=(_history?['transactions'] as List? ?? []).cast<Map>();
  final tokenTxs=(_history?['tokenTransactions'] as List? ?? []).cast<Map>();
  final tokenBalance=_token?['balance']?.toString() ?? '—';
  final marketPrice=_token?['marketPriceUsd'];
  final usdValue=_token?['usdValue'];
  final symbol=_token?['symbol']?.toString() ?? 'TOKEN';
  return Scaffold(
    backgroundColor: VexaColors.navy,
    body: VexaBackground(child: SafeArea(child: RefreshIndicator(
      color: VexaColors.cyan, backgroundColor: VexaColors.panel, onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.fromLTRB(18, 14, 18, 110), children: [
        Row(children: [
          const VexaLogo(size: 46), const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('VexaWallet', style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
            Text('Welcome back, ${auth.name ?? 'User'}', style: const TextStyle(color: VexaColors.muted, fontSize: 12)),
          ])),
          IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded, color: VexaColors.cyan)),
          IconButton(
            tooltip: 'Transaction history',
            onPressed: () => widget.onNavigate?.call(4),
            icon: const Icon(Icons.receipt_long_outlined, color: VexaColors.muted),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          VexaStatusBadge(
            label: auth.walletAddress == null ? 'Wallet not connected' : 'Wallet connected',
            icon: auth.walletAddress == null ? Icons.link_off_rounded : Icons.link_rounded,
            color: auth.walletAddress == null ? Colors.orangeAccent : VexaColors.green,
          ),
          if (auth.walletAddress == null)
            TextButton.icon(
              onPressed: _connectingWallet || _capabilities?['walletConnect'] == false ? null : _connectWallet,
              icon: _connectingWallet
                  ? const SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.link_rounded, size: 16),
              label: Text(_connectingWallet ? 'Connecting' : 'Connect'),
            ),
          const Spacer(),
          if (_loading) const Row(mainAxisSize: MainAxisSize.min, children: [
            SizedBox(width: 13, height: 13, child: CircularProgressIndicator(strokeWidth: 2)),
            SizedBox(width: 7),
            Text('Updating', style: TextStyle(color: VexaColors.muted, fontSize: 11)),
          ]),
        ]),
        const SizedBox(height: 14),
        if (_networks.where((item)=>item['enabled']==true).length > 1) ...[
          DropdownButtonFormField<String>(
            value: _networks.any((item)=>item['enabled']==true&&item['network']?.toString()==auth.selectedNetwork)
                ? auth.selectedNetwork : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Active network',
              helperText: 'Only networks enabled by the platform operator can be selected.',
              prefixIcon: Icon(Icons.hub_outlined),
            ),
            items: _networks.where((item)=>item['enabled']==true).map((item){
              final network=item['network']?.toString()??'';
              final chain=item['chainId']?.toString();
              return DropdownMenuItem<String>(value:network,child:Text(chain==null||chain.isEmpty?network:'$network · $chain',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:_loading?null:(value)async{
              if(value==null)return;
              await auth.selectNetwork(value);
              if(!mounted)return;
              setState((){
                _contract.clear();
                _token=null;_native=null;_history=null;_tokens=[];_customTokens=[];
                _error=null;
              });
              await _refresh();
            },
          ),
          const SizedBox(height:10),
        ],
        if (availableTokens.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: availableTokens.any((item)=>item['available']!=false&&item['contractAddress']?.toString()==_contract.text.trim())
                ? _contract.text.trim() : null,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(
              labelText: 'Configured token contracts',
              helperText: 'Choose a token configured by the platform operator.',
              prefixIcon: Icon(Icons.token_rounded),
            ),
            items: availableTokens.where((item)=>item['available']!=false).map((item){
              final address=item['contractAddress']?.toString()??'';
              final symbol=item['symbol']?.toString()??'TOKEN';
              return DropdownMenuItem<String>(value:address,child:Text('$symbol · ${address.length>12?address.substring(0,8)+'…'+address.substring(address.length-4):address}',overflow:TextOverflow.ellipsis));
            }).toList(),
            onChanged:(value){_contract.text=value??'';context.read<authprovider>().selectTokenContract(value);if(!_loading)_refresh();},
          ),
          const SizedBox(height:10),
        ],
        TextField(
          controller: _contract,
          style: const TextStyle(color: Colors.white),
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(
            labelText: 'TRC20 token contract (optional)',
            helperText: 'Leave blank to use the default token. Verify the contract on the selected network.',
            prefixIcon: Icon(Icons.token_rounded),
            labelStyle: TextStyle(color: Colors.white70),
            helperStyle: TextStyle(color: VexaColors.muted, fontSize: 10),
          ),
          onSubmitted: (_) => _loading ? null : _refresh(),
        ),
        if(_customTokenRegistrationEnabled)
          Align(alignment: Alignment.centerRight, child: TextButton.icon(
            onPressed: _loading ? null : _addCustomToken,
            icon: const Icon(Icons.add_circle_outline, size: 16),
            label: const Text('Add and verify token'),
          ))
        else
          const Align(alignment: Alignment.centerRight, child: Text(
            'Custom token registration is restricted by the operator.',
            style: TextStyle(color: VexaColors.muted,fontSize:10),
          )),
        const SizedBox(height: 18),
        VexaPanel(
          padding: const EdgeInsets.all(20),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF1269B5), Color(0xFF0B3F78), Color(0xFF09213F)]),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Text('ON-CHAIN TOKEN BALANCE', style: TextStyle(color: Color(0xFFD5EEFF), fontSize: 11, letterSpacing: 1.2, fontWeight: FontWeight.w700)),
              const Spacer(), Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: Colors.white.withOpacity(.12), borderRadius: BorderRadius.circular(20)), child: Text((_native?['network'] ?? 'Network not loaded').toString().toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700))),
            ]),
            const SizedBox(height: 15),
            Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
              const VexaLogo(size: 38), const SizedBox(width: 12),
              Expanded(child: Text(_formatAmount(tokenBalance)+' '+symbol, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -.7))),
            ]),
            const SizedBox(height: 7),
            Text(_token == null ? 'Refresh to load your on-chain token balance' : 'Verified TRC20 token balance · live network data', style: const TextStyle(color: Color(0xFFC2E5FF), fontSize: 11)),
            const SizedBox(height: 14),
            Container(padding: const EdgeInsets.all(13), decoration: BoxDecoration(color: Colors.black.withOpacity(.16), borderRadius: BorderRadius.circular(14), border: Border.all(color: Colors.white12)),
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('USD BALANCE', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: 1, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(_formatUsd(usdValue), style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
                ])),
                Container(width: 1, height: 38, color: Colors.white24), const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('PRICE PER TOKEN', style: TextStyle(color: Color(0xFFC2E5FF), fontSize: 9, letterSpacing: .7, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text(marketPrice == null ? 'Not configured' : _formatUsd(marketPrice)+' USD', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w700)),
                ])),
              ])),
            if (_token != null && marketPrice == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_token?['priceUnavailableReason']?.toString() ?? 'No reliable market price is currently available for this contract. Its on-chain token balance remains valid.', style: const TextStyle(color: Color(0xFFFFD28A), fontSize: 10))),
            const SizedBox(height: 18),
            Row(children: [
              Expanded(child: FilledButton.icon(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.sync_rounded, size: 17), label: const Text('Refresh'))),
              const SizedBox(width: 10),
              Expanded(child: OutlinedButton.icon(onPressed: () => widget.onNavigate?.call(1), icon: const Icon(Icons.swap_horiz_rounded, size: 17), label: const Text('Transfer'), style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white54)))),
            ]),
          ]),
        ),
        if (_capabilities != null && _capabilities!['writes'] != true)
          const Padding(padding: EdgeInsets.only(top: 12), child: VexaNotice(
            message: 'Transaction writing is disabled by the operator configuration. Balance and history reads can remain available independently.',
            icon: Icons.lock_outline_rounded,
          )),
        if (_error != null) Padding(
          padding: const EdgeInsets.only(top: 12),
          child: VexaNotice(message: _error!, icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        ),
        const SizedBox(height: 18),
        const VexaSectionTitle('Quick actions', subtitle: 'Open each wallet function directly'),
        Row(children: [
          _actionTile(Icons.arrow_upward_rounded, 'Send', 'Token', () => widget.onOpenOperation?.call('send'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.swap_horiz_rounded, 'Transfer', 'Token', () => widget.onOpenOperation?.call('transfer'), enabled:_canTokenWrite('transfer')),
          const SizedBox(width: 10),
          _actionTile(Icons.verified_user_outlined, 'Approve', 'Spender', () => widget.onOpenOperation?.call('approve'), enabled:_canTokenWrite('approve')),
          const SizedBox(width: 10),
          _actionTile(Icons.account_balance_wallet_outlined, 'Allowance', 'View', () => widget.onNavigate?.call(2), enabled:_canRead('allowanceRead')),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.add_circle_outline, 'Mint', 'Token', () => widget.onOpenOperation?.call('mint'), enabled:_canTokenWrite('mint')),
          const SizedBox(width: 10),
          _actionTile(Icons.local_fire_department_outlined, 'Burn', 'Token', () => widget.onOpenOperation?.call('burn'), enabled:_canTokenWrite('burn')),
          const SizedBox(width: 10),
          _actionTile(Icons.call_split_rounded, 'Transfer', 'From', () => widget.onOpenOperation?.call('transferFrom'), enabled:_canTokenWrite('transferFrom')),
          const SizedBox(width: 10),
          _actionTile(Icons.currency_exchange_rounded, 'Send TRX', 'Native', () => widget.onOpenOperation?.call('trx-transfer'), enabled:_canNativeWrite()),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _actionTile(Icons.account_balance_wallet_outlined, 'Withdraw', 'Token', () => widget.onOpenOperation?.call('withdraw'), enabled:_canTokenWrite('tokenWithdraw')),
          const SizedBox(width: 10),
          _actionTile(Icons.receipt_long_outlined, 'History', 'Records', () => widget.onNavigate?.call(4)),
          const SizedBox(width: 10),
          _actionTile(Icons.lock_outline_rounded, 'Backup', 'Wallet', () => widget.onNavigate?.call(3)),
          const SizedBox(width: 10),
          const Expanded(child: SizedBox()),
        ]),
        const SizedBox(height: 20),
        const VexaSectionTitle('Wallet resources', subtitle: 'Live TRON account resources'),
        VexaPanel(child: Column(children: [
          _resourceRow('TRX balance', '${_native?['trx'] ?? '—'} TRX', Icons.currency_exchange_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Free bandwidth', '${_native?['bandwidth']?['freeNetUsed'] ?? 0} / ${_native?['bandwidth']?['freeNetLimit'] ?? 0}', Icons.speed_rounded),
          const Divider(color: Colors.white12, height: 20),
          _resourceRow('Energy', '${_native?['energy']?['energyUsed'] ?? 0} / ${_native?['energy']?['energyLimit'] ?? 0}', Icons.bolt_rounded),
        ])),
        const SizedBox(height: 20),
        const VexaSectionTitle('Recent activity', subtitle: 'Latest transactions returned by the selected network'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (_history == null) const VexaNotice(
            message: 'Refresh your wallet to load recent on-chain activity.',
            icon: Icons.history_rounded,
          ),
          if (_history != null && txs.isEmpty && tokenTxs.isEmpty) const VexaNotice(
            message: 'No recent transactions were returned for this address.',
            icon: Icons.inbox_outlined,
          ),
          ...txs.take(5).map((tx) => _transactionRow(tx['txID']?.toString() ?? 'TRX transaction', 'Block ${tx['blockNumber'] ?? '—'}', Icons.currency_exchange_rounded)),
          ...tokenTxs.take(5).map((tx) => _transactionRow('${tx['token_info']?['symbol'] ?? 'TRC20'} transfer', 'ID: ${tx['transaction_id'] ?? '—'}', Icons.token_rounded)),
        ])),
        const SizedBox(height: 16),
        const Text('Your keys remain under your wallet security controls. Verify network and transaction details before signing.', textAlign: TextAlign.center, style: TextStyle(color: VexaColors.muted, fontSize: 10)),
        TextButton(onPressed: () => auth.logout(), child: const Text('Sign out', style: TextStyle(color: VexaColors.muted))),
      ]),
    ))),
  );
 }
 Widget _actionTile(IconData icon, String title, String subtitle, VoidCallback onTap,{bool enabled=true}) => Expanded(child: InkWell(
   borderRadius: BorderRadius.circular(18), onTap: enabled?onTap:null,
   child: VexaPanel(padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 5), child: Column(children: [
     Icon(icon, color: enabled?VexaColors.cyan:VexaColors.muted, size: 22), const SizedBox(height: 7),
     Text(title, style: TextStyle(color: enabled?Colors.white:VexaColors.muted, fontSize: 11, fontWeight: FontWeight.w700)),
     Text(enabled?subtitle:'Disabled by operator', style: const TextStyle(color: VexaColors.muted, fontSize: 9)),
   ])),
  ));
 Widget _resourceRow(String label, String value, IconData icon) => Row(children: [
   Icon(icon, color: VexaColors.cyan, size: 19), const SizedBox(width: 10),
   Expanded(child: Text(label, style: const TextStyle(color: VexaColors.muted, fontSize: 12))),
   Text(value, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
 ]);
 Widget _transactionRow(String title, String subtitle, IconData icon) => Padding(
   padding: const EdgeInsets.symmetric(vertical: 7),
   child: Row(children: [
     Container(width: 34, height: 34, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(11)), child: Icon(icon, color: VexaColors.cyan, size: 17)),
     const SizedBox(width: 10),
     Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
       Text(title, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600), maxLines: 1, overflow: TextOverflow.ellipsis),
       Text(subtitle, style: const TextStyle(color: VexaColors.muted, fontSize: 9), maxLines: 1, overflow: TextOverflow.ellipsis),
     ])),
     const Icon(Icons.chevron_right_rounded, color: VexaColors.muted, size: 18),
   ]),
 );
}
