import 'package:flutter/material.dart';
import 'package:iconsax/iconsax.dart';
import 'package:my_app/AllowencPage.dart';
import 'package:my_app/homepage.dart';
import 'package:my_app/mintAndBurn.dart';

class HomePage extends StatefulWidget {
  const HomePage({super.key});
  @override State<HomePage> createState()=>_HomePageState();
}
class _HomePageState extends State<HomePage> {
  int _selectedIndex=0;
  late final List<Widget> _screens=[const HomeScreen(),const SwapScreen(),const AllowancePage()];
  @override Widget build(BuildContext context)=>Scaffold(
    body:_screens[_selectedIndex],
    bottomNavigationBar:BottomNavigationBar(
      backgroundColor:const Color(0xFF1C055C),
      currentIndex:_selectedIndex,
      unselectedItemColor:Colors.white,
      selectedItemColor:Colors.blue,
      onTap:(index)=>setState(()=>_selectedIndex=index),
      items:const [
        BottomNavigationBarItem(icon:Icon(Iconsax.home),label:'Home'),
        BottomNavigationBarItem(icon:Icon(Iconsax.send_1),label:'Test Token'),
        BottomNavigationBarItem(icon:Icon(Iconsax.money),label:'Allowance'),
      ],
    ),
  );
}
