import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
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
  String? _message;
  bool? _confirmed;

  bool get _isNative => widget.action == 'withdraw';
  String get _apiAction => _isNative ? 'trx-transfer' : widget.action == 'send' ? 'transfer' : widget.action;
  String get _title => switch (widget.action) {
    'mint' => 'Mint tokens',
    'burn' => 'Burn tokens',
    'transfer' => 'Transfer tokens',
    'transferFrom' => 'Transfer from',
    'approve' => 'Approve spender',
    'send' => 'Send tokens',
    'withdraw' => 'Withdraw TRX',
    _ => 'Wallet operation',
  };
  String get _subtitle => switch (widget.action) {
    'mint' => 'Request a mint from the configured token contract. The contract must authorize the connected signer.',
    'burn' => 'Burn tokens from your connected wallet, if the configured contract permits it.',
    'transfer' => 'Move tokens you own to another TRON address.',
    'transferFrom' => 'Move another owner’s tokens using an existing on-chain allowance.',
    'approve' => 'Authorize a spender to use a limited amount of your tokens.',
    'send' => 'Send an on-chain TRC-20 token transfer.',
    'withdraw' => 'Send native TRX from your connected wallet to another address.',
    _ => 'Review all details before signing.',
  };
  bool _validAddress(String value) => _addressPattern.hasMatch(value.trim());

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final wallet = context.read<authprovider>().walletAddress;
    if (_owner.text.isEmpty && wallet != null &&
        widget.action == 'burn') {
      _owner.text = wallet;
    }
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
    final raw = _amount.text.trim();
    if (!RegExp(r'^\d+$').hasMatch(raw) || BigInt.tryParse(raw) == null ||
        (BigInt.parse(raw) < BigInt.zero || (BigInt.parse(raw) == BigInt.zero && widget.action != 'approve'))) {
      setState(() => _message = widget.action == 'approve' ? 'Enter a non-negative whole-number amount. Use 0 to revoke the allowance.' : 'Enter a positive whole-number amount in the asset’s smallest units.');
      return;
    }
    final contract = _contract.text.trim();
    if (!_isNative && contract.isNotEmpty && !_validAddress(contract)) {
      setState(() => _message = 'Enter a valid TRON token contract address.');
      return;
    }
    if ((widget.action == 'send' || widget.action == 'transfer' ||
        widget.action == 'transferFrom' || widget.action == 'mint' ||
        widget.action == 'withdraw') && !_validAddress(_recipient.text)) {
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

    final args = <String, dynamic>{
      if (!_isNative) 'contractAddress': contract.isEmpty ? null : contract,
      if (_isNative) 'amountSun': raw else 'amountRaw': raw,
    };
    if (widget.action == 'send' || widget.action == 'transfer') {
      args['ownerAddress'] = wallet;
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
    } else if (_isNative) {
      args['recipientAddress'] = _recipient.text.trim();
    }

    setState(() { _busy = true; _message = null; _confirmed = null; });
    try {
      final result = await auth.executeTokenAction(_apiAction, args);
      if (!mounted) return;
      final confirmed = result['confirmed'] == true;
      final hash = result['transactionHash']?.toString() ?? 'Unavailable';
      setState(() {
        _confirmed = confirmed;
        _message = confirmed
          ? 'Solidified on-chain transaction confirmed: $hash'
          : 'Transaction submitted but not confirmed yet: $hash. Check History for updates.';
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
      body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18, 18, 18, 32), children: [
        VexaPageIntro(icon: _icon, title: _title, subtitle: _subtitle),
        VexaPanel(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('CONNECTED SIGNER', style: TextStyle(color: VexaColors.muted, fontSize: 10, letterSpacing: 1)),
          const SizedBox(height: 6),
          SelectableText(wallet ?? 'Not connected', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
        ])),
        const SizedBox(height: 14),
        if (!_isNative) TextField(controller: _contract, style: const TextStyle(color: Colors.white),
          decoration: const InputDecoration(labelText: 'Token contract address (optional)', helperText: 'Leave blank to use the contract configured on the backend.')),
        if (isTransferFrom) ...[
          const SizedBox(height: 12),
          TextField(controller: _owner, style: const TextStyle(color: Colors.white), decoration: const InputDecoration(labelText: 'Token owner address')),
        ],
        if (widget.action == 'approve') ...[
          const SizedBox(height: 12),
          TextField(controller: _spender, style: const TextStyle(color: Colors.white), decoration: const InputDecoration(labelText: 'Spender address')),
        ],
        if (widget.action == 'send' || widget.action == 'transfer' || widget.action == 'transferFrom' || widget.action == 'mint' || _isNative) ...[
          const SizedBox(height: 12),
          TextField(controller: _recipient, style: const TextStyle(color: Colors.white), keyboardType: TextInputType.text,
            decoration: const InputDecoration(labelText: 'Recipient address')),
        ],
        const SizedBox(height: 12),
        TextField(controller: _amount, style: const TextStyle(color: Colors.white), keyboardType: TextInputType.number,
          decoration: InputDecoration(labelText: _isNative ? 'Amount in SUN (1 TRX = 1,000,000 SUN)' : 'Amount in smallest token units (raw integer)')),
        const SizedBox(height: 12),
        VexaNotice(message: _isNative
          ? 'This creates a native TRX transfer. Verify the network, destination and SUN amount in your wallet before signing.'
          : 'This is a real contract call, not a simulated balance change. The selected contract must support the requested method and authorize your signer. Review contract, recipient, amount and network in your wallet before approving.',
          icon: Icons.security_rounded, color: VexaColors.cyan),
        const SizedBox(height: 16),
        FilledButton.icon(onPressed: _busy ? null : _submit,
          icon: _busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.open_in_new_rounded),
          label: Text(_busy ? 'Waiting for wallet…' : 'Prepare and approve in wallet')),
        if (_message != null) Padding(padding: const EdgeInsets.only(top: 14),
          child: VexaNotice(message: _message!, icon: _confirmed == true ? Icons.check_circle_outline : Icons.info_outline,
            color: _confirmed == true ? VexaColors.green : Colors.orangeAccent)),
        const SizedBox(height: 12),
        TextButton.icon(onPressed: () => Navigator.maybePop(context), icon: const Icon(Icons.arrow_back), label: const Text('Back to operations')),
      ])),
    );
  }

  IconData get _icon => switch (widget.action) {
    'mint' => Icons.add_circle_outline,
    'burn' => Icons.local_fire_department_outlined,
    'transfer' || 'send' => Icons.send_rounded,
    'transferFrom' => Icons.swap_horiz_rounded,
    'approve' => Icons.verified_user_outlined,
    'withdraw' => Icons.account_balance_wallet_outlined,
    _ => Icons.token_rounded,
  };
}

