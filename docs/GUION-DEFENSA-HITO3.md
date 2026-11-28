# Guion de Defensa y Demostración Técnica — Hito 3 (20 Minutos)

**Asignatura:** TEL-420 — Sistemas Paralelos (UAJMS, Yacuiba)
**Docente:** Ing. Elias Cassal Baldiviezo
**Autores:** Fernando Daniel Cruz Zarate y Rodrigo Ojeda Serrano
**Estructura oficial:** **10 minutos de exposición teórica/experimental** + **10 minutos de demostración técnica en vivo**

---

## PARTE 1 — Exposición con Presentación Interactiva (10 Minutos)

**Archivo de presentación:** [`docs/presentacion-hito3.html`](presentacion-hito3.html) (abrir en cualquier navegador web; funciona 100 % sin internet; teclas `←` / `→` / `Espacio`, `F` pantalla completa, `N` notas del orador).

| Minuto | Diapositiva | Orador sugerido | Puntos clave a exponer |
| :---: | :--- | :--- | :--- |
| **00:00 – 01:00** | **1. Portada y Contexto Regional (Yacuiba / UAJMS)** | Fernando Daniel Cruz Zarate | Presentación de los autores. Contexto de Yacuiba y provincia Gran Chaco (Censo INE 2012: 91 998 hab. urbanos, 147 478 en Gran Chaco, +26,79 % intercensal). Problema educativo en la FIRNT-UAJMS: unir un sistema web real con un núcleo paralelo intensivo y auditable. |
| **01:00 – 02:00** | **2. Arquitectura en Dos Niveles e Infraestructura** | Fernando Daniel Cruz Zarate | Nivel 1: Aplicación web en tiempo real (Node.js, WebSockets, PostgreSQL, Docker) con `AiPool` (`worker_threads`, prioridades `live` > `batch`). Nivel 2: Kernels nativos en C99 (`mc_core.h`: OpenMP y MPI+OpenMP). Distinción honesta entre clúster de laboratorio previsto (Dell OptiPlex 7010) y nodo experimental real medido (Intel Core i5-4460, 4C/4T, `hosts_fisicos=1`). |
| **02:00 – 03:00** | **3. Marco Teórico: Taxonomía de Flynn, LogP y Hockney** | Rodrigo Ojeda Serrano | Clasificación MIMD/SPMD en las tres variantes. Modelo LogP ($L, o, g, P$) y modelo lineal de Hockney $T_{\mathrm{msg}}(m)=\alpha+m/\beta$. En reducción en árbol `MPI_Reduce` de un tablero $20\times 20$ ($m = 4n^2 = 1\,600\text{ B}$, independiente de $N$), domina el cómputo y el tiempo de espera por sincronización $T_{\mathrm{wait}}$. |
| **03:00 – 04:15** | **4. Método Monte Carlo y Particionamiento Determinista Fijo ($K=16$)** | Rodrigo Ojeda Serrano | Estimador de densidad empírica $\hat{p}_i = D[i]/N_v$, error $\mathcal{O}(N_v^{-1/2})$. Problema detectado en benchmarks ingenuos: acoplar trozos a $p$ cambia las semillas. Solución: **$K=16$ particiones lógicas fijas** con semillas derivadas por dispersión de Fibonacci ($\mathrm{seed}_k = (s_0 + (k+1)\cdot\texttt{0x9E3779B1})\bmod 2^{32}$) sobre Mulberry32. |
| **04:15 – 05:30** | **5. Implementaciones Paralelas y Dos Niveles de Verificación** | Fernando Daniel Cruz Zarate | Node.js `message` (`postMessage` + transferencia `ArrayBuffer`) vs. `shared` (`SharedArrayBuffer` + buffer privado + `Atomics.add`). C+OpenMP (`#pragma omp atomic` al final de cada trozo) y C+MPI+OpenMP (`MPI_Reduce`). **Rigor en verificación:** 400 celdas comparadas en memoria dentro de Node.js; `accepted` y `checksum` ponderado de 32 bits idénticos entre Node.js y C. |
| **05:30 – 06:45** | **6. Hardware, Protocolo Experimental y Líneas Base $T_1$** | Rodrigo Ojeda Serrano | Intel Core i5-4460 (4 núcleos físicos, 4 hilos lógicos sin Hyper-Threading, 3,20 GHz, 15,90 GiB RAM). Por qué 4C/4T sin SMT es ideal para medir hasta $p=4$. Protocolo: $N=2\cdot 10^6$ en Node.js (warmup=2, reps=7) y $N=4\cdot 10^6$ en C bajo WSL2 Ubuntu 26.04 (3 series $\times$ 7 reps). Líneas base genuinas $T_1$ con $K=16$. |
| **06:45 – 08:00** | **7. Resultados Experimentales: Node.js, OpenMP y MPI+OpenMP** | Fernando Daniel Cruz Zarate | En Node.js ($N=2\cdot 10^6$): `shared` alcanza **$3{,}28\times$** ($741{,}39\text{ ms}, E=81{,}9\,\%, e=0{,}074$) vs. $3{,}05\times$ en `message`; en escalabilidad débil ($K_p=4p, 500\text{k/worker}$) alcanza **$3{,}45\times$** ($E_d=86{,}4\,\%$). En C ($N=4\cdot 10^6$): OpenMP alcanza **$3{,}54\times$** ($514{,}63\text{ ms}, E=88{,}52\,\%, \mathrm{CV}=1{,}66\,\%$) y MPI+OpenMP alcanza **$3{,}47\times$** (`1x4`), **$3{,}48\times$** (`2x2`) y **$3{,}56\times$** (`4x1`, $505{,}40\text{ ms}, E=88{,}92\,\%, \mathrm{CV}=1{,}11\,\%$). |
| **08:00 – 09:00** | **8. Análisis de Amdahl, Gustafson, Karp–Flatt y Métricas MPI** | Rodrigo Ojeda Serrano | Fracción serial empírica $e(4)\approx 0{,}042\text{--}0{,}051$ en C. Por qué no es válido extrapolar $1/f$ a $p\gg 4$. Explicación de la ligera diferencia de $2{,}4\,\%$ ($12{,}82\text{ ms}$) en `4x1` como **hipótesis técnica plausible** (menor contención `#pragma omp atomic`), no como causalidad demostrada sin `perf`. Por qué $\mathrm{total\_ms} \ne \mathrm{compute\_ms} + \mathrm{comm\_ms}$ en MPI. |
| **09:00 – 10:00** | **9. Limitaciones, Conclusiones e Impacto Regional** | Ambos | Declaración transparente de las 4 limitaciones (`hosts_fisicos=1`, ruido de SO en Node $p=4$, IA Experta $\approx$ Difícil en disparos por victoria, salas WebSocket en memoria). Impacto educativo en la UAJMS e impacto productivo potencial (simulaciones Monte Carlo de riesgo en el Gran Chaco). Paso a la demostración en vivo. |

