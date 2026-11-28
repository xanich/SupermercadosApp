// Pruebas de la sincronizacion entre dos moviles, con una base de datos simulada en memoria
// (sin tocar Supabase). Uso: node tools/test_sync.mjs
import assert from 'node:assert/strict';
import { crearStoreSupabase } from '../app/store.js';

globalThis.fetch = async () => ({ ok: false }); // sin candidatos.json

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const hasta = async (cond, ms = 3000) => {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (cond()) return;
    await esperar(10);
  }
  assert.fail('no se cumplio a tiempo: ' + cond);
};

const PK = {
  lista: ['ingrediente_id'], menu: ['dia', 'comida', 'quien'], elecciones: ['ingrediente_id', 'tienda'], ingredientes: ['id'],
  ajustes: ['clave'], recetas: ['id'], receta_ingredientes: ['receta_id', 'ingrediente_id'], compras: ['id'],
};
const DEFECTO = {
  lista: { cantidad: 1, hecho: false, recetas: {}, tienda_compra: null, precio_pagado: null },
  menu: { quien: 'ambos', receta_id: null, pasado: false },
};

// Base de datos simulada: mismas reglas basicas que Supabase (update no crea filas, upsert por clave, etc.).
function crearBase() {
  const t = Object.fromEntries(Object.keys(PK).map((k) => [k, []]));
  const canales = [];
  const base = { t, caida: false, rechazar: false, latencia: 0, canales };
  const emitir = (tabla) => setTimeout(() => canales.forEach((c) => c.cb.filter((x) => x.tabla === tabla).forEach((x) => x.fn({}))), 0);
  const clave = (tabla, f) => PK[tabla].map((k) => f[k]).join('|');
  const poner = (tabla, fila, { ignorar = false } = {}) => {
    const nueva = { ...(DEFECTO[tabla] || {}), ...structuredClone(fila) };
    const i = t[tabla].findIndex((f) => clave(tabla, f) === clave(tabla, nueva));
    if (i < 0) t[tabla].push(nueva);
    else if (!ignorar) t[tabla][i] = { ...t[tabla][i], ...structuredClone(fila) };
  };

  const from = (tabla) => {
    const q = { op: 'select', filtros: [], datos: null, opts: {} };
    const b = {
      select() { return b; },
      order() { return b; },
      update(d) { q.op = 'update'; q.datos = d; return b; },
      delete() { q.op = 'delete'; return b; },
      insert(d) { q.op = 'insert'; q.datos = d; return b; },
      upsert(d, o = {}) { q.op = 'upsert'; q.datos = d; q.opts = o; return b; },
      eq(c, v) { q.filtros.push((f) => f[c] === v); return b; },
      in(c, vs) { q.filtros.push((f) => vs.includes(f[c])); return b; },
      neq(c, v) { q.filtros.push((f) => f[c] !== v); return b; },
      gte(c, v) { q.filtros.push((f) => f[c] >= v); return b; },
      then(ok, ko) { return ejecutar().then(ok, ko); },
    };
    const ejecutar = async () => {
      if (base.latencia) await esperar(base.latencia);
      if (base.caida) return { data: null, error: { message: 'TypeError: Failed to fetch' } };
      const pasa = (f) => q.filtros.every((g) => g(f));
      if (q.op === 'select') return { data: t[tabla].filter(pasa).map((f) => structuredClone(f)), error: null };
      if (base.rechazar && tabla === 'lista') return { data: null, error: { code: '42501', message: 'permiso denegado' } };
      if (q.op === 'update') t[tabla].filter(pasa).forEach((f) => Object.assign(f, structuredClone(q.datos)));
      else if (q.op === 'delete') t[tabla] = t[tabla].filter((f) => !pasa(f));
      else for (const fila of [].concat(q.datos)) poner(tabla, fila, { ignorar: q.opts.ignoreDuplicates });
      emitir(tabla);
      return { data: null, error: null };
    };
    return b;
  };

  // Misma logica que la funcion sumar_lista de sql/schema.sql
  const rpc = async (nombre, { items }) => {
    if (base.latencia) await esperar(base.latencia);
    if (base.caida) return { error: { message: 'TypeError: Failed to fetch' } };
    assert.equal(nombre, 'sumar_lista');
    for (const it of items) {
      const f = t.lista.find((x) => x.ingrediente_id === it.ingrediente_id);
      if (!f) poner('lista', { ingrediente_id: it.ingrediente_id, cantidad: it.cantidad, hecho: false, recetas: it.recetas });
      else {
        f.cantidad = Math.round((f.cantidad + it.cantidad) * 1000) / 1000;
        f.hecho = false;
        for (const [r, n] of Object.entries(it.recetas || {})) f.recetas[r] = Math.round(((f.recetas[r] || 0) + n) * 1000) / 1000;
      }
    }
    emitir('lista');
    return { error: null };
  };

  const channel = () => {
    const c = { cb: [], on(_x, f, fn) { c.cb.push({ tabla: f.table, fn }); return c; }, subscribe(fn) { canales.push(c); setTimeout(() => fn?.('SUBSCRIBED'), 0); return c; } };
    return c;
  };
  base.cliente = { from, rpc, channel, auth: { getSession: async () => ({ data: { session: { user: 1 } } }) } };
  return base;
}

