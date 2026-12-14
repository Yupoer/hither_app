jest.mock('../state/groupSync', () => ({ syncGroup: jest.fn(async ({ groupId }: { groupId: string }) => ({
  location: await jest.requireActual('../state/locationOutbox').exchangeLocationOutbox(groupId, 'user-1',
    require('../api/services/LocationService').ingestLocationBatch),
  pendingRefreshes: [{ groupId, requestedBy: 'leader', requestedAt: '2026-08-13T00:00:00.123456Z' }],
})) }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(async () => null) }));
jest.mock('../api/services/_helpers', () => ({ requireUserId: async () => 'user-1' }));
jest.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
jest.mock('../api/services/LocationService', () => ({
  ingestLocationBatch: jest.fn(),
}));
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => '00000000-0000-4000-8000-000000000777'),
}));
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(),
}));

import {
  createLocationOutbox,
  enqueueLocationOutbox,
  flushLocationOutbox,
  SQLiteLocationOutboxDatabase,
  LOCATION_OUTBOX_KEY,
  type LocationOutboxDatabase,
  type LocationOutboxEntry,
  type LocationUploadEvent,
} from '../state/locationOutbox';

class MemoryLocationOutboxDatabase implements LocationOutboxDatabase {
  entries = new Map<string, LocationOutboxEntry>();

  async initialize(): Promise<void> {}

  async insert(entry: LocationOutboxEntry): Promise<void> {
    if (!this.entries.has(entry.id)) this.entries.set(entry.id, entry);
  }

  async removeExpired(now: number): Promise<void> {
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(id);
    }
  }

  async getDue(now: number, limit: number): Promise<LocationOutboxEntry[]> {
    return [...this.entries.values()]
      .filter((entry) => entry.nextAttemptAt <= now)
      .sort((a, b) => a.capturedAt - b.capturedAt || a.sequence - b.sequence)
      .slice(0, limit);
  }

  async resolveBatch(
    acceptedIds: string[],
    failed: Array<Pick<LocationOutboxEntry, 'id' | 'attempts' | 'nextAttemptAt'>>,
  ): Promise<void> {
    acceptedIds.forEach((id) => this.entries.delete(id));
    failed.forEach((update) => {
      const entry = this.entries.get(update.id);
      if (entry) this.entries.set(update.id, { ...entry, ...update });
    });
  }

  async count(): Promise<number> {
    return this.entries.size;
  }

  async purge(): Promise<void> {
    this.entries.clear();
  }
}

const event = (overrides: Partial<LocationUploadEvent> = {}): LocationUploadEvent => ({
  id: '00000000-0000-4000-8000-000000000001',
  groupId: 'g1',
  navigationSessionId: 'n1',
  capturedAt: 1_000,
  coords: { latitude: 25.04, longitude: 121.5, accuracy: 12 },
  trackingMode: 'teamNavigation',
  source: 'background_task',
  sequence: 1,
  ...overrides,
});