---

## PARTE 2 — Guion de Demostración Técnica en Vivo (10 Minutos)

> **Regla de oro:** Todos los comandos siguientes se ejecutan localmente en la estación de trabajo (`D:\batalla-naval` / `/mnt/d/batalla-naval` en Ubuntu WSL2). **Nunca** ejecutar benchmarks pesados en el VPS.

### Paso 1 (Minuto 10:00 – 11:00): Mostrar características reales de la CPU y entorno

Ejecutar en la terminal de Ubuntu WSL2:

```bash
cd /mnt/d/batalla-naval
lscpu | grep -E "Model name|Socket|Core\(s\) per socket|Thread\(s\) per core|CPU\(s\):|L2|L3"
free -h
gcc --version | head -n 1 && mpirun --version | head -n 1
```

**Qué destacar ante el docente:**
- Procesador **Intel Core i5-4460 @ 3.20GHz** con **4 núcleos físicos y 1 hilo por núcleo (`Thread(s) per core: 1`)**, es decir, 4 núcleos reales sin Hyper-Threading.

---

### Paso 2 (Minuto 11:00 – 12:00): Compilar y verificar los ejecutables C

```bash
make -C kernels all
gcc -O2 -fopenmp -Wall -Wextra kernels/montecarlo_omp_academic.c -o kernels/montecarlo_omp_academic -lm
ls -lh kernels/montecarlo_omp kernels/montecarlo_omp_academic kernels/montecarlo_mpi kernels/pingpong_mpi
```

