import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class WalletSwapScreen extends StatefulWidget {
  const WalletSwapScreen({super.key});
  @override
  State<WalletSwapScreen> createState() => _WalletSwapScreenState();
}

class _WalletSwapScreenState extends State<WalletSwapScreen> {
  final _amount = TextEditingController();
  final _contractAddress = TextEditingController();
  List<Map<String, dynamic>> _tokens = const [];
  String? _tokenIn, _tokenOut;
  Map<String, dynamic>? _quote;
  bool _loading = false, _approving = false, _swapping = false, _allowanceReady = false;
  String? _error, _message;
  int _slippageBps = 50;
  BigInt _currentAllowance = BigInt.zero;

  @override
  void initState() { super.initState(); WidgetsBinding.instance.addPostFrameCallback((_) => _loadTokens()); }
  @override
  void dispose() { _amount.dispose(); _contractAddress.dispose(); super.dispose(); }

  Map<String, dynamic>? _token(String? address) {
    if (address == null) return null;
    for (final item in _tokens) {
      if (item['contractAddress']?.toString().toLowerCase() == address.toLowerCase()) return item;
    }
    return null;
  }
  int _decimals(Map<String, dynamic>? token) {
    final value = token?['decimals'];
    return value is int ? value : int.tryParse(value?.toString() ?? '') ?? -1;
  }
  String _symbol(Map<String, dynamic>? token) => token?['symbol']?.toString() ?? 'TOKEN';
  String _formatUnits(Object? raw, int decimals) {
    if (raw == null || decimals < 0 || decimals > 30) return '—';
    try {
      final value = BigInt.parse(raw.toString()), scale = BigInt.from(10).pow(decimals);
      final whole = value ~/ scale;
      final fraction = (value % scale).toString().padLeft(decimals, '0').replaceFirst(RegExp(r'0+$'), '');
      final grouped = whole.toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+(?!\d))'), (m) => '${m[1]},');
      return fraction.isEmpty ? grouped : '$grouped.$fraction';
    } catch (_) { return '—'; }
  }

  Future<void> _loadTokens() async {
    if (!mounted) return;
    setState(() { _loading = true; _error = null; });
    try {
      final auth = context.read<authprovider>();
      await auth.getNetworkConfiguration();
      final items = await auth.getConfiguredTokens();
      if (!mounted) return;
      final valid = items.where((item) => (item['contractAddress']?.toString() ?? '').isNotEmpty && _decimals(item) >= 0).toList(growable: false);
      final addresses = valid.map((item) => item['contractAddress']?.toString() ?? '').toSet();
      final nextIn = addresses.contains(_tokenIn) ? _tokenIn : (valid.isNotEmpty ? valid.first['contractAddress']?.toString() : null);
      final nextOut = addresses.contains(_tokenOut) && _tokenOut != nextIn
          ? _tokenOut
          : valid.firstWhere((item) => item['contractAddress']?.toString() != nextIn, orElse: () => <String, dynamic>{})['contractAddress']?.toString();
      setState(() {
        _tokens = valid;
        _tokenIn = nextIn;
        _tokenOut = nextOut;
      });
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally { if (mounted) setState(() => _loading = false); }
  }

  Future<void> _addToken() async {
    final address = _contractAddress.text.trim();
    if (address.isEmpty) {
      setState(() => _error = 'Enter a TRC-20 contract address to add it to the token list.');
      return;
    }
    setState(() { _loading = true; _error = null; _message = null; });
    try {
      final metadata = await context.read<authprovider>().addCustomToken(address);
      final addedAddress = metadata['contractAddress']?.toString() ?? address;
      await _loadTokens();
      if (mounted) {
        setState(() {
          _tokenOut = addedAddress;
          _quote = null;
          _allowanceReady = false;
          _contractAddress.clear();
          _message = 'Token contract verified and added to this wallet token list.';
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _getQuote() async {
    final auth = context.read<authprovider>();
    final input = _token(_tokenIn), output = _token(_tokenOut);
    if (input == null || output == null || _tokenIn == _tokenOut) {
      setState(() => _error = 'Choose two different TRC-20 tokens.'); return;
    }
    try {
      final amountRaw = authprovider.parseUnits(_amount.text, _decimals(input));
      final amount = BigInt.parse(amountRaw);
      if (amount <= BigInt.zero) throw Exception('Enter an amount greater than zero.');
      final availableRaw = BigInt.tryParse(input['rawBalance']?.toString() ?? '');
      if (availableRaw != null && amount > availableRaw) {
        throw Exception('The input amount is greater than this wallet token balance.');
      }
      setState(() { _loading = true; _error = null; _message = null; _quote = null; _allowanceReady = false; });
      final quote = await auth.getSwapQuote(tokenIn: _tokenIn!, tokenOut: _tokenOut!, amountInRaw: amountRaw, slippageBps: _slippageBps);
      if (!mounted) return;
      setState(() => _quote = quote);
      await _checkAllowance();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally { if (mounted) setState(() => _loading = false); }
  }

  Future<void> _checkAllowance() async {
    final quote = _quote, wallet = context.read<authprovider>().walletAddress;
    if (quote == null || wallet == null) return;
    try {
      final result = await context.read<authprovider>().getTokenAllowance(wallet, quote['routerAddress'].toString(), contractAddress: quote['tokenIn'].toString());
      final allowance = BigInt.tryParse(result['rawAllowance']?.toString() ?? '') ?? BigInt.zero;
      final required = BigInt.parse(quote['amountInRaw'].toString());
      if (mounted) setState(() { _currentAllowance = allowance; _allowanceReady = allowance >= required; });
    } catch (_) { if (mounted) setState(() => _allowanceReady = false); }
  }

  Future<void> _approve() async {
    final quote = _quote, wallet = context.read<authprovider>().walletAddress;
    if (quote == null || wallet == null) return;
    setState(() { _approving = true; _error = null; _message = null; });
    try {
      final auth = context.read<authprovider>();
      final required = BigInt.parse(quote['amountInRaw'].toString());
      if (_currentAllowance > BigInt.zero && _currentAllowance < required) {
        final reset = await auth.executeTokenAction('approve', {
          'contractAddress': quote['tokenIn'], 'ownerAddress': wallet,
          'spenderAddress': quote['routerAddress'], 'amountRaw': '0', 'network': quote['network'],
        });
        if (reset['confirmed'] != true) {
          throw Exception(reset['message']?.toString() ?? 'Existing allowance reset is not confirmed yet. Check History before continuing.');
        }
      }
      final result = await auth.executeTokenAction('approve', {
        'contractAddress': quote['tokenIn'], 'ownerAddress': wallet,
        'spenderAddress': quote['routerAddress'], 'amountRaw': quote['amountInRaw'], 'network': quote['network'],
      });
      if (result['confirmed'] != true) throw Exception(result['message']?.toString() ?? 'Approval is not confirmed yet. Check History before swapping.');
      await _checkAllowance();
      if (!_allowanceReady) throw Exception('The on-chain allowance did not reach the required swap amount.');
      if (mounted) setState(() => _message = 'SunSwap router allowance confirmed on-chain. The swap is ready.');
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally { if (mounted) setState(() => _approving = false); }
  }

  Future<void> _swap() async {
    final quote = _quote;
    if (quote == null) return;
    if (!_allowanceReady) { setState(() => _error = 'Approve the exact input amount for the SunSwap router first.'); return; }
    setState(() { _swapping = true; _error = null; _message = null; });
    try {
      final result = await context.read<authprovider>().executeTokenAction('swap', {
        'tokenIn': quote['tokenIn'], 'tokenOut': quote['tokenOut'],
        'amountInRaw': quote['amountInRaw'], 'slippageBps': _slippageBps, 'network': quote['network'],
      });
      if (result['confirmed'] == true) {
        if (mounted) setState(() => _message = 'Swap confirmed on-chain. Transaction: ${result['transactionHash']}');
        await _loadTokens();
      } else if (mounted) {
        setState(() => _message = result['message']?.toString() ?? 'Swap submitted. It is not confirmed yet. Check History before retrying.');
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally { if (mounted) setState(() => _swapping = false); }
  }

  @override
  Widget build(BuildContext context) {
    final input = _token(_tokenIn), output = _token(_tokenOut), quote = _quote;
    final expectedOut = quote == null ? null : _formatUnits(quote['expectedAmountOutRaw'], _decimals(output));
    final minOut = quote == null ? null : _formatUnits(quote['minimumAmountOutRaw'], _decimals(output));
    return Scaffold(
      backgroundColor: VexaColors.navy,
      appBar: AppBar(title: const Text('Swap TRC-20 tokens'), backgroundColor: VexaColors.deep,
        leading: const Padding(padding: EdgeInsets.all(10), child: VexaLogo(size: 30)),
        actions: [IconButton(onPressed: _loading ? null : _loadTokens, icon: const Icon(Icons.refresh_rounded))]),
      body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18, 18, 18, 34), children: [
        const VexaPageIntro(icon: Icons.swap_horiz_rounded, title: 'Token exchange',
          subtitle: 'Get a live SunSwap V2 router quote, approve the input token, then sign and submit the swap from your registered wallet.'),
        const VexaNotice(message: 'Swaps require an actual SunSwap liquidity route. A token with no pool or route cannot be exchanged. Quotes are estimates until the transaction is confirmed on TRON.', icon: Icons.info_outline_rounded),
        const SizedBox(height: 14),
        if (_tokens.isEmpty && !_loading) const VexaNotice(message: 'No readable TRC-20 holdings were returned for this wallet. Refresh the dashboard after checking the TronGrid REST provider.', icon: Icons.account_balance_wallet_outlined),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('Add a destination token', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 13)),
          const SizedBox(height: 8),
          TextField(controller: _contractAddress, decoration: const InputDecoration(labelText: 'TRC-20 contract address', hintText: 'T...')),
          const SizedBox(height: 8),
          OutlinedButton.icon(onPressed: _loading || _swapping || _approving ? null : _addToken,
            icon: const Icon(Icons.add_circle_outline), label: const Text('Verify and add token')),
        ])),
        const SizedBox(height: 12),
        if (_tokens.isNotEmpty) VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('You pay', style: TextStyle(color: VexaColors.muted, fontSize: 12, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(value: _tokenIn, isExpanded: true, decoration: const InputDecoration(labelText: 'From token'),
            items: _tokens.map((item) => DropdownMenuItem(value: item['contractAddress'].toString(), child: Text('${_symbol(item)} · ${item['contractAddress']}', overflow: TextOverflow.ellipsis))).toList(),
            onChanged: _loading || _swapping || _approving ? null : (value) => setState(() { _tokenIn = value; _quote = null; _allowanceReady = false; })),
          const SizedBox(height: 10),
          TextField(controller: _amount, keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: InputDecoration(labelText: 'Input amount', hintText: '0.00', suffixText: _symbol(input),
              helperText: input == null ? null : 'Available: ${input['balance'] ?? 'Balance unavailable'} ${_symbol(input)}'),
            onChanged: (_) => setState(() { _quote = null; _allowanceReady = false; })),
          Align(alignment: Alignment.center, child: IconButton(tooltip: 'Switch tokens',
            onPressed: _loading || _swapping || _approving ? null : () => setState(() {
              final previous = _tokenIn; _tokenIn = _tokenOut; _tokenOut = previous; _quote = null; _allowanceReady = false;
            }), icon: const Icon(Icons.swap_vert_rounded, color: VexaColors.cyan, size: 30))),
          const Text('You receive', style: TextStyle(color: VexaColors.muted, fontSize: 12, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(value: _tokenOut, isExpanded: true, decoration: const InputDecoration(labelText: 'To token'),
            items: _tokens.where((item) => item['contractAddress']?.toString() != _tokenIn).map((item) => DropdownMenuItem(value: item['contractAddress'].toString(), child: Text('${_symbol(item)} · ${item['contractAddress']}', overflow: TextOverflow.ellipsis))).toList(),
            onChanged: _loading || _swapping || _approving ? null : (value) => setState(() { _tokenOut = value; _quote = null; _allowanceReady = false; })),
          const SizedBox(height: 12),
          DropdownButtonFormField<int>(value: _slippageBps, decoration: const InputDecoration(labelText: 'Slippage tolerance'),
            items: const [DropdownMenuItem(value: 25, child: Text('0.25%')), DropdownMenuItem(value: 50, child: Text('0.50%')), DropdownMenuItem(value: 100, child: Text('1.00%')), DropdownMenuItem(value: 300, child: Text('3.00%'))],
            onChanged: _loading || _swapping || _approving ? null : (value) => setState(() { _slippageBps = value ?? 50; _quote = null; _allowanceReady = false; })),
          const SizedBox(height: 14),
          FilledButton.icon(onPressed: _loading || _swapping || _approving || _tokens.length < 2 ? null : _getQuote,
            icon: const Icon(Icons.price_check_rounded), label: Text(_loading ? 'Getting quote…' : 'Get swap quote')),
        ])),
        if (quote != null) ...[
          const SizedBox(height: 14),
          VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Text('On-chain quote', style: TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800)),
            const SizedBox(height: 12),
            VexaInfoRow(label: 'Expected output', value: '$expectedOut ${_symbol(output)}', icon: Icons.trending_up_rounded),
            const SizedBox(height: 10),
            VexaInfoRow(label: 'Minimum received', value: '$minOut ${_symbol(output)}', icon: Icons.shield_outlined),
            const SizedBox(height: 10),
            VexaInfoRow(label: 'Router', value: quote['routerAddress'].toString(), icon: Icons.account_tree_outlined),
            const SizedBox(height: 10),
            VexaInfoRow(label: 'Route', value: (quote['path'] as List? ?? const []).map((value) => value.toString()).join(' → '), icon: Icons.alt_route_rounded),
            const SizedBox(height: 10),
            VexaInfoRow(label: 'Slippage', value: '${_slippageBps / 100}%', icon: Icons.tune_rounded),
            const SizedBox(height: 10),
            VexaInfoRow(label: 'Input indicative USD price', value: input?['marketPriceUsd'] == null ? 'Unavailable' : '${input!['marketPriceUsd']}', icon: Icons.show_chart_rounded),
            const SizedBox(height: 10),
            VexaInfoRow(label: 'Output indicative USD price', value: output?['marketPriceUsd'] == null ? 'Unavailable' : '${output!['marketPriceUsd']}', icon: Icons.show_chart_rounded),
            const SizedBox(height: 12),
            if (!_allowanceReady) FilledButton.icon(onPressed: _approving || _swapping ? null : _approve,
              icon: const Icon(Icons.verified_user_outlined), label: Text(_approving ? 'Approving…' : 'Approve ${_symbol(input)} for SunSwap')),
            if (_allowanceReady) FilledButton.icon(onPressed: _swapping || _approving ? null : _swap,
              icon: const Icon(Icons.swap_horiz_rounded), label: Text(_swapping ? 'Submitting swap…' : 'Confirm swap')),
            const SizedBox(height: 8),
            const Text('Approval and swap are separate on-chain transactions. Review each wallet signature request. Never approve an amount you do not intend to spend.', style: TextStyle(color: VexaColors.muted, fontSize: 11, height: 1.4)),
          ])),
        ],
        if (_error != null) ...[const SizedBox(height: 12), VexaNotice(message: _error!, color: Colors.orangeAccent, icon: Icons.warning_amber_rounded)],
        if (_message != null) ...[const SizedBox(height: 12), VexaNotice(message: _message!, color: VexaColors.green, icon: Icons.check_circle_outline_rounded)],
      ])),
    );
  }
}
