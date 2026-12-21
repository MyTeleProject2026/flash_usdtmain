import 'package:flutter/material.dart';
import 'package:my_app/bottomnavigationbar.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';

class CreateAccountScreen extends StatefulWidget {
  const CreateAccountScreen({super.key});
  @override State<CreateAccountScreen> createState()=>_CreateAccountScreenState();
}
class _CreateAccountScreenState extends State<CreateAccountScreen> {
  final _name=TextEditingController(),_email=TextEditingController(),_password=TextEditingController();
  @override void dispose(){_name.dispose();_email.dispose();_password.dispose();super.dispose();}
  Future<void> _register() async {
    try {
      await context.read<authprovider>().register(_name.text,_email.text,_password.text);
      if(!mounted)return;
      Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder:(_)=>HomePage()),(route)=>false);
    } catch(e) {
      if(!mounted)return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(e.toString().replaceFirst('Exception: ',''))));
    }
  }
  @override Widget build(BuildContext context) {
    final auth=context.watch<authprovider>();
    return Scaffold(
      appBar:AppBar(title:const Text('Create account')),
      backgroundColor:const Color(0xFF110336),
      body:SafeArea(child:Center(child:SingleChildScrollView(padding:const EdgeInsets.all(24),child:ConstrainedBox(
        constraints:const BoxConstraints(maxWidth:440),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          TextField(controller:_name,decoration:const InputDecoration(labelText:'Name',filled:true,fillColor:Colors.white,border:OutlineInputBorder())),
          const SizedBox(height:14),
          TextField(controller:_email,keyboardType:TextInputType.emailAddress,decoration:const InputDecoration(labelText:'Email',filled:true,fillColor:Colors.white,border:OutlineInputBorder())),
          const SizedBox(height:14),
          TextField(controller:_password,obscureText:true,decoration:const InputDecoration(labelText:'Password (minimum 10 characters)',filled:true,fillColor:Colors.white,border:OutlineInputBorder())),
          const SizedBox(height:20),
          FilledButton(onPressed:auth.isLoading?null:_register,child:auth.isLoading?const CircularProgressIndicator():const Text('Create account')),
        ]),
      )))),
    );
  }
}
