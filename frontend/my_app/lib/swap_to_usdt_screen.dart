import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class SwapToUsdtScreen extends StatefulWidget {
  const SwapToUsdtScreen({super.key});

  @override
  State<SwapToUsdtScreen> createState() => _SwapToUsdtScreenState();
}

class _SwapToUsdtScreenState extends State<SwapToUsdtScreen> {
  static const _usdtContract = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  static const _universalRouter = 'TQqgNg13s2DjvXhW1ky4v6TsR8wZGvb7Y4';
  static final _addressPattern = RegExp(r'^T[1-9A-HJ-NP-Za-km-z]{33}
  final _contract = TextEditingController();
  final _amount = TextEditingController();
  Map<String,dynamic>? _quote;
  Map<String,dynamic>? _prepared;
  bool _busy = false;
  bool _quotesEnabled = false;
  bool _swapsEnabled = false;
  bool _policyLoading = true;
  bool _authorizationReady = false;
  bool _approvalPending = false;
  String? _pendingApprovalStage;
  String? _pendingApprovalTxID;
  String? _message;
  bool? _confirmed;
  int _slippageBips = 50;
  String? _amountRaw;
  String? _pendingSwapTxID;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadPolicy());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final selected = context.read<authprovider>().selectedTokenContract;
    if (_contract.text.isEmpty && selected != null) _contract.text = selected;
  }

  Future<void> _loadPolicy() async {
    if (!mounted) return;
    setState(() => _policyLoading = true);
    try {
      final policy = await context.read<authprovider>().getWalletCapabilities();
      if (!mounted) return;
      setState(() {
        _quotesEnabled = policy['configurationReady'] == true && policy['swapQuotes'] == true;
        _swapsEnabled = policy['configurationReady'] == true && policy['swapTransactions'] == true && policy['writes'] == true && policy['tokenWrite'] == true && policy['approve'] == true;
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _policyLoading = false);
    }
  }

  @override
  void dispose() {
    _contract.dispose();
    _amount.dispose();
    super.dispose();
  }

  void _invalidateQuote() {
    setState(() {
      _quote = null;
      _prepared = null;
      _authorizationReady = false;
      _approvalPending = false;
      _pendingApprovalStage = null;
      _pendingApprovalTxID = null;
      _amountRaw = null;
      _message = null;
      _confirmed = null;
      _pendingSwapTxID = null;
    });
  }

  Future<String> _readAmountRaw() async {
    final contract = _contract.text.trim();
    if (!_addressPattern.hasMatch(contract)) throw Exception('Enter a valid TRC-20 contract address.');
    final entered = _amount.text.trim();
    if (!RegExp(r'^\d+(?:\.\d+)?$').hasMatch(entered)) throw Exception('Enter a valid positive token amount.');
    final auth = context.read<authprovider>();
    final decimals = await auth.getTokenDecimals(contractAddress: contract);
    final raw = authprovider.parseUnits(entered, decimals);
    if (BigInt.parse(raw) <= BigInt.zero) throw Exception('Enter an amount greater than zero.');
    return raw;
  }

  Future<void> _getQuote() async {
    setState(() { _busy = true; _message = null; _confirmed = null; _prepared = null; _authorizationReady = false; _approvalPending = false; _pendingApprovalStage = null; });
    try {
      if (!_quotesEnabled) throw Exception('Swap quotes are disabled by the Render operator.');
      final raw = await _readAmountRaw();
      final result = await context.read<authprovider>().getSwapQuote(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
        slippageBips: _slippageBips,
      );
      final routes = result['routes'];
      if (routes is! List || routes.isEmpty || routes.first is! Map) {
        throw Exception('No executable SUN.io route was returned for this token and amount.');
      }
      if (!mounted) return;
      setState(() {
        _amountRaw = raw;
        _quote = Map<String,dynamic>.from(routes.first as Map);
        _message = 'Quote received. This is an estimate, not a completed redemption.';
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _authorizeNextStep() async {
    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      final raw = _amountRaw ?? await _readAmountRaw();
      final result = await context.read<authprovider>().advanceSwapAuthorization(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
      );
      if (!mounted) return;
      if (result['stage'] == 'swap') {
        final txID = result['transactionHash']?.toString();
        final verified = result['effectVerification'] is Map
            ? Map<String,dynamic>.from(result['effectVerification'] as Map)
            : <String,dynamic>{};
        final confirmed = result['confirmed'] == true && verified['verified'] == true;
        setState(() {
          _confirmed = confirmed;
          _pendingSwapTxID = confirmed ? null : txID;
          _message = confirmed
              ? 'Previous swap confirmed: ${verified['receivedAmount'] ?? verified['receivedRaw']} USDT received. TxID: $txID'
              : '${result['message'] ?? 'A previous swap is still unresolved.'} TxID: ${txID ?? 'Unavailable'}';
        });
        return;
      }
      if (result['ready'] == true) {
        setState(() {
          _authorizationReady = true;
          _message = 'Both exact-amount Permit2 approvals are ready. Prepare the swap to refresh its route and minimum USDT output.';
        });
      } else {
        final confirmed = result['confirmed'] == true;
        setState(() {
          _approvalPending = !confirmed;
          _pendingApprovalStage = confirmed ? null : result['stage']?.toString();
          _pendingApprovalTxID = confirmed ? null : result['transactionHash']?.toString();
          _message = confirmed
              ? '${result['stage']} confirmed on-chain: ${result['transactionHash']}. Select Authorize next step again to check the remaining permission.'
              : '${result['message'] ?? 'Approval submitted but not yet confirmed.'} Transaction ID: ${result['transactionHash'] ?? 'Unavailable'}';
        });
      }
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _checkApprovalStatus() async {
    setState(() { _busy = true; _message = null; });
    try {
      final pendingTxID = _pendingApprovalTxID;
      if (pendingTxID != null && pendingTxID.isNotEmpty) {
        final txStatus = await context.read<authprovider>().refreshTransactionStatus(pendingTxID);
        final chainStatus = txStatus['status']?.toString();
        if (chainStatus == 'failed' || chainStatus == 'rejected' || chainStatus == 'expired') {
          if (!mounted) return;
          setState(() {
            _approvalPending = false;
            _pendingApprovalStage = null;
            _pendingApprovalTxID = null;
            _message = 'The previous approval transaction failed or expired. Review its status in History before retrying.';
          });
          return;
        }
        if (chainStatus != 'confirmed') {
          if (!mounted) return;
          setState(() {
            _approvalPending = true;
            _message = 'Approval transaction is still awaiting solidified confirmation: $pendingTxID';
          });
          return;
        }
      }
      final raw = _amountRaw ?? await _readAmountRaw();
      final status = await context.read<authprovider>().getSwapAllowance(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
      );
      if (!mounted) return;
      setState(() {
        final tokenApprovalRequired = status['tokenApprovalRequired'] == true;
        final permit2ApprovalRequired = status['permit2ApprovalRequired'] == true;
        final stillPending = _pendingApprovalStage == 'token-approval'
            ? tokenApprovalRequired
            : _pendingApprovalStage == 'permit2-approval'
                ? permit2ApprovalRequired
                : false;
        if (!stillPending) { _pendingApprovalStage = null; _pendingApprovalTxID = null; }
        _approvalPending = stillPending;
        _authorizationReady = !tokenApprovalRequired && !permit2ApprovalRequired;
        _message = _authorizationReady
            ? 'Both required approvals are confirmed and ready.'
            : stillPending
                ? 'The submitted approval is not visible on-chain yet. Wait for confirmation, then check again. No duplicate approval was sent.'
                : tokenApprovalRequired
                    ? 'The token approval is still required. Continue with the exact-amount approval.'
                    : 'The token approval is confirmed. Continue with the time-limited Permit2 approval.';
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _prepareSwap() async {
    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      if (!_authorizationReady) throw Exception('Complete the required exact-amount approvals first.');
      final raw = _amountRaw ?? await _readAmountRaw();
      final prepared = await context.read<authprovider>().prepareSwapToUsdt(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
        slippageBips: _slippageBips,
      );
      final operation = Map<String,dynamic>.from(prepared['operation'] as Map);
      final quote = Map<String,dynamic>.from(prepared['quote'] as Map);
      final wallet = context.read<authprovider>().walletAddress;
      final deadline = int.tryParse(operation['deadline']?.toString() ?? '') ?? 0;
      final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
      final expectedRaw = BigInt.tryParse(quote['expectedOutputRaw']?.toString() ?? '') ?? BigInt.zero;
      final minimumRaw = BigInt.tryParse(quote['minimumOutputRaw']?.toString() ?? '') ?? BigInt.zero;
      if (prepared['network'] != 'mainnet' ||
          prepared['contractAddress'] != _universalRouter ||
          operation['routerAddress'] != _universalRouter ||
          operation['outputContractAddress'] != _usdtContract ||
          operation['inputContractAddress'] != _contract.text.trim() ||
          operation['recipientAddress'] != wallet ||
          operation['amountInRaw']?.toString() != raw ||
          operation['amountOutMinimumRaw']?.toString() != quote['minimumOutputRaw']?.toString() ||
          deadline <= now || deadline > now + 300 ||
          minimumRaw <= BigInt.zero || expectedRaw < minimumRaw) {
        throw Exception('The prepared swap does not match the reviewed Mainnet token, recipient, router, amount, deadline or minimum USDT output. It was not signed.');
      }
      if (!mounted) return;
      setState(() {
        _prepared = prepared;
        final q = prepared['quote'] is Map ? Map<String,dynamic>.from(prepared['quote'] as Map) : <String,dynamic>{};
        _quote = q;
        _message = 'Fresh swap transaction prepared. Review the minimum USDT output before signing.';
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _signSwap() async {
    final prepared = _prepared;
    if (prepared == null) return;
    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      final result = await context.read<authprovider>().executePreparedTransaction(prepared);
      if (!mounted) return;
      final verified = result['effectVerification'] is Map
          ? Map<String,dynamic>.from(result['effectVerification'] as Map)
          : <String,dynamic>{};
      final confirmed = result['confirmed'] == true && verified['verified'] == true;
      setState(() {
        _confirmed = confirmed;
        _message = confirmed
            ? 'Confirmed: ${verified['receivedAmount'] ?? verified['receivedRaw']} USDT received. Transaction: ${result['transactionHash']}'
            : '${result['message'] ?? 'Transaction submitted, but USDT receipt is not verified yet.'} Transaction: ${result['transactionHash'] ?? 'Unavailable'}';
        if (confirmed) {
          _prepared = null;
          _pendingSwapTxID = null;
          _quote = null;
          _amountRaw = null;
          _authorizationReady = false;
        } else {
          _prepared = null;
          _pendingSwapTxID = result['transactionHash']?.toString();
        }
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _checkSwapStatus() async {
    final txID = _pendingSwapTxID;
    if (txID == null || txID.isEmpty) return;
    setState(() { _busy = true; _message = null; });
    try {
      final result = await context.read<authprovider>().refreshTransactionStatus(txID);
      if (!mounted) return;
      final verified = result['effectVerification'] is Map
          ? Map<String,dynamic>.from(result['effectVerification'] as Map)
          : <String,dynamic>{};
      final confirmed = result['confirmed'] == true && verified['verified'] == true;
      final status = result['status']?.toString() ?? 'pending';
      setState(() {
        _confirmed = confirmed;
        _message = confirmed
            ? 'Confirmed: ${verified['receivedAmount'] ?? verified['receivedRaw']} USDT received. Transaction: $txID'
            : status == 'failed' || status == 'rejected' || status == 'expired'
                ? 'The swap transaction failed or expired. Transaction: $txID'
                : 'Swap receipt is still pending. No second broadcast was attempted. Transaction: $txID';
        if (confirmed || status == 'failed' || status == 'rejected' || status == 'expired') {
          _pendingSwapTxID = null;
          _quote = null;
          _amountRaw = null;
          _authorizationReady = false;
        }
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: VexaColors.navy,
    appBar: AppBar(title: const Text('Swap to USDT'), backgroundColor: VexaColors.deep, elevation: 0),
    body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18,18,18,32), children: [
      const VexaPageIntro(icon: Icons.currency_exchange_rounded, title: 'Swap TRC-20 to USDT',
        subtitle: 'Convert supported tokens through SUN.io liquidity. Only confirmed USDT received on-chain is counted as redeemed.'),
      const VexaNotice(message: 'This is a market swap, not guaranteed 1:1 redemption. Tokens without a valid liquidity route cannot be converted. Approvals are limited to the entered amount; the Permit2 router allowance expires after ten minutes. Your private key remains on this device.', icon: Icons.shield_outlined),
      if (_policyLoading) const VexaNotice(message: 'Checking Render swap permissions…', icon: Icons.hourglass_top_rounded),
      if (!_policyLoading && !_quotesEnabled) const VexaNotice(message: 'Swap quotes are disabled by Render. Enable TRON_SWAP_QUOTES_ENABLED after verifying the Mainnet RPC and USDT contract.', icon: Icons.lock_outline_rounded),
      if (!_policyLoading && _quotesEnabled && !_swapsEnabled) const VexaNotice(message: 'Quote lookup is available, but swap transactions are disabled by Render. Transaction signing and broadcast remain locked.', icon: Icons.lock_outline_rounded),
      TextField(controller: _contract, readOnly: _approvalPending || _pendingSwapTxID != null, style: const TextStyle(color: Colors.white), onChanged: (_) => _invalidateQuote(),
        decoration: const InputDecoration(labelText: 'Input TRC-20 contract address', helperText: 'Import/register this token in VexaWallet before authorizing it.')),
      const SizedBox(height: 12),
      TextField(controller: _amount, readOnly: _approvalPending, style: const TextStyle(color: Colors.white), keyboardType: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => _invalidateQuote(),
        decoration: const InputDecoration(labelText: 'Amount to swap', helperText: 'Enter the token quantity, not raw blockchain units.')),
      const SizedBox(height: 12),
      DropdownButtonFormField<int>(
        value: _slippageBips,
        dropdownColor: VexaColors.deep,
        style: const TextStyle(color: Colors.white),
        decoration: const InputDecoration(labelText: 'Maximum slippage'),
        items: const [
          DropdownMenuItem(value: 25, child: Text('0.25%')),
          DropdownMenuItem(value: 50, child: Text('0.50%')),
          DropdownMenuItem(value: 100, child: Text('1.00%')),
          DropdownMenuItem(value: 300, child: Text('3.00%')),
        ],
        onChanged: _busy ? null : (value) => setState(() { _slippageBips = value ?? 50; _quote = null; _prepared = null; _authorizationReady = false; _approvalPending = false; _pendingApprovalStage = null; _pendingApprovalTxID = null; }),
      ),
      const SizedBox(height: 14),
      OutlinedButton.icon(onPressed: _busy || !_quotesEnabled || _pendingSwapTxID != null ? null : _getQuote,
        icon: const Icon(Icons.search_rounded), label: const Text('Get live swap quote')),
      if (_quote != null) ...[
        const SizedBox(height: 14),
        VexaPanel(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const VexaSectionTitle('SUN.io route preview', subtitle: 'Estimated output from current pool liquidity'),
          VexaInfoRow(label: 'Input amount', value: _amount.text.trim(), icon: Icons.input_rounded),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Input contract', value: _contract.text.trim(), icon: Icons.token_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Expected USDT', value: '${_quote!['amountOut'] ?? _quote!['expectedOutput'] ?? _quote!['expectedOutputRaw'] ?? 'Unavailable'}', icon: Icons.account_balance_wallet_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Minimum USDT', value: '${_quote!['amountOutMinimum'] ?? _quote!['minimumOutput'] ?? _quote!['minimumOutputRaw'] ?? 'Unavailable'}', icon: Icons.verified_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Price impact', value: '${_quote!['priceImpact'] ?? 'Not supplied'}', icon: Icons.show_chart_rounded),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Route', value: (_quote!['symbols'] is List ? (_quote!['symbols'] as List).join(' → ') : 'SUN.io route'), icon: Icons.alt_route_rounded),
        ])),
      ],
      if (_quote != null && !_authorizationReady && _prepared == null) ...[
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _busy || !_swapsEnabled ? null : (_approvalPending ? _checkApprovalStatus : _authorizeNextStep),
          icon: const Icon(Icons.verified_user_outlined), label: Text(_approvalPending ? 'Check approval confirmation' : 'Authorize next required step')),
      ],
      if (_authorizationReady && _prepared == null) ...[
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _busy ? null : _prepareSwap,
          icon: const Icon(Icons.receipt_long_rounded), label: const Text('Prepare final swap transaction')),
      ],
      if (_pendingSwapTxID != null) ...[
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _busy ? null : _checkSwapStatus,
          icon: const Icon(Icons.refresh_rounded), label: const Text('Check swap receipt')),
      ],
      if (_prepared != null) ...[
        const SizedBox(height: 12),
        VexaPanel(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const VexaSectionTitle('Final transaction review', subtitle: 'Unsigned transaction prepared for local signing'),
          VexaInfoRow(label: 'Network', value: 'TRON Mainnet', icon: Icons.hub_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Recipient', value: context.watch<authprovider>().walletAddress ?? 'Unavailable', icon: Icons.account_balance_wallet_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Router', value: _prepared!['contractAddress']?.toString() ?? 'Unavailable', icon: Icons.route_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Fee limit', value: () {
            final tx = _prepared!['transaction'];
            final raw = tx is Map ? tx['raw_data'] : null;
            final fee = raw is Map ? raw['fee_limit'] : null;
            return fee is num ? '${(fee / 1000000).toStringAsFixed(3)} TRX maximum' : 'Configured by Render';
          }(), icon: Icons.local_gas_station_outlined),
        ])),
        const VexaNotice(message: 'The route has been refreshed. The minimum USDT amount is encoded in the transaction. Check the contract, input amount, recipient, router and fee limit before signing.', icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        FilledButton.icon(onPressed: _busy ? null : _signSwap,
          icon: _busy ? const SizedBox(width:16,height:16,child:CircularProgressIndicator(strokeWidth:2)) : const Icon(Icons.lock_outline_rounded),
          label: Text(_busy ? 'Signing and verifying…' : 'Sign and execute swap')),
      ],
      if (_busy) const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator())),
      if (_message != null) ...[
        const SizedBox(height: 12),
        VexaNotice(message: _message!, icon: _confirmed == true ? Icons.check_circle_outline : Icons.info_outline,
          color: _confirmed == true ? VexaColors.green : Colors.orangeAccent),
      ],
    ])),
  );
}
);
  final _contract = TextEditingController();
  final _amount = TextEditingController();
  Map<String,dynamic>? _quote;
  Map<String,dynamic>? _prepared;
  bool _busy = false;
  bool _quotesEnabled = false;
  bool _swapsEnabled = false;
  bool _policyLoading = true;
  bool _authorizationReady = false;
  bool _approvalPending = false;
  String? _pendingApprovalStage;
  String? _pendingApprovalTxID;
  String? _message;
  bool? _confirmed;
  int _slippageBips = 50;
  String? _amountRaw;
  String? _pendingSwapTxID;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadPolicy());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final selected = context.read<authprovider>().selectedTokenContract;
    if (_contract.text.isEmpty && selected != null) _contract.text = selected;
  }

  Future<void> _loadPolicy() async {
    if (!mounted) return;
    setState(() => _policyLoading = true);
    try {
      final policy = await context.read<authprovider>().getWalletCapabilities();
      if (!mounted) return;
      setState(() {
        _quotesEnabled = policy['configurationReady'] == true && policy['swapQuotes'] == true;
        _swapsEnabled = policy['configurationReady'] == true && policy['swapTransactions'] == true && policy['writes'] == true && policy['tokenWrite'] == true;
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _policyLoading = false);
    }
  }

  @override
  void dispose() {
    _contract.dispose();
    _amount.dispose();
    super.dispose();
  }

  void _invalidateQuote() {
    setState(() {
      _quote = null;
      _prepared = null;
      _authorizationReady = false;
      _approvalPending = false;
      _pendingApprovalStage = null;
      _pendingApprovalTxID = null;
      _amountRaw = null;
      _message = null;
      _confirmed = null;
      _pendingSwapTxID = null;
    });
  }

  Future<String> _readAmountRaw() async {
    final contract = _contract.text.trim();
    if (!_addressPattern.hasMatch(contract)) throw Exception('Enter a valid TRC-20 contract address.');
    final entered = _amount.text.trim();
    if (!RegExp(r'^\d+(?:\.\d+)?$').hasMatch(entered)) throw Exception('Enter a valid positive token amount.');
    final auth = context.read<authprovider>();
    final decimals = await auth.getTokenDecimals(contractAddress: contract);
    final raw = authprovider.parseUnits(entered, decimals);
    if (BigInt.parse(raw) <= BigInt.zero) throw Exception('Enter an amount greater than zero.');
    return raw;
  }

  Future<void> _getQuote() async {
    setState(() { _busy = true; _message = null; _confirmed = null; _prepared = null; _authorizationReady = false; _approvalPending = false; _pendingApprovalStage = null; });
    try {
      if (!_quotesEnabled) throw Exception('Swap quotes are disabled by the Render operator.');
      final raw = await _readAmountRaw();
      final result = await context.read<authprovider>().getSwapQuote(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
        slippageBips: _slippageBips,
      );
      final routes = result['routes'];
      if (routes is! List || routes.isEmpty || routes.first is! Map) {
        throw Exception('No executable SUN.io route was returned for this token and amount.');
      }
      if (!mounted) return;
      setState(() {
        _amountRaw = raw;
        _quote = Map<String,dynamic>.from(routes.first as Map);
        _message = 'Quote received. This is an estimate, not a completed redemption.';
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _authorizeNextStep() async {
    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      final raw = _amountRaw ?? await _readAmountRaw();
      final result = await context.read<authprovider>().advanceSwapAuthorization(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
      );
      if (!mounted) return;
      if (result['stage'] == 'swap') {
        final txID = result['transactionHash']?.toString();
        final verified = result['effectVerification'] is Map
            ? Map<String,dynamic>.from(result['effectVerification'] as Map)
            : <String,dynamic>{};
        final confirmed = result['confirmed'] == true && verified['verified'] == true;
        setState(() {
          _confirmed = confirmed;
          _pendingSwapTxID = confirmed ? null : txID;
          _message = confirmed
              ? 'Previous swap confirmed: ${verified['receivedAmount'] ?? verified['receivedRaw']} USDT received. TxID: $txID'
              : '${result['message'] ?? 'A previous swap is still unresolved.'} TxID: ${txID ?? 'Unavailable'}';
        });
        return;
      }
      if (result['ready'] == true) {
        setState(() {
          _authorizationReady = true;
          _message = 'Both exact-amount Permit2 approvals are ready. Prepare the swap to refresh its route and minimum USDT output.';
        });
      } else {
        final confirmed = result['confirmed'] == true;
        setState(() {
          _approvalPending = !confirmed;
          _pendingApprovalStage = confirmed ? null : result['stage']?.toString();
          _pendingApprovalTxID = confirmed ? null : result['transactionHash']?.toString();
          _message = confirmed
              ? '${result['stage']} confirmed on-chain: ${result['transactionHash']}. Select Authorize next step again to check the remaining permission.'
              : '${result['message'] ?? 'Approval submitted but not yet confirmed.'} Transaction ID: ${result['transactionHash'] ?? 'Unavailable'}';
        });
      }
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _checkApprovalStatus() async {
    setState(() { _busy = true; _message = null; });
    try {
      final pendingTxID = _pendingApprovalTxID;
      if (pendingTxID != null && pendingTxID.isNotEmpty) {
        final txStatus = await context.read<authprovider>().refreshTransactionStatus(pendingTxID);
        final chainStatus = txStatus['status']?.toString();
        if (chainStatus == 'failed' || chainStatus == 'rejected' || chainStatus == 'expired') {
          if (!mounted) return;
          setState(() {
            _approvalPending = false;
            _pendingApprovalStage = null;
            _pendingApprovalTxID = null;
            _message = 'The previous approval transaction failed or expired. Review its status in History before retrying.';
          });
          return;
        }
        if (chainStatus != 'confirmed') {
          if (!mounted) return;
          setState(() {
            _approvalPending = true;
            _message = 'Approval transaction is still awaiting solidified confirmation: $pendingTxID';
          });
          return;
        }
      }
      final raw = _amountRaw ?? await _readAmountRaw();
      final status = await context.read<authprovider>().getSwapAllowance(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
      );
      if (!mounted) return;
      setState(() {
        final tokenApprovalRequired = status['tokenApprovalRequired'] == true;
        final permit2ApprovalRequired = status['permit2ApprovalRequired'] == true;
        final stillPending = _pendingApprovalStage == 'token-approval'
            ? tokenApprovalRequired
            : _pendingApprovalStage == 'permit2-approval'
                ? permit2ApprovalRequired
                : false;
        if (!stillPending) { _pendingApprovalStage = null; _pendingApprovalTxID = null; }
        _approvalPending = stillPending;
        _authorizationReady = !tokenApprovalRequired && !permit2ApprovalRequired;
        _message = _authorizationReady
            ? 'Both required approvals are confirmed and ready.'
            : stillPending
                ? 'The submitted approval is not visible on-chain yet. Wait for confirmation, then check again. No duplicate approval was sent.'
                : tokenApprovalRequired
                    ? 'The token approval is still required. Continue with the exact-amount approval.'
                    : 'The token approval is confirmed. Continue with the time-limited Permit2 approval.';
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _prepareSwap() async {
    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      if (!_authorizationReady) throw Exception('Complete the required exact-amount approvals first.');
      final raw = _amountRaw ?? await _readAmountRaw();
      final prepared = await context.read<authprovider>().prepareSwapToUsdt(
        contractAddress: _contract.text.trim(),
        amountRaw: raw,
        slippageBips: _slippageBips,
      );
      final operation = Map<String,dynamic>.from(prepared['operation'] as Map);
      final quote = Map<String,dynamic>.from(prepared['quote'] as Map);
      final wallet = context.read<authprovider>().walletAddress;
      final deadline = int.tryParse(operation['deadline']?.toString() ?? '') ?? 0;
      final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
      final expectedRaw = BigInt.tryParse(quote['expectedOutputRaw']?.toString() ?? '') ?? BigInt.zero;
      final minimumRaw = BigInt.tryParse(quote['minimumOutputRaw']?.toString() ?? '') ?? BigInt.zero;
      if (prepared['network'] != 'mainnet' ||
          prepared['contractAddress'] != _universalRouter ||
          operation['routerAddress'] != _universalRouter ||
          operation['outputContractAddress'] != _usdtContract ||
          operation['inputContractAddress'] != _contract.text.trim() ||
          operation['recipientAddress'] != wallet ||
          operation['amountInRaw']?.toString() != raw ||
          operation['amountOutMinimumRaw']?.toString() != quote['minimumOutputRaw']?.toString() ||
          deadline <= now || deadline > now + 300 ||
          minimumRaw <= BigInt.zero || expectedRaw < minimumRaw) {
        throw Exception('The prepared swap does not match the reviewed Mainnet token, recipient, router, amount, deadline or minimum USDT output. It was not signed.');
      }
      if (!mounted) return;
      setState(() {
        _prepared = prepared;
        final q = prepared['quote'] is Map ? Map<String,dynamic>.from(prepared['quote'] as Map) : <String,dynamic>{};
        _quote = q;
        _message = 'Fresh swap transaction prepared. Review the minimum USDT output before signing.';
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _signSwap() async {
    final prepared = _prepared;
    if (prepared == null) return;
    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      final result = await context.read<authprovider>().executePreparedTransaction(prepared);
      if (!mounted) return;
      final verified = result['effectVerification'] is Map
          ? Map<String,dynamic>.from(result['effectVerification'] as Map)
          : <String,dynamic>{};
      final confirmed = result['confirmed'] == true && verified['verified'] == true;
      setState(() {
        _confirmed = confirmed;
        _message = confirmed
            ? 'Confirmed: ${verified['receivedAmount'] ?? verified['receivedRaw']} USDT received. Transaction: ${result['transactionHash']}'
            : '${result['message'] ?? 'Transaction submitted, but USDT receipt is not verified yet.'} Transaction: ${result['transactionHash'] ?? 'Unavailable'}';
        if (confirmed) {
          _prepared = null;
          _pendingSwapTxID = null;
          _quote = null;
          _amountRaw = null;
          _authorizationReady = false;
        } else {
          _prepared = null;
          _pendingSwapTxID = result['transactionHash']?.toString();
        }
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _checkSwapStatus() async {
    final txID = _pendingSwapTxID;
    if (txID == null || txID.isEmpty) return;
    setState(() { _busy = true; _message = null; });
    try {
      final result = await context.read<authprovider>().refreshTransactionStatus(txID);
      if (!mounted) return;
      final verified = result['effectVerification'] is Map
          ? Map<String,dynamic>.from(result['effectVerification'] as Map)
          : <String,dynamic>{};
      final confirmed = result['confirmed'] == true && verified['verified'] == true;
      final status = result['status']?.toString() ?? 'pending';
      setState(() {
        _confirmed = confirmed;
        _message = confirmed
            ? 'Confirmed: ${verified['receivedAmount'] ?? verified['receivedRaw']} USDT received. Transaction: $txID'
            : status == 'failed' || status == 'rejected' || status == 'expired'
                ? 'The swap transaction failed or expired. Transaction: $txID'
                : 'Swap receipt is still pending. No second broadcast was attempted. Transaction: $txID';
        if (confirmed || status == 'failed' || status == 'rejected' || status == 'expired') {
          _pendingSwapTxID = null;
          _quote = null;
          _amountRaw = null;
          _authorizationReady = false;
        }
      });
    } catch (error) {
      if (mounted) setState(() => _message = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: VexaColors.navy,
    appBar: AppBar(title: const Text('Swap to USDT'), backgroundColor: VexaColors.deep, elevation: 0),
    body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18,18,18,32), children: [
      const VexaPageIntro(icon: Icons.currency_exchange_rounded, title: 'Swap TRC-20 to USDT',
        subtitle: 'Convert supported tokens through SUN.io liquidity. Only confirmed USDT received on-chain is counted as redeemed.'),
      const VexaNotice(message: 'This is a market swap, not guaranteed 1:1 redemption. Tokens without a valid liquidity route cannot be converted. Approvals are limited to the entered amount; the Permit2 router allowance expires after ten minutes. Your private key remains on this device.', icon: Icons.shield_outlined),
      if (_policyLoading) const VexaNotice(message: 'Checking Render swap permissions…', icon: Icons.hourglass_top_rounded),
      if (!_policyLoading && !_quotesEnabled) const VexaNotice(message: 'Swap quotes are disabled by Render. Enable TRON_SWAP_QUOTES_ENABLED after verifying the Mainnet RPC and USDT contract.', icon: Icons.lock_outline_rounded),
      if (!_policyLoading && _quotesEnabled && !_swapsEnabled) const VexaNotice(message: 'Quote lookup is available, but swap transactions are disabled by Render. Transaction signing and broadcast remain locked.', icon: Icons.lock_outline_rounded),
      TextField(controller: _contract, readOnly: _approvalPending || _pendingSwapTxID != null, style: const TextStyle(color: Colors.white), onChanged: (_) => _invalidateQuote(),
        decoration: const InputDecoration(labelText: 'Input TRC-20 contract address', helperText: 'Import/register this token in VexaWallet before authorizing it.')),
      const SizedBox(height: 12),
      TextField(controller: _amount, readOnly: _approvalPending, style: const TextStyle(color: Colors.white), keyboardType: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => _invalidateQuote(),
        decoration: const InputDecoration(labelText: 'Amount to swap', helperText: 'Enter the token quantity, not raw blockchain units.')),
      const SizedBox(height: 12),
      DropdownButtonFormField<int>(
        value: _slippageBips,
        dropdownColor: VexaColors.deep,
        style: const TextStyle(color: Colors.white),
        decoration: const InputDecoration(labelText: 'Maximum slippage'),
        items: const [
          DropdownMenuItem(value: 25, child: Text('0.25%')),
          DropdownMenuItem(value: 50, child: Text('0.50%')),
          DropdownMenuItem(value: 100, child: Text('1.00%')),
          DropdownMenuItem(value: 300, child: Text('3.00%')),
        ],
        onChanged: _busy ? null : (value) => setState(() { _slippageBips = value ?? 50; _quote = null; _prepared = null; _authorizationReady = false; _approvalPending = false; _pendingApprovalStage = null; _pendingApprovalTxID = null; }),
      ),
      const SizedBox(height: 14),
      OutlinedButton.icon(onPressed: _busy || !_quotesEnabled || _pendingSwapTxID != null ? null : _getQuote,
        icon: const Icon(Icons.search_rounded), label: const Text('Get live swap quote')),
      if (_quote != null) ...[
        const SizedBox(height: 14),
        VexaPanel(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const VexaSectionTitle('SUN.io route preview', subtitle: 'Estimated output from current pool liquidity'),
          VexaInfoRow(label: 'Input amount', value: _amount.text.trim(), icon: Icons.input_rounded),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Input contract', value: _contract.text.trim(), icon: Icons.token_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Expected USDT', value: '${_quote!['amountOut'] ?? _quote!['expectedOutput'] ?? _quote!['expectedOutputRaw'] ?? 'Unavailable'}', icon: Icons.account_balance_wallet_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Minimum USDT', value: '${_quote!['amountOutMinimum'] ?? _quote!['minimumOutput'] ?? _quote!['minimumOutputRaw'] ?? 'Unavailable'}', icon: Icons.verified_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Price impact', value: '${_quote!['priceImpact'] ?? 'Not supplied'}', icon: Icons.show_chart_rounded),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Route', value: (_quote!['symbols'] is List ? (_quote!['symbols'] as List).join(' → ') : 'SUN.io route'), icon: Icons.alt_route_rounded),
        ])),
      ],
      if (_quote != null && !_authorizationReady && _prepared == null) ...[
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _busy || !_swapsEnabled ? null : (_approvalPending ? _checkApprovalStatus : _authorizeNextStep),
          icon: const Icon(Icons.verified_user_outlined), label: Text(_approvalPending ? 'Check approval confirmation' : 'Authorize next required step')),
      ],
      if (_authorizationReady && _prepared == null) ...[
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _busy ? null : _prepareSwap,
          icon: const Icon(Icons.receipt_long_rounded), label: const Text('Prepare final swap transaction')),
      ],
      if (_pendingSwapTxID != null) ...[
        const SizedBox(height: 12),
        FilledButton.icon(onPressed: _busy ? null : _checkSwapStatus,
          icon: const Icon(Icons.refresh_rounded), label: const Text('Check swap receipt')),
      ],
      if (_prepared != null) ...[
        const SizedBox(height: 12),
        VexaPanel(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const VexaSectionTitle('Final transaction review', subtitle: 'Unsigned transaction prepared for local signing'),
          VexaInfoRow(label: 'Network', value: 'TRON Mainnet', icon: Icons.hub_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Recipient', value: context.watch<authprovider>().walletAddress ?? 'Unavailable', icon: Icons.account_balance_wallet_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Router', value: _prepared!['contractAddress']?.toString() ?? 'Unavailable', icon: Icons.route_outlined),
          const Divider(color: Colors.white12, height: 18),
          VexaInfoRow(label: 'Fee limit', value: () {
            final tx = _prepared!['transaction'];
            final raw = tx is Map ? tx['raw_data'] : null;
            final fee = raw is Map ? raw['fee_limit'] : null;
            return fee is num ? '${(fee / 1000000).toStringAsFixed(3)} TRX maximum' : 'Configured by Render';
          }(), icon: Icons.local_gas_station_outlined),
        ])),
        const VexaNotice(message: 'The route has been refreshed. The minimum USDT amount is encoded in the transaction. Check the contract, input amount, recipient, router and fee limit before signing.', icon: Icons.warning_amber_rounded, color: Colors.orangeAccent),
        FilledButton.icon(onPressed: _busy ? null : _signSwap,
          icon: _busy ? const SizedBox(width:16,height:16,child:CircularProgressIndicator(strokeWidth:2)) : const Icon(Icons.lock_outline_rounded),
          label: Text(_busy ? 'Signing and verifying…' : 'Sign and execute swap')),
      ],
      if (_busy) const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator())),
      if (_message != null) ...[
        const SizedBox(height: 12),
        VexaNotice(message: _message!, icon: _confirmed == true ? Icons.check_circle_outline : Icons.info_outline,
          color: _confirmed == true ? VexaColors.green : Colors.orangeAccent),
      ],
    ])),
  );
}
