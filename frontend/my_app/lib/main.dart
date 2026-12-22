import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/login_screen.dart';
import 'package:my_app/bottomnavigationbar.dart';
import 'package:provider/provider.dart';

void main()=>runApp(const MyApp());
class MyApp extends StatelessWidget{
 const MyApp({super.key});
 @override Widget build(BuildContext context)=>ChangeNotifierProvider(
  create:(_)=>authprovider(),
  child:MaterialApp(title:'VexaWallet',debugShowCheckedModeBanner:false,
   theme:ThemeData(colorScheme:ColorScheme.fromSeed(seedColor:const Color(0xFF168BFF),brightness:Brightness.dark).copyWith(secondary:const Color(0xFF35D7FF)),useMaterial3:true,fontFamily:'Poppins',scaffoldBackgroundColor:const Color(0xFF061426),appBarTheme:const AppBarTheme(backgroundColor:Color(0xFF0A2038),foregroundColor:Colors.white),inputDecorationTheme:InputDecorationTheme(filled:true,fillColor:const Color(0xFF102B49),labelStyle:const TextStyle(color:Color(0xFFB8D0E8)),hintStyle:const TextStyle(color:Color(0xFF7895B5)),border:OutlineInputBorder(borderRadius:BorderRadius.all(Radius.circular(14)),borderSide:BorderSide(color:Color(0xFF254A70))),enabledBorder:OutlineInputBorder(borderRadius:BorderRadius.all(Radius.circular(14)),borderSide:BorderSide(color:Color(0xFF254A70))),focusedBorder:OutlineInputBorder(borderRadius:BorderRadius.all(Radius.circular(14)),borderSide:BorderSide(color:Color(0xFF35D7FF),width:1.5))),filledButtonTheme:FilledButtonThemeData(style:FilledButton.styleFrom(backgroundColor:const Color(0xFF087FE8),foregroundColor:Colors.white,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(14)),padding:const EdgeInsets.symmetric(vertical:15))),
   home:const SessionGate(),
  ),
 );
}
class SessionGate extends StatefulWidget{
 const SessionGate({super.key});
 @override State<SessionGate> createState()=>_SessionGateState();
}
class _SessionGateState extends State<SessionGate>{
 late final Future<void> _restore;
 @override void initState(){super.initState();_restore=context.read<authprovider>().restoreSession();}
 @override Widget build(BuildContext context)=>FutureBuilder<void>(
  future:_restore,
  builder:(context,snapshot){
   if(snapshot.connectionState!=ConnectionState.done)return const Scaffold(body:Center(child:CircularProgressIndicator()));
   final auth=context.watch<authprovider>();
   return auth.isAuthenticated?const HomePage():const LoginScreen();
  },
 );
}
