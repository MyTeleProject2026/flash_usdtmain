import 'package:on_chain/tron/tron.dart';

/// Signs an already-built TRON transaction locally.
///
/// The transaction is parsed and re-serialized before signing so the bytes
/// hashed by the signer are proven to match the node-provided raw_data_hex.
/// The private key is never returned or sent to the backend.
class TronLocalTransactionSigner {
  static Map<String, dynamic> signTransaction({
    required Map<String, dynamic> transaction,
    required String privateKeyHex,
    required String expectedAddress,
    required String expectedNetwork,
    required String transactionNetwork,
    required String expectedChainId,
    required String transactionChainId,
  }) {
    if (expectedNetwork.trim().isEmpty ||
        expectedChainId.trim().isEmpty ||
        transactionNetwork != expectedNetwork ||
        transactionChainId != expectedChainId) {
      throw const FormatException(
        'The transaction network or chain ID does not match the selected wallet network.',
      );
    }

    final suppliedTxId = transaction['txID']?.toString().toLowerCase() ?? '';
    final suppliedRawDataHex =
        transaction['raw_data_hex']?.toString().toLowerCase() ?? '';
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(suppliedTxId) ||
        suppliedRawDataHex.isEmpty ||
        suppliedRawDataHex.length.isOdd ||
        !RegExp(r'^(?:[0-9a-f]{2})+$').hasMatch(suppliedRawDataHex)) {
      throw const FormatException(
        'The backend returned an incomplete unsigned TRON transaction.',
      );
    }

    final existingSignatures = transaction['signature'];
    if (existingSignatures is List && existingSignatures.isNotEmpty) {
      throw const FormatException(
        'The transaction must be unsigned before local signing.',
      );
    }

    final key = TronPrivateKey.fromHex(privateKeyHex.trim());
    try {
      final derivedAddress = key.publicKey().toAddress().address;
      if (derivedAddress.toUpperCase() != expectedAddress.trim().toUpperCase()) {
        throw const FormatException(
          'The locally stored private key does not match this wallet address.',
        );
      }

      final parsed = TronTransaction.fromJson(transaction);
      final rawDataBytes = parsed.rawData.toBuffer();
      final canonicalRawDataHex = _encodeHex(rawDataBytes);
      if (canonicalRawDataHex != suppliedRawDataHex) {
        throw const FormatException(
          'The transaction raw data could not be reproduced exactly. Signing was stopped.',
        );
      }

      final calculatedTxId = parsed.rawData.txID.toLowerCase();
      if (calculatedTxId != suppliedTxId) {
        throw const FormatException(
          'The transaction ID does not match the canonical raw transaction data.',
        );
      }

      final ownerAddress = parsed.rawData.ownerAddress.address;
      if (ownerAddress.toUpperCase() != derivedAddress.toUpperCase()) {
        throw const FormatException(
          'The transaction owner does not match the locally stored wallet.',
        );
      }

      final expiration = parsed.rawData.expiration?.toInt();
      final now = DateTime.now().millisecondsSinceEpoch;
      if (expiration == null ||
          expiration <= now ||
          expiration > now + const Duration(minutes: 10).inMilliseconds) {
        throw const FormatException(
          'The unsigned transaction has expired or has an invalid expiration.',
        );
      }

      // TronPrivateKey.sign hashes its input with SHA-256 internally.
      // Sign the protobuf raw_data bytes here (not the already-hashed txID),
      // so the digest is exactly SHA-256(raw_data), as required by TRON.
      final signature = key.sign(rawDataBytes).toList();
      if (signature.length != 65) {
        throw const FormatException(
          'The local signer returned an invalid TRON signature length.',
        );
      }
      // Some ECDSA libraries encode the recovery byte as 27/28; TRON's
      // transaction format uses the raw recovery ID 0/1.
      if (signature[64] == 27 || signature[64] == 28) {
        signature[64] -= 27;
      }
      if (signature[64] != 0 && signature[64] != 1) {
        throw const FormatException(
          'The local signer returned an unsupported TRON recovery byte.',
        );
      }

      final signed = TronTransaction(
        rawData: parsed.rawData,
        signature: [signature],
      );
      final result = signed.toJson(txID: true, rawDataHex: true);
      if (result['txID']?.toString().toLowerCase() != calculatedTxId ||
          result['raw_data_hex']?.toString().toLowerCase() !=
              canonicalRawDataHex) {
        throw const FormatException(
          'The signed transaction changed the original transaction data.',
        );
      }
      return Map<String, dynamic>.from(result);
    } finally {
      key.dispose();
    }
  }

  static List<int> _decodeHex(String value) {
    if (value.length.isOdd || !RegExp(r'^(?:[0-9a-fA-F]{2})+$').hasMatch(value)) {
      throw const FormatException('Invalid hexadecimal transaction data.');
    }
    return List<int>.generate(
      value.length ~/ 2,
      (index) => int.parse(value.substring(index * 2, index * 2 + 2), radix: 16),
      growable: false,
    );
  }

  static String _encodeHex(List<int> bytes) =>
      bytes.map((value) => value.toRadixString(16).padLeft(2, '0')).join();
}
