import { keepReadableRows, parseStoredJson } from '../utils/storedJson';

describe('stored JSON boundary', () => {
  it('returns parsed values and undefined only for unreadable text', () => {
    expect(parseStoredJson('{"a":[1,null]}')).toEqual({ a: [1, null] });
    expect(parseStoredJson('null')).toBeNull();
    expect(parseStoredJson('{"a":[1,')).toBeUndefined();
    expect(parseStoredJson('')).toBeUndefined();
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
