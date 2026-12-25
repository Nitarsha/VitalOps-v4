// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Stores fingerprints (hashes) of the VitalOps audit chain. No patient data is ever written here.
contract VitalOpsAnchor {
    address public owner;
    struct Anchor { bytes32 hash; uint256 index; uint256 timestamp; }
    Anchor[] public anchors;

    event Anchored(uint256 indexed id, bytes32 hash, uint256 index, uint256 timestamp);

    constructor() { owner = msg.sender; }

    function anchor(bytes32 hash, uint256 index) external {
        require(msg.sender == owner, "not owner");
        anchors.push(Anchor(hash, index, block.timestamp));
        emit Anchored(anchors.length - 1, hash, index, block.timestamp);
    }

    function count() external view returns (uint256) { return anchors.length; }

    function verify(bytes32 hash) external view returns (bool) {
        for (uint256 i = 0; i < anchors.length; i++) { if (anchors[i].hash == hash) return true; }
        return false;
    }
}
