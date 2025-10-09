const SUBGRAPH_URL = "https://graph.onbeam.com/subgraphs/name/pos";
const PAGE_SIZE = 1000;

// If weights are already whole $BEAM, keep 1. If in smallest units, set to 1e18 (or your decimals).
const SCALE_BEAM = 1;

// ---------- Types ----------
type Validation = {
  id: string;
  initialWeight: string;
  owner: string;
  unlocked: boolean;
  tokenIDs: string[];
};

type Delegation = {
  id: string;
  weight: string;
  owner: string;
  unlocked: boolean;
  endTime: string | null;
  tokenIDs: string[];
};

type Totals = { beam: number; nodes: number };

// ---------- GraphQL ----------
const VALIDATIONS_QUERY_CURSOR = `
query ($first:Int!, $afterId:String!, $block: Block_height) {
  validations(
    first: $first
    where: { id_gt: $afterId }
    orderBy: id
    orderDirection: asc
    block: $block
  ) {
    id
    initialWeight
    owner
    unlocked
    tokenIDs
  }
}
`;

const DELEGATIONS_QUERY_CURSOR = `
query ($first:Int!, $afterId:String!, $block: Block_height) {
  delegations(
    first: $first
    where: { id_gt: $afterId }
    orderBy: id
    orderDirection: asc
    block: $block
  ) {
    id
    weight
    owner
    unlocked
    endTime
    tokenIDs
  }
}
`;

const META_QUERY = `
query ($block: Block_height) {
  _meta(block: $block) {
    block { number hash }
  }
}
`;

// ---------- Helpers ----------
function getBlockNumberFromArgs(): number | undefined {
  const i = process.argv.indexOf("--block");
  if (i > -1 && process.argv[i + 1]) {
    const n = Number(process.argv[i + 1]);
    if (!Number.isFinite(n)) throw new Error("Invalid --block value");
    return n;
  }
  if (process.env.BLOCK_NUMBER) {
    const n = Number(process.env.BLOCK_NUMBER);
    if (!Number.isFinite(n)) throw new Error("Invalid BLOCK_NUMBER env");
    return n;
  }
  return undefined;
}

async function graphRequest<T>(query: string, variables: Record<string, any>): Promise<T> {
  const res = await fetch(SUBGRAPH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Graph request failed: ${res.status} ${res.statusText} – ${text}`);
  }
  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL error: ${JSON.stringify(json.errors)}`);
  }
  return json.data as T;
}

async function fetchMeta(blockNumber?: number): Promise<{ number: number; hash: string }> {
  const vars: Record<string, any> = {};
  if (typeof blockNumber === "number") vars.block = { number: blockNumber }; // include only when defined
  const data = await graphRequest<{ _meta: { block: { number: number; hash: string } } }>(
    META_QUERY,
    vars
  );
  return data._meta.block;
}

async function fetchAllValidations(blockNumber?: number): Promise<Validation[]> {
  const out: Validation[] = [];
  let afterId = "";
  while (true) {
    const vars: Record<string, any> = { first: PAGE_SIZE, afterId };
    if (typeof blockNumber === "number") vars.block = { number: blockNumber }; // omit otherwise
    const data = await graphRequest<{ validations: Validation[] }>(
      VALIDATIONS_QUERY_CURSOR,
      vars
    );
    const batch = data.validations ?? [];
    if (batch.length === 0) break;
    out.push(...batch);
    afterId = batch[batch.length - 1].id;
    if (batch.length < PAGE_SIZE) break;
  }
  return out;
}

async function fetchAllDelegations(blockNumber?: number): Promise<Delegation[]> {
  const out: Delegation[] = [];
  let afterId = "";
  while (true) {
    const vars: Record<string, any> = { first: PAGE_SIZE, afterId };
    if (typeof blockNumber === "number") vars.block = { number: blockNumber }; // omit otherwise
    const data = await graphRequest<{ delegations: Delegation[] }>(
      DELEGATIONS_QUERY_CURSOR,
      vars
    );
    const batch = data.delegations ?? [];
    if (batch.length === 0) break;
    out.push(...batch);
    afterId = batch[batch.length - 1].id;
    if (batch.length < PAGE_SIZE) break;
  }
  return out;
}

function toNum(x: string | number | bigint): number {
  if (typeof x === "number") return x;
  if (typeof x === "bigint") return Number(x);
  return Number(x);
}

function tsForFilename(d = new Date()): string {
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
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
  const perWallet = new Map<string, Totals>();
  const add = (owner: string, beamAdd: number, nodeAdd: number) => {
    const curr = perWallet.get(owner) ?? { beam: 0, nodes: 0 };
    curr.beam += beamAdd;
    curr.nodes += nodeAdd;
    perWallet.set(owner, curr);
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

  const rows = Array.from(perWallet.entries()).map(([owner, { beam, nodes }]) => ({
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
