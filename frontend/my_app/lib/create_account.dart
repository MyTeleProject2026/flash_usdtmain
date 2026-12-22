import 'package:flutter/material.dart';
import 'package:my_app/bottomnavigationbar.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';
import 'package:my_app/vexa_ui.dart';

class CreateAccountScreen extends StatefulWidget {
  const CreateAccountScreen({super.key});
  @override
  State<CreateAccountScreen> createState() => _CreateAccountScreenState();
}

class _CreateAccountScreenState extends State<CreateAccountScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  final _address = TextEditingController();
  final _privateKey = TextEditingController();
  bool _showKey = false, _showPassword = false;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _password.dispose();
    _confirm.dispose();
    _address.dispose();
    _privateKey.dispose();
    super.dispose();
  }

  InputDecoration _decoration(String label, IconData icon, {Widget? suffix}) =>
      InputDecoration(labelText: label, prefixIcon: Icon(icon), suffixIcon: suffix);

  Future<void> _register() async {
    if (!_form.currentState!.validate()) return;
    try {
      await context.read<authprovider>().register(
        name: _name.text,
        email: _email.text.trim(),
        password: _password.text,
        walletAddress: _address.text.trim(),
        privateKey: _privateKey.text.trim(),
      );
      if (!mounted) return;
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => const HomePage()),
        (_) => false,
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<authprovider>();
    return Scaffold(
      backgroundColor: VexaColors.navy,
      body: VexaBackground(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(22),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 460),
                child: Form(
                  key: _form,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Center(child: VexaLogo(size: 82)),
                      const SizedBox(height: 10),
                      const VexaPageIntro(
                        icon: Icons.person_add_alt_1_rounded,
                        title: 'Create your account',
                        subtitle: 'Set up your VexaWallet profile and connect your own TRON wallet.',
                      ),
                      const VexaSectionTitle(
                        'Account details',
                        subtitle: 'Use an email address you can access',
                      ),
                      const SizedBox(height: 24),
                      TextFormField(
                        controller: _name,
                        decoration: _decoration('Username', Icons.person_outline),
                        validator: (v) => v == null || v.trim().isEmpty
                            ? 'Username is required'
                            : v.trim().length > 80
                                ? 'Username is too long'
                                : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _email,
                        keyboardType: TextInputType.emailAddress,
                        autocorrect: false,
                        decoration: _decoration('Email address', Icons.email_outlined),
                        validator: (v) => v == null ||
                                !RegExp(r'^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$').hasMatch(v.trim())
                            ? 'Enter a valid email address'
                            : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _password,
                        obscureText: !_showPassword,
                        decoration: _decoration(
                          'Password (minimum 10 characters)',
                          Icons.lock_outline,
                          suffix: IconButton(
                            tooltip: _showPassword ? 'Hide password' : 'Show password',
                            icon: Icon(_showPassword ? Icons.visibility_off : Icons.visibility),
                            onPressed: () => setState(() => _showPassword = !_showPassword),
                          ),
                        ),
                        validator: (v) => v == null || v.length < 10
                            ? 'Use at least 10 characters'
                            : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _confirm,
                        obscureText: true,
                        decoration: _decoration('Re-enter password', Icons.lock_reset),
                        validator: (v) => v != _password.text ? 'Passwords do not match' : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _address,
                        decoration: _decoration(
                          'TRON wallet account address',
                          Icons.account_balance_wallet_outlined,
                        ),
                        validator: (v) => v == null ||
                                !RegExp(r'^T[1-9A-HJ-NP-Za-km-z]{33}$').hasMatch(v.trim())
                            ? 'Enter a valid TRON address'
                            : null,
                      ),
                      const SizedBox(height: 12),
                      const VexaSectionTitle(
                        'Wallet import',
                        subtitle: 'Only import a wallet you own and control',
                      ),
                      const VexaNotice(
                        message: 'A private key grants full control of its wallet. Never enter a key from someone else, and do not continue unless you trust this app and understand how the key is handled.',
                        icon: Icons.warning_amber_rounded,
                        color: Colors.orangeAccent,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _privateKey,
                        obscureText: !_showKey,
                        autocorrect: false,
                        enableSuggestions: false,
                        decoration: _decoration(
                          'TRON wallet private key',
                          Icons.key_outlined,
                          suffix: IconButton(
                            tooltip: _showKey ? 'Hide private key' : 'Show private key',
                            icon: Icon(_showKey ? Icons.visibility_off : Icons.visibility),
                            onPressed: () => setState(() => _showKey = !_showKey),
                          ),
                        ),
                        validator: (v) => v == null ||
                                !RegExp(r'^(0x)?[0-9a-fA-F]{64}$').hasMatch(v.trim())
                            ? 'Enter a valid 64-character private key'
                            : null,
                      ),
                      const SizedBox(height: 12),
                      const VexaNotice(
                        message: 'Never share your private key or recovery password. Consider using a separate wallet with limited funds until you have independently verified the app and its key-storage practices.',
                        icon: Icons.lock_outline_rounded,
                      ),
                      const SizedBox(height: 20),
                      FilledButton(
                        onPressed: auth.isLoading ? null : _register,
                        child: auth.isLoading
                            ? const CircularProgressIndicator()
                            : const Text('Create VexaWallet account'),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
