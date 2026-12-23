import { describe, it, expect } from 'bun:test';
import { withStationScope } from './station-scope.middleware.js';
import { Role } from './rbac.policy.js';

describe('withStationScope', () => {
    it('injects policeStationId for INSPECTOR', () => {
        const base = { status: 'OPEN' };
        const result = withStationScope(Role.INSPECTOR, 'station-123', base);
        expect(result).toEqual({ status: 'OPEN', policeStationId: 'station-123' });
    });

    it('injects __no_station__ sentinel for INSPECTOR with missing station id', () => {
        const base = { status: 'OPEN' };
        
        const result1 = withStationScope(Role.INSPECTOR, null, base);
        expect(result1).toEqual({ status: 'OPEN', policeStationId: '__no_station__' });
        
        const result2 = withStationScope(Role.INSPECTOR, undefined, base);
        expect(result2).toEqual({ status: 'OPEN', policeStationId: '__no_station__' });
    });

    it('returns base where unchanged for ADMIN', () => {
        const base = { status: 'OPEN' };
        const result = withStationScope(Role.ADMIN, 'station-123', base);
        expect(result).toEqual({ status: 'OPEN' });
        // Ensure no mutation
        expect(result).not.toHaveProperty('policeStationId');
    });

    it('returns base where unchanged for AUDIT_LOGGER', () => {
        const base = { status: 'OPEN' };
        const result = withStationScope(Role.AUDIT_LOGGER, null, base);
        expect(result).toEqual({ status: 'OPEN' });
        expect(result).not.toHaveProperty('policeStationId');
    });
});
