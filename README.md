## Installation

### Install required dependencies
```bash
npm install typescript ts-node @types/node
```

## Usage

### Run snapshot for the latest state
```bash
npx ts-node snapshot.ts
```

### Run snapshot at a specific block
```bash
npx ts-node snapshot.ts --block 12345678
```

## Output
- Results are printed to the console:
- Total wallets processed
- Tier breakdown
- Top 10 wallets by stake

A CSV file is created in the same folder, e.g.:

`2025-10-09-16-42-30.csv`

### Notes:
- The subgraph currently retains a little over 500 blocks only. Expand this if possible (ask me or Martin)
