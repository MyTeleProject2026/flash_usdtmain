import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:my_app/services/tron_wallet_import.dart';
import 'package:my_app/services/wallet_backup_crypto.dart';

class authprovider with ChangeNotifier {
  static const _secureStorage=FlutterSecureStorage();
  static const _walletKeyStorageKey='vexawallet.tron.private_key';
  static const String _baseUrl=String.fromEnvironment('API_BASE_URL',defaultValue:'https://vexawallet-server.onrender.com');
  String? _token,_userId,_name,_email,_error,_walletAddress;
  bool _isLoading=false;
  bool get isLoading=>_isLoading;
  bool get isAuthenticated=>_token!=null;
  String? get token=>_token;
  String? get userId=>_userId;
  String? get name=>_name;
  String? get email=>_email;
  String? get error=>_error;
  String? get walletAddress=>_walletAddress;

  Future<Map<String,dynamic>> _request(String method,String path,{Map<String,dynamic>? body}) async {
    final headers=<String,String>{'Accept':'application/json'};
    if(_token!=null)headers['Authorization']='Bearer $_token';
    if(body!=null)headers['Content-Type']='application/json';
    final uri=Uri.parse('$_baseUrl$path');
    final encoded=body==null?null:jsonEncode(body);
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
      throw Exception(decoded['message']?.toString()??'API request failed (HTTP ${response.statusCode}).');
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
    _token=prefs.getString('token');_userId=prefs.getString('userId');_name=prefs.getString('name');_email=prefs.getString('email');_walletAddress=prefs.getString('tronWalletAddress');
    if(_token!=null){
      try {
        final session=await _request('GET','/api/auth/me');
        final user=Map<String,dynamic>.from(session['user'] as Map);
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
      } catch(_) { await logout(); return; }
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
        Uri.parse('$_baseUrl$path'),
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
  Future<String> _launchWalletRequest(String endpoint,Map<String,dynamic>? body,String action) async {
    if(_token==null)throw Exception('Please sign in first');
    final request=await _request('POST',endpoint,body:body);
    final launched=await launchUrl(Uri.parse(request['deepLink'].toString()),mode:LaunchMode.externalApplication);
    if(!launched)throw Exception('Could not open TronLink. Install TronLink and try again.');
    final actionId=request['actionId'].toString();
    for(var i=0;i<140;i++){
      await Future<void>.delayed(const Duration(seconds:2));
      final status=await _request('GET','/api/token/wallet/requests/$actionId');
      if(status['status']=='expired')throw Exception('Wallet request expired. Please try again.');
      if(status['status']=='callback_received'){
        final callback=Map<String,dynamic>.from(status['callback'] as Map? ?? {});
        if(callback['code']!=0)throw Exception(callback['message']?.toString().isNotEmpty==true?callback['message'].toString():'Wallet request was rejected.');
        if(action=='sign'&&callback['successful']!=true)throw Exception(callback['message']?.toString().isNotEmpty==true?callback['message'].toString():'Wallet did not confirm successful transaction submission.');
        if(action=='connect'){
          final address=callback['address']?.toString();
          if(address==null||address.isEmpty)throw Exception('Wallet did not return an address.');
          _walletAddress=address;
          final prefs=await SharedPreferences.getInstance();
          await prefs.setString('tronWalletAddress',address);
          notifyListeners();
          return address;
        }
        final hash=callback['transactionHash']?.toString();
        if(hash==null||hash.isEmpty)throw Exception('Wallet callback did not include a transaction hash.');
        return hash;
      }
    }
    throw Exception('No response received from TronLink. Return to the app and retry the request.');
  }
  Future<String> connectWallet()=>_launchWalletRequest('/api/token/wallet/connect',null,'connect');

  Future<int> getTokenDecimals({String? contractAddress, String? address}) async {
    final targetAddress = address ?? _walletAddress;
    if (targetAddress == null || targetAddress.isEmpty) {
      throw Exception('Connect a TRON wallet before loading token precision.');
    }
    final query = <String, String>{'address': targetAddress};
    if (contractAddress != null && contractAddress.trim().isNotEmpty) {
      query['contractAddress'] = contractAddress.trim();
    }
    final response = await _request(
      'GET',
      '/api/token/balance?${Uri(queryParameters: query).query}',
    );
    final decimals = int.tryParse(response['decimals']?.toString() ?? '');
    if (decimals == null || decimals < 0 || decimals > 30) {
      throw Exception('The configured token returned invalid decimal precision.');
    }
    return decimals;
  }

  static String parseUnits(String input, int decimals) {
    if (decimals < 0 || decimals > 30) {
      throw const FormatException('Unsupported token decimal precision.');
    }
    final match = RegExp(r'^(\\d+)(?:\\.(\\d+))?
    final address=_walletAddress;
    if(address==null)throw Exception('Connect your TRON wallet first.');
    final prepared=await _request('POST','/api/token/prepare/$action',body:{...params,'signerAddress':address});
    final tx=Map<String,dynamic>.from(prepared['transaction'] as Map);
    final hash=await _launchWalletRequest('/api/token/wallet/sign',{'transaction':tx,'loginAddress':address,'method':prepared['method']},'sign');
    var lastStatus='pending';
    for(var i=0;i<30;i++){
      await Future<void>.delayed(const Duration(seconds:2));
      try{
        final verified=await _request('GET','/api/token/transactions/$hash');
        lastStatus=verified['status']?.toString()??'pending';
        if(lastStatus=='confirmed')return {...verified,'transactionHash':hash};
        if(lastStatus=='failed')throw Exception('The TRON network reported a failed transaction.');
      }catch(e){if(e.toString().contains('failed transaction'))rethrow;}
    }
    return {'transactionHash':hash,'status':lastStatus,'confirmed':false,'message':'Wallet submitted the transaction. On-chain confirmation is still pending; verify it again shortly.'};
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
    for (final key in ['token', 'userId', 'name', 'email', 'tronWalletAddress']) {
      await prefs.remove(key);
    }
    _token = null;
    _userId = null;
    _name = null;
    _email = null;
    _walletAddress = null;
    notifyListeners();
  }
}
).firstMatch(input.trim());
    if (match == null) {
      throw const FormatException('Enter a valid positive decimal amount.');
    }
    final whole = match.group(1)!;
    final fraction = match.group(2) ?? '';
    if (fraction.length > decimals) {
      throw FormatException('This token supports at most $decimals decimal places.');
    }
    final scale = BigInt.from(10).pow(decimals);
    final fractionalUnits = fraction.isEmpty
        ? BigInt.zero
        : BigInt.parse(fraction.padRight(decimals, '0'));
    return (BigInt.parse(whole) * scale + fractionalUnits).toString();
  }