**Qué destacar:**
- Los kernels originales (`montecarlo_omp`, `montecarlo_mpi`, `pingpong_mpi`) compilan con `-O2 -fopenmp -Wall -Wextra` sin una sola advertencia.
- Se compiló además `montecarlo_omp_academic`, que reutiliza intacto `mc_core.h` pero separa `--parts 16` de la cláusula `num_threads()`.

---

### Paso 3 (Minuto 12:00 – 13:30): Ejecutar Monte Carlo secuencial y paralelo en Node.js (verificando 400 celdas)

```bash
"/mnt/c/Program Files/nodejs/node.exe" backend/scripts/bench-academic.js \
  --only strong --workers 1,2,4 --size 20 --samples 200000 --parts 16 --seed 1 --warmup 1 --reps 3
```

**Qué destacar:**
- `T1` es ejecución secuencial pura en un solo hilo sin `AiPool`.
- Tanto `message` (`postMessage`) como `shared` (`SharedArrayBuffer + Atomics.add`) con $p=1, 2, 4$ reportan `exact_match=true` (las **400 celdas** del tablero coinciden exactamente en memoria), con el mismo `accepted` y `checksum`.

---

### Paso 4 (Minuto 13:30 – 15:30): Variar hilos en OpenMP (`OMP_NUM_THREADS` vs. `OMP_THREAD_LIMIT`)

**Explicación técnica clave para el docente:**
- En el kernel original `montecarlo_omp.c`, el parámetro `--threads T` fija simultáneamente el número de particiones (`parts = T`) y la cláusula explícita `#pragma omp parallel for num_threads(T)`.
- Según la especificación OpenMP 5.2, una cláusula `num_threads(16)` explícita en el código fuente tiene prioridad sobre la variable de entorno `OMP_NUM_THREADS`, pero está estrictamente acotada por `OMP_THREAD_LIMIT` (`thread-limit-var`).
- Por eso mostramos **ambas formas reales**:

**A) Con `OMP_NUM_THREADS=1, 2, 4` sobre `montecarlo_omp_academic` ($K=16$ particiones fijas):**
```bash
for t in 1 2 4; do
  OMP_NUM_THREADS=$t ./kernels/montecarlo_omp_academic --size 20 --samples 1000000 --parts 16 --reps 3 --seed 1
done
```
*(Observar en pantalla cómo `team_threads` pasa de `1` a `2` y `4`, el tiempo `median_ms` se reduce casi linealmente de ~455 ms a ~232 ms y ~128 ms, y los tres casos imprimen exactamente `accepted=999756 checksum=1847725579`).*

**B) Con `OMP_THREAD_LIMIT=1, 2, 4` sobre el kernel original intacto `montecarlo_omp --threads 16`:**
```bash
for t in 1 2 4; do
  echo -n "OMP_THREAD_LIMIT=$t -> "
  OMP_THREAD_LIMIT=$t ./kernels/montecarlo_omp --size 20 --samples 1000000 --threads 16 --reps 3 --seed 1
done
```
*(Mismo tiempo y exactamente el mismo `accepted=999756 checksum=1847725579`).*

---

### Paso 5 (Minuto 15:30 – 17:00): Variar procesos MPI con `mpirun -np` y comparar topologías

Manteniendo $K = \mathrm{ranks} \times \mathrm{threads} = 16$ constante sobre los 4 núcleos físicos:

