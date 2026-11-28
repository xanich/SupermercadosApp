# Comparador de la compra

App web instalable en el iPhone (PWA) que reparte la compra semanal entre Eroski, BM, Dia y Carrefour según el precio de cada producto.

- **BM y Eroski:** el precio se lee solo una vez al día.
- **Dia, Carrefour y Halal:** el precio se escribe a mano en la app (sus webs bloquean los programas automáticos y no se intenta esquivarlo).
- Los dos móviles comparten lista y precios en tiempo real (Supabase).

## Qué hay en la carpeta

| Carpeta | Contenido |
|---|---|
| `app/` | La app (HTML/JS sin dependencias). Pantallas: Lista, Menú, Recetas, Precios, Productos, Ajustes |
| `scraper/` | Lector de precios de BM y Eroski (`node scraper/run.mjs ...`) |
| `sql/schema.sql` | Tablas y reglas de seguridad de Supabase |
| `data/ingredients.json` | Los 30 ingredientes de vuestro Excel con sus precios (punto de partida) |
| `.github/workflows/precios.yml` | Tarea diaria de GitHub que actualiza BM y Eroski |
| `tools/test_compare.mjs` | Pruebas de la lógica del reparto (`node tools/test_compare.mjs`) |

## 1. Probarla ya, sin cuentas (modo local)

```bash
python -m http.server 8000
```

Abre <http://localhost:8000/app/>. Los datos se guardan solo en ese navegador. Sirve para ver cómo funciona; para compartir entre móviles hay que seguir con el paso 2.

## 2. Elegir los productos de BM y Eroski (una sola vez)

```bash
node scraper/run.mjs candidatos
```

Busca cada ingrediente en BM y Eroski (tarda unos 2 minutos, con pausa entre consultas) y guarda `data/candidatos.json`. Después, en la app → **Productos** → **Elegir**, escogéis el producto concreto de cada ingrediente. Esa elección es la que se actualizará sola cada día.

## 3. Compartir entre los dos móviles (Supabase)

1. En Supabase, abre tu proyecto → **SQL Editor** → pega `sql/schema.sql` → **Run**.
2. **Authentication → Providers → Email**: deja el acceso por correo y **desactiva «Allow new users to sign up»**. Luego, en **Authentication → Users → Invite user**, invita vuestros dos correos. Así solo entráis vosotros.
3. **Project Settings → API**: copia la **Project URL** y la clave **anon public** en `app/config.js`. Nunca pongas ahí la clave `service_role`.
4. **(Ya hecho en vuestro proyecto: tablas creadas y 30 ingredientes con 114 precios cargados.)** Si algún día montáis otro proyecto, carga los ingredientes y precios del Excel (una vez), desde un terminal en esta carpeta:

   ```bash
   SUPABASE_URL=https://TU-PROYECTO.supabase.co SUPABASE_SERVICE_KEY=la-clave-service_role node scraper/run.mjs sembrar
   ```

   (En PowerShell: `$env:SUPABASE_URL="..."; $env:SUPABASE_SERVICE_KEY="..."; node scraper/run.mjs sembrar`.) La clave `service_role` es secreta: no la pegues en chats ni en archivos del repositorio.

## 4. Actualización diaria (GitHub)

1. Sube esta carpeta a un repositorio de GitHub.
2. En el repositorio: **Settings → Secrets and variables → Actions → New repository secret**. Crea `SUPABASE_URL` y `SUPABASE_SERVICE_KEY`.
3. Pestaña **Actions → Actualizar precios → Run workflow** para probarlo. Después se ejecuta solo cada día.

> **Riesgo conocido:** BM y Eroski pueden tratar distinto las peticiones que llegan desde los servidores de GitHub y bloquearlas. No se ha podido probar. Si falla, el mismo comando (`node scraper/run.mjs actualizar`) se puede lanzar cada día desde un PC de casa con el Programador de tareas de Windows.

## 5. Publicar la app e instalarla en los iPhones

- **GitHub Pages** (Settings → Pages → rama principal): la app quedará en `https://TU-USUARIO.github.io/TU-REPO/app/`. En cuentas gratuitas exige repositorio público; eso no expone nada secreto (la clave `anon` es pública por diseño y las reglas de `schema.sql` protegen los datos), pero sí quedarían visibles vuestros ingredientes.
- **Netlify** también sirve y admite repositorios privados.
- En **Supabase → Authentication → URL Configuration** pon esa dirección como *Site URL*.
- En cada iPhone: abre la dirección en **Safari** → Compartir → **Añadir a pantalla de inicio**.

## Productos al peso (€/kg)

Algunos ingredientes se compran por kilos (pollo, salmón, pimientos, patatas...). En **Productos** tienen el interruptor **Al peso**: su precio se guarda y se escribe en **€/kg**, y la cantidad de la lista se mide en gramos o kilos (botones de 250 g; pulsa la cantidad para escribir una exacta). Vienen marcados de partida los 14 que en vuestro Excel tienen precio por kilo; se cambia producto a producto. Al elegir un producto de BM o Eroski al peso, la app guarda su precio por kilo y solo deja elegir los que lo tienen.

