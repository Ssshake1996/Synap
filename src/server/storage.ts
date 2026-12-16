import { knowledgeDDL } from './knowledge.js'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import pg from 'pg'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'

export type Sql = <T = any>(sql: string, args?: any[]) => Promise<T[]>
export interface Store {
  read: Sql
  write: <T>(action: (q: Sql) => Promise<T>) => Promise<T>
  close: () => Promise<void>
}
const ddl = `
CREATE EXTENSION IF NOT EXISTS vector;
${knowledgeDDL}
CREATE TABLE IF NOT EXISTS synap_meta(singleton boolean primary key default true check(singleton),epoch uuid not null default gen_random_uuid(),cursor bigint not null default 0);
INSERT INTO synap_meta(singleton) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE synap_meta ADD COLUMN IF NOT EXISTS team_id uuid;
UPDATE synap_meta SET team_id=epoch WHERE team_id IS NULL;
ALTER TABLE synap_meta ALTER COLUMN team_id SET NOT NULL;
ALTER TABLE synap_meta ALTER COLUMN team_id SET DEFAULT gen_random_uuid();
CREATE TABLE IF NOT EXISTS methods(id uuid PRIMARY KEY,rev int NOT NULL,state text NOT NULL,topic text NOT NULL,card jsonb,features vector(96),updated timestamptz NOT NULL DEFAULT now());
ALTER TABLE methods ADD COLUMN IF NOT EXISTS review_at timestamptz NOT NULL DEFAULT now()+interval '7 days';
CREATE INDEX IF NOT EXISTS review_due ON methods(review_at,id) WHERE state='active';
ALTER TABLE synap_meta ADD COLUMN IF NOT EXISTS generation bigint NOT NULL DEFAULT 0;
ALTER TABLE methods ADD COLUMN IF NOT EXISTS terms text[];
ALTER TABLE methods ADD COLUMN IF NOT EXISTS explore_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS explore_due ON methods(explore_at,id) WHERE state='active';
CREATE INDEX IF NOT EXISTS synap_terms ON methods USING gin(terms) WHERE state='active';
CREATE INDEX IF NOT EXISTS synap_branches ON methods USING gin((card->'branches') jsonb_path_ops) WHERE state='active';
CREATE TABLE IF NOT EXISTS observations(method uuid,rev int,installation uuid,verdict text NOT NULL,origin text NOT NULL,PRIMARY KEY(method,rev,installation));
CREATE TABLE IF NOT EXISTS concepts(id text PRIMARY KEY,rev int NOT NULL,definition jsonb NOT NULL,state text NOT NULL,n bigserial UNIQUE);
CREATE TABLE IF NOT EXISTS memberships(method uuid,rev int,concept text REFERENCES concepts(id),PRIMARY KEY(method,rev,concept));
CREATE INDEX IF NOT EXISTS members_by_concept ON memberships(concept);
CREATE TABLE IF NOT EXISTS semantic(id uuid PRIMARY KEY,rev int NOT NULL,space text NOT NULL,embedding vector NOT NULL);
CREATE INDEX IF NOT EXISTS semantic_space ON semantic(space);
CREATE TABLE IF NOT EXISTS method_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),rev int NOT NULL DEFAULT 1,
 src uuid NOT NULL,src_rev int NOT NULL,dst uuid NOT NULL,dst_rev int NOT NULL,port text NOT NULL,
 kind text NOT NULL,scope text NOT NULL,state text NOT NULL DEFAULT 'proposed',actor text NOT NULL,
 expires timestamptz NOT NULL,updated timestamptz NOT NULL DEFAULT now(),CHECK(src<>dst),
 UNIQUE(src,src_rev,dst,dst_rev,port,kind,scope));
CREATE INDEX IF NOT EXISTS link_forward ON method_links(src,port,state);
CREATE INDEX IF NOT EXISTS link_reverse ON method_links(dst,state);
CREATE INDEX IF NOT EXISTS link_queue ON method_links(state,updated);
CREATE TABLE IF NOT EXISTS trials(link uuid,installation uuid,revision int NOT NULL,verdict text NOT NULL,created timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(link,installation,revision));
CREATE TABLE IF NOT EXISTS quarantine(id uuid PRIMARY KEY,reason text NOT NULL);
CREATE TABLE IF NOT EXISTS revisions(id uuid,rev int,card jsonb,actor text,created timestamptz default now(),PRIMARY KEY(id,rev));
CREATE INDEX IF NOT EXISTS topic_live ON methods(topic,updated DESC,id) WHERE state='active';
CREATE INDEX IF NOT EXISTS method_ann ON methods USING hnsw(features vector_cosine_ops) WHERE state='active';
CREATE TABLE IF NOT EXISTS edges(owner uuid NOT NULL,rev int NOT NULL,src text NOT NULL,rel text NOT NULL,dst text NOT NULL, PRIMARY KEY(owner,src,rel,dst));
CREATE INDEX IF NOT EXISTS edge_forward ON edges(src,rel,dst,owner);
CREATE INDEX IF NOT EXISTS edge_reverse ON edges(dst,rel,src,owner);
CREATE TABLE IF NOT EXISTS fingerprints(hash text PRIMARY KEY,id uuid NOT NULL);
CREATE INDEX IF NOT EXISTS hashes_by_id ON fingerprints(id);
CREATE TABLE IF NOT EXISTS bans(hash text PRIMARY KEY,id uuid NOT NULL,topic text NOT NULL);
ALTER TABLE bans ADD COLUMN IF NOT EXISTS strikes int NOT NULL DEFAULT 0;
ALTER TABLE bans ADD COLUMN IF NOT EXISTS retry_ms bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS deletion_events(id uuid PRIMARY KEY,deleted_ms bigint NOT NULL);
CREATE INDEX IF NOT EXISTS bans_by_topic ON bans(topic);
CREATE INDEX IF NOT EXISTS bans_by_id ON bans(id);
CREATE TABLE IF NOT EXISTS inbox(request uuid PRIMARY KEY,installation uuid NOT NULL,digest text NOT NULL,hash text NOT NULL,topic text NOT NULL,
 base_id uuid,base_rev int,card jsonb,state text NOT NULL,target uuid,attempts int DEFAULT 0,retry timestamptz DEFAULT now(),created timestamptz DEFAULT now());
CREATE INDEX IF NOT EXISTS inbox_hash ON inbox(hash,state);
CREATE INDEX IF NOT EXISTS inbox_wait ON inbox(retry,created) WHERE state='pending';
CREATE INDEX IF NOT EXISTS inbox_target ON inbox(target);
CREATE INDEX IF NOT EXISTS inbox_base ON inbox(base_id);
CREATE TABLE IF NOT EXISTS changes(n bigint PRIMARY KEY,id uuid NOT NULL,rev int NOT NULL,kind text NOT NULL);
CREATE INDEX IF NOT EXISTS deletion_history ON changes(n) WHERE kind='delete';
CREATE TABLE IF NOT EXISTS reports(id uuid,rev int,reason text,open boolean default true,created timestamptz default now(),PRIMARY KEY(id,rev,reason));
CREATE TABLE IF NOT EXISTS audit(n bigserial PRIMARY KEY,created timestamptz NOT NULL default now(),event text NOT NULL,target uuid,rev int,actor text NOT NULL);
`
export async function openStore(root: string, url?: string): Promise<Store> {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 12 })
    const lock = await pool.connect()
    if (!(await lock.query('SELECT pg_try_advisory_lock(725161402) AS ok')).rows[0].ok) {
      lock.release()
      await pool.end()
      throw Error('another publisher is active')
    }
    await lock.query(ddl)
    return {
      read: async (s, a) => (await pool.query(s, a)).rows,
      async write(fn) {
        const c = await pool.connect()
        try {
          await c.query('BEGIN')
          await c.query('SELECT cursor FROM synap_meta FOR UPDATE')
          const value = await fn(async (s, a) => (await c.query(s, a)).rows)
          await c.query('COMMIT')
          return value
        } catch (e) {
          await c.query('ROLLBACK')
          throw e
        } finally {
          c.release()
        }
      },
      close: async () => {
        lock.release(true)
        await pool.end()
      },
    }
  }
  const db = new PGlite(join(root, 'postgres'), { extensions: { vector } })
  await db.exec(ddl)
  return {
    read: async (s, a) => (await db.query(s, a)).rows as any,
    write: (fn) => db.transaction((tx) => fn(async (s, a) => (await tx.query(s, a)).rows as any)),
    close: () => db.close(),
  }
}
