const PoseidonT3 = artifacts.require("PoseidonT3");
const SemaphoreVerifier = artifacts.require("SemaphoreVerifier");
const Semaphore = artifacts.require("Semaphore");
const NamVoting = artifacts.require("NamVoting");

// Test ETH the server's registrar and relayer accounts are topped up to, so
// they can pay gas. Ganache only; a fresh chain starts them at 0 when they are
// not Ganache's own accounts.
const MIN_BALANCE = web3.utils.toWei("10", "ether");

// ANON-4: Semaphore needs the Poseidon hash library linked in, and the
// verifier's address. NamVoting creates its voter group in Semaphore when it is
// deployed and is that group's admin, so only NamVoting can add members.
//
// SC-1: the deployer (accounts[0]) is the admin. The server's registrar and
// relayer accounts come from .env, or Ganache accounts[1] and [2].
module.exports = async function (deployer, network, accounts) {
  await deployer.deploy(PoseidonT3);
  await deployer.link(PoseidonT3, Semaphore);
  await deployer.deploy(SemaphoreVerifier);
  await deployer.deploy(Semaphore, SemaphoreVerifier.address);

  await deployer.deploy(NamVoting, Semaphore.address);
  const voting = await NamVoting.deployed();
  const registrar = process.env.REGISTRAR_ADDRESS || accounts[1];
  const relayer = process.env.RELAYER_ADDRESS || accounts[2];
  await voting.grantRole(await voting.REGISTRAR_ROLE(), registrar);
  await voting.grantRole(await voting.RELAYER_ROLE(), relayer);

  for (const account of [registrar, relayer]) {
    const balance = web3.utils.toBN(await web3.eth.getBalance(account));
    if (balance.lt(web3.utils.toBN(MIN_BALANCE))) {
      await web3.eth.sendTransaction({
        from: accounts[0], to: account, value: web3.utils.toBN(MIN_BALANCE).sub(balance).toString()
      });
    }
  }
};
