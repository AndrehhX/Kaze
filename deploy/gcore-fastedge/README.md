# Proxy de segmentos FastEdge

Borrador JavaScript para una función FastEdge aislada (alternativa principal, no requiere Rust ni `link.exe`). No está desplegado ni asociado a un recurso de producción. El handler consulta el host externo directamente; nunca llama a Azure ni a `resolver.orunei.sbs`.

Esta función FastEdge queda como alternativa independiente para pruebas. Producción entrega **100 % de los segmentos HLS desde el Worker de Cloudflare** y MP4 elegible va directo al CDN de origen. La ruta hacia la VPS solo se activa para rollback configurado explícitamente; no se envían segmentos a FastEdge ni a Azure. No publiques FastEdge ni cambies el Worker a Gcore sin revisar primero límites, costes y la ruta de origen.

## Requisitos y compilación JavaScript

```powershell
cd deploy/gcore-fastedge/js
npm ci
npm run build
```

`dist/orunei-fastedge.wasm` se genera localmente y se ignora en Git. El módulo `src/proxy-core.mjs` es el núcleo probado por Vitest; `src/index.js` adapta el handler al SDK oficial.

## Alternativa Rust anterior

```powershell
rustup target add wasm32-wasip1
cargo test --manifest-path deploy/gcore-fastedge/Cargo.toml
cargo build --manifest-path deploy/gcore-fastedge/Cargo.toml --release --target wasm32-wasip1
```

La alternativa Rust queda como referencia, pero no se necesita para compilar la versión JavaScript.

La compilación local solo prueba el crate. Para probar el runtime se requiere un recurso FastEdge de ensayo, publicar ahí el WASM manualmente y definir el secreto `SEGMENT_SIGNING_KEY` con el mismo valor que el Worker. La allowlist inicial es constante en `src/lib.rs`; añade un dominio al código solo después de verificar que pertenece al proveedor de video.

## Prueba real del cuerpo completo y Range

Selecciona temporalmente una URL de segmento `.ts` que pertenezca a un host permitido, y que siga vigente durante la prueba. Configura variables locales sin pegarlas en chats ni guardarlas en el repositorio:

```powershell
$env:SOURCE_SEGMENT_URL = 'https://host-permitido.example/segment.ts?...'
$env:FASTEDGE_BASE_URL = 'https://<endpoint-de-ensayo>.fastedge.gcore.cloud/'
$env:SEGMENT_SIGNING_KEY = '<misma-clave-que-el-worker>'
$env:UPSTREAM_REFERER = 'https://player.example/'
$env:UPSTREAM_ORIGIN = 'https://player.example'
$env:FASTEDGE_TIMEOUT_MS = '950'
node deploy/gcore-fastedge/test-segment.mjs
```

El script solicita el cuerpo completo al origen y a FastEdge, compara estado `200`, bytes y SHA-256; después hace `Range: bytes=0-4095` y exige `206`, mismo `Content-Range`, tamaño y hash. No imprime URLs firmadas ni claves. Revisa también en el panel/logs de la función el tiempo total de ejecución, errores y respuestas upstream. El timeout local de 950 ms ayuda a detectar exceso del presupuesto, pero solo las métricas del runtime real confirman el límite de pared de FastEdge.

## Limitaciones del borrador

- No hay caché; cada miss/solicitud llega al proveedor.
- El SDK Rust actual entrega el cuerpo upstream como buffer completo. Para segmentos grandes, mide RAM y tiempo con tráfico real.
- El SDK saliente no ofrece un parámetro de timeout por petición en `send_request`; el límite del runtime de FastEdge es el corte duro. El ensayo debe verificar que el cuerpo completo acaba antes de ese límite.
- Los redirects se siguen manualmente hasta tres saltos, validando cada host con allowlist y bloqueando Azure.
- `GET /health` responde sin contactar al proveedor. `GET` y `HEAD` son los únicos métodos de segmento.

El resultado live queda **sin validar** hasta ejecutar el script contra una función FastEdge aislada y revisar sus métricas.
