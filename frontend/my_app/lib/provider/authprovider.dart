import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:my_app/services/tron_wallet_import.dart';
import 'package:my_app/services/tron_local_transaction_signer.dart';
import 'package:my_app/services/wallet_backup_crypto.dart';

class authprovider with ChangeNotifier {
  static const _secureStorage=FlutterSecureStorage();
  static const _walletKeyStorageKey='vexawallet.tron.private_key';
  static const String _baseUrl=String.fromEnvironment('API_BASE_URL');
  static String get _normalizedBaseUrl =>
      _baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');

  static Uri _apiEndpoint(String path) {
    final base = _normalizedBaseUrl;
    final parsed = Uri.tryParse(base);
    if (base.isEmpty ||
        parsed == null ||
        parsed.scheme != 'https' ||
        parsed.host.isEmpty ||
        parsed.hasQuery ||
        parsed.hasFragment) {
      throw Exception('API_BASE_URL must be the backend HTTPS origin, for example https://vexawallet-server.onrender.com.');
    }
    return Uri.parse('$base$path');
  }
  String? _token,_userId,_name,_email,_error,_walletAddress,_selectedTokenContract,_selectedNetwork;
  bool _isLoading=false;
  int _walletActivityRevision=0;
  bool get isLoading=>_isLoading;
  int get walletActivityRevision=>_walletActivityRevision;

  // Confirmed on-chain writes invalidate the dashboard's cached holdings.
  void markWalletActivityConfirmed(){
    _walletActivityRevision++;
    notifyListeners();
  }
  bool get isAuthenticated=>_token!=null;
  String? get token=>_token;
  String? get userId=>_userId;
  String? get name=>_name;
  String? get email=>_email;
  String? get error=>_error;
  String? get walletAddress=>_walletAddress;
  String? get selectedTokenContract=>_selectedTokenContract;
  String? get selectedNetwork=>_selectedNetwork;

  Future<void> selectTokenContract(String? contractAddress) async {
    final value=contractAddress?.trim();
    _selectedTokenContract=value==null||value.isEmpty?null:value;
    final prefs=await SharedPreferences.getInstance();
    if(_selectedTokenContract==null) await prefs.remove("selectedTronTokenContract");
    else await prefs.setString("selectedTronTokenContract",_selectedTokenContract!);
    notifyListeners();
  }

  Future<void> selectNetwork(String? network) async {
    final value=network?.trim();
    if(value==_selectedNetwork)return;
    _selectedNetwork=value==null||value.isEmpty?null:value;
    _selectedTokenContract=null;
    final prefs=await SharedPreferences.getInstance();
    if(_selectedNetwork==null) await prefs.remove("selectedTronNetwork");
    else await prefs.setString("selectedTronNetwork",_selectedNetwork!);
    await prefs.remove("selectedTronTokenContract");
    notifyListeners();
  }

