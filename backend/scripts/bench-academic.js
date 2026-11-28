/**
 * Benchmark académico científicamente equivalente para el artículo IEEE (TEL-420 Sistemas Paralelos).
 *
 * Garantiza equivalencia funcional estricta (bit a bit) entre:
 *   - Referencia secuencial genuina (hilo principal, sin Worker Threads ni AiPool)
 *   - Paralelo con Worker Threads por paso de mensajes (modo 'message')
 *   - Paralelo con Worker Threads por memoria compartida (modo 'shared', SharedArrayBuffer + Atomics)
 *
 * Metodología:
 *   1. Cantidad fija de particiones lógicas K (--parts, por defecto 16) con independencia del número de workers p.
 *   2. Cada partición lógica k ∈ [0, K-1] recibe exactamente floor(N/K) + (k < N%K ? 1 : 0) muestras y la semilla
 *      determinista chunkSeed(seed, k).
 *   3. Tanto la referencia secuencial como el pool de p workers procesan exactamente las mismas K particiones y
 *      reducen las densidades (sin incluir bestCell en ninguno o incluyéndolo en todos si se pasa --include-best-cell).
 *   4. Se verifica que el vector density[0..n-1], accepted y checksum coincidan bit a bit contra la referencia
 *      secuencial. Cualquier discrepancia aborta la ejecución con código de error.
 *   5. Se mide por separado la creación del pool (pool_create_ms), las iteraciones de calentamiento (--warmup) y
 *      las repeticiones medidas (--reps), reportando mediana, media, desviación estándar, mínimo y máximo.
 *
 * Uso:
 *   node backend/scripts/bench-academic.js [opciones]
 *     --only strong,weak     experimentos a ejecutar (por defecto: strong)
 *     --workers 1,2,4        cantidades de workers p (por defecto: 1,2,4 hasta núcleos disponibles)
 *     --modes message,shared modalidades de comunicación (por defecto: message,shared)
 *     --size 20              lado del tablero (8, 10, 12, 15, 20; por defecto: 20)
 *     --samples 50000        muestras totales N en escalabilidad fuerte (por defecto: 50000)
 *     --parts 16             particiones lógicas fijas K en escalabilidad fuerte (por defecto: 16)
 *     --seed 1               semilla base (por defecto: 1)
 *     --warmup 2             corridas de calentamiento por configuración (por defecto: 2)
 *     --reps 5               corridas medidas por configuración (por defecto: 5)
 *     --csv ruta.csv         exporta resultados en CSV compatible con informe/results-to-latex.mjs y plot-results.js
 */
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { bestCell, sampleDensity } from '../src/ai/montecarlo.js';
import { AiPool } from '../src/ai/pool.js';
import { chunkSeed, mulberry32 } from '../src/ai/rng.js';
import { fleetFor } from '../src/domain/fleet.js';

/** Escenario de referencia a mitad de partida (idéntico a mc_core.h, mc-checksum.js y bench-parallel.js). */
export function buildScenario(size = 20) {
  const n = size * size;
  const shots = new Array(n).fill(0);
  for (const [i, v] of [[size * 3 + 4, 2], [size * 3 + 5, 2], [1, 1], [size + 7, 1], [n - 1, 1], [n - 2, 1]]) {
    shots[i] = v;
  }
  const remaining = fleetFor(size).map((f) => f.length);
  return { size, n, shots, remaining };
}

/** Reparte `total` muestras en `parts` particiones lógicas iguales (±1). */
export function splitPartitions(total, parts) {
  const base = Math.floor(total / parts);
  const extra = total % parts;
  return Array.from({ length: parts }, (_, k) => base + (k < extra ? 1 : 0)).filter((n) => n > 0);
}

/** Suma de control de 32 bits sin signo (idéntica a density_checksum en kernels/mc_core.h y mc-checksum.js). */
export function densityChecksum(density) {
  let sum = 0;
  for (let i = 0; i < density.length; i++) {
    sum += density[i] * (i + 1);
  }
  return sum % 4294967296;
}

/** Comprueba igualdad exacta celda por celda entre dos resultados de densidad. */
export function verifyEquivalence(reference, candidate, label = '') {
  if (candidate.accepted !== reference.accepted) {
    return {
      ok: false,
      reason: `${label}: accepted distinto (esperado ${reference.accepted}, obtenido ${candidate.accepted})`,
    };
  }
  if (candidate.checksum !== reference.checksum) {
    return {
      ok: false,
      reason: `${label}: checksum distinto (esperado ${reference.checksum}, obtenido ${candidate.checksum})`,
    };
  }
  if (candidate.density.length !== reference.density.length) {
    return {
      ok: false,
      reason: `${label}: longitud de densidad distinta (${candidate.density.length} vs ${reference.density.length})`,
    };
  }
  for (let i = 0; i < reference.density.length; i++) {
    if (candidate.density[i] !== reference.density[i]) {
      return {
        ok: false,
        reason: `${label}: discrepancia en casilla ${i} (esperado ${reference.density[i]}, obtenido ${candidate.density[i]})`,
      };
    }
  }
  return { ok: true, reason: '' };
}