## Precios

La pestaña **Precios** tiene tres vistas: **Lista** (lo que hay en la lista de la compra, la que se abre por defecto), **Todos** (todos los ingredientes) y **Receta** (elige una receta y ves solo sus ingredientes, con su cantidad al lado, y los precios se editan igual). Arriba de la vista Receta aparece lo que cuesta la receta en cada tienda (con «faltan N precios» si hay huecos; la carne cuenta en Halal en la columna de Dia) y lo que costaría repartiendo entre tiendas, con la misma lógica que la lista. Es una tabla con una casilla por tienda: escribe el precio y pasa a la siguiente casilla, se guarda solo. La flecha ↗ abre el producto elegido en la web de la tienda o, si no hay ninguno elegido, la búsqueda.

## Recetas y menú semanal

- **Recetas:** cada receta es un nombre y sus ingredientes con la cantidad que se compra (unidades, o gramos si va al peso). Cada una indica **para 2 personas** (lo normal) o **para 1**: la cantidad escrita es para ese número de personas. Si falta un ingrediente, se crea desde el propio buscador de la receta o en **Productos → ＋ Nuevo**, donde se anotan también sus precios. Los ingredientes nuevos no tienen candidatos de BM/Eroski hasta volver a ejecutar `node scraper/run.mjs candidatos`; mientras, su precio se anota a mano.
- **Menú:** comida y cena para cada día de lunes a domingo; el desayuno se puede ocultar con su interruptor. Cada comida es **Juntos** (una receta para los dos) o **Separados** (una receta para cada persona, o ninguna si cada uno se prepara lo suyo). Los nombres de las dos personas se ponen en **Ajustes**, y cada móvil recuerda quién eres (se guarda solo en ese móvil) para abrir tu menú; el interruptor **Los dos** muestra el menú completo, y cualquiera puede cambiar cualquier hueco.
- **Pasar a la lista:** cada día tiene su botón **Pasar a la lista** (solo las recetas de ese día; queda como «Pasado ✓» y pide confirmación si lo repetís, solo en ese móvil), y **Pasar todo** pasa la semana entera. Suman el menú de los dos a la lista (si algo ya estaba, se suman las cantidades). Receta para 2: juntos se suma entera y separados, la mitad por persona. Receta para 1: juntos se suma dos veces y separados, una por persona. Los productos por unidades se redondean hacia arriba.
- **Vaciar lista:** botón al final de la pantalla Lista; pide confirmación y la vacía también en el móvil del otro.
- **Versión 1.10.0:** en «Revisar precios», para BM y Eroski aparece «Elegir producto para enlazar»: se escoge el producto concreto de la lista de la tienda y se pasa al siguiente; desde entonces su precio se actualiza solo.
- **Versión 1.9.2:** al cerrar cualquier hoja (editar producto, vale, cantidad...) la lista vuelve a la posición donde estaba, en vez de irse arriba del todo; los campos de las hojas ya no mueven la página al enfocarse.
- **Versión 1.9.1:** en Productos, «Buscar en la web» pasa a ser solo el icono ↗ para ocupar menos.
- **Versión 1.9.0:** precios de Dia, Carrefour y Halal (que no se pueden leer solos) más rápidos de mantener. «Revisar precios antiguos» (en Precios y en el aviso de la lista) los recorre uno a uno con el enlace a la web de la tienda, el campo del precio listo y «Sigue igual» para confirmarlo; al guardar una compra se abre la misma pantalla con lo comprado en esas tiendas, con el precio de caja ya escrito. En Productos, cada tienda tiene «Buscar en la web».
- **Versión 1.8.0:** botón «Actualizar precios automáticos» en Precios: lee de BM y Eroski el precio de lo que ya habéis enlazado con «Elegir» (Productos) y lo guarda, sin esperar a la tarea diaria. Lo hace la función de Supabase `actualizar-precios` (`supabase/functions/`, desplegar con `supabase functions deploy actualizar-precios`); solo la puede usar quien haya iniciado sesión y como mucho una vez cada 5 minutos. La lógica compartida con la tarea diaria está en `scraper/nucleo.mjs` (prueba: `node tools/test_nucleo.mjs`). Se incluye `data/candidatos.json` con los productos de BM y Eroski de todos vuestros ingredientes, para poder usar «Elegir».
- **Versión 1.7.0:** quitar de la lista solo lo de un día del menú. Al pulsar la etiqueta de una receta (o «Vaciar lista» › una receta) y estar en el menú varios días, además de quitarla entera se puede elegir un día («Martes · cena»): se resta solo lo que aportaba ese hueco y queda pendiente de pasar otra vez.
- **Versión 1.6.0:** vales (p. ej. Eroski «15 % en pescadería»). En Precios, el botón «%» de cada casilla apunta el vale de ese producto en esa tienda (con fecha límite opcional); la comparativa y la lista lo descuentan y lo marcan con una etiqueta. Son de un solo uso: al guardar la compra el vale se borra, la compra guarda lo pagado en caja y lo abonado en la tarjeta, y Compras muestra el saldo de cada tarjeta (con «Gastar»). Se puede desactivar en Ajustes. Necesita las columnas `vale_pct` y `vale_hasta` de `sql/schema.sql`.
- **Versión 1.5.0:** sincronización más fiable entre los dos móviles. Los cambios de la lista se ven al instante y se envían solo con lo que cambia (dos móviles ya no se pisan, ni reaparece lo que el otro borró); «Pasar el menú» suma en la base de datos (función `sumar_lista`, en `sql/schema.sql`); sin cobertura los cambios se guardan y se envían al volver; al abrir la app, al recuperar la red y cada minuto se vuelve a cargar; y la pantalla Compra indica «Sincronizado» o «Sin conexión». Pruebas: `node tools/test_sync.mjs` (base de datos simulada con dos móviles).
- **Versión 1.4.1:** arregla el botón Juntos/Separados del menú, que no hacía nada desde la 1.3.0.
- **Versión 1.4.0:** cada etiqueta de receta de la lista se puede pulsar para quitar de la lista lo de esa receta (resta lo que aportó y no toca lo añadido a mano). «Vaciar lista» ofrece: quitar solo lo que viene de recetas, quitar una receta concreta, o vaciar todo. Los días del menú afectados vuelven a quedar pendientes. No hay cambios en Supabase.
- **Versión 1.3.2:** en las hojas (Añadir, Editar...) el buscador ya no se esconde bajo el teclado.
- **Versión 1.3.1:** las versiones nuevas llegan solas: la app busca actualizaciones al volver a abrirla y se recarga cuando hay una.
- **Versión 1.3.0:** «Pasar a la lista» solo pasa lo pendiente del menú (lo ya pasado se marca para los dos móviles y no se repite); cada producto de la lista dice de qué receta viene; en «Añadir» se puede crear un ingrediente nuevo y añadirlo al momento; y al guardar una línea de la lista, el precio queda actualizado para esa tienda. Cambios en Supabase: columnas `menu.pasado` y `lista.recetas` (volver a ejecutar `sql/schema.sql`).
- **Versión 1.2.0:** en **Compras** se puede editar la fecha y cada línea (cantidad, tienda, precio); el total siempre es la suma de las líneas.
- **Versión 1.1.0:** la versión se ve al pie de **Ajustes** y está en `app/config.js` (`VERSION`); al subirla, cambia también `CACHE` en `app/sw.js` (un test lo comprueba). Menú y Recetas comparten la pestaña **Cocina**. En la lista, **Editar** cambia cantidad, tienda y precio de una línea, y **Compra finalizada** guarda lo marcado en la pestaña **Compras** (tabla nueva `compras` y dos columnas nuevas en `lista`: hay que volver a ejecutar `sql/schema.sql` en Supabase).
- **Supabase:** recetas y menú usan tres tablas nuevas (`recetas`, `receta_ingredientes`, `menu`). Hay que pegar `sql/schema.sql` en el SQL Editor y pulsar **Run**; el menú por persona y «para N personas» añaden columnas a esas tablas, así que conviene volver a ejecutarlo al actualizar; se puede ejecutar varias veces sin problema. Mientras no se haga, la app avisa en esas pestañas y lo demás sigue funcionando.

