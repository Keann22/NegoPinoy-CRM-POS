/**
 * Read-only production schema exporter for Portfolio Demo Mode.
 *
 * Queries ONLY PostgreSQL system catalogs (pg_catalog, information_schema,
 * pg_indexes, pg_policies, storage.buckets) via the Supabase Management API
 * and writes `scripts/demo/demo-schema.sql`. Zero user table rows are ever read.
 *
 * Usage:
 *   npx tsx scripts/demo/export-demo-schema.ts
 *   npx tsx scripts/demo/export-demo-schema.ts --from-dir <dir>
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config();

const fromDirIdx = process.argv.indexOf('--from-dir');
const FROM_DIR = fromDirIdx !== -1 ? process.argv[fromDirIdx + 1] : undefined;

const ACCESS_TOKEN = process.env.SUPABASE_ACCESS_TOKEN?.trim();
const PROJECT_REF = (process.env.SUPABASE_PROJECT_REF || 'sgkjdtwqqbrpmrfukhja').trim();

if (!FROM_DIR && !ACCESS_TOKEN) {
  console.error('Missing SUPABASE_ACCESS_TOKEN in .env.local or environment (or pass --from-dir <dir>).');
  process.exit(1);
}

function readCatalogJson<T extends Record<string, unknown>>(dir: string, name: string): T[] {
  const filePath = path.join(dir, `${name}.json`);
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (raw.startsWith('[')) {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed as T[];
  }
  let textToSearch = raw;
  if (raw.startsWith('{')) {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && 'result' in parsed && typeof (parsed as { result: unknown }).result === 'string') {
      textToSearch = (parsed as { result: string }).result;
    }
  }
  const match = textToSearch.match(/<untrusted-data-[^>]+>\s*(\[[\s\S]*\])\s*<\/untrusted-data-[^>]+>/);
  if (!match || !match[1]) {
    throw new Error(`Could not extract <untrusted-data> JSON array from ${filePath}`);
  }
  const inner = JSON.parse(match[1]) as unknown;
  if (!Array.isArray(inner)) {
    throw new Error(`Extracted inner payload from ${filePath} is not an array`);
  }
  return inner as T[];
}

function sanitizeDemoSchemaSql(sql: string): string {
  return sql
    .replace(/0917 186 9554/g, '0917 000 0001')
    .replace(/0923 290 2128/g, '0917 000 0002')
    .replace(/Keneth Ornos/g, 'Demo Owner')
    .replace(/Danna Ornos/g, 'Demo Cashier');
}

async function runReadOnlyQuery<T extends Record<string, unknown>>(query: string): Promise<T[]> {
  const url = `https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Management API ${res.status}: ${body.slice(0, 400)}`);
  }

  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error(`Unexpected query response shape: ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data as T[];
}

function qi(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function ql(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

interface ExtRow {
  extname: string;
  schema_name: string;
  [key: string]: unknown;
}

interface SeqRow {
  sequencename: string;
  data_type: string;
  start_value: number;
  min_value: number;
  max_value: number;
  increment_by: number;
  cycle: boolean;
  [key: string]: unknown;
}

interface ColRow {
  table_name: string;
  relrowsecurity: boolean;
  attnum: number;
  attname: string;
  col_type: string;
  attnotnull: boolean;
  attidentity: string;
  attgenerated: string;
  default_expr: string | null;
  [key: string]: unknown;
}

interface ConstraintRow {
  table_name: string;
  conname: string;
  contype: string;
  condef: string;
  [key: string]: unknown;
}

interface IndexRow {
  tablename: string;
  indexname: string;
  indexdef: string;
  [key: string]: unknown;
}

interface FuncRow {
  proname: string;
  funcdef: string;
  [key: string]: unknown;
}

interface TriggerRow {
  table_name: string;
  tgname: string;
  tgdef: string;
  [key: string]: unknown;
}

interface PolicyRow {
  tablename: string;
  policyname: string;
  permissive: string;
  roles: string[] | string;
  cmd: string;
  qual: string | null;
  with_check: string | null;
  [key: string]: unknown;
}

interface BucketRow {
  id: string;
  name: string;
  public: boolean;
  [key: string]: unknown;
}

function parsePgArray(val: string[] | string): string[] {
  if (Array.isArray(val)) return val;
  if (!val || val === '{}') return [];
  const trimmed = val.replace(/^\{|\}$/g, '');
  if (!trimmed) return [];
  return trimmed.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
}

async function loadCatalog<T extends Record<string, unknown>>(name: string, query: string): Promise<T[]> {
  if (FROM_DIR) {
    return readCatalogJson<T>(FROM_DIR, name);
  }
  return runReadOnlyQuery<T>(query);
}

async function main() {
  console.log(
    FROM_DIR
      ? `Building schema from catalog JSON files in ${FROM_DIR}...`
      : `Exporting read-only schema from Supabase project ${PROJECT_REF}...`,
  );

  const extensions = await loadCatalog<ExtRow>('extensions', `
    SELECT e.extname, n.nspname AS schema_name
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname NOT IN ('plpgsql')
    ORDER BY e.extname;
  `);

  const sequences = await loadCatalog<SeqRow>('sequences', `
    SELECT s.sequencename, s.data_type::text, s.start_value, s.min_value, s.max_value, s.increment_by, s.cycle
    FROM pg_sequences s
    JOIN pg_class c ON c.relname = s.sequencename
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = s.schemaname
    WHERE s.schemaname = 'public'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = c.oid AND d.deptype = 'i'
      )
    ORDER BY s.sequencename;
  `);

  const columns = await loadCatalog<ColRow>('columns', `
    SELECT
      c.relname AS table_name,
      c.relrowsecurity,
      a.attnum,
      a.attname,
      pg_catalog.format_type(a.atttypid, a.atttypmod) AS col_type,
      a.attnotnull,
      a.attidentity::text AS attidentity,
      a.attgenerated::text AS attgenerated,
      pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND a.attnum > 0
      AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum;
  `);

  const constraints = await loadCatalog<ConstraintRow>('constraints', `
    SELECT
      c.relname AS table_name,
      con.conname,
      con.contype::text AS contype,
      pg_get_constraintdef(con.oid, true) AS condef
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND con.contype IN ('p', 'u', 'c', 'f')
    ORDER BY con.contype, c.relname, con.conname;
  `);

  const indexes = await loadCatalog<IndexRow>('indexes', `
    SELECT i.tablename, i.indexname, i.indexdef
    FROM pg_indexes i
    JOIN pg_class ic ON ic.relname = i.indexname
    JOIN pg_namespace n ON n.oid = ic.relnamespace AND n.nspname = i.schemaname
    WHERE i.schemaname = 'public'
      AND NOT EXISTS (
        SELECT 1 FROM pg_constraint con WHERE con.conindid = ic.oid
      )
    ORDER BY i.tablename, i.indexname;
  `);

  const functions = await loadCatalog<FuncRow>('functions', `
    SELECT p.proname, pg_get_functiondef(p.oid) AS funcdef
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind IN ('f', 'p')
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = p.oid AND d.deptype = 'e'
      )
    ORDER BY p.proname, p.oid;
  `);

  const triggers = await loadCatalog<TriggerRow>('triggers', `
    SELECT c.relname AS table_name, t.tgname, pg_get_triggerdef(t.oid, true) AS tgdef
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
    ORDER BY c.relname, t.tgname;
  `);

  const policies = await loadCatalog<PolicyRow>('policies', `
    SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname;
  `);

  const buckets = await loadCatalog<BucketRow>('buckets', `
    SELECT id, name, public FROM storage.buckets ORDER BY id;
  `);

  const lines: string[] = [];
  lines.push('-- ============================================================================');
  lines.push('-- NegoPinoy CRM POS — Portfolio Demo Schema Export');
  lines.push('-- Generated from system catalogs only (zero user rows / zero PII).');
  lines.push('-- Run in your SEPARATE Free Demo Supabase project SQL Editor.');
  lines.push('-- ============================================================================');
  lines.push('');
  lines.push('SET statement_timeout = 0;');
  lines.push('SET lock_timeout = 0;');
  lines.push('SET check_function_bodies = false;');
  lines.push('');

  lines.push('-- 1. Extensions');
  for (const ext of extensions) {
    lines.push(`CREATE EXTENSION IF NOT EXISTS ${qi(ext.extname)} WITH SCHEMA ${qi(ext.schema_name)};`);
  }
  lines.push('');

  lines.push('-- 2. Standalone Sequences');
  for (const seq of sequences) {
    const cycleSql = seq.cycle ? 'CYCLE' : 'NO CYCLE';
    lines.push(
      `CREATE SEQUENCE IF NOT EXISTS public.${qi(seq.sequencename)} AS ${seq.data_type} INCREMENT BY ${seq.increment_by} MINVALUE ${seq.min_value} MAXVALUE ${seq.max_value} START WITH ${seq.start_value} ${cycleSql};`,
    );
  }
  lines.push('');

  // Group columns by table
  const tablesMap = new Map<string, { rls: boolean; cols: ColRow[] }>();
  for (const col of columns) {
    let entry = tablesMap.get(col.table_name);
    if (!entry) {
      entry = { rls: col.relrowsecurity, cols: [] };
      tablesMap.set(col.table_name, entry);
    }
    entry.cols.push(col);
  }

  lines.push(`-- 3. Tables (${tablesMap.size})`);
  for (const [tableName, { cols }] of tablesMap) {
    lines.push(`CREATE TABLE IF NOT EXISTS public.${qi(tableName)} (`);
    const colDefs = cols.map((c) => {
      const parts = [`  ${qi(c.attname)}`, c.col_type];
      if (c.attidentity === 'a') {
        parts.push('GENERATED ALWAYS AS IDENTITY');
      } else if (c.attidentity === 'd') {
        parts.push('GENERATED BY DEFAULT AS IDENTITY');
      } else if (c.attgenerated === 's' && c.default_expr) {
        parts.push(`GENERATED ALWAYS AS (${c.default_expr}) STORED`);
      } else if (c.default_expr) {
        parts.push(`DEFAULT ${c.default_expr}`);
      }
      if (c.attnotnull) {
        parts.push('NOT NULL');
      }
      return parts.join(' ');
    });
    lines.push(colDefs.join(',\n'));
    lines.push(');');
    lines.push('');
  }

  const pkUk = constraints.filter((c) => c.contype === 'p' || c.contype === 'u');
  const checks = constraints.filter((c) => c.contype === 'c');
  const fks = constraints.filter((c) => c.contype === 'f');

  lines.push(`-- 4. Primary Key & Unique Constraints (${pkUk.length})`);
  for (const con of pkUk) {
    lines.push(
      `ALTER TABLE ONLY public.${qi(con.table_name)} ADD CONSTRAINT ${qi(con.conname)} ${con.condef};`,
    );
  }
  lines.push('');

  lines.push(`-- 5. Check Constraints (${checks.length})`);
  for (const con of checks) {
    lines.push(
      `ALTER TABLE ONLY public.${qi(con.table_name)} ADD CONSTRAINT ${qi(con.conname)} ${con.condef};`,
    );
  }
  lines.push('');

  lines.push(`-- 6. Foreign Key Constraints (${fks.length})`);
  for (const con of fks) {
    lines.push(
      `ALTER TABLE ONLY public.${qi(con.table_name)} ADD CONSTRAINT ${qi(con.conname)} ${con.condef};`,
    );
  }
  lines.push('');

  lines.push(`-- 7. Indexes (${indexes.length})`);
  for (const idx of indexes) {
    const def = idx.indexdef.replace(/^CREATE INDEX /, 'CREATE INDEX IF NOT EXISTS ').replace(/^CREATE UNIQUE INDEX /, 'CREATE UNIQUE INDEX IF NOT EXISTS ');
    lines.push(`${def};`);
  }
  lines.push('');

  lines.push(`-- 8. Functions (${functions.length})`);
  for (const fn of functions) {
    const trimmed = fn.funcdef.trim().replace(/;+$/, '');
    lines.push(`${trimmed};`);
    lines.push('');
  }

  lines.push(`-- 9. Triggers (${triggers.length})`);
  for (const trg of triggers) {
    lines.push(`DROP TRIGGER IF EXISTS ${qi(trg.tgname)} ON public.${qi(trg.table_name)};`);
    lines.push(`${trg.tgdef};`);
  }
  lines.push('');

  lines.push('-- 10. Row Level Security & Policies');
  for (const [tableName, { rls }] of tablesMap) {
    if (rls) {
      lines.push(`ALTER TABLE public.${qi(tableName)} ENABLE ROW LEVEL SECURITY;`);
    }
  }
  for (const pol of policies) {
    const roleList = parsePgArray(pol.roles).map((r) => (r === 'public' ? 'PUBLIC' : qi(r))).join(', ') || 'PUBLIC';
    const perm = pol.permissive === 'RESTRICTIVE' ? 'AS RESTRICTIVE' : 'AS PERMISSIVE';
    const usingPart = pol.qual ? ` USING (${pol.qual})` : '';
    const checkPart = pol.with_check ? ` WITH CHECK (${pol.with_check})` : '';
    lines.push(`DROP POLICY IF EXISTS ${qi(pol.policyname)} ON public.${qi(pol.tablename)};`);
    lines.push(
      `CREATE POLICY ${qi(pol.policyname)} ON public.${qi(pol.tablename)} ${perm} FOR ${pol.cmd} TO ${roleList}${usingPart}${checkPart};`,
    );
  }
  lines.push('');

  lines.push('-- 11. Security Grants (matches 2026-11-01_lock_public_access.sql)');
  lines.push('GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;');
  lines.push('GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role;');
  lines.push('GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;');
  lines.push('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;');
  lines.push('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;');
  lines.push('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;');
  lines.push('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM public, anon;');
  lines.push('GRANT SELECT ON public.categories, public.regions, public.provinces, public.cities, public.barangays TO anon;');
  lines.push(
    'GRANT SELECT (id, name, category, description, sku, stock_level, images, selling_price, parent_id, variant_name, installment_price, is_on_sale, sale_price, ads_price, live_price, is_induction_ready) ON public.products TO anon;',
  );
  lines.push('');

  lines.push(`-- 12. Storage Buckets (${buckets.length})`);
  for (const b of buckets) {
    lines.push(
      `INSERT INTO storage.buckets (id, name, public) VALUES (${ql(b.id)}, ${ql(b.name)}, ${b.public ? 'true' : 'false'}) ON CONFLICT (id) DO NOTHING;`,
    );
  }
  lines.push('');

  const outPath = path.join(process.cwd(), 'scripts', 'demo', 'demo-schema.sql');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, sanitizeDemoSchemaSql(lines.join('\n')), 'utf8');

  console.log(
    `Wrote ${outPath} (${tablesMap.size} tables, ${functions.length} functions, ${triggers.length} triggers, ${policies.length} policies, ${buckets.length} buckets).`,
  );
}

main().catch((err) => {
  console.error('Schema export failed:', err);
  process.exit(1);
});
