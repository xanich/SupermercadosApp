import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asignar, tiendasDe, factorMenu, sumarRecetas, costeReceta, repartirLista, aportesRecetas, sumarOrigenes, quitarOrigen, valeActivo, conVales, saldoTarjetas, quitarParte } from '../app/compare.js';

const e = (precio, extra = {}) => ({ precio, precio_unidad: null, unidad: null, ...extra });
const el = {
  'a|eroski': e(2.0), 'a|dia': e(1.5), 'a|bm': e(3.0),
  'b|eroski': e(4.0), 'b|dia': e(3.9), 'b|bm': e(6.0),
  'c|bm': e(2.0),                                   // solo BM lo tiene
  'd|eroski': e(1.0, { precio_unidad: 2.5, unidad: 'kg' }), // envase pequeño
  'd|dia': e(1.8, { precio_unidad: 1.8, unidad: 'kg' }),    // envase grande, mas barato por kg
};
const items = (...ids) => ids.map((id) => ({ id, cantidad: 1 }));

// 1) Sin umbral: cada producto va a su tienda mas barata.
let r = asignar(items('a', 'b', 'c'), el, ['eroski', 'dia', 'bm'], 0);
const donde = (r, id) => r.porTienda.find((p) => p.items.some((x) => x.id === id)).t;
assert.equal(donde(r, 'a'), 'dia');
assert.equal(donde(r, 'b'), 'dia');
assert.equal(donde(r, 'c'), 'bm');
assert.equal(r.total, 1.5 + 3.9 + 2.0);

// 2) Con umbral 0,5 €: Dia solo ahorra 0,5+0,1 = 0,60 → se mantiene; con 1 € se descarta.
r = asignar(items('a', 'b', 'c'), el, ['eroski', 'dia', 'bm'], 0.5);
assert.equal(donde(r, 'a'), 'dia');
r = asignar(items('a', 'b', 'c'), el, ['eroski', 'dia', 'bm'], 1);
assert.equal(donde(r, 'a'), 'eroski');
assert.equal(donde(r, 'c'), 'bm'); // BM no se puede descartar: es la unica opcion de 'c'

// 3) Comparacion por precio por kg cuando hay datos para todas las opciones.
r = asignar(items('d'), el, ['eroski', 'dia'], 0);
assert.equal(donde(r, 'd'), 'dia');

// 4) Ingrediente sin ningun precio.
r = asignar(items('zzz'), el, ['eroski', 'dia'], 0);
assert.equal(r.sinPrecio.length, 1);