## Carne y Halal

Dia no tiene carnicería, así que la carne no se compra allí: los ingredientes marcados como **Carne** (interruptor en **Productos**) usan **Halal** (la carnicería de casa) en lugar de Dia. Ahora son «carne molida» y «filetes de ternera (rabadilla)». Halal solo admite precio a mano (€/kg) y no tiene enlace web. Se puede desactivar en **Ajustes**. Si montáis otro proyecto de Supabase, `sql/schema.sql` ya incluye la columna `carne` y la tienda `halal`.

## Cómo reparte la app

Para cada ingrediente elige la tienda activa más barata (por precio por kg/litro cuando todas lo tienen; si no, por precio del envase). Si ir a una tienda ahorra menos que el **ahorro mínimo** de Ajustes, sus productos pasan a otra tienda. Los precios con más días de los configurados aparecen como antiguos (con un aviso en la Lista que lleva a **Precios**).

## Qué no está probado

- La parte de Supabase (inicio de sesión, guardado compartido, tiempo real): no he tenido acceso a vuestro proyecto.
- La ejecución en GitHub Actions y la instalación en iPhone.
- El *service worker* (uso sin conexión): el navegador de pruebas no lo permite.
- No hay icono PNG para iOS (Safari muestra una captura de la app en su lugar). Se puede añadir un `apple-touch-icon.png` de 180×180 más adelante.

## Uso responsable de los datos

Los `robots.txt` de BM (`/api/`) y Eroski (`/search/results/`) prohíben las rutas que usa el lector. Se usa por decisión expresa de los propietarios del proyecto, para uso personal, como mucho una vez al día, con pausa entre peticiones y un identificador claro (`AppSupermercados-personal`). Si una web responde con bloqueo, no se intenta evitar: ese precio se deja manual.
