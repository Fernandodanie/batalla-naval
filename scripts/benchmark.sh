#!/usr/bin/env bash
# =============================================================================
# scripts/benchmark.sh — Entrada académica reproducible para Batalla Naval
# Asignatura: TEL-420 Sistemas Paralelos — UAJMS (Yacuiba, Tarija, Bolivia)
# Autores:    Fernando Daniel Cruz Zarate y Rodrigo Ojeda Serrano
#
# Propósito:
#   Ejecuta mediciones REALES y verificables de:
#     1. Pruebas unitarias de equivalencia bit a bit (bench-academic.test.js).
#     2. Node.js Worker Threads (secuencial T1, modos message y shared, fuerte y débil).
#     3. Kernels nativos en C + OpenMP (control con OMP_NUM_THREADS y OMP_THREAD_LIMIT).
#     4. Kernels nativos en C + MPI + OpenMP (mpirun -np 1, 2, 4).
#     5. Verificación cruzada de accepted y checksum de 32 bits entre Node.js y C.
#
# Garantías:
#   - Mantiene fijo K=16 (--parts 16) y semilla base s0=1 en escalabilidad fuerte.
#   - NO sobrescribe jamás los datasets oficiales:
#       cluster/resultados-node.csv
#       cluster/resultados-c-openmp-local.csv
#       cluster/resultados-c-mpi-local.csv
#   - Exporta las nuevas mediciones a archivos separados en --out-dir (por defecto
#     cluster/reproduccion/).
#   - Termina con código de salida != 0 ante cualquier fallo o discrepancia de checksum.
#
# Uso:
#   ./scripts/benchmark.sh                   # Modo rápido predeterminado (N=100.000, reps=3)
#   ./scripts/benchmark.sh --full            # Modo artículo IEEE (Node N=2M, C N=4M, reps=7)
#   ./scripts/benchmark.sh --samples 500000 --parts 16 --reps 5 --threads "1,2,4"
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Parámetros predeterminados (carga rápida para verificación y defensa en vivo)
MODE="quick"
SIZE=20
SAMPLES_NODE=100000
SAMPLES_C=100000
PARTS=16
SEED=1
REPS=3
WARMUP=1
WORKERS="1,2,4"
THREADS_LIST="1 2 4"
MPI_RANKS_LIST="1 2 4"
OUT_DIR="cluster/reproduccion"
SKIP_NODE=0
SKIP_C=0

usage() {
  cat <<'EOF'
Uso: ./scripts/benchmark.sh [opciones]

Opciones:
  --quick                Modo rápido demostrativo (predeterminado: N=100000, K=16, reps=3)
  --full                 Modo completo del artículo IEEE (Node N=2000000, C N=4000000, K=16, reps=7)
  --size <n>             Tamaño del tablero: 8, 10, 12, 15 o 20 (por defecto: 20)
  --samples <N>          Número total de muestras Monte Carlo para Node.js y C
  --samples-node <N>     Número total de muestras para Node.js
  --samples-c <N>        Número total de muestras para C (OpenMP y MPI)
  --parts <K>            Particiones lógicas fijas K (por defecto: 16)
  --seed <s0>            Semilla base Mulberry32 (por defecto: 1)
  --reps <R>             Repeticiones medidas por configuración (por defecto: 3; --full usa 7)
  --warmup <W>           Pasadas de calentamiento en Node.js (por defecto: 1; --full usa 2)
  --workers <lista>      Workers de Node.js separados por coma (por defecto: "1,2,4")
  --threads <lista>      Hilos OpenMP separados por espacio o coma (por defecto: "1 2 4")
  --ranks <lista>        Procesos MPI separados por espacio o coma (por defecto: "1 2 4")
  --out-dir <ruta>       Carpeta de salida para nuevos CSV (por defecto: cluster/reproduccion)
  --skip-node            Omitir pruebas de Node.js
  --skip-c               Omitir pruebas de C/OpenMP y C/MPI
  -h, --help             Mostrar esta ayuda
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --quick)
      MODE="quick"; SAMPLES_NODE=100000; SAMPLES_C=100000; REPS=3; WARMUP=1; shift ;;
    --full)
      MODE="full"; SAMPLES_NODE=2000000; SAMPLES_C=4000000; REPS=7; WARMUP=2; shift ;;
    --size)
      SIZE="$2"; shift 2 ;;
    --samples)
      SAMPLES_NODE="$2"; SAMPLES_C="$2"; shift 2 ;;
    --samples-node)
      SAMPLES_NODE="$2"; shift 2 ;;
    --samples-c)
      SAMPLES_C="$2"; shift 2 ;;
    --parts)
      PARTS="$2"; shift 2 ;;
    --seed)
      SEED="$2"; shift 2 ;;
    --reps)
      REPS="$2"; shift 2 ;;
    --warmup)
      WARMUP="$2"; shift 2 ;;
    --workers)
      WORKERS="$2"; shift 2 ;;
    --threads)
      THREADS_LIST="${2//,/ }"; shift 2 ;;
    --ranks)
      MPI_RANKS_LIST="${2//,/ }"; shift 2 ;;
    --out-dir)
      OUT_DIR="$2"; shift 2 ;;
    --skip-node)
      SKIP_NODE=1; shift ;;
    --skip-c)
      SKIP_C=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[ERROR] Opción desconocida: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

