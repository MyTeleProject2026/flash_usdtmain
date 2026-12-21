# MTP Test Token Contracts

This directory contains the source for the MTP Test Dollar (`TSTUSD`) contract.
It is a test-only token and is not Tether USD (USDT), is not affiliated with
Tether, and must not be represented as a real or redeemable stablecoin.

## Deployment configuration

The TronBox configuration reads deployment credentials and network details only
from environment variables. No private key is stored in the source tree.

Set these values in your local, untracked `.env` file or deployment secret store:

- `TRON_DEPLOYER_PRIVATE_KEY`: private key for the dedicated deployment wallet.
- `TRON_TESTNET_RPC_URL` and `TRON_TESTNET_NETWORK_ID`: the testnet RPC endpoint
  and network identifier supplied by your chosen testnet provider.
- `TRON_MAINNET_RPC_URL` and `TRON_MAINNET_NETWORK_ID`: only if mainnet deployment
  is intentionally required.
- `TRON_USER_FEE_PERCENTAGE` and `TRON_FEE_LIMIT`: optional deployment fee settings.

Select the network explicitly with the TronBox CLI, for example
`tronbox migrate --network testnet`. The config does not silently choose Shasta
or mainnet. Confirm that the RPC URL and network ID refer to the same network.

Never commit `.env`, private keys, mnemonic phrases, or API credentials. Use a
dedicated test wallet with no mainnet assets. If a real private key was ever
committed to this repository, treat it as compromised and rotate it; deleting
it from the latest file does not remove it from Git history.

## Contract permissions

- Only the contract owner can mint test tokens.
- Each holder can burn only its own token balance.
- `transferFrom` requires an explicit allowance from the token owner.
- All operations require a valid wallet signature and on-chain confirmation.
