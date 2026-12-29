const VexaPriceOracle = artifacts.require("VexaPriceOracle");

module.exports = async function(deployer) {
  const enabled = String(process.env.TRON_DEPLOY_PRICE_ORACLE || "").trim().toLowerCase();
  if (!["true", "1", "yes", "on"].includes(enabled)) {
    console.log("VexaPriceOracle deployment skipped. Set TRON_DEPLOY_PRICE_ORACLE=true to opt in.");
    return;
  }

  const initialOwner = String(process.env.TRON_ORACLE_INITIAL_OWNER_ADDRESS || "").trim();
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(initialOwner)) {
    throw new Error("Set TRON_ORACLE_INITIAL_OWNER_ADDRESS to the intended TRON owner/multisig address.");
  }

  await deployer.deploy(VexaPriceOracle, initialOwner);
  const deployed = await VexaPriceOracle.deployed();
  console.log("VexaPriceOracle deployed at:", deployed.address);
  console.log("Initial owner:", initialOwner);
};