const abrir = (base) => crearStoreSupabase({ supabaseUrl: 'x', supabaseAnonKey: 'y' }, { cliente: base.cliente });
const sembrar = (base) => {
  base.t.ingredientes.push(
    { id: 'leche', nombre: 'leche', consulta: 'leche', modo: 'unidad', carne: false },
    { id: 'pollo', nombre: 'pollo', consulta: 'pollo', modo: 'unidad', carne: false },
    { id: 'pan', nombre: 'pan', consulta: 'pan', modo: 'unidad', carne: false },
  );
  base.t.lista.push({ ingrediente_id: 'leche', cantidad: 2, hecho: false, recetas: {}, tienda_compra: null, precio_pagado: null });
};
const fila = (base, id) => base.t.lista.find((f) => f.ingrediente_id === id);

// 1) Dos moviles tocan campos distintos de la misma linea a la vez: no se pisan.
{
  const base = crearBase(); sembrar(base); base.latencia = 15;
  const A = await abrir(base); const B = await abrir(base);
  await Promise.all([A.setLista('leche', { hecho: true }), B.setLista('leche', { cantidad: 5 })]);
  await hasta(() => fila(base, 'leche')?.hecho === true && fila(base, 'leche').cantidad === 5);
  await hasta(() => A.estado.lista.leche.cantidad === 5 && B.estado.lista.leche.hecho === true); // los dos convergen
  console.log('1 · cambios simultaneos de campos distintos: OK');
}

// 2) Una linea borrada por el otro movil no reaparece al tocarla.
{
  const base = crearBase(); sembrar(base); base.latencia = 15;
  const A = await abrir(base); const B = await abrir(base);
  await B.setLista('leche', null);
  await A.setLista('leche', { hecho: true }); // A aun la tenia en pantalla
  await esperar(150);
  assert.equal(fila(base, 'leche'), undefined);
  await hasta(() => !('leche' in A.estado.lista));
  console.log('2 · una linea borrada no resucita: OK');
}

// 3) Sumas simultaneas (pasar el menu en los dos moviles a la vez): no se pierde ninguna.
{
  const base = crearBase(); sembrar(base); base.latencia = 15;
  const A = await abrir(base); const B = await abrir(base);
  await Promise.all([A.sumarLista({ pollo: 1 }, { pollo: { r1: 1 } }), B.sumarLista({ pollo: 2 }, { pollo: { r2: 2 } })]);
  await hasta(() => fila(base, 'pollo')?.cantidad === 3);
  assert.deepEqual(fila(base, 'pollo').recetas, { r1: 1, r2: 2 });
  await hasta(() => A.estado.lista.pollo?.cantidad === 3 && B.estado.lista.pollo?.cantidad === 3);
  console.log('3 · sumas simultaneas atomicas: OK');
}

// 4) El cambio se ve al instante en pantalla, antes de que responda la base de datos.
{
  const base = crearBase(); sembrar(base); base.latencia = 80;
  const A = await abrir(base);
  const p = A.setLista('leche', { hecho: true });
  assert.equal(A.estado.lista.leche.hecho, true); // inmediato
  await p;
  assert.equal(fila(base, 'leche').hecho, true);
  console.log('4 · cambio inmediato en pantalla: OK');
}

// 5) Dos toques seguidos con una recarga por medio: la pantalla no «parpadea» hacia atras.
{
  const base = crearBase(); sembrar(base); base.latencia = 40;
  const A = await abrir(base);
  const vistos = [];
  A.alCambiar(() => vistos.push(A.estado.lista.leche?.cantidad));
  const p1 = A.setLista('leche', { cantidad: 3 });
  await esperar(20);
  const p2 = A.setLista('leche', { cantidad: 4 });
  await Promise.all([p1, p2]);
  await esperar(300);
  assert.equal(A.estado.lista.leche.cantidad, 4);
  assert.equal(fila(base, 'leche').cantidad, 4);
  assert.ok(!vistos.includes(2), 'la pantalla volvio a mostrar el valor antiguo: ' + vistos);
  console.log('5 · sin parpadeo con toques seguidos: OK');
}

