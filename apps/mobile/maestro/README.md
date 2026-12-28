# Pruebas de punta a punta (Maestro)

Flujos que manejan la app en el emulador como lo haría una persona: tocan botones, escriben y
miran lo que aparece en pantalla. **Solo para desarrollo**: Maestro no va dentro de la app ni en
`package.json`; se instala en tu PC.

| Flujo | Qué prueba |
| --- | --- |
| `01-entrar.yaml` | Errores en el campo, clave equivocada, entrar, salir |
| `02-caja.yaml` | Abrir (o reabrir) la caja y registrar una salida de 5 |
| `03-vender.yaml` | Buscar `PRODUCT`, agregarlo, cobrar, recibo y venta nueva |
| `04-borrar-cuenta.yaml` | Pedir el borrado de la cuenta y cancelarlo (la cuenta queda igual) |

Los que empiezan con `_` son partes que usan los demás (abrir la app, entrar, salir).

## Qué necesitan

- El backend y la web locales (`docs/mobile/LOCAL.md`), Metro y el emulador abiertos.
- Una cuenta **dueña** de una tienda local, con un producto con stock (por ejemplo `Maestro Qa`
  con 500). `04-borrar-cuenta` pide y cancela: no la usen con una cuenta de producción.
- Maestro: <https://maestro.mobile.dev> (necesita Java 17).

## Correr

```bash
cd apps/mobile
maestro test maestro/ -e EMAIL=tu-cuenta@local.test -e PASSWORD='…' -e PRODUCT='Maestro Qa'
```

La clave va por `-e`, nunca en estos archivos.

- Por defecto abren **Expo Go** con `exp://10.0.2.2:8081` (cambia con `-e EXPO_URL=…`).
- Con el APK instalado (`eas build --profile preview`): `-e APP_ID=digital.tutiendamiga.app`.
  Ese APK usa la API de producción: solo `01-entrar.yaml`, y con una cuenta de prueba.
