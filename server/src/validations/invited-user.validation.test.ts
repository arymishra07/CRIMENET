import { describe, expect, it } from 'bun:test';
import { Role } from '../auth/policy/index.js';
import { createInvitedUserBodySchema, updateRoleBodySchema } from './invited-user.validation.js';

const email = 'officer@example.test';
const policeStationId = 'ckxxxxxxxxxxxxxxxxxxxxxxx';

describe('an invitation', () => {
  it('can be made for every designation there is, and for no other', () => {
    for (const role of Object.values(Role)) {
      expect([role, createInvitedUserBodySchema.safeParse({ email, role, policeStationId }).success]).toEqual([role, true]);
      expect(updateRoleBodySchema.safeParse({ role }).success).toBeTrue();
    }
    for (const role of ['ROOT', 'station_head', '']) expect(createInvitedUserBodySchema.safeParse({ email, role, policeStationId }).success).toBeFalse();
  });

  it('needs a station for a post that ends at the station', () => {
    const without = Object.values(Role).filter((role) => createInvitedUserBodySchema.safeParse({ email, role }).success);
    expect(without.sort()).toEqual(['ADMIN', 'ANALYST', 'AUDIT_LOGGER', 'FORENSIC_EXPERT', 'PROSECUTOR']);
  });
});
