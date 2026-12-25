#!/usr/bin/env bash
# Ensayo de migraciones con un backup de producción, en tu máquina (plan de sucursales §8.2).
#
#   scripts/rehearse-migration.sh /ruta/al/backup.dump
#
# El backup se saca en el servidor, en formato "custom" (-Fc), solo del esquema public:
#   docker exec <contenedor-db> pg_dump -U postgres -d postgres -n public -Fc > backup.dump
#
# Qué hace (no toca producción ni tu base local):
#   1. Levanta una base desechable con la misma imagen de Postgres que producción.
#   2. Restaura el backup en ella.
#   3. Construye la imagen del backend con el código actual (la que se desplegaría).
#   4. Corre scripts/rehearse_migration.py: foto → migrar → foto → migrar otra vez → foto,
#      y compara que no se perdió ni cambió nada.
#   5. Borra todo. El informe queda en el archivo que se indica al final.
#
# Sale con código 1 si algo no cuadra. Solo para probar esta herramienta:
#   REHEARSAL_START_AT=<revisión> baja la copia a esa revisión antes de la primera foto.
#   REHEARSAL_ROLLBACK_TO=<revisión> después de migrar, ensaya la vuelta atrás: baja a esa
#     revisión, compara con la foto de antes y vuelve a subir (p. ej. 068 para la 6c).
set -euo pipefail

DUMP="${1:-}"
if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "Uso: $0 /ruta/al/backup.dump  (pg_dump -Fc)" >&2
  exit 2
fi
if [[ "$(head -c 5 "$DUMP")" != "PGDMP" ]]; then
  echo "El backup tiene que estar en formato custom (pg_dump -Fc)." >&2
  exit 2
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN_ID="$(date +%s)-$$"
NAME="inventory-rehearsal-$RUN_ID"
NETWORK="$NAME"
PASSWORD="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
DB_IMAGE="inventory-rehearsal-db"
API_IMAGE="inventory-rehearsal-api"
OUT_DIR="${REHEARSAL_OUT:-${TMPDIR:-/tmp}/inventory-rehearsal}"
REPORT="$OUT_DIR/report-$RUN_ID.json"

cleanup() {
  docker rm -f -v "$NAME" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "→ Imágenes (Postgres de producción y backend con el código actual)"
docker build -q -t "$DB_IMAGE" "$ROOT/docker/postgres" >/dev/null
docker build -q -t "$API_IMAGE" "$ROOT/apps/backend" >/dev/null

echo "→ Base desechable"
docker network create "$NETWORK" >/dev/null
docker run -d --name "$NAME" --network "$NETWORK" \
  -e POSTGRES_PASSWORD="$PASSWORD" -e PGPASSWORD="$PASSWORD" \
  -e POSTGRES_DB=postgres -e PGDATABASE=postgres -e POSTGRES_HOST=/var/run/postgresql \
  -e PGPORT=5432 -e POSTGRES_PORT=5432 -e JWT_EXP=3600 \
  "$DB_IMAGE" postgres -c config_file=/etc/postgresql/postgresql.conf >/dev/null

for _ in $(seq 1 60); do
  if docker exec "$NAME" pg_isready -U postgres -h localhost >/dev/null 2>&1; then break; fi
  sleep 2
done
# La imagen de Supabase reinicia una vez al terminar su arranque: se espera a que siga arriba.
sleep 5
docker exec "$NAME" pg_isready -U postgres -h localhost >/dev/null

echo "→ Restaurando el backup"
docker exec -i "$NAME" pg_restore -U postgres -d postgres --no-owner --no-acl --exit-on-error \
  -n public < "$DUMP"

DB_URL="postgresql+asyncpg://postgres:$PASSWORD@$NAME:5432/postgres"
run_api() {
  docker run --rm -i --network "$NETWORK" \
    -e DATABASE_URL="$DB_URL" -e REHEARSAL_DB_HOST="$NAME" -e ENVIRONMENT=test \
    -e REHEARSAL_ROLLBACK_TO="${REHEARSAL_ROLLBACK_TO:-}" \
    --entrypoint "$1" "$API_IMAGE" "${@:2}"
}

if [[ -n "${REHEARSAL_START_AT:-}" ]]; then
  echo "→ (prueba de la herramienta) bajando la copia a $REHEARSAL_START_AT"
  run_api alembic downgrade "$REHEARSAL_START_AT" >/dev/null
fi

echo "→ Migrando la copia y comparando"
mkdir -p "$OUT_DIR"
set +e
run_api python -m scripts.rehearse_migration > "$REPORT"
STATUS=$?
set -e

python3 - "$REPORT" <<'PY' || true
import json, sys
r = json.load(open(sys.argv[1], encoding="utf-8"))
print(f"  versión {r['from_version']} → {r['to_version']} en {r['migration_seconds']} s "
      f"(segunda corrida {r['second_run_seconds']} s), {r['stores']} negocios")
if r["new_tables"]:
    print("  tablas nuevas: " + ", ".join(r["new_tables"]))
for p in r["problems"]:
    print("  ✗ " + p)
if r.get("rollback"):
    print(f"  vuelta atrás ensayada: bajó a {r['rollback']['version']} y volvió a subir")
print("  ✓ todo cuadra" if r["ok"] else "  ✗ NO desplegar: revisar los problemas")
PY
echo "Informe: $REPORT"
exit "$STATUS"
