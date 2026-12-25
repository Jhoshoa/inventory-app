# Repository Guidelines

## Project Structure & Module Organization

This repository is a monorepo for an offline-first inventory app.

- `apps/backend/`: FastAPI backend using Clean Architecture. Source lives in `src/`, tests in `tests/`, migrations in `src/infrastructure/database/alembic/`, and request examples in `examples/requests/`.
- `apps/web/`: Next.js web app.
- `apps/mobile/`: Expo React Native mobile app.
- `packages/`: TypeScript shared by web and mobile (`@inventory/core`). Web and mobile are a pnpm workspace with one `pnpm-lock.yaml` at the repo root; the backend is not part of it.
- `docs/`: planning, architecture notes, and implementation analysis.
- `scripts/`: standalone automation scripts, including the Supabase keepalive/rates script.
- `.github/workflows/`: CI and optional automation workflows.

## Build, Test, and Development Commands

Backend:

```bash
cd apps/backend
py -m pip install -e .[dev]
py -m uvicorn src.main:app --host 0.0.0.0 --port 8001 --reload
py -m pytest tests -q -p no:cacheprovider
py -m ruff check src tests --no-cache
py -m alembic upgrade head
```

Web:

```bash
cd apps/web
pnpm install
pnpm dev
pnpm build
pnpm typecheck
```

API types (after changing a backend request or response):

```bash
cd apps/backend && py -m scripts.export_openapi   # apps/backend/openapi.json
cd ../.. && pnpm --filter @inventory/core api:types  # packages/core/src/api/schema.ts
```

CI fails if either file is stale. `packages/core/src/api/drift.ts` and `apps/mobile/src/data/api/drift.ts` fail the typecheck when a hand-written type no longer matches the API.

Mobile:

```bash
cd apps/mobile
pnpm install
pnpm start
pnpm typecheck
```

## Coding Style & Naming Conventions

Use Python 3.12+ for backend code. Keep backend modules aligned with the existing layers: `domain`, `application`, `infrastructure`, and `presentation`. Use snake_case for Python files/functions and PascalCase for classes. Run Ruff before submitting backend changes.

Use TypeScript for web and mobile. Prefer feature-oriented files and React component names in PascalCase. Keep environment-specific values out of source code.

Money and dates are per store, not Bolivian by default in code: show and read amounts with the store's format (web: `useStoreFormat()` in client components, `storeFormat(session.storeLocale)` / `getSessionStoreFormat()` on the server, from `apps/web/src/lib/format/storeFormat.ts`), never a hard-coded "Bs", "BOB" or the Bolivian `formatCurrency` in store screens (Plataforma billing is the exception; `noHardcodedCurrency.test.ts` checks it). Store timestamps in UTC; turn a business day into a range with the store's `timezone` (`local_day_bounds` in `apps/backend/src/application/use_cases/date_ranges.py`). On the web, show times and "today" in the store's zone (`fmt.timeZone` / `fmt.formatTimeShort` from the store format; the helpers in `apps/web/src/lib/format/datetime.ts` take the zone). Backend amounts must fit the currency's decimals (`ensure_currency_amount` in `apps/backend/src/application/use_cases/money.py`). See `docs/internacional/PLAN.md`.

## Product Capabilities

When you add a user-facing capability, describe it in `apps/backend/src/domain/entities/capabilities.py` (the catalog shown in Plataforma → Funcionalidades). If it is optional per plan, add it to `features.CATALOG` too; a unit test fails when an optional feature is missing from the catalog.

## Testing Guidelines

Backend tests use `pytest` and `pytest-asyncio`; test files should be named `test_*.py`. Place integration tests under `apps/backend/tests/integration/` and focused unit tests under `apps/backend/tests/unit/`. Add or update tests when changing API behavior, persistence, sync, sales, products, or auth flows.

## Commit & Pull Request Guidelines

Recent history follows Conventional Commits, for example `feat(backend): ...`, `docs: ...`, and `fix: ...`. Use concise, imperative messages and add a scope when helpful.

Pull requests should include a short summary, verification commands run, linked issue/task when applicable, and screenshots for UI changes. Mention migrations, new environment variables, or workflow changes explicitly.

## Security & Configuration Tips

Do not commit secrets. Backend runtime configuration belongs in `.env` files or platform secrets. GitHub Actions secrets used by workflows include Supabase credentials; keep scheduled workflows disabled unless the automation is intentional and idempotent.
