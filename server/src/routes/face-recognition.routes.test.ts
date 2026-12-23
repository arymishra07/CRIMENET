import { describe, expect, it } from 'bun:test';
import { faceRecognitionRouter } from './face-recognition.routes.js';

describe('face routes', () => {
  it('asks for the biometric search permission, before reading the upload', () => {
    const layers = faceRecognitionRouter.stack.map((layer) => layer.route);
    const search = layers.find((route) => route?.path === '/search');
    const first = search!.stack[0]!.handle as { __permission?: string };
    expect(first.__permission).toBe('face:search');
  });
});
