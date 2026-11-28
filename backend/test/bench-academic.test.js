import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiPool } from '../src/ai/pool.js';
import {
  buildScenario,
  computeStrongMetrics,
  densityChecksum,
  formatCsv,
  runParallelPartitions,
  runSequentialPartitions,
  splitPartitions,
  summarizeTimes,
  verifyEquivalence,
} from '../scripts/bench-academic.js';

test('splitPartitions reparte N muestras en K particiones fijas que suman exactamente N', () => {
  const chunks = splitPartitions(50_000, 16);
  assert.equal(chunks.length, 16);
  assert.equal(chunks.reduce((a, b) => a + b, 0), 50_000);
  assert.ok(chunks.every((c) => c === 3125));

  const uneven = splitPartitions(20_003, 16);
  assert.equal(uneven.length, 16);
  assert.equal(uneven.reduce((a, b) => a + b, 0), 20_003);
  assert.equal(uneven.filter((c) => c === 1251).length, 3);
  assert.equal(uneven.filter((c) => c === 1250).length, 13);
});

test('equivalencia funcional bit a bit: secuencial, message y shared con 1, 2 y 4 workers dan idéntica densidad y checksum', async () => {
  const scenario = buildScenario(10);
  const samples = 4_000;
  const parts = 16;
  const seed = 1;

  const ref = runSequentialPartitions({ ...scenario, samples, parts, seed });
  assert.ok(ref.accepted > 0);
  assert.equal(ref.checksum, densityChecksum(ref.density));

  for (const mode of ['message', 'shared']) {
    for (const p of [1, 2, 4]) {
      const pool = new AiPool({ size: p, timeoutMs: 30_000 });
      try {
        const res = await runParallelPartitions(pool, { ...scenario, samples, parts, seed, mode });
        const check = verifyEquivalence(ref, res, `${mode}/p=${p}`);
        assert.equal(check.ok, true, check.reason);
        assert.equal(res.accepted, ref.accepted);
        assert.equal(res.checksum, ref.checksum);
        assert.deepEqual([...res.density], [...ref.density]);
      } finally {
        await pool.close();
      }
    }
  }
});

test('verifyEquivalence detecta cualquier discrepancia en accepted, checksum o celdas de densidad', () => {
  const ref = { density: Int32Array.from([10, 20, 30]), accepted: 100, checksum: 140 };
  assert.equal(verifyEquivalence(ref, { density: Int32Array.from([10, 20, 30]), accepted: 100, checksum: 140 }).ok, true);
  assert.equal(verifyEquivalence(ref, { density: Int32Array.from([10, 20, 30]), accepted: 99, checksum: 140 }).ok, false);
  assert.equal(verifyEquivalence(ref, { density: Int32Array.from([10, 21, 30]), accepted: 100, checksum: 140 }).ok, false);
});

test('computeStrongMetrics y summarizeTimes calculan mediana, desviación estándar, speedup, eficiencia y Karp-Flatt', () => {
  const stats = summarizeTimes([100, 90, 110, 95, 105]);
  assert.equal(stats.median_ms, 100);
  assert.equal(stats.mean_ms, 100);
  assert.equal(stats.min_ms, 90);
  assert.equal(stats.max_ms, 110);
  assert.ok(Math.abs(stats.stdev_ms - Math.sqrt(62.5)) < 1e-9);

  const m1 = computeStrongMetrics(200, 200, 1);
  assert.equal(m1.speedup, 1);
  assert.equal(m1.eficiencia, 1);
  assert.ok(Number.isNaN(m1.karp_flatt));

  const m2 = computeStrongMetrics(200, 100, 2);
  assert.equal(m2.speedup, 2);
  assert.equal(m2.eficiencia, 1);
  assert.ok(Math.abs(m2.karp_flatt - 0) < 1e-12);

  // Con T1=200, Tp=80 en p=4 -> S=2.5, E=0.625, e = (1/2.5 - 1/4)/(1 - 1/4) = (0.4 - 0.25)/0.75 = 0.2
  const m4 = computeStrongMetrics(200, 80, 4);
  assert.ok(Math.abs(m4.speedup - 2.5) < 1e-12);
  assert.ok(Math.abs(m4.eficiencia - 0.625) < 1e-12);
  assert.ok(Math.abs(m4.karp_flatt - 0.2) < 1e-12);
});

test('formatCsv genera las columnas requeridas por informe/results-to-latex.mjs y plot-results.js', () => {
  const csv = formatCsv([{
    experimento: 'strong', modo: 'shared', p: 2, muestras: 20000,
    t1_ms: 100, tp_ms: 52, speedup: 100 / 52, eficiencia: 100 / 52 / 2, karp_flatt: 0.04,
    size: 20, parts: 16, seed: 1, reps: 5, warmup: 2, pool_create_ms: 12.3, warmup_ms: 105.4,
    mean_ms: 52.5, stdev_ms: 1.2, cv_pct: 2.28, min_ms: 51.0, max_ms: 54.0,
    accepted: 18500, checksum: 12345678, exact_match: true,
  }]);
  const [header, row] = csv.trim().split('\n');
  const cols = header.split(',');
  for (const required of ['experimento', 'modo', 'p', 'muestras', 't1_ms', 'tp_ms', 'speedup', 'eficiencia', 'karp_flatt']) {
    assert.ok(cols.includes(required), `falta columna requerida: ${required}`);
  }
  assert.ok(row.startsWith('strong,shared,2,20000,100,52,'));
});