  Future<Map<String,dynamic>> _request(String method,String path,{Map<String,dynamic>? body}) async {
    final headers=<String,String>{'Accept':'application/json'};
    if(_token!=null)headers['Authorization']='Bearer $_token';
    if(body!=null)headers['Content-Type']='application/json';
    var uri=_apiEndpoint(path);
    final requestBody=body==null?null:Map<String,dynamic>.from(body);
    final encoded=requestBody==null?null:jsonEncode(requestBody);
    final response=method=='GET' ? await http.get(uri,headers:headers).timeout(const Duration(seconds:30))
      :method=='PUT' ? await http.put(uri,headers:headers,body:encoded).timeout(const Duration(seconds:30))
      :method=='DELETE' ? await http.delete(uri,headers:headers).timeout(const Duration(seconds:30))
      :await http.post(uri,headers:headers,body:encoded).timeout(const Duration(seconds:30));
    Map<String,dynamic> decoded={};
    if(response.body.trim().isNotEmpty){
      try{
        final value=jsonDecode(response.body);
        if(value is Map<String,dynamic>){
          decoded=value;
        }else if(response.statusCode>=200&&response.statusCode<300){
          throw Exception('The API returned an unexpected response format.');
        }
      }on FormatException{
        final contentType=response.headers['content-type']??'';
        final detail=contentType.contains('text/html')
          ? 'The backend returned an HTML page instead of JSON. Check the Render service URL and deployment.'
          : 'The backend returned invalid JSON (HTTP ${response.statusCode}).';
        throw Exception(detail);
      }
    }
    if(response.statusCode<200||response.statusCode>=300){
      final detail=decoded['message']?.toString()??decoded['configurationError']?.toString()??decoded['error']?.toString();
      throw Exception(detail??'API request failed (HTTP ${response.statusCode}).');
    }
    return decoded;
  }
  Future<void> _saveSession(Map<String,dynamic> data) async {
    final user=Map<String,dynamic>.from(data['user'] as Map);
    final newToken=data['token'] as String?;
    if(newToken==null||newToken.isEmpty)throw Exception('API did not return a session token');
    _token=newToken;_userId=user['userId']?.toString();_name=user['name']?.toString();_email=user['email']?.toString();_walletAddress=user['walletAddress']?.toString()??_walletAddress;
    final prefs=await SharedPreferences.getInstance();
    await prefs.setString('token',newToken);
    if(_userId!=null)await prefs.setString('userId',_userId!);
    if(_name!=null)await prefs.setString('name',_name!);
    if(_email!=null)await prefs.setString('email',_email!);
    if(_walletAddress!=null)await prefs.setString('tronWalletAddress',_walletAddress!);
    notifyListeners();
  }
  Future<void> restoreSession() async {
    final prefs=await SharedPreferences.getInstance();
    _token=prefs.getString('token');_userId=prefs.getString('userId');_name=prefs.getString('name');_email=prefs.getString('email');_walletAddress=prefs.getString('tronWalletAddress');_selectedTokenContract=prefs.getString('selectedTronTokenContract');
    // A locally cached network is never authoritative; Render owns network selection.
    _selectedNetwork=null;
    await prefs.remove('selectedTronNetwork');
    if(_token!=null){
      try {
        final session=await _request('GET','/api/auth/me');
        final user=Map<String,dynamic>.from(session['user'] as Map);
        _error=null;
        _name=user['name']?.toString()??_name;
        _email=user['email']?.toString()??_email;
        final serverAddress=user['walletAddress']?.toString();
        final key=await _secureStorage.read(key:_walletKeyStorageKey);
        if(key!=null){
          final derived=TronWalletImport.deriveAddress(key);
          if(serverAddress==null||derived!=serverAddress)throw Exception('Imported wallet does not match this account.');
          _walletAddress=derived;
        } else {
          _walletAddress=serverAddress;
        }
      } catch(error) {
        final detail=error.toString().toLowerCase();
        final rejectedSession=detail.contains('invalid or expired session')||
          detail.contains('authentication required')||
          detail.contains('account no longer exists')||
          detail.contains('http 401');
        if(rejectedSession){
          await logout();
          return;
        }
        // A Render outage, provider timeout, or temporary network failure is
        // not evidence that the user's JWT is invalid. Keep the cached session
        // so a transient backend failure does not force an unnecessary logout.
        _error='Unable to validate the saved session with VexaWallet right now. Your session was kept; reconnect and retry.';
      }

    }
    notifyListeners();
  }
  Future<void> register({required String name,required String email,required String password,required String walletAddress,required String privateKey}) async {
    final derived=TronWalletImport.deriveAddress(privateKey);
    if(derived.toUpperCase()!=walletAddress.trim().toUpperCase())throw Exception('The private key does not match the TRON wallet address.');
    await _secureStorage.write(key:_walletKeyStorageKey,value:privateKey.trim());
    try {
      await _requestSession('/api/auth/register',{'name':name.trim(),'email':email.trim(),'password':password,'walletAddress':derived},{200,201});
      _walletAddress=derived;
      final prefs=await SharedPreferences.getInstance();
      await prefs.setString('tronWalletAddress',derived);
      notifyListeners();
    } catch(e) {
      await _secureStorage.delete(key:_walletKeyStorageKey);
      rethrow;
    }
  }
  Future<void> login({required String email,required String password})=>_requestSession('/api/auth/login',{'email':email.trim(),'password':password},{200});
  Future<void> _requestSession(String path,Map<String,dynamic> body,Set<int> successCodes) async {
    _isLoading=true;_error=null;notifyListeners();
    try{
      final response=await http.post(
        _apiEndpoint(path),
        headers:const{'Accept':'application/json','Content-Type':'application/json'},
        body:jsonEncode(body),
      ).timeout(const Duration(seconds:25));

      Map<String,dynamic> decoded={};
      if(response.body.trim().isNotEmpty){
        dynamic value;
        try {
          value=jsonDecode(response.body);
        } on FormatException {
          final contentType=response.headers['content-type']??'';
          final detail=contentType.contains('text/html') ||
                  response.body.trimLeft().toLowerCase().startsWith('<!doctype html') ||
                  response.body.trimLeft().toLowerCase().startsWith('<html')
              ? 'The backend returned an HTML page instead of JSON. Check the Render backend URL and deployment.'
              : 'The backend returned invalid JSON (HTTP ${response.statusCode}).';
          throw Exception(detail);
        }
        if(value is Map){
          decoded=Map<String,dynamic>.from(value);
        } else {
          throw Exception('The backend returned an unexpected response format (HTTP ${response.statusCode}).');
        }
      }

      if(!successCodes.contains(response.statusCode)){
        throw Exception(decoded['message']?.toString()??'Request failed (HTTP ${response.statusCode}).');
      }
      await _saveSession(decoded);
    } on TimeoutException {
      _error='The request timed out. Check your connection and try again.';
      rethrow;
    } catch(e){
      _error=e.toString().replaceFirst('Exception: ','');
      rethrow;
    } finally {
      _isLoading=false;
      notifyListeners();
    }
  }
  Future<String> connectWallet() async {
    final key = await _secureStorage.read(key: _walletKeyStorageKey);
    if (key == null || key.trim().isEmpty) {
      throw Exception('Import or restore your TRON wallet before connecting.');
    }
    final derived = TronWalletImport.deriveAddress(key);
    if (_walletAddress != null &&
        derived.toUpperCase() != _walletAddress!.toUpperCase()) {
      throw Exception('The locally stored private key does not match this account wallet.');
    }
    _walletAddress = derived;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('tronWalletAddress', derived);
    notifyListeners();
    return derived;
  }

