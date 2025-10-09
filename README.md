# Installation

## Create working directory
mkdir beam-snapshot && cd beam-snapshot

## Initialize a Node project
npm init -y

## Install required dependencies
npm install typescript ts-node @types/node

## Create TypeScript config
npx tsc --init

# Usage

## 1. Run snapshot for the latest state
npx ts-node snapshot.ts

## 2. Run snapshot at a specific block
npx ts-node snapshot.ts --block 12345678

# Output
- Results are printed to the console:
- Total wallets processed
- Tier breakdown
- Top 10 wallets by stake

A CSV file is created in the same folder, e.g.:
```2025-10-09-16-42-30.csv```

### Notes:
- The subgraph currently retains a little over 500 blocks only. Expand this if possible (ask me or Martin)
