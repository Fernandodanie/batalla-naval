# Guía Académica de Reproducibilidad — Hito 3 (TEL-420 Sistemas Paralelos, UAJMS)

**Proyecto:** Batalla Naval — Motor Monte Carlo Paralelo (Node.js Worker Threads, OpenMP y MPI+OpenMP)
**Asignatura:** TEL-420 Sistemas Paralelos — Carrera de Ingeniería Informática
**Universidad:** Universidad Autónoma Juan Misael Saracho (UAJMS), Facultad de Ingeniería de Recursos Naturales y Tecnología (FIRNT), Yacuiba, Tarija, Bolivia
**Docente:** Ing. Elias Cassal Baldiviezo
**Autores:** Fernando Daniel Cruz Zarate y Rodrigo Ojeda Serrano

---

## 1. Requisitos de Instalación y Entorno

Para reproducir íntegramente tanto el videojuego como las mediciones científicas del motor paralelo Monte Carlo se requieren:

1. **Capa de Aplicación (Node.js Worker Threads y Videojuego):**
   - **Node.js:** v20.x, v22.x o v24.x (las mediciones del artículo se realizaron con `Node.js v24.14.1` sobre Windows 10 Pro x64).
   - **Dependencias del backend (solo para levantar el servidor web del juego):** `cd backend && npm install`. Los scripts académicos (`backend/scripts/bench-academic.js`, `backend/scripts/mc-checksum.js` y `backend/test/bench-academic.test.js`) utilizan únicamente módulos nativos de Node.js (`node:worker_threads`, `node:test`, `node:perf_hooks`), por lo que pueden ejecutarse **incluso sin instalar `node_modules` ni base de datos**.
2. **Capa de Kernels Nativos en C (OpenMP y MPI + OpenMP):**
   - **Sistema operativo Linux o WSL2 (Ubuntu/Debian/Manjaro):** Las mediciones del artículo se efectuaron en **Ubuntu 26.04 LTS sobre WSL2** (Kernel Linux `6.18.58.1-microsoft-standard-WSL2`).
   - **Compilador y librerías:** `gcc` con soporte OpenMP (`libgomp`), `make`, `mpicc` y `mpirun` (OpenMPI).
   - Instalación en Ubuntu/Debian:
     ```bash
     sudo apt-get update && sudo apt-get install -y build-essential openmpi-bin libopenmpi-dev
     ```
3. **Compilación del Artículo IEEE (opcional, el PDF ya se entrega compilado):**
   - `texlive-latex-base`, `texlive-latex-extra`, `texlive-publishers` (`IEEEtran`), `texlive-lang-spanish`, `texlive-pictures` (`pgfplots`/`tikz`) y `latexmk`.

---

## 2. Arquitectura en Dos Niveles: Videojuego y Motor Paralelo

El sistema separa las reglas e interacción en tiempo real de los motores de cómputo intensivo:

1. **Capa de Aplicación Interactiva (`backend/` y `frontend/`):**
   - El servidor Node.js atiende múltiples salas WebSocket concurrentes en su *event loop* (`backend/src/realtime/room.js` y `gateway.js`).
   - Para evitar que el muestreo Monte Carlo de la IA **Experta** bloquee el *event loop*, la clase `AiPool` (`backend/src/ai/pool.js`) reparte el cálculo en un pool de `worker_threads` con cola de dos prioridades (`live` > `batch`), cancelación cooperativa por `SharedArrayBuffer` y dos modos de comunicación:
     - `message`: paso de mensajes (`postMessage` con transferencia de propiedad del `ArrayBuffer`).
     - `shared`: memoria compartida (`SharedArrayBuffer` + acumulación privada por trozo + volcado atómico con `Atomics.add`).
2. **Capa de Kernels Científicos Nativos en C (`kernels/`):**
   - Implementa exactamente el mismo algoritmo de muestreo Monte Carlo y el mismo generador pseudoaleatorio de 32 bits **Mulberry32** en C99 (`kernels/mc_core.h`):
     - `kernels/montecarlo_omp.c`: paralelismo de memoria compartida con OpenMP (`#pragma omp parallel for schedule(static,1)`).
     - `kernels/montecarlo_omp_academic.c`: programa académico independiente que desacopla el número de particiones lógicas (`--parts 16`) de la cláusula `num_threads()`, permitiendo controlar el equipo de hilos directamente mediante `OMP_NUM_THREADS=1,2,4`.
     - `kernels/montecarlo_mpi.c`: paralelismo híbrido MPI + OpenMP (`MPI_Init_thread(MPI_THREAD_FUNNELED)` + OpenMP intranodo + `MPI_Reduce` colectivo).

---

## 3. Comandos Reproducibles (`./scripts/benchmark.sh` y Contenedor Académico)

### 3.1. Entrada automatizada unificada (`./scripts/benchmark.sh`)

