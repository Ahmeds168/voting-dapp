// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title PollV2 - an on-chain poll that can be limited to a list of eligible wallets
/// @notice Created by PollFactoryV2. If `eligibilityRoot` is zero the poll is open
///         to every wallet, exactly like the original Poll. Otherwise only wallets
///         in the creator's voter list can vote, proven with a Merkle proof.
///         Either way each wallet can vote once.
/// @dev The voter list is a standard OpenZeppelin Merkle tree with one `address`
///      column, so leaf = keccak256(bytes.concat(keccak256(abi.encode(voter)))).
///      The factory publishes the full list in an event so anyone can rebuild the
///      tree, check it matches this root and compute their own proof.
contract PollV2 {
    struct Candidate {
        string name;
        uint256 voteCount;
    }

    /// @notice Lets the frontend tell V1 and V2 polls apart
    uint8 public constant VERSION = 2;

    address public immutable creator;
    /// @notice Merkle root of the voter list, or zero for an open poll
    bytes32 public immutable eligibilityRoot;
    /// @notice Number of wallets in the voter list (0 for an open poll)
    uint256 public immutable eligibleCount;
    /// @notice Block the poll was created in, where the factory's VoterList event is
    uint256 public immutable createdBlock;

    string public pollTitle;
    Candidate[] public candidates;
    uint256 public votingStart;
    uint256 public votingEnd;
    uint256 public totalVotes;

    mapping(address => bool) public hasVoted;

    event VoteCast(address indexed voter, uint256 indexed candidateIndex, string candidateName);

    error VotingNotStarted();
    error VotingEnded();
    error AlreadyVoted();
    error InvalidCandidate();
    error NotEligible();

    modifier onlyDuringVoting() {
        if (block.timestamp < votingStart) revert VotingNotStarted();
        if (block.timestamp > votingEnd) revert VotingEnded();
        _;
    }

    constructor(
        address _creator,
        string memory _title,
        string[] memory _candidateNames,
        uint256 _durationInSeconds,
        bytes32 _eligibilityRoot,
        uint256 _eligibleCount
    ) {
        require(bytes(_title).length > 0 && bytes(_title).length <= 200, "Title must be 1-200 bytes");
        require(_candidateNames.length >= 2 && _candidateNames.length <= 20, "Need 2-20 candidates");
        require(_durationInSeconds >= 60 && _durationInSeconds <= 365 days, "Duration must be 1 minute to 365 days");
        require((_eligibilityRoot == bytes32(0)) == (_eligibleCount == 0), "Root and voter count must match");

        creator = _creator;
        pollTitle = _title;
        eligibilityRoot = _eligibilityRoot;
        eligibleCount = _eligibleCount;
        createdBlock = block.number;
        votingStart = block.timestamp;
        votingEnd = block.timestamp + _durationInSeconds;

        for (uint256 i = 0; i < _candidateNames.length; i++) {
            require(
                bytes(_candidateNames[i]).length > 0 && bytes(_candidateNames[i]).length <= 100,
                "Candidate name must be 1-100 bytes"
            );
            candidates.push(Candidate({name: _candidateNames[i], voteCount: 0}));
        }
    }

    /// @notice Cast a vote. For an open poll pass an empty proof.
    /// @param _candidateIndex Index of the chosen candidate
    /// @param _proof Merkle proof that msg.sender is in the voter list
    function vote(uint256 _candidateIndex, bytes32[] calldata _proof) external onlyDuringVoting {
        if (hasVoted[msg.sender]) revert AlreadyVoted();
        if (_candidateIndex >= candidates.length) revert InvalidCandidate();
        if (!_isEligible(msg.sender, _proof)) revert NotEligible();

        hasVoted[msg.sender] = true;
        candidates[_candidateIndex].voteCount += 1;
        totalVotes += 1;

        emit VoteCast(msg.sender, _candidateIndex, candidates[_candidateIndex].name);
    }

    /// @notice True if this poll only accepts wallets from a voter list
    function isRestricted() external view returns (bool) {
        return eligibilityRoot != bytes32(0);
    }

    /// @notice Check a wallet and proof without sending a transaction
    function isEligible(address _voter, bytes32[] calldata _proof) external view returns (bool) {
        return _isEligible(_voter, _proof);
    }

    function _isEligible(address _voter, bytes32[] calldata _proof) internal view returns (bool) {
        if (eligibilityRoot == bytes32(0)) return true;
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(_voter))));
        return MerkleProof.verifyCalldata(_proof, eligibilityRoot, leaf);
    }

    function candidateCount() external view returns (uint256) {
        return candidates.length;
    }

    /// @notice Fetch all candidates and their vote counts in one call
    function getAllCandidates() external view returns (string[] memory names, uint256[] memory voteCounts) {
        uint256 len = candidates.length;
        names = new string[](len);
        voteCounts = new uint256[](len);
        for (uint256 i = 0; i < len; i++) {
            names[i] = candidates[i].name;
            voteCounts[i] = candidates[i].voteCount;
        }
    }

    function isVotingOpen() external view returns (bool) {
        return block.timestamp >= votingStart && block.timestamp <= votingEnd;
    }

    /// @notice Seconds remaining until voting ends (0 if already ended)
    function timeRemaining() external view returns (uint256) {
        if (block.timestamp >= votingEnd) return 0;
        return votingEnd - block.timestamp;
    }
}
