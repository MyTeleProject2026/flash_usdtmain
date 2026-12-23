import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';
import 'package:my_app/vexa_ui.dart';

class AllowancePage extends StatefulWidget {
  const AllowancePage({super.key});

  @override
  State<AllowancePage> createState() => _AllowancePageState();
}

class _AllowancePageState extends State<AllowancePage> {
  static const _baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://vexawallet-server.onrender.com',
  );
  static final _tronAddressPattern =
      RegExp(r'^(?:T[1-9A-HJ-NP-Za-km-z]{33}|41[0-9a-fA-F]{40})$');

  final _owner = TextEditingController();
  final _spender = TextEditingController();
  final _contract = TextEditingController();
  final _amount = TextEditingController();

  Map<String, dynamic>? _data;
  bool _loading = false;
  String? _error;
  String? _actionMessage;

  bool _validAddress(String value) =>
      _tronAddressPattern.hasMatch(value.trim());

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final wallet = context.read<authprovider>().walletAddress;
    if (_owner.text.isEmpty && wallet != null) {
      _owner.text = wallet;
    }
  }

  @override
  void dispose() {
    _owner.dispose();
    _spender.dispose();
    _contract.dispose();
    _amount.dispose();
    super.dispose();
  }

  Future<void> _check() async {
    final auth = context.read<authprovider>();
    final token = auth.token;
    if (token == null) {
      setState(() => _error = 'Please sign in again.');
      return;
    }
    if (!_validAddress(_owner.text) || !_validAddress(_spender.text)) {
      setState(() {
        _error =
            'Enter valid TRON owner and spender addresses before checking the allowance.';
      });
      return;
    }
    if (_contract.text.trim().isNotEmpty &&
        !_validAddress(_contract.text)) {
      setState(() => _error = 'Enter a valid TRON token contract address.');
      return;
    }

    setState(() {
      _loading = true;
      _error = null;
      _actionMessage = null;
    });
    try {
      final query = <String, String>{
        'owner': _owner.text.trim(),
        'spender': _spender.text.trim(),
      };
      if (_contract.text.trim().isNotEmpty) {
        query['contractAddress'] = _contract.text.trim();
      }
      final uri = Uri.parse('$_baseUrl/api/token/allowance')
          .replace(queryParameters: query);
      final response = await http.get(
        uri,
        headers: {'Authorization': 'Bearer $token'},
      ).timeout(const Duration(seconds: 25));
      final body = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(
          body['message']?.toString() ?? 'Allowance lookup failed',
        );
      }
      if (mounted) {
        setState(() => _data = body);
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _loading = false);
      }
    }
  }

  Future<void> _approve() async {
    final auth = context.read<authprovider>();
    final wallet = auth.walletAddress;
    if (wallet == null) {
      setState(() => _actionMessage =
          'Connect your TRON wallet on the Home tab first.');
      return;
    }
    if (!_validAddress(_spender.text)) {
      setState(() =>
          _actionMessage = 'Enter a valid TRON spender address before approving.');
      return;
    }
    if (_contract.text.trim().isNotEmpty &&
        !_validAddress(_contract.text)) {
      setState(() =>
          _actionMessage = 'Enter a valid TRON token contract address.');
      return;
    }
    final enteredAmount = _amount.text.trim();
    final amountMatch = RegExp(r'^\d+(?:\.\d+)?').firstMatch(enteredAmount);
    if (amountMatch == null || amountMatch.group(0) != enteredAmount) {
      setState(() => _actionMessage =
          'Enter a valid token amount. Use 0 to revoke the allowance.');
      return;
    }

    setState(() {
      _loading = true;
      _error = null;
      _actionMessage = null;
    });
    try {
      final decimals = await auth.getTokenDecimals(
        contractAddress: _contract.text.trim().isEmpty ? null : _contract.text.trim(),
        address: wallet,
      );
      final rawAmount = authprovider.parseUnits(enteredAmount, decimals);
      final result = await auth.executeTokenAction('approve', {
        'ownerAddress': wallet,
        'spenderAddress': _spender.text.trim(),
        'amountRaw': rawAmount,
        'contractAddress':
            _contract.text.trim().isEmpty ? null : _contract.text.trim(),
      });
      if (mounted) {
        setState(() {
          _actionMessage = result['confirmed'] == true
              ? 'Approval confirmed on-chain: ${result['transactionHash']}'
              : 'Approval submitted; confirmation pending: ${result['transactionHash']}';
        });
      }
      if (mounted && result['confirmed'] == true) {
        _owner.text = wallet;
        await _check();
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _actionMessage =
              error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _loading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<authprovider>();
    if (_owner.text.isEmpty && auth.walletAddress != null) {
      _owner.text = auth.walletAddress!;
    }

    return Scaffold(
      backgroundColor: VexaColors.navy,
      appBar: AppBar(
        title: const Text('Allowance & approvals'),
        backgroundColor: VexaColors.deep,
        elevation: 0,
        leading: const Padding(
          padding: EdgeInsets.all(10),
          child: VexaLogo(size: 30),
        ),
      ),
      body: VexaBackground(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 18, 18, 30),
          children: [
            const VexaPageIntro(
              icon: Icons.verified_user_outlined,
              title: 'Allowance & approvals',
              subtitle:
                  'Review token permissions and manage spender approval with an explicit wallet confirmation.',
            ),
            VexaStatusBadge(
              label: auth.walletAddress == null
                  ? 'Wallet not connected'
                  : 'Wallet connected',
              icon: auth.walletAddress == null
                  ? Icons.link_off_rounded
                  : Icons.link_rounded,
              color: auth.walletAddress == null
                  ? Colors.orangeAccent
                  : VexaColors.green,
            ),
            const SizedBox(height: 12),
            const VexaNotice(
              message:
                  'Only approve a spender and amount you recognize. Confirm the contract, network, and requested allowance in your wallet before signing.',
              icon: Icons.shield_outlined,
            ),
            TextField(
              controller: _contract,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'TRC20 contract address (optional)',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            TextField(
              controller: _owner,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'Token owner address',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            TextField(
              controller: _spender,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'Spender address',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: _loading ? null : _check,
              child: const Text('Check on-chain allowance'),
            ),
            const Divider(color: Colors.white24, height: 28),
            TextField(
              controller: _amount,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'Approval amount (tokens)',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            FilledButton(
              onPressed: _loading ? null : _approve,
              child: const Text('Approve with TronLink'),
            ),
            if (_loading)
              const Padding(
                padding: EdgeInsets.all(8),
                child: Center(child: CircularProgressIndicator()),
              ),
            if (_error != null)
              VexaNotice(
                message: _error!,
                icon: Icons.error_outline_rounded,
                color: Colors.redAccent,
              ),
            if (_actionMessage != null)
              VexaNotice(
                message: _actionMessage!,
                icon: Icons.info_outline_rounded,
                color: Colors.orangeAccent,
              ),
            if (_data != null)
              VexaPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const VexaSectionTitle(
                      'Allowance details',
                      subtitle: 'Values returned by the selected TRON network',
                    ),
                    Text(
                      '${_data!['allowance']}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 25,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 14),
                    VexaInfoRow(
                      label: 'Network',
                      value: '${_data!['network']}',
                      icon: Icons.hub_outlined,
                    ),
                    const Divider(color: Colors.white12, height: 22),
                    VexaInfoRow(
                      label: 'Contract',
                      value: '${_data!['contractAddress']}',
                      icon: Icons.token_outlined,
                    ),
                    const Divider(color: Colors.white12, height: 22),
                    VexaInfoRow(
                      label: 'Raw units',
                      value: '${_data!['rawAllowance']}',
                      icon: Icons.numbers_rounded,
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
).hasMatch(enteredAmount)) {
      setState(() => _actionMessage =
          'Enter a valid token amount. Use 0 to revoke the allowance.');
      return;
    }

    setState(() {
      _loading = true;
      _error = null;
      _actionMessage = null;
    });
    try {
      final result = await auth.executeTokenAction('approve', {
        'ownerAddress': wallet,
        'spenderAddress': _spender.text.trim(),
        'amountRaw': rawAmount,
        'contractAddress':
            _contract.text.trim().isEmpty ? null : _contract.text.trim(),
      });
      if (mounted) {
        setState(() {
          _actionMessage = result['confirmed'] == true
              ? 'Approval confirmed on-chain: ${result['transactionHash']}'
              : 'Approval submitted; confirmation pending: ${result['transactionHash']}';
        });
      }
      if (mounted && result['confirmed'] == true) {
        _owner.text = wallet;
        await _check();
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _actionMessage =
              error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _loading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<authprovider>();
    if (_owner.text.isEmpty && auth.walletAddress != null) {
      _owner.text = auth.walletAddress!;
    }

    return Scaffold(
      backgroundColor: VexaColors.navy,
      appBar: AppBar(
        title: const Text('Allowance & approvals'),
        backgroundColor: VexaColors.deep,
        elevation: 0,
        leading: const Padding(
          padding: EdgeInsets.all(10),
          child: VexaLogo(size: 30),
        ),
      ),
      body: VexaBackground(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 18, 18, 30),
          children: [
            const VexaPageIntro(
              icon: Icons.verified_user_outlined,
              title: 'Allowance & approvals',
              subtitle:
                  'Review token permissions and manage spender approval with an explicit wallet confirmation.',
            ),
            VexaStatusBadge(
              label: auth.walletAddress == null
                  ? 'Wallet not connected'
                  : 'Wallet connected',
              icon: auth.walletAddress == null
                  ? Icons.link_off_rounded
                  : Icons.link_rounded,
              color: auth.walletAddress == null
                  ? Colors.orangeAccent
                  : VexaColors.green,
            ),
            const SizedBox(height: 12),
            const VexaNotice(
              message:
                  'Only approve a spender and amount you recognize. Confirm the contract, network, and requested allowance in your wallet before signing.',
              icon: Icons.shield_outlined,
            ),
            TextField(
              controller: _contract,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'TRC20 contract address (optional)',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            TextField(
              controller: _owner,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'Token owner address',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            TextField(
              controller: _spender,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'Spender address',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: _loading ? null : _check,
              child: const Text('Check on-chain allowance'),
            ),
            const Divider(color: Colors.white24, height: 28),
            TextField(
              controller: _amount,
              keyboardType: TextInputType.number,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'Approval amount (raw token units)',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            FilledButton(
              onPressed: _loading ? null : _approve,
              child: const Text('Approve with TronLink'),
            ),
            if (_loading)
              const Padding(
                padding: EdgeInsets.all(8),
                child: Center(child: CircularProgressIndicator()),
              ),
            if (_error != null)
              VexaNotice(
                message: _error!,
                icon: Icons.error_outline_rounded,
                color: Colors.redAccent,
              ),
            if (_actionMessage != null)
              VexaNotice(
                message: _actionMessage!,
                icon: Icons.info_outline_rounded,
                color: Colors.orangeAccent,
              ),
            if (_data != null)
              VexaPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const VexaSectionTitle(
                      'Allowance details',
                      subtitle: 'Values returned by the selected TRON network',
                    ),
                    Text(
                      '${_data!['allowance']}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 25,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 14),
                    VexaInfoRow(
                      label: 'Network',
                      value: '${_data!['network']}',
                      icon: Icons.hub_outlined,
                    ),
                    const Divider(color: Colors.white12, height: 22),
                    VexaInfoRow(
                      label: 'Contract',
                      value: '${_data!['contractAddress']}',
                      icon: Icons.token_outlined,
                    ),
                    const Divider(color: Colors.white12, height: 22),
                    VexaInfoRow(
                      label: 'Raw units',
                      value: '${_data!['rawAllowance']}',
                      icon: Icons.numbers_rounded,
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