Desde la raíz del repositorio (en Linux o Ubuntu WSL2):

```bash
# 1. Modo rápido predeterminado (N=100.000, K=16, reps=3; dura ~6 segundos)
#    Verifica herramientas, corre las 5 pruebas unitarias, compila los kernels C,
#    mide Node.js (secuencial, message, shared), C+OpenMP y C+MPI+OpenMP,
#    comprueba accepted y checksum de 32 bits y exporta nuevos CSV en cluster/reproduccion/
./scripts/benchmark.sh

# 2. Variar muestras, hilos y procesos manteniendo fijo K=16 y semilla s0=1
./scripts/benchmark.sh --samples 500000 --parts 16 --reps 5 --workers "1,2,4" --threads "1 2 4" --ranks "1 2 4"

# 3. Modo completo equivalente al artículo IEEE (Node N=2.000.000, C N=4.000.000, K=16, reps=7)
./scripts/benchmark.sh --full --out-dir cluster/reproduccion-full
```

> **Nota de seguridad sobre los datasets oficiales:** `./scripts/benchmark.sh` rechaza cualquier intento de sobrescribir `cluster/resultados-node.csv`, `cluster/resultados-c-openmp-local.csv` o `cluster/resultados-c-mpi-local.csv` y escribe siempre en `cluster/reproduccion/` (o la carpeta indicada con `--out-dir`).

### 3.2. Reproducción en contenedor académico aislado (`Dockerfile.academic`)

Si se desea ejecutar el benchmark completo en un entorno Linux aislado sin instalar paquetes en el host y **sin tocar los contenedores de producción del videojuego**:

```bash
docker build -f Dockerfile.academic -t batalla-naval-academic .
docker run --rm batalla-naval-academic ./scripts/benchmark.sh
```

---

## 4. Cómo Interpretar Speedup, Eficiencia, Karp–Flatt y Checksum

1. **Particionamiento determinista fijo ($K=16$):**
   - El total de muestras $N$ se divide siempre en $K=16$ particiones lógicas independientes ($N_k = \lfloor N/K \rfloor + \mathbf{1}[k < N \bmod K]$).
   - Cada partición $k \in \{0,\dots,15\}$ inicializa Mulberry32 con la semilla derivada por dispersión áurea de Fibonacci:
     $$\mathrm{seed}_k = \big(s_0 + (k + 1)\cdot \texttt{0x9E3779B1}\big) \bmod 2^{32}$$
   - Así, variar el número de trabajadores o procesos ($p \in \{1, 2, 4\}$) cambia únicamente qué unidad física ejecuta cada partición $k$, pero jamás las trayectorias pseudoaleatorias evaluadas.
2. **Suma de control ponderada (`checksum`) y muestras válidas (`accepted`):**
   - Al finalizar las $K=16$ particiones, se verifica:
     $$\mathrm{checksum}(D) = \left(\sum_{i=0}^{n^2-1} D[i]\cdot (i + 1)\right) \bmod 2^{32}$$
   - **Dos niveles de verificación:**
     - Dentro de Node.js (`bench-academic.js`), `verifyEquivalence` compara en memoria **las 400 celdas** de `density[0..399]` elemento por elemento entre la ejecución secuencial y los modos `message` y `shared` ($p=1,2,4$), además de `accepted` y `checksum`.
     - Entre Node.js y los binarios compilados en C (`montecarlo_omp`, `montecarlo_omp_academic`, `montecarlo_mpi`), la equivalencia se verifica mediante la coincidencia exacta de `accepted` y `checksum` de 32 bits (por ejemplo, para $N=50\,000, K=16, s_0=1$: `accepted=49982`, `checksum=521531948`; para $N=4\,000\,000, K=16, s_0=1$: `accepted=3998987`, `checksum=3093756868`).
3. **Métricas de rendimiento:**
   - **Speedup fuerte:** $S(p) = T_1 / T_p$, donde $T_1$ es la mediana de la referencia de un solo flujo de cómputo con las mismas $K=16$ particiones.
   - **Eficiencia paralela:** $E(p) = S(p) / p$.
   - **Métrica de Karp–Flatt:** $e(p) = \frac{1/S(p) - 1/p}{1 - 1/p}$ para $p > 1$. Cuantifica empíricamente la fracción serial efectiva (sección secuencial + sobrecarga de sincronización, despacho de hilos y contención de caché).
   - **Escalabilidad débil (Ley de Gustafson):** En Node.js `shared`, cada worker procesa una carga fija de $N_1 = 500\,000$ muestras y $K_1 = 4$ particiones ($N_p = 500\,000\cdot p$, $K_p = 4p$), midiendo la eficiencia débil $E_d(p) = T(1, N_1) / T(p, pN_1)$ y el speedup escalado $S_{\mathrm{esc}}(p) = p \cdot E_d(p)$.

