// Logica del comparador (sin dependencias del navegador, para poder probarla en Node).

export const TIENDAS = [
  { id: 'eroski', nombre: 'Eroski' },
  { id: 'bm', nombre: 'BM' },
  { id: 'dia', nombre: 'Dia' },
  { id: 'carrefour', nombre: 'Carrefour' },
  { id: 'halal', nombre: 'Halal' }, // carnicería cercana: solo para los ingredientes marcados como carne
];

export const nombreTienda = (id) => TIENDAS.find((t) => t.id === id)?.nombre ?? id;

/**
 * Tiendas donde se puede comprar un ingrediente, de entre las activas.
 * La carne no se compra en Dia (no tiene carnicería): allí va Halal, en el mismo sitio de la lista.
 * El resto de ingredientes nunca usa Halal.
 */
export function tiendasDe(ing, activas) {
  if (ing?.carne) return activas.filter((t) => t !== 'dia');
  return activas.filter((t) => t !== 'halal');
}

const opciones = (ing, elecciones, activas) =>
  activas
    .map((t) => ({ t, e: elecciones[`${ing}|${t}`] }))
    .filter((o) => o.e && o.e.precio != null);

// Si todas las opciones traen precio por kg/litro con la misma unidad, se comparan por eso
// (asi un envase grande y uno pequeño son comparables). Si no, se compara el precio del envase.
function clave(ops) {
  const porUnidad = ops.every((o) => o.e.precio_unidad != null && o.e.unidad === ops[0].e.unidad);
  return (o) => (porUnidad ? o.e.precio_unidad : o.e.precio);
}

const mejor = (ops) => {
  const k = clave(ops);
  return ops.reduce((a, b) => (k(b) < k(a) ? b : a));
};

/**
 * Reparte los ingredientes entre tiendas segun el precio.
 * items: [{id, cantidad, carne?}] · elecciones: {'ingrediente|tienda': {...}} · tiendas: ids activos
 * ahorroMin: si una tienda ahorra menos de esto (en €) respecto a la siguiente mejor opcion,
 * se descarta y sus productos pasan a otras tiendas (no compensa el viaje).
 */
export function asignar(items, elecciones, tiendas, ahorroMin = 0) {
  let activas = [...tiendas];

  const calcular = (act) => {
    const por = {};
    const sin = [];
    for (const it of items) {
      const ops = opciones(it.id, elecciones, tiendasDe(it, act));
      if (!ops.length) {
        sin.push(it);
        continue;
      }
      const m = mejor(ops);
      const alternativas = ops.filter((o) => o.t !== m.t).map((o) => o.e.precio * it.cantidad);
      (por[m.t] ||= []).push({
        ...it,
        t: m.t,
        e: m.e,
        coste: m.e.precio * it.cantidad,
        alternativa: alternativas.length ? Math.min(...alternativas) : Infinity,
      });
    }
    return { por, sin };
  };

  let r = calcular(activas);
  while (ahorroMin > 0 && activas.length > 1) {
    let peor = null;
    let peorAhorro = Infinity;
    for (const [t, lista] of Object.entries(r.por)) {
      // Nunca negativo: si se eligio por precio por kg, el envase puede costar mas y aun asi compensar.
      const ahorro = lista.reduce((s, x) => s + Math.max(0, x.alternativa - x.coste), 0);
      if (ahorro < ahorroMin && ahorro < peorAhorro) {
        peor = t;
        peorAhorro = ahorro;
      }
    }
    if (!peor) break;
    activas = activas.filter((t) => t !== peor);
    r = calcular(activas);
  }

  const porTienda = Object.entries(r.por)
    .map(([t, lista]) => ({ t, items: lista, total: lista.reduce((s, x) => s + x.coste, 0) }))
    .sort((a, b) => b.total - a.total);
  const total = porTienda.reduce((s, x) => s + x.total, 0);

  // Mejor tienda unica que pueda surtir toda la lista, para medir cuanto se ahorra repartiendo.
  let unica = null;
  for (const t of tiendas) {
    // Una tienda sirve para toda la lista solo si todos los ingredientes se pueden comprar en ella.
    const costes = items.map((it) => (tiendasDe(it, [t]).length ? elecciones[`${it.id}|${t}`]?.precio : null));
    if (items.length && costes.every((c) => c != null)) {
      const suma = costes.reduce((s, c, i) => s + c * items[i].cantidad, 0);
      if (!unica || suma < unica.total) unica = { t, total: suma };
    }
  }
  return { porTienda, sinPrecio: r.sin, total, unica };
}