// 5) Ahorro frente a la mejor tienda unica.
r = asignar(items('a', 'b'), el, ['eroski', 'dia', 'bm'], 0);
assert.equal(r.unica.t, 'dia');
// 6) Productos al peso: el precio es €/kg y la cantidad son kilos (300 g a 10 €/kg = 3 €).
const pesoEl = { 'p|eroski': e(10, { precio_unidad: 10, unidad: 'kg' }), 'p|dia': e(12) };
r = asignar([{ id: 'p', cantidad: 0.3 }], pesoEl, ['eroski', 'dia'], 0);
assert.equal(donde(r, 'p'), 'eroski');
assert.ok(Math.abs(r.total - 3) < 1e-9);
assert.ok(Math.abs(r.unica.total - 3) < 1e-9);
// 7) Carne: no se compra en Dia, va a Halal. El resto de ingredientes nunca va a Halal.
const carneEl = {
  'm|dia': e(5), 'm|halal': e(9), 'm|eroski': e(12),   // Dia es más barato pero no tiene carnicería
  'n|halal': e(1), 'n|eroski': e(3),                   // no es carne: Halal no cuenta
};
const lista7 = [{ id: 'm', cantidad: 1, carne: true }, { id: 'n', cantidad: 1 }];
r = asignar(lista7, carneEl, ['eroski', 'dia', 'halal'], 0);
assert.equal(donde(r, 'm'), 'halal');
assert.equal(donde(r, 'n'), 'eroski');
assert.equal(r.total, 9 + 3);
assert.deepEqual(r.unica, { t: 'eroski', total: 15 }); // Halal y Dia no sirven para toda la lista
// Con Halal desactivada, la carne va a la mejor tienda restante (nunca a Dia).
r = asignar(lista7, carneEl, ['eroski', 'dia'], 0);
assert.equal(donde(r, 'm'), 'eroski');
assert.deepEqual(tiendasDe({ carne: true }, ['eroski', 'dia', 'halal']), ['eroski', 'halal']);
assert.deepEqual(tiendasDe({ carne: false }, ['eroski', 'dia', 'halal']), ['eroski', 'dia']);
// 8) Menú por persona: recetas para 2 (como las actuales) y alguna para 1.
assert.equal(factorMenu(2, 'ambos'), 1);
assert.equal(factorMenu(2, 'p1'), 0.5);
assert.equal(factorMenu(1, 'ambos'), 2);
assert.equal(factorMenu(1, 'p2'), 1);
assert.equal(factorMenu(undefined, 'ambos'), 1); // sin dato: se entiende para 2
const recs = {
  pollo: { ingredientes: [{ ingrediente_id: 'pechuga', cantidad: 0.6 }, { ingrediente_id: 'arroz', cantidad: 1 }] },
  uno: { ingredientes: [{ ingrediente_id: 'arroz', cantidad: 1 }] },
};
const ings = [{ id: 'pechuga', modo: 'peso' }, { id: 'arroz', modo: 'unidad' }];
// Juntos pollo (0,6 kg + 1) + pollo separado de uno (0,3 kg + 0,5 → sube a 2 en total con el otro arroz)
let t = sumarRecetas([{ receta_id: 'pollo', factor: 1 }, { receta_id: 'pollo', factor: 0.5 }], recs, ings);
assert.equal(t.pechuga, 0.9);
assert.equal(t.arroz, 2); // 1 + 0,5 = 1,5 → 2 (no se compra media unidad)
// Cada uno su receta "para 1": 1 + 1 = 2
t = sumarRecetas([{ receta_id: 'uno', factor: 1 }, { receta_id: 'uno', factor: 1 }], recs, ings);
assert.equal(t.arroz, 2);
// Una receta que ya no existe no suma nada
assert.deepEqual(sumarRecetas([{ receta_id: 'borrada', factor: 1 }], recs, ings), {});
// 9) Coste de una receta por tienda: pollo (carne, 0,5 kg) + arroz (1 ud) + sal (1 ud).
const elR = {
  'pollo|eroski': e(8), 'pollo|halal': e(7), 'pollo|dia': e(1),   // Dia no cuenta para la carne
  'arroz|eroski': e(2), 'arroz|dia': e(1.5), 'arroz|halal': e(0.1), // Halal no cuenta para el arroz
  'sal|eroski': e(1),                                              // solo Eroski tiene sal
};
const itemsR = [{ id: 'pollo', cantidad: 0.5, carne: true }, { id: 'arroz', cantidad: 1 }, { id: 'sal', cantidad: 1 }];
let c = costeReceta(itemsR, elR, ['eroski', 'dia', 'halal'], 0);
const de = (t) => c.porTienda.find((x) => x.t === t);
assert.deepEqual(c.porTienda.map((x) => x.t), ['eroski', 'dia']); // una columna por cadena; Halal va en la de Dia
assert.ok(Math.abs(de('eroski').total - (4 + 2 + 1)) < 1e-9);
assert.equal(de('eroski').faltan, 0);
// En la columna de Dia: la carne se cuenta en Halal (0,5×7), el arroz en Dia (1,5) y a la sal le falta el precio.
assert.ok(Math.abs(de('dia').total - (3.5 + 1.5)) < 1e-9);
assert.equal(de('dia').faltan, 1);
// Repartido: pollo en Halal (3,5) + arroz en Dia (1,5) + sal en Eroski (1) = 6
assert.ok(Math.abs(c.repartido.total - 6) < 1e-9);
assert.equal(c.repartido.faltan, 0);
// Con Halal desactivada la carne no se puede comprar en la columna de Dia.
c = costeReceta(itemsR, elR, ['eroski', 'dia'], 0);
assert.equal(de('dia').faltan, 2); // pollo y sal

// Lineas fijadas a mano: tienda y precio propios; el resto sigue el reparto automatico.
{
  const its = [{ id: 'a', cantidad: 2 }, { id: 'b', cantidad: 1, tienda_compra: 'bm', precio_pagado: 5 }, { id: 'c', cantidad: 1, tienda_compra: 'eroski' }];
  const rf = repartirLista(its, el, ['eroski', 'dia', 'bm'], 0);
  const it = (id) => rf.porTienda.flatMap((p) => p.items).find((x) => x.id === id);
  assert.equal(it('a').t, 'dia');                    // libre: la mas barata
  assert.equal(it('b').t, 'bm');                     // fijada: tienda y precio elegidos (5 en lugar de 3,9)
  assert.equal(it('b').coste, 5);
  assert.equal(it('b').fijo, true);
  assert.deepEqual(rf.sinPrecio.map((x) => x.id), ['c']); // c no tiene precio en Eroski
  assert.ok(Math.abs(rf.total - (2 * 1.5 + 5)) < 1e-9);
  // Tienda evitada por el ahorro minimo: con 1 EUR no se va a Dia y se explica.
  const rm = repartirLista(items('a', 'b', 'c'), el, ['eroski', 'dia', 'bm'], 1);
  assert.deepEqual(rm.evitadas, ['dia']);
  assert.ok(rm.extraPorMin > 0);
}

