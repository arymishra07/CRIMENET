import { describe, expect, it } from 'bun:test';
import { detectAndEmbed } from './face-service.client.js';

/** The shape `compute_quality_score` returns in face-recognition-service/engines/base.py. */
const quality = { iod: 41.2, pose: { pitch: 0, yaw: 0, roll: 0 }, blur: 310.5, exposure: 122.9 };

function reply(face: Record<string, unknown>) {
  globalThis.fetch = (async () =>
    Response.json({ engine: 'opencv_sface', modelVersion: '2021dec', dim: 2, faces: [face] })) as unknown as typeof fetch;
}

const face = { bbox: [0, 0, 9, 9], det_score: 0.9, embedding: [0.1, 0.2], keypoints: [], pose: [0, 0, 0], quality_score: 0.7, quality, restored: false };

describe('face service reply', () => {
  it('accepts the nested quality report the engine sends', async () => {
    reply(face);
    const result = await detectAndEmbed(Buffer.from('x'), 'a.jpg', 'image/jpeg');
    expect(result.faces[0]?.quality).toEqual(quality);
  });

  it('refuses a face without an embedding', async () => {
    reply({ ...face, embedding: undefined });
    await expect(detectAndEmbed(Buffer.from('x'), 'a.jpg', 'image/jpeg')).rejects.toMatchObject({ statusCode: 502 });
  });
});