describe('SQLite location outbox', () => {
  it('stores an integer sequence while preserving the fractional foreground capture time', async () => {
    const capturedAt = 1791020129260.424;
    const database = new MemoryLocationOutboxDatabase();
    const upload = jest.fn(async (events: LocationUploadEvent[]) => ({
      acceptedIds: events.map(item => item.id), rejected: [],
    }));
    const outbox = createLocationOutbox(database, upload, () => capturedAt + 1_000);
    await outbox.enqueue({ id: 'fractional', groupId: 'g1', capturedAt,
      coordinates: { latitude: 35.685, longitude: 139.774, accuracy: 5 } });
    expect(database.entries.get('fractional')).toMatchObject({ capturedAt, sequence: 1791020129260 });
    await expect(outbox.flush()).resolves.toMatchObject({ sent: 1, discarded: 0, remaining: 0 });
    expect(upload.mock.calls[0][0][0]).toMatchObject({ capturedAt, sequence: 1791020129260 });
  });

  it('normalizes explicitly supplied background event sequences without mutating the sensor event', async () => {
    const capturedAt = 1791020129260.424;
    const input = event({ capturedAt, sequence: capturedAt });
    const database = new MemoryLocationOutboxDatabase();
    const outbox = createLocationOutbox(database, jest.fn(), () => capturedAt);
    await outbox.enqueue(input);
    expect(database.entries.get(input.id)).toMatchObject({ capturedAt, sequence: 1791020129260 });
    expect(input.sequence).toBe(capturedAt);
    await expect(outbox.enqueue(event({ id: 'bad', sequence: Infinity }))).rejects.toThrow('invalid_location_sequence');
    expect(database.entries.has('bad')).toBe(false);
  });

  it('uploads oldest entries in sequence order with one RPC call per batch', async () => {
    const database = new MemoryLocationOutboxDatabase();
    const upload = jest.fn(async (events: LocationUploadEvent[]) => ({
      acceptedIds: events.map((item) => item.id),
      rejected: [],
    }));
    const outbox = createLocationOutbox(database, upload, () => 10_000);

    await outbox.enqueue(event({ id: 'b', capturedAt: 2_000, sequence: 2 }));
    await outbox.enqueue(event({ id: 'c', capturedAt: 1_000, sequence: 3 }));
    await outbox.enqueue(event({ id: 'a', capturedAt: 1_000, sequence: 1 }));

    await expect(outbox.flush()).resolves.toMatchObject({
      sent: 3,
      discarded: 0,
      remaining: 0,
      retryScheduled: 0,
    });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0].map((item) => item.id)).toEqual(['a', 'c', 'b']);
  });

  it('keeps UUIDs stable across failures and applies capped exponential backoff', async () => {
    let now = 1_000;
    const database = new MemoryLocationOutboxDatabase();
    const upload = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        acceptedIds: ['00000000-0000-4000-8000-000000000001'],
        rejected: [],
      });
    const outbox = createLocationOutbox(database, upload, () => now);

    await outbox.enqueue(event());
    await expect(outbox.flush()).resolves.toMatchObject({
      sent: 0,
      discarded: 0,
      remaining: 1,
      retryScheduled: 1,
    });
    expect(database.entries.values().next().value).toMatchObject({
      id: '00000000-0000-4000-8000-000000000001',
      attempts: 1,
      nextAttemptAt: 3_000,
    });

    now = 3_001;
    await expect(outbox.flush()).resolves.toMatchObject({
      sent: 1,
      discarded: 0,
      remaining: 0,
      retryScheduled: 0,
    });
    expect(upload.mock.calls[0][0][0].id).toBe(upload.mock.calls[1][0][0].id);

    const capped = createLocationOutbox(database, jest.fn().mockRejectedValue(new Error('offline')), () => now);
    await database.insert({ ...event({ id: 'cap' }), attempts: 20, nextAttemptAt: now, expiresAt: now + 86_400_000 });
    await capped.flush();
    expect(database.entries.get('cap')?.nextAttemptAt).toBe(now + 60_000);
  });

  it('deletes permanent RPC rejects and retries only transport failures', async () => {
    const database = new MemoryLocationOutboxDatabase();
    const upload = jest.fn(async (events: LocationUploadEvent[]) => ({
      acceptedIds: [events[0]!.id],
      rejected: [{ id: events[1]!.id, reason: 'invalid_event' }],
    }));
    const outbox = createLocationOutbox(database, upload, () => 10_000);
    await outbox.enqueue(event({ id: '00000000-0000-4000-8000-000000000001' }));
    await outbox.enqueue(event({ id: '00000000-0000-4000-8000-000000000002' }));

    await expect(outbox.flush()).resolves.toMatchObject({
      sent: 1,
      discarded: 1,
      remaining: 0,
      retryScheduled: 0,
    });
    expect(database.entries.size).toBe(0);
  });

  it('drops entries after the 24-hour TTL without uploading them', async () => {
    const now = 86_401_000;
    const database = new MemoryLocationOutboxDatabase();
    await database.insert({
      ...event(),
      attempts: 0,
      nextAttemptAt: 0,
      expiresAt: 86_401_000,
    });
    const upload = jest.fn();
    const outbox = createLocationOutbox(database, upload, () => now);

    await expect(outbox.flush()).resolves.toMatchObject({
      sent: 0,
      discarded: 0,
      remaining: 0,
      retryScheduled: 0,
    });
    expect(upload).not.toHaveBeenCalled();
  });

  it('purges every pending location when sharing is disabled', async () => {
    const database = new MemoryLocationOutboxDatabase();
    const outbox = createLocationOutbox(database, jest.fn(), () => 1_000);
    await outbox.enqueue(event());

    await outbox.purge();

    expect(await database.count()).toBe(0);
  });

  it('stores a new sample while an earlier batch is still uploading', async () => {
    const database = new MemoryLocationOutboxDatabase();
    let releaseUpload!: () => void;
    const uploadGate = new Promise<void>((resolve) => { releaseUpload = resolve; });
    const upload = jest.fn(async (events: LocationUploadEvent[]) => {
      await uploadGate;
      return { acceptedIds: events.map(item => item.id), rejected: [] };
    });
    const outbox = createLocationOutbox(database, upload, () => 10_000);
    await outbox.enqueue(event({ id: 'first', actorId: 'a' }));
    const flushing = outbox.exchange('g1', 'a', upload);
    await new Promise((resolve) => setImmediate(resolve));
    expect(upload).toHaveBeenCalledTimes(1);

    await outbox.enqueue(event({ id: 'second', actorId: 'a', capturedAt: 2_000, sequence: 2 }));
    expect(database.entries.has('second')).toBe(true);

    releaseUpload();
    await expect(flushing).resolves.toMatchObject({ sent: 1, remaining: 1 });
    expect([...database.entries.keys()]).toEqual(['second']);
  });

  it('serializes overlapping exchanges so a row is never uploaded twice', async () => {
    const database = new MemoryLocationOutboxDatabase();
    let releaseUpload!: () => void;
    const uploadGate = new Promise<void>((resolve) => { releaseUpload = resolve; });
    const upload = jest.fn(async (events: LocationUploadEvent[]) => {
      await uploadGate;
      return { acceptedIds: events.map(item => item.id), rejected: [] };
    });
    const outbox = createLocationOutbox(database, upload, () => 10_000);
    await outbox.enqueue(event({ id: 'only', actorId: 'a' }));
    const first = outbox.exchange('g1', 'a', upload);
    const second = outbox.exchange('g1', 'a', upload);
    releaseUpload();
    await Promise.all([first, second]);
    expect(upload.mock.calls.map(call => call[0].map(item => item.id))).toEqual([['only'], []]);
  });

  it('purges at call time during an upload and resolves only after that upload settles', async () => {
    const database = new MemoryLocationOutboxDatabase();
    let releaseUpload!: () => void;
    const uploadGate = new Promise<void>((resolve) => { releaseUpload = resolve; });
    let uploadSettled = false;
    const upload = jest.fn(async () => {
      await uploadGate;
      uploadSettled = true;
      return { acceptedIds: [], rejected: [] };
    });
    const outbox = createLocationOutbox(database, upload, () => 10_000);
    await outbox.enqueue(event({ id: 'shared' }));
    const flushing = outbox.flush();
    await new Promise((resolve) => setImmediate(resolve));

    let purged = false;
    const purging = outbox.purge().then(() => { purged = true; });
    const afterPurge = outbox.enqueue(event({ id: 'after-purge', capturedAt: 2_000, sequence: 2 }));
    await afterPurge;
    expect([...database.entries.keys()]).toEqual(['after-purge']);
    expect(purged).toBe(false);

    releaseUpload();
    await purging;
    expect(uploadSettled).toBe(true);
    await expect(flushing).resolves.toMatchObject({ sent: 0, remaining: 1 });
    expect(database.entries.get('after-purge')).toMatchObject({ attempts: 0 });
    expect(database.entries.has('shared')).toBe(false);
  });

  it('imports valid legacy entries once and removes the AsyncStorage key', async () => {
    const legacy = [{
      id: '00000000-0000-4000-8000-000000000099',
      groupId: 'g1',
      coordinates: { latitude: 25.04, longitude: 121.5 },
      capturedAt: 1_000.424,
      attempts: 0,
      nextAttemptAt: 1_000,
      expiresAt: 86_401_000,
    }];
    const storage = {
      getItem: jest.fn(async () => JSON.stringify(legacy)),
      removeItem: jest.fn(async () => undefined),
    };
    const database = new MemoryLocationOutboxDatabase();
    const outbox = createLocationOutbox(database, jest.fn(), () => 2_000, storage);

    await outbox.initialize();
    await outbox.initialize();

    expect(storage.getItem).toHaveBeenCalledTimes(1);
    expect(storage.removeItem).toHaveBeenCalledWith(LOCATION_OUTBOX_KEY);
    expect(database.entries.get('00000000-0000-4000-8000-000000000099')).toMatchObject({
      coords: { latitude: 25.04, longitude: 121.5 },
      trackingMode: 'foreground',
      source: 'foreground',
      sequence: 1_000,
      capturedAt: 1_000.424,
    });
  });
});