  Future<Map<String,dynamic>> executeTokenAction(String action,Map<String,dynamic> params) async {
    final address=_walletAddress;
    if(address==null)throw Exception('Connect your TRON wallet first.');
    final prepared=await _request('POST','/api/token/prepare/$action',body:{...params,'signerAddress':address});
    final tx=Map<String,dynamic>.from(prepared['transaction'] as Map);
    final hash=await _launchWalletRequest('/api/token/wallet/sign',{'transaction':tx,'loginAddress':address,'method':prepared['method']},'sign');
    var lastStatus='pending';
    for(var i=0;i<30;i++){
      await Future<void>.delayed(const Duration(seconds:2));
      try{
        final verified=await _request('GET','/api/token/transactions/$hash');
        lastStatus=verified['status']?.toString()??'pending';
        if(lastStatus=='confirmed')return {...verified,'transactionHash':hash};
        if(lastStatus=='failed')throw Exception('The TRON network reported a failed transaction.');
      }catch(e){if(e.toString().contains('failed transaction'))rethrow;}
    }
    return {'transactionHash':hash,'status':lastStatus,'confirmed':false,'message':'Wallet submitted the transaction. On-chain confirmation is still pending; verify it again shortly.'};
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
    for (final key in ['token', 'userId', 'name', 'email', 'tronWalletAddress']) {
      await prefs.remove(key);
    }
    _token = null;
    _userId = null;
    _name = null;
    _email = null;
    _walletAddress = null;
    notifyListeners();
  }
}
