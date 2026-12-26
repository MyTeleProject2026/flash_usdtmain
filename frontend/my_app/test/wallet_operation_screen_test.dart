import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/wallet_operation_screen.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:provider/provider.dart';

class _CapabilitiesAuthProvider extends authprovider {
  _CapabilitiesAuthProvider(this.capabilities);

  final Map<String, dynamic> capabilities;

  @override
  Future<Map<String, dynamic>> getWalletCapabilities() async => capabilities;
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
    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => authprovider(),
        child: const MaterialApp(home: WalletOperationScreen(action: 'transfer')),
      ),
    );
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
      await tester.tap(find.text(entry.key).first);
      await tester.pumpAndSettle();
      expect(find.text(entry.value), findsWidgets, reason: entry.key);
      expect(find.text('Prepare and sign locally'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
    }
  });

}
