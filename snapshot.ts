import {
  getBlockNumberFromArgs,
  fetchMeta,
  fetchAllValidations,
  fetchAllDelegations,
  tsForFilename,
  Validation,
  Delegation,
} from "./common";

// If weights are already whole $BEAM, keep 1. If in smallest units, set to 1e18 (or your decimals).
const SCALE_BEAM = 1;

type Totals = { beam: number; nodes: number };

function toNum(x: string | number | bigint): number {
  if (typeof x === "number") return x;
  if (typeof x === "bigint") return Number(x);
  return Number(x);
}

function computeTier(beam: number, nodes: number): number {
  if (beam >= 1_000_000 || nodes >= 50) return 4;
  if (beam >= 100_000 || nodes >= 10) return 3;
  if (beam >= 10_000) return 2;
  if (beam >= 10) return 1;
  return 0;
}

// ---------- Main ----------
async function main() {
  const blockNumber = getBlockNumberFromArgs();

  // Print effective snapshot point
  const meta = await fetchMeta(blockNumber);
  console.log(
    blockNumber !== undefined
      ? `Snapshotting at block ${meta.number} (hash ${meta.hash})`
      : `Snapshotting at latest block ${meta.number} (hash ${meta.hash})`
  );

  console.log("Fetching validations (cursor)...");
  const validations = await fetchAllValidations(blockNumber);

  console.log("Fetching delegations (cursor)...");
  const delegations = await fetchAllDelegations(blockNumber);

  // Aggregate locked positions only
  const beamAndNodesPerWallet = new Map<string, Totals>();
    const add = (owner: string, beamAdd: number, nodeAdd: number) => {
        const curr = beamAndNodesPerWallet.get(owner) ?? { beam: 0, nodes: 0 };
        if (nodeAdd === 0) {
            // if we add a node, weight is set to 1M and we don't want that as Balance, so add only entries with 0 nodes
            curr.beam += beamAdd;
        }
        curr.nodes += nodeAdd;
        beamAndNodesPerWallet.set(owner, curr);
    };

  for (const v of validations) {
    if (!v.unlocked) {
        add(v.owner, toNum(v.initialWeight) / SCALE_BEAM, v.tokenIDs?.length ?? 0);
    }
  }

  for (const d of delegations) {
    if (!d.unlocked) {
        add(d.owner, toNum(d.weight) / SCALE_BEAM, d.tokenIDs?.length ?? 0);
    }
  }

  const rows = Array.from(beamAndNodesPerWallet.entries()).map(([owner, { beam, nodes }]) => ({
    owner,
    beam,
    nodes,
    tier: computeTier(beam, nodes),
  }));

  // Sort: tier desc, then $BEAM desc, then NFTs desc
  rows.sort((a, b) => b.tier - a.tier || b.beam - a.beam || b.nodes - a.nodes);

  // Console summary
  const tierCounts = rows.reduce<Record<number, number>>((acc, r) => {
    acc[r.tier] = (acc[r.tier] ?? 0) + 1;
    return acc;
  }, {});
  console.log("\n=== Snapshot Summary (locked stakes only) ===");
  if (blockNumber !== undefined) console.log(`As of block: ${blockNumber}`);
  console.log(`Total wallets: ${rows.length}`);
  console.log(`Tier counts: ${[4, 3, 2, 1, 0].map(t => `T${t}: ${tierCounts[t] ?? 0}`).join(" | ")}`);
  console.log("\nTop 10 by tier then $BEAM:");
  for (const r of rows.slice(0, 10)) {
    console.log(`- ${r.owner} | $BEAM=${r.beam} | NFTs=${r.nodes} | Tier=${r.tier}`);
  }

  // CSV output
  const filename = `${tsForFilename()}.csv`;
  const header = "owner,beam,node_nfts,tier";
  const lines = rows.map(r => `${r.owner},${r.beam},${r.nodes},${r.tier}`);
  const csv = [header, ...lines].join("\n");

  const fs = await import("node:fs/promises");
  await fs.writeFile(filename, csv, "utf8");
  console.log(`\nCSV written: ${filename}`);
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
