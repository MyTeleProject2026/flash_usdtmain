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
   theme:ThemeData(colorScheme:ColorScheme.fromSeed(seedColor:const Color(0xFF168BFF)),useMaterial3:true,fontFamily:'Poppins'),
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
