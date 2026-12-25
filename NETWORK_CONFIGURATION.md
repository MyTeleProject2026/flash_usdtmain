# Operator-managed network configuration

The backend is TRON/TRC-20-specific. It supports multiple independently configured TRON-compatible network profiles. It does not silently choose a network or supply RPC/API endpoints: Render environment variables are the source of truth.

## Required Render variables

- `TRON_NETWORKS_JSON`: JSON array of network profiles.
- `TRON_NETWORK`: optional default profile name; clients may request another enabled profile using the network query/body field.
- `TRON_NETWORK_ENABLED=true`: global master switch. A profile must also have `enabled: true` (or omit enabled).
- `TRON_MAINNET_ENABLED=true` and/or `TRON_TESTNET_ENABLED=true`: explicit gates for recognized mainnet and testnet profiles. Both default to disabled when absent. Custom profile names must still pass the global and profile-level gates.
- `JWT_SECRET`, `MONGODB_URI`, `FRONTEND_URL`: application settings.
- Provider credentials belong in Render secret variables, never in JSON literals.

Each profile supports:
`network`, optional `displayName` (or `label`), optional `networkType` (`mainnet`, `testnet`, `production`, or `devnet`), `chainId`, `rpcUrl`, `apiUrl`, `enabled`, `apiKeyEnv`, `apiKeyHeader`, `contractAddress`, `allowedContractAddresses`, `decimals`, `feeLimit`, `priceNetwork`, and `permissions`. The profile-specific `rpcUrl` takes precedence over legacy global/provider RPC variables. The Flutter app discovers the profile list at runtime and displays operator labels; it does not require network names to be compiled into the app.

Example shape (replace all placeholder values with operator-verified values):

```json
[
  {
    "network": "operator-network-one",
    "chainId": "OPERATOR_CHAIN_ID_ONE",
    "rpcUrl": "https://RPC_HOST_ONE",
    "apiUrl": "https://REST_API_HOST_ONE",
    "enabled": true,
    "apiKeyEnv": "TRON_PROVIDER_ONE_API_KEY",
    "apiKeyHeader": "TRON-PRO-API-KEY",
    "contractAddress": "VERIFIED_TOKEN_CONTRACT_ONE",
    "allowedContractAddresses": ["VERIFIED_TOKEN_CONTRACT_ONE", "ANOTHER_VERIFIED_CONTRACT_ONE"],
    "decimals": 6,
    "feeLimit": 100000000,
    "priceNetwork": "PROVIDER_NETWORK_SLUG_ONE",
    "permissions": {
      "TRON_BALANCE_READ_ENABLED": true,
      "TRON_TRANSACTION_HISTORY_ENABLED": true,
      "TRON_WRITES_ENABLED": true,
      "TRON_BALANCE_WRITE_ENABLED": true,
      "TRON_TRANSFER_ENABLED": true,
      "TRON_APPROVE_ENABLED": true,
      "TRON_TRANSFER_FROM_ENABLED": true,
      "TRON_BURN_ENABLED": false,
      "TRON_MINT_ENABLED": false
    }
  },
  {
    "network": "operator-network-two",
    "chainId": "OPERATOR_CHAIN_ID_TWO",
    "rpcUrl": "https://RPC_HOST_TWO",
    "apiUrl": "https://REST_API_HOST_TWO",
    "enabled": false,
    "apiKeyEnv": "TRON_PROVIDER_TWO_API_KEY",
    "apiKeyHeader": "TRON-PRO-API-KEY",
    "contractAddress": "VERIFIED_TOKEN_CONTRACT_TWO",
    "allowedContractAddresses": ["VERIFIED_TOKEN_CONTRACT_TWO"],
    "decimals": 6,
    "feeLimit": 100000000,
    "permissions": {
      "TRON_BALANCE_READ_ENABLED": true,
      "TRON_WRITES_ENABLED": false
    }
  }
]
```

The example names and addresses are placeholders, not usable network endpoints or contracts. Do not copy them as actual settings.

## Per-network permissions

The `permissions` object accepts the same feature-flag names as the global Render variables. A profile-level boolean overrides the corresponding global variable for that profile only. If a profile omits a permission, the global Render variable is used.

Supported flags include:
- Read: `TRON_BALANCE_READ_ENABLED`, `TRON_NATIVE_BALANCE_READ_ENABLED`, `TRON_ALLOWANCE_ENABLED`, `TRON_TOKEN_INFO_ENABLED`, `TRON_TRANSACTION_HISTORY_ENABLED`, `TRON_TRANSACTION_VERIFY_ENABLED`, `TRON_WALLET_CONNECT_ENABLED`, `TRON_BANDWIDTH_ENABLED`, `TRON_ENERGY_ENABLED`.
- Global writes: `TRON_WRITES_ENABLED`, `TRON_BALANCE_WRITE_ENABLED`, `TRON_NATIVE_BALANCE_WRITE_ENABLED`.
- Operations: `TRON_TRANSFER_ENABLED`, `TRON_TOKEN_WITHDRAW_ENABLED`, `TRON_TRX_TRANSFER_ENABLED`, `TRON_APPROVE_ENABLED`, `TRON_TRANSFER_FROM_ENABLED`, `TRON_MINT_ENABLED`, `TRON_BURN_ENABLED`.
- Contract policy: `TRON_CONTRACT_ALLOWLIST_ENABLED`.

For a write to be permitted, the global write switch, token/native write switch, and operation-specific switch must all permit it. `TRON_TESTNET_ONLY_WRITES=true` restricts writes to profiles identified as testnets; `TRON_MAINNET_ONLY_WRITES=true` restricts writes to profiles identified as mainnets. Do not enable both at once. Profile overrides do not bypass wallet signature checks, account authorization, contract methods, contract ownership, or chain execution rules.

## Token registry

`TRON_TOKENS_JSON` is a JSON array. Each entry supports `network`, `contractAddress`, `name`, `symbol`, `decimals`, `priceSource`, `priceNetwork`, `priceEnabled`, and `priceUsd`. Use a separate entry for each contract on each profile. Decimals are checked against the contract's on-chain value when available. A token symbol/name in configuration is display metadata, not proof of issuer identity.

## Operational notes

- RPC and REST API URLs must be HTTPS. The RPC URL is used for chain reads and transaction construction; the REST API URL is used for account history.
- Use `apiKeyEnv` to name a separate Render secret containing that profile's provider API key. Never place secret values in `TRON_NETWORKS_JSON`.
- Keep `TRON_CONTRACT_ALLOWLIST_ENABLED=true) unless you intentionally want to allow arbitrary token contracts. Profile allowlists and token registry entries are network-scoped.
- The API's selected network is explicit in responses and prepared transactions. Always submit the same network when checking balances, preparing, signing, broadcasting, and verifying.
- These profiles cover TRON-compatible networks only. Other blockchain families need separate adapters and transaction/signature verification implementations.
- Test-network assets can be used for actual transactions on their configured chain, but their balances are not redeemable USDT and must not be presented as spendable dollar value.
