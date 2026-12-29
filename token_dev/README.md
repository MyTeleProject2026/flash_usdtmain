# VexaWallet TRON integration

The Flutter client and Node/Express API read their network, RPC endpoint, REST endpoint, chain identifier, contract address and transaction permissions from environment variables configured by the operator.

## Render configuration

Set these values on the backend service in Render. The application does not select a provider or endpoint automatically.

- TRON_NETWORK: operator-defined network identifier.
- TRON_NETWORK_ENABLED: master switch for the configured network.
- TRON_CHAIN_ID: identifier that matches the configured node.
- TRON_RPC_URL: HTTPS node endpoint used for contract reads, transaction preparation, broadcast and receipt verification.
- TRON_API_URL: optional HTTPS REST API base used for account history. History reports a configuration error when this value is absent.
- TRON_API_KEY and TRON_API_KEY_HEADER: optional provider credential and its header name, both supplied by the operator.
- TRON_CONTRACT_ADDRESS: default contract address.
- TRON_ALLOWED_CONTRACT_ADDRESSES: comma-separated additional contract addresses.
- TRON_CONTRACT_ALLOWLIST_ENABLED: when enabled, the configured default and globally listed addresses are accepted. A valid custom token that an authenticated user has added to their own token list can also be used by that user; this exception does not grant permissions to other accounts.
- TRON_TOKEN_DECIMALS: fallback decimal precision when the contract does not return it.
- TRON_FEE_LIMIT: maximum transaction fee limit.
- TRON_DAPP_URL and TRON_WALLET_CALLBACK_URL: wallet connection and signing callback URLs.
- MONGODB_URI, JWT_SECRET and FRONTEND_URL: application configuration.

No RPC or REST provider URL is embedded in the application configuration. No chain is selected by source-code defaults. Supply the network and both endpoints yourself in Render.

## Read permissions

- TRON_BALANCE_READ_ENABLED controls token balance reads.
- TRON_NATIVE_BALANCE_READ_ENABLED controls native balance reads.
- TRON_ALLOWANCE_ENABLED controls allowance reads.
- TRON_TOKEN_INFO_ENABLED controls token metadata reads.
- TRON_TRANSACTION_HISTORY_ENABLED controls history retrieval.
- TRON_TRANSACTION_VERIFY_ENABLED controls transaction receipt verification.

## Write permissions

Every write operation must pass the active network check and the global TRON_WRITES_ENABLED=true master switch. When the global switch is enabled, each operation-specific switch inherits that decision if it is omitted. Set an individual operation switch explicitly to false to keep that operation blocked.

Token actions and native transfers still require the matching wallet authorization, valid transaction data, and any permissions enforced by the deployed smart contract.

Individual action switches:

- TRON_TRANSFER_ENABLED
- TRON_TOKEN_WITHDRAW_ENABLED
- TRON_TRX_TRANSFER_ENABLED
- TRON_APPROVE_ENABLED
- TRON_TRANSFER_FROM_ENABLED
- TRON_MINT_ENABLED
- TRON_BURN_ENABLED

Set any switch to false to block the corresponding operation. The environment-variable switches control application access; they do not change the rules enforced by a deployed smart contract.

## Transaction authorization

The backend creates unsigned transactions. The connected wallet signs them, and the configured node broadcasts and verifies them. The backend does not need the user's private key.

A wallet signature proves authorization by that wallet, not permission to call every contract method. A mint operation still requires the target contract to expose the configured method and authorize the caller. A transferFrom operation still requires sufficient on-chain allowance. A burn operation must match the target contract's burn interface and rules. Environment variables cannot override smart-contract execution rules or grant permissions that the contract does not implement.

Configure TRON_MINT_FUNCTION and TRON_BURN_FUNCTION only when their signatures match the selected contract ABI.

## Endpoints

- GET /api/token/network
- GET /api/token/balance
- GET /api/token/metadata
- GET /api/token/native-balance
- GET /api/token/allowance
- GET /api/token/history
- GET /api/token/transactions
- GET /api/token/transactions/:txID
- POST /api/token/prepare/:action
- POST /api/token/wallet/connect
- POST /api/token/wallet/sign
- POST /api/token/transactions/:txID/broadcast

Authenticated routes require a valid app session. The wallet callback is the callback endpoint configured for the wallet integration.

## Existing token contract integration

The existing `contracts/FlashUSDT.sol` is a test-network token named **MTP Test Dollar (TSTUSD)**. It is not official Tether USD, is not affiliated with Tether, and has no guaranteed USD redemption or market value. Do not label this contract or its balances as official USDT.

