// Almacenamiento: modo local (localStorage, para probar) o Supabase (compartido entre moviles).
import { TIENDAS, sumarOrigenes, normalizarOrigen } from './compare.js';

const AJUSTES_INICIALES = {
  tiendas: TIENDAS.map((t) => t.id),
  ahorroMin: 1.5,
  diasCaducidad: 7,
  contarVales: true, // la comparativa descuenta los vales activos
  saldoUsado: {}, // euros ya gastados de la tarjeta de cada tienda
  nombres: ['Persona 1', 'Persona 2'], // quienes comparten la compra (menús por persona)
};

const ahora = () => new Date().toISOString();

// 'Pechuga de Pollo' -> 'pechuga-de-pollo'
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
const idLibre = (base, usados) => {
  let id = base;
  for (let n = 2; usados.has(id); n++) id = `${base}-${n}`;
  return id;
};

// Datos de un ingrediente nuevo (o null si ya existe uno con ese nombre: se devuelve su id).
function prepararIngrediente(e, nombre, modo, carne = false) {
  const limpio = String(nombre).trim().replace(/\s+/g, ' ');
  if (!limpio) throw new Error('Falta el nombre del ingrediente.');
  const igual = e.ingredientes.find((i) => i.nombre.toLowerCase() === limpio.toLowerCase());
  if (igual) return { existente: igual.id };
  const id = idLibre(slug(limpio), new Set(e.ingredientes.map((i) => i.id)));
  return { fila: { id, nombre: limpio, consulta: limpio, modo: modo === 'peso' ? 'peso' : 'unidad', carne: Boolean(carne) } };
}

// Suma cantidades a la lista: { ingrediente_id: cantidad } -> filas nuevas de la lista.
function filasSumadas(e, cantidades, origenes = {}) {
  return Object.entries(cantidades)
    .filter(([id, n]) => n > 0 && e.ingredientes.some((i) => i.id === id))
    .map(([id, n]) => ({
      ingrediente_id: id,
      cantidad: Math.round(((Number(e.lista[id]?.cantidad) || 0) + n) * 1000) / 1000,
      hecho: false,
      recetas: sumarOrigenes(e.lista[id]?.recetas, origenes[id]), // { receta: cantidad que aporta } (etiqueta en la lista)
    }));
}

// Fecha y lineas nuevas de una compra editada; el total sale siempre de sumar las lineas.
function datosCompra(c, { fecha, lineas }) {
  const nuevas = lineas || c.lineas;
  const total = Math.round(nuevas.reduce((s, x) => s + (Number(x.coste) || 0), 0) * 100) / 100;
  return { fecha: fecha || c.fecha, lineas: nuevas, total };
}

// Si todo lo que habia en un hueco del menu ya estaba pasado a la lista (para conservarlo al cambiar juntos/separados).
function huecoPasado(e, dia, comida) {
  const claves = ['ambos', 'p1', 'p2'].map((q) => `${dia}|${comida}|${q}`).filter((k) => e.menu[k]);
  return claves.length > 0 && claves.every((k) => e.pasado[k]);
}

// Error de red (sin conexion o sin cobertura), no un error de la base de datos.
const esRed = (err) => !err?.code && /fetch|network|load failed|conexi|timeout/i.test(String(err?.message || err));

