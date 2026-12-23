const FlashUSDT = artifacts.require("FlashUSDT");

module.exports = function(deployer) {
  deployer.deploy(FlashUSDT, 100); // Mint 100 initial tokens to the deployer (6 decimals)
};