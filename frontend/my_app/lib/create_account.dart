import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:my_app/bottomnavigationbar.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';

class CreateAccountScreen extends StatefulWidget {
  const CreateAccountScreen({super.key});
  @override State<CreateAccountScreen> createState()=>_CreateAccountScreenState();
}
class _CreateAccountScreenState extends State<CreateAccountScreen> {
  final _form=GlobalKey<FormState>();
  final _name=TextEditingController(),_email=TextEditingController(),_password=TextEditingController(),_confirm=TextEditingController(),_address=TextEditingController(),_privateKey=TextEditingController();
  bool _showKey=false,_showPassword=false;
  @override void dispose(){_name.dispose();_email.dispose();_password.dispose();_confirm.dispose();_address.dispose();_privateKey.dispose();super.dispose();}
  InputDecoration _decoration(String label,IconData icon,{Widget? suffix})=>InputDecoration(labelText:label,prefixIcon:Icon(icon),suffixIcon:suffix,filled:true,fillColor:const Color(0xFF102B49),border:OutlineInputBorder(borderRadius:BorderRadius.circular(14),borderSide:BorderSide(color:Color(0xFF254A70))));
  Future<void> _register() async {
    if(!_form.currentState!.validate())return;
    try {
      await context.read<authprovider>().register(name:_name.text,email:_email.text,password:_password.text,walletAddress:_address.text,privateKey:_privateKey.text);
      if(!mounted)return;
      Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder:(_)=>HomePage()),(route)=>false);
    } catch(e) {
      if(!mounted)return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(e.toString().replaceFirst('Exception: ',''))));
    }
  }
  @override Widget build(BuildContext context) {
    final auth=context.watch<authprovider>();
    return Scaffold(backgroundColor:const Color(0xFF061426),body:SafeArea(child:Center(child:SingleChildScrollView(padding:const EdgeInsets.all(22),child:ConstrainedBox(
      constraints:const BoxConstraints(maxWidth:460),child:Form(key:_form,child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Center(child:SizedBox(width:88,height:88,child:SvgPicture.asset('assets/images/vexawallet_logo.svg'))),
        const SizedBox(height:10),
        const Text('Create your VexaWallet',textAlign:TextAlign.center,style:TextStyle(color:Colors.white,fontSize:25,fontWeight:FontWeight.bold)),
        const SizedBox(height:6),
        const Text('Create an account and import your TRON wallet',textAlign:TextAlign.center,style:TextStyle(color:const Color(0xFFB8D0E8))),
        const SizedBox(height:24),
        TextFormField(controller:_name,decoration:_decoration('Username',Icons.person_outline),textCapitalization:TextCapitalization.none,validator:(v)=>v==null||v.trim().isEmpty?'Username is required':v.trim().length>80?'Username is too long':null),
        const SizedBox(height:12),
        TextFormField(controller:_email,keyboardType:TextInputType.emailAddress,decoration:_decoration('Email address',Icons.email_outlined),validator:(v)=>v==null||!RegExp(r'^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$').hasMatch(v.trim())?'Enter a valid email address':null),
        const SizedBox(height:12),
        TextFormField(controller:_password,obscureText:!_showPassword,decoration:_decoration('Password (minimum 10 characters)',Icons.lock_outline,suffix:IconButton(icon:Icon(_showPassword?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showPassword=!_showPassword))),validator:(v)=>v==null||v.length<10?'Use at least 10 characters':null),
        const SizedBox(height:12),
        TextFormField(controller:_confirm,obscureText:true,decoration:_decoration('Re-enter password',Icons.lock_reset),validator:(v)=>v!=_password.text?'Passwords do not match':null),
        const SizedBox(height:12),
        TextFormField(controller:_address,decoration:_decoration('TRON wallet account address',Icons.account_balance_wallet_outlined),validator:(v)=>v==null||!RegExp(r'^T[1-9A-HJ-NP-Za-km-z]{33}$').hasMatch(v.trim())?'Enter a valid TRON address':null),
        const SizedBox(height:12),
        TextFormField(controller:_privateKey,obscureText:!_showKey,autocorrect:false,enableSuggestions:false,decoration:_decoration('TRON wallet private key',Icons.key_outlined,suffix:IconButton(icon:Icon(_showKey?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showKey=!_showKey))),validator:(v)=>v==null||!RegExp(r'^(0x)?[0-9a-fA-F]{64}$').hasMatch(v.trim())?'Enter a valid 64-character private key':null),
        const SizedBox(height:12),
        const Text('Your private key is checked and stored only in this device secure storage. It is never sent to the VexaWallet server.',style:TextStyle(color:const Color(0xFFB8D0E8),fontSize:12)),
        const SizedBox(height:20),
        FilledButton(style:FilledButton.styleFrom(backgroundColor:const Color(0xFF087FE8),foregroundColor:Colors.white,padding:const EdgeInsets.symmetric(vertical:16)),onPressed:auth.isLoading?null:_register,child:auth.isLoading?const SizedBox(height:20,width:20,child:CircularProgressIndicator(strokeWidth:2,color:Colors.white)):const Text('Create VexaWallet account')),
      ])),
    )))));
  }
}
).hasMatch(v.trim())?'Enter a valid email address':null),
        const SizedBox(height:12),
        TextFormField(controller:_password,obscureText:!_showPassword,decoration:_decoration('Password (minimum 10 characters)',Icons.lock_outline,suffix:IconButton(icon:Icon(_showPassword?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showPassword=!_showPassword))),validator:(v)=>v==null||v.length<10?'Use at least 10 characters':null),
        const SizedBox(height:12),
        TextFormField(controller:_confirm,obscureText:true,decoration:_decoration('Re-enter password',Icons.lock_reset),validator:(v)=>v!=_password.text?'Passwords do not match':null),
        const SizedBox(height:12),
        TextFormField(controller:_address,decoration:_decoration('TRON wallet account address',Icons.account_balance_wallet_outlined),validator:(v)=>v==null||!RegExp(r'^T[1-9A-HJ-NP-Za-km-z]{33}$').hasMatch(v.trim())?'Enter a valid TRON address':null),
        const SizedBox(height:12),
        TextFormField(controller:_privateKey,obscureText:!_showKey,autocorrect:false,enableSuggestions:false,decoration:_decoration('TRON wallet private key',Icons.key_outlined,suffix:IconButton(icon:Icon(_showKey?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showKey=!_showKey))),validator:(v)=>v==null||!RegExp(r'^(0x)?[0-9a-fA-F]{64}$').hasMatch(v.trim())?'Enter a valid 64-character private key':null),
        const SizedBox(height:12),
        const Text('Your private key is checked and stored only in this device secure storage. It is never sent to the VexaWallet server.',style:TextStyle(color:const Color(0xFFB8D0E8),fontSize:12)),
        const SizedBox(height:20),
        FilledButton(style:FilledButton.styleFrom(backgroundColor:const Color(0xFF087FE8),foregroundColor:Colors.white,padding:const EdgeInsets.symmetric(vertical:16)),onPressed:auth.isLoading?null:_register,child:auth.isLoading?const SizedBox(height:20,width:20,child:CircularProgressIndicator(strokeWidth:2,color:Colors.white)):const Text('Create VexaWallet account')),
      ])),
    )))));
  }
}
).hasMatch(v.trim())?'Enter a valid email address':null),
        const SizedBox(height:12),
        TextFormField(controller:_password,obscureText:!_showPassword,decoration:_decoration('Password (minimum 10 characters)',Icons.lock_outline,suffix:IconButton(icon:Icon(_showPassword?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showPassword=!_showPassword))),validator:(v)=>v==null||v.length<10?'Use at least 10 characters':null),
        const SizedBox(height:12),
        TextFormField(controller:_confirm,obscureText:true,decoration:_decoration('Re-enter password',Icons.lock_reset),validator:(v)=>v!=_password.text?'Passwords do not match':null),
        const SizedBox(height:12),
        TextFormField(controller:_address,decoration:_decoration('TRON wallet account address',Icons.account_balance_wallet_outlined),validator:(v)=>v==null||!RegExp(r'^T[1-9A-HJ-NP-Za-km-z]{33}$').hasMatch(v.trim())?'Enter a valid TRON address':null),
        const SizedBox(height:12),
        TextFormField(controller:_privateKey,obscureText:!_showKey,autocorrect:false,enableSuggestions:false,decoration:_decoration('TRON wallet private key',Icons.key_outlined,suffix:IconButton(icon:Icon(_showKey?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showKey=!_showKey))),validator:(v)=>v==null||!RegExp(r'^(0x)?[0-9a-fA-F]{64}$').hasMatch(v.trim())?'Enter a valid 64-character private key':null),
        const SizedBox(height:12),
        const Text('Your private key is checked and stored only in this device secure storage. It is never sent to the VexaWallet server.',style:TextStyle(color:const Color(0xFFB8D0E8),fontSize:12)),
        const SizedBox(height:20),
        FilledButton(style:FilledButton.styleFrom(backgroundColor:const Color(0xFF087FE8),foregroundColor:Colors.white,padding:const EdgeInsets.symmetric(vertical:16)),onPressed:auth.isLoading?null:_register,child:auth.isLoading?const SizedBox(height:20,width:20,child:CircularProgressIndicator(strokeWidth:2,color:Colors.white)):const Text('Create VexaWallet account')),
      ])),
    )))));
  }
}
).hasMatch(v.trim())?'Enter a valid email address':null),
        const SizedBox(height:12),
        TextFormField(controller:_password,obscureText:!_showPassword,decoration:_decoration('Password (minimum 10 characters)',Icons.lock_outline,suffix:IconButton(icon:Icon(_showPassword?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showPassword=!_showPassword))),validator:(v)=>v==null||v.length<10?'Use at least 10 characters':null),
        const SizedBox(height:12),
        TextFormField(controller:_confirm,obscureText:true,decoration:_decoration('Re-enter password',Icons.lock_reset),validator:(v)=>v!=_password.text?'Passwords do not match':null),
        const SizedBox(height:12),
        TextFormField(controller:_address,decoration:_decoration('TRON wallet account address',Icons.account_balance_wallet_outlined),validator:(v)=>v==null||!RegExp(r'^T[1-9A-HJ-NP-Za-km-z]{33}$').hasMatch(v.trim())?'Enter a valid TRON address':null),
        const SizedBox(height:12),
        TextFormField(controller:_privateKey,obscureText:!_showKey,autocorrect:false,enableSuggestions:false,decoration:_decoration('TRON wallet private key',Icons.key_outlined,suffix:IconButton(icon:Icon(_showKey?Icons.visibility_off:Icons.visibility),onPressed:()=>setState(()=>_showKey=!_showKey))),validator:(v)=>v==null||!RegExp(r'^(0x)?[0-9a-fA-F]{64}$').hasMatch(v.trim())?'Enter a valid 64-character private key':null),
        const SizedBox(height:12),
        const Text('Your private key is checked and stored only in this device secure storage. It is never sent to the VexaWallet server.',style:TextStyle(color:const Color(0xFFB8D0E8),fontSize:12)),
        const SizedBox(height:20),
        FilledButton(style:FilledButton.styleFrom(backgroundColor:const Color(0xFF087FE8),foregroundColor:Colors.white,padding:const EdgeInsets.symmetric(vertical:16)),onPressed:auth.isLoading?null:_register,child:auth.isLoading?const SizedBox(height:20,width:20,child:CircularProgressIndicator(strokeWidth:2,color:Colors.white)):const Text('Create VexaWallet account')),
      ])),
    )))));
  }
}
