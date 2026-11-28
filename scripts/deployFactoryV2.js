const hre = require("hardhat");

async function main() {
  console.log(`Deploying PollFactoryV2 to ${hre.network.name}...`);

  const Factory = await hre.ethers.getContractFactory("PollFactoryV2");
  const factory = await Factory.deploy();
  await factory.waitForDeployment();

  const address = await factory.getAddress();
  console.log("\n✅ PollFactoryV2 deployed to:", address);
  console.log("\nNext: put this address in frontend/src/contract-config.js as DEPLOYED_FACTORY_V2_ADDRESS");
  console.log("(or set VITE_FACTORY_V2_ADDRESS in Vercel), then push.");
  if (hre.network.name === "sepolia") {
    console.log(`\nVerify it on Etherscan:\n  npx hardhat verify --network sepolia ${address}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
