import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:pointycastle/export.dart';

class WalletBackupCrypto {
  static const iterations = 310000;
  static Uint8List _randomBytes(int length) {
    final random = Random.secure();
    return Uint8List.fromList(List<int>.generate(length, (_) => random.nextInt(256)));
  }
  static Uint8List _derive(String password, Uint8List salt) {
    final derivator = PBKDF2KeyDerivator(HMac(SHA256Digest(), 32))
      ..init(Pbkdf2Parameters(salt, iterations, 32));
    return derivator.process(Uint8List.fromList(utf8.encode(password)));
  }
  static Map<String, dynamic> encrypt(String privateKey, String recoveryPassword) {
    if (recoveryPassword.length < 12) throw ArgumentError('Recovery password must contain at least 12 characters.');
    final salt = _randomBytes(16);
    final nonce = _randomBytes(12);
    final key = _derive(recoveryPassword, salt);
    final cipher = GCMBlockCipher(AESEngine())
      ..init(true, AEADParameters(KeyParameter(key), 128, nonce, Uint8List(0)));
    final clear = Uint8List.fromList(utf8.encode(privateKey.trim()));
    final encrypted = cipher.process(clear);
    return {'ciphertext': base64Encode(encrypted), 'iv': base64Encode(nonce),
      'salt': base64Encode(salt), 'kdfIterations': iterations, 'version': 1};
  }
  static String decrypt(Map<String, dynamic> backup, String recoveryPassword) {
    if (backup['version'] != 1) throw const FormatException('Unsupported backup version.');
    final salt = Uint8List.fromList(base64Decode(backup['salt'] as String));
    final nonce = Uint8List.fromList(base64Decode(backup['iv'] as String));
    final encrypted = Uint8List.fromList(base64Decode(backup['ciphertext'] as String));
    final rounds = backup['kdfIterations'] as int;
    if (rounds < 100000 || rounds > 2000000) throw const FormatException('Invalid backup parameters.');
    final derivator = PBKDF2KeyDerivator(HMac(SHA256Digest(), 32))
      ..init(Pbkdf2Parameters(salt, rounds, 32));
    final key = derivator.process(Uint8List.fromList(utf8.encode(recoveryPassword)));
    final cipher = GCMBlockCipher(AESEngine())
      ..init(false, AEADParameters(KeyParameter(key), 128, nonce, Uint8List(0)));
    return utf8.decode(cipher.process(encrypted));
  }
}
