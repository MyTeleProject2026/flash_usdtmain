# SwiftNodes TRON RPC integration

VexaWallet uses one SwiftNodes API key for the provider's documented TRON mainnet and testnet RPC endpoints.

## Render variables

Set these on the `VexaWallet-server` service:

```env
SWIFTNODES_API_KEY=<your private SwiftNodes API key>
SWIFTNODES_TRON_RPC_URL=https://rpc.swiftnodes.io/rpc/tron
SWIFTNODES_TRON_NILE_RPC_URL=https://rpc.swiftnodes.io/rpc/tron-nile
SWIFTNODES_TRON_SHASTA_RPC_URL=https://rpc.swiftnodes.io/rpc/tron-shasta
```

The backend sends the shared key in the `x-api-key` header only to `rpc.swiftnodes.io`. Never put this key in Flutter source, client responses, Git commits, or chat messages.

## Network selection

`TRON_NETWORK` and `TRON_NETWORKS_JSON` remain the source of truth for the active profile, chain identifier, contract address, token metadata, and operation permissions.

- Mainnet uses `SWIFTNODES_TRON_RPC_URL`.
- Nile uses `SWIFTNODES_TRON_NILE_RPC_URL`.
- Shasta uses `SWIFTNODES_TRON_SHASTA_RPC_URL`.
- If the matching SwiftNodes URL is not configured, the profile may use its own `rpcUrl`; testnet profiles may use `TRON_TESTNET_RPC_URL`, and other/custom profiles may use `TRON_RPC_URL`.
- The selected SwiftNodes URL path is checked against the selected profile to prevent cross-network routing.
- The same SwiftNodes API key is documented for mainnet and testnets.

## History API

`TRON_API_URL` remains a separate REST/indexer setting for transaction history. The SwiftNodes RPC URL is not automatically substituted for the history API. The SwiftNodes key is never forwarded to a different history API host. For TronGrid history, configure the matching network REST base URL and use its own `TRON-PRO-API-KEY` credential if required.

## Safety

Keep mainnet writes disabled while validating the provider:
- `TRON_MAINNET_ENABLED=false`
- `TRON_MAINNET_ONLY_WRITES=false`
- `TRON_WRITES_ENABLED=false`
- `TRON_TRANSFER_ENABLED=false`, `TRON_APPROVE_ENABLED=false`, `TRON_TRANSFER_FROM_ENABLED=false`, `TRON_MINT_ENABLED=false`, `TRON_BURN_ENABLED=false`, and `TRON_TRX_TRANSFER_ENABLED=false`

Test reads first. A successful RPC health check does not prove token contract compatibility, correct token address, or transaction finality. Actual on-chain writes should remain disabled until a dedicated testnet transaction flow is validated.