echo "============================================================================="
echo " BATALLA NAVAL — BENCHMARK ACADÉMICO REPRODUCIBLE (TEL-420 UAJMS)"
echo "============================================================================="
echo " Directorio raíz : $ROOT_DIR"
echo " Modo            : $MODE"
echo " Tablero         : ${SIZE}x${SIZE}"
echo " Particiones (K) : $PARTS (fijas para equivalencia estricta)"
echo " Semilla (s0)    : $SEED"
echo " Muestras Node   : $SAMPLES_NODE"
echo " Muestras C      : $SAMPLES_C"
echo " Repeticiones    : $REPS (warmup Node: $WARMUP)"
echo " Carpeta salida  : $OUT_DIR"
echo "============================================================================="

# 1. Protección de los datasets oficiales del artículo IEEE
OFFICIAL_CSVS=(
  "cluster/resultados-node.csv"
  "cluster/resultados-c-openmp-local.csv"
  "cluster/resultados-c-mpi-local.csv"
)
for f in "${OFFICIAL_CSVS[@]}"; do
  if [ "$OUT_DIR/$f" = "$f" ] || [ "$OUT_DIR" = "cluster" ]; then
    echo "[ERROR] --out-dir no puede sobrescribir los CSV oficiales en cluster/." >&2
    exit 1
  fi
done

mkdir -p "$OUT_DIR"

# 2. Verificación de herramientas del entorno
echo ""
echo "[1/5] Verificando herramientas del entorno..."
NODE_BIN=""
if command -v node >/dev/null 2>&1; then
  NODE_BIN="node"
elif [ -x "/mnt/c/Program Files/nodejs/node.exe" ]; then
  NODE_BIN="/mnt/c/Program Files/nodejs/node.exe"
else
  echo "[ERROR] No se encontró 'node' (Node.js >= 20 requerido)." >&2
  exit 1
fi
echo "  - Node.js       : $("$NODE_BIN" -v | tr -d '\r') ($NODE_BIN)"

if [ "$SKIP_C" -eq 0 ]; then
  for tool in gcc make mpicc mpirun; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "[ERROR] Falta la herramienta '$tool' requerida para compilar/ejecutar los kernels C." >&2
      echo "        En Ubuntu/Debian instale: sudo apt-get install -y build-essential openmpi-bin libopenmpi-dev" >&2
      echo "        O ejecute './scripts/benchmark.sh --skip-c' para correr solo Node.js." >&2
      exit 1
    fi
  done
  echo "  - GCC           : $(gcc --version | head -n 1)"
  echo "  - Make          : $(make --version | head -n 1)"
  MPI_VER=$(ompi_info --version 2>/dev/null | head -n 1 || dpkg-query -W -f='OpenMPI ${Version}\n' openmpi-bin 2>/dev/null || echo "OpenMPI disponible")
  echo "  - OpenMPI       : $MPI_VER"
fi

