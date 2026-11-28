const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { StandardMerkleTree } = require("@openzeppelin/merkle-tree");

const DAY = 24 * 60 * 60;
const ZERO = ethers.ZeroHash;

function buildTree(addresses) {
  return StandardMerkleTree.of(addresses.map((a) => [a]), ["address"]);
}

function proofFor(tree, address) {
  for (const [i, v] of tree.entries()) {
    if (v[0].toLowerCase() === address.toLowerCase()) return tree.getProof(i);
  }
  return [];
}

describe("PollFactoryV2 (voter lists)", function () {
  let factory, creator, alice, bob, carol, mallory;

  async function create(signer, { root = ZERO, voters = [], title = "Class rep", options = ["Ayesha", "Bilal"], duration = DAY } = {}) {
    const tx = await factory.connect(signer).createPoll(title, options, duration, root, voters);
    const receipt = await tx.wait();
    const logs = receipt.logs.map((l) => { try { return factory.interface.parseLog(l); } catch { return null; } }).filter(Boolean);
    const created = logs.find((e) => e.name === "PollCreated");
    const list = logs.find((e) => e.name === "VoterList");
    const poll = await ethers.getContractAt("PollV2", created.args.pollAddress);
    return { poll, list, receipt };
  }

  beforeEach(async function () {
    [creator, alice, bob, carol, mallory] = await ethers.getSigners();
    factory = await (await ethers.getContractFactory("PollFactoryV2")).deploy();
    await factory.waitForDeployment();
  });

  describe("open polls", function () {
    it("lets any wallet vote once with an empty proof", async function () {
      const { poll } = await create(creator);
      expect(await poll.isRestricted()).to.equal(false);
      expect(await poll.eligibleCount()).to.equal(0);
      await poll.connect(mallory).vote(1, []);
      await expect(poll.connect(mallory).vote(0, [])).to.be.revertedWithCustomError(poll, "AlreadyVoted");
      const [, counts] = await poll.getAllCandidates();
      expect(counts.map(Number)).to.deep.equal([0, 1]);
      expect(await poll.totalVotes()).to.equal(1);
    });

    it("records the poll as unrestricted and emits no voter list", async function () {
      const { list } = await create(creator);
      expect(list).to.equal(undefined);
      const [info] = await factory.getPolls(0, 1);
      expect(info.restricted).to.equal(false);
    });
  });

  describe("restricted polls", function () {
    let tree, voters;
    beforeEach(function () {
      voters = [alice.address, bob.address, carol.address];
      tree = buildTree(voters);
    });

    it("stores the root and count, and publishes the full list", async function () {
      const { poll, list } = await create(creator, { root: tree.root, voters });
      expect(await poll.isRestricted()).to.equal(true);
      expect(await poll.eligibilityRoot()).to.equal(tree.root);
      expect(await poll.eligibleCount()).to.equal(3);
      expect(list.args.voters).to.deep.equal(voters);
      // Anyone can rebuild the tree from the event and get the same root
      expect(buildTree([...list.args.voters]).root).to.equal(tree.root);
      const [info] = await factory.getPolls(0, 1);
      expect(info.restricted).to.equal(true);
      expect(info.createdBlock).to.be.greaterThan(0);
      expect(await poll.createdBlock()).to.equal(info.createdBlock);
    });

    it("lets a listed wallet vote exactly once", async function () {
      const { poll } = await create(creator, { root: tree.root, voters });
      const proof = proofFor(tree, bob.address);
      expect(await poll.isEligible(bob.address, proof)).to.equal(true);
      await expect(poll.connect(bob).vote(0, proof))
        .to.emit(poll, "VoteCast")
        .withArgs(bob.address, 0, "Ayesha");
      await expect(poll.connect(bob).vote(1, proof)).to.be.revertedWithCustomError(poll, "AlreadyVoted");
    });

    it("rejects a wallet that is not on the list", async function () {
      const { poll } = await create(creator, { root: tree.root, voters });
      await expect(poll.connect(mallory).vote(0, [])).to.be.revertedWithCustomError(poll, "NotEligible");
      expect(await poll.isEligible(mallory.address, [])).to.equal(false);
    });

    it("rejects someone reusing another voter's proof", async function () {
      const { poll } = await create(creator, { root: tree.root, voters });
      const aliceProof = proofFor(tree, alice.address);
      await expect(poll.connect(mallory).vote(0, aliceProof)).to.be.revertedWithCustomError(poll, "NotEligible");
    });

    it("rejects a proof from a different voter list", async function () {
      const { poll } = await create(creator, { root: tree.root, voters });
      const otherTree = buildTree([mallory.address, alice.address]);
      const forged = proofFor(otherTree, mallory.address);
      await expect(poll.connect(mallory).vote(0, forged)).to.be.revertedWithCustomError(poll, "NotEligible");
    });

    it("works with a single-voter list (empty proof)", async function () {
      const solo = buildTree([alice.address]);
      const { poll } = await create(creator, { root: solo.root, voters: [alice.address] });
      await poll.connect(alice).vote(1, proofFor(solo, alice.address));
      await expect(poll.connect(bob).vote(1, [])).to.be.revertedWithCustomError(poll, "NotEligible");
    });

    it("still enforces the voting window and candidate index", async function () {
      const { poll } = await create(creator, { root: tree.root, voters, duration: 120 });
      const proof = proofFor(tree, alice.address);
      await expect(poll.connect(alice).vote(5, proof)).to.be.revertedWithCustomError(poll, "InvalidCandidate");
      await time.increase(121);
      await expect(poll.connect(alice).vote(0, proof)).to.be.revertedWithCustomError(poll, "VotingEnded");
    });
  });

  describe("input checks", function () {
    it("rejects a root without voters, or voters without a root", async function () {
      const tree = buildTree([alice.address, bob.address]);
      await expect(factory.createPoll("T", ["A", "B"], DAY, tree.root, [])).to.be.revertedWith("Give a root and voters, or neither");
      await expect(factory.createPoll("T", ["A", "B"], DAY, ZERO, [alice.address])).to.be.revertedWith("Give a root and voters, or neither");
    });

    it("rejects more than MAX_VOTERS wallets", async function () {
      const many = Array.from({ length: 2001 }, (_, i) => ethers.getAddress("0x" + (i + 1).toString(16).padStart(40, "0")));
      const tree = buildTree(many);
      await expect(factory.createPoll("T", ["A", "B"], DAY, tree.root, many)).to.be.revertedWith("Too many voters");
    });

    it("keeps the original limits on title, candidates and duration", async function () {
      await expect(factory.createPoll("", ["A", "B"], DAY, ZERO, [])).to.be.revertedWith("Title must be 1-200 bytes");
      await expect(factory.createPoll("T", ["A"], DAY, ZERO, [])).to.be.revertedWith("Need 2-20 candidates");
      await expect(factory.createPoll("T", ["A", "B"], 30, ZERO, [])).to.be.revertedWith("Duration must be 1 minute to 365 days");
    });
  });

  describe("listing", function () {
    it("lists polls newest first and by creator, as in V1", async function () {
      await create(creator, { title: "First" });
      const tree = buildTree([alice.address, bob.address]);
      await create(alice, { title: "Second", root: tree.root, voters: [alice.address, bob.address] });
      expect(await factory.pollCount()).to.equal(2);
      const page = await factory.getPolls(0, 10);
      expect(page.map((p) => p.title)).to.deep.equal(["Second", "First"]);
      const mine = await factory.getPollsByCreator(alice.address);
      expect(mine.map((p) => p.title)).to.deep.equal(["Second"]);
    });
  });

  describe("gas", function () {
    it("reports create and vote costs", async function () {
      const open = await create(creator);
      const openVote = await (await open.poll.connect(alice).vote(0, [])).wait();

      const sizes = [10, 100, 2000];
      const rows = [];
      for (const n of sizes) {
        const list = Array.from({ length: n }, (_, i) => (i === 0 ? alice.address : ethers.getAddress("0x" + (i + 1).toString(16).padStart(40, "0"))));
        const t = buildTree(list);
        const r = await create(creator, { root: t.root, voters: list });
        const v = await (await r.poll.connect(alice).vote(0, proofFor(t, alice.address))).wait();
        rows.push({ voters: n, createGas: Number(r.receipt.gasUsed), voteGas: Number(v.gasUsed) });
      }
      console.log("      open poll: create", Number(open.receipt.gasUsed), "vote", Number(openVote.gasUsed));
      for (const r of rows) console.log(`      ${r.voters} voters: create ${r.createGas} vote ${r.voteGas}`);
      // A 2000-voter poll must fit well inside the 16.7M per-transaction gas cap (EIP-7825)
      expect(rows[2].createGas).to.be.lessThan(16_000_000);
    });
  });
});
