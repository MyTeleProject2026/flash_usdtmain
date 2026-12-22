import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:my_app/login_screen.dart';
import 'package:my_app/bottomnavigationbar.dart';
import 'package:provider/provider.dart';

void main() => runApp(const MyApp());

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    const navy = Color(0xFF061426);
    const panel = Color(0xFF102B49);
    const cyan = Color(0xFF55C7FF);
    return ChangeNotifierProvider(
      create: (_) => authprovider(),
      child: MaterialApp(
        title: 'VexaWallet',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(
          colorScheme: ColorScheme.fromSeed(
            seedColor: const Color(0xFF087FE8),
            brightness: Brightness.dark,
          ).copyWith(secondary: cyan),
          useMaterial3: true,
          fontFamily: 'Poppins',
          scaffoldBackgroundColor: navy,
          appBarTheme: const AppBarTheme(
            backgroundColor: Color(0xFF0A203B),
            foregroundColor: Colors.white,
          ),
          inputDecorationTheme: InputDecorationTheme(
            filled: true,
            fillColor: panel,
            labelStyle: const TextStyle(color: Color(0xFFA8C2DA)),
            hintStyle: const TextStyle(color: Color(0xFF83AFCF)),
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: Color(0xFF24547D)),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: Color(0xFF24547D)),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: const BorderSide(color: cyan, width: 1.5),
            ),
          ),
          filledButtonTheme: FilledButtonThemeData(
            style: FilledButton.styleFrom(
              backgroundColor: const Color(0xFF087FE8),
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
              padding: const EdgeInsets.symmetric(vertical: 15),
            ),
          ),
        ),
        home: const SessionGate(),
      ),
    );
  }
}

class SessionGate extends StatefulWidget {
  const SessionGate({super.key});

  @override
  State<SessionGate> createState() => _SessionGateState();
}

class _SessionGateState extends State<SessionGate> {
  late final Future<void> _restore;

  @override
  void initState() {
    super.initState();
    _restore = context.read<authprovider>().restoreSession();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<void>(
        future: _restore,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            );
          }
          final auth = context.watch<authprovider>();
          return auth.isAuthenticated
              ? const HomePage()
              : const LoginScreen();
        },
      );
}