  Future<Map<String, dynamic>> getNetworkConfiguration() async {
    // The backend is the single source of truth: this deployment has one
    // Render-selected network. Never send a client-selected network override.
    final response = await _request('GET', '/api/token/network');
    final activeNetwork = response['network']?.toString().trim();
    if (activeNetwork != null &&
        activeNetwork.isNotEmpty &&
        activeNetwork != _selectedNetwork) {
      await selectNetwork(activeNetwork);
    }
    return response;
  }

  Future<Map<String, dynamic>> getWalletCapabilities() =>
      _request('GET', '/api/token/capabilities');

  Future<List<Map<String, dynamic>>> getConfiguredTokens() async {
    final response = await _request('GET', '/api/token/tokens');
    final items = response['tokens'];
    if (items is! List) {
      throw const FormatException('The configured token registry response is invalid.');
    }
    return items.whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList(growable: false);
  }

  static const _customTokenStorageKey = 'vexawallet.custom_tron_tokens';

  Future<List<Map<String, dynamic>>> getSavedCustomTokens({String? network}) async {
    final prefs = await SharedPreferences.getInstance();
    final entries = prefs.getStringList(_customTokenStorageKey) ?? const <String>[];
    final tokens = <Map<String, dynamic>>[];
    for (final entry in entries) {
      try {
        final decoded = jsonDecode(entry);
        if (decoded is Map) {
          final item=Map<String, dynamic>.from(decoded);
          if(network==null||item['network']?.toString()==network)tokens.add(item);
        }
      } catch (_) {}
    }
    return tokens;
  }

