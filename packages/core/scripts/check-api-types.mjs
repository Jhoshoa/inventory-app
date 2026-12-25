// CI (plan móvil C4): falla si src/api/schema.ts no es lo que sale de apps/backend/openapi.json.
// Arreglo: `pnpm --filter @inventory/core api:types` y commitear el resultado.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "api-types-"));
const fresh = join(dir, "schema.ts");
try {
  const run = spawnSync("openapi-typescript", ["../../apps/backend/openapi.json", "-o", fresh], {
    stdio: ["ignore", "ignore", "inherit"],
    shell: process.platform === "win32",
  });
  if (run.status !== 0) process.exit(run.status ?? 1);
  const normalize = (text) => text.replace(/\r\n/g, "\n");
  if (normalize(readFileSync(fresh, "utf8")) !== normalize(readFileSync("src/api/schema.ts", "utf8"))) {
    console.error(
      "src/api/schema.ts quedó viejo respecto de apps/backend/openapi.json.\n" +
        "Corre `pnpm --filter @inventory/core api:types` y commitea el resultado.",
    );
    process.exit(1);
  }
  console.log("Tipos de la API al día con apps/backend/openapi.json.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
