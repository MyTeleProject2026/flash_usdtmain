import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/main.dart';
import 'package:flutter/material.dart';

void main() {
  testWidgets('login screen renders', (WidgetTester tester) async {
    await tester.pumpWidget(const MyApp());
    expect(find.text('MTP Test Wallet'), findsOneWidget);
    expect(find.text('Login'), findsOneWidget);
    expect(find.text('Create an account'), findsOneWidget);
  });
}
