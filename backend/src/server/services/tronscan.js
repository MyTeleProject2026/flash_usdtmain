import { getTronWeb } from "./tronService.js";

// Read-only TRON client. Account creation and private-key custody stay in the
// user's wallet; this server must never generate, store, or return wallet keys.
export async function getAccount(address) {
  const tronWeb = getTronWeb();
  if (!tronWeb.isAddress(address)) throw new Error("Invalid TRON address");
  const [account, resources] = await Promise.all([
    tronWeb.trx.getAccount(address),
    tronWeb.trx.getAccountResources(address)
  ]);
  return { address, account, resources };
}
