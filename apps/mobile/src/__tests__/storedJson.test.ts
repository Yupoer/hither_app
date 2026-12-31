import {
  isPlainRecord,
  keepReadableRows,
  parseStoredJson,
  parseStoredJsonWith,
  toJsonRecord,
  toJsonValue,
} from '../utils/storedJson';
import {
  parseCoreOperationProjectionIntent,
  type CoreOperation,
} from '../types/coreData';

describe('stored JSON boundary', () => {
  it('returns parsed values and undefined only for unreadable text', () => {
    expect(parseStoredJson('{"a":[1,null]}')).toEqual({ a: [1, null] });
    expect(parseStoredJson('null')).toBeNull();
    expect(parseStoredJson('{"a":[1,')).toBeUndefined();
    expect(parseStoredJson('')).toBeUndefined();
  });

  it('validates parsed JSON records and converts values safely to Json', () => {
    expect(isPlainRecord({ a: 1 })).toBe(true);
    expect(isPlainRecord([1])).toBe(false);
    expect(isPlainRecord(null)).toBe(false);

    expect(
      parseStoredJsonWith('{"id":"u1"}', (v) =>
        isPlainRecord(v) && typeof v.id === 'string' ? v.id : null,
      ),
    ).toBe('u1');
    expect(parseStoredJsonWith(null, () => 'x')).toBeNull();
    expect(parseStoredJsonWith('{bad', () => 'x')).toBeNull();

    expect(toJsonValue({ a: 1, b: Number.NaN, c: undefined, d: [true, 'x', () => 1] })).toEqual({
      a: 1,
      b: null,
      d: [true, 'x', null],
    });
    expect(toJsonRecord([1, 2])).toBeNull();
    expect(toJsonRecord({ ok: true, drop: undefined })).toEqual({ ok: true });
  });

  it('narrows core operation payloads into discriminated projection intents', () => {
    const base: CoreOperation = {
      id: 'op-1',
      groupId: 'g-1',
      entityType: 'itinerary',
      entityId: 'd-1',
      entityVersion: 1,
      operationType: 'delete_destination',
      payload: {},
      createdAt: 1,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      conflictResult: null,
      updatedAt: 1,
    };
    expect(parseCoreOperationProjectionIntent(base)).toEqual({
      operationType: 'delete_destination',
      destinationId: 'd-1',
    });
    expect(
      parseCoreOperationProjectionIntent({
        ...base,
        operationType: 'set_daily_accommodation',
        payload: { stayDate: '2026-01-01', daily: { invalid: true } },
      }),
    ).toBeNull();
    expect(
      parseCoreOperationProjectionIntent({
        ...base,
        operationType: 'start_gathering',
      }),
    ).toBeNull();
  });

  it('keeps readable rows in order and discards each rejected row', async () => {
    const discard = jest.fn(async (_id: string) => undefined);
    const rows = [{ id: 'a', raw: '1' }, { id: 'b', raw: '{' }, { id: 'c', raw: '3' }];
    const values = await keepReadableRows(rows, row => {
      const value = parseStoredJson(row.raw);
      return value === undefined ? null : value as number;
    }, discard);
    expect(values).toEqual([1, 3]);
    expect(discard.mock.calls).toEqual([['b']]);
  });
});
