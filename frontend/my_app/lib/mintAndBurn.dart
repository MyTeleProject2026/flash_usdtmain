import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';
import 'package:my_app/vexa_ui.dart';

class SwapScreen extends StatefulWidget {
  const SwapScreen({super.key});

  @override
  State<SwapScreen> createState() => _SwapScreenState();
}

class _SwapScreenState extends State<SwapScreen> {
  static const _actions = [
    'transfer',
    'mint',
    'burn',
    'trx-transfer',
    'approve',
    'transferFrom',
  ];
  static const _actionLabels = {
    'transfer': 'Send TRC-20 token',
    'mint': 'Mint configured test token',
    'burn': 'Burn connected wallet tokens',
    'trx-transfer': 'Send TRX',
    'approve': 'Set token allowance',
    'transferFrom': 'Use approved allowance',
  };
  static final _tronAddressPattern =
      RegExp(r'^(?:T[1-9A-HJ-NP-Za-km-z]{33}|41[0-9a-fA-F]{40})$');

  String _action = 'transfer';
  final _contract = TextEditingController();
  final _recipient = TextEditingController();
  final _owner = TextEditingController();
  final _spender = TextEditingController();
  final _amount = TextEditingController();
  bool _busy = false;
  String? _message;
  bool? _success;

  bool _validAddress(String value) =>
      _tronAddressPattern.hasMatch(value.trim());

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
      setState(() => _message = 'Connect your TRON wallet on the Home tab first.');
      return;
    }

    final rawAmount = _amount.text.trim();
    if (!RegExp(r'^[0-9]+$').hasMatch(rawAmount) ||
        BigInt.tryParse(rawAmount) == null ||
        BigInt.parse(rawAmount) <= BigInt.zero) {
      setState(() => _message =
          'Enter a positive whole-number amount in the smallest units.');
      return;
    }

    if (_contract.text.trim().isNotEmpty &&
        !_validAddress(_contract.text)) {
      setState(() => _message = 'Enter a valid TRON token contract address.');
      return;
    }

    if ((_action == 'transfer' || _action == 'trx-transfer' || _action == 'mint') &&
        !_validAddress(_recipient.text)) {
      setState(() => _message = 'Enter a valid TRON recipient address.');
      return;
    }
    if (_action == 'approve' && !_validAddress(_spender.text)) {
      setState(() => _message = 'Enter a valid TRON spender address.');
      return;
    }
    if (_action == 'transferFrom' &&
        (!_validAddress(_owner.text) || !_validAddress(_recipient.text))) {
      setState(() =>
          _message = 'Enter valid TRON owner and recipient addresses.');
      return;
    }

    final args = <String, dynamic>{
      'contractAddress':
          _contract.text.trim().isEmpty ? null : _contract.text.trim(),
    };
    if (_action == 'trx-transfer') {
      args['amountSun'] = rawAmount;
    } else {
      args['amountRaw'] = rawAmount;
    }
    if (_action == 'transfer' || _action == 'burn') {
      args['ownerAddress'] = wallet;
    }
    if (_action == 'mint') {
      args['recipientAddress'] = _recipient.text.trim();
    }
    if (_action == 'transfer' ||
        _action == 'trx-transfer' ||
        _action == 'transferFrom') {
      args['recipientAddress'] = _recipient.text.trim();
    }
    if (_action == 'approve') {
      args['ownerAddress'] = wallet;
      args['spenderAddress'] = _spender.text.trim();
    }
    if (_action == 'transferFrom') {
      args['ownerAddress'] = _owner.text.trim();
      args['spenderAddress'] = wallet;
    }

    setState(() {
      _busy = true;
      _message = null;
      _success = null;
    });
    try {
      final result = await auth.executeTokenAction(_action, args);
      if (!mounted) return;
      final confirmed = result['confirmed'] == true;
      final transactionHash = result['transactionHash']?.toString() ?? 'Unavailable';
      setState(() {
        _success = confirmed;
        _message = confirmed
            ? 'Confirmed on-chain. Transaction: ' + transactionHash
            : 'Submitted but not yet confirmed. Transaction: ' +
                transactionHash +
                '. ' +
                (result['message']?.toString() ?? '');
      });
    } catch (error) {
      if (mounted) {
        setState(() {
          _success = false;
          _message = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final wallet = context.watch<authprovider>().walletAddress;
    return Scaffold(
      backgroundColor: VexaColors.navy,
      appBar: AppBar(
        title: const Text('Token operations'),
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
            const VexaSectionTitle(
              'Send & manage tokens',
              subtitle:
                  'Review the network, recipient and amount before confirming in your wallet',
            ),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                color: VexaColors.blue.withOpacity(.12),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: VexaColors.blue.withOpacity(.35)),
              ),
              child: const Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    Icons.verified_user_outlined,
                    color: VexaColors.cyan,
                    size: 20,
                  ),
                  SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'Only send assets you actually hold and use verified token contracts. Check the recipient, network and exact amount in your wallet before signing. Token transfers and approvals are real on-chain actions.',
                      style: TextStyle(color: Colors.white70, height: 1.4),
                    ),
                  ),
                ],
              ),
            ),
            Text(
              'Connected signer: ' + (wallet ?? 'Not connected'),
              style: const TextStyle(color: Colors.white70),
            ),
            const SizedBox(height: 14),
            DropdownButtonFormField<String>(
              value: _action,
              dropdownColor: VexaColors.panel,
              decoration: const InputDecoration(
                labelText: 'Operation',
                labelStyle: TextStyle(color: Colors.white70),
              ),
              items: _actions
                  .map((action) => DropdownMenuItem(
                        value: action,
                        child: Text(_actionLabels[action]!),
                      ))
                  .toList(),
              onChanged: _busy
                  ? null
                  : (value) =>
                      setState(() => _action = value ?? 'transfer'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _contract,
              style: const TextStyle(color: Colors.white),
              decoration: const InputDecoration(
                labelText: 'TRC20 contract (optional)',
                labelStyle: TextStyle(color: Colors.white70),
              ),
            ),
            if (_action == 'transferFrom')
              TextField(
                controller: _owner,
                style: const TextStyle(color: Colors.white),
                decoration: const InputDecoration(
                  labelText: 'Token owner address',
                  labelStyle: TextStyle(color: Colors.white70),
                ),
              ),
            if (_action == 'transfer' ||
                _action == 'trx-transfer' ||
                _action == 'transferFrom' ||
                _action == 'mint')
              TextField(
                controller: _recipient,
                style: const TextStyle(color: Colors.white),
                decoration: const InputDecoration(
                  labelText: 'Recipient address',
                  labelStyle: TextStyle(color: Colors.white70),
                ),
              ),
            if (_action == 'approve')
              TextField(
                controller: _spender,
                style: const TextStyle(color: Colors.white),
                decoration: const InputDecoration(
                  labelText: 'Spender address',
                  labelStyle: TextStyle(color: Colors.white70),
                ),
              ),
            TextField(
              controller: _amount,
              keyboardType: TextInputType.number,
              style: const TextStyle(color: Colors.white),
              decoration: InputDecoration(
                labelText: _action == 'trx-transfer'
                    ? 'Amount in SUN (1 TRX = 1,000,000 SUN)'
                    : 'Amount in smallest token units (raw integer)',
                labelStyle: const TextStyle(color: Colors.white70),
              ),
            ),
            const SizedBox(height: 10),
            const Text(
              'Amounts must be positive whole numbers in the smallest units. TRX uses SUN (1 TRX = 1,000,000 SUN). Address checks validate format only, not ownership or checksum. An allowance lets a spender move tokens on your behalf; use the smallest amount needed. Review the full transaction in your wallet before signing.',
              style: TextStyle(color: Colors.white60, height: 1.4),
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _submit,
              child: _busy
                  ? const CircularProgressIndicator()
                  : const Text('Prepare and sign with TronLink'),
            ),
            if (_message != null)
              Padding(
                padding: const EdgeInsets.only(top: 14),
                child: Text(
                  _message!,
                  style: TextStyle(
                    color: _success == true
                        ? Colors.greenAccent
                        : Colors.orangeAccent,
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
