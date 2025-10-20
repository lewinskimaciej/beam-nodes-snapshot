// Shared utilities for snapshot scripts

export const SUBGRAPH_URL = "https://graph.onbeam.com/subgraphs/name/pos";
export const PAGE_SIZE = 1000;

// ---------- Types ----------
export type Validation = {
  id: string;
  initialWeight: string;
  owner: string;
  unlocked: boolean;
  tokenIDs: string[];
};

export type Delegation = {
  id: string;
  weight: string;
  owner: string;
  unlocked: boolean;
  endTime: string | null;
  tokenIDs: string[];
};

// ---------- GraphQL ----------
export const VALIDATIONS_QUERY_CURSOR = `
query ($first:Int!, $afterId:String!, $block: Block_height) {
  validations(
    first: $first
    where: { id_gt: $afterId, unlocked: false }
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

export const DELEGATIONS_QUERY_CURSOR = `
query ($first:Int!, $afterId:String!, $block: Block_height) {
  delegations(
    first: $first
    where: { id_gt: $afterId, unlocked: false }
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

export const META_QUERY = `
query ($block: Block_height) {
  _meta(block: $block) {
    block { number hash }
  }
}
`;

// ---------- Helpers ----------
export function getBlockNumberFromArgs(): number | undefined {
  const i = process.argv.indexOf("--block");
  if (i > -1 && process.argv[i + 1]) {
    const n = Number(process.argv[i + 1]);
    if (!Number.isFinite(n)) throw new Error("Invalid --block value");
    return n;
  }
  if ((process.env as any).BLOCK_NUMBER) {
    const n = Number((process.env as any).BLOCK_NUMBER);
    if (!Number.isFinite(n)) throw new Error("Invalid BLOCK_NUMBER env");
    return n;
  }
  return undefined;
}

export async function graphRequest<T>(query: string, variables: Record<string, any>): Promise<T> {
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
  if ((json as any).errors) {
    throw new Error(`GraphQL error: ${JSON.stringify((json as any).errors)}`);
  }
  return (json as any).data as T;
}

export async function fetchMeta(blockNumber?: number): Promise<{ number: number; hash: string }> {
  const vars: Record<string, any> = {};
  if (typeof blockNumber === "number") vars.block = { number: blockNumber }; // include only when defined
  const data = await graphRequest<{ _meta: { block: { number: number; hash: string } } }>(
    META_QUERY,
    vars
  );
  console.info(`Fetched meta: ${JSON.stringify(data)}`);
  return data._meta.block;
}

export async function fetchAllValidations(blockNumber?: number): Promise<Validation[]> {
  const out: Validation[] = [];
  let afterId = "";
  while (true) {
    const vars: Record<string, any> = { first: PAGE_SIZE, afterId };
    if (typeof blockNumber === "number") vars.block = { number: blockNumber }; // omit otherwise
    const data = await graphRequest<{ validations: Validation[] }>(
      VALIDATIONS_QUERY_CURSOR,
      vars
    );
    const batch = (data as any).validations ?? [];
    if (batch.length === 0) break;
    out.push(...batch);
    afterId = batch[batch.length - 1].id;
    if (batch.length < PAGE_SIZE) break;
  }
  return out;
}

export async function fetchAllDelegations(blockNumber?: number): Promise<Delegation[]> {
  const out: Delegation[] = [];
  let afterId = "";
  while (true) {
    const vars: Record<string, any> = { first: PAGE_SIZE, afterId };
    if (typeof blockNumber === "number") vars.block = { number: blockNumber }; // omit otherwise
    const data = await graphRequest<{ delegations: Delegation[] }>(
      DELEGATIONS_QUERY_CURSOR,
      vars
    );
    const batch = (data as any).delegations ?? [];
    if (batch.length === 0) break;
    out.push(...batch);
    afterId = batch[batch.length - 1].id;
    if (batch.length < PAGE_SIZE) break;
  }
  return out;
}

export function tsForFilename(d = new Date()): string {
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
