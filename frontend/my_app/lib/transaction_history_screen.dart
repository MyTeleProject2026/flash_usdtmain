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
  bool _verificationEnabled = false;
  String? _error;
  List<Map<String, dynamic>> _transactions = const [];
  final Set<String> _refreshingTxIds = <String>{};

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
      final auth = context.read<authprovider>();
      final policy = await auth.getWalletCapabilities();
      if (!mounted) return;
      if (policy['configurationReady'] != true || policy['historyRead'] != true) {
        setState(() {
          _transactions = const [];
          _verificationEnabled = false;
          _error = policy['configurationReady'] != true
              ? (policy['configurationError'] ?? 'The selected Render network is not ready.').toString()
              : 'Transaction history is disabled by the Render operator.';
        });
        return;
      }
      final items = await auth.loadTransactionHistory();
      var merged = <Map<String, dynamic>>[...items];
      String? accountHistoryWarning;
      final walletAddress = auth.walletAddress;
      if (walletAddress != null && walletAddress.trim().isNotEmpty) {
        try {
          final accountHistory = await auth.loadAccountHistory(walletAddress);
          final warnings = accountHistory['warnings'];
          if (warnings is List && warnings.isNotEmpty) {
            accountHistoryWarning = warnings
                .whereType<Map>()
                .map((item) => item['message']?.toString())
                .whereType<String>()
                .where((message) => message.isNotEmpty)
                .join(' ');
          }
          final onChainItems = _normalizeAccountHistory(accountHistory);
          final byHash = <String, Map<String, dynamic>>{
            for (final item in merged)
              if ((item['transactionHash']?.toString() ?? '').isNotEmpty)
                item['transactionHash'].toString().toLowerCase(): item,
          };
          for (final item in onChainItems) {
            final hash = item['transactionHash']?.toString().toLowerCase() ?? '';
            if (hash.isEmpty) continue;
            final existing = byHash[hash];
            byHash[hash] = existing == null
                ? item
                : {
                    ...existing,
                    ...item,
                    'status': item['status'] == 'confirmed'
                        ? 'confirmed'
                        : existing['status'] ?? item['status'],
                    'blockNumber': item['blockNumber'] ?? existing['blockNumber'],
                  };
          }
          merged = byHash.values.toList()
            ..sort((a, b) {
              final aDate = DateTime.tryParse(a['createdAt']?.toString() ?? '') ??
                  DateTime.fromMillisecondsSinceEpoch(0);
              final bDate = DateTime.tryParse(b['createdAt']?.toString() ?? '') ??
                  DateTime.fromMillisecondsSinceEpoch(0);
              return bDate.compareTo(aDate);
            });
        } catch (error) {
          accountHistoryWarning =
              'On-chain account activity could not be loaded: ${error.toString().replaceFirst('Exception: ', '')}';
        }
      } else {
        accountHistoryWarning =
            'Import or restore your wallet to include its on-chain account activity.';
      }
      if (!mounted) return;
      setState(() {
        _transactions = merged;
        _verificationEnabled = policy['transactionVerify'] == true;
        _error = accountHistoryWarning;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  List<Map<String, dynamic>> _normalizeAccountHistory(
    Map<String, dynamic> response,
  ) {
    final network = response['network']?.toString() ?? 'TRON';
    final records = <Map<String, dynamic>>[];

    String timestamp(Object? value) {
      if (value is num) {
        return DateTime.fromMillisecondsSinceEpoch(value.toInt()).toIso8601String();
      }
      final parsed = DateTime.tryParse(value?.toString() ?? '');
      return parsed?.toIso8601String() ?? '';
    }

    String formatUnits(Object? rawValue, Object? decimalValue) {
      final raw = BigInt.tryParse(rawValue?.toString() ?? '');
      final decimals = int.tryParse(decimalValue?.toString() ?? '') ?? 0;
      if (raw == null || decimals < 0 || decimals > 30) return '';
      final scale = BigInt.from(10).pow(decimals);
      final whole = raw ~/ scale;
      final fraction = (raw % scale).toString().padLeft(decimals, '0')
        .replaceFirst(RegExp(r'0+
    final hash = item['transactionHash']?.toString() ?? '';
    if (hash.isEmpty || _refreshingTxIds.contains(hash)) return;
    if (!_verificationEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('On-chain verification is not available under the current network capability settings. Refresh permissions and try again.')),
      );
      return;
    }
    setState(() => _refreshingTxIds.add(hash));
    try {
      final verified = await context
          .read<authprovider>()
          .refreshTransactionStatus(hash);
      if (!mounted) return;
      setState(() {
        final index = _transactions.indexWhere(
          (entry) => entry['transactionHash']?.toString() == hash,
        );
        if (index >= 0) {
          _transactions[index] = {
            ..._transactions[index],
            'status': verified['status'] ?? _transactions[index]['status'],
            'network': verified['network'] ?? _transactions[index]['network'],
            'blockNumber': verified['blockNumber'],
            'confirmed': verified['confirmed'] == true,
            'finality': verified['finality'],
          };
        }
      });
      final status = verified['status']?.toString() ?? 'pending';
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Transaction status: ${status.toUpperCase()}')),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error.toString().replaceFirst('Exception: ', '')),
          backgroundColor: Colors.redAccent,
        ),
      );
    } finally {
      if (mounted) setState(() => _refreshingTxIds.remove(hash));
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
                  subtitle: 'Your VexaWallet requests and confirmed TRON account activity.',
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
                    message: 'No transaction records or confirmed on-chain activity were found for this wallet.',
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
    final refreshing = _refreshingTxIds.contains(hash);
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
            if (hash.isNotEmpty && item['source'] != 'on-chain')
              Wrap(
                spacing: 8,
                children: [
                  TextButton.icon(
                    onPressed: refreshing ? null : () => _refreshTransaction(item),
                    icon: refreshing
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.verified_outlined, size: 15),
                    label: Text(refreshing ? 'Checking network…' : 'Verify on-chain status'),
                  ),
                  TextButton.icon(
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
                ],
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
            if (item['amountLabel'] != null)
              Text(
                'Amount: ${item['amountLabel']}',
                style: const TextStyle(color: Colors.white70, fontSize: 10),
              ),
            if (item['fromAddress'] != null || item['toAddress'] != null)
              Text(
                'From: ${item['fromAddress'] ?? '—'}  To: ${item['toAddress'] ?? '—'}',
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: VexaColors.muted, fontSize: 9),
              ),
            if (item['blockNumber'] != null)
              Text(
                'Solidified block: ${item['blockNumber']}',
                style: const TextStyle(color: VexaColors.green, fontSize: 10),
              ),
            if (status == 'submitted' || status == 'signing' || status == 'prepared' || status == 'pending')
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text(
                  'Not confirmed yet. Verify again after the transaction is included in a solidified TRON block.',
                  style: TextStyle(color: Colors.orangeAccent, fontSize: 10, height: 1.35),
                ),
              ),
          ],
        ),
      ),
    );
  }
}), '');
      return fraction.isEmpty ? whole.toString() : '$whole.$fraction';
    }

    final nativeRows = response['transactions'];
    if (nativeRows is List) {
      for (final value in nativeRows.whereType<Map>()) {
        final row = Map<String, dynamic>.from(value);
        final hash = (row['txID'] ?? row['transaction_id'])?.toString() ?? '';
        if (hash.isEmpty) continue;
        final rawData = row['raw_data'];
        final contracts = rawData is Map ? rawData['contract'] : null;
        final firstContract = contracts is List && contracts.isNotEmpty
            ? contracts.first
            : null;
        final contract = firstContract is Map ? firstContract : const {};
        final contractType = contract['type']?.toString() ?? 'TRON transaction';
        final ret = row['ret'];
        final result = ret is List && ret.isNotEmpty && ret.first is Map
            ? (ret.first as Map)['contractRet']?.toString()
            : null;
        final status = result == null || result.toUpperCase() == 'SUCCESS'
            ? 'confirmed'
            : 'failed';
        final blockNumber = row['blockNumber'] ?? row['block_number'];
        records.add({
          'transactionHash': hash,
          'action': contractType == 'TransferContract'
              ? 'TRX transfer'
              : contractType == 'TriggerSmartContract'
                  ? 'TRON contract call'
                  : contractType,
          'status': status,
          'network': network,
          'createdAt': timestamp(row['block_timestamp'] ?? row['timestamp']),
          'blockNumber': blockNumber,
          'source': 'on-chain',
          'confirmed': status == 'confirmed',
        });
      }
    }

    final tokenRows = response['tokenTransactions'];
    if (tokenRows is List) {
      for (final value in tokenRows.whereType<Map>()) {
        final row = Map<String, dynamic>.from(value);
        final hash = (row['transaction_id'] ?? row['txID'])?.toString() ?? '';
        if (hash.isEmpty) continue;
        final tokenInfo = row['token_info'] is Map
            ? Map<String, dynamic>.from(row['token_info'] as Map)
            : <String, dynamic>{};
        final amount = formatUnits(row['value'], tokenInfo['decimals']);
        final symbol = tokenInfo['symbol']?.toString() ?? 'TOKEN';
        records.add({
          'transactionHash': hash,
          'action': 'TRC-20 transfer',
          'status': 'confirmed',
          'network': network,
          'createdAt': timestamp(row['block_timestamp'] ?? row['timestamp']),
          'contractAddress': tokenInfo['address'] ?? row['contract_address'],
          'amountLabel': amount.isEmpty ? null : '$amount $symbol',
          'fromAddress': row['from'],
          'toAddress': row['to'],
          'source': 'on-chain',
          'confirmed': true,
        });
      }
    }
    return records;
  }

  Future<void> _refreshTransaction(Map<String, dynamic> item) async {
    final hash = item['transactionHash']?.toString() ?? '';
    if (hash.isEmpty || _refreshingTxIds.contains(hash)) return;
    if (!_verificationEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('On-chain verification is not available under the current network capability settings. Refresh permissions and try again.')),
      );
      return;
    }
    setState(() => _refreshingTxIds.add(hash));
    try {
      final verified = await context
          .read<authprovider>()
          .refreshTransactionStatus(hash);
      if (!mounted) return;
      setState(() {
        final index = _transactions.indexWhere(
          (entry) => entry['transactionHash']?.toString() == hash,
        );
        if (index >= 0) {
          _transactions[index] = {
            ..._transactions[index],
            'status': verified['status'] ?? _transactions[index]['status'],
            'network': verified['network'] ?? _transactions[index]['network'],
            'blockNumber': verified['blockNumber'],
            'confirmed': verified['confirmed'] == true,
            'finality': verified['finality'],
          };
        }
      });
      final status = verified['status']?.toString() ?? 'pending';
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Transaction status: ${status.toUpperCase()}')),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error.toString().replaceFirst('Exception: ', '')),
          backgroundColor: Colors.redAccent,
        ),
      );
    } finally {
      if (mounted) setState(() => _refreshingTxIds.remove(hash));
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
    final refreshing = _refreshingTxIds.contains(hash);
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
              Wrap(
                spacing: 8,
                children: [
                  TextButton.icon(
                    onPressed: refreshing ? null : () => _refreshTransaction(item),
                    icon: refreshing
                        ? const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.verified_outlined, size: 15),
                    label: Text(refreshing ? 'Checking network…' : 'Verify on-chain status'),
                  ),
                  TextButton.icon(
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
                ],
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
            if (item['blockNumber'] != null)
              Text(
                'Solidified block: ${item['blockNumber']}',
                style: const TextStyle(color: VexaColors.green, fontSize: 10),
              ),
            if (status == 'submitted' || status == 'signing' || status == 'prepared' || status == 'pending')
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text(
                  'Not confirmed yet. Verify again after the transaction is included in a solidified TRON block.',
                  style: TextStyle(color: Colors.orangeAccent, fontSize: 10, height: 1.35),
                ),
              ),
          ],
        ),
      ),
    );
  }
}