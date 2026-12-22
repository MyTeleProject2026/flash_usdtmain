import 'dart:typed_data';
import 'package:pointycastle/ecc/curves/secp256k1.dart';
import 'package:pointycastle/digests/keccak.dart';
import 'package:pointycastle/digests/sha256.dart';

class TronWalletImport {
  static const _alphabet =
      '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

  static String _hex(List<int> bytes) =>
      bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();

  static String deriveAddress(String privateKey) {
    final key = privateKey
        .trim()
        .replaceFirst(RegExp(r'^0x', caseSensitive: false), '');
    if (!RegExp(r'^[0-9a-fA-F]{64}$').hasMatch(key)) {
      throw const FormatException(
        'Private key must contain exactly 64 hexadecimal characters.',
      );
    }
    final scalar = BigInt.parse(key, radix: 16);
    final curve = ECCurve_secp256k1();
    if (scalar <= BigInt.zero || scalar >= curve.n) {
      throw const FormatException(
        'Private key is outside the valid secp256k1 range.',
      );
    }
    final point = curve.G * scalar;
    if (point == null) {
      throw const FormatException('Could not derive wallet public key.');
    }
    final publicKey = point.getEncoded(false).sublist(1);
    final digest = KeccakDigest(256)
      ..update(publicKey, 0, publicKey.length);
    final hash = Uint8List(32);
    digest.doFinal(hash, 0);
    final payload = Uint8List.fromList([0x41, ...hash.sublist(12)]);

    final checksumDigest = SHA256Digest()
      ..update(payload, 0, payload.length);
    final first = Uint8List(32);
    checksumDigest.doFinal(first, 0);

    final checksumDigest2 = SHA256Digest()
      ..update(first, 0, first.length);
    final second = Uint8List(32);
    checksumDigest2.doFinal(second, 0);

    return _base58([...payload, ...second.sublist(0, 4)]);
  }

  static String _base58(List<int> bytes) {
    var value = BigInt.parse(_hex(bytes), radix: 16);
    final base = BigInt.from(58);
    var result = '';
    while (value > BigInt.zero) {
      final remainder = (value % base).toInt();
      result = _alphabet[remainder] + result;
      value = value ~/ base;
    }
    for (final byte in bytes) {
      if (byte != 0) break;
      result = '1$result';
    }
    return result;
  }
}