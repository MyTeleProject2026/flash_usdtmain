import 'package:flutter/material.dart';

class SwapScreen extends StatelessWidget {
  const SwapScreen({super.key});
  @override Widget build(BuildContext context)=>Scaffold(
    backgroundColor:const Color(0xFF110336),
    appBar:AppBar(title:const Text('Test token operations'),backgroundColor:const Color(0xFF29025A)),
    body:const Padding(padding:EdgeInsets.all(20),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text('MTP test token',style:TextStyle(color:Colors.white,fontSize:22,fontWeight:FontWeight.bold)),
      SizedBox(height:12),
      Text('Minting is restricted to the deployed test-token contract owner. Burning is limited to tokens held by the connected wallet.',style:TextStyle(color:Colors.white70)),
      SizedBox(height:16),
      Text('Wallet signing is not configured in this app build. No mint, burn, transfer, or approval will be reported as successful until the wallet signs the transaction and the network confirms it.',style:TextStyle(color:Colors.orangeAccent)),
      SizedBox(height:16),
      Text('Use a test wallet and a clearly labeled test token only. Never enter a private key or recovery phrase into this application.',style:TextStyle(color:Colors.white70)),
    ])),
  );
}
