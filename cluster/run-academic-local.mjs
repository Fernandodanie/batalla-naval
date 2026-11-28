/**
 * Procedimiento académico separado para medir C + OpenMP y C + MPI + OpenMP en nodo local (WSL2)
 * manteniendo fijo el número de particiones lógicas K = 16 (TEL-420 Sistemas Paralelos).
 *
 * Por qué no se usa cluster/run-experiments.sh directamente:
 *   run-experiments.sh varía K = ranks × threads en cada fila (1, 2, 3, 4, 6, 8, 12, 16), lo que cambia las
 *   semillas por partición y el flujo pseudoaleatorio entre configuraciones.
 *   Este script mantiene K = 16 constante en todas las topologías y controla los hilos reales mediante
 *   OMP_THREAD_LIMIT (cota dura de libgomp verificada en Fase 9), garantizando equivalencia matemática
 *   bit a bit (mismo accepted y mismo checksum que Node.js) sin modificar los kernels C originales.
 *
 * Uso:
 *   node cluster/run-academic-local.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sampleDensity } from '../backend/src/ai/montecarlo.js';
import { chunkSeed, mulberry32 } from '../backend/src/ai/rng.js';
import { fleetFor } from '../backend/src/domain/fleet.js';

const SIZE = 20;
const SAMPLES = 4_000_000;
const PARTS = 16;
const SEED = 1;
const REPS = 7;
const SERIES = 3;

const OMP_CSV = join('cluster', 'resultados-c-openmp-local.csv');
const MPI_CSV = join('cluster', 'resultados-c-mpi-local.csv');

if (existsSync(OMP_CSV) || existsSync(MPI_CSV)) {
  console.error(`ERROR: Ya existe ${OMP_CSV} o ${MPI_CSV}. No se sobrescriben archivos preexistentes.`);
  process.exit(1);
}

/** Calcula la referencia exacta en Node.js para (SIZE, SAMPLES, PARTS, SEED). */
function computeNodeReference() {
  const n = SIZE * SIZE;
  const shots = new Array(n).fill(0);
  shots[SIZE * 3 + 4] = 2; shots[SIZE * 3 + 5] = 2;
  shots[1] = 1; shots[SIZE + 7] = 1; shots[n - 1] = 1; shots[n - 2] = 1;
  const remaining = fleetFor(SIZE).map((f) => f.length);
  const base = Math.floor(SAMPLES / PARTS), extra = SAMPLES % PARTS;
  const density = new Int32Array(n);
  let accepted = 0;
  for (let k = 0; k < PARTS; k++) {
    const chunk = base + (k < extra ? 1 : 0);
    const r = sampleDensity({ size: SIZE, shots, remaining, samples: chunk, rng: mulberry32(chunkSeed(SEED, k)) });
    for (let i = 0; i < n; i++) density[i] += r.density[i];
    accepted += r.accepted;
  }
  let sum = 0;
  for (let i = 0; i < n; i++) sum += density[i] * (i + 1);
  return { accepted, checksum: sum % 4294967296 };
}

/** Estadísticas descriptivas sobre las series independientes. */
function summarizeSeries(xs) {
  const sorted = [...xs].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 === 1 ? sorted[Math.floor(n / 2)] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (n - 1) : 0;
  const stdev = Math.sqrt(variance);
  const cv_pct = mean > 0 ? (stdev / mean) * 100 : 0;
  return { median, mean, stdev, cv_pct, min: sorted[0], max: sorted[n - 1] };
}

function runWslCommand(bashCmd) {
  const out = execFileSync('wsl', ['-d', 'Ubuntu', '--', 'bash', '-c', bashCmd], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.trim();
}

function parseKeyVal(line) {
  const obj = {};
  for (const token of line.trim().split(/\s+/)) {
    const idx = token.indexOf('=');
    if (idx > 0) {
      const k = token.slice(0, idx);
      const v = token.slice(idx + 1);
      obj[k] = Number.isNaN(Number(v)) ? v : Number(v);
    }
  }
  return obj;
}

function toCsv(cols, rows) {
  const fmt = (v) => {
    if (v === null || v === undefined || Number.isNaN(v)) return '';
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : (+v.toFixed(4)).toString();
    return String(v);
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => fmt(r[c])).join(','))].join('\n') + '\n';
}

console.log(`Calculando referencia Node.js para size=${SIZE}, samples=${SAMPLES}, K=${PARTS}, seed=${SEED}...`);
const tRef0 = performance.now();
const ref = computeNodeReference();
console.log(`Referencia Node.js (${(performance.now() - tRef0).toFixed(0)} ms): accepted=${ref.accepted} checksum=${ref.checksum}\n`);

// =========================================================================
// 1. C + OpenMP (K = 16 fijo, OMP_THREAD_LIMIT = 1, 2, 4)
// =========================================================================
console.log('==================================================================================================');
console.log(`1) C + OpenMP LOCAL (size=${SIZE}, N=${SAMPLES}, K=${PARTS}, seed=${SEED}, reps=${REPS}, ${SERIES} series independientes)`);
console.log('==================================================================================================');

