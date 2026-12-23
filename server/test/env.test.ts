import { describe, it, expect } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { envSchema } from '../src/env.js';
import { z } from 'zod';

describe('env.example', () => {
    it('contains all keys from envSchema', () => {
        const examplePath = path.join(process.cwd(), '../.env.example');
        const exampleContent = fs.readFileSync(examplePath, 'utf8');
        const keys = exampleContent.split('\n').filter(line => line.includes('=')).map(line => line.split('=')[0]!.trim());
        
        const shape = (envSchema as any)._def.typeName === 'ZodEffects' ? (envSchema as any).innerType().shape : (envSchema as any).shape;
        for (const key of Object.keys(shape)) {
            expect(keys).toContain(key);
        }
    });
});

