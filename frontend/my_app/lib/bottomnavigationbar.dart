import 'package:flutter/material.dart';
import 'package:iconsax/iconsax.dart';
import 'package:my_app/AllowencPage.dart';
import 'package:my_app/homepage.dart';
import 'package:my_app/mintAndBurn.dart';
import 'package:my_app/wallet_backup_screen.dart';

class HomePage extends StatefulWidget {
  const HomePage({super.key});
  @override State<HomePage> createState()=>_HomePageState();
}
class _HomePageState extends State<HomePage> {
  int _selectedIndex=0;
  late final List<Widget> _screens=[const HomeScreen(),const SwapScreen(),const AllowancePage(),const WalletBackupScreen()];
  @override Widget build(BuildContext context)=>Scaffold(
    body:_screens[_selectedIndex],
    bottomNavigationBar:BottomNavigationBar(
      backgroundColor:const Color(0xFF0A2038),
      currentIndex:_selectedIndex,
      unselectedItemColor:Colors.white,
      selectedItemColor:const Color(0xFF35D7FF),
      onTap:(index)=>setState(()=>_selectedIndex=index),
      items:const [
        BottomNavigationBarItem(icon:Icon(Iconsax.home),label:'Home'),
        BottomNavigationBarItem(icon:Icon(Iconsax.send_1),label:'Test Token'),
        BottomNavigationBarItem(icon:Icon(Iconsax.money),label:'Allowance'),
        BottomNavigationBarItem(icon:Icon(Icons.shield_outlined),label:'Backup'),
      ],
    ),
  );
}
