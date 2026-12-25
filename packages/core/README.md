# @inventory/core

Reglas de negocio que comparten la web (`apps/web`) y la app móvil (`apps/mobile`):
formatos de montos, fechas y teléfonos según el país del negocio, países del registro,
permisos por rol y colores del panel. Ver `docs/mobile/PLAN.md`.

- TypeScript puro. **Prohibido**: `window`, `document`, `localStorage`, React, React
  Native, Next, Dexie, Expo (`pnpm --filter @inventory/core lint` lo revisa).
- Se usa como código fuente (sin build): Next lo transpila con `transpilePackages`, Metro
  lo entiende directo.
- Un cambio acá afecta a las dos apps: correr los tests del core, de la web y del móvil.

```bash
pnpm --filter @inventory/core test
pnpm --filter @inventory/core typecheck
pnpm --filter @inventory/core lint
```
