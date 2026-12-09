import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_TYPE_VALUES,
  notificationListQuerySchema,
  notificationListSchema,
  notificationParamsSchema,
} from './notifications.js';

const ID = '00000000-0000-4000-8000-000000000001';

describe('notification contracts', () => {
  it('pins the closed list of types', () => {
    expect([...NOTIFICATION_TYPE_VALUES]).toEqual([
      'APPLICATION_RECEIVED',
      'BEHAVIORAL_COMPLETED',
      'CHALLENGE_SUBMITTED',
      'GRADE_READY',
      'REPORT_READY',
      'EVALUATION_FAILED',
      'TECHNICAL_COMPLETED',
    ]);
  });

  it('rejects unknown params and unknown query keys (whitelist)', () => {
    expect(notificationParamsSchema.safeParse({ html: '<b>x</b>' }).success).toBe(false);
    expect(notificationListQuerySchema.safeParse({ userId: ID }).success).toBe(false);
    expect(notificationListQuerySchema.parse({}).limit).toBe(25);
  });

  it('defaults unreadCount, nextCursor and readAt for an older API', () => {
    const parsed = notificationListSchema.parse({
      items: [
        {
          id: ID,
          type: 'REPORT_READY',
          entityType: 'INTERVIEW',
          entityId: ID,
          createdAt: '2026-12-09T10:00:00.000Z',
        },
      ],
    });
    expect(parsed.unreadCount).toBe(0);
    expect(parsed.nextCursor).toBeNull();
    expect(parsed.items[0]?.readAt).toBeNull();
    expect(parsed.items[0]?.params).toEqual({});
  });
});
