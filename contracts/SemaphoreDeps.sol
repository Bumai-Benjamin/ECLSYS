// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// ANON-0/ANON-4: makes Truffle compile the Semaphore contracts and write their
// build files (PoseidonT3, SemaphoreVerifier, Semaphore) so migrations can
// deploy them. Nothing is defined here.
import "poseidon-solidity/PoseidonT3.sol";
import "@semaphore-protocol/contracts/base/SemaphoreVerifier.sol";
import "@semaphore-protocol/contracts/Semaphore.sol";