/**
 * Como asignar(), pero respetando las lineas "fijadas a mano": las que tienen tienda_compra
 * (y, opcionalmente, precio_pagado = precio por unidad o por kg) van a esa tienda y a ese precio.
 * Ademas devuelve `base` (reparto del resto, solo con las lineas libres) y `sinMin` (el mismo
 * reparto sin ahorro minimo) para poder explicar que tiendas se han evitado.
 */
export function repartirLista(items, elecciones, tiendas, ahorroMin = 0, ahora = new Date().toISOString()) {
  const fijos = items.filter((i) => i.tienda_compra);
  const libres = items.filter((i) => !i.tienda_compra);
  const base = asignar(libres, elecciones, tiendas, ahorroMin);
  const sinMin = ahorroMin > 0 ? asignar(libres, elecciones, tiendas, 0) : base;
  const porTienda = base.porTienda.map((p) => ({ ...p, items: [...p.items] }));
  const sinPrecio = [...base.sinPrecio];
  let total = base.total;
  for (const x of fijos) {
    const e0 = elecciones[`${x.id}|${x.tienda_compra}`];
    const precio = x.precio_pagado ?? e0?.precio ?? null;
    if (precio == null) {
      sinPrecio.push(x);
      continue;
    }
    const coste = precio * x.cantidad;
    let g = porTienda.find((p) => p.t === x.tienda_compra);
    if (!g) porTienda.push((g = { t: x.tienda_compra, items: [], total: 0 }));
    g.items.push({ ...x, t: x.tienda_compra, e: { ...(e0 || {}), precio, origen: 'manual', actualizado: ahora, ...(x.precio_pagado != null ? { precio_lista: undefined, vale_pct: null } : {}) }, coste, fijo: true });
    g.total += coste;
    total += coste;
  }
  porTienda.sort((a, b) => b.total - a.total);
  const evitadas = sinMin.porTienda.map((p) => p.t).filter((t) => !base.porTienda.some((p) => p.t === t));
  return { porTienda, sinPrecio, total, unica: base.unica, base, sinMin, evitadas, extraPorMin: base.total - sinMin.total };
}

/**
 * Cuanto cuesta una receta (sus ingredientes y cantidades tal como están escritas).
 * items: [{id, cantidad, carne?}] · activas: ids de tiendas activas · ahorroMin: como en asignar().
 * - porTienda: una entrada por cadena (la carne usa Halal en el sitio de Dia, como en la tabla de precios):
 *   total de lo que tiene precio y cuántos ingredientes no lo tienen en esa tienda (faltan).
 * - repartido: lo que cuesta repartiendo entre tiendas con la misma lógica que la lista.
 */
export function costeReceta(items, elecciones, activas, ahorroMin = 0) {
  const porTienda = activas.filter((t) => t !== 'halal').map((slot) => {
    let total = 0;
    let faltan = 0;
    for (const it of items) {
      const t = it.carne && slot === 'dia' ? 'halal' : slot;
      const precio = tiendasDe(it, activas).includes(t) ? elecciones[`${it.id}|${t}`]?.precio : null;
      if (precio == null) faltan++;
      else total += precio * it.cantidad;
    }
    return { t: slot, total, faltan };
  });
  const r = asignar(items, elecciones, activas, ahorroMin);
  return { porTienda, repartido: { total: r.total, faltan: r.sinPrecio.length } };
}

/**
 * Cuanto de una receta hay que comprar para un hueco del menú.
 * La cantidad escrita en la receta es para `personas` (1 o 2). Si comen los dos juntos ('ambos') hacen
 * falta 2 raciones; si cada uno come la suya ('p1' / 'p2'), 1 ración.
 * Receta para 2: juntos ×1, separados ×0,5. Receta para 1: juntos ×2, separados ×1.
 */
export const factorMenu = (personas, quien) => (quien === 'ambos' ? 2 : 1) / (Number(personas) === 1 ? 1 : 2);

