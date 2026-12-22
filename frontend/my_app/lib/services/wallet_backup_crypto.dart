import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:pointycastle/export.dart';

class WalletBackupCrypto {
  static const iterations = 310000;

  static Uint8List _randomBytes(int length) {
    final random = Random.secure();
    return Uint8List.fromList(
      List<int>.generate(length, (_) => random.nextInt(256)),
    );
  }

  static Uint8List _derive(String password, Uint8List salt) {
    final derivator = PBKDF2KeyDerivator(HMac(SHA256Digest(), 32))
      ..init(Pbkdf2Parameters(salt, iterations, 32));
    return derivator.process(Uint8List.fromList(utf8.encode(password)));
  }

  static Map<String, dynamic> encrypt(
    String privateKey,
    String recoveryPassword,
  ) {
    if (recoveryPassword.length < 12) {
      throw ArgumentError(
        'Recovery password must contain at least 12 characters.',
      );
    }
    final normalizedPrivateKey = privateKey.trim();
    if (normalizedPrivateKey.isEmpty) {
      throw ArgumentError('Wallet private key cannot be empty.');
    }

    final salt = _randomBytes(16);
    final nonce = _randomBytes(12);
    final key = _derive(recoveryPassword, salt);
    final cipher = GCMBlockCipher(AESEngine())
      ..init(true, AEADParameters(KeyParameter(key), 128, nonce, Uint8List(0)));
    final clear = Uint8List.fromList(utf8.encode(normalizedPrivateKey));
    final encrypted = cipher.process(clear);

    return {
      'ciphertext': base64Encode(encrypted),
      'iv': base64Encode(nonce),
      'salt': base64Encode(salt),
      'kdfIterations': iterations,
      'version': 1,
    };
  }

  static String decrypt(
    Map<String, dynamic> backup,
    String recoveryPassword,
  ) {
    if (recoveryPassword.length < 12) {
      throw ArgumentError(
        'Recovery password must contain at least 12 characters.',
      );
    }
    if (backup['version'] != 1) {
      throw const FormatException('Unsupported backup version.');
    }

    final rounds = backup['kdfIterations'];
    if (rounds is! int || rounds < 100000 || rounds > 2000000) {
      throw const FormatException('Invalid backup key-derivation parameters.');
    }

    Uint8List decodeField(
      String field, {
      required int min,
      required int max,
    }) {
      final encoded = backup[field];
      if (encoded is! String ||
          encoded.isEmpty ||
          !RegExp(
            r'^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$',
          ).hasMatch(encoded)) {
        throw FormatException('Invalid encrypted backup $field.');
      }
      final bytes = Uint8List.fromList(base64Decode(encoded));
      if (bytes.length < min || bytes.length > max) {
        throw FormatException('Invalid encrypted backup $field length.');
      }
      return bytes;
    }

    final salt = decodeField('salt', min: 16, max: 16);
    final nonce = decodeField('iv', min: 12, max: 12);
    final encrypted = decodeField('ciphertext', min: 17, max: 256);
    final derivator = PBKDF2KeyDerivator(HMac(SHA256Digest(), 32))
      ..init(Pbkdf2Parameters(salt, rounds, 32));
    final key = derivator.process(
      Uint8List.fromList(utf8.encode(recoveryPassword)),
    );
    final cipher = GCMBlockCipher(AESEngine())
      ..init(false, AEADParameters(KeyParameter(key), 128, nonce, Uint8List(0)));

    try {
      return utf8.decode(cipher.process(encrypted));
    } on Exception {
      throw const FormatException(
        'Could not decrypt wallet backup. Check the recovery password or backup integrity.',
      );
    }
  }
}
