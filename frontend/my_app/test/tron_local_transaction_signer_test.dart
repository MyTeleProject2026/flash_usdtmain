import 'package:flutter_test/flutter_test.dart';
import 'package:on_chain/tron/tron.dart';
import 'package:my_app/services/tron_local_transaction_signer.dart';

void main() {
  final privateKeyBytes = List<int>.filled(32, 0)..[31] = 1;
  final privateKey = privateKeyBytes
      .map((value) => value.toRadixString(16).padLeft(2, '0'))
      .join();
  const recipient = 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb';

  Map<String, dynamic> unsignedTransaction(String ownerAddress) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final rawData = TronTransactionraw(
      refBlockBytes: const [0x12, 0x34],
      refBlockNum: BigInt.from(1),
      refBlockHash: const [1, 2, 3, 4, 5, 6, 7, 8],
      expiration: BigInt.from(now + const Duration(minutes: 2).inMilliseconds),
      timestamp: BigInt.from(now),
      contract: [
        TronTransactionContract(
          parameter: TronTransferContract(
            ownerAddress: TronAddress(ownerAddress),
            toAddress: TronAddress(recipient),
            amount: BigInt.from(100),
          ),
        ),
      ],
    );
    return TronTransaction(rawData: rawData)
        .toJson(txID: true, rawDataHex: true);
  }

  test('signs canonical TRON transaction data with the local key', () {
    final key = TronPrivateKey.fromBytes(privateKeyBytes);
    final address = key.publicKey().toAddress().address;
    key.dispose();
    final unsigned = unsignedTransaction(address);

    final signed = TronLocalTransactionSigner.signTransaction(
      transaction: unsigned,
      privateKeyHex: privateKey,
      expectedAddress: address,
      expectedNetwork: 'nile',
      transactionNetwork: 'nile',
      expectedChainId: 'nile-chain',
      transactionChainId: 'nile-chain',
    );

    expect(signed['txID'], unsigned['txID']);
    expect(signed['raw_data_hex'], unsigned['raw_data_hex']);
    expect(signed['signature'], isA<List<dynamic>>());
    final signatures = signed['signature'] as List<dynamic>;
    expect(signatures, hasLength(1));
    expect(signatures.single.toString(), matches(RegExp(r'^[0-9a-f]{130}$')));
    final signatureBytes = <int>[
      for (var i = 0; i < signatures.single.toString().length; i += 2)
        int.parse(signatures.single.toString().substring(i, i + 2), radix: 16),
    ];
    expect(signatureBytes.last, anyOf(0, 1));
  });

  test('rejects a private key that does not match the wallet', () {
    final unsigned = unsignedTransaction(recipient);
    expect(
      () => TronLocalTransactionSigner.signTransaction(
        transaction: unsigned,
        privateKeyHex: privateKey,
        expectedAddress: recipient,
        expectedNetwork: 'nile',
        transactionNetwork: 'nile',
        expectedChainId: 'nile-chain',
        transactionChainId: 'nile-chain',
      ),
      throwsFormatException,
    );
  });

  test('rejects a transaction for another network or chain', () {
    final key = TronPrivateKey.fromHex(privateKey);
    final address = key.publicKey().toAddress().address;
    key.dispose();
    final unsigned = unsignedTransaction(address);

    expect(
      () => TronLocalTransactionSigner.signTransaction(
        transaction: unsigned,
        privateKeyHex: privateKey,
        expectedAddress: address,
        expectedNetwork: 'nile',
        transactionNetwork: 'mainnet',
        expectedChainId: 'nile-chain',
        transactionChainId: 'mainnet-chain',
      ),
      throwsFormatException,
    );
  });
  test('rejects tampered canonical raw transaction bytes', () {
    final key = TronPrivateKey.fromHex(privateKey);
    final address = key.publicKey().toAddress().address;
    key.dispose();
    final unsigned = unsignedTransaction(address);
    final raw = unsigned['raw_data_hex'].toString();
    unsigned['raw_data_hex'] = `${raw.substring(0, raw.length - 2)}00`;

    expect(
      () => TronLocalTransactionSigner.signTransaction(
        transaction: unsigned,
        privateKeyHex: privateKey,
        expectedAddress: address,
        expectedNetwork: 'nile',
        transactionNetwork: 'nile',
        expectedChainId: 'nile-chain',
        transactionChainId: 'nile-chain',
      ),
      throwsFormatException,
    );
  });

  test('refuses to sign a transaction that already contains a signature', () {
    final key = TronPrivateKey.fromHex(privateKey);
    final address = key.publicKey().toAddress().address;
    key.dispose();
    final unsigned = unsignedTransaction(address)..['signature'] = ['00'];

    expect(
      () => TronLocalTransactionSigner.signTransaction(
        transaction: unsigned,
        privateKeyHex: privateKey,
        expectedAddress: address,
        expectedNetwork: 'nile',
        transactionNetwork: 'nile',
        expectedChainId: 'nile-chain',
        transactionChainId: 'nile-chain',
      ),
      throwsFormatException,
    );
  });

}
