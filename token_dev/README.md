# MTP TRON Testnet Application

The Flutter client and Node/Express API provide authenticated TRON testnet reads and external-wallet-signed transaction flows. The app does not request, store, or transmit a wallet private key or mnemonic phrase.

## Network and Render configuration

Recommended testnet configuration (set values in Render's backend service):

- TRON_NETWORK=testnet
- TRON_TESTNET_ENABLED=true
- TRON_MAINNET_ENABLED=false
- TRON_CHAIN_ID=0xcd8690dc for Nile, or 0x94a9059e for Shasta
- TRON_RPC_URL: HTTPS RPC endpoint for the same testnet
- TRON_API_URL: TronGrid-compatible REST API root for the same testnet
- TRON_API_KEY: provider key, if required
- TRON_CONTRACT_ADDRESS: optional default TRC20 contract
- TRON_ALLOWED_CONTRACT_ADDRESSES: optional comma-separated contract allowlist
- TRON_DAPP_URL: public HTTPS app/DApp URL shown by TronLink
- TRON_WALLET_CALLBACK_URL: public HTTPS callback endpoint, normally https://YOUR_BACKEND/api/token/wallet/callback
- TRON_DAPP_NAME=MTP Test Wallet
- MONGODB_URI: persistent MongoDB connection string
- JWT_SECRET: random secret of at least 32 characters
- FRONTEND_URL: allowed frontend origin(s), comma-separated

Keep TRON_MAINNET_ENABLED=false for testnet-only operation. The default testnet chain ID is Nile; explicitly set Shasta's chain ID if using Shasta. The RPC URL, REST API URL, and chain ID must all refer to the same network. Do not commit API keys, deployment private keys, wallet keys, or mnemonic phrases. If a real private key was ever committed in repository history, rotate it; removing it from the latest source does not make it safe again.

## Read endpoints

All endpoints below except the public wallet callback require a valid app session (Authorization: Bearer JWT).

- GET /api/token/network: selected network and chain ID.
- GET /api/token/balance?address=T...&contractAddress=T...: TRC20 balance, name, symbol, decimals, raw units and formatted balance. The contract query parameter is optional when a default contract is configured.
- GET /api/token/allowance?owner=T...&spender=T...&contractAddress=T...: actual on-chain TRC20 allowance.
- GET /api/token/native-balance?address=T...: actual TRX balance, bandwidth usage/limits, and energy usage/limits.
- GET /api/token/history?address=T...&limit=20: confirmed account and TRC20 transaction history from the configured TronGrid-compatible REST API.
- GET /api/token/transactions/:txID: transaction lookup and execution status; only chain-confirmed successful transactions are stored as confirmed.
- GET /api/token/simulation/balance?address=T...: a separate simulation-only value. It is explicitly labelled as simulated and is never combined with on-chain balances. Enable with TRON_SIMULATION_ENABLED=true.

## External wallet and transaction operations

The Flutter app uses the TronLink mobile deep-link signing flow. The app asks the backend to create an expiring wallet request, launches TronLink, and polls the authenticated request status. TronLink returns the wallet address or a transaction hash through the configured HTTPS callback. The backend validates the request owner, chain, transaction ID integrity and callback transaction hash; it then checks the transaction against the configured chain. No private key or recovery phrase is sent to the backend.

- POST /api/token/wallet/connect: create a TronLink login/address request.
- POST /api/token/prepare/transfer: prepare an unsigned TRC20 transfer.
- POST /api/token/prepare/approve: prepare an unsigned TRC20 approval.
- POST /api/token/prepare/transferFrom: prepare an unsigned transferFrom. The connected signer must be the approved spender.
- POST /api/token/prepare/mint: prepare a configured mint call.
- POST /api/token/prepare/burn: prepare a configured burn call.
- POST /api/token/prepare/trx-transfer: prepare a native TRX transfer in SUN.
- POST /api/token/wallet/sign: create a TronLink transaction-sign request from a prepared unsigned transaction.
- GET /api/token/wallet/requests/:actionId: poll a wallet callback result.
- POST /api/token/wallet/callback: public callback endpoint used by TronLink.

The transaction feature flags default to disabled. Enable only the operations you intend to test:

- TRON_TRANSFER_ENABLED=true
- TRON_TRX_TRANSFER_ENABLED=true
- TRON_APPROVE_ENABLED=true
- TRON_TRANSFER_FROM_ENABLED=true
- TRON_MINT_ENABLED=true
- TRON_BURN_ENABLED=true

The custom mint/burn function signatures are configured by TRON_MINT_FUNCTION and TRON_BURN_FUNCTION; they must exactly match the target contract ABI. The repository-owned MTP Test Dollar contract intentionally exposes permissionless minting for test-only exercises: each user can mint to a recipient by submitting a real wallet-signed transaction. This does not change permissions on any other deployed contract. Existing deployments are immutable; redeploy the updated contract and set TRON_CONTRACT_ADDRESS to its new address before using permissionless mint. Burn is limited to the caller's own balance. transferFrom requires an existing allowance from the token owner to the connected spender. A wallet approval is not proof of a successful transaction: the app separately verifies the transaction on-chain.

## Render deployment configuration

This repository now includes a root Dockerfile for the backend and
frontend/my_app/render-build.sh for Flutter Web.

- Backend Web Service: use this repository, branch main, Docker runtime, root
  directory /, Dockerfile path ./Dockerfile, and health check /api/health.
- Flutter Static Site: use this repository, branch main, root directory
  frontend/my_app, build command bash render-build.sh, publish directory
  build/web, and build environment variable API_BASE_URL set to the deployed
  backend HTTPS URL.
- Set TRON_DAPP_URL to the public Flutter web URL and
  TRON_WALLET_CALLBACK_URL to the backend URL ending in
  /api/token/wallet/callback.
- Do not copy secrets into source control. Configure MONGODB_URI, JWT_SECRET,
  TRON_RPC_URL, TRON_API_URL, and TRON_API_KEY only in Render's secret
  environment settings.

The existing Render services must point to this repository and the exact
case-sensitive root directory above before these commits can be deployed
there. A successful GitHub Actions run does not itself prove a Render deploy
is live.

## Simulation settings

- TRON_SIMULATION_ENABLED=false by default
- TRON_SIMULATION_BALANCE=1000
- TRON_SIMULATION_TOKEN_SYMBOL=SIMUSD
- TRON_SIMULATION_TOKEN_DECIMALS=6

The simulation endpoint is read-only and displays a clearly marked configured demo amount. It is not an on-chain token, cannot be transferred, and is not presented as a wallet asset.

## Token contract notice

token_dev/contracts/FlashUSDT.sol is a custom test contract for MTP Test Dollar (TSTUSD). It is not Tether USD (USDT), is not affiliated with Tether, and is not a redeemable stablecoin. External token operations target the contract address supplied by the user or configured in the backend; mint and burn remain subject to each contract's actual ABI and permissions.