it('retains the original durable event while access is pending and uploads only after membership resolves', async () => {
  const { setLocationAccessContext } = require('../state/locationPrivacy');
  const { ingestLocationBatch } = require('../api/services/LocationService');
  const database = new MemoryLocationOutboxDatabase();
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'initialize').mockImplementation(() => database.initialize());
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'insert').mockImplementation(row => database.insert(row));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'removeExpired').mockImplementation(now => database.removeExpired(now));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'getDue').mockImplementation((now, limit) => database.getDue(now, limit));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'resolveBatch').mockImplementation((ids, failed) => database.resolveBatch(ids, failed));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'count').mockImplementation(() => database.count());
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'purge').mockImplementation(() => database.purge());
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'nextDue').mockResolvedValue(null);
  try {
    setLocationAccessContext('g1', true, true);
    const original = { ...event(), capturedAt: Date.now(), actorId: 'user-1' };
    await enqueueLocationOutbox(original);
    setLocationAccessContext(undefined, true);
    await expect(flushLocationOutbox()).resolves.toMatchObject({ sent: 0, remaining: 1 });
    expect(database.entries.get(original.id)).toMatchObject(original);
    expect(ingestLocationBatch).not.toHaveBeenCalled();
    ingestLocationBatch.mockImplementation(async (events: LocationUploadEvent[]) => ({
      acceptedIds: events.map(row => row.id), rejected: [],
    }));
    setLocationAccessContext('g1', true, true);
    await expect(flushLocationOutbox()).resolves.toMatchObject({ sent: 1, acceptedIds: [original.id], remaining: 0,
      pendingRefreshes: [{ groupId: 'g1', requestedBy: 'leader', requestedAt: '2026-08-13T00:00:00.123456Z' }] });
    expect(ingestLocationBatch).toHaveBeenCalledWith([original]);
    await enqueueLocationOutbox({ ...original, id: '00000000-0000-4000-8000-000000000888' });
    setLocationAccessContext(null, false);
    await expect(flushLocationOutbox()).resolves.toMatchObject({ sent: 0, remaining: 0 });
  } finally {
    jest.restoreAllMocks();
  }
});