```bash
# 1 proceso MPI x 1 hilo efectivo (16 particiones)
OMP_THREAD_LIMIT=1 mpirun --bind-to none -np 1 ./kernels/montecarlo_mpi --size 20 --samples 1000000 --threads 16 --reps 3

# 2 procesos MPI x 1 hilo efectivo (8 particiones por rank = 16)
OMP_THREAD_LIMIT=1 mpirun --bind-to none -np 2 ./kernels/montecarlo_mpi --size 20 --samples 1000000 --threads 8 --reps 3

# 2 procesos MPI x 2 hilos OpenMP (híbrido 2x2: 8 particiones por rank = 16)
OMP_THREAD_LIMIT=2 mpirun --bind-to none -np 2 ./kernels/montecarlo_mpi --size 20 --samples 1000000 --threads 8 --reps 3

# 4 procesos MPI x 1 hilo efectivo (4 particiones por rank = 16)
OMP_THREAD_LIMIT=1 mpirun --bind-to none -np 4 ./kernels/montecarlo_mpi --size 20 --samples 1000000 --threads 4 --reps 3
```

**Qué destacar:**
- En todas las topologías (`1x1`, `2x1`, `2x2`, `4x1`), `accepted=999756` y `checksum=1847725579` permanecen invariantes.
- Explicar en vivo en la salida de consola por qué `total_ms` ($\approx 126\text{ ms}$ en `4x1`) es casi igual a `compute_ms`, mientras que `comm_ms` refleja la espera del proceso más rápido por el más lento antes del `MPI_Reduce`.

---

### Paso 6 (Minuto 17:00 – 18:00): Mostrar uso de los 4 núcleos de CPU en tiempo real (`htop` / `top`)

Si hay dos terminales abiertas, ejecutar en una terminal `htop` (o `top -d 0.5`), o bien ejecutar en una sola terminal un muestreo de 4 segundos con monitoreo de procesos en paralelo:

```bash
OMP_NUM_THREADS=4 ./kernels/montecarlo_omp_academic --size 20 --samples 4000000 --parts 16 --reps 3 &
PID=$!
sleep 0.5
ps -L -p $PID -o pid,tid,psr,pcpu,comm
wait $PID
```

**Qué destacar:**
- La columna `PSR` muestra los 4 hilos (`tid`) asignados simultáneamente a los procesadores físicos `0, 1, 2, 3` al ~100 % de CPU cada uno.

---

### Paso 7 y 8 (Minuto 18:00 – 19:00): Modificar el número de muestras y comprobar `accepted` y `checksum` entre Node.js y C

Ejecutar el script reproducible `./scripts/benchmark.sh` con un número de muestras elegido en el momento por el docente (por ejemplo, `--samples 250000`):

```bash
./scripts/benchmark.sh --samples 250000 --parts 16 --reps 3
```

O verificar puntualmente con `mc-checksum.js` vs. C:

```bash
"/mnt/c/Program Files/nodejs/node.exe" backend/scripts/mc-checksum.js --size 20 --samples 250000 --threads 16 --seed 1
OMP_NUM_THREADS=4 ./kernels/montecarlo_omp_academic --size 20 --samples 250000 --parts 16 --reps 1 --seed 1
```

**Qué destacar:**
- Ambos lenguajes (JavaScript en V8 y C99 en GCC/OpenMP/MPI) arrojan instantáneamente el mismo conteo de muestras aceptadas y el mismo `checksum` de 32 bits.

---

### Paso 9 (Minuto 19:00 – 20:00): Mostrar el videojuego Batalla Naval en funcionamiento

- **Opción A (Local en modo memoria, sin tocar PostgreSQL):**
  ```bash
  cd /mnt/d/batalla-naval/backend
  STORAGE=memory PORT=4000 "/mnt/c/Program Files/nodejs/node.exe" src/index.js
  ```
  Abrir `http://localhost:4000` en el navegador.
- **Opción B (Despliegue activo en el VPS):**
  Abrir `http://187.41.117.126:8085` en el navegador, mostrar la campaña histórica de la **Guerra del Chaco**, iniciar una partida contra la IA **Experta** y mostrar la respuesta en tiempo real sin bloqueo de la interfaz.