class WalletOperationHub extends StatelessWidget {
  const WalletOperationHub({super.key});
  static const _operations = <(String, String, String, IconData)>[
    ('send', 'Send', 'Send TRC-20 tokens', Icons.send_rounded),
    ('transfer', 'Transfer', 'Transfer owned tokens', Icons.swap_horiz_rounded),
    ('transferFrom', 'Transfer from', 'Use an existing allowance', Icons.call_split_rounded),
    ('mint', 'Mint', 'Contract-authorized mint only', Icons.add_circle_outline),
    ('burn', 'Burn', 'Burn tokens you hold', Icons.local_fire_department_outlined),
    ('approve', 'Approve', 'Set spender allowance', Icons.verified_user_outlined),
    ('withdraw', 'Withdraw', 'Send native TRX', Icons.account_balance_wallet_outlined),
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
      const SizedBox(height: 14),
      ..._operations.map((item) => Padding(padding: const EdgeInsets.only(bottom: 10), child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => WalletOperationScreen(action: item.$1))),
        child: VexaPanel(padding: const EdgeInsets.all(15), child: Row(children: [
          Container(width: 44, height: 44, decoration: BoxDecoration(color: VexaColors.blue.withOpacity(.18), borderRadius: BorderRadius.circular(13)),
            child: Icon(item.$4, color: VexaColors.cyan)),
          const SizedBox(width: 13),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(item.$2, style: const TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w700)),
            const SizedBox(height: 3),
            Text(item.$3, style: const TextStyle(color: VexaColors.muted, fontSize: 11)),
          ])),
          const Icon(Icons.chevron_right_rounded, color: VexaColors.muted),
        ])),
      ))),
    ])),
  );
}
