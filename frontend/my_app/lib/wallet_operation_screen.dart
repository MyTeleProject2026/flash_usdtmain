import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:my_app/vexa_swap_screen.dart';
import 'package:my_app/operation_manager_screen.dart';
import 'package:provider/provider.dart';

class WalletOperationScreen extends StatefulWidget {
  const WalletOperationScreen({super.key, required this.action});
  final String action;

  @override
  State<WalletOperationScreen> createState() => _WalletOperationScreenState();
}

class _WalletOperationScreenState extends State<WalletOperationScreen> {
  static final _addressPattern =
      RegExp(r'^(?:T[1-9A-HJ-NP-Za-km-z]{33}|41[0-9a-fA-F]{40})$');
  final _contract = TextEditingController();
  final _recipient = TextEditingController();
  final _owner = TextEditingController();
  final _spender = TextEditingController();
  final _amount = TextEditingController();
  bool _busy = false;
  bool _balanceLoading = false;
  bool _balanceLoadStarted = false;
  String? _availableBalance;
  String _availableSymbol = 'TOKEN';
  String? _message;
  bool? _confirmed;

  bool get _isTokenWithdrawal => widget.action == 'withdraw';
  bool get _isTrxTransfer => widget.action == 'trx-transfer';
  String get _apiAction => _isTokenWithdrawal ? 'token-withdraw' : widget.action == 'send' ? 'transfer' : widget.action;
  String get _title => switch (widget.action) {
    'trx-transfer' => 'Send TRX',
    'mint' => 'Mint tokens',
    'burn' => 'Burn tokens',
    'transfer' => 'Transfer tokens',
    'transferFrom' => 'Transfer from',
    'approve' => 'Approve spender',
    'send' => 'Send tokens',
    'withdraw' => 'Withdraw TRC-20 tokens',
    _ => 'Wallet operation',
  };
  String get _subtitle => switch (widget.action) {
    'trx-transfer' => 'Send native TRX on the selected TRON network. Amounts are entered in TRX and converted to sun.',
    'mint' => 'Mint tokens only when the selected contract exposes the mint method and authorizes the connected signer.',
    'burn' => 'Burn tokens from your connected wallet, if the selected contract permits it.',
    'transfer' => 'Move tokens you own to another TRON address.',
    'transferFrom' => 'Move another owner’s tokens using an existing on-chain allowance.',
    'approve' => 'Authorize a spender to use a limited amount of your tokens.',
    'send' => 'Send an on-chain TRC-20 token transfer.',
    'withdraw' => 'Withdraw the selected TRC-20 token from your connected wallet to an external TRON address. The contract must allow the transfer.',
    _ => 'Review all details before signing.',
  };
  bool _validAddress(String value) => _addressPattern.hasMatch(value.trim());

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final auth = context.read<authprovider>();
    final wallet = auth.walletAddress;
    if (_contract.text.isEmpty && auth.selectedTokenContract != null) _contract.text = auth.selectedTokenContract!;
    if (_owner.text.isEmpty && wallet != null &&
        widget.action == 'burn') {
      _owner.text = wallet;
    }
    if (!_balanceLoadStarted && wallet != null && widget.action != 'mint' && widget.action != 'transferFrom') {
      _balanceLoadStarted = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _loadAvailableBalance();
      });
    }
  }

  Future<void> _loadAvailableBalance() async {
    final auth = context.read<authprovider>();
    final wallet = auth.walletAddress;
    if (wallet == null) return;
    setState(() => _balanceLoading = true);
    try {
      final contract = _contract.text.trim();
      if (_isTrxTransfer) {
        final data = await auth.getNativeBalance(wallet);
        _availableBalance = data['trx']?.toString();
        _availableSymbol = 'TRX';
      } else {
        final owner = widget.action == 'transferFrom' && _owner.text.trim().isNotEmpty
            ? _owner.text.trim() : wallet;
        final data = await auth.getTokenBalance(owner,
            contractAddress: contract.isEmpty ? null : contract);
        _availableBalance = data['balance']?.toString();
        _availableSymbol = data['symbol']?.toString() ?? 'TOKEN';
        if (widget.action == 'transferFrom') {
          final allowance = await auth.getTokenAllowance(owner, wallet,
              contractAddress: contract.isEmpty ? null : contract);
          final balanceRaw = BigInt.tryParse(data['rawBalance']?.toString() ?? '');
          final allowanceRaw = BigInt.tryParse(allowance['rawAllowance']?.toString() ?? '');
          if (balanceRaw == null || allowanceRaw == null) {
            throw Exception('The network did not return a verifiable balance and allowance.');
          }
          // "Use max" for transferFrom must never exceed either the owner's
          // balance or the connected spender's on-chain allowance.
          if (allowanceRaw < balanceRaw) {
            _availableBalance = allowance['allowance']?.toString() ?? '0';
          }
        }
      }
    } catch (error) {
      _availableBalance = null;
      _message = error.toString().replaceFirst('Exception: ', '');
    } finally {
      if (mounted) setState(() => _balanceLoading = false);
    }
  }

  void _fillAvailableBalance() {
    final amount = _availableBalance;
    if (amount == null || amount.isEmpty) return;
    _amount.text = amount;
    _amount.selection = TextSelection.collapsed(offset: _amount.text.length);
  }

  @override
  void dispose() {
    _contract.dispose();
    _recipient.dispose();
    _owner.dispose();
    _spender.dispose();
    _amount.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final auth = context.read<authprovider>();
    final wallet = auth.walletAddress;
    if (wallet == null) {
      setState(() => _message = 'No connected signer is available. Connect your wallet first.');
      return;
    }
    final enteredAmount = _amount.text.trim();
    if (!RegExp(r'^\d+(?:\.\d+)?$').hasMatch(enteredAmount)) {
      setState(() => _message = 'Enter a valid decimal amount.');
      return;
    }
    final contract = _contract.text.trim();
    if (contract.isNotEmpty && !_validAddress(contract)) {
      setState(() => _message = 'Enter a valid TRON token contract address.');
      return;
    }
    final needsRecipient = widget.action == 'send' ||
        widget.action == 'transfer' ||
        widget.action == 'trx-transfer' ||
        widget.action == 'withdraw' ||
        widget.action == 'transferFrom' ||
        widget.action == 'mint';
    if (needsRecipient && !_validAddress(_recipient.text)) {
      setState(() => _message = 'Enter a valid recipient address.');
      return;
    }
    if (widget.action == 'transferFrom' && !_validAddress(_owner.text)) {
      setState(() => _message = 'Enter the token owner address.');
      return;
    }
    if (widget.action == 'approve' && !_validAddress(_spender.text)) {
      setState(() => _message = 'Enter a valid spender address.');
      return;
    }

    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      final decimals = _isTrxTransfer
          ? 6
          : await auth.getTokenDecimals(
              contractAddress: contract.isEmpty ? null : contract,
            );
      final amountRaw = authprovider.parseUnits(enteredAmount, decimals);
      final requestedUnits = BigInt.parse(amountRaw);
      if (requestedUnits == BigInt.zero && widget.action != 'approve') {
        throw Exception('Enter an amount greater than zero.');
      }

      // Read the selected network immediately before preparing a spend. This is
      // a preflight check only; the contract remains authoritative at execution.
      if (_isTrxTransfer) {
        final native = await auth.getNativeBalance(wallet);
        final available = BigInt.tryParse(native['trxSun']?.toString() ?? '');
        if (available == null) {
          throw Exception('The network did not return a verifiable TRX balance. Refresh and try again.');
        }
        if (requestedUnits > available) {
          throw Exception('Insufficient TRX balance. Available: ${native['trx'] ?? 'unknown'} TRX.');
        }
      } else if (widget.action == 'send' || widget.action == 'transfer' ||
          widget.action == 'withdraw' || widget.action == 'burn' ||
          widget.action == 'transferFrom') {
        final owner = widget.action == 'transferFrom' ? _owner.text.trim() : wallet;
        final balance = await auth.getTokenBalance(owner,
          contractAddress: contract.isEmpty ? null : contract);
        final available = BigInt.tryParse(balance['rawBalance']?.toString() ?? '');
        if (available == null) {
          throw Exception('The network did not return a verifiable token balance. Refresh and try again.');
        }
        if (requestedUnits > available) {
          throw Exception('Insufficient token balance. Available: ${balance['balance'] ?? 'unknown'} ${balance['symbol'] ?? ''}.');
        }
        if (widget.action == 'transferFrom') {
          final allowance = await auth.getTokenAllowance(owner, wallet,
            contractAddress: contract.isEmpty ? null : contract);
          final permitted = BigInt.tryParse(allowance['rawAllowance']?.toString() ?? '');
          if (permitted == null || requestedUnits > permitted) {
            throw Exception('Insufficient on-chain allowance for this transfer. Available allowance: ${allowance['allowance'] ?? 'unknown'}.');
          }
        }
      }

      final args = <String, dynamic>{
        'contractAddress': contract.isEmpty ? null : contract,
        if (_isTrxTransfer) 'amountSun': amountRaw else 'amountRaw': amountRaw,
      };
      if (widget.action == 'send' || widget.action == 'transfer' || widget.action == 'withdraw') {
        args['ownerAddress'] = wallet;
        args['recipientAddress'] = _recipient.text.trim();
      } else if (widget.action == 'trx-transfer') {
        args['recipientAddress'] = _recipient.text.trim();
      } else if (widget.action == 'mint') {
        args['recipientAddress'] = _recipient.text.trim();
      } else if (widget.action == 'burn') {
        args['ownerAddress'] = wallet;
      } else if (widget.action == 'approve') {
        args['ownerAddress'] = wallet;
        args['spenderAddress'] = _spender.text.trim();
      } else if (widget.action == 'transferFrom') {
        args['ownerAddress'] = _owner.text.trim();
        args['spenderAddress'] = wallet;
        args['recipientAddress'] = _recipient.text.trim();
      }

      final result = await auth.executeTokenAction(_apiAction, args);
      if (!mounted) return;
      final confirmed = result['confirmed'] == true;
      final hash = result['transactionHash']?.toString() ?? 'Unavailable';
      setState(() {
        _confirmed = confirmed;
        _message = confirmed
            ? 'Solidified on-chain transaction confirmed: $hash'
            : "${result['message'] ?? 'Transaction submitted but not confirmed yet. Check History for updates.'} Transaction ID: $hash";
      });
    } catch (error) {
      if (mounted) setState(() {
        _confirmed = false;
        _message = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final wallet = context.watch<authprovider>().walletAddress;
    final isTransferFrom = widget.action == 'transferFrom';
    return Scaffold(
      backgroundColor: VexaColors.navy,
      appBar: AppBar(title: Text(_title), backgroundColor: VexaColors.deep, elevation: 0,
        leading: IconButton(icon: const Icon(Icons.arrow_back), onPressed: () => Navigator.maybePop(context))),
      body: VexaBackground(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(18, 18, 18, 36),
              children: [
        VexaPageIntro(icon: _icon, title: _title, subtitle: _subtitle),
        Row(
          children: [
            VexaStatusBadge(
              label: wallet == null ? 'Wallet not connected' : 'Local signer ready',
              icon: wallet == null ? Icons.link_off_rounded : Icons.lock_outline_rounded,
              color: wallet == null ? Colors.orangeAccent : VexaColors.green,
            ),
            const Spacer(),
            if (_busy)
              const SizedBox(
                width: 15,
                height: 15,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
          ],
        ),
        const SizedBox(height: 12),
        VexaPanel(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('CONNECTED SIGNER', style: TextStyle(color: VexaColors.muted, fontSize: 10, letterSpacing: 1)),
          const SizedBox(height: 6),
          SelectableText(wallet ?? 'Not connected', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
        ])),
        const SizedBox(height: 14),
        TextField(controller: _contract, style: const TextStyle(color: Colors.white),
          decoration: const InputDecoration(labelText: 'Token contract address (optional)', helperText: 'Leave blank to use the contract configured on the backend.')),
        if (isTransferFrom) ...[
          const SizedBox(height: 12),
          TextField(controller: _owner, style: const TextStyle(color: Colors.white),
            onSubmitted: (_) => _loadAvailableBalance(),
            decoration: const InputDecoration(labelText: 'Token owner address',
              helperText: 'Enter the owner address, then load the available balance and allowance.')),
          Align(alignment: Alignment.centerRight, child: TextButton.icon(
            onPressed: _balanceLoading ? null : _loadAvailableBalance,
            icon: const Icon(Icons.refresh_rounded, size: 16),
            label: const Text('Load balance and allowance'),
          )),
        ],
        if (widget.action == 'approve') ...[
          const SizedBox(height: 12),
          TextField(controller: _spender, style: const TextStyle(color: Colors.white), decoration: const InputDecoration(labelText: 'Spender address')),
        ],
        if (widget.action == 'send' || widget.action == 'transfer' || widget.action == 'transferFrom' || widget.action == 'mint' || widget.action == 'withdraw') ...[
          const SizedBox(height: 12),
          TextField(controller: _recipient, style: const TextStyle(color: Colors.white), keyboardType: TextInputType.text,
            decoration: const InputDecoration(labelText: 'Recipient address')),
        ],
        const SizedBox(height: 12),
        if (widget.action != 'mint') ...[
          VexaPanel(padding: const EdgeInsets.all(12), child: Row(children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('AVAILABLE BALANCE', style: TextStyle(color: VexaColors.muted, fontSize: 9, letterSpacing: 1)),
              const SizedBox(height: 4),
              Text(_balanceLoading ? 'Loading…' : (_availableBalance == null ? 'Unavailable' : '$_availableBalance $_availableSymbol'),
                style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w700)),
            ])),
            TextButton.icon(onPressed: _balanceLoading ? null : _loadAvailableBalance,
              icon: const Icon(Icons.refresh_rounded, size: 16), label: const Text('Refresh')),
            TextButton(onPressed: _availableBalance == null ? null : _fillAvailableBalance,
              child: const Text('Use max')),
          ])),
          const SizedBox(height: 12),
        ],
        TextField(controller: _amount, style: const TextStyle(color: Colors.white), keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: InputDecoration(labelText: _isTrxTransfer ? 'Amount (TRX)' : 'Amount (tokens)', helperText: _isTrxTransfer ? 'Enter a readable TRX amount; it is converted to sun internally.' : 'Enter a readable token quantity; raw blockchain units are calculated automatically.')),
        const SizedBox(height: 12),
        VexaNotice(message: 'This is a real TRON contract call, not a simulated balance change. The selected contract must support the requested method and authorize your signer. Review the contract, recipient, amount and network in VexaWallet before signing. Your private key stays on this device; only the signed transaction is sent to the backend.',
          icon: Icons.security_rounded, color: VexaColors.cyan),
        const SizedBox(height: 16),
        FilledButton.icon(onPressed: _busy ? null : _submit,
          icon: _busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.lock_outline_rounded),
          label: Text(_busy ? 'Signing and submitting…' : 'Prepare and sign locally')),
        if (_message != null) Padding(padding: const EdgeInsets.only(top: 14),
          child: VexaNotice(message: _message!, icon: _confirmed == true ? Icons.check_circle_outline : Icons.info_outline,
            color: _confirmed == true ? VexaColors.green : Colors.orangeAccent)),
        const SizedBox(height: 12),
        TextButton.icon(onPressed: () => Navigator.maybePop(context), icon: const Icon(Icons.arrow_back), label: const Text('Back to operations')),
              ],
            ),
          ),
        ),
      ),
    );
  }

  IconData get _icon => switch (widget.action) {
    'trx-transfer' => Icons.currency_exchange_rounded,
    'mint' => Icons.add_circle_outline,
    'burn' => Icons.local_fire_department_outlined,
    'transfer' || 'send' => Icons.send_rounded,
    'transferFrom' => Icons.swap_horiz_rounded,
    'approve' => Icons.verified_user_outlined,
    'withdraw' => Icons.account_balance_wallet_outlined,
    _ => Icons.token_rounded,
  };
}

