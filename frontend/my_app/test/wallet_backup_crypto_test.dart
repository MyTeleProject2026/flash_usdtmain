import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/services/wallet_backup_crypto.dart';

void main() {
  const privateKey =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const password = 'correct horse battery staple 2026';
  late Map<String, dynamic> backup;

  setUpAll(() {
    backup = WalletBackupCrypto.encrypt(privateKey, password);
  });

  test('encrypted backup round-trips the wallet key', () {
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
    final altered = Map<String, dynamic>.from(backup)..['version'] = 2;
    expect(
      () => WalletBackupCrypto.decrypt(altered, password),
      throwsFormatException,
    );
  });

  test('rejects unsafe key-derivation iteration counts', () {
    final altered = Map<String, dynamic>.from(backup);
    altered['kdfIterations'] = 99999;
    expect(
      () => WalletBackupCrypto.decrypt(altered, password),
      throwsFormatException,
    );
    altered['kdfIterations'] = 2000001;
    expect(
      () => WalletBackupCrypto.decrypt(altered, password),
      throwsFormatException,
    );
  });

  test('rejects malformed Base64 fields', () {
    final altered = Map<String, dynamic>.from(backup)..['iv'] = 'not-base64!';
    expect(
      () => WalletBackupCrypto.decrypt(altered, password),
      throwsFormatException,
    );
  });

  test('rejects truncated authentication ciphertext', () {
    final altered = Map<String, dynamic>.from(backup)..['ciphertext'] = 'AAAA';
    expect(
      () => WalletBackupCrypto.decrypt(altered, password),
      throwsFormatException,
    );
  });
}
