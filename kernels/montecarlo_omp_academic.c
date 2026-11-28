/*
 * Programa académico independiente: Monte Carlo en C + OpenMP con
 * desacoplamiento explícito entre particiones lógicas (--parts K, por defecto 16)
 * y tamaño del equipo de hilos OpenMP (controlado por OMP_NUM_THREADS o --threads).
 *
 * No modifica mc_core.h ni montecarlo_omp.c. Reutiliza exactamente las mismas
 * funciones de muestreo (sample_density, chunk_seed, density_checksum) de mc_core.h
 * para demostrar en la defensa técnica del Hito 3:
 *   1. Cómo OMP_NUM_THREADS=1,2,4 controla directamente el equipo de hilos cuando
 *      las K=16 particiones están desacopladas de la cláusula num_threads().
 *   2. La equivalencia exacta de accepted y checksum de 32 bits frente a Node.js,
 *      montecarlo_omp (con OMP_THREAD_LIMIT) y montecarlo_mpi.
 *
 * Compilar:
 *   gcc -O2 -fopenmp -Wall -Wextra kernels/montecarlo_omp_academic.c -o kernels/montecarlo_omp_academic -lm
 *
 * Ejecutar con OMP_NUM_THREADS:
 *   OMP_NUM_THREADS=1 ./kernels/montecarlo_omp_academic --size 20 --samples 500000 --parts 16 --reps 3
 *   OMP_NUM_THREADS=2 ./kernels/montecarlo_omp_academic --size 20 --samples 500000 --parts 16 --reps 3
 *   OMP_NUM_THREADS=4 ./kernels/montecarlo_omp_academic --size 20 --samples 500000 --parts 16 --reps 3
 */
#include "mc_core.h"

static int cmp_double(const void *a, const void *b) {
  double x = *(const double *)a, y = *(const double *)b;
  return (x > y) - (x < y);
}

int main(int argc, char **argv) {
  int size = 20, parts = 16, threads = omp_get_max_threads(), reps = 5;
  long samples = 200000;
  uint32_t seed = 1;
  for (int i = 1; i + 1 < argc; i += 2) {
    if (!strcmp(argv[i], "--size")) size = atoi(argv[i + 1]);
    else if (!strcmp(argv[i], "--samples")) samples = atol(argv[i + 1]);
    else if (!strcmp(argv[i], "--parts")) parts = atoi(argv[i + 1]);
    else if (!strcmp(argv[i], "--threads")) threads = atoi(argv[i + 1]);
    else if (!strcmp(argv[i], "--reps")) reps = atoi(argv[i + 1]);
    else if (!strcmp(argv[i], "--seed")) seed = (uint32_t)strtoul(argv[i + 1], NULL, 10);
  }
  int lengths[32];
  int nships = fleet_for(size, lengths);
  if (!nships || parts < 1 || threads < 1 || reps < 1 || samples < 1) {
    fprintf(stderr, "Parámetros inválidos (tamaños: 8 10 12 15 20)\n");
    return 1;
  }
  qsort(lengths, nships, sizeof(int), cmp_desc);

  int team_size = 1;
  #pragma omp parallel num_threads(threads)
  {
    #pragma omp single
    team_size = omp_get_num_threads();
  }

  int n = size * size;
  uint8_t *shots = malloc(n);
  scenario_init(size, shots);
  int *density = malloc(sizeof(int) * n);
  long accepted = 0;
  double *times = malloc(sizeof(double) * reps);

  /* Calentamiento: procesa las `parts` particiones con `threads` hilos (leído de OMP_NUM_THREADS o --threads) */
  compute_chunks(size, shots, lengths, nships, samples, parts, 0, parts, threads, seed, density, &accepted);
  for (int r = 0; r < reps; r++) {
    double t0 = omp_get_wtime();
    compute_chunks(size, shots, lengths, nships, samples, parts, 0, parts, threads, seed, density, &accepted);
    times[r] = (omp_get_wtime() - t0) * 1000.0;
  }
  qsort(times, reps, sizeof(double), cmp_double);
  printf("size=%d samples=%ld parts=%d team_threads=%d max_threads=%d thread_limit=%d accepted=%ld checksum=%llu median_ms=%.2f\n",
         size, samples, parts, team_size, omp_get_max_threads(), omp_get_thread_limit(),
         accepted, density_checksum(density, n), times[reps / 2]);
  free(shots);
  free(density);
  free(times);
  return 0;
}
