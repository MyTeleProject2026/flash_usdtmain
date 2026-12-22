import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/services/wallet_backup_crypto.dart';

void main() {
  const privateKey =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const password = 'correct horse battery staple 2026';

  test('encrypted backup round-trips the wallet key', () {
    final backup = WalletBackupCrypto.encrypt(privateKey, password);
    expect(backup['version'], 1);
    expect(WalletBackupCrypto.decrypt(backup, password), privateKey);
    expect(backup['ciphertext'], isNot(contains(privateKey)));
  });

  test('each backup uses a fresh salt and nonce', () {
    final first = WalletBackupCrypto.encrypt(privateKey, password);
    final second = WalletBackupCrypto.encrypt(privateKey, password);
    expect(first['salt'], isNot(second['salt']));
    expect(first['iv'], isNot(second['iv']));
    expect(first['ciphertext'], isNot(second['ciphertext']));
  });

  test('wrong recovery password cannot decrypt the backup', () {
    final backup = WalletBackupCrypto.encrypt(privateKey, password);
    expect(
      () => WalletBackupCrypto.decrypt(backup, 'a different password 2026'),
      throwsA(anything),
    );
  });

  test('rejects a short recovery password', () {
    expect(
      () => WalletBackupCrypto.encrypt(privateKey, 'short'),
      throwsArgumentError,
    );
  });

  test('rejects an empty wallet key before encryption', () {
    expect(
      () => WalletBackupCrypto.encrypt('   ', password),
      throwsArgumentError,
    );
  });

  test('rejects unsupported backup versions', () {
    final backup = WalletBackupCrypto.encrypt(privateKey, password);
    backup['version'] = 2;
    expect(
      () => WalletBackupCrypto.decrypt(backup, password),
      throwsFormatException,
    );
  });

  test('rejects unsafe key-derivation iteration counts', () {
    final backup = WalletBackupCrypto.encrypt(privateKey, password);
    backup['kdfIterations'] = 99999;
    expect(
      () => WalletBackupCrypto.decrypt(backup, password),
      throwsFormatException,
    );
    backup['kdfIterations'] = 2000001;
    expect(
      () => WalletBackupCrypto.decrypt(backup, password),
      throwsFormatException,
    );
  });

  test('rejects malformed Base64 fields', () {
    final backup = WalletBackupCrypto.encrypt(privateKey, password);
    backup['iv'] = 'not-base64!';
    expect(
      () => WalletBackupCrypto.decrypt(backup, password),
      throwsFormatException,
    );
  });

  test('rejects truncated authentication ciphertext', () {
    final backup = WalletBackupCrypto.encrypt(privateKey, password);
    backup['ciphertext'] = 'AAAA';
    expect(
      () => WalletBackupCrypto.decrypt(backup, password),
      throwsFormatException,
    );
  });
}
