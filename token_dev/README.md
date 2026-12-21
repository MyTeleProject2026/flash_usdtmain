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

## Backend TRON API

The backend reads the selected network and RPC from Render environment
variables. `TRON_NETWORK=testnet` and `TRON_TESTNET_ENABLED=true` are the
recommended testnet settings; keep `TRON_MAINNET_ENABLED=false`.

- `GET /api/token/balance?address=T...&contractAddress=T...`: TRC20 balance,
  metadata, raw units and decimal display. If `contractAddress` is omitted,
  the configured `TRON_CONTRACT_ADDRESS` is used.
- `GET /api/token/allowance?owner=T...&spender=T...&contractAddress=T...`:
  on-chain TRC20 allowance.
- `GET /api/token/native-balance?address=T...`: TRX balance, bandwidth and
  energy account resources.
- `GET /api/token/history?address=T...&limit=20`: confirmed account and TRC20
  history through the configured TronGrid-compatible API.
- `GET /api/token/transactions/:txID`: transaction lookup and confirmation.
- `POST /api/token/prepare/{transfer|approve|transferFrom|mint|burn}`: builds
  an unsigned transaction for the external wallet to review and sign. It never
  signs or broadcasts a transaction and never accepts private keys.

The optional `TRON_ALLOWED_CONTRACT_ADDRESSES` is a comma-separated contract
allowlist. Leave it blank to permit reads against any valid contract address on
the configured RPC; set it to restrict contract reads and transaction building.
The following transaction flags default to disabled and must be deliberately
enabled in Render: `TRON_TRANSFER_ENABLED`, `TRON_APPROVE_ENABLED`,
`TRON_TRANSFER_FROM_ENABLED`, `TRON_MINT_ENABLED`, and `TRON_BURN_ENABLED`.
The mint and burn function signatures can be set with
`TRON_MINT_FUNCTION` and `TRON_BURN_FUNCTION`; these must match the target
contract ABI exactly. Mint still requires the signing wallet to hold the
contract's mint permission, burn must be supported by the contract, and
transferFrom requires an existing allowance. An unsigned transaction is not a
successful transaction; the wallet must sign it and the chain must confirm it.

No simulation balance is returned by these endpoints. Any future simulated
balance must be presented separately and explicitly labelled as simulation.
