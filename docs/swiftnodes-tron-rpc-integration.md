# SwiftNodes TRON RPC integration

VexaWallet can use one SwiftNodes API key for the SwiftNodes TRON mainnet RPC endpoint.

## Render variables

Set these on the `VexaWallet-server` service:

```env
SWIFTNODES_TRON_RPC_URL=https://rpc.swiftnodes.io/rpc/tron
SWIFTNODES_API_KEY=<your private SwiftNodes API key>
```

The backend sends the key in the `x-api-key` header. It never sends the key to the Flutter app or to a different provider host.

## Network selection

`TRON_NETWORK` and `TRON_NETWORKS_JSON` remain the source of truth for the active network, chain identifier, contract address, token metadata, and operation permissions.

- Mainnet profiles use `SWIFTNODES_TRON_RPC_URL` when it is configured. This provider URL takes precedence over the profile's old `rpcUrl` for mainnet.
- Nile and Shasta profiles must continue using their own profile `rpcUrl` or `TRON_TESTNET_RPC_URL`. They must not be routed to the SwiftNodes `/rpc/tron` mainnet endpoint.
- Other/custom profiles continue using their own profile `rpcUrl` or `TRON_RPC_URL`.
- A profile explicitly marked `isTestnet: true` is treated as a testnet even if its name is unusual. Conventional names `nile`, `shasta`, and `testnet` are also recognized.
- The same SwiftNodes key may be reused by SwiftNodes for networks it supports, but this code does not guess undocumented testnet endpoint slugs.

## History API

`TRON_API_URL` remains a separate REST/indexer setting for transaction history. The SwiftNodes RPC URL is not automatically substituted for the history API. A SwiftNodes key is sent only to `rpc.swiftnodes.io`; it is not forwarded to the host configured in `TRON_API_URL`.

## Safety

- Keep `TRON_MAINNET_ENABLED=false`, `TRON_MAINNET_ONLY_WRITES=false`, and all mainnet write-operation flags disabled while validating the provider.
- Test reads first. A successful RPC health check does not prove token contract compatibility, correct token address, or transaction finality.
- Never put `SWIFTNODES_API_KEY` in Flutter source, client responses, Git commits, or chat messages.
