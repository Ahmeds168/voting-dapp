// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PollV2} from "./PollV2.sol";

/// @title PollFactoryV2 - create open polls or polls limited to a voter list
/// @notice Same listing functions as PollFactory. For a restricted poll the
///         creator passes the Merkle root of the voter list and the list itself.
///         The list is not stored (that would cost too much gas); it is emitted in
///         the VoterList event so anyone can rebuild the tree, check it matches the
///         poll's root, and compute a proof. The root is what the poll enforces.
contract PollFactoryV2 {
    struct PollInfo {
        address pollAddress;
        address creator;
        string title;
        uint256 createdAt;
        bool restricted;
        uint256 createdBlock;
    }

    /// @notice Largest voter list accepted in one transaction
    uint256 public constant MAX_VOTERS = 2000;

    PollInfo[] private _polls;
    mapping(address => uint256[]) private _pollsByCreator;

    event PollCreated(
        address indexed pollAddress,
        address indexed creator,
        string title,
        uint256 indexed pollId
    );

    /// @notice The full voter list of a restricted poll, for rebuilding its Merkle tree
    event VoterList(address indexed pollAddress, bytes32 root, address[] voters);

    /// @notice Deploy a new poll. The caller becomes the poll's creator.
    /// @param eligibilityRoot Merkle root of `voters`, or zero for an open poll
    /// @param voters The voter list (empty for an open poll)
    /// @return pollAddress Address of the newly deployed poll
    function createPoll(
        string calldata title,
        string[] calldata candidateNames,
        uint256 durationInSeconds,
        bytes32 eligibilityRoot,
        address[] calldata voters
    ) external returns (address pollAddress) {
        require((eligibilityRoot == bytes32(0)) == (voters.length == 0), "Give a root and voters, or neither");
        require(voters.length <= MAX_VOTERS, "Too many voters");

        PollV2 poll = new PollV2(msg.sender, title, candidateNames, durationInSeconds, eligibilityRoot, voters.length);
        pollAddress = address(poll);

        uint256 pollId = _polls.length;
        _polls.push(
            PollInfo({
                pollAddress: pollAddress,
                creator: msg.sender,
                title: title,
                createdAt: block.timestamp,
                restricted: eligibilityRoot != bytes32(0),
                createdBlock: block.number
            })
        );
        _pollsByCreator[msg.sender].push(pollId);

        emit PollCreated(pollAddress, msg.sender, title, pollId);
        if (voters.length > 0) emit VoterList(pollAddress, eligibilityRoot, voters);
    }

    /// @notice Total number of polls ever created
    function pollCount() external view returns (uint256) {
        return _polls.length;
    }

    /// @notice Newest-first page of polls. offset 0 = the most recent poll.
    function getPolls(uint256 offset, uint256 limit) external view returns (PollInfo[] memory page) {
        uint256 total = _polls.length;
        if (offset >= total || limit == 0) return new PollInfo[](0);

        uint256 count = total - offset;
        if (count > limit) count = limit;

        page = new PollInfo[](count);
        for (uint256 i = 0; i < count; i++) {
            page[i] = _polls[total - 1 - offset - i];
        }
    }

    /// @notice Polls created by a specific wallet (oldest first)
    function getPollsByCreator(address creator) external view returns (PollInfo[] memory result) {
        uint256[] storage ids = _pollsByCreator[creator];
        result = new PollInfo[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) {
            result[i] = _polls[ids[i]];
        }
    }
}
