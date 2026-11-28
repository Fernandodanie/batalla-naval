/**
 * Procesador académico de resultados para el artículo IEEE final (TEL-420 Sistemas Paralelos).
 *
 * Lee exclusivamente los tres datasets reales verificados:
 *   1. cluster/resultados-node.csv           (Fase 6: Node.js Worker Threads, N=2.000.000, K=16, 7 reps)
 *   2. cluster/resultados-c-openmp-local.csv (Fase 10: C + OpenMP en WSL2, N=4.000.000, K=16, 3 series × 7 reps)
 *   3. cluster/resultados-c-mpi-local.csv    (Fase 10: C + MPI + OpenMP en WSL2, N=4.000.000, K=16, 3 series × 7 reps)
 *
 * Genera en informe/generado-final/ (sin tocar informe/generado/ ni informe/main.tex):
 *   - tabla_node_fuerte.tex
 *   - tabla_node_debil.tex
 *   - tabla_omp_fuerte.tex
 *   - tabla_mpi_topologias.tex
 *   - fig_speedup_comparado.tex
 *   - fig_eficiencia_comparada.tex
 *   - fig_speedup.svg, fig_eficiencia.svg, fig_topologias_mpi.svg, graficas-ieee.html
 *   - resumen-metricas.json
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT_DIR = join('informe', 'generado-final');
mkdirSync(OUT_DIR, { recursive: true });

function readCsvWithMeta(path) {
  const raw = readFileSync(path, 'utf8');
  const sha256 = createHash('sha256').update(raw).digest('hex').toUpperCase();
  const lines = raw.trim().split(/\r?\n/);
  const cols = lines[0].split(',');
  const rows = lines.slice(1).map((line) => {
    const vals = line.split(',');
    return Object.fromEntries(cols.map((c, i) => {
      const v = vals[i] ?? '';
      if (v === '') return [c, ''];
      if (v === 'true') return [c, true];
      if (v === 'false') return [c, false];
      const num = Number(v);
      return [c, Number.isNaN(num) ? v : num];
    }));
  });
  return { path, sha256, totalLines: lines.length, cols, rows };
}

const nodeData = readCsvWithMeta(join('cluster', 'resultados-node.csv'));
const ompData = readCsvWithMeta(join('cluster', 'resultados-c-openmp-local.csv'));
const mpiData = readCsvWithMeta(join('cluster', 'resultados-c-mpi-local.csv'));

// Formato decimal español con coma para LaTeX ({,} evita espaciado matemático tras la coma)
const dec = (x, d = 2) => ( typeof x === 'number' && Number.isFinite(x) ? x.toFixed(d).replace('.', '{,}') : '--' );
const f1 = (x) => dec(x, 1);
const f2 = (x) => dec(x, 2);
const f3 = (x) => dec(x, 3);

// 1. Tablas Node.js
const nodeStrong = nodeData.rows.filter((r) => r.experimento === 'strong');
const nodeWeak = nodeData.rows.filter((r) => r.experimento === 'weak');

const tablaNodeFuerte = nodeStrong.map((r) => {
  const modoLabel = r.modo === 'shared' ? '\\texttt{shared} (SAB+Atomics)' : '\\texttt{message} (postMessage)';
  const kf = typeof r.karp_flatt === 'number' && Number.isFinite(r.karp_flatt) ? f3(r.karp_flatt) : '--';
  return `${modoLabel} & ${r.p} & ${f2(r.tp_ms)} & ${f2(r.mean_ms)} & ${f2(r.stdev_ms)} & ${f2(r.cv_pct)} & ${f2(r.speedup)} & ${f1(r.eficiencia * 100)} & ${kf} & ${f2(r.pool_create_ms)}`;
}).join(' \\\\\n') + ' \\\\\n';
writeFileSync(join(OUT_DIR, 'tabla_node_fuerte.tex'), tablaNodeFuerte);

const tablaNodeDebil = nodeWeak.map((r, i) => {
  const nStr = r.muestras.toLocaleString('en-US').replace(/,/g, '\\,');
  // Estimación de fracción escalada de Gustafson alpha_G = (p - S_esc) / (p - 1) para p > 1
  const alphaG = r.p > 1 ? f3((r.p - r.speedup) / (r.p - 1)) : '--';
  return `\\texttt{shared} & ${r.p} & ${nStr} & ${r.parts} & ${f2(r.tp_ms)} & ${f2(r.stdev_ms)} & ${f2(r.cv_pct)} & ${f1(r.eficiencia * 100)} & ${f2(r.speedup)} & ${alphaG}`;
}).join(' \\\\\n') + ' \\\\\n';
writeFileSync(join(OUT_DIR, 'tabla_node_debil.tex'), tablaNodeDebil);

// 2. Tabla OpenMP
const tablaOmpFuerte = ompData.rows.map((r) => {
  const kf = typeof r.karp_flatt === 'number' && Number.isFinite(r.karp_flatt) ? f3(r.karp_flatt) : '--';
  return `\\texttt{${r.topologia}} & ${r.p_efectivos} & ${f2(r.serie1_ms)} & ${f2(r.serie2_ms)} & ${f2(r.serie3_ms)} & ${f2(r.tp_median_ms)} & ${f2(r.tp_mean_ms)} & ${f2(r.tp_stdev_ms)} & ${f2(r.tp_cv_pct)} & ${f2(r.speedup)} & ${f2(r.eficiencia_pct)} & ${kf}`;
}).join(' \\\\\n') + ' \\\\\n';
writeFileSync(join(OUT_DIR, 'tabla_omp_fuerte.tex'), tablaOmpFuerte);

// 3. Tabla MPI + OpenMP
const tablaMpiTopologias = mpiData.rows.map((r) => {
  const kf = typeof r.karp_flatt === 'number' && Number.isFinite(r.karp_flatt) ? f3(r.karp_flatt) : '--';
  return `\\texttt{${r.topologia}} (${r.ranks_mpi}$\\times$${r.omp_thread_limit}) & ${r.p_efectivos} & ${f2(r.total_median_ms)} & ${f2(r.total_stdev_ms)} & ${f2(r.total_cv_pct)} & ${f2(r.compute_median_ms)} & ${f3(r.comm_median_ms)} & ${f3(r.imbalance_median)} & ${f2(r.speedup)} & ${f2(r.eficiencia_pct)} & ${kf} & ${f2(r.speedup_vs_omp1)}`;
}).join(' \\\\\n') + ' \\\\\n';
writeFileSync(join(OUT_DIR, 'tabla_mpi_topologias.tex'), tablaMpiTopologias);

// 4. Figuras PGFPlots
const coords = (pts) => pts.map(([x, y]) => `(${x},${Number(y).toFixed(4)})`).join(' ');
const nodeMsgPts = nodeStrong.filter((r) => r.modo === 'message').map((r) => [r.p, r.speedup]);
const nodeShmPts = nodeStrong.filter((r) => r.modo === 'shared').map((r) => [r.p, r.speedup]);
const ompPts = ompData.rows.map((r) => [r.p_efectivos, r.speedup]);
const mpiPurePts = ['1x1', '2x1', '4x1'].map((t) => {
  const row = mpiData.rows.find((r) => r.topologia === t);
  return [row.p_efectivos, row.speedup];
});
const mpiHyb2x2 = mpiData.rows.find((r) => r.topologia === '2x2');

const figSpeedupTex = [
  `\\addplot[dashed,gray,thick] coordinates {(1,1) (2,2) (4,4)};\\addlegendentry{Ideal ($S=p$)}`,
  `\\addplot[mark=triangle*,thick,orange!85!black] coordinates {${coords(nodeMsgPts)}};\\addlegendentry{Node.js \\texttt{message} ($2\\cdot 10^6$)}`,
  `\\addplot[mark=square*,thick,blue!75!black] coordinates {${coords(nodeShmPts)}};\\addlegendentry{Node.js \\texttt{shared} ($2\\cdot 10^6$)}`,
  `\\addplot[mark=*,thick,green!55!black] coordinates {${coords(ompPts)}};\\addlegendentry{C + OpenMP ($4\\cdot 10^6$)}`,
  `\\addplot[mark=diamond*,thick,red!75!black] coordinates {${coords(mpiPurePts)}};\\addlegendentry{C + MPI \\texttt{1x1,2x1,4x1} ($4\\cdot 10^6$)}`,
  `\\addplot[only marks,mark=star,mark size=3pt,purple!80!black] coordinates {(${mpiHyb2x2.p_efectivos},${mpiHyb2x2.speedup.toFixed(4)})};\\addlegendentry{C + MPI+OMP \\texttt{2x2} ($4\\cdot 10^6$)}`,
].join('\n') + '\n';
writeFileSync(join(OUT_DIR, 'fig_speedup_comparado.tex'), figSpeedupTex);

const nodeMsgEff = nodeStrong.filter((r) => r.modo === 'message').map((r) => [r.p, r.eficiencia * 100]);
const nodeShmEff = nodeStrong.filter((r) => r.modo === 'shared').map((r) => [r.p, r.eficiencia * 100]);
const nodeWeakEff = nodeWeak.map((r) => [r.p, r.eficiencia * 100]);
const ompEff = ompData.rows.map((r) => [r.p_efectivos, r.eficiencia_pct]);
const mpiPureEff = ['1x1', '2x1', '4x1'].map((t) => {
  const row = mpiData.rows.find((r) => r.topologia === t);
  return [row.p_efectivos, row.eficiencia_pct];
});

const figEficienciaTex = [
  `\\addplot[dashed,gray,thick] coordinates {(1,100) (2,100) (4,100)};\\addlegendentry{Ideal (100\\,\\%)}`,
  `\\addplot[mark=triangle*,thick,orange!85!black] coordinates {${coords(nodeMsgEff)}};\\addlegendentry{Fuerte: Node.js \\texttt{message}}`,
  `\\addplot[mark=square*,thick,blue!75!black] coordinates {${coords(nodeShmEff)}};\\addlegendentry{Fuerte: Node.js \\texttt{shared}}`,
  `\\addplot[mark=o,thick,dashed,cyan!70!black] coordinates {${coords(nodeWeakEff)}};\\addlegendentry{D\\'ebil: Node.js \\texttt{shared}}`,
  `\\addplot[mark=*,thick,green!55!black] coordinates {${coords(ompEff)}};\\addlegendentry{Fuerte: C + OpenMP}`,
  `\\addplot[mark=diamond*,thick,red!75!black] coordinates {${coords(mpiPureEff)}};\\addlegendentry{Fuerte: C + MPI (\\texttt{1x1,2x1,4x1})}`,
].join('\n') + '\n';
writeFileSync(join(OUT_DIR, 'fig_eficiencia_comparada.tex'), figEficienciaTex);

// 5. Gráficas SVG científicas autónomas
function renderSvgChart({ title, xLabel, yLabel, yMin = 0, yMax, yStep, xTicks = [1, 2, 4], series }) {
  const W = 620, H = 370, L = 62, R = 24, T = 46, B = 52;
  const xMin = Math.min(...xTicks), xMax = Math.max(...xTicks);
  const X = (x) => L + ((x - xMin) / ((xMax - xMin) || 1)) * (W - L - R);
  const Y = (y) => T + (1 - (y - yMin) / (yMax - yMin)) * (H - T - B);
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  let grid = '';
  for (let y = yMin; y <= yMax + 1e-6; y += yStep) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${Y(y).toFixed(1)}" y2="${Y(y).toFixed(1)}" stroke="#dce1e8" stroke-width="1"/>`;
    grid += `<text x="${L - 8}" y="${(Y(y) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#2c3545">${Number(y.toFixed(1))}</text>`;
  }
  for (const x of xTicks) {
    grid += `<line x1="${X(x).toFixed(1)}" x2="${X(x).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="#eef1f5" stroke-width="1"/>`;
    grid += `<text x="${X(x).toFixed(1)}" y="${H - B + 20}" text-anchor="middle" font-size="11" fill="#2c3545">${x}</text>`;
  }

  const paths = series.map((s) => {
    const d = s.points.map((p, k) => `${k ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ');
    const line = s.points.length > 1
      ? `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2" ${s.dashed ? 'stroke-dasharray="6 4"' : ''}/>`
      : '';
    const dots = s.noMarks ? '' : s.points.map((p) =>
      `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="4" fill="${s.color}" stroke="#fff" stroke-width="1"/>`
    ).join('');
    return line + dots;
  }).join('');

  const legend = series.map((s, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const lx = L + 10 + col * 265;
    const ly = T + 8 + row * 18;
    return `<g transform="translate(${lx},${ly})"><line x1="0" x2="18" y1="0" y2="0" stroke="${s.color}" stroke-width="2.4" ${s.dashed ? 'stroke-dasharray="4 3"' : ''}/><text x="24" y="4" font-size="11" fill="#1d2430">${esc(s.name)}</text></g>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="background:#fff;font-family:system-ui,-apple-system,Segoe UI,sans-serif">
  <text x="${W / 2}" y="22" text-anchor="middle" font-size="13.5" font-weight="600" fill="#141a24">${esc(title)}</text>
  ${grid}
  <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="none" stroke="#687385" stroke-width="1.2"/>
  ${paths}
  <rect x="${L + 4}" y="${T + 2}" width="${W - L - R - 8}" height="${Math.ceil(series.length / 2) * 18 + 8}" fill="rgba(255,255,255,0.86)" stroke="#d8dde6"/>
  ${legend}
  <text x="${(L + W - R) / 2}" y="${H - 12}" text-anchor="middle" font-size="12" font-weight="500" fill="#1d2430">${esc(xLabel)}</text>
  <text transform="translate(18,${(T + H - B) / 2}) rotate(-90)" text-anchor="middle" font-size="12" font-weight="500" fill="#1d2430">${esc(yLabel)}</text>
</svg>`;
}

const svgSpeedup = renderSvgChart({
  title: 'Escalabilidad Fuerte: Speedup S(p) vs. Unidades de Cómputo Efectivas (K = 16)',
  xLabel: 'Unidades de cómputo efectivas (p)',
  yLabel: 'Speedup S = T1 / Tp',
  yMin: 0, yMax: 4.2, yStep: 0.5,
  series: [
    { name: 'Ideal (S = p)', color: '#7f8c8d', dashed: true, noMarks: true, points: [[1, 1], [2, 2], [4, 4]] },
    { name: 'Node.js message (N=2M)', color: '#d35400', points: nodeMsgPts },
    { name: 'Node.js shared (N=2M)', color: '#2980b9', points: nodeShmPts },
    { name: 'C + OpenMP (N=4M)', color: '#27ae60', points: ompPts },
    { name: 'C + MPI 1x1, 2x1, 4x1 (N=4M)', color: '#c0392b', points: mpiPurePts },
    { name: 'C + MPI+OMP 2x2 (N=4M)', color: '#8e44ad', points: [[mpiHyb2x2.p_efectivos, mpiHyb2x2.speedup]] },
  ],
});
writeFileSync(join(OUT_DIR, 'fig_speedup.svg'), svgSpeedup);

const svgEficiencia = renderSvgChart({
  title: 'Eficiencia Paralela E(p) (%) en Escalabilidad Fuerte y Débil (K = 16)',
  xLabel: 'Unidades de cómputo efectivas (p)',
  yLabel: 'Eficiencia E (%)',
  yMin: 0, yMax: 115, yStep: 20,
  series: [
    { name: 'Ideal (100 %)', color: '#7f8c8d', dashed: true, noMarks: true, points: [[1, 100], [2, 100], [4, 100]] },
    { name: 'Fuerte: Node.js message', color: '#d35400', points: nodeMsgEff },
    { name: 'Fuerte: Node.js shared', color: '#2980b9', points: nodeShmEff },
    { name: 'Débil: Node.js shared (500k/worker)', color: '#16a085', dashed: true, points: nodeWeakEff },
    { name: 'Fuerte: C + OpenMP', color: '#27ae60', points: ompEff },
    { name: 'Fuerte: C + MPI (1x1, 2x1, 4x1)', color: '#c0392b', points: mpiPureEff },
  ],
});
writeFileSync(join(OUT_DIR, 'fig_eficiencia.svg'), svgEficiencia);

writeFileSync(join(OUT_DIR, 'graficas-ieee.html'), `<!doctype html><html lang="es"><meta charset="utf-8">
<title>Gráficas Científicas IEEE — Batalla Naval (TEL-420)</title>
<style>body{font:14px system-ui,sans-serif;max-width:1280px;margin:24px auto;padding:0 16px;color:#1a202c;background:#f8fafc}
h1{font-size:20px;margin-bottom:4px}p.meta{color:#4a5568;margin-top:0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(580px,1fr));gap:20px;margin-top:18px}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:14px;box-shadow:0 1px 3px rgba(0,0,0,0.05)}
svg{width:100%;height:auto}</style>
<h1>Gráficas Experimentales — Batalla Naval (TEL-420 Sistemas Paralelos)</h1>
<p class="meta">Autores: Fernando Daniel Cruz Zarate &amp; Rodrigo Ojeda Serrano · UAJMS · Hardware: Intel Core i5-4460 (4C/4T @ 3.20 GHz)</p>
<div class="grid">
  <div class="card">${svgSpeedup}</div>
  <div class="card">${svgEficiencia}</div>
</div></html>\n`);

const summary = {
  generatedAt: new Date().toISOString(),
  datasets: {
    node: { path: nodeData.path, sha256: nodeData.sha256, lines: nodeData.totalLines },
    openmp: { path: ompData.path, sha256: ompData.sha256, lines: ompData.totalLines },
    mpi: { path: mpiData.path, sha256: mpiData.sha256, lines: mpiData.totalLines },
  },
};
writeFileSync(join(OUT_DIR, 'resumen-metricas.json'), JSON.stringify(summary, null, 2) + '\n');
console.log('Archivos generados exitosamente en informe/generado-final/');