  Future<Map<String, dynamic>> addCustomToken(String contractAddress, {String? priceUsd}) async {
    final normalized = contractAddress.trim();
    if (normalized.isEmpty) throw Exception('Enter a token contract address.');
    final body = <String, dynamic>{'contractAddress': normalized};
    final explicitPrice = priceUsd?.trim();
    if (explicitPrice != null && explicitPrice.isNotEmpty) {
      body['priceUsd'] = explicitPrice;
    }
    final response = await _request('POST', '/api/token/tokens', body: body);
    final metadata = response['token'] is Map
        ? Map<String, dynamic>.from(response['token'] as Map)
        : Map<String, dynamic>.from(response);
    final prefs = await SharedPreferences.getInstance();
    final saved = await getSavedCustomTokens();
    saved.removeWhere((item) => item['contractAddress']?.toString().toLowerCase() == normalized.toLowerCase() && item['network']?.toString()==metadata['network']?.toString());
    saved.add({
      'contractAddress': metadata['contractAddress']?.toString() ?? normalized,
      'name': metadata['name']?.toString() ?? 'Token',
      'symbol': metadata['symbol']?.toString() ?? 'TOKEN',
      'decimals': metadata['decimals'],
      'priceSource': metadata['priceSource']?.toString() ?? 'none',
      'priceIsExplicit': metadata['priceIsExplicit'] == true,
      if (metadata['priceUsd'] != null) 'priceUsd': metadata['priceUsd'],
      'custom': true,
      'network': metadata['network']?.toString() ?? _selectedNetwork,
    });
    await prefs.setStringList(_customTokenStorageKey, saved.map(jsonEncode).toList());
    return metadata;
  }

  Future<void> removeCustomToken(String contractAddress,{String? network}) async {
    final prefs = await SharedPreferences.getInstance();
    final saved = await getSavedCustomTokens();
    saved.removeWhere((item) => item['contractAddress']?.toString().toLowerCase() == contractAddress.trim().toLowerCase() && (network==null||item['network']?.toString()==network));
    await prefs.setStringList(_customTokenStorageKey, saved.map(jsonEncode).toList());
  }

  Future<int> getTokenDecimals({String? contractAddress}) async {
    final query = <String, String>{};
    if (contractAddress != null && contractAddress.trim().isNotEmpty) {
      query['contractAddress'] = contractAddress.trim();
    }
    final uri = Uri(
      path: '/api/token/metadata',
      queryParameters: query.isEmpty ? null : query,
    );
    final response = await _request('GET', uri.toString());
    final decimals = int.tryParse(response['decimals']?.toString() ?? '');
    if (decimals == null || decimals < 0 || decimals > 30) {
      throw Exception('The configured token returned invalid decimal precision.');
    }
    return decimals;
  }

  Future<Map<String, dynamic>> getTokenBalance(String address, {String? contractAddress}) async {
    final query = <String, String>{'address': address.trim()};
    if (contractAddress != null && contractAddress.trim().isNotEmpty) {
      query['contractAddress'] = contractAddress.trim();
    }
    return _request('GET', Uri(path: '/api/token/balance', queryParameters: query).toString());
  }

  Future<Map<String, dynamic>> getNativeBalance(String address) async {
    return _request('GET', Uri(path: '/api/token/native-balance',
      queryParameters: {'address': address.trim()}).toString());
  }

  Future<Map<String,dynamic>> getVexaSwapPoolInfo({
    required String tokenA, required String tokenB, required String signerAddress,
  }) async {
    final query=Uri(path:'/api/token/swap/pool',queryParameters:{
      'tokenA':tokenA,'tokenB':tokenB,'signerAddress':signerAddress,
    }).toString();
    return _request('GET',query);
  }

  Future<Map<String,dynamic>> getVexaSwapQuote({
    required String tokenIn, required String tokenOut,
    required String amountInRaw, required String signerAddress,
  }) async {
    return _request('POST','/api/token/swap/quote',body:{
      'tokenIn':tokenIn,'tokenOut':tokenOut,
      'amountInRaw':amountInRaw,'signerAddress':signerAddress,
    });
  }

