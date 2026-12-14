jest.mock('expo-application', () => ({
  nativeBuildVersion: '42', nativeApplicationVersion: '0.1.3',
}));
jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => '00000000-0000-4000-8000-000000000555'),
}));
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../api/services/DiagnosticService', () => ({
  ingestDiagnosticBatch: jest.fn(),
}));

const consentEnabled = { value: true };
jest.mock('../state/diagnosticConsent', () => ({
  getDiagnosticConsentEnabled: jest.fn(async () => consentEnabled.value),
  setDiagnosticConsentEnabled: jest.fn(async (next: boolean) => {
    consentEnabled.value = next;
  }),
}));
jest.mock('../state/logBatchScheduler', () => ({
  notifyLogRecorded: jest.fn(),
  notifyErrorRecorded: jest.fn(),
}));

import {
  createDiagnostics,
  SQLiteDiagnosticDatabase,
  diagnostics as sharedDiagnostics,
  logStoreAdStep,
  type DiagnosticDatabase,
  type DiagnosticRecord,
} from '../state/diagnostics';

class MemoryDiagnosticDatabase implements DiagnosticDatabase {
  records = new Map<string, DiagnosticRecord>();

  async initialize(): Promise<void> {}

  async insert(record: DiagnosticRecord): Promise<void> {
    this.records.set(record.id, record);
  }

  async cleanup(cutoff: number, maximum: number): Promise<void> {
    for (const [id, record] of this.records) {
      if (record.timestamp < cutoff) this.records.delete(id);
    }
    const excess = [...this.records.values()]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(maximum);
    excess.forEach((record) => this.records.delete(record.id));
  }

  async list(limit: number): Promise<DiagnosticRecord[]> {
    return [...this.records.values()]
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-limit);
  }

  async getPending(limit: number): Promise<DiagnosticRecord[]> {
    return (await this.list(Number.MAX_SAFE_INTEGER))
      .filter((record) => record.uploadedAt === null)
      .slice(0, limit);
  }

  async resolveUpload(acceptedIds: string[], failedIds: string[], uploadedAt: number): Promise<void> {
    acceptedIds.forEach((id) => {
      const record = this.records.get(id);
      if (record) this.records.set(id, { ...record, uploadedAt });
    });
    failedIds.forEach((id) => {
      const record = this.records.get(id);
      if (record) this.records.set(id, { ...record, attempts: record.attempts + 1 });
    });
  }

  async pendingCount(): Promise<number> {
    return [...this.records.values()].filter((record) => record.uploadedAt === null).length;
  }

  async purgeUnuploaded(): Promise<void> {
    for (const [id, record] of [...this.records.entries()]) {
      if (record.uploadedAt === null) this.records.delete(id);
    }
  }
}

const metadata = {
  sessionId: '00000000-0000-4000-8000-000000000999',
  buildNumber: '42',
  appVersion: '0.1.3',
};

it('uses parameterized SQLite writes and purges only pending diagnostics', async () => {
  const row = { id: 'row', timestamp: 1, session_id: 'session', event: 'store_ad_load',
    navigation_session_id: null, payload: '{"success":false}', attempts: 0, uploaded_at: null };
  const sqlite = {
    runAsync: jest.fn(async () => undefined),
    getAllAsync: jest.fn(async () => [row]),
    getFirstAsync: jest.fn(async () => ({ count: 1 })),
    withTransactionAsync: async (operation: () => Promise<void>) => operation(),
  };
  const open = jest.fn(async () => sqlite as never);
  const database = new SQLiteDiagnosticDatabase(open);
  await database.initialize();
  const records = await database.list(10);
  expect(records[0]).toMatchObject({ sessionId: 'session', payload: { success: false }, uploadedAt: null });
  await database.insert(records[0]);
  expect(sqlite.runAsync.mock.calls[0]).toEqual([
    expect.stringContaining('VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    'row', 1, 'session', 'store_ad_load', null, '{"success":false}', 0, null,
  ]);
  expect(await database.getPending(100)).toEqual(records);
  await database.resolveUpload(['row'], ['retry'], 20);
  expect(sqlite.runAsync).toHaveBeenCalledWith(
    'UPDATE diagnostic_events SET uploaded_at = ? WHERE id = ?', 20, 'row');
  expect(sqlite.runAsync).toHaveBeenCalledWith(
    'UPDATE diagnostic_events SET attempts = attempts + 1 WHERE id = ?', 'retry');
  expect(await database.pendingCount()).toBe(1);
  await database.cleanup(10, 100);
  expect(sqlite.runAsync).toHaveBeenCalledWith('DELETE FROM diagnostic_events WHERE timestamp < ?', 10);
  await database.purgeUnuploaded();
  expect(sqlite.runAsync).toHaveBeenLastCalledWith('DELETE FROM diagnostic_events WHERE uploaded_at IS NULL');
});

it('routes ad steps through the consent-gated writer and handles upload failures', async () => {
  const write = jest.spyOn(sharedDiagnostics, 'write').mockResolvedValue();
  const flush = jest.spyOn(sharedDiagnostics, 'flush').mockRejectedValue(new Error('offline'));
  try {
    await logStoreAdStep({ step: 'loaded', phase: 'load' });
    expect(flush).not.toHaveBeenCalled();
    await logStoreAdStep({ step: 'failed', phase: 'terminal', success: false });
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({
      event: 'store_ad_load', source: 'store', buildNumber: '42',
    }));
    expect(flush).toHaveBeenCalledTimes(1);
  } finally {
    write.mockRestore();
    flush.mockRestore();
  }
});