it('acknowledges Demo uploads locally without entering the real group exchange', async () => {
  const { DEMO_GROUP_ID } = require('../api/demo');
  const { setLocationAccessContext } = require('../state/locationPrivacy');
  const { ingestLocationBatch } = require('../api/services/LocationService');
  const { syncGroup } = require('../state/groupSync');
  const database = new MemoryLocationOutboxDatabase();
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'initialize').mockImplementation(() => database.initialize());
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'insert').mockImplementation(row => database.insert(row));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'removeExpired').mockImplementation(now => database.removeExpired(now));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'getDue').mockImplementation((now, limit) => database.getDue(now, limit));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'resolveBatch').mockImplementation((ids, failed) => database.resolveBatch(ids, failed));
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'count').mockImplementation(() => database.count());
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'purge').mockImplementation(() => database.purge());
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'nextDue').mockResolvedValue(null);
  const exchangeImplementation = syncGroup.getMockImplementation();
  syncGroup.mockClear().mockImplementation(async () => { throw new Error('Demo reached the real group exchange'); });
  ingestLocationBatch.mockClear().mockImplementation(async (events: LocationUploadEvent[]) => ({
    acceptedIds: events.map(row => row.id), rejected: [],
  }));
  try {
    setLocationAccessContext(DEMO_GROUP_ID, true, true);
    const original = event({ groupId: DEMO_GROUP_ID, capturedAt: Date.now(), actorId: 'user-1' });
    await enqueueLocationOutbox(original);
    await expect(flushLocationOutbox(1)).resolves.toMatchObject({ sent: 1, acceptedIds: [original.id], remaining: 0 });
    expect(ingestLocationBatch).toHaveBeenCalledWith([original]);
    expect(syncGroup).not.toHaveBeenCalled();
    expect(database.entries.size).toBe(0);
  } finally {
    syncGroup.mockImplementation(exchangeImplementation);
    jest.restoreAllMocks();
  }
});