// Cuanto aporta cada receta a cada ingrediente, y como se quita de la lista lo de una receta.
{
  const recs = { r1: { ingredientes: [{ ingrediente_id: 'a', cantidad: 1 }, { ingrediente_id: 'b', cantidad: 1 }] }, r2: { ingredientes: [{ ingrediente_id: 'a', cantidad: 2 }] } };
  const o = aportesRecetas([{ receta_id: 'r1', factor: 1 }, { receta_id: 'r2', factor: 1 }, { receta_id: 'r1', factor: 2 }], recs);
  assert.deepEqual(o, { a: { r1: 3, r2: 2 }, b: { r1: 3 } });
  assert.deepEqual(sumarOrigenes({ r1: 1 }, { r1: 2, r2: 1 }), { r1: 3, r2: 1 });
  assert.deepEqual(sumarOrigenes(['r1'], { r2: 1 }), { r1: null, r2: 1 }); // version 1.3.x: sin cantidades

  const modos = { a: 'unidad', b: 'unidad', c: 'unidad', d: 'unidad', e: 'unidad', g: 'peso', x: 'unidad' };
  const lista = {
    a: { cantidad: 5, recetas: { r1: 3, r2: 2 } },
    b: { cantidad: 3, recetas: { r1: 3 } },
    c: { cantidad: 2 },                              // añadido a mano
    d: { cantidad: 7, recetas: { r1: 3 } },          // 3 de la receta + 4 a mano
    e: { cantidad: 2, recetas: ['r1'] },             // version 1.3.x
    g: { cantidad: 0.75, recetas: { r1: 0.5, r2: 0.25 } },
    x: { cantidad: 3, recetas: { r1: 1.5, r2: 1.4 } }, // 2,9 redondeado a 3
  };
  let q = quitarOrigen(lista, modos, new Set(['r1']));
  assert.deepEqual(q.borrar.sort(), ['b', 'e']);
  assert.deepEqual(q.poner.a, { cantidad: 2, recetas: { r2: 2 } });
  assert.deepEqual(q.poner.d, { cantidad: 4, recetas: {} });    // se conserva lo puesto a mano
  assert.deepEqual(q.poner.g, { cantidad: 0.25, recetas: { r2: 0.25 } });
  assert.deepEqual(q.poner.x, { cantidad: 2, recetas: { r2: 1.4 } });
  assert.ok(!('c' in q.poner) && !q.borrar.includes('c'));        // a mano: intacto
  // Quitar todas las recetas: solo quedan las lineas a mano y la parte a mano de las mixtas.
  q = quitarOrigen(lista, modos, null);
  assert.deepEqual(q.borrar.sort(), ['a', 'b', 'e', 'g', 'x']);
  assert.deepEqual(q.poner, { d: { cantidad: 4, recetas: {} } });
  // Una receta que no esta en la lista no cambia nada.
  q = quitarOrigen(lista, modos, new Set(['zzz']));
  assert.deepEqual(q, { borrar: [], poner: {} });
}

// Cada `ui.algo` que usa app.js debe existir en el estado inicial o asignarse en algun sitio
// (asi no queda una referencia a algo que se quito: el boton fallaba sin avisar).
{
  const src = readFileSync(new URL('../app/app.js', import.meta.url), 'utf8');
  const inicial = /const ui = \{([\s\S]*?)\n\};/.exec(src)[1];
  const conocidas = new Set([...inicial.matchAll(/(\w+):/g)].map((m) => m[1]));
  for (const m of src.matchAll(/\bui\.(\w+)\s*=[^=]/g)) conocidas.add(m[1]);
  const usadas = new Set([...src.matchAll(/\bui\.(\w+)/g)].map((m) => m[1]));
  assert.deepEqual([...usadas].filter((n) => !conocidas.has(n)), [], 'app.js usa ui.* que no existen');
}