if command -v lscpu >/dev/null 2>&1; then
  CPU_MODEL=$(lscpu | awk -F: '/Model name/ {gsub(/^[ \t]+/, "", $2); print $2; exit}')
  CPU_CORES=$(nproc 2>/dev/null || echo "?")
  echo "  - CPU           : ${CPU_MODEL:-desconocido} (${CPU_CORES} CPUs lógicos)"
fi

# 3. Ejecución de pruebas unitarias de equivalencia y referencia de checksum
echo ""
echo "[2/5] Ejecutando pruebas unitarias del benchmark académico..."
"$NODE_BIN" --test backend/test/bench-academic.test.js

REF_OUT_NODE=$("$NODE_BIN" backend/scripts/mc-checksum.js --size "$SIZE" --samples "$SAMPLES_NODE" --threads "$PARTS" --seed "$SEED" | tr -d '\r')
REF_ACC_NODE=$(echo "$REF_OUT_NODE" | awk '{for(i=1;i<=NF;i++) if($i ~ /^accepted=/) {sub(/accepted=/,"",$i); print $i}}')
REF_CHK_NODE=$(echo "$REF_OUT_NODE" | awk '{for(i=1;i<=NF;i++) if($i ~ /^checksum=/) {sub(/checksum=/,"",$i); print $i}}')
echo "  - Referencia determinista Node ($SAMPLES_NODE muestras, K=$PARTS): accepted=$REF_ACC_NODE checksum=$REF_CHK_NODE"

REF_OUT_C=$("$NODE_BIN" backend/scripts/mc-checksum.js --size "$SIZE" --samples "$SAMPLES_C" --threads "$PARTS" --seed "$SEED" | tr -d '\r')
REF_ACC_C=$(echo "$REF_OUT_C" | awk '{for(i=1;i<=NF;i++) if($i ~ /^accepted=/) {sub(/accepted=/,"",$i); print $i}}')
REF_CHK_C=$(echo "$REF_OUT_C" | awk '{for(i=1;i<=NF;i++) if($i ~ /^checksum=/) {sub(/checksum=/,"",$i); print $i}}')
echo "  - Referencia determinista C    ($SAMPLES_C muestras, K=$PARTS): accepted=$REF_ACC_C checksum=$REF_CHK_C"

# 4. Ejecución de benchmark Node.js Worker Threads
NODE_CSV="$OUT_DIR/reproduccion-node.csv"
if [ "$SKIP_NODE" -eq 0 ]; then
  echo ""
  echo "[3/5] Ejecutando benchmark académico en Node.js Worker Threads (fuerte y débil)..."
  "$NODE_BIN" backend/scripts/bench-academic.js \
    --only strong,weak \
    --workers "$WORKERS" \
    --size "$SIZE" \
    --samples "$SAMPLES_NODE" \
    --parts "$PARTS" \
    --seed "$SEED" \
    --warmup "$WARMUP" \
    --reps "$REPS" \
    --csv "$NODE_CSV"
  echo "  - CSV Node.js exportado en: $NODE_CSV"
else
  echo ""
  echo "[3/5] Benchmark Node.js omitido (--skip-node)."
fi

# 5. Compilación y ejecución de kernels C (OpenMP y MPI+OpenMP)
OMP_CSV="$OUT_DIR/reproduccion-omp.csv"
MPI_CSV="$OUT_DIR/reproduccion-mpi.csv"