it('prunes expired durable GPS before authentication fails while retaining fresh own and foreign rows', async () => {
  const { setLocationAccessContext } = require('../state/locationPrivacy');
  const { ingestLocationBatch } = require('../api/services/LocationService');
  const { syncGroup } = require('../state/groupSync');
  const database = new MemoryLocationOutboxDatabase();
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'initialize').mockImplementation(() => database.initialize());
  jest.spyOn(SQLiteLocationOutboxDatabase.prototype, 'removeExpired').mockImplementation(now => database.removeExpired(now));
  const fresh: LocationOutboxEntry = { ...event({ id: 'fresh', actorId: 'user-1', capturedAt: Date.now() }),
    attempts: 2, nextAttemptAt: Date.now() + 1_000, expiresAt: Date.now() + 86_400_000 };
  const foreign = { ...fresh, id: 'foreign', actorId: 'another-user' };
  const expired = { ...fresh, id: 'expired', capturedAt: Date.now() - 86_400_000, expiresAt: 0 };
  await database.insert(expired);
  await database.insert(fresh);
  await database.insert(foreign);
  syncGroup.mockClear().mockRejectedValueOnce(new Error('auth_expired'));
  ingestLocationBatch.mockClear();
  try {
    setLocationAccessContext('g1', true, true);
    await expect(flushLocationOutbox()).rejects.toThrow('auth_expired');
    expect(database.entries.has(expired.id)).toBe(false);
    expect(database.entries.get(fresh.id)).toEqual(fresh);
    expect(database.entries.get(foreign.id)).toEqual(foreign);
    expect(syncGroup).toHaveBeenCalledTimes(1);
    expect(ingestLocationBatch).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
  }
});

