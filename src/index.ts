import dotenv from 'dotenv';
import snowflake from 'snowflake-sdk';
import path from 'node:path';
import { promises as fs } from 'node:fs';

dotenv.config();

type ColumnDefinition = {
  name: string;
  property: string;
  type: string;
};

type TableDefinition = {
  name: string;
  columns: ColumnDefinition[];
  dataFile: string;
  clusterBy?: string;
};

const REQUIRED_ENV_VARS = [
  'SNOWFLAKE_ACCOUNT',
  'SNOWFLAKE_USERNAME',
  'SNOWFLAKE_PASSWORD',
  'SNOWFLAKE_ROLE',
  'SNOWFLAKE_WAREHOUSE',
  'SNOWFLAKE_DATABASE',
  'SNOWFLAKE_SCHEMA'
] as const;

type EnvConfig = Record<(typeof REQUIRED_ENV_VARS)[number], string> & {
  SNOWFLAKE_APPLICATION_NAME?: string;
};

const envConfig = loadEnvConfig();

const tableDefinitions: TableDefinition[] = [
  {
    name: 'DIM_CUSTOMERS',
    dataFile: 'dim_customers.json',
    columns: [
      { name: 'CUSTOMER_ID', property: 'customer_id', type: 'NUMBER' },
      { name: 'CUSTOMER_NAME', property: 'customer_name', type: 'VARCHAR' },
      { name: 'LOYALTY_TIER', property: 'loyalty_tier', type: 'VARCHAR' },
      { name: 'CITY', property: 'city', type: 'VARCHAR' },
      { name: 'JOINED_AT', property: 'joined_at', type: 'DATE' }
    ]
  },
  {
    name: 'DIM_PRODUCTS',
    dataFile: 'dim_products.json',
    columns: [
      { name: 'PRODUCT_ID', property: 'product_id', type: 'NUMBER' },
      { name: 'PRODUCT_NAME', property: 'product_name', type: 'VARCHAR' },
      { name: 'CATEGORY', property: 'category', type: 'VARCHAR' },
      { name: 'PRICE', property: 'price', type: 'NUMBER(10,2)' },
      { name: 'IS_GLUTEN_FREE', property: 'is_gluten_free', type: 'BOOLEAN' }
    ]
  },
  {
    name: 'DIM_SUPPLIERS',
    dataFile: 'dim_suppliers.json',
    columns: [
      { name: 'SUPPLIER_ID', property: 'supplier_id', type: 'NUMBER' },
      { name: 'SUPPLIER_NAME', property: 'supplier_name', type: 'VARCHAR' },
      { name: 'LEAD_TIME_DAYS', property: 'lead_time_days', type: 'NUMBER' },
      { name: 'STATE', property: 'state', type: 'VARCHAR' }
    ]
  },
  {
    name: 'DIM_STORES',
    dataFile: 'dim_stores.json',
    columns: [
      { name: 'STORE_ID', property: 'store_id', type: 'NUMBER' },
      { name: 'STORE_NAME', property: 'store_name', type: 'VARCHAR' },
      { name: 'OPENED_AT', property: 'opened_at', type: 'DATE' },
      { name: 'CITY', property: 'city', type: 'VARCHAR' },
      { name: 'SQUARE_FEET', property: 'square_feet', type: 'NUMBER' }
    ]
  },
  {
    name: 'FACT_SALES',
    dataFile: 'fact_sales.json',
    clusterBy: 'SALE_DATE',
    columns: [
      { name: 'SALE_ID', property: 'sale_id', type: 'NUMBER' },
      { name: 'SALE_DATE', property: 'sale_date', type: 'DATE' },
      { name: 'STORE_ID', property: 'store_id', type: 'NUMBER' },
      { name: 'CUSTOMER_ID', property: 'customer_id', type: 'NUMBER' },
      { name: 'PRODUCT_ID', property: 'product_id', type: 'NUMBER' },
      { name: 'QUANTITY', property: 'quantity', type: 'NUMBER' },
      { name: 'UNIT_PRICE', property: 'unit_price', type: 'NUMBER(10,2)' },
      { name: 'PAYMENT_METHOD', property: 'payment_method', type: 'VARCHAR' }
    ]
  }
];

