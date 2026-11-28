// Actualiza en Supabase el precio de los productos de BM y Eroski ya elegidos (origen "auto").
// Lo usan dos sitios: `node scraper/run.mjs actualizar` (tarea diaria de GitHub) y la funcion
// «actualizar-precios» de Supabase (boton de la app). No depende de Node ni de Deno: solo de fetch.
import { sleep, PAUSA_MS } from './lib.mjs';

/**
 * sb(ruta, opciones) -> Response de la API REST de Supabase (con la clave de servicio).
 * buscadores: { bm: fn(consulta, max), eroski: fn(consulta, max) }
 * limiteMs: tiempo maximo (se deja de consultar al pasarse; lo que falta se cuenta en `sinTiempo`).
 * Las tiendas se consultan en paralelo entre si, pero cada una con pausa entre peticiones.
 */
export async function actualizarPrecios({ sb, buscadores, pausa = PAUSA_MS, limiteMs = 100000, log = () => {} }) {
  const res = await sb('elecciones?select=*&origen=eq.auto&tienda=in.(bm,eroski)', { headers: { Prefer: '' } });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  const elecciones = await res.json();
  log(`${elecciones.length} productos automaticos que actualizar`);
  // Los ingredientes "al peso" guardan el precio en €/kg; el resto, el precio del envase.
  const rm = await sb('ingredientes?select=id,modo', { headers: { Prefer: '' } });
  const modos = rm.ok ? Object.fromEntries((await rm.json()).map((i) => [i.id, i.modo])) : {};
  const inicio = Date.now();
  const r = { total: elecciones.length, ok: 0, cambiados: 0, fallos: [], sinTiempo: 0 };

  const una = async (e) => {
    const resultados = await buscadores[e.tienda](e.nombre.replace(/\(.*?\)/g, '').trim(), 20);
    const nuevo = resultados.find((x) => x.ext_id === e.ext_id);
    if (!nuevo) throw new Error('producto no encontrado en la busqueda');
    const alPeso = modos[e.ingrediente_id] === 'peso';
    if (alPeso && !(nuevo.unidad === 'kg' && nuevo.precio_unidad != null)) throw new Error('el producto no tiene precio por kilo');
    const precio = alPeso ? nuevo.precio_unidad : nuevo.precio;
    const cambios = { precio, precio_unidad: nuevo.precio_unidad, unidad: nuevo.unidad, actualizado: new Date().toISOString() };
    const r1 = await sb(`elecciones?id=eq.${e.id}`, { method: 'PATCH', body: JSON.stringify(cambios) });
    if (!r1.ok) throw new Error(`Supabase ${r1.status}: ${await r1.text()}`);
    await sb('historial', { method: 'POST', body: JSON.stringify({ ingrediente_id: e.ingrediente_id, tienda: e.tienda, precio, precio_unidad: nuevo.precio_unidad }) });
    r.ok++;
    if (Number(e.precio) !== Number(precio)) r.cambiados++;
  };

  const porTienda = {};
  for (const e of elecciones) (porTienda[e.tienda] ||= []).push(e);
  await Promise.all(Object.values(porTienda).map(async (lista) => {
    for (let i = 0; i < lista.length; i++) {
      if (Date.now() - inicio > limiteMs) { r.sinTiempo += lista.length - i; break; }
      const e = lista[i];
      try {
        await una(e);
      } catch (err) {
        r.fallos.push({ ingrediente_id: e.ingrediente_id, tienda: e.tienda, motivo: String(err.message || err) });
        log(`${e.ingrediente_id} / ${e.tienda}: ${err.message}`);
      }
      await sleep(pausa);
    }
  }));
  log(`Actualizados ${r.ok} de ${r.total}`);
  return r;
}
