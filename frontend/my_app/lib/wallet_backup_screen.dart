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
        backgroundColor: VexaColors.navy,
        appBar: AppBar(
          title: const Text('Wallet security & backup'),
          backgroundColor: VexaColors.deep,
          elevation: 0,
          leading: const Padding(
            padding: EdgeInsets.all(10),
            child: VexaLogo(size: 30),
          ),
        ),
        body: VexaBackground(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 920),
              child: ListView(
                padding: const EdgeInsets.fromLTRB(18, 20, 18, 36),
                children: [
                  const VexaPageIntro(
                    icon: Icons.lock_outline_rounded,
                    title: 'Wallet security & backup',
                    subtitle:
                        'Protect wallet access with an encrypted recovery backup and a deliberate restore process.',
                  ),
                  LayoutBuilder(
                    builder: (context, constraints) {
                      final wide = constraints.maxWidth > 560;
                      final cards = [
                        const VexaMetricCard(
                          label: 'Encryption',
                          value: 'AES-256-GCM',
                          caption: 'Encrypted before cloud upload',
                          icon: Icons.enhanced_encryption_outlined,
                          accent: VexaColors.green,
                        ),
                        const VexaMetricCard(
                          label: 'Recovery password',
                          value: '12+ characters',
                          caption: 'Required to restore this backup',
                          icon: Icons.password_rounded,
                        ),
                      ];
                      return wide
                          ? Row(
                              children: [
                                Expanded(child: cards[0]),
                                const SizedBox(width: 12),
                                Expanded(child: cards[1]),
                              ],
                            )
                          : Column(
                              children: [
                                cards[0],
                                const SizedBox(height: 10),
                                cards[1],
                              ],
                            );
                    },
                  ),
                  const SizedBox(height: 16),
                  const VexaNotice(
                    message:
                        'Your private key is encrypted on this device before upload. The cloud backup cannot be used without your recovery password. Your password and private key are never sent as readable backup content.',
                    icon: Icons.verified_user_outlined,
                    color: VexaColors.green,
                  ),
                  const SizedBox(height: 18),
                  VexaPanel(
                    padding: const EdgeInsets.all(18),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const VexaSectionTitle(
                          'Recovery credentials',
                          subtitle:
                              'Enter the same password when creating or restoring a backup.',
                        ),
                        TextField(
                          controller: _password,
                          obscureText: _obscure,
                          autocorrect: false,
                          enableSuggestions: false,
                          onChanged: (_) => setState(() {}),
                          decoration: InputDecoration(
                            labelText: 'Recovery password',
                            helperText:
                                'Use at least 12 characters. Keep it separate from your device.',
                            prefixIcon: const Icon(Icons.key_rounded),
                            suffixIcon: IconButton(
                              tooltip: _obscure ? 'Show password' : 'Hide password',
                              icon: Icon(_obscure
                                  ? Icons.visibility_outlined
                                  : Icons.visibility_off_outlined),
                              onPressed: () =>
                                  setState(() => _obscure = !_obscure),
                            ),
                          ),
                        ),
                        const SizedBox(height: 9),
                        Row(
                          children: [
                            Icon(
                              _password.text.length >= 12
                                  ? Icons.check_circle_rounded
                                  : Icons.info_outline_rounded,
                              color: _password.text.length >= 12
                                  ? VexaColors.green
                                  : VexaColors.muted,
                              size: 15,
                            ),
                            const SizedBox(width: 7),
                            Text(
                              _password.text.length >= 12
                                  ? 'Password length requirement met'
                                  : '${_password.text.length}/12 characters minimum',
                              style: TextStyle(
                                color: _password.text.length >= 12
                                    ? VexaColors.green
                                    : VexaColors.muted,
                                fontSize: 11,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 18),
                        FilledButton.icon(
                          onPressed: _busy
                              ? null
                              : () => _run(
                                    (auth) =>
                                        auth.backupWallet(_password.text),
                                    'Encrypted wallet backup saved to your account.',
                                  ),
                          icon: const Icon(Icons.cloud_upload_outlined),
                          label: const Text('Create / update cloud backup'),
                        ),
                        const SizedBox(height: 10),
                        OutlinedButton.icon(
                          onPressed: _busy
                              ? null
                              : () => _run(
                                    (auth) =>
                                        auth.restoreWallet(_password.text),
                                    'Wallet restored to this device secure storage.',
                                  ),
                          icon: const Icon(Icons.restore_rounded),
                          label: const Text('Restore wallet to this device'),
                        ),
                        if (_busy) ...[
                          const SizedBox(height: 16),
                          const LinearProgressIndicator(
                            minHeight: 3,
                            color: VexaColors.cyan,
                            backgroundColor: VexaColors.deep,
                          ),
                          const SizedBox(height: 8),
                          const Text(
                            'Securing wallet backup…',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              color: VexaColors.muted,
                              fontSize: 11,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  VexaPanel(
                    padding: const EdgeInsets.all(15),
                    child: Row(
                      children: [
                        Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(
                            color: Colors.orangeAccent.withOpacity(.12),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Icon(
                            Icons.delete_outline_rounded,
                            color: Colors.orangeAccent,
                          ),
                        ),
                        const SizedBox(width: 12),
                        const Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Remove cloud backup',
                                style: TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w700,
                                  fontSize: 13,
                                ),
                              ),
                              SizedBox(height: 3),
                              Text(
                                'Deletes only the encrypted cloud copy, not the wallet stored on this device.',
                                style: TextStyle(
                                  color: VexaColors.muted,
                                  fontSize: 10,
                                  height: 1.35,
                                ),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          tooltip: 'Delete cloud backup',
                          onPressed: _busy ? null : _confirmDeleteBackup,
                          icon: const Icon(
                            Icons.delete_forever_outlined,
                            color: Colors.orangeAccent,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  const VexaNotice(
                    message:
                        'If you lose this recovery password, the encrypted cloud backup cannot be recovered. Never share your recovery password or private key. Keep a separate secure recovery copy.',
                    icon: Icons.warning_amber_rounded,
                    color: Colors.orangeAccent,
                  ),
                ],
              ),
            ),
          ),
        ),
      );

  Future<void> _confirmDeleteBackup() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: VexaColors.deep,
        title: const Text('Delete cloud backup?',
            style: TextStyle(color: Colors.white)),
        content: const Text(
          'This permanently deletes the encrypted backup from your account. It does not delete the wallet key stored on this device.',
          style: TextStyle(color: VexaColors.muted),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Delete backup'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await context.read<authprovider>().deleteWalletBackup();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Cloud backup deleted.')),
        );
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              error.toString().replaceFirst('Exception: ', ''),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
}
