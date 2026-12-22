import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class TransactionHistoryScreen extends StatefulWidget {
  const TransactionHistoryScreen({super.key});

  @override
  State<TransactionHistoryScreen> createState() => _TransactionHistoryScreenState();
}

class _TransactionHistoryScreenState extends State<TransactionHistoryScreen> {
  bool _loading = false;
  String? _error;
  List<Map<String, dynamic>> _transactions = const [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _refresh());
  }

  Future<void> _refresh() async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final items = await context.read<authprovider>().loadTransactionHistory();
      if (!mounted) return;
      setState(() => _transactions = items);
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Color _statusColor(String status) {
    switch (status.toLowerCase()) {
      case 'confirmed':
        return VexaColors.green;
      case 'failed':
      case 'rejected':
      case 'expired':
        return Colors.redAccent;
      case 'submitted':
        return VexaColors.cyan;
      default:
        return Colors.orangeAccent;
    }
  }

  String _date(Object? value) {
    final parsed = DateTime.tryParse(value?.toString() ?? '');
    if (parsed == null) return 'Date unavailable';
    final local = parsed.toLocal();
    return '${local.year}-${local.month.toString().padLeft(2, '0')}-${local.day.toString().padLeft(2, '0')}  ${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: VexaColors.navy,
        appBar: AppBar(
          title: const Text('Transaction history'),
          backgroundColor: VexaColors.deep,
          elevation: 0,
          leading: const Padding(
            padding: EdgeInsets.all(10),
            child: VexaLogo(size: 30),
          ),
          actions: [
            IconButton(
              tooltip: 'Refresh history',
              onPressed: _loading ? null : _refresh,
              icon: const Icon(Icons.refresh_rounded),
            ),
          ],
        ),
        body: VexaBackground(
          child: RefreshIndicator(
            color: VexaColors.cyan,
            onRefresh: _refresh,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(18, 18, 18, 32),
              children: [
                const VexaPageIntro(
                  icon: Icons.receipt_long_rounded,
                  title: 'Your transactions',
                  subtitle: 'Transaction requests and their latest verified network status.',
                ),
                const SizedBox(height: 12),
                if (_error != null)
                  VexaNotice(
                    message: _error!,
                    icon: Icons.warning_amber_rounded,
                    color: Colors.orangeAccent,
                  ),
                if (_loading && _transactions.isEmpty)
                  const Padding(
                    padding: EdgeInsets.all(28),
                    child: Center(child: CircularProgressIndicator()),
                  ),
                if (!_loading && _transactions.isEmpty && _error == null)
                  const VexaNotice(
                    message: 'No transactions have been prepared for this account yet. Completed network activity will appear after you initiate an operation.',
                    icon: Icons.inbox_outlined,
                  ),
                ..._transactions.map(_transactionCard),
                if (_transactions.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(
                      '${_transactions.length} recent transaction record(s). Refresh to check the latest saved status.',
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: VexaColors.muted, fontSize: 11),
                    ),
                  ),
              ],
            ),
          ),
        ),
      );

  Widget _transactionCard(Map<String, dynamic> item) {
    final status = item['status']?.toString() ?? 'unknown';
    final hash = item['transactionHash']?.toString() ?? '';
    final action = item['action']?.toString() ?? 'transaction';
    final network = item['network']?.toString() ?? 'network unknown';
    return Padding(
      padding: const EdgeInsets.only(bottom: 11),
      child: VexaPanel(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    action.replaceAll('-', ' ').toUpperCase(),
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
                  decoration: BoxDecoration(
                    color: _statusColor(status).withOpacity(.13),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: _statusColor(status).withOpacity(.4)),
                  ),
                  child: Text(
                    status.toUpperCase(),
                    style: TextStyle(
                      color: _statusColor(status),
                      fontSize: 9,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              network.toUpperCase(),
              style: const TextStyle(color: VexaColors.cyan, fontSize: 10, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 7),
            Text(
              hash.isEmpty ? 'Transaction ID pending' : hash,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Colors.white70, fontSize: 10, height: 1.4),
            ),
            if (hash.isNotEmpty)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: hash));
                    if (mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('Transaction ID copied.')),
                      );
                    }
                  },
                  icon: const Icon(Icons.copy_rounded, size: 14),
                  label: const Text('Copy ID'),
                ),
              ),
            const Divider(color: Colors.white12, height: 16),
            Text(
              'Created: ${_date(item['createdAt'])}',
              style: const TextStyle(color: VexaColors.muted, fontSize: 10),
            ),
            if (item['contractAddress'] != null)
              Text(
                'Contract: ${item['contractAddress']}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: VexaColors.muted, fontSize: 10),
              ),
            if (status == 'submitted' || status == 'signing' || status == 'prepared')
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text(
                  'This record is not confirmed yet. A submitted transaction must be checked against the configured TRON network before it can be marked confirmed.',
                  style: TextStyle(color: Colors.orangeAccent, fontSize: 10, height: 1.35),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
