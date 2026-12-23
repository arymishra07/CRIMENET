import { describe, it, expect } from 'bun:test';
import { computeMerkleRoot, computeMerkleProof, sha256hex } from '../chain.js';

describe('Merkle tree', () => {
  it('root of a single leaf is that leaf', () => {
    const h = sha256hex('leaf1');
    expect(computeMerkleRoot([h])).toBe(h);
  });

  it('root of two leaves is sha256(h1+h2)', () => {
    const h1 = sha256hex('leaf1');
    const h2 = sha256hex('leaf2');
    const expected = sha256hex(h1 + h2);
    expect(computeMerkleRoot([h1, h2])).toBe(expected);
  });

  it('proof for a leaf verifies against the root', () => {
    const leaves = [sha256hex('a'), sha256hex('b'), sha256hex('c'), sha256hex('d')];
    const root = computeMerkleRoot(leaves);

    for (let idx = 0; idx < leaves.length; idx++) {
      const { root: pRoot, proof } = computeMerkleProof(leaves, idx);
      expect(pRoot).toBe(root);

      // Manually verify the proof
      let hash = leaves[idx]!;
      for (let i = 0; i < proof.length; i++) {
        const sibling = proof[i]!;
        const posInLevel = Math.floor(idx / Math.pow(2, i)) % 2;
        if (posInLevel === 0) {
          hash = sha256hex(hash + sibling);
        } else {
          hash = sha256hex(sibling + hash);
        }
      }
      expect(hash).toBe(root);
    }
  });

  it('proof for an odd-length list verifies', () => {
    const leaves = [sha256hex('x'), sha256hex('y'), sha256hex('z')];
    const root = computeMerkleRoot(leaves);
    for (let idx = 0; idx < leaves.length; idx++) {
      const { root: pRoot } = computeMerkleProof(leaves, idx);
      expect(pRoot).toBe(root);
    }
  });

  it('mutating a leaf changes the root', () => {
    const original = [sha256hex('a'), sha256hex('b')];
    const tampered = [sha256hex('TAMPERED'), sha256hex('b')];
    expect(computeMerkleRoot(original)).not.toBe(computeMerkleRoot(tampered));
  });
});
