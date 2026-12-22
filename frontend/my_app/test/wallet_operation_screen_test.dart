import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/wallet_operation_screen.dart';
import 'package:provider/provider.dart';

void main() {
  const actions = <String, String>{
    'mint': 'Mint tokens',
    'burn': 'Burn tokens',
    'transfer': 'Transfer tokens',
    'transferFrom': 'Transfer from',
    'approve': 'Approve spender',
    'send': 'Send tokens',
    'withdraw': 'Withdraw TRX',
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
      expect(find.text('Prepare and approve in wallet'), findsOneWidget);
      expect(find.text('Connected signer:'), findsNothing);
    });
  }

  testWidgets('operation form keeps signing wallet review visible', (tester) async {
    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => authprovider(),
        child: const MaterialApp(home: WalletOperationScreen(action: 'transfer')),
      ),
    );
    expect(find.textContaining('CONNECTED SIGNER'), findsOneWidget);
    expect(find.textContaining('real contract call'), findsOneWidget);
    expect(find.byType(TextField), findsNWidgets(3));
  });
}
