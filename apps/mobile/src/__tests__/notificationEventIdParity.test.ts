/**
 * Parity contract: mobile buildAlignedNotificationEventId must match
 * production Deno eventIdFromPayload for the same vectors.
 *
 * Vectors: supabase/functions/send-push/eventId.vectors.json
 * Deno side runs the real eventId.ts (eventId_test.ts) — this Jest file
 * does NOT reimplement Deno logic.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildAlignedNotificationEventId,
  mapPushCategoryToEventKey,
  eventIdFromPushData,
} from '../utils/notificationDeliveryPolicy';

const sendPushDir = join(__dirname, '../../../../supabase/functions/send-push');
const vectorsPath = join(sendPushDir, 'eventId.vectors.json');
const eventIdModulePath = join(sendPushDir, 'eventId.ts');
const eventIdTestPath = join(sendPushDir, 'eventId_test.ts');
const indexPath = join(sendPushDir, 'index.ts');

type Vector = {
  name: string;
  mobile: Parameters<typeof buildAlignedNotificationEventId>[0];
  deno: Record<string, unknown>;
  expected: string;
  push: { eventId: string; eventIdV2?: string };
};

const vectors: Vector[] = JSON.parse(readFileSync(vectorsPath, 'utf8'));

describe('notification event identity parity (mobile ↔ send-push production)', () => {
  it('loads shared vectors next to production eventId.ts', () => {
    expect(existsSync(vectorsPath)).toBe(true);
    expect(existsSync(eventIdModulePath)).toBe(true);
    expect(existsSync(eventIdTestPath)).toBe(true);
    expect(vectors.length).toBeGreaterThanOrEqual(6);
  });

  it.each(vectors.map((v) => [v.name, v] as const))(
    'mobile matches golden expected for %s',
    (_name, v) => {
      expect(buildAlignedNotificationEventId(v.mobile)).toBe(v.expected);
      expect(eventIdFromPushData(v.push)).toBe(v.expected);
    },
  );

  it('send-push index imports production eventIdFromPayload (no local reimplementation)', () => {
    const indexSrc = readFileSync(indexPath, 'utf8');
    const eventIdSrc = readFileSync(eventIdModulePath, 'utf8');
    expect(indexSrc).toMatch(/from ["']\.\/eventId\.ts["']/);
    expect(indexSrc).toContain('...eventIdsFromPayload(payload)');
    // Helpers must not be re-declared inline in index.ts
    expect(indexSrc).not.toMatch(/function mapPushCategoryToEventKey\s*\(/);
    expect(indexSrc).not.toMatch(/function eventIdFromPayload\s*\(/);
    expect(eventIdSrc).toContain('export function eventIdFromPayload');
    expect(eventIdSrc).toContain('export function mapPushCategoryToEventKey');
    expect(eventIdSrc.toLowerCase()).toContain('keep lockstep with mobile');
  });

  it('Deno eventId_test exercises production module + shared vectors', () => {
    const testSrc = readFileSync(eventIdTestPath, 'utf8');
    expect(testSrc).toContain('from "./eventId.ts"');
    expect(testSrc).toContain('eventId.vectors.json');
    expect(testSrc).toContain('eventIdFromPayload');
    expect(testSrc).not.toMatch(/function eventIdFromPayload\s*\(/);
  });

  it('mapPushCategoryToEventKey covers arrival → member_arrival', () => {
    expect(mapPushCategoryToEventKey('arrival')).toBe('member_arrival');
  });

  it('collapseIdFromPayload produces deterministic <= 64-byte ASCII keys', () => {
    const { collapseIdFromPayload } = require('../../../../supabase/functions/send-push/eventId') as {
      collapseIdFromPayload: (payload: Record<string, unknown>) => string;
    };
    const warnA = collapseIdFromPayload({
      category: 'meet_warning',
      group_id: 'g1',
      sender_id: 'leader-1',
      destination_id: '123e4567-e89b-12d3-a456-426614174000',
      meet_at: '2026-07-15T10:00:00+00:00',
    });
    const warnB = collapseIdFromPayload({
      category: 'meet_warning',
      group_id: 'g1',
      sender_id: 'leader-2',
      destination_id: '123e4567-e89b-12d3-a456-426614174000',
      meet_at: '2026-07-15T10:00:00.000Z',
    });
    expect(warnA).toBe(warnB);
    expect(warnA.length).toBeLessThanOrEqual(64);
    expect(/^[\x21-\x7e]+$/.test(warnA)).toBe(true);

    const longNonAscii = collapseIdFromPayload({
      category: 'add_gathering',
      group_id: 'g'.repeat(40),
      sender_id: 's'.repeat(40),
      title: '埔頂路集合點超長標題'.repeat(5),
    });
    expect(longNonAscii.length).toBeGreaterThan(0);
    expect(longNonAscii.length).toBeLessThanOrEqual(64);
    expect(/^[\x21-\x7e]+$/.test(longNonAscii)).toBe(true);
  });
});