/**
 * Ejecución secuencial genuina en un solo hilo (sin Worker Threads ni AiPool) sobre las K particiones lógicas.
 */
export function runSequentialPartitions({ size, shots, remaining, samples, parts = 16, seed = 1, includeBestCell = false }) {
  const n = size * size;
  const density = new Int32Array(n);
  let accepted = 0;
  const chunks = splitPartitions(samples, parts);
  for (let k = 0; k < chunks.length; k++) {
    const r = sampleDensity({
      size,
      shots,
      remaining,
      samples: chunks[k],
      rng: mulberry32(chunkSeed(seed, k)),
    });
    for (let i = 0; i < n; i++) density[i] += r.density[i];
    accepted += r.accepted;
  }
  const cell = includeBestCell ? bestCell(density, shots, mulberry32(seed)) : -1;
  return { density, accepted, checksum: densityChecksum(density), cell };
}

/**
 * Ejecución paralela en un AiPool activo de p workers sobre las MISMAS K particiones lógicas.
 */
export async function runParallelPartitions(pool, { size, shots, remaining, samples, parts = 16, seed = 1, mode = 'shared', includeBestCell = false }) {
  const { density, accepted } = await pool.density({
    size,
    shots,
    remaining,
    samples,
    mode,
    seed,
    parts,
  });
  const cell = includeBestCell ? bestCell(density, shots, mulberry32(seed)) : -1;
  return { density, accepted, checksum: densityChecksum(density), cell };
}

/** Estadísticas descriptivas de una serie de tiempos en milisegundos. */
export function summarizeTimes(times) {
  if (!times.length) throw new Error('Se requiere al menos una medición de tiempo');
  const sorted = [...times].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 === 1 ? sorted[Math.floor(n / 2)] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? sorted.reduce((acc, t) => acc + (t - mean) ** 2, 0) / (n - 1) : 0;
  const stdev = Math.sqrt(variance);
  const q1 = sorted[Math.floor((n - 1) * 0.25)];
  const q3 = sorted[Math.floor((n - 1) * 0.75)];
  return {
    median_ms: median,
    mean_ms: mean,
    stdev_ms: stdev,
    cv_pct: mean > 0 ? (stdev / mean) * 100 : 0,
    min_ms: sorted[0],
    max_ms: sorted[n - 1],
    iqr_ms: q3 - q1,
  };
}

/** Calcula Speedup, Eficiencia y métrica de Karp-Flatt para escalabilidad fuerte. */
export function computeStrongMetrics(t1Ms, tpMs, p) {
  const speedup = t1Ms / tpMs;
  const eficiencia = speedup / p;
  const karp_flatt = p > 1 ? (1 / speedup - 1 / p) / (1 - 1 / p) : NaN;
  return { speedup, eficiencia, karp_flatt };
}

/** Mide una función asíncrona o síncrona con calentamientos separados y `reps` repeticiones medidas. */
export async function measureTask(fn, { warmup = 2, reps = 5 } = {}) {
  const tWarm0 = performance.now();
  let lastResult = null;
  for (let w = 0; w < warmup; w++) {
    lastResult = await fn();
  }
  const warmup_ms = performance.now() - tWarm0;

  const times = [];
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now();
    lastResult = await fn();
    times.push(performance.now() - t0);
  }
  return {
    ...summarizeTimes(times),
    warmup_ms,
    times,
    result: lastResult,
  };
}

/** Formatea filas en CSV compatible con informe/results-to-latex.mjs y backend/scripts/plot-results.js. */
export function formatCsv(rows) {
  if (!rows.length) return '';
  const cols = [
    'experimento', 'modo', 'p', 'muestras', 't1_ms', 'tp_ms', 'speedup', 'eficiencia', 'karp_flatt',
    'size', 'parts', 'seed', 'reps', 'warmup', 'pool_create_ms', 'warmup_ms',
    'mean_ms', 'stdev_ms', 'cv_pct', 'min_ms', 'max_ms', 'accepted', 'checksum', 'exact_match',
  ];
  const fmtVal = (v) => {
    if (v === null || v === undefined || Number.isNaN(v)) return '';
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : (+v.toFixed(4)).toString();
    return String(v);
  };
  return [
    cols.join(','),
    ...rows.map((r) => cols.map((c) => fmtVal(r[c])).join(',')),
  ].join('\n') + '\n';
}