const ompLimits = [1, 2, 4];
const ompRaw = new Map();
for (const L of ompLimits) ompRaw.set(L, []);

for (let s = 1; s <= SERIES; s++) {
  console.log(`--- OpenMP Serie ${s}/${SERIES} ---`);
  for (const L of ompLimits) {
    const cmd = `cd /mnt/d/batalla-naval/kernels && OMP_THREAD_LIMIT=${L} ./montecarlo_omp --size ${SIZE} --samples ${SAMPLES} --threads ${PARTS} --reps ${REPS} --seed ${SEED}`;
    const line = runWslCommand(cmd);
    console.log(`  [Serie ${s} | OMP_THREAD_LIMIT=${L}] ${line}`);
    const parsed = parseKeyVal(line);
    if (parsed.accepted !== ref.accepted || parsed.checksum !== ref.checksum) {
      console.error(`ERROR DE CORRECCIÓN en OpenMP L=${L}: esperado (${ref.accepted}, ${ref.checksum}), obtenido (${parsed.accepted}, ${parsed.checksum})`);
      process.exit(1);
    }
    ompRaw.get(L).push(parsed.median_ms);
  }
}

const ompStats = new Map();
for (const L of ompLimits) ompStats.set(L, summarizeSeries(ompRaw.get(L)));
const t1Omp = ompStats.get(1).median;

const ompRows = [];
for (const L of ompLimits) {
  const sVec = ompRaw.get(L);
  const st = ompStats.get(L);
  const speedup = t1Omp / st.median;
  const eficiencia = speedup / L;
  const karp_flatt = L > 1 ? (1 / speedup - 1 / L) / (1 - 1 / L) : NaN;
  ompRows.push({
    experimento: 'strong',
    familia: 'c-openmp',
    escenario_size: SIZE,
    samples_N: SAMPLES,
    parts_K: PARTS,
    seed: SEED,
    reps_por_serie: REPS,
    series_count: SERIES,
    hosts_fisicos: 1,
    ranks_mpi: 1,
    threads_solicitados: PARTS,
    omp_thread_limit: L,
    p_efectivos: L,
    topologia: `1x${L}`,
    t1_base_ms: t1Omp,
    serie1_ms: sVec[0],
    serie2_ms: sVec[1],
    serie3_ms: sVec[2],
    tp_median_ms: st.median,
    tp_mean_ms: st.mean,
    tp_stdev_ms: st.stdev,
    tp_cv_pct: st.cv_pct,
    tp_min_ms: st.min,
    tp_max_ms: st.max,
    speedup,
    eficiencia,
    eficiencia_pct: eficiencia * 100,
    karp_flatt: Number.isNaN(karp_flatt) ? '' : karp_flatt,
    accepted: ref.accepted,
    checksum: ref.checksum,
    exact_match_node: true,
  });
}

const ompCols = [
  'experimento', 'familia', 'escenario_size', 'samples_N', 'parts_K', 'seed', 'reps_por_serie', 'series_count',
  'hosts_fisicos', 'ranks_mpi', 'threads_solicitados', 'omp_thread_limit', 'p_efectivos', 'topologia',
  't1_base_ms', 'serie1_ms', 'serie2_ms', 'serie3_ms', 'tp_median_ms', 'tp_mean_ms', 'tp_stdev_ms', 'tp_cv_pct',
  'tp_min_ms', 'tp_max_ms', 'speedup', 'eficiencia', 'eficiencia_pct', 'karp_flatt', 'accepted', 'checksum', 'exact_match_node',
];
writeFileSync(OMP_CSV, toCsv(ompCols, ompRows));
console.log(`\nGuardado: ${OMP_CSV}\n`);

// =========================================================================
// 2. C + MPI + OpenMP Local (K = ranks × threads = 16 fijo, p_eff <= 4)
// =========================================================================
console.log('==================================================================================================');
console.log(`2) C + MPI + OpenMP LOCAL (size=${SIZE}, N=${SAMPLES}, K=${PARTS}, seed=${SEED}, reps=${REPS}, ${SERIES} series independientes)`);
console.log('==================================================================================================');

const mpiConfigs = [
  { np: 1, th: 16, lim: 1, peff: 1, topo: '1x1' },
  { np: 1, th: 16, lim: 2, peff: 2, topo: '1x2' },
  { np: 2, th: 8,  lim: 1, peff: 2, topo: '2x1' },
  { np: 1, th: 16, lim: 4, peff: 4, topo: '1x4' },
  { np: 2, th: 8,  lim: 2, peff: 4, topo: '2x2' },
  { np: 4, th: 4,  lim: 1, peff: 4, topo: '4x1' },
];

