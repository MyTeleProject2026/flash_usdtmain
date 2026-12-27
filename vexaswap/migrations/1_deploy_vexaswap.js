const VexaSwapFactory = artifacts.require("VexaSwapFactory");
const VexaSwapRouter = artifacts.require("VexaSwapRouter");

module.exports = async function(deployer) {
  await deployer.deploy(VexaSwapFactory);
  const factory = await VexaSwapFactory.deployed();
  await deployer.deploy(VexaSwapRouter, factory.address);
};
