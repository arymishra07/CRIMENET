/**
 * Scores retrieval and answers against questions whose right passages a person has marked.
 *
 *   bun run eval:rag -- golden.json
 *
 * golden.json: [{ "caseId": "...", "question": "...", "expected": ["<chunk id>", ...] }]
 * The ids must be real rows of the database in .env. Nothing is written unless it was measured.
 */
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { analyzeQuery } from '../src/rag/analyzer.js';
import { retrieveNarrative } from '../src/rag/retriever.js';
import { evaluateRetrieval } from '../src/rag/crag.js';
import { synthesizeAnswer } from '../src/rag/synthesizer.js';
import { checkGroundedness } from '../src/rag/grounding.js';
import { isLlmAvailable } from '../src/lib/llm-harness.js';

const goldenSchema = z
  .array(z.object({ caseId: z.string().min(1), question: z.string().min(1), expected: z.array(z.string().min(1)).min(1) }))
  .min(1);

function stop(reason: string): never {
  console.error(`Not evaluated: ${reason}`);
  process.exit(1);
}

const mean = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

async function runEval() {
  const file = process.argv[2];
  if (!file) stop('give the file of marked questions, e.g. bun run eval:rag -- golden.json');
  if (!isLlmAvailable()) stop('no language model is configured');
  const golden = goldenSchema.parse(JSON.parse(fs.readFileSync(file, 'utf-8')));

  const results = [];
  for (const item of golden) {
    const started = Date.now();
    try {
      const analyzed = await analyzeQuery(item.question, '', item.caseId);
      const retrieved = await retrieveNarrative(item.caseId, analyzed.standaloneQuestion, analyzed.intent || 'NARRATIVE');
      const ids = retrieved.map((r) => r.chunkId);
      const first = ids.findIndex((id) => item.expected.includes(id));
      const crag = await evaluateRetrieval(analyzed.standaloneQuestion, retrieved);
      const synthesis = await synthesizeAnswer(item.question, crag.chunks, []);
      const grounded = await checkGroundedness(synthesis.answer, crag.chunks, []);
      results.push({
        question: item.question,
        mrr: first < 0 ? 0 : 1 / (first + 1),
        recallAt10: item.expected.filter((id) => ids.slice(0, 10).includes(id)).length / item.expected.length,
        groundedness: grounded.score,
        latency: Date.now() - started,
      });
    } catch (err) {
      console.error(`Failed: ${item.question}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (results.length === 0) stop(`none of the ${golden.length} questions could be run`);

  const latencies = results.map((r) => r.latency).sort((a, b) => a - b);
  const report = {
    timestamp: new Date().toISOString(),
    asked: golden.length,
    measured: results.length,
    metrics: {
      mrr: mean(results.map((r) => r.mrr)),
      recallAt10: mean(results.map((r) => r.recallAt10)),
      // An answer that could not be checked is left out, not counted as unsupported.
      groundedness: mean(results.flatMap((r) => (r.groundedness === null ? [] : [r.groundedness]))),
      latency: { p50: latencies[Math.floor(latencies.length * 0.5)], p95: latencies[Math.floor(latencies.length * 0.95)] },
    },
    details: results,
  };

  const outDir = path.join(process.cwd(), 'docs', 'rag-eval');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `eval-${Date.now()}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(`Measured ${results.length} of ${golden.length}. Written to ${outFile}`);
  console.log(JSON.stringify(report.metrics, null, 2));
  process.exit(0);
}

runEval().catch((err) => stop(err instanceof Error ? err.message : String(err)));
