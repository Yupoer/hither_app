import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type RawDatabase = {
  exec(sql: string): void;
  prepare(sql: string): { get(...params: unknown[]): Record<string, unknown> | undefined };
  close(): void;
};
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (file: string) => RawDatabase };

const mockFailNextBegin = { value: false };

class MockFileNativeDatabase {
  raw: RawDatabase | null = null;
  constructor(readonly databasePath: string) {}
  async initAsync() {
    this.raw = new DatabaseSync(this.databasePath);
  }
  async execAsync(sql: string) {
    if (sql.startsWith('BEGIN') && mockFailNextBegin.value) {
      mockFailNextBegin.value = false;
      throw new Error('database is locked');
    }
    this.raw!.exec(sql);
  }
  async closeAsync() {
    this.raw?.close();
    this.raw = null;
  }
}

jest.mock('../../node_modules/expo-sqlite/build/ExpoSQLite', () => ({
  __esModule: true,
  default: { get NativeDatabase() { return MockFileNativeDatabase; } },
}));

const { SQLiteDatabase } = require('../../node_modules/expo-sqlite/build/SQLiteDatabase') as typeof import('expo-sqlite');

let dir: string;
let file: string;

async function openConnection() {
  const native = new MockFileNativeDatabase(file);
  await native.initAsync();
  return { database: new SQLiteDatabase(file, {}, native as never), native };
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hither-sqlite-'));
  file = path.join(dir, 'hither.db');
  const { database } = await openConnection();
  await database.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE core_snapshots (group_id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE location_outbox (id TEXT PRIMARY KEY);
    INSERT INTO core_snapshots VALUES ('group-1', 'before');
  `);
  await database.closeAsync();
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

it('commits a read-then-write core transaction while background writers keep committing', async () => {
  const { database: main, native: mainNative } = await openConnection();
  const background = await openConnection();
  const backgroundWrites: string[] = [];

  await main.withExclusiveTransactionAsync(async (txn) => {
    await txn.execAsync("SELECT payload FROM core_snapshots WHERE group_id = 'group-1'");
    try {
      await background.database.execAsync("INSERT INTO location_outbox VALUES ('sample-1')");
      backgroundWrites.push('committed');
    } catch (error) {
      backgroundWrites.push(String(error));
    }
    await txn.execAsync("UPDATE core_snapshots SET payload = 'after' WHERE group_id = 'group-1'");
  });

  expect(mainNative.raw!.prepare("SELECT payload FROM core_snapshots WHERE group_id = 'group-1'").get())
    .toEqual({ payload: 'after' });
  expect(backgroundWrites).toEqual([expect.stringContaining('database is locked')]);
  await background.database.closeAsync();
  await main.closeAsync();
});

it('reports the lock failure itself when the write lock cannot be acquired', async () => {
  const { database } = await openConnection();
  mockFailNextBegin.value = true;

  await expect(database.withExclusiveTransactionAsync(async () => undefined))
    .rejects.toThrow('database is locked');
  await database.closeAsync();
});