The contract implements the TRC-20 read/write interface plus `owner`, `mint(address,uint256)`, `burn(uint256)` and `transferOwnership(address)`. The backend's standard TRC-20 fallback ABI exposes these existing contract methods so the existing balance, allowance, transfer, approve, transferFrom, mint and burn transaction builders can target a deployed instance. The contract itself still enforces its own execution rules. A registered custom token can use the app's existing transfer, approve, transferFrom, mint and burn transaction builders without being added to the global contract allowlist. The global TRON_WRITES_ENABLED switch, per-operation switches, authenticated-account wallet match, wallet signature, fee limit, and on-chain contract rules still apply. Standard TRC-20 tokens generally do not define mint or burn; those actions work only when the selected contract actually implements the configured method.

After deploying the contract to the network selected by Render, register its returned contract address in the existing `TRON_CONTRACT_ADDRESS` setting or the existing `TRON_TOKENS_JSON` array. Configure its actual on-chain precision as `6` decimals. A configured `TRON_TOKEN_PRICE_USD=1` is only an operator-entered display valuation; it does not create liquidity, redemption rights or a market price.

### Existing source and artifact consistency

The checked-in `build/contracts/FlashUSDT.json` and `migrations/build/contracts/FlashUSDT.json` artifacts contain embedded Solidity source that differs from the current `contracts/FlashUSDT.sol`. Their ABI/bytecode therefore must not be treated as a build of the current source. Regenerate both existing artifact directories from the current Solidity sources with the project's pinned Solidity 0.8.0 compiler and TronBox before using the artifact bytecode for deployment. Do not manually edit bytecode or deploy the stale artifact.

The `token_dev` package includes a Solidity parser check for all existing contract source files. It validates syntax, not bytecode equivalence or deployment.

The existing `token_dev/package.json` exposes `npm run compile` and `npm run migrate`. Install the TRON-compatible TronBox CLI in the deployment/build environment before running those commands (the current TronBox 4.13 release requires Node.js 24 or newer). The repository's backend CI validates Solidity syntax and JSON artifact structure; it does not deploy contracts.

Deployment requires these private environment values: `TRON_NETWORK`, `TRON_RPC_URL`, `TRON_CHAIN_ID`, `TRON_DEPLOYER_PRIVATE_KEY`, and `TRON_INITIAL_SUPPLY`. `TRON_INITIAL_SUPPLY` is a whole-token integer passed to the existing constructor; the deployment migration no longer embeds a fixed supply. Never commit deployer keys or provider credentials.

## Contract deployment configuration

Contract deployment tooling reads TRON_NETWORK, TRON_RPC_URL, TRON_CHAIN_ID and TRON_DEPLOYER_PRIVATE_KEY from the deployment environment. Never commit a private key, provider credential, wallet key or recovery phrase. The deployment key should be stored only in a private secret manager and should be rotated if it was ever committed to repository history.

## Render services

The existing backend and Flutter frontend services can continue using this repository and the existing main branch. Set API_BASE_URL in the frontend build environment to the backend URL. Set TRON_DAPP_URL to the public frontend URL and TRON_WALLET_CALLBACK_URL to the backend callback URL.


## Optional VexaPriceOracle deployment

The public oracle source is maintained at `../oracle/contracts/VexaPriceOracle.sol` and imported into TronBox through `contracts/VexaPriceOracle.sol`. The source uses Solidity pragma `^0.8.0`, matching this repository's configured compiler.

Migration `migrations/3_deploy_price_oracle.js` is disabled by default. To opt in during a planned deployment, set:

- `TRON_DEPLOY_PRICE_ORACLE=true`
- `TRON_ORACLE_INITIAL_OWNER_ADDRESS=<intended TRON owner address>`

The existing deployment variables are still required: `TRON_NETWORK`, `TRON_RPC_URL`, `TRON_CHAIN_ID`, and `TRON_DEPLOYER_PRIVATE_KEY`. On a fresh migration run, migration 2 also still requires `TRON_INITIAL_SUPPLY` for the separate test token. If migrations 1 and 2 are already recorded, use the installed TronBox CLI's documented migration-range option to execute only migration 3. Verify the selected network and migration status before running anything.

Use Nile first. Do not run the migration on Mainnet until the Solidity source, compiler output, constructor owner, deployed bytecode and contract behavior have been independently reviewed. Deploying the oracle does not authorize a reporter or publish any token price.
