"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { pickupCookieName, type Pickup } from "../pickup";

const MAX_AGE_SECONDS = 60 * 60 * 24 * 60;

/** "Recoges en: Centro" (Fase 3d): cambia la sucursal y vuelve a pedir la página con su stock. */
export function PickupBar({ slug, pickup }: { slug: string; pickup: Pickup }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function choose(id: string) {
    document.cookie = `${pickupCookieName(slug)}=${encodeURIComponent(id)}; path=/t/${encodeURIComponent(slug)}; max-age=${MAX_AGE_SECONDS}; samesite=lax`;
    startTransition(() => router.refresh());
  }

  return (
    <div className="border-b-2 border-sf-ink bg-white text-[#111111]">
      <label className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 font-receipt text-[13px] uppercase">
        <span className="font-bold">Recoges en</span>
        <select
          value={pickup.chosen.id}
          onChange={(event) => choose(event.target.value)}
          disabled={isPending}
          aria-label="Sucursal donde recoges"
          className="min-h-10 border-2 border-[#111111] bg-white px-2 font-archivo text-[15px] normal-case disabled:opacity-60"
        >
          {pickup.branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>
        {pickup.chosen.address ? <span className="normal-case opacity-70">{pickup.chosen.address}</span> : null}
        {isPending ? <span className="normal-case opacity-70">Actualizando…</span> : null}
      </label>
    </div>
  );
}
