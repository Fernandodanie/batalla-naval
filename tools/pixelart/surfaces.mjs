/** Texturas estáticas del tablero. Uso: node tools/pixelart/surfaces.mjs [water|pirate|jungle] */
import { readFileSync, writeFileSync } from 'node:fs';
import { Img, decodePng, encodePng, rng } from './canvas.mjs';

const SIZE = 256;
const OUTPUT = new URL('../../frontend/public/img/', import.meta.url);
const mix = (from, to, amount) => from + (to - from) * amount;
const smooth = (amount) => amount * amount * (3 - 2 * amount);

/** Interpola una retícula de tonos con una escala distinta para cada eje. */
function field(random, columns, rows) {
  const values = Array.from({ length: columns * rows }, () => random());
  return (x, y) => {
    const u = x * (columns - 1) / SIZE;
    const v = y * (rows - 1) / SIZE;
    const col = Math.floor(u);
    const row = Math.floor(v);
    const left = row * columns + col;
    const horizontal = smooth(u - col);
    return mix(
      mix(values[left], values[left + 1], horizontal),
      mix(values[left + columns], values[left + columns + 1], horizontal),
      smooth(v - row),
    );
  };
}

function sea(seed, deep, shallow, crest) {
  const random = rng(seed);
  const surface = new Img(SIZE, SIZE);
  const depth = field(random, 5, 6);
  const swell = field(random, 8, 22);
  const ripples = field(random, 24, 58);

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const value = .50 * depth(x, y) + .34 * swell(x, y) + .16 * ripples(x, y);
      const stepped = Math.round(value * 12) / 12;
      surface.set(x, y, [...deep.map((channel, i) => mix(channel, shallow[i], stepped)), 255]);
    }
  }

  // Fragmentos horizontales discontinuos. Su opacidad es baja y no hay regiones blancas.
  for (let i = 0; i < 135; i++) {
    const x = Math.floor(random() * SIZE);
    const y = Math.floor(random() * SIZE);
    const length = 4 + Math.floor(random() * 16);
    const bend = random() * 3 - 1.5;
    const opacity = .06 + random() * .12;
    for (let k = 0; k < length; k++) {
      const along = k / length;
      const height = Math.round(bend * Math.sin(Math.PI * along));
      const light = .45 + .55 * Math.sin(Math.PI * along);
      if (random() > .18) surface.set(x + k, y + height, crest, opacity * light);
      if (k > 2 && k < length - 2) surface.set(x + k, y + height + 2, '#0c2138', .12);
    }
  }
  return surface;
}

function jungle() {
  const foliage = decodePng(readFileSync(new URL('tile-jungle-0.png', OUTPUT)));
  const random = rng(4177);
  const shade = field(random, 5, 6);
  const patch = field(random, 13, 11);
  const columns = SIZE / foliage.w + 1;
  const rows = SIZE / foliage.h + 1;
  const offsets = Array.from({ length: columns * rows }, () => [
    Math.floor(random() * foliage.w), Math.floor(random() * foliage.h),
  ]);
  const surface = new Img(SIZE, SIZE);

  // Mezcla parches de follaje con orígenes distintos, manteniendo la forma de las hojas.
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const origin = Math.floor(y / foliage.h) * columns + Math.floor(x / foliage.w);
      const u = smooth((x % foliage.w) / foliage.w);
      const v = smooth((y % foliage.h) / foliage.h);
      const [tl, tr, bl, br] = [origin, origin + 1, origin + columns, origin + columns + 1].map((i) => {
        const [dx, dy] = offsets[i];
        return foliage.get((x + dx) % foliage.w, (y + dy) % foliage.h);
      });
      const light = Math.round((.65 * shade(x, y) + .35 * patch(x, y)) * 9) / 9;
      const ground = [28 + 19 * light, 50 + 27 * light, 38 + 14 * light];
      const color = ground.map((base, i) => {
        const leaf = mix(mix(tl[i], tr[i], u), mix(bl[i], br[i], u), v);
        return 2 * Math.round(mix(base, leaf, .52) / 2);
      });
      surface.set(x, y, [...color, 255]);
    }
  }
  return surface;
}

const surfaces = {
  water: () => sea(1701, [14, 34, 58], [33, 69, 98], '#7096b0'),
  pirate: () => sea(2813, [15, 37, 47], [35, 80, 85], '#80b0a7'),
  jungle,
};

const requested = process.argv.slice(2);
for (const name of requested.length ? requested : Object.keys(surfaces)) {
  if (!Object.hasOwn(surfaces, name)) throw new Error(`Bioma desconocido: ${name}`);
  const output = new URL(`terrain-${name}.png`, OUTPUT);
  writeFileSync(output, encodePng(surfaces[name]()));
  console.log(`terrain-${name}.png · ${SIZE} × ${SIZE}`);
}
