const FlashUSDT = artifacts.require("FlashUSDT");

module.exports = function(deployer) {
  const initialSupply = String(process.env.TRON_INITIAL_SUPPLY || "").trim();
  if (!/^\d+$/.test(initialSupply)) {
    throw new Error("Set TRON_INITIAL_SUPPLY to a whole-token integer in the private deployment environment.");
  }
  deployer.deploy(FlashUSDT, initialSupply);
};
