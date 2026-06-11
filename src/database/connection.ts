import initSqlJs, { Database } from 'sql.js';
import path from 'path';
import fs from 'fs';

let db: Database | null = null;

const dbDir = path.resolve(__dirname, '../../data');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = path.join(dbDir, 'water_conservancy.db');

export async function getDatabase(): Promise<Database> {
  if (db) return db;

  const SQL = await initSqlJs({
    locateFile: (file: string) => require.resolve(`sql.js/dist/${file}`)
  });

  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
    saveDatabase();
  }

  return db;
}

export function saveDatabase(): void {
  if (!db) return;
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
}

export function run(sql: string, params: any[] = []): void {
  if (!db) throw new Error('数据库未初始化');
  const stmt = db.prepare(sql);
  stmt.run(params);
  stmt.free();
  saveDatabase();
}

export function get<T = any>(sql: string, params: any[] = []): T | undefined {
  if (!db) throw new Error('数据库未初始化');
  const stmt = db.prepare(sql);
  let result: T | undefined;
  
  if (params.length > 0) {
    stmt.bind(params);
  }
  
  if (stmt.step()) {
    result = stmt.getAsObject() as T;
  }
  stmt.free();
  return result;
}

export function all<T = any>(sql: string, params: any[] = []): T[] {
  if (!db) throw new Error('数据库未初始化');
  const stmt = db.prepare(sql);
  const results: T[] = [];
  
  if (params.length > 0) {
    stmt.bind(params);
  }
  
  while (stmt.step()) {
    results.push(stmt.getAsObject() as T);
  }
  stmt.free();
  
  return results;
}

export function exec(sql: string): void {
  if (!db) throw new Error('数据库未初始化');
  db.run(sql);
  saveDatabase();
}

export default { getDatabase, saveDatabase, run, get, all, exec };