class WalletOperationHub extends StatefulWidget {
  const WalletOperationHub({super.key});

  @override
  State<WalletOperationHub> createState() => _WalletOperationHubState();
}

class _WalletOperationHubState extends State<WalletOperationHub> {
  Map<String,dynamic>? _capabilities;
  bool _capabilitiesLoading = true;
  String? _capabilitiesError;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadCapabilities());
  }

  Future<void> _loadCapabilities() async {
    if (!mounted) return;
    setState(() {
      _capabilitiesLoading = true;
      _capabilitiesError = null;
    });
    try {
      final result=await context.read<authprovider>().getWalletCapabilities();
      if(mounted)setState(()=>_capabilities=result);
    } catch (error) {
      if (mounted) {
        setState(() => _capabilitiesError =
            error.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (mounted) setState(() => _capabilitiesLoading = false);
    }
  }

  bool _enabled(String action) {
    if(_capabilities==null||_capabilities!['configurationReady']!=true)return false;
    final flag=switch(action){
      'send'||'transfer'=>'transfer',
      'withdraw'=>'tokenWithdraw',
      'transferFrom'=>'transferFrom',
      'vexaswap'=>'vexaswapSwap',
      'approve'=>'approve',
      'mint'=>'mint',
      'burn'=>'burn',
      _=>null,
    };
    if(action=='trx-transfer'){
      return _capabilities!['writes']==true&&_capabilities!['nativeWrite']==true&&_capabilities!['trxTransfer']==true;
    }
    return flag!=null&&_capabilities!['writes']==true&&_capabilities!['tokenWrite']==true&&_capabilities![flag]==true;
  }

  static const _operations = <(String, String, String, IconData)>[
    ('send', 'Send', 'Send TRC-20 tokens', Icons.send_rounded),
    ('trx-transfer', 'Send TRX', 'Native TRX transfer', Icons.currency_exchange_rounded),
    ('transfer', 'Transfer', 'Transfer owned tokens', Icons.swap_horiz_rounded),
    ('transferFrom', 'Transfer from', 'Use an existing allowance', Icons.call_split_rounded),
    ('mint', 'Mint', 'Contract-authorized mint only', Icons.add_circle_outline),
    ('burn', 'Burn', 'Burn tokens you hold', Icons.local_fire_department_outlined),
    ('approve', 'Approve', 'Set spender allowance', Icons.verified_user_outlined),
    ('vexaswap', 'VexaSwap', 'Swap through VexaWallet-owned liquidity pools', Icons.currency_exchange_rounded),
    ('withdraw', 'Withdraw', 'Withdraw TRC-20 tokens', Icons.account_balance_wallet_outlined),
  ];

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: VexaColors.navy,
    appBar: AppBar(title: const Text('Wallet operations'), backgroundColor: VexaColors.deep, elevation: 0,
      leading: const Padding(padding: EdgeInsets.all(10), child: VexaLogo(size: 30))),
    body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18, 18, 18, 32), children: [
      const VexaPageIntro(icon: Icons.grid_view_rounded, title: 'Choose an operation',
        subtitle: 'Each action opens its own screen with its own inputs, validation and signing flow.'),
      const VexaNotice(message: 'All operations are prepared by the backend and must be approved by your connected wallet. Minting requires contract-level permission; approvals grant spending authority.', icon: Icons.shield_outlined),
      if (_capabilitiesLoading)
        const VexaNotice(
          message: 'Checking the active TRON network and wallet features…',
          icon: Icons.hourglass_top_rounded,
        ),
      if (_capabilitiesError != null) ...[
        VexaNotice(
          message: 'Could not load wallet capabilities: $_capabilitiesError',
          icon: Icons.warning_amber_rounded,
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: OutlinedButton.icon(
            onPressed: _capabilitiesLoading ? null : _loadCapabilities,
            icon: const Icon(Icons.refresh_rounded),
            label: const Text('Retry permission check'),
          ),
        ),
      ],
      if(_capabilities!=null&&_capabilities!['configurationReady']==false)
        VexaNotice(
          message:(_capabilities!['configurationError']??_capabilities!['message']??'The selected TRON network is not configured. Check the operator settings in Render.').toString(),
          icon:Icons.warning_amber_rounded,
        ),
      if(_capabilities!=null&&_capabilities!['configurationReady']!=false&&_capabilities!['writes']!=true)
        const VexaNotice(message:'Transaction preparation is unavailable until the selected network fee configuration is ready.',icon:Icons.lock_outline_rounded),
      const VexaSectionTitle(
        'Wallet actions',
        subtitle: 'Choose an operation. Network permissions are checked before signing.',
      ),
      LayoutBuilder(
        builder: (context, constraints) {
          final columns = constraints.maxWidth > 720 ? 2 : 1;
          return Wrap(
            spacing: 10,
            runSpacing: 10,
            children: _operations.map((item) {
              final canSubmit = _enabled(item.$1);
              final status = _capabilitiesLoading
                  ? 'Checking network permissions…'
                  : _capabilitiesError != null
                      ? 'Permission status unavailable; retry the check above'
                      : _capabilities?['configurationReady'] != true
                          ? 'Screen available; network configuration needs attention'
                          : canSubmit
                              ? item.$3
                              : item.$1 != 'trx-transfer' &&
                                      _capabilities?['tokenWrite'] != true &&
                                      _capabilities?['tokenWriteReason'] != null
                                  ? _capabilities!['tokenWriteReason'].toString()
                                  : 'Screen available; check network configuration and wallet readiness';
              return SizedBox(
                width: (constraints.maxWidth - (columns - 1) * 10) / columns,
                child: InkWell(
                  borderRadius: BorderRadius.circular(16),
                  // Navigation remains available so users can inspect each action.
                  // The operation screen validates permissions before any signature.
                  onTap: () => Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => item.$1 == 'vexaswap'
                          ? const VexaSwapScreen()
                          : WalletOperationScreen(action: item.$1),
                    ),
                  ),
                  child: VexaPanel(
                    padding: const EdgeInsets.all(15),
                    child: Row(
                      children: [
                        Container(
                          width: 44,
                          height: 44,
                          decoration: BoxDecoration(
                            color: VexaColors.blue.withOpacity(.18),
                            borderRadius: BorderRadius.circular(13),
                          ),
                          child: Icon(item.$4, color: VexaColors.cyan),
                        ),
                        const SizedBox(width: 13),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                item.$2,
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 14,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              const SizedBox(height: 3),
                              Text(
                                status,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: VexaColors.muted,
                                  fontSize: 11,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const Icon(
                          Icons.chevron_right_rounded,
                          color: VexaColors.muted,
                        ),
                      ],
                    ),
                  ),
                ),
              );
            }).toList(),
          );
        },
      ),
      const SizedBox(height: 18),
      VexaPanel(child: Row(children: [
        Container(width: 44, height: 44, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(13)),
          child: const Icon(Icons.settings_suggest_rounded, color: VexaColors.cyan)),
        const SizedBox(width: 13),
        const Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Operations manager', style: TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w700)),
          SizedBox(height: 3),
          Text('Owner-authenticated Render settings and market-price provider controls', style: TextStyle(color: VexaColors.muted, fontSize: 11)),
        ])),
        IconButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const OperationManagerScreen())),
          icon: const Icon(Icons.chevron_right_rounded, color: VexaColors.cyan)),
      ])),
    ])),
  );
}