// ------------------------------------------------------------------ CLI
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
    return acc;
  }, []));

  const CORES = os.availableParallelism();
  const SIZE = Number(args.size) || 20;
  const SAMPLES = Number(args.samples) || 50_000;
  const PARTS = Number(args.parts) || 16;
  const SEED = Number(args.seed ?? 1) >>> 0;
  const WARMUP = Number(args.warmup ?? 2);
  const REPS = Number(args.reps) || 5;
  const INCLUDE_BEST = args['include-best-cell'] === 'true';
  const only = new Set((args.only ?? 'strong').split(','));
  const modes = (args.modes ?? 'message,shared').split(',');
  const defaultWorkers = [...new Set([1, 2, 4, 8, CORES].filter((p) => p <= Math.max(CORES, 2)))].sort((a, b) => a - b);
  const WORKERS = args.workers ? args.workers.split(',').map(Number) : defaultWorkers;

  const scenario = buildScenario(SIZE);
  const rows = [];
  const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '-');
  const log = (...cols) => console.log(cols.map((c, i) => String(c).padStart(i === 0 ? 0 : 11)).join(' '));

  console.log(`Núcleos disponibles: ${CORES}   Node ${process.version}   tablero ${SIZE}×${SIZE}`);
  console.log(`Particiones fijas: ${PARTS}   semilla: ${SEED}   warmup: ${WARMUP}   repeticiones: ${REPS} (mediana)`);

  if (only.has('strong')) {
    console.log(`\n${'='.repeat(98)}`);
    console.log(`1) ESCALABILIDAD FUERTE EQUIVALENTE  (${SAMPLES.toLocaleString()} muestras fijas en ${PARTS} particiones lógicas)`);
    console.log('T1 = secuencial puro sin pool (mismas K particiones y semillas). Creación de pool y warmup medidos aparte.');
    console.log(`${'='.repeat(98)}`);

    const seqStats = await measureTask(
      () => runSequentialPartitions({ ...scenario, samples: SAMPLES, parts: PARTS, seed: SEED, includeBestCell: INCLUDE_BEST }),
      { warmup: WARMUP, reps: REPS },
    );
    const ref = seqStats.result;
    const t1 = seqStats.median_ms;

    console.log(
      `T1 secuencial: mediana=${fmt(t1, 2)} ms  media=${fmt(seqStats.mean_ms, 2)} ms  `
      + `stdev=${fmt(seqStats.stdev_ms, 2)} ms (CV=${fmt(seqStats.cv_pct, 1)}%)  `
      + `[min=${fmt(seqStats.min_ms, 2)}, max=${fmt(seqStats.max_ms, 2)}]`,
    );
    console.log(`Referencia de corrección: accepted=${ref.accepted}  checksum=${ref.checksum}\n`);

    log('modo', 'hilos p', 'Tp med(ms)', 'media(ms)', 'stdev(ms)', 'pool(ms)', 'speedup', 'eficiencia', 'Karp-Flatt', 'checksum', 'exacto');

    for (const mode of modes) {
      for (const p of WORKERS) {
        const tPool0 = performance.now();
        const pool = new AiPool({ size: p, timeoutMs: 600_000 });
        const pool_create_ms = performance.now() - tPool0;

        const parStats = await measureTask(
          () => runParallelPartitions(pool, { ...scenario, samples: SAMPLES, parts: PARTS, seed: SEED, mode, includeBestCell: INCLUDE_BEST }),
          { warmup: WARMUP, reps: REPS },
        );
        await pool.close();

        const check = verifyEquivalence(ref, parStats.result, `strong/${mode}/p=${p}`);
        if (!check.ok) {
          console.error(`\nERROR DE CORRECCIÓN DETECTADO: ${check.reason}`);
          process.exit(1);
        }

        const tp = parStats.median_ms;
        const { speedup, eficiencia, karp_flatt } = computeStrongMetrics(t1, tp, p);

        log(
          mode.padEnd(8),
          p,
          fmt(tp, 2),
          fmt(parStats.mean_ms, 2),
          fmt(parStats.stdev_ms, 2),
          fmt(pool_create_ms, 1),
          `${fmt(speedup, 2)}x`,
          `${fmt(eficiencia * 100, 1)} %`,
          Number.isNaN(karp_flatt) ? '-' : fmt(karp_flatt, 3),
          parStats.result.checksum,
          'SÍ',
        );

        rows.push({
          experimento: 'strong',
          modo: mode,
          p,
          muestras: SAMPLES,
          t1_ms: t1,
          tp_ms: tp,
          speedup,
          eficiencia,
          karp_flatt: Number.isNaN(karp_flatt) ? '' : karp_flatt,
          size: SIZE,
          parts: PARTS,
          seed: SEED,
          reps: REPS,
          warmup: WARMUP,
          pool_create_ms,
          warmup_ms: parStats.warmup_ms,
          mean_ms: parStats.mean_ms,
          stdev_ms: parStats.stdev_ms,
          cv_pct: parStats.cv_pct,
          min_ms: parStats.min_ms,
          max_ms: parStats.max_ms,
          accepted: parStats.result.accepted,
          checksum: parStats.result.checksum,
          exact_match: true,
        });
      }
    }
  }

  if (only.has('weak')) {
    const perSamples = Math.round(SAMPLES / 4);
    const perParts = Math.max(1, Math.round(PARTS / 4));
    console.log(`\n${'='.repeat(98)}`);
    console.log(`2) ESCALABILIDAD DÉBIL EQUIVALENTE  (${perSamples.toLocaleString()} muestras y ${perParts} particiones POR worker)`);
    console.log('El trabajo y las particiones escalan proporcionalmente a p. Se verifica equivalencia contra secuencial para cada p.');
    console.log(`${'='.repeat(98)}`);

    const seqBaseStats = await measureTask(
      () => runSequentialPartitions({ ...scenario, samples: perSamples, parts: perParts, seed: SEED, includeBestCell: INCLUDE_BEST }),
      { warmup: WARMUP, reps: REPS },
    );
    const tBaseSeq = seqBaseStats.median_ms;
    console.log(`Referencia secuencial sin pool (N=${perSamples.toLocaleString()}, ${perParts} part.): mediana=${fmt(tBaseSeq, 2)} ms\n`);

    log('modo', 'hilos p', 'muestras', 'part.', 'Tp med(ms)', 'stdev(ms)', 'ef. débil', 'S escalado', 'checksum', 'exacto');

    let tWeak1 = null;
    for (const p of WORKERS) {
      const totalSamples = perSamples * p;
      const totalParts = perParts * p;
      const refWeak = runSequentialPartitions({ ...scenario, samples: totalSamples, parts: totalParts, seed: SEED, includeBestCell: INCLUDE_BEST });

      const tPool0 = performance.now();
      const pool = new AiPool({ size: p, timeoutMs: 600_000 });
      const pool_create_ms = performance.now() - tPool0;

      const parStats = await measureTask(
        () => runParallelPartitions(pool, { ...scenario, samples: totalSamples, parts: totalParts, seed: SEED, mode: 'shared', includeBestCell: INCLUDE_BEST }),
        { warmup: WARMUP, reps: REPS },
      );
      await pool.close();

      const check = verifyEquivalence(refWeak, parStats.result, `weak/shared/p=${p}`);
      if (!check.ok) {
        console.error(`\nERROR DE CORRECCIÓN DETECTADO: ${check.reason}`);
        process.exit(1);
      }

      const tp = parStats.median_ms;
      if (tWeak1 === null) tWeak1 = tp;
      const eficiencia = tWeak1 / tp;
      const speedup = p * eficiencia;

      log(
        'shared'.padEnd(8),
        p,
        totalSamples.toLocaleString(),
        totalParts,
        fmt(tp, 2),
        fmt(parStats.stdev_ms, 2),
        `${fmt(eficiencia * 100, 1)} %`,
        `${fmt(speedup, 2)}x`,
        parStats.result.checksum,
        'SÍ',
      );

      rows.push({
        experimento: 'weak',
        modo: 'shared',
        p,
        muestras: totalSamples,
        t1_ms: tWeak1,
        tp_ms: tp,
        speedup,
        eficiencia,
        karp_flatt: '',
        size: SIZE,
        parts: totalParts,
        seed: SEED,
        reps: REPS,
        warmup: WARMUP,
        pool_create_ms,
        warmup_ms: parStats.warmup_ms,
        mean_ms: parStats.mean_ms,
        stdev_ms: parStats.stdev_ms,
        cv_pct: parStats.cv_pct,
        min_ms: parStats.min_ms,
        max_ms: parStats.max_ms,
        accepted: parStats.result.accepted,
        checksum: parStats.result.checksum,
        exact_match: true,
      });
    }
  }

  if (args.csv && rows.length) {
    writeFileSync(args.csv, formatCsv(rows));
    console.log(`\nResultados guardados en ${args.csv}`);
  }
  console.log('');
}
