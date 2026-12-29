# Mover las fotos de una tienda (Cloudinary ↔ Cloudflare R2)

Las tiendas que ya existían quedan en Cloudinary. Para pasar una a R2 (o devolverla):

1. **Solo las fotos nuevas:** Plataforma → la tienda → *Plan y funciones* → **Fotos** → *Cambiar*.
   Las que ya tiene se siguen viendo donde están.
2. **También las que ya tiene:** dentro del contenedor de la API (Dokploy → api → Terminal):

```bash
python -m scripts.move_store_photos --store <id-de-la-tienda> --to r2 --dry-run
```

```bash
python -m scripts.move_store_photos --store <id-de-la-tienda> --to r2
```

- `--dry-run` solo cuenta (`pending` = las que movería). No cambia nada.
- Sin `--dry-run`: primero fija la tienda en el destino; después cada foto se descarga, se sube,
  se cambia en la base y recién ahí se borra la vieja. La app la recibe en su próxima sincronización.
- Si sale `"failed"` mayor a 0 (código 1), vuelve a correrlo: retoma solo lo que faltó.
- Corre en su propio proceso, 4 fotos a la vez (`--concurrency`, máximo 16): la API sigue normal.
- No toca direcciones externas ni de otra tienda (`not_ours`).
- Para volver: `--to cloudinary`.

Requiere las variables `R2_*` configuradas (ver `cloudflare-r2-fotos.md`).