---

## 5. Diferencias entre las Pruebas Node.js, OpenMP y MPI

| Característica | Node.js `worker_threads` | C + OpenMP | C + MPI + OpenMP |
| :--- | :--- | :--- | :--- |
| **Entorno medido** | Windows 10 Pro x64 · Node.js v24.14.1 | Ubuntu 26.04 LTS (WSL2) · GCC 15.2.0 `-O2` | Ubuntu 26.04 LTS (WSL2) · OpenMPI 5.0.10 |
| **Tamaño de muestra ($N$)** | $N = 2\,000\,000$ (fuerte) / $500\,000\cdot p$ (débil) | $N = 4\,000\,000$ (fuerte, 3 series $\times$ 7 reps) | $N = 4\,000\,000$ (fuerte, 3 series $\times$ 7 reps) |
| **Línea base $T_1$ ($K=16$)** | $2\,428{,}90\text{ ms}$ (secuencial sin pool) | $1\,822{,}19\text{ ms}$ (`1x1`, 1 hilo efectivo) | $1\,797{,}62\text{ ms}$ (`1x1`, 1 rank $\times$ 1 hilo) |
| **Mejor Speedup ($p=4$)** | **$3{,}28\times$** (`shared`, $E=81{,}9\,\%$) / **$3{,}45\times$** (débil) | **$3{,}54\times$** (`1x4`, $E=88{,}52\,\%, \mathrm{CV}=1{,}66\,\%$) | **$3{,}56\times$** (`4x1`, $E=88{,}92\,\%, \mathrm{CV}=1{,}11\,\%$) |
| **Control de hilos con $K=16$** | `--workers 1,2,4 --parts 16` | `OMP_THREAD_LIMIT=1,2,4` (en `montecarlo_omp --threads 16`) o `OMP_NUM_THREADS=1,2,4` (en `montecarlo_omp_academic --parts 16`) | `mpirun -np r` con `--threads (16/r)` y `OMP_THREAD_LIMIT` |

### No aditividad de `compute_ms`, `comm_ms` y `total_ms` en MPI

En `kernels/montecarlo_mpi.c`, cada proceso $i$ mide $\mathrm{comp}_i = t_1 - t_0$ y luego invoca directamente `MPI_Reduce` sin una barrera intermedia, midiendo $\mathrm{comm}_i = t_2 - t_1$. El rank 0 reporta los máximos:
- $\mathrm{compute\_ms} = \max_i(\mathrm{comp}_i)$ (definido por el proceso más lento).
- $\mathrm{comm\_ms} = \max_i(\mathrm{comm}_i)$ (definido por el proceso más rápido, que entra antes a `MPI_Reduce` y espera $\max_i \mathrm{comp}_i - \min_i \mathrm{comp}_i$ más la transferencia de $1\,600\text{ B}$).
- $\mathrm{total\_ms} = \max_i(\mathrm{comp}_i + \mathrm{comm}_i)$.

Por ello, **$\mathrm{total\_ms} \ne \mathrm{compute\_ms} + \mathrm{comm\_ms}$**, y `comm_ms` en un nodo local mide fundamentalmente el tiempo de espera por desbalance (`imbalance`) antes de la reducción colectiva.

---

## 6. Alcance de los Experimentos: Nodo Único vs. Infraestructura Dell OptiPlex 7010

- Todas las mediciones empíricas publicadas en el artículo IEEE y en `cluster/resultados-*.csv` fueron ejecutadas sobre **un único equipo físico multinúcleo** (`hosts_fisicos = 1`): procesador **Intel Core i5-4460** (4 núcleos físicos / 4 hilos lógicos a 3,20 GHz, sin Hyper-Threading, 15,90 GiB de RAM DDR3).
- La arquitectura de laboratorio prevista en la asignatura (clúster tipo Beowulf de computadores **Dell OptiPlex 7010** interconectados mediante switch Ethernet en topología estrella) se documenta en la Sección III del artículo y en `cluster/README.md` como **infraestructura de laboratorio de referencia**, sin atribuirle mediciones ni latencias Ethernet no ejecutadas.

---

## 7. Cómo Ejecutar el Videojuego en la Defensa sin Tocar PostgreSQL

El backend de Batalla Naval incluye un almacén en memoria (`STORAGE=memory`, activado automáticamente cuando no se define `DATABASE_URL`). Para demostrar el videojuego completo en local sin conectarse ni alterar la base de datos PostgreSQL de producción ni el VPS:

```bash
cd backend
STORAGE=memory PORT=4000 npm start
```

Luego abrir `http://localhost:4000` en el navegador (o mostrar la instancia pública desplegada en el VPS en `http://187.41.117.126:8085` únicamente para jugar una partida, sin correr benchmarks en el VPS).