// Vales: descuento por producto y tienda, caducidad, y que el reparto los tenga en cuenta.
{
  const el = {
    'pez|eroski': { precio: 10, vale_pct: 15, vale_hasta: '2026-12-31' },
    'pez|dia': { precio: 9.5 },
    'pan|eroski': { precio: 2, vale_pct: 20, vale_hasta: '2020-01-01' },
    'sal|eroski': { precio: 1, vale_pct: 0 },
  };
  assert.equal(valeActivo(el['pez|eroski'], '2026-11-28'), true);
  assert.equal(valeActivo(el['pez|eroski'], '2027-01-01'), false);
  assert.equal(valeActivo(el['pan|eroski'], '2026-11-28'), false);
  assert.equal(valeActivo(el['sal|eroski'], '2026-11-28'), false);
  const v = conVales(el, '2026-11-28');
  assert.equal(v['pez|eroski'].precio, 8.5);
  assert.equal(v['pez|eroski'].precio_lista, 10);
  assert.equal(v['pan|eroski'].precio, 2);
  assert.equal(v['pez|dia'], el['pez|dia']);
  assert.equal(el['pez|eroski'].precio, 10, 'no modifica el original');
  const items = [{ id: 'pez', nombre: 'Pescado', modo: 'unidad', cantidad: 1 }];
  const sin = repartirLista(items, el, ['eroski', 'dia'], 0);
  assert.equal(sin.porTienda[0].t, 'dia');
  const con = repartirLista(items, v, ['eroski', 'dia'], 0);
  assert.equal(con.porTienda[0].t, 'eroski');
  assert.equal(con.total, 8.5);
  // Con precio pagado a mano el vale no cuenta.
  const fijo = repartirLista([{ ...items[0], tienda_compra: 'eroski', precio_pagado: 10 }], v, ['eroski', 'dia'], 0);
  assert.equal(fijo.total, 10);
  assert.equal(fijo.porTienda[0].items[0].e.vale_pct, null);
  // Saldo de la tarjeta.
  const compras = [{ lineas: [{ tienda: 'eroski', vale: 1.5 }, { tienda: 'dia', vale: 0 }] }, { lineas: [{ tienda: 'eroski', vale: 0.3 }] }];
  assert.deepEqual(saldoTarjetas(compras), { eroski: 1.8 });
  assert.deepEqual(saldoTarjetas(compras, { eroski: 1 }), { eroski: 0.8 });
}

// Quitar solo un dia: pescado con patatas dos veces (juntos) + patatas a mano + otra receta con patatas.
{
  const recetas = { pp: { personas: 2, ingredientes: [{ ingrediente_id: 'pescado', cantidad: 0.4 }, { ingrediente_id: 'patata', cantidad: 3 }] },
    ens: { personas: 2, ingredientes: [{ ingrediente_id: 'patata', cantidad: 2 }] } };
  const ings = [{ id: 'pescado', modo: 'peso' }, { id: 'patata', modo: 'unidad' }];
  const modos = { pescado: 'peso', patata: 'unidad' };
  const partes = [{ receta_id: 'pp', factor: 2 }, { receta_id: 'pp', factor: 2 }, { receta_id: 'ens', factor: 1 }];
  const tot = sumarRecetas(partes, recetas, ings);
  const lista = {};
  const ap = aportesRecetas(partes, recetas);
  for (const [id, n] of Object.entries(tot)) lista[id] = { cantidad: n, hecho: false, recetas: ap[id] };
  lista.patata.cantidad += 1; // una a mano
  assert.deepEqual([lista.pescado.cantidad, lista.patata.cantidad], [1.6, 15]);
  const uno = quitarParte(lista, modos, aportesRecetas([{ receta_id: 'pp', factor: 2 }], recetas));
  assert.deepEqual(uno.borrar, []);
  assert.equal(uno.poner.pescado.cantidad, 0.8);
  assert.equal(uno.poner.pescado.recetas.pp, 0.8);
  assert.equal(uno.poner.patata.cantidad, 9, '12 -6 = 6 +2 de la otra receta +1 a mano');
  // Quitar el segundo dia: el pescado desaparece y las patatas se quedan con lo de la otra receta y lo manual.
  const l2 = { pescado: { ...lista.pescado, ...uno.poner.pescado }, patata: { ...lista.patata, ...uno.poner.patata } };
  const dos = quitarParte(l2, modos, aportesRecetas([{ receta_id: 'pp', factor: 2 }], recetas));
  assert.deepEqual(dos.borrar, ['pescado']);
  assert.equal(dos.poner.patata.cantidad, 3);
  // Una receta que no aporta a la linea no la toca.
  assert.deepEqual(quitarParte(lista, modos, { pescado: { ens: 1 } }), { borrar: [], poner: {} });
}

// La version del service worker (cache) debe coincidir con la de config.js.
{
  const v = /VERSION = '([^']+)'/.exec(readFileSync(new URL('../app/config.js', import.meta.url), 'utf8'))[1];
  assert.match(readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8'), new RegExp(`CACHE = 'compra-${v.replaceAll('.', '\.')}'`));
}
console.log('compare.js: todas las pruebas OK');
