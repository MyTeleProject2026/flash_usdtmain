import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:my_app/bottomnavigationbar.dart';
import 'package:my_app/create_account.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';
import 'package:my_app/vexa_ui.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override State<LoginScreen> createState()=>_LoginScreenState();
}
class _LoginScreenState extends State<LoginScreen> {
  final _email=TextEditingController(),_password=TextEditingController();
  @override void dispose(){_email.dispose();_password.dispose();super.dispose();}
  Future<void> _login() async {
    final auth=context.read<authprovider>();
    try {
      await auth.login(email:_email.text,password:_password.text);
      if(!mounted)return;
      Navigator.of(context).pushReplacement(MaterialPageRoute(builder:(_)=>HomePage()));
    } catch(e) {
      if(!mounted)return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(e.toString().replaceFirst('Exception: ',''))));
    }
  }
  @override Widget build(BuildContext context) {
    final auth=context.watch<authprovider>();
    return Scaffold(
      backgroundColor:VexaColors.navy,
      body:VexaBackground(child:SafeArea(child:Center(child:SingleChildScrollView(
        padding:const EdgeInsets.all(24),
        child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:440),child:Column(
          crossAxisAlignment:CrossAxisAlignment.stretch,mainAxisAlignment:MainAxisAlignment.center,
          children:[
            const Center(child:VexaLogo(size:88)),
            const SizedBox(height:18),
            const Text('VexaWallet',textAlign:TextAlign.center,style:TextStyle(color:Colors.white,fontSize:26,fontWeight:FontWeight.bold)),
            const SizedBox(height:8),
            const Text('Secure access to your TRON wallet',textAlign:TextAlign.center,style:TextStyle(color:const Color(0xFFB8D0E8))),
            const SizedBox(height:28),
            TextField(controller:_email,keyboardType:TextInputType.emailAddress,autofillHints:const [AutofillHints.username],decoration:const InputDecoration(labelText:'Email',filled:true,fillColor:const Color(0xFF102B49),border:OutlineInputBorder())),
            const SizedBox(height:14),
            TextField(controller:_password,obscureText:true,autofillHints:const [AutofillHints.password],decoration:const InputDecoration(labelText:'Password',filled:true,fillColor:const Color(0xFF102B49),border:OutlineInputBorder()),onSubmitted:(_)=>auth.isLoading?null:_login()),
            const SizedBox(height:20),
            FilledButton(onPressed:auth.isLoading?null:_login,child:auth.isLoading?const SizedBox(height:20,width:20,child:CircularProgressIndicator(strokeWidth:2)):const Text('Login')),
            TextButton(onPressed:auth.isLoading?null:()=>Navigator.of(context).push(MaterialPageRoute(builder:(_)=>CreateAccountScreen())),child:const Text('Create an account',style:TextStyle(color:Colors.white))),
          ],
        )),
      )))),
    );
  }
}