it('retries a failed mixed exchange at the scaled durable backoff even when public flush rejects', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(10_000);
  try {
    await jest.isolateModulesAsync(async () => {
      const owner = jest.requireActual<typeof import('../state/locationOutbox')>('../state/locationOutbox');
      const { setLocationAccessContext } = jest.requireActual<typeof import('../state/locationPrivacy')>('../state/locationPrivacy');
      const { syncGroup } = require('../state/groupSync');
      const exchangeImplementation = syncGroup.getMockImplementation();
      const database = new MemoryLocationOutboxDatabase();
      const prototype = owner.SQLiteLocationOutboxDatabase.prototype;
      jest.spyOn(prototype, 'initialize').mockImplementation(() => database.initialize());
      jest.spyOn(prototype, 'insert').mockImplementation(row => database.insert(row));
      jest.spyOn(prototype, 'removeExpired').mockImplementation(now => database.removeExpired(now));
      jest.spyOn(prototype, 'getDue').mockImplementation((now, limit) => database.getDue(now, limit));
      jest.spyOn(prototype, 'resolveBatch').mockImplementation((ids, failed) => database.resolveBatch(ids, failed));
      jest.spyOn(prototype, 'count').mockImplementation(() => database.count());
      jest.spyOn(prototype, 'purge').mockImplementation(() => database.purge());
      jest.spyOn(prototype, 'nextDue').mockImplementation(async () => database.entries.size
        ? Math.min(...[...database.entries.values()].map(row => row.nextAttemptAt)) : null);
      const upload = jest.fn().mockRejectedValueOnce(new Error('lost_reply'))
        .mockImplementation(async (events: LocationUploadEvent[]) => ({ acceptedIds: events.map(row => row.id), rejected: [] }));
      let first = true;
      syncGroup.mockClear().mockImplementation(async ({ groupId }: { groupId: string }) => {
        const location = await owner.exchangeLocationOutbox(groupId, 'user-1', upload);
        if (first) { first = false; throw new Error('lost_reply'); }
        return { location, pendingRefreshes: [] };
      });
      try {
        setLocationAccessContext('g1', true, true);
        const original = event({ actorId: 'user-1', capturedAt: 10_000 });
        await owner.enqueueLocationOutbox(original);
        await expect(owner.flushLocationOutbox()).rejects.toThrow('lost_reply');
        expect(database.entries.get(original.id)).toMatchObject({ ...original, attempts: 1, nextAttemptAt: 14_000 });
        expect(jest.getTimerCount()).toBe(1);
        await jest.advanceTimersByTimeAsync(3_999);
        expect(upload).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(upload).toHaveBeenCalledTimes(2);
        expect(upload.mock.calls[1][0]).toEqual([original]);
        expect(database.entries.size).toBe(0);
        expect(syncGroup).toHaveBeenCalledTimes(2);
        expect(jest.getTimerCount()).toBe(0);
      } finally {
        await owner.purgeLocationOutbox();
        syncGroup.mockImplementation(exchangeImplementation);
        jest.restoreAllMocks();
      }
    });
  } finally { jest.useRealTimers(); }
});

it('settles only submitted own GPS and preserves trimmed and foreign rows with their original eligibility', async () => {
  const db = new MemoryLocationOutboxDatabase();
  const queue = createLocationOutbox(db, jest.fn(), () => 4_000);
  await queue.enqueue(event({ id: 'old', actorId: 'a', capturedAt: 1_000 }));
  await queue.enqueue(event({ id: 'new', actorId: 'a', capturedAt: 2_000 }));
  await queue.enqueue(event({ id: 'foreign', actorId: 'b', capturedAt: 3_000 }));
  const originalOld = db.entries.get('old');
  const originalForeign = db.entries.get('foreign');
  const send = jest.fn(async (events: LocationUploadEvent[]) => ({ acceptedIds: [events[0].id], rejected: [], notSubmittedIds: ['old'] }));
  await queue.exchange('g1', 'a', send);
  expect(send.mock.calls[0][0].map(row => row.id)).toEqual(['new', 'old']);
  expect(db.entries.get('new')).toBeUndefined();
  expect(db.entries.get('old')).toEqual(originalOld);
  expect(db.entries.get('foreign')).toEqual(originalForeign);
});
