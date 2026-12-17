// SPDX-License-Identifier: MIT
// AT-03 attacker: tries to re-enter NamVoting.castVote with the same proof,
// both directly inside one call and through every callback path a contract has
// (receive / fallback). Test-only; never part of the deployed system.
pragma solidity 0.8.24;

struct SemaphoreProof {
    uint256 merkleTreeDepth;
    uint256 merkleTreeRoot;
    uint256 nullifier;
    uint256 message;
    uint256 scope;
    uint256[8] points;
}

interface INamVoting {
    function castVote(SemaphoreProof calldata proof) external;
}

contract ReentrantVoter {
    INamVoting public target;
    SemaphoreProof internal saved;
    uint256 public reentries;

    constructor(address t) { target = INamVoting(t); }

    // Vote, then immediately re-enter castVote with the same proof in the same transaction.
    function attack(SemaphoreProof calldata p) external {
        saved = p;
        target.castVote(p);
        reentries++;
        target.castVote(saved);
    }

    // Re-enter only (second call alone), to show the first one on its own would count.
    function single(SemaphoreProof calldata p) external {
        target.castVote(p);
    }

    // Any callback into this contract re-enters castVote.
    receive() external payable { reentries++; target.castVote(saved); }
    fallback() external payable { reentries++; target.castVote(saved); }
}