if [ "$SKIP_C" -eq 0 ]; then
  echo ""
  echo "[4/5] Compilando kernels C (OpenMP, MPI+OpenMP y kernel académico OMP_NUM_THREADS)..."
  if [ ! -x kernels/montecarlo_omp ] || [ ! -x kernels/montecarlo_mpi ] || ! ./kernels/montecarlo_omp --size 8 --samples 10 --threads 1 --reps 1 >/dev/null 2>&1; then
    make -B -C kernels all
  else
    make -C kernels all
  fi
  gcc -O2 -fopenmp -Wall -Wextra kernels/montecarlo_omp_academic.c -o kernels/montecarlo_omp_academic -lm

  echo ""
  echo "[5/5] Ejecutando mediciones en C + OpenMP y C + MPI + OpenMP (N=$SAMPLES_C, K=$PARTS)..."
  echo "experimento,binario,control,size,samples,parts,p_efectivos,accepted,checksum,t1_ms,tp_ms,speedup,eficiencia_pct,karp_flatt,exact_match" > "$OMP_CSV"

  T1_OMP=""
  for t in $THREADS_LIST; do
    # 5a. Kernel académico controlado directamente con OMP_NUM_THREADS
    OUT_ACAD=$(OMP_NUM_THREADS="$t" ./kernels/montecarlo_omp_academic --size "$SIZE" --samples "$SAMPLES_C" --parts "$PARTS" --reps "$REPS" --seed "$SEED")
    ACC=$(echo "$OUT_ACAD" | awk '{for(i=1;i<=NF;i++) if($i ~ /^accepted=/) {sub(/accepted=/,"",$i); print $i}}')
    CHK=$(echo "$OUT_ACAD" | awk '{for(i=1;i<=NF;i++) if($i ~ /^checksum=/) {sub(/checksum=/,"",$i); print $i}}')
    TEAM=$(echo "$OUT_ACAD" | awk '{for(i=1;i<=NF;i++) if($i ~ /^team_threads=/) {sub(/team_threads=/,"",$i); print $i}}')
    MS=$(echo "$OUT_ACAD" | awk '{for(i=1;i<=NF;i++) if($i ~ /^median_ms=/) {sub(/median_ms=/,"",$i); print $i}}')

    if [ "$ACC" != "$REF_ACC_C" ] || [ "$CHK" != "$REF_CHK_C" ]; then
      echo "[ERROR] Discrepancia de equivalencia en montecarlo_omp_academic (OMP_NUM_THREADS=$t): esperado accepted=$REF_ACC_C checksum=$REF_CHK_C, obtenido accepted=$ACC checksum=$CHK" >&2
      exit 1
    fi

    if [ -z "$T1_OMP" ]; then
      T1_OMP="$MS"
    fi

    METRICS=$(awk -v t1="$T1_OMP" -v tp="$MS" -v p="$TEAM" 'BEGIN {
      s = (tp > 0) ? (t1 / tp) : 0;
      e = (p > 0) ? (s / p) * 100.0 : 0;
      kf = (p > 1 && s > 0) ? ((1.0 / s - 1.0 / p) / (1.0 - 1.0 / p)) : 0;
      if (p > 1) printf "%.4f,%.2f,%.4f", s, e, kf;
      else printf "1.0000,100.00,";
    }')
    IFS=',' read -r SPEEDUP EFIC KF <<< "$METRICS"

    echo "  [OpenMP OMP_NUM_THREADS=$t] team_threads=$TEAM | Tp=${MS} ms | S=${SPEEDUP}x | E=${EFIC}% | accepted=$ACC | checksum=$CHK (OK)"
    echo "strong,montecarlo_omp_academic,OMP_NUM_THREADS,$SIZE,$SAMPLES_C,$PARTS,$TEAM,$ACC,$CHK,$T1_OMP,$MS,$SPEEDUP,$EFIC,$KF,true" >> "$OMP_CSV"

    # 5b. Kernel original controlado con OMP_THREAD_LIMIT y --threads K
    OUT_ORIG=$(OMP_THREAD_LIMIT="$t" ./kernels/montecarlo_omp --size "$SIZE" --samples "$SAMPLES_C" --threads "$PARTS" --reps "$REPS" --seed "$SEED")
    ACC_O=$(echo "$OUT_ORIG" | awk '{for(i=1;i<=NF;i++) if($i ~ /^accepted=/) {sub(/accepted=/,"",$i); print $i}}')
    CHK_O=$(echo "$OUT_ORIG" | awk '{for(i=1;i<=NF;i++) if($i ~ /^checksum=/) {sub(/checksum=/,"",$i); print $i}}')
    MS_O=$(echo "$OUT_ORIG" | awk '{for(i=1;i<=NF;i++) if($i ~ /^median_ms=/) {sub(/median_ms=/,"",$i); print $i}}')
    if [ "$ACC_O" != "$REF_ACC_C" ] || [ "$CHK_O" != "$REF_CHK_C" ]; then
      echo "[ERROR] Discrepancia en montecarlo_omp (OMP_THREAD_LIMIT=$t)" >&2
      exit 1
    fi
    echo "  [OpenMP OMP_THREAD_LIMIT=$t] parts=$PARTS | Tp=${MS_O} ms | accepted=$ACC_O | checksum=$CHK_O (OK)"
  done

  echo ""
  echo "  Ejecutando configuraciones C + MPI + OpenMP (K = ranks * threads = $PARTS)..."
  echo "experimento,topologia,size,samples,parts,hosts,ranks,threads_arg,omp_thread_limit,p_efectivos,accepted,checksum,t1_ms,total_ms,compute_ms,comm_ms,imbalance,speedup,eficiencia_pct,karp_flatt,exact_match" > "$MPI_CSV"

  MPIOPTS=(--bind-to none --oversubscribe)
  [ "$(id -u)" = 0 ] && MPIOPTS+=(--allow-run-as-root)

  T1_MPI=""
  for r in $MPI_RANKS_LIST; do
    if [ $((PARTS % r)) -ne 0 ]; then
      continue
    fi
    TH_PER_RANK=$((PARTS / r))
    OUT_MPI=$(OMP_THREAD_LIMIT=1 OMP_NUM_THREADS=1 mpirun "${MPIOPTS[@]}" -np "$r" ./kernels/montecarlo_mpi --size "$SIZE" --samples "$SAMPLES_C" --threads "$TH_PER_RANK" --reps "$REPS" --seed "$SEED" --csv 1)
    # Formato CSV de montecarlo_mpi: size,samples,hosts,ranks,threads,accepted,checksum,total_ms,compute_ms,comm_ms,imbalance
    IFS=',' read -r M_SIZE M_SAMPLES M_HOSTS M_RANKS M_THREADS M_ACC M_CHK M_TOT M_COMP M_COMM M_IMB <<< "$OUT_MPI"

    if [ "$M_ACC" != "$REF_ACC_C" ] || [ "$M_CHK" != "$REF_CHK_C" ]; then
      echo "[ERROR] Discrepancia en montecarlo_mpi (np=$r): esperado accepted=$REF_ACC_C checksum=$REF_CHK_C, obtenido accepted=$M_ACC checksum=$M_CHK" >&2
      exit 1
    fi

    if [ -z "$T1_MPI" ]; then
      T1_MPI="$M_TOT"
    fi

    METRICS_M=$(awk -v t1="$T1_MPI" -v tp="$M_TOT" -v p="$r" 'BEGIN {
      s = (tp > 0) ? (t1 / tp) : 0;
      e = (p > 0) ? (s / p) * 100.0 : 0;
      kf = (p > 1 && s > 0) ? ((1.0 / s - 1.0 / p) / (1.0 - 1.0 / p)) : 0;
      if (p > 1) printf "%.4f,%.2f,%.4f", s, e, kf;
      else printf "1.0000,100.00,";
    }')
    IFS=',' read -r M_SPEEDUP M_EFIC M_KF <<< "$METRICS_M"

    echo "  [MPI ${r}x1 (np=$r, parts/rank=$TH_PER_RANK)] total_ms=${M_TOT} | compute_ms=${M_COMP} | comm_ms=${M_COMM} | S=${M_SPEEDUP}x | E=${M_EFIC}% | checksum=$M_CHK (OK)"
    echo "strong,${r}x1,$M_SIZE,$M_SAMPLES,$PARTS,$M_HOSTS,$M_RANKS,$M_THREADS,1,$r,$M_ACC,$M_CHK,$T1_MPI,$M_TOT,$M_COMP,$M_COMM,$M_IMB,$M_SPEEDUP,$M_EFIC,$M_KF,true" >> "$MPI_CSV"
  done

  echo "  - CSV OpenMP exportado en : $OMP_CSV"
  echo "  - CSV MPI exportado en    : $MPI_CSV"
else
  echo ""
  echo "[4/5] y [5/5] Kernels C omitidos (--skip-c)."
fi

echo ""
echo "============================================================================="
echo " VERIFICACIÓN COMPLETADA CON ÉXITO (exit code 0)"
echo " - Equivalencia matemática confirmada (accepted y checksum de 32 bits idénticos)."
echo " - Datasets oficiales en cluster/resultados-*.csv intactos."
echo "============================================================================="
