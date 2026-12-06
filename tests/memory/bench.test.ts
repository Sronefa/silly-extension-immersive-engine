import { expect, it } from 'vitest';
import { benchStory, benchTable, runBench } from '../../src/memory/bench';
import { HashEmbedder } from '../../src/memory/embed';

/** The memory test bench as a regression test (npm run memory:bench prints the table). */
it('memory bench: recall finds what matters far outside the window, never shows a superseded fact as true', async () => {
  const scores = await runBench(benchStory(), [
    { name: 'no memory (window only)', none: true },
    { name: 'keywords only', links: false, weights: { entities: 0 } },
    { name: 'keywords + links', links: true },
    { name: 'keywords + links + hash vec', links: true, vectors: new HashEmbedder() },
    { name: 'small budget (120 tokens)', budget: 120 },
  ]);
  console.log(`\n${benchTable(scores)}\n`);
  const by = Object.fromEntries(scores.map((s) => [s.name, s]));
  expect(by['no memory (window only)']!.hit).toBe(0);
  expect(by['keywords + links']!.hitPlain).toBeGreaterThanOrEqual(0.88);
  expect(by['keywords + links']!.hitPlain).toBeGreaterThanOrEqual(by['keywords only']!.hitPlain);
  for (const s of scores) expect(s.stale).toBe(0);
  for (const s of scores) expect(s.tokens).toBeLessThanOrEqual(300);
});

/**
 * With a real embedding model (IEE_BENCH_MODEL_DIR = a folder of Hugging Face models, IEE_BENCH_MODEL = its name),
 * the bench also measures meaning search. Skipped otherwise.
 */
it.skipIf(!process.env.IEE_BENCH_MODEL_DIR)('memory bench with an embedding model', async () => {
  const t = await import('@huggingface/transformers');
  t.env.localModelPath = `${process.env.IEE_BENCH_MODEL_DIR!.replace(/\/$/, '')}/`;
  t.env.allowRemoteModels = false;
  const name = process.env.IEE_BENCH_MODEL ?? 'test/minilm';
  const pipe = await t.pipeline('feature-extraction', name, { dtype: 'q8' });
  const e5 = /e5/i.test(name);
  const embedder = {
    id: `local:${name}`,
    embed: async (texts: string[], kind: 'query' | 'passage') => {
      const out = await pipe(
        texts.map((x) => (e5 ? (kind === 'query' ? 'query: ' : 'passage: ') : '') + x),
        { pooling: 'mean', normalize: true },
      );
      return (out.tolist() as number[][]).map((v) => Float32Array.from(v));
    },
  };
  const scores = await runBench(benchStory(), [
    { name: 'keywords + links', links: true },
    { name: `+ ${name}`, links: true, vectors: embedder },
  ]);
  console.log(`\n${benchTable(scores)}\n`);
  expect(scores[1]!.hitSemantic).toBeGreaterThanOrEqual(scores[0]!.hitSemantic);
  expect(scores[1]!.hitPlain).toBeGreaterThanOrEqual(0.88);
}, 120_000);