/**
 * Suma los ingredientes de varias recetas.
 * partes: [{ receta_id, factor }] · recetas: { id: { ingredientes: [{ingrediente_id, cantidad}] } }
 * ingredientes: [{ id, modo }] → { ingrediente_id: cantidad }
 * Los productos por unidades se redondean hacia arriba (no se compra media lata); los de peso, a gramos.
 */
export function sumarRecetas(partes, recetas, ingredientes) {
  const modo = Object.fromEntries(ingredientes.map((i) => [i.id, i.modo]));
  const total = {};
  for (const { receta_id, factor } of partes) {
    for (const x of recetas[receta_id]?.ingredientes || []) {
      total[x.ingrediente_id] = (total[x.ingrediente_id] || 0) + Number(x.cantidad) * factor;
    }
  }
  for (const [id, n] of Object.entries(total)) {
    total[id] = modo[id] === 'peso' ? Math.round(n * 1000) / 1000 : Math.ceil(n - 1e-9);
  }
  return total;
}

const r3 = (n) => Math.round(n * 1000) / 1000;

/**
 * De donde viene cada linea de la lista: { receta_id: cantidad que aporta esa receta }.
 * (Las versiones 1.3.x guardaban solo una lista de ids: se leen como cantidad desconocida, null.)
 */
export function normalizarOrigen(v) {
  if (Array.isArray(v)) return Object.fromEntries(v.map((id) => [id, null]));
  return v && typeof v === 'object' ? { ...v } : {};
}

/**
 * Cuanto aporta cada receta a cada ingrediente: { ingrediente_id: { receta_id: cantidad } }.
 * partes: [{ receta_id, factor }] · recetas: { id: { ingredientes: [{ingrediente_id, cantidad}] } }
 */
export function aportesRecetas(partes, recetas) {
  const por = {};
  for (const { receta_id, factor } of partes) {
    for (const x of recetas[receta_id]?.ingredientes || []) {
      const o = (por[x.ingrediente_id] ||= {});
      o[receta_id] = r3((o[receta_id] || 0) + Number(x.cantidad) * factor);
    }
  }
  return por;
}

// Suma dos origenes (lo que ya habia en la linea y lo nuevo que se pasa).
export function sumarOrigenes(a, b) {
  const r = normalizarOrigen(a);
  for (const [id, n] of Object.entries(normalizarOrigen(b))) {
    r[id] = r[id] == null || n == null ? (n ?? r[id] ?? null) : r3(r[id] + n);
  }
  return r;
}

/**
 * Quita de la lista lo que viene de recetas.
 * lista: { ingrediente_id: { cantidad, recetas } } · modos: { ingrediente_id: 'peso' | 'unidad' }
 * quitar: Set de receta_id, o null para quitar todas las recetas (se quedan las lineas añadidas a mano).
 * Devuelve { borrar: [ids], poner: { id: { cantidad, recetas } } }.
 * Si una linea tenia cantidad extra puesta a mano, esa cantidad se conserva; si quedan otras recetas,
 * la linea se queda con lo que aportan ellas.
 */
export function quitarOrigen(lista, modos, quitar = null) {
  const borrar = [];
  const poner = {};
  for (const [id, v] of Object.entries(lista)) {
    const origen = normalizarOrigen(v.recetas);
    const claves = Object.keys(origen);
    const fuera = claves.filter((r) => !quitar || quitar.has(r));
    if (!fuera.length) continue;
    const quedan = Object.fromEntries(claves.filter((r) => !fuera.includes(r)).map((r) => [r, origen[r]]));
    const redondear = (n) => (modos[id] === 'peso' ? r3(n) : Math.ceil(n - 1e-9));
    let cantidad;
    if (fuera.some((r) => origen[r] == null) || Object.values(quedan).some((n) => n == null)) {
      // Sin saber cuanto aportaba cada receta: si no queda ninguna, la linea entera era de ellas.
      cantidad = Object.keys(quedan).length ? Number(v.cantidad) : 0;
    } else {
      const total = Object.values(origen).reduce((s, n) => s + n, 0);
      const resto = Object.values(quedan).reduce((s, n) => s + n, 0);
      const extra = Math.max(0, Number(v.cantidad) - redondear(total));
      cantidad = r3((resto > 0 ? redondear(resto) : 0) + extra);
    }
    if (cantidad > 0) poner[id] = { cantidad, recetas: quedan };
    else borrar.push(id);
  }
  return { borrar, poner };
}

