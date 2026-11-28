// Funcion de Supabase «actualizar-precios»: el boton «Actualizar precios» de la app la llama.
// Lee de BM y Eroski el precio de los productos ya elegidos (origen "auto") y lo guarda.
// Solo la puede usar quien haya iniciado sesion en la app, y como mucho una vez cada 5 minutos.
//
// Despliegue: `supabase functions deploy actualizar-precios` (ver README). La clave de servicio la pone
// Supabase sola (SUPABASE_SERVICE_ROLE_KEY): no hay que pegarla en ningun sitio.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { actualizarPrecios } from '../../../scraper/nucleo.mjs';
import { buscarBM } from '../../../scraper/bm.mjs';
import { buscarEroski } from '../../../scraper/eroski.mjs';

const ESPERA_MS = 5 * 60 * 1000;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const responder = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = Deno.env.get('SUPABASE_URL')!;
  const clave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(url, clave);

  // Hace falta una persona con sesion iniciada (la clave publica de la app no basta).
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data?.user) return responder({ error: 'Inicia sesion para actualizar los precios.' }, 401);

  // Para no cargar las webs de las tiendas: una actualizacion cada 5 minutos como mucho.
  const { data: fila } = await admin.from('ajustes').select('valor').eq('clave', 'ultimaActualizacionPrecios').maybeSingle();
  const ultima = fila?.valor ? new Date(String(fila.valor)).getTime() : 0;
  if (Date.now() - ultima < ESPERA_MS) {
    return responder({ espera: Math.ceil((ESPERA_MS - (Date.now() - ultima)) / 1000) });
  }
  await admin.from('ajustes').upsert({ clave: 'ultimaActualizacionPrecios', valor: new Date().toISOString() });

  const sb = (ruta: string, opciones: RequestInit = {}) =>
    fetch(`${url}/rest/v1/${ruta}`, {
      ...opciones,
      headers: {
        apikey: clave,
        Authorization: `Bearer ${clave}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
        ...(opciones.headers as Record<string, string>),
      },
    });
  try {
    const r = await actualizarPrecios({ sb, buscadores: { bm: buscarBM, eroski: buscarEroski }, limiteMs: 100000 });
    return responder(r);
  } catch (e) {
    return responder({ error: String((e as Error).message || e) }, 500);
  }
});
