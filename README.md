# Snowflake Bakery Warehouse Loader

This mini TypeScript project creates a five-table bakery analytics schema in an existing Snowflake database and loads seed data stored in JSON files.

## Contents
- `src/index.ts` — main script that creates tables and loads data.
- `data/*.json` — dimension and fact rows for the bakery scenario.
- `.env.example` — template for connection values.

## Prerequisites
1. Node.js 18+ and npm/yarn.
2. Snowflake database already created (as mentioned).
3. A warehouse and role with privileges to create schemas, tables, and insert data.

## Setup
```bash
cd /Users/diego/Documents/Code/strategy_test_snowflake
cp .env.example .env   # fill in every variable with your Snowflake values
npm install
```

## Running the loader
```bash
npm run start
```
The script will:
1. Connect using the credentials supplied in `.env`.
2. Ensure the target schema exists inside the provided database.
3. Create or replace each table (customers, products, suppliers, stores, sales).
4. Truncate and repopulate the tables from the JSON files under `data/`.

If you want to adjust the sample data, edit the JSON files and re-run `npm run start`.

## Customization tips
- Add more tables by editing `tableDefinitions` in `src/index.ts` and creating matching JSON.
- Adjust data types or clustering keys within `tableDefinitions`.
- Update the script to pull data from other sources (CSV, APIs) by swapping the `readJsonRows` helper.
