import { formatInviteCode, isValidInviteCode, normalizeInviteCode } from '../utils/inviteCode';

describe('invite codes stay six characters for manual entry', () => {
  it('accepts exactly six alphabet characters', () => {
    expect(isValidInviteCode('ABC234')).toBe(true);
    expect(isValidInviteCode('ABC23')).toBe(false);
    expect(isValidInviteCode('ABC2345')).toBe(false);
    expect(isValidInviteCode('ABCDEFGHJKLMNPQRSTUV')).toBe(false);
  });

  it('normalizes typed input down to six characters', () => {
    expect(normalizeInviteCode('abc-234-xyz')).toBe('ABC234');
    expect(formatInviteCode('ABC234')).toBe('ABC-234');
  });
});
