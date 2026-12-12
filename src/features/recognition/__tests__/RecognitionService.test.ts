import { describe, it, expect } from 'vitest';
import { RecognitionService, decodeOutput, softmax } from '../services/RecognitionService';
import { TENSOR_SIZE } from '../../../constants';

describe('softmax / decodeOutput', () => {
  it('softmax returns a probability distribution', () => {
    const p = softmax([2, 1, 0]);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(p[0]!).toBeGreaterThan(p[1]!);
  });

  it('decodes top-1 plus 3 alternatives against the label list', () => {
    const out = decodeOutput([0.1, 0.6, 0.05, 0.25], ['a', 'b', 'c', 'd']);
    expect(out.text).toBe('b');
    expect(out.confidence).toBe(0.6);
    expect(out.alternatives.map((a) => a.text)).toEqual(['d', 'a', 'c']);
  });
});

describe('RecognitionService', () => {
  it('rejects tensors of the wrong size without throwing', async () => {
    const r = await new RecognitionService().predict(new Float32Array(10), 'char');
    expect(r.error).toBe('INVALID_STROKE');
    expect(r.text).toBeNull();
  });

  it('reports MODEL_UNAVAILABLE before it is initialised (no silent fake predictions)', async () => {
    const r = await new RecognitionService().predict(new Float32Array(TENSOR_SIZE), 'char');
    expect(r.error).toBe('MODEL_UNAVAILABLE');
  });
});
