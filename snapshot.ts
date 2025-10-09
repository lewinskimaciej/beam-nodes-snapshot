// ---- CONFIG ----
const SUBGRAPH_URL = "https://graph.onbeam.com/subgraphs/name/pos";
const PAGE_SIZE = 1000;

// If subgraph stores $BEAM as whole tokens, leave SCALE_BEAM = 1.
// If it stores in smallest units (like wei), set SCALE_BEAM = 1e18 to convert to whole $BEAM.
const SCALE_BEAM = 1;

// ---- TYPES ----
type Validation = {
  initialWeight: string;
  owner: string;
  status: string;
  unlocked: boolean;
  tokenIDs: string[];
};

type Delegation = {
  weight: string;
  owner: string;
  status: string;
  unlocked: boolean;
  endTime: string | null;
  tokenIDs: string[];
};

type Totals = {
  beam: number;   // total $BEAM (scaled)
  nodes: number;  // total Node NFTs
};

// ---- GRAPHQL ----
const VALIDATIONS_QUERY = `
query ($first:Int!, $skip:Int!) {
  validations(first: $first, skip: $skip, orderBy: startedAt, orderDirection: desc) {
    initialWeight
    owner
    status
    unlocked
    tokenIDs
  }
}
`;

const DELEGATIONS_QUERY = `
query ($first:Int!, $skip:Int!) {
  delegations(first: $first, skip: $skip, orderBy: startedAt, orderDirection: desc) {
    weight
    owner
    status
    unlocked
    endTime
    tokenIDs
  }
}
`;

// ---- HELPERS ----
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

async function fetchAllValidations(): Promise<Validation[]> {
  const out: Validation[] = [];
  let skip = 0;
  while (true) {
    const data = await graphRequest<{ validations: Validation[] }>(VALIDATIONS_QUERY, {
      first: PAGE_SIZE,
      skip,
    });
    const batch = data.validations ?? [];
    out.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    skip += PAGE_SIZE;
  }
  return out;
}

async function fetchAllDelegations(): Promise<Delegation[]> {
  const out: Delegation[] = [];
  let skip = 0;
  while (true) {
    const data = await graphRequest<{ delegations: Delegation[] }>(DELEGATIONS_QUERY, {
      first: PAGE_SIZE,
      skip,
    });
    const batch = data.delegations ?? [];
    out.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    skip += PAGE_SIZE;
  }
  return out;
}

function toNum(x: string | number | bigint): number {
  if (typeof x === "number") return x;
  if (typeof x === "bigint") return Number(x);
  return Number(x);
}

function formatTimestampForFilename(date = new Date()): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}-${mm}-${dd}-${hh}-${mi}-${ss}`;
}

function computeTier(beam: number, nodes: number): number {
  if (beam >= 1_000_000 || nodes >= 50) return 4;
  if (beam >= 100_000 || nodes >= 10) return 3;
  if (beam >= 10_000) return 2;
  if (beam >= 10) return 1;
  return 0;
}

// ---- MAIN ----
async function main() {
  console.log("Fetching validations...");
  const validations = await fetchAllValidations();

  console.log("Fetching delegations...");
  const delegations = await fetchAllDelegations();

  // Aggregate per owner only those still locked (unlocked === false)
  const perWallet = new Map<string, Totals>();

  const add = (owner: string, beamAdd: number, nodeAdd: number) => {
    const curr = perWallet.get(owner) ?? { beam: 0, nodes: 0 };
    curr.beam += beamAdd;
    curr.nodes += nodeAdd;
    perWallet.set(owner, curr);
  };

  // Include:
  // - Active validations/delegations OR Removed but still locked (unlocked === false).
  // - Exclude anything already unlocked.
  for (const v of validations) {
    if (!v.unlocked) {
      const beam = toNum(v.initialWeight) / SCALE_BEAM;
      const nodes = v.tokenIDs?.length ?? 0;
      add(v.owner, beam, nodes);
    }
  }

  for (const d of delegations) {
    if (!d.unlocked) {
      const beam = toNum(d.weight) / SCALE_BEAM;
      const nodes = d.tokenIDs?.length ?? 0;
      add(d.owner, beam, nodes);
    }
  }

  // Prepare rows
  const rows = Array.from(perWallet.entries()).map(([owner, { beam, nodes }]) => {
    const tier = computeTier(beam, nodes);
    return { owner, beam, nodes, tier };
  });

  // Sort (optional): by tier desc, then beam desc, then nodes desc
  rows.sort((a, b) => b.tier - a.tier || b.beam - a.beam || b.nodes - a.nodes);

  // Console output summary
  const tierCounts = rows.reduce(
    (acc, r) => {
      acc[r.tier] = (acc[r.tier] ?? 0) + 1;
      return acc;
    },
    {} as Record<number, number>
  );

  console.log("\n=== Snapshot Summary (locked stakes only) ===");
  console.log(`Total wallets: ${rows.length}`);
  console.log(
    `Tier counts: ` +
      [4, 3, 2, 1, 0]
        .map((t) => `T${t}: ${tierCounts[t] ?? 0}`)
        .join(" | ")
  );
  console.log("\nTop 10 by tier then $BEAM:");
  for (const r of rows.slice(0, 10)) {
    console.log(
      `- ${r.owner} | $BEAM=${r.beam} | NFTs=${r.nodes} | Tier=${r.tier}`
    );
  }

  // Write CSV
  const filename = `${formatTimestampForFilename()}.csv`;
  const header = "owner,beam,node_nfts,tier";
  const csvLines = rows.map((r) => `${r.owner},${r.beam},${r.nodes},${r.tier}`);
  const csv = [header, ...csvLines].join("\n");

  // Use fs only when running in Node
  const fs = await import("node:fs/promises");
  await fs.writeFile(filename, csv, "utf8");

  console.log(`\nCSV written: ${filename}`);
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
