import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:my_app/vexa_ui.dart';

class OperationManagerScreen extends StatefulWidget {
  const OperationManagerScreen({super.key});
  @override
  State<OperationManagerScreen> createState() => _OperationManagerScreenState();
}

class _OperationManagerScreenState extends State<OperationManagerScreen> {
  static const _baseUrl = String.fromEnvironment('API_BASE_URL');
  final _ownerToken = TextEditingController();
  List<Map<String, dynamic>> _variables = const [];
  bool _loading = false, _showToken = false;
  String? _error, _message;

  @override
  void dispose() { _ownerToken.dispose(); super.dispose(); }

  Uri _uri(String path) {
    final base = _baseUrl.trim().replaceFirst(RegExp(r'/+$'), '');
    final parsed = Uri.tryParse(base);
    if (base.isEmpty || parsed == null || parsed.scheme != 'https' || parsed.host.isEmpty) {
      throw Exception('API_BASE_URL must be set to the VexaWallet backend HTTPS URL.');
    }
    return Uri.parse('$base$path');
  }

  Map<String, String> get _headers => {
    'Accept': 'application/json',
    'Authorization': 'Bearer ${_ownerToken.text.trim()}',
    'Content-Type': 'application/json',
  };

  Future<Map<String, dynamic>> _request(String method, String path, {Map<String, dynamic>? body}) async {
    final uri = _uri(path);
    final response = switch (method) {
      'GET' => await http.get(uri, headers: _headers).timeout(const Duration(seconds: 25)),
      'PUT' => await http.put(uri, headers: _headers, body: jsonEncode(body)).timeout(const Duration(seconds: 25)),
      'DELETE' => await http.delete(uri, headers: _headers).timeout(const Duration(seconds: 25)),
      _ => throw Exception('Unsupported manager request'),
    };
    Map<String, dynamic> data = {};
    try {
      final decoded = jsonDecode(response.body);
      if (decoded is Map<String, dynamic>) data = decoded;
    } catch (_) {}
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception(data['message']?.toString() ?? 'Render manager request failed (HTTP ${response.statusCode}).');
    }
    return data;
  }

  Future<void> _load() async {
    if (_ownerToken.text.trim().length < 32) {
      setState(() => _error = 'Enter the owner manager token configured in Render. The token is never saved by this screen.');
      return;
    }
    setState(() { _loading = true; _error = null; _message = null; });
    try {
      final result = await _request('GET', '/api/admin/render-environment');
      final rows = result['variables'];
      if (rows is! List) throw Exception('Render returned an invalid environment-variable list.');
      if (mounted) setState(() => _variables = rows.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList());
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally { if (mounted) setState(() => _loading = false); }
  }

  Future<void> _edit(Map<String, dynamic> item) async {
    final key = item['key']?.toString() ?? '';
    final value = TextEditingController();
    final formKey = GlobalKey<FormState>();
    final saved = await showDialog<bool>(context: context, builder: (dialogContext) => AlertDialog(
      backgroundColor: VexaColors.deep,
      title: Text('Update $key', style: const TextStyle(color: Colors.white)),
      content: Form(key: formKey, child: TextFormField(
        controller: value, obscureText: true, autofocus: true,
        decoration: const InputDecoration(labelText: 'New value', helperText: 'Existing values are masked and cannot be retrieved here. Enter the replacement value.'),
        validator: (text) => text == null || text.isEmpty ? 'Enter a value.' : text.length > 32768 ? 'Value exceeds 32 KB.' : null,
      )),
      actions: [
        TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Cancel')),
        FilledButton(onPressed: () { if (formKey.currentState!.validate()) Navigator.pop(dialogContext, true); }, child: const Text('Save and deploy')),
      ],
    ));
    if (saved != true) { value.dispose(); return; }
    setState(() { _loading = true; _error = null; _message = null; });
    try {
      final result = await _request('PUT', '/api/admin/render-environment/$key', body: {'value': value.text});
      if (mounted) setState(() => _message = result['message']?.toString() ?? 'Saved. Render deployment requested.');
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally { value.dispose(); if (mounted) setState(() => _loading = false); }
  }

  Future<void> _delete(Map<String, dynamic> item) async {
    final key = item['key']?.toString() ?? '';
    final confirmed = await showDialog<bool>(context: context, builder: (dialogContext) => AlertDialog(
      backgroundColor: VexaColors.deep,
      title: Text('Delete $key?', style: const TextStyle(color: Colors.white)),
      content: const Text('This removes the Render environment variable and requests a new deployment. Features that depend on it may stop working.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Delete')),
      ],
    ));
    if (confirmed != true) return;
    setState(() { _loading = true; _error = null; _message = null; });
    try {
      final result = await _request('DELETE', '/api/admin/render-environment/$key');
      if (mounted) setState(() => _message = result['message']?.toString() ?? 'Deleted. Render deployment requested.');
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally { if (mounted) setState(() => _loading = false); }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: VexaColors.navy,
    appBar: AppBar(title: const Text('Operations manager'), backgroundColor: VexaColors.deep,
      leading: const Padding(padding: EdgeInsets.all(10), child: VexaLogo(size: 30))),
    body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18, 18, 18, 34), children: [
      const VexaPageIntro(icon: Icons.settings_suggest_rounded, title: 'Operations manager',
        subtitle: 'Review and manually update Render environment settings for network providers, pricing sources and application capabilities.'),
      const VexaNotice(message: 'Owner-only control. Enter the RENDER_ENV_MANAGER_TOKEN set in Render. The token stays in this screen memory only. Values are masked; updates trigger a Render deployment. Never enter a wallet private key here.', icon: Icons.admin_panel_settings_outlined),
      const VexaNotice(message: 'CoinGecko on-chain token pricing: set TRON_TOKEN_PRICE_SOURCE=coingecko, TRON_TOKEN_PRICE_NETWORK=tron, and TRON_TOKEN_PRICE_API_URL=https://api.coingecko.com/api/v3/onchain/simple/networks/{network}/token_price/{addresses}. Set TRON_TOKEN_PRICE_API_KEY to your CoinGecko Demo/Pro key and TRON_TOKEN_PRICE_API_KEY_HEADER to x-cg-demo-api-key (Demo) or x-cg-pro-api-key (Pro). Quotes are returned only for supported, priced contracts. Unlisted tokens need an explicit operator-configured display value; that value is an estimate, not a market quote or redemption guarantee.', icon: Icons.show_chart_rounded),
      VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        TextField(controller: _ownerToken, obscureText: !_showToken, decoration: InputDecoration(
          labelText: 'Owner manager token',
          suffixIcon: IconButton(onPressed: () => setState(() => _showToken = !_showToken), icon: Icon(_showToken ? Icons.visibility_off : Icons.visibility)),
        )),
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _loading ? null : _load, icon: const Icon(Icons.lock_open_rounded), label: Text(_loading ? 'Loading…' : 'Authenticate and load settings')),
      ])),
      if (_message != null) ...[const SizedBox(height: 12), VexaNotice(message: _message!, color: VexaColors.green, icon: Icons.check_circle_outline_rounded)],
      if (_error != null) ...[const SizedBox(height: 12), VexaNotice(message: _error!, color: Colors.orangeAccent, icon: Icons.warning_amber_rounded)],
      if (_variables.isNotEmpty) ...[
        const SizedBox(height: 18),
        const VexaSectionTitle('Render environment variables', subtitle: 'Names and configured status only. Secret values are never displayed.'),
        ..._variables.map((item) {
          final key = item['key']?.toString() ?? '';
          final protected = key == 'RENDER_API_KEY' || key == 'RENDER_ENV_MANAGER_TOKEN';
          return Padding(padding: const EdgeInsets.only(bottom: 8), child: VexaPanel(padding: const EdgeInsets.all(12), child: Row(children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(key, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 12)),
              const SizedBox(height: 4),
              Text(protected ? 'Protected bootstrap credential · manage in Render Dashboard' : item['configured'] == true ? 'Configured · value masked' : 'Not configured', style: const TextStyle(color: VexaColors.muted, fontSize: 10)),
            ])),
            IconButton(tooltip: 'Update', onPressed: _loading || protected ? null : () => _edit(item), icon: const Icon(Icons.edit_outlined, color: VexaColors.cyan)),
            IconButton(tooltip: 'Delete', onPressed: _loading || protected ? null : () => _delete(item), icon: const Icon(Icons.delete_outline, color: Colors.orangeAccent)),
          ])));
        }),
      ],
      const SizedBox(height: 12),
      const VexaNotice(message: 'This page updates existing variables only. Add brand-new environment variable names from the Render Dashboard, then return here to manage them. Network selection remains controlled by Render.', icon: Icons.info_outline_rounded),
    ])),
  );
}
