import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/wallet_operation_screen.dart';
import 'package:my_app/transaction_history_screen.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class _CapabilitiesAuthProvider extends authprovider {
  _CapabilitiesAuthProvider(this.capabilities);

  final Map<String, dynamic> capabilities;

  @override
  Future<Map<String, dynamic>> getWalletCapabilities() async => capabilities;
}

class _HistoryAuthProvider extends authprovider {
  @override
  String? get walletAddress => 'T111111111111111111111111111111111';

  @override
  Future<Map<String, dynamic>> getWalletCapabilities() async => {
        'configurationReady': true,
        'historyRead': true,
        'transactionVerify': true,
      };

  @override
  Future<List<Map<String, dynamic>>> loadTransactionHistory({int limit = 50}) async => [];

  @override
  Future<Map<String, dynamic>> loadAccountHistory(
    String address, {
    int limit = 50,
  }) async => {
        'network': 'nile',
        'transactions': [],
        'tokenTransactions': [
          {
            'transaction_id': List.filled(64, 'a').join(),
            'block_timestamp': 1798300000000,
            'token_info': {
              'address': 'T222222222222222222222222222222222',
              'symbol': 'USDT',
              'decimals': 6,
            },
            'value': '1250000',
            'from': 'T333333333333333333333333333333333',
            'to': 'T444444444444444444444444444444444',
          },
        ],
      };
}

void main() {
  const actions = <String, String>{
    'mint': 'Mint tokens',
    'trx-transfer': 'Send TRX',
    'burn': 'Burn tokens',
    'transfer': 'Transfer tokens',
    'transferFrom': 'Transfer from',
    'approve': 'Approve spender',
    'send': 'Send tokens',
    'withdraw': 'Withdraw TRC-20 tokens',
  };

  for (final entry in actions.entries) {
    testWidgets('${entry.key} opens its own operation screen', (tester) async {
      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => authprovider(),
          child: MaterialApp(
            home: WalletOperationScreen(action: entry.key),
          ),
        ),
      );
      expect(find.text(entry.value), findsWidgets);
      expect(find.byType(TextField), findsWidgets);
    });
  }

  testWidgets('operation form keeps signing wallet review visible', (tester) async {
    tester.view.physicalSize = const Size(1200, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => authprovider(),
        child: const MaterialApp(home: WalletOperationScreen(action: 'transfer')),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(SelectableText), findsOneWidget);
    expect(find.byType(VexaNotice), findsWidgets);
    expect(find.byType(TextField), findsNWidgets(3));
  });

  testWidgets('wallet operations hub displays actionable network configuration errors', (tester) async {
    const message = 'SWIFTNODES_API_KEY is missing in Render. Add the provider key before using the configured SwiftNodes TRON RPC endpoint.';
    final provider = _CapabilitiesAuthProvider({
      'configurationReady': false,
      'configurationError': message,
      'writes': false,
    });
    await tester.pumpWidget(
      ChangeNotifierProvider<authprovider>.value(
        value: provider,
        child: const MaterialApp(home: WalletOperationHub()),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.text(message), findsOneWidget);
    expect(find.text('Transaction writing is disabled by the operator. Enabled read features remain available.'), findsNothing);
  });
  testWidgets('wallet operations explain when TRC-20 writes need a fee limit', (tester) async {
    const reason = 'TRON_FEE_LIMIT must be configured in Render before preparing TRC-20 write transactions';
    final provider = _CapabilitiesAuthProvider({
      'configurationReady': true,
      'writes': true,
      'nativeWrite': true,
      'trxTransfer': true,
      'tokenWrite': false,
      'tokenWriteReason': reason,
      'transfer': false,
      'tokenWithdraw': false,
      'transferFrom': false,
      'approve': false,
      'mint': false,
      'burn': false,
    });
    await tester.pumpWidget(
      ChangeNotifierProvider<authprovider>.value(
        value: provider,
        child: const MaterialApp(home: WalletOperationHub()),
      ),
    );
    await tester.pump();
    await tester.pump();
    expect(find.textContaining(reason), findsWidgets);
  });

  testWidgets('all wallet operation screens remain navigable when backend policy is unavailable', (tester) async {
    final provider = _CapabilitiesAuthProvider({
      'configurationReady': false,
      'configurationError': 'Network configuration is unavailable.',
      'writes': false,
    });
    await tester.pumpWidget(
      ChangeNotifierProvider<authprovider>.value(
        value: provider,
        child: const MaterialApp(home: WalletOperationHub()),
      ),
    );
    await tester.pump();
    await tester.pump();

    const hubActions = <String, String>{
      'Send': 'Send tokens',
      'Send TRX': 'Send TRX',
      'Transfer': 'Transfer tokens',
      'Transfer from': 'Transfer from',
      'Mint': 'Mint tokens',
      'Burn': 'Burn tokens',
      'Approve': 'Approve spender',
      'Withdraw': 'Withdraw TRC-20 tokens',
    };
    for (final entry in hubActions.entries) {
      final actionFinder = find.text(entry.key).first;
      await tester.ensureVisible(actionFinder);
      await tester.pumpAndSettle();
      await tester.tap(actionFinder);
      await tester.pumpAndSettle();
      expect(find.text(entry.value), findsWidgets, reason: entry.key);
      await tester.tap(find.byIcon(Icons.arrow_back).first);
      await tester.pumpAndSettle();
      await tester.pumpAndSettle();
    }
  });

  testWidgets('transaction history includes confirmed on-chain token activity', (tester) async {
    await tester.pumpWidget(
      ChangeNotifierProvider<authprovider>.value(
        value: _HistoryAuthProvider(),
        child: const MaterialApp(home: TransactionHistoryScreen()),
      ),
    );
    await tester.pump();
    await tester.pumpAndSettle();

    expect(find.text('TRC-20 TRANSFER'), findsOneWidget);
    expect(find.text('Amount: 1.25 USDT'), findsOneWidget);
    expect(find.textContaining('T333333333333333333333333333333333'), findsOneWidget);
  });


}