  Future<Map<String, dynamic>> getTokenAllowance(String owner, String spender, {String? contractAddress}) async {
    final query = <String, String>{'owner': owner.trim(), 'spender': spender.trim()};
    if (contractAddress != null && contractAddress.trim().isNotEmpty) {
      query['contractAddress'] = contractAddress.trim();
    }
    return _request('GET', Uri(path: '/api/token/allowance', queryParameters: query).toString());
  }

  static String parseUnits(String input, int decimals) {
    if (decimals < 0 || decimals > 30) {
      throw const FormatException('Unsupported token decimal precision.');
    }
    final match = RegExp(r'^(\d+)(?:\.(\d+))?$').firstMatch(input.trim());
    if (match == null) {
      throw const FormatException('Enter a valid non-negative decimal amount.');
    }
    final whole = match.group(1)!;
    final fraction = match.group(2) ?? '';
    if (fraction.length > decimals) {
      throw FormatException('This token supports at most ' + decimals.toString() + ' decimal places.');
    }
    final scale = BigInt.from(10).pow(decimals);
    final fractionalUnits = fraction.isEmpty
        ? BigInt.zero
        : BigInt.parse(fraction.padRight(decimals, '0'));
    return (BigInt.parse(whole) * scale + fractionalUnits).toString();
  }

  Future<Map<String,dynamic>> executeTokenAction(String action,Map<String,dynamic> params) async {
    if (_token == null) throw Exception('Please sign in first.');
    final address = _walletAddress;
    if (address == null) throw Exception('Import or restore your TRON wallet first.');
    final privateKey = await _secureStorage.read(key: _walletKeyStorageKey);
    if (privateKey == null || privateKey.trim().isEmpty) {
      throw Exception('No locally stored wallet key is available. Restore your encrypted wallet backup first.');
    }

    final prepared = await _request(
      'POST',
      '/api/token/prepare/$action',
      body: {...params, 'signerAddress': address},
    );
    final transaction = Map<String,dynamic>.from(prepared['transaction'] as Map);
    final network = prepared['network']?.toString();
    final chainId = prepared['chainId']?.toString();
    if (network == null || network.isEmpty || chainId == null || chainId.isEmpty) {
      throw Exception('The backend did not return a complete network identity for this transaction.');
    }
    if (_selectedNetwork != null && _selectedNetwork != network) {
      throw Exception('The prepared transaction does not match the selected TRON network.');
    }

    // Sign locally with the imported key. The private key is never included in
    // the request body or sent to the VexaWallet backend.
    final signedTransaction = TronLocalTransactionSigner.signTransaction(
      transaction: transaction,
      privateKeyHex: privateKey,
      expectedAddress: address,
      expectedNetwork: network,
      transactionNetwork: network,
      expectedChainId: chainId,
      transactionChainId: chainId,
    );
    final hash = signedTransaction['txID']?.toString().toLowerCase();
    if (hash == null || !RegExp(r'^[0-9a-f]{64}$').hasMatch(hash)) {
      throw Exception('The local signer did not return a valid transaction ID.');
    }

    // The backend revalidates the unsigned preparation and the signed payload,
    // then atomically marks it signed before the existing broadcast workflow.
    await _request(
      'POST',
      '/api/token/wallet/sign',
      body: {
        'transaction': transaction,
        'signedTransaction': signedTransaction,
        'loginAddress': address,
        'method': prepared['method'],
        'localSigning': true,
      },
    );
    await _request(
      'POST',
      '/api/token/transactions/$hash/broadcast',
      body: {'transaction': signedTransaction},
    );

    var lastStatus = 'pending';
    var lastFinality = 'not_yet_observed';
    String? verificationError;
    for (var i = 0; i < 30; i++) {
      await Future<void>.delayed(const Duration(seconds: 2));
      try {
        final verified = await _request('GET', '/api/token/transactions/$hash');
        lastStatus = verified['status']?.toString() ?? 'pending';
        lastFinality = verified['finality']?.toString() ?? lastFinality;
        verificationError = null;
        if (lastStatus == 'confirmed') {
          markWalletActivityConfirmed();
          return {...verified, 'transactionHash': hash};
        }
        if (lastStatus == 'failed') {
          throw Exception('The TRON network reported a failed transaction.');
        }
      } catch (error) {
        if (error.toString().contains('failed transaction')) rethrow;
        verificationError = error.toString().replaceFirst('Exception: ', '');
        if (RegExp(r'HTTP (400|401|403|404)\b').hasMatch(verificationError)) {
          break;
        }
      }
    }
    final message = verificationError == null
        ? 'Transaction submitted. Network finality: $lastFinality. It is not confirmed yet; verify it again shortly.'
        : 'Transaction was submitted, but its status could not be verified: $verificationError';
    return {
      'transactionHash': hash,
      'status': lastStatus,
      'finality': lastFinality,
      'confirmed': false,
      'verificationError': verificationError,
      'message': message,
    };
  }


