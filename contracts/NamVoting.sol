// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@semaphore-protocol/contracts/interfaces/ISemaphore.sol";
import "@semaphore-protocol/contracts/interfaces/ISemaphoreGroups.sol";

// NamVoting v2 (SC-1 to SC-8) with anonymous voting (ANON-4). Function names
// are kept from v1, including the misspelled voterRegisteration.
//
// Voters are members of a Semaphore group that this contract creates and is
// the admin of. Only a registrar can add a member (an identity commitment,
// after the voter passed the email OTP), and only during registration. A vote
// is a zero-knowledge proof of membership: it says "some verified voter chose
// contestant N" without saying which one, and its nullifier stops the same
// identity voting twice. A proof from anyone outside the group is rejected.
contract NamVoting is AccessControl {
	enum PHASE { reg, voting, done }

	struct Contestant {
		uint id;
		string name;
		string party;
		uint age;
		string qualification;
	}

	// SC-3: no record of who voted for whom
	struct Voter {
		bool isRegistered;
		bool hasVoted;
	}

	bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");
	bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");
	bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

	ISemaphore public immutable semaphore;
	uint public immutable groupId;
	// The proof's scope: ties a proof (and its nullifier) to this election, so a
	// proof made for another deployment can't be replayed here.
	uint public immutable electionId;

	PHASE public state;
	uint public contestantsCount;
	// Wallets that passed the email OTP. Kept so the app can show who is
	// registered; voting itself only checks the Semaphore group.
	mapping(address => Voter) public voters;

	mapping(uint => Contestant) private _contestants;
	// SC-5: tallies by contestant id, only readable through the getters once done
	mapping(uint => uint) private _votes;

	error WrongPhase(PHASE expected, PHASE actual);
	error NotRegistered();
	error AlreadyVoted();
	error InvalidContestant(uint id);
	error InvalidPhaseChange(PHASE from, PHASE to);
	error AlreadyRegistered(address voter);
	error AnonymousVotingOnly();
	error WrongElection(uint scope);

	event ContestantAdded(uint indexed id, string name);
	event VoterRegistered(address indexed voter);
	event VoterAdded(uint indexed groupId);   // no commitment here; Semaphore's MemberAdded has it
	event PhaseChanged(PHASE phase);
	// SC-4: no voter address. ANON-5: the nullifier is the voter's receipt.
	event VoteCast(uint indexed contestantId, uint nullifier);

	constructor(ISemaphore _semaphore) {
		_grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
		_grantRole(ADMIN_ROLE, msg.sender);
		semaphore = _semaphore;
		groupId = _semaphore.createGroup();   // this contract is the group admin
		electionId = uint(uint160(address(this)));
	}

	modifier inPhase(PHASE expected) {
		if (state != expected) revert WrongPhase(expected, state);
		_;
	}

	// Registrars register voters; admins may too (e.g. as a recovery tool).
	modifier onlyRegistrar() {
		if (!hasRole(REGISTRAR_ROLE, msg.sender) && !hasRole(ADMIN_ROLE, msg.sender)) {
			revert AccessControlUnauthorizedAccount(msg.sender, REGISTRAR_ROLE);
		}
		_;
	}

	function addContestant(string calldata _name, string calldata _party, uint _age, string calldata _qualification)
		external onlyRole(ADMIN_ROLE) inPhase(PHASE.reg)
	{
		contestantsCount++;
		_contestants[contestantsCount] = Contestant(contestantsCount, _name, _party, _age, _qualification);
		emit ContestantAdded(contestantsCount, _name);
	}

	function voterRegisteration(address user) external onlyRegistrar inPhase(PHASE.reg) {
		_register(user);
	}

	// SC-7: for the server, which registers voters after their email OTP
	function voterRegisterationBatch(address[] calldata users) external onlyRegistrar inPhase(PHASE.reg) {
		for (uint i = 0; i < users.length; i++) {
			_register(users[i]);
		}
	}

	// ANON-1: adds a verified voter's identity commitment to the voter group.
	// The registrar is the server, after the email OTP; it never stores the
	// commitment next to the user. Semaphore rejects 0, values outside the
	// field, and a commitment that is already a member.
	function addVoter(uint identityCommitment) external onlyRegistrar inPhase(PHASE.reg) {
		semaphore.addMember(groupId, identityCommitment);
		emit VoterAdded(groupId);
	}

	// SC-2: forward one step at a time, never back. The voter group can only
	// change during registration, so its root is fixed while voting is open.
	function changeState(PHASE x) external onlyRole(ADMIN_ROLE) {
		if (uint(x) != uint(state) + 1) revert InvalidPhaseChange(state, x);
		state = x;
		emit PhaseChanged(x);
	}

	// ANON-4: the address-based vote is switched off. It would put the voter's
	// wallet next to their choice on-chain (D11). Use castVote.
	function vote(uint) external pure {
		revert AnonymousVotingOnly();
	}

	// ANON-4: one vote per identity in the voter group. message = contestant
	// id, scope = electionId. Semaphore reverts if the proof is invalid, its
	// root isn't this group's, or its nullifier was already used. Anyone may
	// send it (normally the server's relayer, ANON-3): the proof, not the
	// sender, is what authorises the vote.
	function castVote(ISemaphore.SemaphoreProof calldata proof) external inPhase(PHASE.voting) {
		if (proof.scope != electionId) revert WrongElection(proof.scope);
		uint contestantId = proof.message;
		if (contestantId == 0 || contestantId > contestantsCount) revert InvalidContestant(contestantId);
		semaphore.validateProof(groupId, proof);
		_votes[contestantId]++;
		emit VoteCast(contestantId, proof.nullifier);
	}

	// How many verified identities are in the voter group.
	function voterCount() external view returns (uint) {
		return ISemaphoreGroups(address(semaphore)).getMerkleTreeSize(groupId);
	}

	// Same fields and order as the v1 public mapping getter; voteCount stays 0
	// until voting is over (SC-5).
	function contestants(uint id) external view returns (
		uint id_, string memory name, uint voteCount, string memory party, uint age, string memory qualification
	) {
		if (id == 0 || id > contestantsCount) revert InvalidContestant(id);
		Contestant storage c = _contestants[id];
		return (c.id, c.name, state == PHASE.done ? _votes[id] : 0, c.party, c.age, c.qualification);
	}

	// Vote totals; index 0 is contestant 1.
	function results() external view inPhase(PHASE.done) returns (uint[] memory totals) {
		totals = new uint[](contestantsCount);
		for (uint i = 0; i < contestantsCount; i++) {
			totals[i] = _votes[i + 1];
		}
	}

	function _register(address user) private {
		if (voters[user].isRegistered) revert AlreadyRegistered(user);
		voters[user].isRegistered = true;
		emit VoterRegistered(user);
	}
}