async function cargarJson(url) {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

// Copias antiguas guardaban el menú como 'dia|comida': pasan a 'dia|comida|ambos'.
function normalizarMenu(menu) {
  return Object.fromEntries(Object.entries(menu || {}).map(([k, v]) => [k.split('|').length === 2 ? `${k}|ambos` : k, v]));
}

// Filas del menú de un hueco al cambiar entre juntos y separados. Si la receta es la misma
// para los dos se conserva, para que la compra salga igual.
function huecoCambiado(menu, dia, comida, separado) {
  const k = (q) => `${dia}|${comida}|${q}`;
  if (separado) {
    const r = menu[k('ambos')] ?? null;
    return { p1: r, p2: r };
  }
  const a = menu[k('p1')] ?? null;
  const b = menu[k('p2')] ?? null;
  return { ambos: a && a === b ? a : null };
}

function crearBase(modo) {
  const oyentes = [];
  const store = {
    modo,
    // recetas: { id: { id, nombre, ingredientes: [{ ingrediente_id, cantidad }] } }
    // menu: { 'dia|comida|quien': receta_id | null }  (dia 0 = lunes ... 6 = domingo; comida: desayuno|comida|cena;
    //   quien: 'ambos' = una receta para los dos, 'p1' / 'p2' = cada persona la suya. Si un hueco tiene p1/p2 es "separado".)
    estado: { ingredientes: [], elecciones: {}, lista: {}, ajustes: { ...AJUSTES_INICIALES }, candidatos: null, recetas: {}, menu: {}, compras: [], pasado: {} }, // pasado: { 'dia|comida|quien': true } = ya pasado a la lista
    faltanTablas: false,
    faltanCompras: false, // sin tabla `compras` en Supabase (falta ejecutar schema.sql)
    necesitaLogin: false,
    alCambiar: (f) => oyentes.push(f),
    avisar: () => oyentes.forEach((f) => f()),
  };
  return store;
}

// ---------------------------------------------------------------- modo local
const CLAVE = 'super-v1';

export async function crearStoreLocal() {
  const s = crearBase('local');
  const e = s.estado;
  e.candidatos = await cargarJson('../data/candidatos.json');

  let guardado = null;
  try {
    guardado = JSON.parse(localStorage.getItem(CLAVE));
  } catch {
    /* sin almacenamiento: se trabaja en memoria */
  }
  if (guardado) {
    Object.assign(e, { ingredientes: guardado.ingredientes, elecciones: guardado.elecciones, lista: guardado.lista });
    e.recetas = guardado.recetas || {};
    e.menu = normalizarMenu(guardado.menu);
    e.compras = guardado.compras || [];
    e.pasado = guardado.pasado || {};
    e.ajustes = { ...AJUSTES_INICIALES, ...guardado.ajustes };
  } else {
    const ings = (await cargarJson('../data/ingredients.json')) || [];
    e.ingredientes = ings.map(({ id, nombre, consulta, modo, carne }) => ({ id, nombre, consulta, modo: modo || 'unidad', carne: Boolean(carne) }));
    for (const ing of ings) {
      for (const [t, precio] of Object.entries(ing.precios_excel || {})) {
        if (precio == null) continue;
        e.elecciones[`${ing.id}|${t}`] = {
          ingrediente_id: ing.id, tienda: t, nombre: null, ext_id: null, url: null,
          precio, precio_unidad: null, unidad: null, actualizado: null, origen: 'excel',
        };
      }
    }
  }

  // Copias guardadas antes de existir el modo "al peso": se rellena desde el archivo de datos.
  if (e.ingredientes.some((i) => !i.modo)) {
    const base = (await cargarJson('../data/ingredients.json')) || [];
    const modos = Object.fromEntries(base.map((i) => [i.id, i.modo]));
    e.ingredientes.forEach((i) => { i.modo = i.modo || modos[i.id] || 'unidad'; });
  }

  const guardar = () => {
    try {
      const { ingredientes, elecciones, lista, ajustes, recetas, menu, compras, pasado } = e;
      localStorage.setItem(CLAVE, JSON.stringify({ ingredientes, elecciones, lista, ajustes, recetas, menu, compras, pasado }));
    } catch {
      /* ignorar */
    }
    s.avisar();
  };

  s.setEleccion = async (ing, tienda, cambios) => {
    const k = `${ing}|${tienda}`;
    e.elecciones[k] = { ingrediente_id: ing, tienda, nombre: null, ext_id: null, url: null, precio: null,
      precio_unidad: null, unidad: null, origen: 'manual', ...e.elecciones[k], ...cambios, actualizado: ahora() };
    guardar();
  };
  // Vale de un producto en una tienda: pct (0-100) y hasta (AAAA-MM-DD o null). pct null lo quita. No toca la fecha del precio.
  s.setVale = async (ing, tienda, pct, hasta = null) => {
    const f = e.elecciones[`${ing}|${tienda}`];
    if (!f) throw new Error('Primero hace falta un precio de ese producto en esa tienda.');
    f.vale_pct = pct || null;
    f.vale_hasta = pct ? hasta || null : null;
    guardar();
  };
  s.setLista = async (ing, cambios) => {
    if (cambios === null) delete e.lista[ing];
    else e.lista[ing] = { cantidad: 1, hecho: false, ...e.lista[ing], ...cambios };
    guardar();
  };
  s.setAjuste = async (clave, valor) => {
    e.ajustes[clave] = valor;
    guardar();
  };
  s.setIngrediente = async (id, cambios) => {
    const ing = e.ingredientes.find((i) => i.id === id);
    if (ing) Object.assign(ing, cambios);
    guardar();
  };
  s.crearIngrediente = async (nombre, modo, carne) => {
    const { existente, fila } = prepararIngrediente(e, nombre, modo, carne);
    if (existente) return existente;
    e.ingredientes.push(fila);
    guardar();
    return fila.id;
  };
  s.sumarLista = async (cantidades, origenes = {}) => {
    for (const f of filasSumadas(e, cantidades, origenes)) e.lista[f.ingrediente_id] = { ...e.lista[f.ingrediente_id], cantidad: f.cantidad, hecho: false, recetas: f.recetas };
    guardar();
  };
  // Cambios de golpe en la lista: borrar lineas y cambiar otras ({ id: { cantidad, recetas } }).
  s.cambiarLista = async ({ borrar = [], poner = {} }) => {
    for (const id of borrar) delete e.lista[id];
    for (const [id, c] of Object.entries(poner)) if (e.lista[id]) Object.assign(e.lista[id], c);
    guardar();
  };
  s.marcarPasado = async (claves, valor = true) => {
    for (const k of claves) {
      if (valor) e.pasado[k] = true;
      else delete e.pasado[k];
    }
    guardar();
  };
  s.guardarReceta = async ({ id, nombre, personas, ingredientes }) => {
    const rid = id || idLibre(slug(nombre), new Set(Object.keys(e.recetas)));
    e.recetas[rid] = { id: rid, nombre, personas: Number(personas) === 1 ? 1 : 2, ingredientes };
    guardar();
    return rid;
  };
  s.borrarReceta = async (id) => {
    delete e.recetas[id];
    for (const [k, v] of Object.entries(e.menu)) {
      if (v !== id) continue;
      delete e.pasado[k];
      if (k.endsWith('|ambos')) delete e.menu[k];
      else e.menu[k] = null; // el hueco separado sigue, sin receta
    }
    guardar();
  };
  s.setMenu = async (dia, comida, quien, recetaId) => {
    const k = `${dia}|${comida}|${quien}`;
    if (recetaId || quien !== 'ambos') e.menu[k] = recetaId || null;
    else delete e.menu[k];
    delete e.pasado[k]; // otra receta: vuelve a quedar pendiente de pasar
    guardar();
  };
  s.setModoComida = async (dia, comida, separado) => {
    const nuevo = huecoCambiado(e.menu, dia, comida, separado);
    const estabaPasado = huecoPasado(e, dia, comida);
    for (const q of ['ambos', 'p1', 'p2']) { delete e.menu[`${dia}|${comida}|${q}`]; delete e.pasado[`${dia}|${comida}|${q}`]; }
    for (const [q, r] of Object.entries(nuevo)) {
      if (!(separado || r)) continue;
      e.menu[`${dia}|${comida}|${q}`] = r;
      if (r && estabaPasado) e.pasado[`${dia}|${comida}|${q}`] = true;
    }
    guardar();
  };
  s.vaciarMenu = async () => {
    e.menu = {};
    e.pasado = {};
    guardar();
  };
  s.vaciarLista = async () => {
    e.lista = {};
    guardar();
  };
  s.finalizarCompra = async ({ fecha, total, lineas }, ids) => {
    e.compras.push({ id: `c${Date.now().toString(36)}`, fecha: fecha || ahora(), total, lineas });
    for (const id of ids) delete e.lista[id];
    // Los vales son de un solo uso: los que se han gastado en esta compra se quitan.
    for (const l of lineas) {
      const f = l.vale > 0 && e.elecciones[`${l.ingrediente_id}|${l.tienda}`];
      if (f) { f.vale_pct = null; f.vale_hasta = null; }
    }
    guardar();
  };
  s.borrarCompra = async (id) => {
    e.compras = e.compras.filter((c) => c.id !== id);
    guardar();
  };
  // Cambia la fecha y/o las lineas de una compra; el total siempre es la suma de las lineas.
  s.editarCompra = async (id, { fecha, lineas }) => {
    const c = e.compras.find((x) => x.id === id);
    if (!c) throw new Error('No se encuentra la compra.');
    Object.assign(c, datosCompra(c, { fecha, lineas }));
    guardar();
  };
  s.exportar = () => JSON.stringify({ ...e, candidatos: undefined }, null, 1);
  s.importar = (texto) => {
    const d = JSON.parse(texto);
    Object.assign(e, { ingredientes: d.ingredientes, elecciones: d.elecciones, lista: d.lista, recetas: d.recetas || {}, menu: normalizarMenu(d.menu), compras: d.compras || [], pasado: d.pasado || {} });
    e.ajustes = { ...AJUSTES_INICIALES, ...d.ajustes };
    guardar();
  };
  s.reiniciar = () => {
    try {
      localStorage.removeItem(CLAVE);
    } catch {
      /* ignorar */
    }
    location.reload();
  };
  return s;
}

// ------------------------------------------------------------------ Supabase
// OJO: esta parte no se ha podido probar contra un proyecto real. Ver README.
export async function crearStoreSupabase(config, opciones = {}) {
  let sb = opciones.cliente; // (las pruebas pasan un cliente simulado)
  if (!sb) {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
    sb = createClient(config.supabaseUrl, config.supabaseAnonKey);
  }
  const s = crearBase('supabase');
  const e = s.estado;
  e.candidatos = await cargarJson('../data/candidatos.json');

  s.enviarEnlace = async (email) => {
    // Siempre la carpeta de la app (p. ej. http://localhost:8000/app/), sin index.html, ?consultas ni #hash,
    // para que coincida exactamente con la lista de "Redirect URLs" de Supabase.
    const destino = new URL('./', location.href).href;
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: destino } });
    if (error) throw error;
  };
  // Entrada con correo y contraseña: no envia ningun email (el envio de Supabase esta muy limitado).
  s.entrar = async (email, password) => {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
  };
  s.salir = async () => {
    await sb.auth.signOut();
    location.reload();
  };

  // ---- Sincronizacion entre moviles
  // Los cambios de la lista se ven al instante en pantalla y se envian en segundo plano, solo con lo que cambia
  // (no la fila entera: asi dos moviles no se pisan). Sin conexion se guardan en una cola y se reenvian al volver.
  s.sync = { estado: 'ok', pendientes: 0, ultima: null }; // estado: 'ok' | 'sinConexion'
  const cola = [];     // cambios de la lista aun sin enviar, en orden
  let escrituras = 0;  // cambios en vuelo: mientras los haya no se sustituye la pantalla por una recarga que puede ser vieja
  let vaciando = null;
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const marcarRed = (ok) => {
    const estado = ok ? 'ok' : 'sinConexion';
    const cambia = s.sync.estado !== estado || s.sync.pendientes !== cola.length;
    s.sync.estado = estado;
    s.sync.pendientes = cola.length;
    if (ok) s.sync.ultima = ahora();
    if (cambia) s.avisar();
  };

  const traer = async () => {
    const [ing, ele, lis, aju, rec, rin, men, com] = await Promise.all([
      sb.from('ingredientes').select('*').order('nombre'),
      sb.from('elecciones').select('*'),
      sb.from('lista').select('*'),
      sb.from('ajustes').select('*'),
      sb.from('recetas').select('*'),
      sb.from('receta_ingredientes').select('*'),
      sb.from('menu').select('*'),
      sb.from('compras').select('*').order('fecha', { ascending: false }),
    ]);
    for (const r of [ing, ele, lis, aju]) if (r.error) throw r.error;
    return { ing, ele, lis, aju, rec, rin, men, com };
  };

  // Se aplica todo de golpe (sin estados a medias) una vez descargado.
  const aplicar = ({ ing, ele, lis, aju, rec, rin, men, com }) => {
    e.ingredientes = ing.data;
    e.elecciones = Object.fromEntries(ele.data.map((x) => [`${x.ingrediente_id}|${x.tienda}`, x]));
    e.lista = Object.fromEntries(lis.data.map((x) => [x.ingrediente_id, {
      cantidad: x.cantidad, hecho: x.hecho,
      // Solo si la base ya tiene esas columnas (si no, no se mandan al guardar y la lista sigue funcionando).
      ...('tienda_compra' in x ? { tienda_compra: x.tienda_compra ?? null } : {}),
      ...('precio_pagado' in x ? { precio_pagado: x.precio_pagado == null ? null : Number(x.precio_pagado) } : {}),
      ...('recetas' in x ? { recetas: x.recetas ?? {} } : {}),
    }]));
    e.ajustes = { ...AJUSTES_INICIALES, ...Object.fromEntries(aju.data.map((x) => [x.clave, x.valor])) };

    // Recetas y menu: si sus tablas aun no existen (falta ejecutar schema.sql), el resto sigue funcionando.
    s.faltanTablas = Boolean(rec.error || rin.error || men.error);
    if (s.faltanTablas) {
      e.recetas = {};
      e.menu = {};
    } else {
      e.recetas = Object.fromEntries(rec.data.map((r) => [r.id, { id: r.id, nombre: r.nombre, personas: Number(r.personas) === 1 ? 1 : 2, ingredientes: [] }]));
      for (const x of rin.data) e.recetas[x.receta_id]?.ingredientes.push({ ingrediente_id: x.ingrediente_id, cantidad: Number(x.cantidad) });
      e.menu = Object.fromEntries(men.data.map((x) => [`${x.dia}|${x.comida}|${x.quien || 'ambos'}`, x.receta_id ?? null]));
      e.pasado = Object.fromEntries(men.data.filter((x) => x.pasado && x.receta_id).map((x) => [`${x.dia}|${x.comida}|${x.quien || 'ambos'}`, true]));
    }
    // Compras terminadas: si la tabla aun no existe, el resto sigue funcionando.
    s.faltanCompras = Boolean(com.error);
    e.compras = com.error ? [] : com.data.map((c) => ({ id: c.id, fecha: c.fecha, total: Number(c.total), lineas: c.lineas || [] }));
  };

  // Recargas ordenadas: si ya hay una en marcha, se pide otra al terminar (nunca dos a la vez, y una
  // respuesta antigua no puede pisar a una nueva). Los errores de red no se lanzan: se anotan en s.sync.
  let cargando = null;
  let otraVez = false;
  const recargar = (opts = {}) => {
    if (cargando) {
      otraVez = true;
      return cargando;
    }
    cargando = (async () => {
      try {
        do {
          otraVez = false;
          let x;
          try {
            x = await traer();
          } catch (err) {
            if (opts.lanzar) throw err;
            if (esRed(err)) marcarRed(false);
            return;
          }
          if (cola.length) { vaciarCola(); return; }          // hay cambios sin enviar: primero esos
          if (escrituras > 0) { otraVez = true; await esperar(120); continue; } // cambios en vuelo: no pisarlos
          aplicar(x);
          marcarRed(true);
          s.avisar();
        } while (otraVez);
      } finally {
        cargando = null;
      }
    })();
    return cargando;
  };
  s.recargar = recargar;

  const ejecutar = async (fn) => {
    try {
      const r = await fn();
      return r?.error ?? null;
    } catch (err) {
      return err;
    }
  };
  // Envia la cola en orden. Un error de red la detiene (se reintenta mas tarde); un error de la base de datos descarta ese cambio.
  const vaciarCola = () => {
    if (vaciando) return vaciando;
    vaciando = (async () => {
      try {
        while (cola.length) {
          const err = await ejecutar(cola[0].fn);
          if (err && esRed(err)) { marcarRed(false); return; }
          cola.shift();
          marcarRed(true);
        }
      } finally {
        vaciando = null;
      }
      recargar();
    })();
    return vaciando;
  };
  const enviar = async (fn) => {
    if (cola.length) { // ya hay cambios esperando: este va detras, para mantener el orden
      cola.push({ fn });
      marcarRed(s.sync.estado === 'ok');
      vaciarCola();
      return;
    }
    escrituras++;
    const err = await ejecutar(fn);
    escrituras--;
    if (err && esRed(err)) { // sin conexion: el cambio sigue en pantalla y se reenviara al volver
      cola.push({ fn });
      marcarRed(false);
      return;
    }
    marcarRed(true);
    recargar(); // confirma lo guardado (o deshace el cambio si la base lo ha rechazado)
    if (err) throw err;
  };
  const refrescar = () => (cola.length ? vaciarCola() : recargar());
  s.refrescar = refrescar;

  s.setEleccion = async (ing, tienda, cambios) => {
    const k = `${ing}|${tienda}`;
    const fila = { ...e.elecciones[k], ...cambios, ingrediente_id: ing, tienda, actualizado: ahora() };
    delete fila.id;
    if (!('origen' in fila)) fila.origen = 'manual';
    const { error } = await sb.from('elecciones').upsert(fila, { onConflict: 'ingrediente_id,tienda' });
    if (error) throw error;
    await recargar();
  };
  s.setVale = async (ing, tienda, pct, hasta = null) => {
    const f = e.elecciones[`${ing}|${tienda}`];
    if (!f) throw new Error('Primero hace falta un precio de ese producto en esa tienda.');
    const cambios = { vale_pct: pct || null, vale_hasta: pct ? hasta || null : null };
    const { error } = await sb.from('elecciones').update(cambios).eq('ingrediente_id', ing).eq('tienda', tienda);
    if (error) throw error;
    await recargar();
  };
  // Pide a la funcion «actualizar-precios» de Supabase que lea de BM y Eroski los precios de lo ya elegido.
  s.actualizarPrecios = async () => {
    const { data, error } = await sb.functions.invoke('actualizar-precios');
    if (error) {
      let detalle = '';
      try { detalle = (await error.context?.json?.())?.error || ''; } catch { /* sin detalle */ }
      if (error.context?.status === 404) throw new Error('Falta la función «actualizar-precios» en Supabase (ver README).');
      throw new Error(detalle || error.message || 'No se pudo contactar con Supabase.');
    }
    await recargar();
    return data;
  };
  s.setLista = async (ing, cambios) => {
    const existe = ing in e.lista;
    if (cambios === null) delete e.lista[ing];
    else if (existe) Object.assign(e.lista[ing], cambios);
    else e.lista[ing] = { cantidad: 1, hecho: false, ...cambios };
    s.avisar();
    // Solo se envia lo que cambia. «update» no vuelve a crear una linea que el otro movil acaba de borrar,
    // y al añadir una linea que ya existe no se pisa la suya.
    await enviar(() => (cambios === null
      ? sb.from('lista').delete().eq('ingrediente_id', ing)
      : existe
        ? sb.from('lista').update(cambios).eq('ingrediente_id', ing)
        : sb.from('lista').upsert({ cantidad: 1, hecho: false, ...cambios, ingrediente_id: ing }, { onConflict: 'ingrediente_id', ignoreDuplicates: true })));
  };
  s.setAjuste = async (clave, valor) => {
    const { error } = await sb.from('ajustes').upsert({ clave, valor });
    if (error) throw error;
    await recargar();
  };
  s.setIngrediente = async (id, cambios) => {
    const { error } = await sb.from('ingredientes').update(cambios).eq('id', id);
    if (error) throw error;
    await recargar();
  };
  const comprobarTablas = () => {
    if (s.faltanTablas) throw new Error('Faltan las tablas de recetas en Supabase: ejecuta sql/schema.sql (ver README).');
  };
  s.crearIngrediente = async (nombre, modo, carne) => {
    const { existente, fila } = prepararIngrediente(e, nombre, modo, carne);
    if (existente) return existente;
    const { error } = await sb.from('ingredientes').insert(fila);
    if (error) throw error;
    await recargar();
    return fila.id;
  };
  s.sumarLista = async (cantidades, origenes = {}) => {
    const filas = filasSumadas(e, cantidades, origenes);
    if (!filas.length) return;
    const items = filas.map((f) => ({ ingrediente_id: f.ingrediente_id, cantidad: cantidades[f.ingrediente_id], recetas: normalizarOrigen(origenes[f.ingrediente_id]) }));
    for (const f of filas) e.lista[f.ingrediente_id] = { ...e.lista[f.ingrediente_id], cantidad: f.cantidad, hecho: false, recetas: f.recetas };
    s.avisar();
    // La suma la hace la base de datos (funcion sumar_lista): si el otro movil suma a la vez, no se pierde ninguna.
    await enviar(() => sb.rpc('sumar_lista', { items }));
  };
  s.guardarReceta = async ({ id, nombre, personas, ingredientes }) => {
    comprobarTablas();
    const rid = id || `${slug(nombre)}-${Date.now().toString(36)}`;
    const r1 = await sb.from('recetas').upsert({ id: rid, nombre, personas: Number(personas) === 1 ? 1 : 2 });
    if (r1.error) throw r1.error;
    const r2 = await sb.from('receta_ingredientes').delete().eq('receta_id', rid);
    if (r2.error) throw r2.error;
    if (ingredientes.length) {
      const r3 = await sb.from('receta_ingredientes').insert(ingredientes.map((x) => ({ ...x, receta_id: rid })));
      if (r3.error) throw r3.error;
    }
    await recargar();
    return rid;
  };
  s.borrarReceta = async (id) => {
    comprobarTablas();
    const { error } = await sb.from('recetas').delete().eq('id', id); // borra tambien sus ingredientes y su sitio en el menu
    if (error) throw error;
    await recargar();
  };
  s.setMenu = async (dia, comida, quien, recetaId) => {
    comprobarTablas();
    const r = recetaId || quien !== 'ambos'
      ? await sb.from('menu').upsert({ dia, comida, quien, receta_id: recetaId || null, pasado: false }, { onConflict: 'dia,comida,quien' })
      : await sb.from('menu').delete().eq('dia', dia).eq('comida', comida).eq('quien', quien);
    if (r.error) throw r.error;
    await recargar();
  };
  s.setModoComida = async (dia, comida, separado) => {
    comprobarTablas();
    const nuevo = huecoCambiado(e.menu, dia, comida, separado);
    const estabaPasado = huecoPasado(e, dia, comida);
    const del = await sb.from('menu').delete().eq('dia', dia).eq('comida', comida);
    if (del.error) throw del.error;
    const filas = Object.entries(nuevo)
      .filter(([, r]) => separado || r)
      .map(([quien, r]) => ({ dia, comida, quien, receta_id: r, pasado: Boolean(r && estabaPasado) }));
    if (filas.length) {
      const ins = await sb.from('menu').upsert(filas, { onConflict: 'dia,comida,quien' });
      if (ins.error) throw ins.error;
    }
    await recargar();
  };
  s.vaciarLista = async () => {
    e.lista = {};
    s.avisar();
    await enviar(() => sb.from('lista').delete().neq('ingrediente_id', ''));
  };
  const comprobarCompras = () => {
    if (s.faltanCompras) throw new Error('Falta la tabla de compras en Supabase: ejecuta sql/schema.sql (ver README).');
  };
  s.finalizarCompra = async ({ fecha, total, lineas }, ids) => {
    comprobarCompras();
    const ins = await sb.from('compras').insert({ fecha: fecha || ahora(), total, lineas });
    if (ins.error) throw ins.error;
    if (ids.length) {
      const del = await sb.from('lista').delete().in('ingrediente_id', ids);
      if (del.error) throw del.error;
    }
    // Vales de un solo uso: se quitan los gastados en esta compra.
    for (const l of lineas) {
      if (!(l.vale > 0)) continue;
      const u = await sb.from('elecciones').update({ vale_pct: null, vale_hasta: null }).eq('ingrediente_id', l.ingrediente_id).eq('tienda', l.tienda);
      if (u.error) throw u.error;
    }
    await recargar();
  };
  s.editarCompra = async (id, { fecha, lineas }) => {
    comprobarCompras();
    const c = e.compras.find((x) => x.id === id);
    if (!c) throw new Error('No se encuentra la compra.');
    const { error } = await sb.from('compras').update(datosCompra(c, { fecha, lineas })).eq('id', id);
    if (error) throw error;
    await recargar();
  };
  s.borrarCompra = async (id) => {
    comprobarCompras();
    const { error } = await sb.from('compras').delete().eq('id', id);
    if (error) throw error;
    await recargar();
  };
  s.cambiarLista = async ({ borrar = [], poner = {} }) => {
    for (const id of borrar) delete e.lista[id];
    for (const [id, c] of Object.entries(poner)) if (e.lista[id]) Object.assign(e.lista[id], c);
    s.avisar();
    await enviar(async () => {
      if (borrar.length) {
        const d = await sb.from('lista').delete().in('ingrediente_id', borrar);
        if (d.error) return d;
      }
      for (const [id, c] of Object.entries(poner)) {
        const u = await sb.from('lista').update({ cantidad: c.cantidad, recetas: c.recetas }).eq('ingrediente_id', id);
        if (u.error) return u;
      }
      return {};
    });
  };
  // Marca (o desmarca) huecos del menu como ya pasados a la lista; lo ven los dos moviles.
  s.marcarPasado = async (claves, valor = true) => {
    comprobarTablas();
    const ks = claves.filter((k) => k in e.menu);
    if (!ks.length) return;
    for (const k of ks) {
      if (valor) e.pasado[k] = true;
      else delete e.pasado[k];
    }
    s.avisar();
    await enviar(async () => {
      for (const k of ks) {
        const [dia, comida, quien] = k.split('|');
        const u = await sb.from('menu').update({ pasado: valor }).eq('dia', Number(dia)).eq('comida', comida).eq('quien', quien);
        if (u.error) return u;
      }
      return {};
    });
  };
  s.vaciarMenu = async () => {
    comprobarTablas();
    const { error } = await sb.from('menu').delete().gte('dia', 0);
    if (error) throw error;
    await recargar();
  };

  const { data } = await sb.auth.getSession();
  if (!data.session) {
    s.necesitaLogin = true;
    return s;
  }
  await recargar({ lanzar: true });
  sb.channel('cambios')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'lista' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'elecciones' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ingredientes' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'recetas' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'receta_ingredientes' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'menu' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'compras' }, recargar)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'ajustes' }, recargar)
    .subscribe((estado) => {
      if (estado === 'SUBSCRIBED') refrescar(); // al (re)conectar se recupera lo que pasara mientras no habia conexion
      else if (estado === 'CHANNEL_ERROR' || estado === 'TIMED_OUT') marcarRed(false);
    });
  // Al volver a la app, al recuperar la red y cada minuto: se reenvia lo pendiente y se recarga.
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) refrescar(); });
  if (typeof window !== 'undefined') window.addEventListener('online', refrescar);
  const reloj = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) refrescar(); }, 60000);
  reloj.unref?.();
  return s;
}
