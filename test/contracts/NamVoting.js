// NamVoting v2 (SC-1 to SC-8) with anonymous voting (ANON-4). Every test
// deploys its own NamVoting (on the migration's Semaphore) so the tests don't
// depend on each other's state; the first one checks the migration-deployed
// instance and its role grants.
const NamVoting = artifacts.require('NamVoting');
const Semaphore = artifacts.require('Semaphore');
const assert = require('assert');
const { expectRevert } = require('./helpers');
const { identities, proofFor } = require('./anon');

const PHASE = { reg: 0, voting: 1, done: 2 };
const ADMIN_ROLE = web3.utils.soliditySha3('ADMIN_ROLE');
const REGISTRAR_ROLE = web3.utils.soliditySha3('REGISTRAR_ROLE');
const RELAYER_ROLE = web3.utils.soliditySha3('RELAYER_ROLE');

contract('NamVoting', (accounts) => {
  const [ADMIN, REGISTRAR, RELAYER, V1, V2, V3, OUTSIDER] = accounts;
  let c;
  let semaphore;

  before(async () => {
    semaphore = await Semaphore.deployed();
  });

  beforeEach(async () => {
    c = await NamVoting.new(semaphore.address, { from: ADMIN });
    await c.grantRole(REGISTRAR_ROLE, REGISTRAR, { from: ADMIN });
  });

  async function addTwo() {
    await c.addContestant('Alice', 'Party A', 45, 'MSc', { from: ADMIN });
    await c.addContestant('Bob', 'Party B', 52, 'PhD', { from: ADMIN });
  }

  // Adds two contestants and `members` (Semaphore identities) to the voter
  // group, then opens voting.
  async function openVoting(members) {
    await addTwo();
    for (const m of members) await c.addVoter(m.commitment.toString(), { from: REGISTRAR });
    await c.changeState(PHASE.voting, { from: ADMIN });
  }

  async function scope() {
    return (await c.electionId()).toString();
  }

  // SC-1
  it('deployer has ADMIN_ROLE; accounts[1] has REGISTRAR_ROLE', async () => {
    const deployed = await NamVoting.deployed();
    assert.equal(await deployed.ADMIN_ROLE(), ADMIN_ROLE);
    assert.ok(await deployed.hasRole(ADMIN_ROLE, ADMIN));
    assert.ok(await deployed.hasRole(REGISTRAR_ROLE, process.env.REGISTRAR_ADDRESS || REGISTRAR));
    assert.ok(await deployed.hasRole(RELAYER_ROLE, process.env.RELAYER_ADDRESS || RELAYER));
  });

  it('a non-admin addContestant reverts AccessControlUnauthorizedAccount', async () => {
    await expectRevert(c.addContestant('X', 'P', 40, 'Q', { from: OUTSIDER }), 'AccessControlUnauthorizedAccount(address,bytes32)');
  });

  // SC-2, SC-4
  it('addContestant emits ContestantAdded and increments contestantsCount', async () => {
    const tx = await c.addContestant('Alice', 'Party A', 45, 'MSc', { from: ADMIN });
    const log = tx.logs.find((l) => l.event === 'ContestantAdded');
    assert.ok(log, 'ContestantAdded emitted');
    assert.equal(log.args.id.toString(), '1');
    assert.equal(log.args.name, 'Alice');
    assert.equal((await c.contestantsCount()).toString(), '1');
  });

  it('addContestant in voting reverts WrongPhase', async () => {
    await c.changeState(PHASE.voting, { from: ADMIN });
    await expectRevert(c.addContestant('X', 'P', 40, 'Q', { from: ADMIN }), 'WrongPhase(uint8,uint8)');
  });

  it('the registrar can voterRegisteration, emitting VoterRegistered', async () => {
    const tx = await c.voterRegisteration(V1, { from: REGISTRAR });
    const log = tx.logs.find((l) => l.event === 'VoterRegistered');
    assert.ok(log, 'VoterRegistered emitted');
    assert.equal(log.args.voter, V1);
    assert.equal((await c.voters(V1)).isRegistered, true);
  });

  it('the admin can also register a voter', async () => {
    await c.voterRegisteration(V1, { from: ADMIN });
    assert.equal((await c.voters(V1)).isRegistered, true);
  });

  it('a voter cannot register themselves', async () => {
    await expectRevert(c.voterRegisteration(V1, { from: V1 }), 'AccessControlUnauthorizedAccount(address,bytes32)');
  });

  it('registering twice reverts AlreadyRegistered', async () => {
    await c.voterRegisteration(V1, { from: REGISTRAR });
    await expectRevert(c.voterRegisteration(V1, { from: REGISTRAR }), 'AlreadyRegistered(address)');
  });

  it('registering during voting reverts WrongPhase', async () => {
    await c.changeState(PHASE.voting, { from: ADMIN });
    await expectRevert(c.voterRegisteration(V1, { from: REGISTRAR }), 'WrongPhase(uint8,uint8)');
  });

  // SC-7
  it('a batch of 3 registers all 3', async () => {
    const tx = await c.voterRegisterationBatch([V1, V2, V3], { from: REGISTRAR });
    assert.equal(tx.logs.filter((l) => l.event === 'VoterRegistered').length, 3);
    for (const v of [V1, V2, V3]) assert.equal((await c.voters(v)).isRegistered, true);
  });

  it('a non-registrar batch reverts', async () => {
    await expectRevert(c.voterRegisterationBatch([V1], { from: OUTSIDER }), 'AccessControlUnauthorizedAccount(address,bytes32)');
  });

  // SC-2: one step forward only
  it('changeState(2) from reg reverts InvalidPhaseChange', async () => {
    await expectRevert(c.changeState(PHASE.done, { from: ADMIN }), 'InvalidPhaseChange(uint8,uint8)');
  });

  it('changeState(0) from voting reverts InvalidPhaseChange', async () => {
    await c.changeState(PHASE.voting, { from: ADMIN });
    await expectRevert(c.changeState(PHASE.reg, { from: ADMIN }), 'InvalidPhaseChange(uint8,uint8)');
  });

  it('a non-admin changeState reverts', async () => {
    await expectRevert(c.changeState(PHASE.voting, { from: REGISTRAR }), 'AccessControlUnauthorizedAccount(address,bytes32)');
  });

  it('changeState emits PhaseChanged', async () => {
    const tx = await c.changeState(PHASE.voting, { from: ADMIN });
    const log = tx.logs.find((l) => l.event === 'PhaseChanged');
    assert.equal(log.args.phase.toString(), String(PHASE.voting));
    assert.equal((await c.state()).toString(), String(PHASE.voting));
  });

  // ANON-1: the voter group
  it('deploying creates a voter group that the contract administers', async () => {
    const groupId = await c.groupId();
    assert.equal(await semaphore.getGroupAdmin(groupId), c.address);
    assert.equal((await c.voterCount()).toString(), '0');
    assert.equal((await c.electionId()).toString(), web3.utils.toBN(c.address).toString());
  });

  it('the registrar can addVoter; the commitment joins the group', async () => {
    const [a] = identities(1);
    const tx = await c.addVoter(a.commitment.toString(), { from: REGISTRAR });
    assert.ok(tx.logs.find((l) => l.event === 'VoterAdded'), 'VoterAdded emitted');
    assert.ok(await semaphore.hasMember(await c.groupId(), a.commitment.toString()));
    assert.equal((await c.voterCount()).toString(), '1');
  });

  it('VoterAdded carries no commitment and no address', async () => {
    const [a] = identities(1);
    const tx = await c.addVoter(a.commitment.toString(), { from: REGISTRAR });
    const log = tx.logs.find((l) => l.event === 'VoterAdded');
    for (const v of Object.values(log.args)) {
      assert.notEqual(String(v), a.commitment.toString());
      assert.ok(!/0x[0-9a-fA-F]{40}/.test(String(v)));
    }
  });

  it('a voter or outsider cannot add themselves to the group', async () => {
    const [a] = identities(1);
    await expectRevert(c.addVoter(a.commitment.toString(), { from: OUTSIDER }), 'AccessControlUnauthorizedAccount(address,bytes32)');
  });

  it('nobody but NamVoting can add members to its group directly', async () => {
    const [a] = identities(1);
    await expectRevert(semaphore.addMember(await c.groupId(), a.commitment.toString(), { from: ADMIN }),
      'Semaphore__CallerIsNotTheGroupAdmin()');
  });

  it('adding the same commitment twice reverts', async () => {
    const [a] = identities(1);
    await c.addVoter(a.commitment.toString(), { from: REGISTRAR });
    await expectRevert(c.addVoter(a.commitment.toString(), { from: REGISTRAR }), 'LeafAlreadyExists()');
  });

  it('addVoter during voting reverts WrongPhase', async () => {
    await openVoting(identities(1));
    const [b] = identities(1);
    await expectRevert(c.addVoter(b.commitment.toString(), { from: REGISTRAR }), 'WrongPhase(uint8,uint8)');
  });

  // ANON-4: the address-based vote is off
  it('vote(id) always reverts AnonymousVotingOnly, even for a registered wallet', async () => {
    await addTwo();
    await c.voterRegisterationBatch([V1], { from: REGISTRAR });
    await c.changeState(PHASE.voting, { from: ADMIN });
    await expectRevert(c.vote(1, { from: V1 }), 'AnonymousVotingOnly()');
  });

  it('expectRevert tells custom errors apart', async () => {
    let failed = false;
    try {
      await expectRevert(c.vote(1, { from: OUTSIDER }), 'AlreadyVoted()');
    } catch (e) {
      failed = true;
    }
    assert.ok(failed, 'an AnonymousVotingOnly revert must not satisfy expectRevert(..., AlreadyVoted())');
  });

  // ANON-4, SC-3, SC-4: a member's proof counts, from any sender
  it("a group member's proof sent by the relayer counts, and VoteCast has no address", async () => {
    const members = identities(2);
    await openVoting(members);
    const proof = await proofFor(members[0], members, 2, await scope());
    const tx = await c.castVote(proof, { from: RELAYER });
    const log = tx.logs.find((l) => l.event === 'VoteCast');
    assert.equal(log.args.contestantId.toString(), '2');
    assert.equal(log.args.nullifier.toString(), proof.nullifier);
    for (const v of Object.values(log.args)) {
      assert.ok(!/0x[0-9a-fA-F]{40}/.test(String(v)), 'VoteCast must not carry an address: ' + v);
    }
    const sent = await web3.eth.getTransaction(tx.tx);
    assert.equal(sent.from.toLowerCase(), RELAYER.toLowerCase(), 'the voter wallet is not in the transaction');
  });

  // ANON-4, SC-6: unverified identities can't vote
  it('a proof from an identity outside the group reverts', async () => {
    const members = identities(2);
    await openVoting(members);
    const [outsider] = identities(1);
    const fakeGroup = [...members, outsider];
    const proof = await proofFor(outsider, fakeGroup, 1, await scope());
    await expectRevert(c.castVote(proof, { from: OUTSIDER }), 'Semaphore__MerkleTreeRootIsNotPartOfTheGroup()');
  });

  it('a tampered proof (contestant changed) reverts InvalidProof', async () => {
    const members = identities(1);
    await openVoting(members);
    const proof = await proofFor(members[0], members, 1, await scope());
    proof.message = '2';
    await expectRevert(c.castVote(proof, { from: RELAYER }), 'Semaphore__InvalidProof()');
  });

  // ANON-4, SC-6: one vote per identity
  it('reusing a nullifier reverts, even for another contestant', async () => {
    const members = identities(1);
    await openVoting(members);
    const s = await scope();
    await c.castVote(await proofFor(members[0], members, 1, s), { from: RELAYER });
    const second = await proofFor(members[0], members, 2, s);
    await expectRevert(c.castVote(second, { from: RELAYER }), 'Semaphore__YouAreUsingTheSameNullifierTwice()');
  });

  it('a proof made for another election reverts WrongElection', async () => {
    const members = identities(1);
    await openVoting(members);
    const proof = await proofFor(members[0], members, 1, '12345');
    await expectRevert(c.castVote(proof, { from: RELAYER }), 'WrongElection(uint256)');
  });

  it('castVote during reg reverts WrongPhase', async () => {
    const members = identities(1);
    await addTwo();
    await c.addVoter(members[0].commitment.toString(), { from: REGISTRAR });
    const proof = await proofFor(members[0], members, 1, await scope());
    await expectRevert(c.castVote(proof, { from: RELAYER }), 'WrongPhase(uint8,uint8)');
  });

  it('castVote for contestant 0 or count+1 reverts InvalidContestant', async () => {
    const members = identities(1);
    await openVoting(members);
    const s = await scope();
    await expectRevert(c.castVote(await proofFor(members[0], members, 0, s), { from: RELAYER }), 'InvalidContestant(uint256)');
    await expectRevert(c.castVote(await proofFor(members[0], members, 3, s), { from: RELAYER }), 'InvalidContestant(uint256)');
  });

  // SC-5
  it('during voting the counts stay hidden; after done, results() shows them', async () => {
    const members = identities(3);
    await openVoting(members);
    const s = await scope();
    await c.castVote(await proofFor(members[0], members, 1, s), { from: RELAYER });
    await c.castVote(await proofFor(members[1], members, 2, s), { from: RELAYER });
    await c.castVote(await proofFor(members[2], members, 1, s), { from: OUTSIDER });
    assert.equal((await c.contestants(1)).voteCount.toString(), '0');
    await expectRevert(c.results(), 'WrongPhase(uint8,uint8)');
    await c.changeState(PHASE.done, { from: ADMIN });
    assert.deepEqual((await c.results()).map(String), ['2', '1']);
    assert.equal((await c.contestants(1)).voteCount.toString(), '2');
    assert.equal((await c.contestants(1)).name, 'Alice');
  });

  it('contestants(id) for an unknown id reverts InvalidContestant', async () => {
    await expectRevert(c.contestants(1), 'InvalidContestant(uint256)');
  });

  // SC-3
  it('voters(addr) returns exactly 2 fields', async () => {
    await c.voterRegisteration(V1, { from: REGISTRAR });
    const v = await c.voters(V1);
    const positional = Object.keys(v).filter((k) => /^\d+$/.test(k));
    assert.deepEqual(positional, ['0', '1']);
    assert.equal(v.isRegistered, true);
    assert.equal(v.hasVoted, false);
  });
});