/**
 * Quita de la lista solo una parte de lo que aporta una receta (p. ej. el de un dia del menu).
 * aportes: { ingrediente_id: { receta_id: cantidad a restar } } (como devuelve aportesRecetas).
 * Igual que quitarOrigen: lo puesto a mano se conserva y la linea se borra si no queda nada.
 * Devuelve { borrar: [ids], poner: { id: { cantidad, recetas } } }.
 */
export function quitarParte(lista, modos, aportes) {
  const borrar = [];
  const poner = {};
  for (const [id, restar] of Object.entries(aportes)) {
    const v = lista[id];
    if (!v) continue;
    const origen = normalizarOrigen(v.recetas);
    const redondear = (n) => (modos[id] === 'peso' ? r3(n) : Math.ceil(n - 1e-9));
    const conocido = Object.values(origen).every((n) => n != null);
    const total = Object.values(origen).reduce((s, n) => s + (n || 0), 0);
    const quedan = { ...origen };
    let quitado = 0;
    for (const [r, n] of Object.entries(restar)) {
      if (!(r in quedan)) continue; // esa receta no aporta a esta linea: no se toca
      const antes = quedan[r];
      const despues = antes == null ? null : r3(antes - n);
      quitado += antes == null ? n : Math.min(n, antes);
      if (despues != null && despues <= 0.0005) delete quedan[r];
      else quedan[r] = despues;
    }
    if (!quitado) continue;
    let cantidad;
    if (conocido) {
      const resto = Object.values(quedan).reduce((s, n) => s + n, 0);
      const extra = Math.max(0, Number(v.cantidad) - redondear(total));
      cantidad = r3((resto > 0 ? redondear(resto) : 0) + extra);
    } else {
      cantidad = r3(Math.max(0, Number(v.cantidad) - quitado));
    }
    if (cantidad > 0) poner[id] = { cantidad, recetas: quedan };
    else borrar.push(id);
  }
  return { borrar, poner };
}

export function diasDesde(iso, ahora = Date.now()) {
  if (!iso) return null;
  return Math.floor((ahora - new Date(iso).getTime()) / 86400000);
}

export const esAntiguo = (e, maxDias) => !e || e.precio == null || e.actualizado == null || diasDesde(e.actualizado) > maxDias;

// ---------------------------------------------------------------------------------------------
// Vales (p. ej. Eroski: «15 % en pescadería» que se abona en la tarjeta). Son por producto y tienda,
// de un solo uso, y opcionalmente caducan. Se guardan en la eleccion como vale_pct / vale_hasta.
// ---------------------------------------------------------------------------------------------
export const hoyISO = (ahora = new Date()) => {
  const d = new Date(ahora);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ¿Tiene la eleccion un vale que se pueda usar hoy? (porcentaje valido y sin caducar)
export function valeActivo(e, hoy = hoyISO()) {
  const p = Number(e?.vale_pct);
  if (!(p > 0 && p <= 100)) return false;
  return !e.vale_hasta || String(e.vale_hasta).slice(0, 10) >= hoy;
}

/**
 * Devuelve las elecciones con el vale ya descontado del precio (precio_lista guarda el de estanteria).
 * Asi asignar(), repartirLista() y costeReceta() comparan con el precio real sin saber nada de vales.
 */
export function conVales(elecciones, hoy = hoyISO()) {
  const out = {};
  for (const [k, e] of Object.entries(elecciones)) {
    out[k] = valeActivo(e, hoy) && e.precio != null
      ? { ...e, precio_lista: e.precio, precio: Math.round(e.precio * (1 - Number(e.vale_pct) / 100) * 10000) / 10000 }
      : e;
  }
  return out;
}

// Lo que se te abona en la tarjeta de cada tienda: suma de los vales de las compras menos lo ya gastado.
// usados: {tienda: euros}. Devuelve {tienda: saldo} (solo tiendas con movimiento).
export function saldoTarjetas(compras, usados = {}) {
  const s = {};
  for (const c of compras || []) for (const l of c.lineas || []) if (l.tienda && Number(l.vale) > 0) s[l.tienda] = (s[l.tienda] || 0) + Number(l.vale);
  for (const [t, v] of Object.entries(usados || {})) if (Number(v)) s[t] = (s[t] || 0) - Number(v);
  for (const t of Object.keys(s)) s[t] = Math.round(s[t] * 100) / 100;
  return s;
}