  /// Request an unsigned oracle update for the connected account's registered wallet.
  /// The private key is never sent to the backend.
  Future<Map<String, dynamic>> prepareOraclePrice(String tokenAddress) async {
    if (_token == null) throw Exception('Please sign in first.');
    if (_walletAddress == null) throw Exception('Connect your existing TRON wallet first.');
    final normalized = tokenAddress.trim();
    if (normalized.isEmpty) throw const FormatException('A token contract address is required.');
    return _request('POST', '/api/token/oracle/publish/prepare',
        body: {'tokenAddress': normalized});
  }

  Future<Map<String, dynamic>> prepareOracleReporterAuthorization() async {
    if (_token == null) throw Exception('Please sign in first.');
    if (_walletAddress == null) throw Exception('Connect your existing TRON wallet first.');
    return _request('POST', '/api/token/oracle/reporter/authorize/prepare',
        body: const {});
  }

  Future<Map<String, dynamic>> signAndBroadcastOraclePrice(
    Map<String, dynamic> prepared,
  ) => signAndBroadcastOracleTransaction(
        prepared,
        methodName: 'Publish verified VexaWallet oracle price',
      );

  /// Sign locally with the imported wallet, broadcast the exact prepared
  /// payload, and wait for the backend's solidified on-chain effect check.
  Future<Map<String, dynamic>> signAndBroadcastOracleTransaction(
    Map<String, dynamic> prepared, {
    required String methodName,
  }) async {
    if (_token == null) throw Exception('Please sign in first.');
    final address = _walletAddress;
    if (address == null) throw Exception('Connect your existing TRON wallet first.');
    final privateKey = await _secureStorage.read(key: _walletKeyStorageKey);
    if (privateKey == null || privateKey.trim().isEmpty) {
      throw Exception('Restore your existing wallet on this device before signing an oracle transaction.');
    }
    final transactionValue = prepared['transaction'];
    if (transactionValue is! Map) {
      throw const FormatException('The backend did not return an unsigned oracle transaction.');
    }
    final transaction = Map<String, dynamic>.from(transactionValue);
    final network = prepared['network']?.toString();
    final chainId = prepared['chainId']?.toString();
    if (network == null || network.isEmpty || chainId == null || chainId.isEmpty) {
      throw Exception('The prepared oracle transaction has no complete network identity.');
    }
    if (_selectedNetwork != null && _selectedNetwork != network) {
      throw Exception('The prepared oracle transaction does not match the active wallet network.');
    }

    final signed = TronLocalTransactionSigner.signTransaction(
      transaction: transaction,
      privateKeyHex: privateKey,
      expectedAddress: address,
      expectedNetwork: network,
      transactionNetwork: network,
      expectedChainId: chainId,
      transactionChainId: chainId,
    );
    final txId = signed['txID']?.toString().toLowerCase();
    if (txId == null || !RegExp(r'^[0-9a-f]{64}
    if (_token == null) throw Exception('Please sign in first.');
    final safeLimit = limit.clamp(1, 100);
    final response = await _request(
      'GET',
      '/api/token/transactions?limit=$safeLimit',
    );
    final items = response['transactions'];
    if (items is! List) {
      throw const FormatException('The transaction history response is invalid.');
    }
    return items
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList(growable: false);
  }

  Future<Map<String, dynamic>> loadAccountHistory(
    String address, {
    int limit = 50,
  }) async {
    if (_token == null) throw Exception('Please sign in first.');
    final normalizedAddress = address.trim();
    if (normalizedAddress.isEmpty) {
      throw const FormatException('A TRON wallet address is required to load account history.');
    }
    final safeLimit = limit.clamp(1, 50);
    final query = Uri(
      path: '/api/token/history',
      queryParameters: {
        'address': normalizedAddress,
        'limit': safeLimit.toString(),
      },
    ).toString();
    return _request('GET', query);
  }

  Future<Map<String, dynamic>> refreshTransactionStatus(String transactionHash) async {
    if (_token == null) throw Exception('Please sign in first.');
    final normalizedHash = transactionHash.trim().toLowerCase();
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(normalizedHash)) {
      throw const FormatException('Invalid transaction hash.');
    }
    return _request('GET', '/api/token/transactions/$normalizedHash');
  }

  Future<void> backupWallet(String recoveryPassword) async {
    if (_token == null) throw Exception('Please sign in first.');
    final key = await _secureStorage.read(key: _walletKeyStorageKey);
    if (key == null) {
      throw Exception('No locally stored wallet key is available on this device.');
    }
    final encrypted = WalletBackupCrypto.encrypt(key, recoveryPassword);
    await _request('PUT', '/api/auth/wallet-backup', body: encrypted);
  }

  Future<void> restoreWallet(String recoveryPassword) async {
    if (_token == null) throw Exception('Please sign in first.');
    final response = await _request('GET', '/api/auth/wallet-backup');
    final backup = Map<String, dynamic>.from(response['backup'] as Map);
    final privateKey = WalletBackupCrypto.decrypt(backup, recoveryPassword);
    final derived = TronWalletImport.deriveAddress(privateKey);
    if (_walletAddress != null &&
        derived.toUpperCase() != _walletAddress!.toUpperCase()) {
      throw Exception('Recovered key does not match this account wallet.');
    }
    await _secureStorage.write(key: _walletKeyStorageKey, value: privateKey);
    _walletAddress = derived;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('tronWalletAddress', derived);
    notifyListeners();
  }

  Future<void> deleteWalletBackup() async {
    if (_token == null) throw Exception('Please sign in first.');
    await _request('DELETE', '/api/auth/wallet-backup');
  }

  Future<void> logout() async {
    final prefs = await SharedPreferences.getInstance();
    for (final key in ['token', 'userId', 'name', 'email', 'tronWalletAddress', 'selectedTronTokenContract']) {
      await prefs.remove(key);
    }
    _token = null;
    _userId = null;
    _name = null;
    _email = null;
    _walletAddress = null;
    _selectedTokenContract = null;
    notifyListeners();
  }
}
).hasMatch(txId)) {
      throw Exception('The local wallet signer returned an invalid transaction ID.');
    }

    await _request('POST', '/api/token/wallet/sign', body: {
      'transaction': transaction,
      'signedTransaction': signed,
      'loginAddress': address,
      'method': methodName,
      'localSigning': true,
    });
    await _request('POST', '/api/token/transactions/$txId/broadcast',
        body: {'transaction': signed});

    var lastStatus = 'pending';
    String? verificationError;
    Map<String, dynamic> lastVerification = const {};
    for (var attempt = 0; attempt < 30; attempt++) {
      await Future<void>.delayed(const Duration(seconds: 2));
      try {
        final verified = await _request('GET', '/api/token/transactions/$txId');
        lastVerification = verified;
        lastStatus = verified['status']?.toString() ?? 'pending';
        verificationError = null;
        if (lastStatus == 'confirmed' && verified['confirmed'] == true) {
          markWalletActivityConfirmed();
          return {
            ...prepared,
            ...verified,
            'transactionHash': txId,
            'confirmed': true,
            'published': prepared['action'] == 'oracle-publish',
          };
        }
        if (lastStatus == 'failed') {
          throw Exception('The TRON network reported that the oracle transaction failed.');
        }
      } catch (error) {
        if (error.toString().contains('oracle transaction failed')) rethrow;
        verificationError = error.toString().replaceFirst('Exception: ', '');
        if (RegExp(r'HTTP (400|401|403|404)\b').hasMatch(verificationError)) {
          break;
        }
      }
    }

    return {
      ...prepared,
      ...lastVerification,
      'transactionHash': txId,
      'status': lastStatus,
      'confirmed': false,
      'published': false,
      'verificationError': verificationError,
      'message': verificationError == null
          ? 'The oracle transaction was submitted but its solidified on-chain effect is not confirmed yet.'
          : 'The oracle transaction was submitted, but its status could not be verified: $verificationError',
    };
  }

  Future<List<Map<String, dynamic>>> loadTransactionHistory({int limit = 50}) async {
    if (_token == null) throw Exception('Please sign in first.');
    final safeLimit = limit.clamp(1, 100);
    final response = await _request(
      'GET',
      '/api/token/transactions?limit=$safeLimit',
    );
    final items = response['transactions'];
    if (items is! List) {
      throw const FormatException('The transaction history response is invalid.');
    }
    return items
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList(growable: false);
  }

  Future<Map<String, dynamic>> loadAccountHistory(
    String address, {
    int limit = 50,
  }) async {
    if (_token == null) throw Exception('Please sign in first.');
    final normalizedAddress = address.trim();
    if (normalizedAddress.isEmpty) {
      throw const FormatException('A TRON wallet address is required to load account history.');
    }
    final safeLimit = limit.clamp(1, 50);
    final query = Uri(
      path: '/api/token/history',
      queryParameters: {
        'address': normalizedAddress,
        'limit': safeLimit.toString(),
      },
    ).toString();
    return _request('GET', query);
  }

  Future<Map<String, dynamic>> refreshTransactionStatus(String transactionHash) async {
    if (_token == null) throw Exception('Please sign in first.');
    final normalizedHash = transactionHash.trim().toLowerCase();
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(normalizedHash)) {
      throw const FormatException('Invalid transaction hash.');
    }
    return _request('GET', '/api/token/transactions/$normalizedHash');
  }

  Future<void> backupWallet(String recoveryPassword) async {
    if (_token == null) throw Exception('Please sign in first.');
    final key = await _secureStorage.read(key: _walletKeyStorageKey);
    if (key == null) {
      throw Exception('No locally stored wallet key is available on this device.');
    }
    final encrypted = WalletBackupCrypto.encrypt(key, recoveryPassword);
    await _request('PUT', '/api/auth/wallet-backup', body: encrypted);
  }

  Future<void> restoreWallet(String recoveryPassword) async {
    if (_token == null) throw Exception('Please sign in first.');
    final response = await _request('GET', '/api/auth/wallet-backup');
    final backup = Map<String, dynamic>.from(response['backup'] as Map);
    final privateKey = WalletBackupCrypto.decrypt(backup, recoveryPassword);
    final derived = TronWalletImport.deriveAddress(privateKey);
    if (_walletAddress != null &&
        derived.toUpperCase() != _walletAddress!.toUpperCase()) {
      throw Exception('Recovered key does not match this account wallet.');
    }
    await _secureStorage.write(key: _walletKeyStorageKey, value: privateKey);
    _walletAddress = derived;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('tronWalletAddress', derived);
    notifyListeners();
  }

  Future<void> deleteWalletBackup() async {
    if (_token == null) throw Exception('Please sign in first.');
    await _request('DELETE', '/api/auth/wallet-backup');
  }

  Future<void> logout() async {
    final prefs = await SharedPreferences.getInstance();
    for (final key in ['token', 'userId', 'name', 'email', 'tronWalletAddress', 'selectedTronTokenContract']) {
      await prefs.remove(key);
    }
    _token = null;
    _userId = null;
    _name = null;
    _email = null;
    _walletAddress = null;
    _selectedTokenContract = null;
    notifyListeners();
  }
}
