import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class authprovider with ChangeNotifier {
  static const String _baseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'https://flash-usdt-2.onrender.com');
  String? _token, _userId, _name, _email, _error;
  bool _isLoading = false;
  bool get isLoading => _isLoading;
  bool get isAuthenticated => _token != null;
  String? get token => _token;
  String? get userId => _userId;
  String? get name => _name;
  String? get email => _email;
  String? get error => _error;

  Future<void> _saveSession(Map<String,dynamic> data) async {
    final user = Map<String,dynamic>.from(data['user'] as Map);
    final token = data['token'] as String?;
    if (token == null || token.isEmpty) throw Exception('API did not return a session token');
    _token=token; _userId=user['userId']?.toString(); _name=user['name']?.toString(); _email=user['email']?.toString();
    final prefs=await SharedPreferences.getInstance();
    await prefs.setString('token',token);
    if(_userId!=null) await prefs.setString('userId',_userId!);
    if(_name!=null) await prefs.setString('name',_name!);
    if(_email!=null) await prefs.setString('email',_email!);
    notifyListeners();
  }

  Future<void> restoreSession() async {
    final prefs=await SharedPreferences.getInstance();
    _token=prefs.getString('token'); _userId=prefs.getString('userId'); _name=prefs.getString('name'); _email=prefs.getString('email');
    notifyListeners();
  }

  Future<void> register(String name,String email,String password) => _requestSession('/api/auth/register', {'name':name.trim(),'email':email.trim(),'password':password}, {200,201});
  Future<void> login({required String email,required String password}) => _requestSession('/api/auth/login', {'email':email.trim(),'password':password}, {200});

  Future<void> _requestSession(String path,Map<String,dynamic> body,Set<int> successCodes) async {
    _isLoading=true; _error=null; notifyListeners();
    try {
      final response=await http.post(Uri.parse('$_baseUrl$path'),headers: const {'Content-Type':'application/json'},body:jsonEncode(body)).timeout(const Duration(seconds:25));
      final decoded=response.body.isEmpty?<String,dynamic>{}:jsonDecode(response.body) as Map<String,dynamic>;
      if(!successCodes.contains(response.statusCode)) throw Exception(decoded['message']?.toString() ?? 'Request failed (${response.statusCode})');
      await _saveSession(decoded);
    } catch(e) { _error=e.toString().replaceFirst('Exception: ',''); rethrow; }
    finally { _isLoading=false; notifyListeners(); }
  }

  Future<void> logout() async {
    final prefs=await SharedPreferences.getInstance();
    for(final key in ['token','userId','name','email']) { await prefs.remove(key); }
    _token=null; _userId=null; _name=null; _email=null; notifyListeners();
  }
}
