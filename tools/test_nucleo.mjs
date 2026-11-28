// Prueba de scraper/nucleo.mjs con una base de datos y unas tiendas simuladas.
import assert from 'node:assert/strict';
import { actualizarPrecios } from '../scraper/nucleo.mjs';

const elecciones = [
  { id: 1, ingrediente_id: 'cherries', tienda: 'bm', nombre: 'Cherries 500 g (Marca)', ext_id: 'b1', precio: 2.5, origen: 'auto' },
  { id: 2, ingrediente_id: 'pescado', tienda: 'eroski', nombre: 'Merluza', ext_id: 'e1', precio: 9, origen: 'auto' },
  { id: 3, ingrediente_id: 'leche', tienda: 'eroski', nombre: 'Leche', ext_id: 'e2', precio: 1, origen: 'auto' },
  { id: 4, ingrediente_id: 'sal', tienda: 'bm', nombre: 'Sal', ext_id: 'b9', precio: 1, origen: 'auto' },
];
const parches = [];
const historial = [];
const sb = async (ruta, op = {}) => {
  const ok = (cuerpo) => ({ ok: true, status: 200, json: async () => cuerpo, text: async () => '' });
  if (ruta.startsWith('elecciones?select')) return ok(elecciones);
  if (ruta.startsWith('ingredientes')) return ok([{ id: 'pescado', modo: 'peso' }, { id: 'cherries', modo: 'unidad' }]);
  if (ruta.startsWith('elecciones?id=')) { parches.push([ruta, JSON.parse(op.body)]); return ok([]); }
  if (ruta === 'historial') { historial.push(JSON.parse(op.body)); return ok([]); }
  throw new Error(ruta);
};
const buscadores = {
  bm: async (q) => (q.startsWith('Cherries') ? [{ ext_id: 'b1', precio: 2.8, precio_unidad: 5.6, unidad: 'kg' }] : []),
  eroski: async (q) => (q === 'Merluza' ? [{ ext_id: 'e1', precio: 4.5, precio_unidad: 9.9, unidad: 'kg' }] : [{ ext_id: 'e2', precio: 1.1, precio_unidad: null, unidad: null }]),
};
const r = await actualizarPrecios({ sb, buscadores, pausa: 0 });
assert.equal(r.total, 4);
assert.equal(r.ok, 3);
assert.equal(r.cambiados, 3);
assert.equal(r.fallos.length, 1);
assert.equal(r.fallos[0].ingrediente_id, 'sal');
assert.equal(parches.find(([ruta]) => ruta.endsWith('.2'))[1].precio, 9.9, 'al peso usa el precio por kilo');
assert.equal(parches.find(([ruta]) => ruta.endsWith('.3'))[1].precio, 1.1);
assert.equal(historial.length, 3);
// Tiempo agotado: lo que falta se cuenta aparte.
const r2 = await actualizarPrecios({ sb, buscadores, pausa: 0, limiteMs: -1 });
assert.equal(r2.sinTiempo, 4);
assert.equal(r2.ok, 0);
console.log('nucleo.mjs: todas las pruebas OK');
