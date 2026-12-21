import TronWeb from "tronweb";
export function getNetworkConfig(){
 const network=String(process.env.TRON_NETWORK||"testnet").toLowerCase();
 if(!["mainnet","testnet"].includes(network))throw new Error("TRON_NETWORK must be mainnet or testnet");
 const enabled=network==="mainnet"?process.env.TRON_MAINNET_ENABLED==="true":process.env.TRON_TESTNET_ENABLED==="true";
 if(!enabled)throw new Error(`TRON ${network} is disabled by environment settings`);
 const fullHost=process.env.TRON_RPC_URL;if(!fullHost||!/^https:\/\//i.test(fullHost))throw new Error("TRON_RPC_URL must be an HTTPS endpoint");
 return {network,fullHost,contractAddress:process.env.TRON_CONTRACT_ADDRESS||process.env.FLASHUSDT_ADDRESS||"",decimals:Number(process.env.TRON_TOKEN_DECIMALS||6)};
}
export function getTronWeb(){const c=getNetworkConfig(),headers=process.env.TRON_API_KEY?{"TRON-PRO-API-KEY":process.env.TRON_API_KEY}:{};return new TronWeb({fullHost:c.fullHost,headers});}
export async function getTokenContract(){const config=getNetworkConfig();if(!config.contractAddress)throw new Error("TRON_CONTRACT_ADDRESS is not configured");const tronWeb=getTronWeb();if(!tronWeb.isAddress(config.contractAddress))throw new Error("TRON_CONTRACT_ADDRESS is invalid");return {tronWeb,config,contract:await tronWeb.contract().at(config.contractAddress)};}