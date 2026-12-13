import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeInviteCode, readInviteLink, readLastActiveTeam, writeLastActiveTeam } from '../navigation/teamEntry';
import { formatInviteCode } from '../utils/inviteCode';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const origin = 'https://hithera-legal.test';

describe('team entry boundaries', () => {
  it('normalizes additions and pasted invite codes once', () => {
    expect(normalizeInviteCode(' tes-t42! ')).toBe('TEST42');
    expect(normalizeInviteCode('ABCDE')).toBe('ABCDE');
    expect(normalizeInviteCode('TEST42Q')).toBe('TEST42');
    expect(normalizeInviteCode('o1d-i0abc')).toBe('DABC');
  });

  it('opens exact invite destinations, leaving OAuth callbacks and unknown hosts alone', () => {
    expect(readInviteLink('hither://join?code=TES-T42', origin)).toBe('TEST42');
    expect(readInviteLink(`${origin}/join?code=TEST42`, origin)).toBe('TEST42');
    expect(readInviteLink(`${origin}/auth/callback?code=TEST42`, origin)).toBeNull();
    expect(readInviteLink('https://unknown.test/join?code=TEST42', origin)).toBeNull();
    expect(readInviteLink('hither://join?code=TEST42&code=TEST43', origin)).toBeNull();
    expect(readInviteLink('hither://join?code=TEST42#x', origin)).toBeNull();
    expect(readInviteLink('hither://join?code=TEST', origin)).toBeNull();
    expect(readInviteLink('hither://join?code=OLD123', origin)).toBeNull();
    expect(readInviteLink('hither://join?code=TEST42ABCDEFGHJKLMNP', origin)).toBeNull();
  });

  it('formats six-character invitations as two groups of three', () => {
    expect(formatInviteCode('TEST42')).toBe('TES-T42');
    expect(formatInviteCode('')).toBe('');
  });

  it('persists the active team for the selected account and clears it when the user returns to entry', async () => {
    await AsyncStorage.clear();
    await writeLastActiveTeam('a', 'team-a');
    await writeLastActiveTeam('b', 'team-b');
    await expect(readLastActiveTeam('a')).resolves.toBe('team-a');
    await expect(readLastActiveTeam('b')).resolves.toBe('team-b');
    await writeLastActiveTeam('a', null);
    await expect(readLastActiveTeam('a')).resolves.toBeNull();
    await expect(readLastActiveTeam('b')).resolves.toBe('team-b');
  });
});