// 6) Sin conexion: el cambio se queda en pantalla, se anota y se envia al volver la red; en orden.
{
  const base = crearBase(); sembrar(base);
  const A = await abrir(base);
  base.caida = true;
  await A.setLista('leche', { hecho: true });
  await A.setLista('leche', { cantidad: 7 });
  await A.setLista('pan', { cantidad: 1 }); // linea nueva
  assert.equal(A.sync.estado, 'sinConexion');
  assert.equal(A.sync.pendientes, 3);
  assert.equal(A.estado.lista.leche.hecho, true);
  assert.equal(fila(base, 'leche').hecho, false); // la base aun no lo sabe
  await A.refrescar(); // sigue sin red: nada cambia, y la pantalla no se pisa
  assert.equal(A.estado.lista.leche.cantidad, 7);
  base.caida = false;
  await A.refrescar();
  await hasta(() => A.sync.estado === 'ok' && A.sync.pendientes === 0);
  assert.equal(fila(base, 'leche').hecho, true);
  assert.equal(fila(base, 'leche').cantidad, 7);
  assert.ok(fila(base, 'pan'));
  console.log('6 · sin conexion: cola y reenvio en orden: OK');
}

// 7) La base rechaza un cambio (no es un fallo de red): se deshace en pantalla y se avisa.
{
  const base = crearBase(); sembrar(base);
  const A = await abrir(base);
  base.rechazar = true;
  await assert.rejects(A.setLista('leche', { hecho: true }), (err) => err.code === '42501');
  base.rechazar = false;
  await hasta(() => A.estado.lista.leche.hecho === false);
  console.log('7 · cambio rechazado: se deshace: OK');
}

// 8) Un cambio del otro movil llega solo (tiempo real).
{
  const base = crearBase(); sembrar(base);
  const A = await abrir(base); const B = await abrir(base);
  await B.setLista('leche', { hecho: true });
  await hasta(() => A.estado.lista.leche.hecho === true);
  console.log('8 · tiempo real entre moviles: OK');
}

// 9) Recuperar la conexion en tiempo real vuelve a cargar lo que se perdio.
{
  const base = crearBase(); sembrar(base);
  const A = await abrir(base);
  base.t.lista.push({ ingrediente_id: 'pan', cantidad: 2, hecho: false, recetas: {}, tienda_compra: null, precio_pagado: null }); // cambio sin evento
  await A.refrescar(); // lo que hace la app al volver a abrirse
  assert.equal(A.estado.lista.pan.cantidad, 2);
  console.log('9 · recarga al volver a la app: OK');
}

// 10) Varias recargas seguidas se agrupan (no una peticion por evento).
{
  const base = crearBase(); sembrar(base); base.latencia = 10;
  const A = await abrir(base);
  let lecturas = 0;
  const orig = base.cliente.from;
  base.cliente.from = (tabla) => { if (tabla === 'lista') lecturas++; return orig(tabla); };
  await Promise.all(Array.from({ length: 20 }, () => A.recargar()));
  assert.ok(lecturas <= 2, `se hicieron ${lecturas} lecturas de la lista para 20 recargas`);
  console.log('10 · recargas agrupadas: OK');
}

// 11) Marcar dias del menu como pasados solo toca esa columna (no pisa la receta que cambio el otro).
{
  const base = crearBase(); sembrar(base);
  base.t.recetas.push({ id: 'r1', nombre: 'Curry', personas: 2 }, { id: 'r2', nombre: 'Asado', personas: 2 });
  base.t.menu.push({ dia: 0, comida: 'comida', quien: 'ambos', receta_id: 'r1', pasado: false });
  const A = await abrir(base); const B = await abrir(base);
  await B.setMenu(0, 'comida', 'ambos', 'r2');          // B cambia la receta...
  await A.marcarPasado(['0|comida|ambos'], true);        // ...y A (que aun veia r1) marca pasado
  await esperar(100);
  assert.equal(base.t.menu[0].receta_id, 'r2');
  console.log('11 · marcar pasado no pisa la receta: OK');
}

// 12) El boton «Actualizar precios»: llama a la funcion de Supabase, recarga y traduce los errores.
{
  const base = crearBase(); sembrar(base);
  let llamadas = 0;
  base.cliente.functions = { invoke: async (nombre) => { llamadas++; assert.equal(nombre, 'actualizar-precios'); return { data: { total: 3, ok: 3, cambiados: 1, fallos: [], sinTiempo: 0 }, error: null }; } };
  const A = await abrir(base);
  const r = await A.actualizarPrecios();
  assert.equal(llamadas, 1);
  assert.equal(r.cambiados, 1);
  base.cliente.functions = { invoke: async () => ({ data: null, error: { message: 'x', context: { status: 404 } } }) };
  await assert.rejects(() => A.actualizarPrecios(), /Falta la función/);
  base.cliente.functions = { invoke: async () => ({ data: null, error: { message: 'x', context: { status: 401, json: async () => ({ error: 'Inicia sesion para actualizar los precios.' }) } } }) };
  await assert.rejects(() => A.actualizarPrecios(), /Inicia sesion/);
  console.log('12 · actualizar precios: OK');
}

console.log('sync: todas las pruebas OK');
process.exit(0);