async function main(): Promise<void> {
  const connection = snowflake.createConnection({
    account: envConfig.SNOWFLAKE_ACCOUNT,
    username: envConfig.SNOWFLAKE_USERNAME,
    password: envConfig.SNOWFLAKE_PASSWORD,
    warehouse: envConfig.SNOWFLAKE_WAREHOUSE,
    role: envConfig.SNOWFLAKE_ROLE,
    database: envConfig.SNOWFLAKE_DATABASE,
    application: envConfig.SNOWFLAKE_APPLICATION_NAME ?? 'bakery_schema_loader'
  });

  await connect(connection);
  console.log('Connected to Snowflake.');

  await execute(connection, `USE DATABASE ${formatIdentifier(envConfig.SNOWFLAKE_DATABASE)}`);
  await execute(connection, `CREATE SCHEMA IF NOT EXISTS ${formatIdentifier(envConfig.SNOWFLAKE_DATABASE, envConfig.SNOWFLAKE_SCHEMA)}`);
  await execute(connection, `USE SCHEMA ${formatIdentifier(envConfig.SNOWFLAKE_DATABASE, envConfig.SNOWFLAKE_SCHEMA)}`);

  for (const table of tableDefinitions) {
    console.log(`\nPreparing ${table.name}...`);
    await createTable(connection, table);
    await loadData(connection, table);
  }

  connection.destroy((err) => {
    if (err) {
      console.error('Error closing connection', err);
    } else {
      console.log('\nSnowflake connection closed.');
    }
  });
}

async function createTable(connection: snowflake.Connection, table: TableDefinition): Promise<void> {
  const columnsDdl = table.columns.map((column) => `  ${column.name} ${column.type}`).join(',\n');
  const clusterClause = table.clusterBy ? ` CLUSTER BY (${table.clusterBy})` : '';
  const ddl = `CREATE OR REPLACE TABLE ${formatIdentifier(envConfig.SNOWFLAKE_SCHEMA, table.name)} (\n${columnsDdl}\n)${clusterClause}`;
  await execute(connection, ddl);
  await execute(connection, `TRUNCATE TABLE ${formatIdentifier(envConfig.SNOWFLAKE_SCHEMA, table.name)}`);
  console.log(`Created and truncated ${table.name}.`);
}

async function loadData(connection: snowflake.Connection, table: TableDefinition): Promise<void> {
  const rows = await readJsonRows(table.dataFile);
  if (!rows.length) {
    console.log(`No rows found for ${table.name}; skipping inserts.`);
    return;
  }

  const colList = table.columns.map((col) => col.name).join(', ');
  const placeholders = `(${table.columns.map(() => '?').join(', ')})`;
  const valuesClause = Array(rows.length).fill(placeholders).join(', ');
  const sql = `INSERT INTO ${formatIdentifier(envConfig.SNOWFLAKE_SCHEMA, table.name)} (${colList}) VALUES ${valuesClause}`;
  const binds: snowflake.Bind[] = rows.flatMap((row) =>
    table.columns.map((col) => {
      const value = (row as Record<string, unknown>)[col.property];
      return (value ?? null) as unknown as snowflake.Bind;
    })
  );

  await execute(connection, sql, binds);
  console.log(`Loaded ${rows.length} rows into ${table.name}.`);
}

async function readJsonRows(fileName: string): Promise<Array<Record<string, unknown>>> {
  const filePath = path.resolve(__dirname, '..', 'data', fileName);
  const raw = await fs.readFile(filePath, 'utf-8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected array in ${fileName}`);
  }
  return parsed;
}

function loadEnvConfig(): EnvConfig {
  const config: Partial<EnvConfig> = {};
  for (const key of REQUIRED_ENV_VARS) {
    const value = process.env[key];
    if (!value) {
      throw new Error(`Missing required environment variable ${key}`);
    }
    config[key] = value;
  }
  if (process.env.SNOWFLAKE_APPLICATION_NAME) {
    config.SNOWFLAKE_APPLICATION_NAME = process.env.SNOWFLAKE_APPLICATION_NAME;
  }
  return config as EnvConfig;
}

async function connect(connection: snowflake.Connection): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    connection.connect((err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

async function execute(connection: snowflake.Connection, sqlText: string, binds?: snowflake.Binds): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    connection.execute({
      sqlText,
      binds,
      complete: (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      }
    });
  });
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function formatIdentifier(...parts: string[]): string {
  return parts.map(quoteIdentifier).join('.');
}

main().catch((error) => {
  console.error('Failed to load bakery schema:', error);
  process.exitCode = 1;
});
