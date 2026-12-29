import 'package:flutter/material.dart';
import 'package:my_app/AllowencPage.dart';
import 'package:my_app/homepage.dart';
import 'package:my_app/mintAndBurn.dart';
import 'package:my_app/wallet_backup_screen.dart';
import 'package:my_app/vexa_ui.dart';
import 'package:my_app/transaction_history_screen.dart';
import 'package:my_app/wallet_operation_screen.dart';

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  static const double _wideLayoutBreakpoint = 760;
  int _selectedIndex = 0;

  late final List<Widget> _screens = [
    HomeScreen(onNavigate: _selectTab, onOpenOperation: _openOperation),
    const SwapScreen(),
    const AllowancePage(),
    const WalletBackupScreen(),
    const TransactionHistoryScreen(),
  ];

  static const _items = [
    (Icons.home_outlined, Icons.home_rounded, 'Home'),
    (Icons.grid_view_outlined, Icons.grid_view_rounded, 'Tools'),
    (Icons.shield_outlined, Icons.shield_rounded, 'Allowance'),
    (Icons.account_balance_wallet_outlined, Icons.account_balance_wallet_rounded, 'Backup'),
    (Icons.receipt_long_outlined, Icons.receipt_long_rounded, 'History'),
  ];

  void _openOperation(String action) {
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => WalletOperationScreen(action: action)),
    );
  }

  void _selectTab(int index) {
    if (index < 0 || index >= _screens.length || index == _selectedIndex) {
      return;
    }
    setState(() => _selectedIndex = index);
  }

  Widget _buildScreenStack({required bool constrainContent}) {
    final screens = constrainContent
        ? _screens
            .map((screen) => Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 1180),
                    child: screen,
                  ),
                ))
            .toList(growable: false)
        : _screens;
    return IndexedStack(index: _selectedIndex, children: screens);
  }

  Widget _buildMobileNavigation() => SafeArea(
        top: false,
        child: Container(
          margin: const EdgeInsets.fromLTRB(12, 0, 12, 9),
          padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 5),
          decoration: BoxDecoration(
            color: const Color(0xF20A203B),
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: VexaColors.border.withOpacity(.9)),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withOpacity(.34),
                blurRadius: 24,
                offset: const Offset(0, 8),
              ),
            ],
          ),
          child: Row(
            children: List.generate(_items.length, (index) {
              final item = _items[index];
              final active = index == _selectedIndex;
              return Expanded(
                child: Semantics(
                  button: true,
                  selected: active,
                  label: '${item.$3} tab',
                  child: Tooltip(
                    message: item.$3,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(15),
                      onTap: () => _selectTab(index),
                      child: AnimatedContainer(
                        duration: const Duration(milliseconds: 190),
                        curve: Curves.easeOutCubic,
                        constraints: const BoxConstraints(minHeight: 48),
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        decoration: BoxDecoration(
                          color: active
                              ? VexaColors.blue.withOpacity(.22)
                              : Colors.transparent,
                          borderRadius: BorderRadius.circular(15),
                          border: active
                              ? Border.all(color: VexaColors.cyan.withOpacity(.18))
                              : null,
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              active ? item.$2 : item.$1,
                              color: active ? VexaColors.cyan : VexaColors.muted,
                              size: 21,
                            ),
                            const SizedBox(height: 4),
                            Text(
                              item.$3,
                              maxLines: 1,
                              overflow: TextOverflow.fade,
                              softWrap: false,
                              style: TextStyle(
                                color: active ? Colors.white : VexaColors.muted,
                                fontSize: 10,
                                fontWeight:
                                    active ? FontWeight.w700 : FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              );
            }),
          ),
        ),
      );

  Widget _buildWideNavigation() => Container(
        width: 218,
        margin: const EdgeInsets.fromLTRB(14, 14, 0, 14),
        padding: const EdgeInsets.fromLTRB(12, 18, 12, 14),
        decoration: BoxDecoration(
          color: const Color(0xF20A203B),
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: VexaColors.border.withOpacity(.8)),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withOpacity(.22),
              blurRadius: 22,
              offset: const Offset(0, 8),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(8, 2, 8, 24),
              child: Row(
                children: [
                  VexaLogo(size: 40),
                  SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'VexaWallet',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        SizedBox(height: 2),
                        Text(
                          'WALLET WORKSPACE',
                          style: TextStyle(
                            color: VexaColors.muted,
                            fontSize: 8,
                            letterSpacing: 1.1,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Padding(
              padding: EdgeInsets.fromLTRB(10, 0, 10, 10),
              child: Text(
                'WORKSPACE',
                style: TextStyle(
                  color: VexaColors.muted,
                  fontSize: 9,
                  letterSpacing: 1.4,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            ...List.generate(_items.length, (index) {
              final item = _items[index];
              final active = index == _selectedIndex;
              return Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Semantics(
                  button: true,
                  selected: active,
                  label: '${item.$3} tab',
                  child: Material(
                    color: active
                        ? VexaColors.blue.withOpacity(.2)
                        : Colors.transparent,
                    borderRadius: BorderRadius.circular(14),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(14),
                      onTap: () => _selectTab(index),
                      child: AnimatedContainer(
                        duration: const Duration(milliseconds: 180),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 13,
                        ),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(
                            color: active
                                ? VexaColors.cyan.withOpacity(.28)
                                : Colors.transparent,
                          ),
                        ),
                        child: Row(
                          children: [
                            Icon(
                              active ? item.$2 : item.$1,
                              size: 20,
                              color:
                                  active ? VexaColors.cyan : VexaColors.muted,
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Text(
                                item.$3,
                                style: TextStyle(
                                  color: active
                                      ? Colors.white
                                      : VexaColors.muted,
                                  fontSize: 13,
                                  fontWeight: active
                                      ? FontWeight.w700
                                      : FontWeight.w500,
                                ),
                              ),
                            ),
                            if (active)
                              const Icon(
                                Icons.chevron_right_rounded,
                                color: VexaColors.cyan,
                                size: 18,
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              );
            }),
            const Spacer(),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: VexaColors.panel.withOpacity(.8),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: VexaColors.border.withOpacity(.7)),
              ),
              child: const Row(
                children: [
                  Icon(Icons.shield_outlined, color: VexaColors.cyan, size: 17),
                  SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Your keys stay on your device',
                      style: TextStyle(
                        color: VexaColors.muted,
                        fontSize: 10,
                        height: 1.35,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: VexaColors.navy,
        extendBody: true,
        body: LayoutBuilder(
          builder: (context, constraints) {
            final wide = constraints.maxWidth >= _wideLayoutBreakpoint;
            if (!wide) {
              return _buildScreenStack(constrainContent: false);
            }
            return Row(
              children: [
                _buildWideNavigation(),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(24),
                      child: _buildScreenStack(constrainContent: true),
                    ),
                  ),
                ),
              ],
            );
          },
        ),
        bottomNavigationBar: LayoutBuilder(
          builder: (context, constraints) {
            return MediaQuery.of(context).size.width < _wideLayoutBreakpoint
                ? _buildMobileNavigation()
                : const SizedBox.shrink();
          },
        ),
      );
}
