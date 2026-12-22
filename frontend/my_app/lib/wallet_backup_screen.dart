import 'package:flutter/material.dart';
import 'package:my_app/provider/authprovider.dart';
import 'package:provider/provider.dart';
import 'package:my_app/vexa_ui.dart';

class WalletBackupScreen extends StatefulWidget {
  const WalletBackupScreen({super.key});
  @override
  State<WalletBackupScreen> createState() => _WalletBackupScreenState();
}

class _WalletBackupScreenState extends State<WalletBackupScreen> {
  final _password = TextEditingController();
  bool _busy = false;
  bool _obscure = true;

  @override
  void dispose() { _password.dispose(); super.dispose(); }

  Future<void> _run(Future<void> Function(authprovider) action, String success) async {
    if (_password.text.length < 12) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Use a recovery password with at least 12 characters.')),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      await action(context.read<authprovider>());
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(success)));
      _password.clear();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Wallet security & backup'), backgroundColor: VexaColors.deep, elevation: 0, leading: const Padding(padding: EdgeInsets.all(10), child: VexaLogo(size: 30))),
    body: VexaBackground(child: ListView(padding: const EdgeInsets.fromLTRB(18, 20, 18, 30), children: [
      const VexaPageIntro(icon:Icons.lock_outline_rounded,title:'Wallet security & backup',subtitle:'Create, restore, and manage your encrypted wallet recovery backup.'),
      const Center(child: VexaLogo(size: 70)),
      const SizedBox(height: 16),
      const VexaNotice(
        message:'Your private key is encrypted on this device using AES-256-GCM and a password-derived key before upload. The cloud backup is not usable without your recovery password.',
        icon:Icons.verified_user_outlined,
        color:VexaColors.green,
      ),
      const SizedBox(height: 18),
      const Text('Recovery password',style:TextStyle(color:Colors.white,fontSize:16,fontWeight:FontWeight.w700)),
      const SizedBox(height: 6),
      const Text('Use at least 12 characters. Keep this password private and store it separately from your device.',style:TextStyle(color:VexaColors.muted,fontSize:12,height:1.4)),
      const SizedBox(height: 18),
      TextField(
        controller: _password,
        obscureText: _obscure,
        autocorrect: false,
        enableSuggestions: false,
        decoration: InputDecoration(
          labelText: 'Recovery password (12+ characters)',
          border: const OutlineInputBorder(),
          suffixIcon: IconButton(
            icon: Icon(_obscure ? Icons.visibility : Icons.visibility_off),
            onPressed: () => setState(() => _obscure = !_obscure),
          ),
        ),
      ),
      const SizedBox(height: 16),
      FilledButton.icon(
        onPressed: _busy ? null : () => _run(
          (auth) => auth.backupWallet(_password.text),
          'Encrypted wallet backup saved to your account.',
        ),
        icon: const Icon(Icons.cloud_upload_outlined),
        label: const Text('Create / update cloud backup'),
      ),
      const SizedBox(height: 10),
      OutlinedButton.icon(
        onPressed: _busy ? null : () => _run(
          (auth) => auth.restoreWallet(_password.text),
          'Wallet restored to this device secure storage.',
        ),
        icon: const Icon(Icons.restore),
        label: const Text('Restore wallet to this device'),
      ),
      const SizedBox(height: 10),
      TextButton.icon(
        onPressed: _busy ? null : () async {
          final confirmed = await showDialog<bool>(
            context: context,
            builder: (context) => AlertDialog(
              title: const Text('Delete cloud backup?'),
              content: const Text('This permanently deletes the encrypted backup from your account. It does not delete the wallet key stored on this device.'),
              actions: [
                TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
                FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Delete backup')),
              ],
            ),
          );
          if (confirmed == true && mounted) {
            setState(() => _busy = true);
            try {
              await context.read<authprovider>().deleteWalletBackup();
              if (mounted) ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('Cloud backup deleted.')),
              );
            } catch (e) {
              if (mounted) ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
              );
            } finally {
              if (mounted) setState(() => _busy = false);
            }
          }
        },
        icon: const Icon(Icons.delete_outline),
        label: const Text('Delete cloud backup'),
      ),
      if (_busy) const Padding(
        padding: EdgeInsets.all(16),
        child: Center(child: CircularProgressIndicator()),
      ),
      const SizedBox(height: 12),
      const VexaNotice(
        message:'If you lose this recovery password, the encrypted cloud backup cannot be recovered. Never share your recovery password or private key. Keep a separate secure recovery copy.',
        icon:Icons.warning_amber_rounded,
        color:Colors.orangeAccent,
      ),
    ])),
  );
}