describe('bounded diagnostics', () => {
  beforeEach(() => {
    consentEnabled.value = true;
  });

  it('preserves the release snapshot of queued events across a binary upgrade', async () => {
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn(async (records: DiagnosticRecord[]) => ({ acceptedIds: records.map(record => record.id), rejected: [] }));
    const oldLaunch = createDiagnostics(database, upload, () => 1_000, metadata, () => 'old-event');
    await oldLaunch.write({ event: 'diagnostic_error', buildNumber: 'caller-build', appVersion: 'caller-version' });
    const newLaunch = createDiagnostics(database, upload, () => 2_000,
      { sessionId: 'new-session', buildNumber: '43', appVersion: '0.1.4' }, () => 'new-event');
    await newLaunch.write({ event: 'diagnostic_error' });
    await newLaunch.flush();
    expect(upload.mock.calls[0][0].map(record => ({ sessionId: record.sessionId, payload: record.payload }))).toEqual([
      { sessionId: metadata.sessionId, payload: { buildNumber: '42', appVersion: '0.1.3' } },
      { sessionId: 'new-session', payload: { buildNumber: '43', appVersion: '0.1.4' } },
    ]);
  });

  it('skips insert and upload when diagnostic consent is off', async () => {
    consentEnabled.value = false;
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn();
    const diagnostics = createDiagnostics(
      database,
      upload,
      () => 1_000,
      metadata,
      () => 'id-1',
    );
    await diagnostics.write({ event: 'location_callback' });
    expect(database.records.size).toBe(0);
    await expect(diagnostics.flush()).resolves.toEqual({ sent: 0, remaining: 0 });
    expect(upload).not.toHaveBeenCalled();
  });

  it('does not record or flush store_ad_* when consent is off', async () => {
    consentEnabled.value = false;
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn(async (records: DiagnosticRecord[]) => ({
      acceptedIds: records.map((r) => r.id),
      rejected: [],
    }));
    let id = 0;
    const diagnostics = createDiagnostics(
      database,
      upload,
      () => 1_000,
      metadata,
      () => `ad-${id++}`,
    );
    await diagnostics.write({
      event: 'store_ad_load',
      step: 'missing_module',
      phase: 'terminal',
      status: 'missing_module',
      success: false,
      modulePresent: false,
    });
    expect(database.records.size).toBe(0);
    await expect(diagnostics.flush()).resolves.toEqual({ sent: 0, remaining: 0 });
    expect(upload).not.toHaveBeenCalled();
  });

  it('purges queued ad diagnostics when consent is revoked before upload', async () => {
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn();
    const diagnostics = createDiagnostics(database, upload, () => 1_000, metadata, () => 'ad');
    await diagnostics.write({ event: 'store_ad_load', phase: 'terminal' });
    expect(database.records.size).toBe(1);
    consentEnabled.value = false;
    await expect(diagnostics.flush()).resolves.toEqual({ sent: 0, remaining: 0 });
    expect(database.records.size).toBe(0);
    consentEnabled.value = true;
    await diagnostics.flush();
    expect(upload).not.toHaveBeenCalled();
  });

  it('redacts secrets, exact coordinates, email and raw error messages', async () => {
    const diagnostics = createDiagnostics(
      new MemoryDiagnosticDatabase(),
      jest.fn(),
      () => 1_000,
      metadata,
      () => '00000000-0000-4000-8000-000000000001',
    );

    await diagnostics.write({
      event: 'location_upload_failed',
      errorCode: 'offline',
      trackingMode: 'teamNavigation',
      pushToken: 'secret-token',
      token: 'secret-token-2',
      latitude: 25.04,
      longitude: 121.5,
      email: 'person@example.com',
      errorMessage: 'socket exposed a private URL',
      errMsg: 'SDK request https://private.example/?token=secret-token',
    } as never);

    const exported = await diagnostics.exportJson();
    expect(exported).toContain('offline');
    expect(exported).toContain('teamNavigation');
    expect(exported).not.toMatch(/secret-token|25\.04|121\.5|person@example\.com|private URL|private\.example/);
  });

  it('rechecks consent after reading the pending batch', async () => {
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn();
    const diagnostics = createDiagnostics(database, upload, () => 1_000, metadata, () => 'ad');
    await diagnostics.write({ event: 'store_ad_load' });
    const getPending = database.getPending.bind(database);
    database.getPending = async (limit) => {
      const records = await getPending(limit);
      consentEnabled.value = false;
      return records;
    };
    await expect(diagnostics.flush()).resolves.toEqual({ sent: 0, remaining: 0 });
    expect(upload).not.toHaveBeenCalled();
    expect(database.records.size).toBe(0);
  });

  it('sanitizes legacy queued payloads before export and upload', async () => {
    const database = new MemoryDiagnosticDatabase();
    database.records.set('legacy', {
      id: 'legacy', timestamp: 1_000, sessionId: 'session', event: 'store_ad_load',
      navigationSessionId: null, attempts: 0, uploadedAt: null,
      payload: { errMsg: 'https://private.example/?token=secret', errorCode: 'offline', token: 'secret' },
    });
    const upload = jest.fn(async (records: DiagnosticRecord[]) => ({
      acceptedIds: records.map((record) => record.id), rejected: [],
    }));
    const diagnostics = createDiagnostics(database, upload, () => 1_000, metadata, () => 'new');
    expect((await diagnostics.list())[0].payload).toEqual({ errorCode: 'offline' });
    expect(await diagnostics.exportJson()).not.toMatch(/private\.example|secret|errMsg/);
    await diagnostics.flush();
    expect(upload.mock.calls[0][0][0].payload).toEqual({ errorCode: 'offline' });
  });

  it('uploads ad diagnostics with consent while preserving failure scheduling', async () => {
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn(async (records: DiagnosticRecord[]) => ({
      acceptedIds: records.map((record) => record.id), rejected: [],
    }));
    const diagnostics = createDiagnostics(database, upload, () => 1_000, metadata, () => 'ad');
    await diagnostics.write({ event: 'store_ad_load', success: false, step: 'missing_module' });
    await expect(diagnostics.flush()).resolves.toEqual({ sent: 1, remaining: 0 });
    expect(upload.mock.calls[0][0][0].payload.step).toBe('missing_module');
  });

  it('keeps at most 10,000 records and removes events older than 72 hours', async () => {
    let now = 72 * 60 * 60 * 1_000 + 1;
    let sequence = 0;
    const database = new MemoryDiagnosticDatabase();
    database.records.set('old', {
      id: 'old',
      timestamp: 0,
      sessionId: metadata.sessionId,
      event: 'diagnostic_error',
      navigationSessionId: null,
      payload: {},
      attempts: 0,
      uploadedAt: null,
    });
    const diagnostics = createDiagnostics(
      database,
      jest.fn(),
      () => now++,
      metadata,
      () => `event-${sequence++}`,
    );

    for (let index = 0; index < 10_005; index += 1) {
      await diagnostics.write({ event: 'diagnostic_error', errorCode: 'test' });
    }

    expect((await diagnostics.list()).length).toBe(10_000);
    expect(database.records.has('old')).toBe(false);
  });

  it('prunes storage once per burst of writes instead of after every insert', async () => {
    const database = new MemoryDiagnosticDatabase();
    const cleanup = jest.spyOn(database, 'cleanup');
    let id = 0;
    const diagnostics = createDiagnostics(database, jest.fn(), () => 5_000, metadata, () => `event-${id++}`);
    for (let index = 0; index < 50; index += 1) {
      await diagnostics.write({ event: 'location_rejected_distance', distanceM: index });
    }
    expect(database.records.size).toBe(50);
    expect(cleanup.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('prunes expired events on a later write once the cleanup interval has passed', async () => {
    let now = 1_000;
    let id = 0;
    const database = new MemoryDiagnosticDatabase();
    const diagnostics = createDiagnostics(database, jest.fn(), () => now, metadata, () => `event-${id++}`);
    await diagnostics.write({ event: 'diagnostic_error' });
    now += 72 * 60 * 60 * 1_000 + 1;
    await diagnostics.write({ event: 'diagnostic_error' });
    expect([...database.records.keys()]).toEqual(['event-1']);
  });

  it('records new events while a flush upload is still on the network', async () => {
    let id = 0;
    let releaseUpload!: () => void;
    const uploadGate = new Promise<void>((resolve) => { releaseUpload = resolve; });
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn(async (records: DiagnosticRecord[]) => {
      await uploadGate;
      return { acceptedIds: records.map((record) => record.id), rejected: [] };
    });
    const diagnostics = createDiagnostics(database, upload, () => 5_000, metadata, () => `event-${id++}`);
    await diagnostics.write({ event: 'diagnostic_error' });
    const flushing = diagnostics.flush();
    const secondFlush = diagnostics.flush();
    await new Promise((resolve) => setImmediate(resolve));
    expect(upload).toHaveBeenCalledTimes(1);

    await diagnostics.write({ event: 'location_outbox_enqueued' });
    expect(database.records.has('event-1')).toBe(true);

    releaseUpload();
    await expect(flushing).resolves.toEqual({ sent: 1, remaining: 1 });
    await expect(secondFlush).resolves.toEqual({ sent: 1, remaining: 0 });
    expect(upload.mock.calls.map((call) => call[0].map((record) => record.id))).toEqual([['event-0'], ['event-1']]);
  });

  it('drops successful callback noise in minimal mode but preserves callback errors', async () => {
    let id = 0;
    const diagnostics = createDiagnostics(
      new MemoryDiagnosticDatabase(),
      jest.fn(),
      () => 1_000,
      metadata,
      () => `event-${id++}`,
      'minimal',
    );

    await diagnostics.write({ event: 'location_callback', success: true });
    await diagnostics.write({ event: 'location_callback', success: false, errorCode: 'timeout' });

    expect((await diagnostics.list()).map((record) => record.payload.errorCode)).toEqual(['timeout']);
  });

  it('uploads one batch of 100 and marks only accepted records uploaded', async () => {
    let id = 0;
    const database = new MemoryDiagnosticDatabase();
    const upload = jest.fn(async (records: DiagnosticRecord[]) => ({
      acceptedIds: records.slice(0, 99).map((record) => record.id),
      rejected: [{ id: records[99].id, reason: 'invalid_event' }],
    }));
    const diagnostics = createDiagnostics(
      database,
      upload,
      () => 5_000,
      metadata,
      () => `event-${id++}`,
    );
    for (let index = 0; index < 101; index += 1) {
      await diagnostics.write({ event: 'diagnostic_error', errorCode: 'test' });
    }

    await expect(diagnostics.flush()).resolves.toEqual({ sent: 99, remaining: 2 });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toHaveLength(100);
    expect(database.records.get('event-99')).toMatchObject({ attempts: 1, uploadedAt: null });
  });

  it('summarizes event and pending counts without exposing payload values', async () => {
    let id = 0;
    const diagnostics = createDiagnostics(
      new MemoryDiagnosticDatabase(),
      jest.fn(),
      () => 8_000,
      metadata,
      () => `event-${id++}`,
    );
    await diagnostics.write({ event: 'location_upload_failed', errorCode: 'offline' });
    await diagnostics.write({ event: 'tracking_mode_changed', trackingMode: 'foreground' });

    await expect(diagnostics.summary()).resolves.toEqual({
      total: 2,
      pending: 2,
      lastTimestamp: 8_000,
      byEvent: { location_upload_failed: 1, tracking_mode_changed: 1 },
    });
  });

  it('allowlists navigation conflict release attribution only with consent', async () => {
    const database = new MemoryDiagnosticDatabase();
    const diagnostics = createDiagnostics(
      database,
      jest.fn(),
      () => 1_000,
      metadata,
      () => 'conflict-1',
    );

    await diagnostics.write({
      event: 'navigation_terminal_conflict',
      source: 'cancel',
      navigationSessionId: '11111111-1111-4111-8111-111111111111',
      expectedVersion: 1,
      updateId: 'eas-update-1',
      runtimeVersion: '56.0.0',
      appVersion: '0.1.3',
    });
    expect(database.records.get('conflict-1')?.payload).toEqual({
      source: 'cancel',
      expectedVersion: 1,
      updateId: 'eas-update-1',
      runtimeVersion: '56.0.0',
      appVersion: '0.1.3',
      buildNumber: '42',
    });

    consentEnabled.value = false;
    await diagnostics.write({ event: 'navigation_terminal_conflict' });
    expect(database.records.size).toBe(1);
  });
});