const mpiRaw = new Map();
for (const c of mpiConfigs) mpiRaw.set(c.topo, []);

for (let s = 1; s <= SERIES; s++) {
  console.log(`--- MPI + OpenMP Serie ${s}/${SERIES} ---`);
  for (const c of mpiConfigs) {
    const cmd = `cd /mnt/d/batalla-naval/kernels && OMP_THREAD_LIMIT=${c.lim} mpirun --bind-to none -x OMP_THREAD_LIMIT -np ${c.np} ./montecarlo_mpi --size ${SIZE} --samples ${SAMPLES} --threads ${c.th} --reps ${REPS} --seed ${SEED} < /dev/null`;
    const line = runWslCommand(cmd);
    console.log(`  [Serie ${s} | topo=${c.topo} (np=${c.np}, th=${c.th}, lim=${c.lim}, p_eff=${c.peff})] ${line}`);
    const parsed = parseKeyVal(line);
    if (parsed.accepted !== ref.accepted || parsed.checksum !== ref.checksum || parsed.hosts !== 1) {
      console.error(`ERROR DE CORRECCIÓN en MPI topo=${c.topo}: obtenido (${parsed.accepted}, ${parsed.checksum}, hosts=${parsed.hosts})`);
      process.exit(1);
    }
    mpiRaw.get(c.topo).push(parsed);
  }
}

const t1Mpi = summarizeSeries(mpiRaw.get('1x1').map((r) => r.total_ms)).median;
const mpiRows = [];

for (const c of mpiConfigs) {
  const runs = mpiRaw.get(c.topo);
  const totSt = summarizeSeries(runs.map((r) => r.total_ms));
  const compSt = summarizeSeries(runs.map((r) => r.compute_ms));
  const commSt = summarizeSeries(runs.map((r) => r.comm_ms));
  const imbSt = summarizeSeries(runs.map((r) => r.imbalance));

  const speedup = t1Mpi / totSt.median;
  const eficiencia = speedup / c.peff;
  const karp_flatt = c.peff > 1 ? (1 / speedup - 1 / c.peff) / (1 - 1 / c.peff) : NaN;
  const speedup_vs_omp1 = t1Omp / totSt.median;

  mpiRows.push({
    experimento: 'strong',
    familia: 'c-mpi-openmp',
    escenario_size: SIZE,
    samples_N: SAMPLES,
    parts_K: c.np * c.th,
    seed: SEED,
    reps_por_serie: REPS,
    series_count: SERIES,
    hosts_fisicos: 1,
    ranks_mpi: c.np,
    threads_solicitados: c.th,
    omp_thread_limit: c.lim,
    p_efectivos: c.peff,
    topologia: c.topo,
    t1_base_ms: t1Mpi,
    serie1_total_ms: runs[0].total_ms,
    serie2_total_ms: runs[1].total_ms,
    serie3_total_ms: runs[2].total_ms,
    total_median_ms: totSt.median,
    total_mean_ms: totSt.mean,
    total_stdev_ms: totSt.stdev,
    total_cv_pct: totSt.cv_pct,
    total_min_ms: totSt.min,
    total_max_ms: totSt.max,
    compute_median_ms: compSt.median,
    compute_mean_ms: compSt.mean,
    compute_stdev_ms: compSt.stdev,
    comm_median_ms: commSt.median,
    comm_mean_ms: commSt.mean,
    comm_stdev_ms: commSt.stdev,
    imbalance_median: imbSt.median,
    imbalance_mean: imbSt.mean,
    speedup,
    eficiencia,
    eficiencia_pct: eficiencia * 100,
    karp_flatt: Number.isNaN(karp_flatt) ? '' : karp_flatt,
    speedup_vs_omp1,
    accepted: ref.accepted,
    checksum: ref.checksum,
    exact_match_node: true,
  });
}

const mpiCols = [
  'experimento', 'familia', 'escenario_size', 'samples_N', 'parts_K', 'seed', 'reps_por_serie', 'series_count',
  'hosts_fisicos', 'ranks_mpi', 'threads_solicitados', 'omp_thread_limit', 'p_efectivos', 'topologia',
  't1_base_ms', 'serie1_total_ms', 'serie2_total_ms', 'serie3_total_ms',
  'total_median_ms', 'total_mean_ms', 'total_stdev_ms', 'total_cv_pct', 'total_min_ms', 'total_max_ms',
  'compute_median_ms', 'compute_mean_ms', 'compute_stdev_ms',
  'comm_median_ms', 'comm_mean_ms', 'comm_stdev_ms',
  'imbalance_median', 'imbalance_mean',
  'speedup', 'eficiencia', 'eficiencia_pct', 'karp_flatt', 'speedup_vs_omp1',
  'accepted', 'checksum', 'exact_match_node',
];
writeFileSync(MPI_CSV, toCsv(mpiCols, mpiRows));
console.log(`\nGuardado: ${MPI_CSV}`);
