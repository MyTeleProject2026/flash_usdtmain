import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class DemoCreditScreen extends StatefulWidget {
  const DemoCreditScreen({super.key});

  @override
  State<DemoCreditScreen> createState() => _DemoCreditScreenState();
}

class _DemoCreditScreenState extends State<DemoCreditScreen> {
  final _amount = TextEditingController();
  final _label = TextEditingController(text: 'Sandbox UI testing');
  Map<String, dynamic>? _data;
  String? _asset;
  String? _error;
  bool _loading = false;
  bool _creating = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _refresh());
  }

  @override
  void dispose() {
    _amount.dispose();
    _label.dispose();
    super.dispose();
  }

  List<Map<String, dynamic>> get _balances =>
      (_data?['balances'] as List? ?? const [])
          .whereType<Map>()
          .map((item) => Map<String, dynamic>.from(item))
          .toList(growable: false);

  Future<void> _refresh() async {
    setState(() { _loading = true; _error = null; });
    try {
      final result = await context.read<authprovider>().getDemoCredits();
      if (!mounted) return;
      final balances = (result['balances'] as List? ?? const [])
          .whereType<Map>()
          .map((item) => Map<String, dynamic>.from(item))
          .toList();
      setState(() {
        _data = result;
        if (_asset == null || !balances.any((item) => item['asset']?.toString() == _asset)) {
          _asset = balances.isEmpty ? null : balances.first['asset']?.toString();
        }
      });
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _create() async {
    final asset = _asset;
    final amount = _amount.text.trim();
    if (asset == null) {
      setState(() => _error = 'No demo assets are configured for this testnet profile.');
      return;
    }
    if (!RegExp(r'^\d+(?:\.\d+)?$').hasMatch(amount)) {
      setState(() => _error = 'Enter a valid amount greater than zero.');
      return;
    }
    setState(() { _creating = true; _error = null; });
    try {
      final result = await context.read<authprovider>().createDemoCredit(
        asset: asset, amount: amount, label: _label.text,
      );
      if (!mounted) return;
      _amount.clear();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(result['created'] == true ? 'Demo credit created.' : 'Existing demo credit returned (idempotent replay).'),
      ));
      await _refresh();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _creating = false);
    }
  }

  Widget _balanceCard(Map<String, dynamic> item) {
    final asset = item['asset']?.toString() ?? 'DEMO';
    final amount = item['amount']?.toString() ?? '0';
    final price = item['marketPriceUsd']?.toString();
    final value = item['indicativeUsdValue']?.toString();
    final priceLine = price == null ? (item['priceUnavailableReason']?.toString() ?? 'Market quote unavailable') : '\$$price per unit';
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.science_outlined, color: VexaColors.cyan),
          const SizedBox(width: 8),
          Expanded(child: Text(asset, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700))),
          const VexaStatusBadge(label: 'DEMO ONLY', icon: Icons.lock_outline_rounded, color: Colors.orangeAccent),
        ]),
        const SizedBox(height: 12),
        Text(amount, style: const TextStyle(color: Colors.white, fontSize: 25, fontWeight: FontWeight.w800)),
        Text(value == null ? 'Indicative USD value unavailable' : 'Indicative value: $value',
          style: const TextStyle(color: VexaColors.cyan, fontSize: 12, fontWeight: FontWeight.w600)),
        const SizedBox(height: 5),
        Text(priceLine, style: const TextStyle(color: VexaColors.muted, fontSize: 11)),
        const SizedBox(height: 9),
        const Text('Not on-chain • Not spendable • Not redeemable',
          style: TextStyle(color: Colors.orangeAccent, fontSize: 10, fontWeight: FontWeight.w700)),
      ])),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: VexaColors.navy,
    appBar: AppBar(
      title: const Text('Testnet demo credits'),
      backgroundColor: VexaColors.deep,
      elevation: 0,
      actions: [IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded))],
    ),
    body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18, 18, 18, 32), children: [
      const VexaPageIntro(
        icon: Icons.science_outlined,
        title: 'Sandbox credit lab',
        subtitle: 'Create application-only demo balances to test the wallet interface and market-price display.',
      ),
      const VexaNotice(
        message: 'These credits are simulated ledger entries. They are not TRON testnet tokens, deposits, actual USDT, redeemable assets or spendable money. They cannot fund or authorize blockchain transactions.',
        icon: Icons.warning_amber_rounded,
        color: Colors.orangeAccent,
      ),
      const SizedBox(height: 16),
      if (_loading && _data == null)
        const Center(child: Padding(padding: EdgeInsets.all(24), child: CircularProgressIndicator()))
      else if (_error != null && _data == null)
        VexaNotice(message: _error!, color: Colors.orangeAccent)
      else ...[
        const VexaSectionTitle('Demo balances', subtitle: 'Reference market quotes are fetched separately from the simulated credit ledger.'),
        if (_balances.isEmpty)
          const VexaNotice(message: 'No demo assets are configured. Enable demo credits on the selected testnet profile in Render.', color: VexaColors.muted)
        else ..._balances.map(_balanceCard),
        const SizedBox(height: 8),
        const VexaSectionTitle('Create demo credit', subtitle: 'Each grant is stored in the sandbox ledger, not on the blockchain.'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          DropdownButtonFormField<String>(
            value: _asset,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(labelText: 'Demo asset'),
            items: _balances.map((item) {
              final symbol = item['asset']?.toString() ?? '';
              return DropdownMenuItem(value: symbol, child: Text(symbol));
            }).toList(),
            onChanged: _creating ? null : (value) => setState(() => _asset = value),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _amount,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(labelText: 'Credit amount', hintText: 'e.g. 100.50'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _label,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(labelText: 'Purpose / label'),
          ),
          const SizedBox(height: 14),
          SizedBox(width: double.infinity, child: FilledButton.icon(
            onPressed: _creating || _balances.isEmpty ? null : _create,
            icon: _creating ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.add_circle_outline),
            label: Text(_creating ? 'Creating…' : 'Create sandbox credit'),
          )),
        ])),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: VexaNotice(message: _error!, color: Colors.orangeAccent)),
        const SizedBox(height: 18),
        const VexaSectionTitle('Recent demo-credit activity'),
        ...((_data?['entries'] as List? ?? const []).whereType<Map>().map((entry) => Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: VexaPanel(padding: const EdgeInsets.all(12), child: Row(children: [
            const Icon(Icons.add_circle_outline, color: VexaColors.cyan, size: 19),
            const SizedBox(width: 10),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(entry['asset']?.toString() ?? 'DEMO', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700)),
              Text(entry['label']?.toString() ?? 'Sandbox demo credit', style: const TextStyle(color: VexaColors.muted, fontSize: 11)),
            ])),
            Text('+ ${entry['amount'] ?? '0'}', style: const TextStyle(color: VexaColors.green, fontWeight: FontWeight.w700)),
          ])),
        ))),
      ],
    ])),
  );
}
).hasMatch(amount) || double.tryParse(amount) == null || double.parse(amount) <= 0) {
      setState(() => _error = 'Enter a valid amount greater than zero.');
      return;
    }
    setState(() { _creating = true; _error = null; });
    try {
      final result = await context.read<authprovider>().createDemoCredit(
        asset: asset, amount: amount, label: _label.text,
      );
      if (!mounted) return;
      _amount.clear();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(result['created'] == true ? 'Demo credit created.' : 'Existing demo credit returned (idempotent replay).'),
      ));
      await _refresh();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _creating = false);
    }
  }

  Widget _balanceCard(Map<String, dynamic> item) {
    final asset = item['asset']?.toString() ?? 'DEMO';
    final amount = item['amount']?.toString() ?? '0';
    final price = item['marketPriceUsd']?.toString();
    final value = item['indicativeUsdValue']?.toString();
    final priceLine = price == null ? (item['priceUnavailableReason']?.toString() ?? 'Market quote unavailable') : '$$price per unit';
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Icon(Icons.science_outlined, color: VexaColors.cyan),
          const SizedBox(width: 8),
          Expanded(child: Text(asset, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700))),
          const VexaStatusBadge(label: 'DEMO ONLY', icon: Icons.lock_outline_rounded, color: Colors.orangeAccent),
        ]),
        const SizedBox(height: 12),
        Text(amount, style: const TextStyle(color: Colors.white, fontSize: 25, fontWeight: FontWeight.w800)),
        Text(value == null ? 'Indicative USD value unavailable' : 'Indicative value: $value',
          style: const TextStyle(color: VexaColors.cyan, fontSize: 12, fontWeight: FontWeight.w600)),
        const SizedBox(height: 5),
        Text(priceLine, style: const TextStyle(color: VexaColors.muted, fontSize: 11)),
        const SizedBox(height: 9),
        const Text('Not on-chain • Not spendable • Not redeemable',
          style: TextStyle(color: Colors.orangeAccent, fontSize: 10, fontWeight: FontWeight.w700)),
      ])),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: VexaColors.navy,
    appBar: AppBar(
      title: const Text('Testnet demo credits'),
      backgroundColor: VexaColors.deep,
      elevation: 0,
      actions: [IconButton(onPressed: _loading ? null : _refresh, icon: const Icon(Icons.refresh_rounded))],
    ),
    body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18, 18, 18, 32), children: [
      const VexaPageIntro(
        icon: Icons.science_outlined,
        title: 'Sandbox credit lab',
        subtitle: 'Create application-only demo balances to test the wallet interface and market-price display.',
      ),
      const VexaNotice(
        message: 'These credits are simulated ledger entries. They are not TRON testnet tokens, deposits, actual USDT, redeemable assets or spendable money. They cannot fund or authorize blockchain transactions.',
        icon: Icons.warning_amber_rounded,
        color: Colors.orangeAccent,
      ),
      const SizedBox(height: 16),
      if (_loading && _data == null)
        const Center(child: Padding(padding: EdgeInsets.all(24), child: CircularProgressIndicator()))
      else if (_error != null && _data == null)
        VexaNotice(message: _error!, color: Colors.orangeAccent)
      else ...[
        const VexaSectionTitle('Demo balances', subtitle: 'Reference market quotes are fetched separately from the simulated credit ledger.'),
        if (_balances.isEmpty)
          const VexaNotice(message: 'No demo assets are configured. Enable demo credits on the selected testnet profile in Render.', color: VexaColors.muted)
        else ..._balances.map(_balanceCard),
        const SizedBox(height: 8),
        const VexaSectionTitle('Create demo credit', subtitle: 'Each grant is stored in the sandbox ledger, not on the blockchain.'),
        VexaPanel(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          DropdownButtonFormField<String>(
            value: _asset,
            dropdownColor: VexaColors.panel,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(labelText: 'Demo asset'),
            items: _balances.map((item) {
              final symbol = item['asset']?.toString() ?? '';
              return DropdownMenuItem(value: symbol, child: Text(symbol));
            }).toList(),
            onChanged: _creating ? null : (value) => setState(() => _asset = value),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _amount,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(labelText: 'Credit amount', hintText: 'e.g. 100.50'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _label,
            style: const TextStyle(color: Colors.white),
            decoration: const InputDecoration(labelText: 'Purpose / label'),
          ),
          const SizedBox(height: 14),
          SizedBox(width: double.infinity, child: FilledButton.icon(
            onPressed: _creating || _balances.isEmpty ? null : _create,
            icon: _creating ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.add_circle_outline),
            label: Text(_creating ? 'Creating…' : 'Create sandbox credit'),
          )),
        ])),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: VexaNotice(message: _error!, color: Colors.orangeAccent)),
        const SizedBox(height: 18),
        const VexaSectionTitle('Recent demo-credit activity'),
        ...((_data?['entries'] as List? ?? const []).whereType<Map>().map((entry) => Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: VexaPanel(padding: const EdgeInsets.all(12), child: Row(children: [
            const Icon(Icons.add_circle_outline, color: VexaColors.cyan, size: 19),
            const SizedBox(width: 10),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(entry['asset']?.toString() ?? 'DEMO', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700)),
              Text(entry['label']?.toString() ?? 'Sandbox demo credit', style: const TextStyle(color: VexaColors.muted, fontSize: 11)),
            ])),
            Text('+ ${entry['amount'] ?? '0'}', style: const TextStyle(color: VexaColors.green, fontWeight: FontWeight.w700)),
          ])),
        ))),
      ],
    ])),
  );
}
