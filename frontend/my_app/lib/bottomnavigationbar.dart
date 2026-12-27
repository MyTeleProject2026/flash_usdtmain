import 'package:flutter/material.dart';
import 'package:my_app/AllowencPage.dart';
import 'package:my_app/homepage.dart';
import 'package:my_app/mintAndBurn.dart';
import 'package:my_app/wallet_backup_screen.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:my_app/transaction_history_screen.dart';
import 'package:my_app/wallet_operation_screen.dart';
import 'package:my_app/vexa_swap_screen.dart';

class HomePage extends StatefulWidget {
  const HomePage({super.key});
  @override State<HomePage> createState() => _HomePageState();
}
class _HomePageState extends State<HomePage> {
  int _selectedIndex = 0;
  late final List<Widget> _screens = [
    HomeScreen(onNavigate: _selectTab, onOpenOperation: _openOperation),
    const SwapScreen(), const AllowancePage(), const WalletBackupScreen(), const TransactionHistoryScreen()
  ];
  static const _items = [
    (Icons.home_outlined, Icons.home_rounded, 'Home'),
    (Icons.grid_view_outlined, Icons.grid_view_rounded, 'Tools'),
    (Icons.shield_outlined, Icons.shield_rounded, 'Allowance'),
    (Icons.account_balance_wallet_outlined, Icons.account_balance_wallet_rounded, 'Backup'),
    (Icons.receipt_long_outlined, Icons.receipt_long_rounded, 'History'),
  ];
  void _openOperation(String action) {
    Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => action == 'vexaswap'
          ? const VexaSwapScreen()
          : WalletOperationScreen(action: action),
    ));
  }
  void _selectTab(int index) {
    if (index < 0 || index >= _screens.length) return;
    setState(() => _selectedIndex = index);
  }
  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: VexaColors.navy,
    extendBody: true,
    body: IndexedStack(index: _selectedIndex, children: _screens),
    bottomNavigationBar: SafeArea(
      top: false,
      child: Container(
        margin: const EdgeInsets.fromLTRB(14, 0, 14, 10),
        padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 5),
        decoration: BoxDecoration(
          color: const Color(0xF20A203B),
          borderRadius: BorderRadius.circular(22),
          border: Border.all(color: const Color(0xFF24547D)),
          boxShadow: [BoxShadow(color: Colors.black.withOpacity(.32), blurRadius: 22, offset: const Offset(0, 8))],
        ),
        child: Row(children: List.generate(_items.length, (i) {
          final active = i == _selectedIndex;
          final item = _items[i];
          return Expanded(child: Semantics(
            button: true,
            selected: active,
            label: '${item.$3} tab',
            child: Tooltip(
              message: item.$3,
              child: InkWell(
                borderRadius: BorderRadius.circular(16),
                onTap: () => _selectTab(i),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  constraints: const BoxConstraints(minHeight: 48),
                  padding: const EdgeInsets.symmetric(vertical: 10),
              decoration: BoxDecoration(
                color: active ? VexaColors.blue.withOpacity(.22) : Colors.transparent,
                borderRadius: BorderRadius.circular(16),
              ),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Icon(active ? item.$2 : item.$1, color: active ? VexaColors.cyan : VexaColors.muted, size: 21),
                const SizedBox(height: 4),
                Text(item.$3, style: TextStyle(color: active ? Colors.white : VexaColors.muted, fontSize: 10, fontWeight: active ? FontWeight.w700 : FontWeight.w500)),
                  ]),
                ),
              ),
            ),
          ));
        })),
      ),
    ),
  );
}
