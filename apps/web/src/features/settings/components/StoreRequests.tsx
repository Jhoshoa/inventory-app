"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { createStoreRequestAction } from "../actions";
import type { FeatureOption, StoreRequestItem } from "../api/billing";
import { requestProblem, requestStatus, requestTitle } from "../requests";
import { SettingsCard } from "./SettingsField";

const TONE = {
  open: "bg-status-warningBg text-status-warning",
  approved: "bg-status-successBg text-status-success",
  rejected: "bg-status-dangerBg text-status-danger",
} as const;

/**
 * Solicitudes a la plataforma (Fase 5c): otro negocio, más sucursales o una función. El
 * negocio nuevo lo crea el equipo de Tu Tiendamiga; aquí se pide y se ve la respuesta.
 */
export function StoreRequests({ requests, features }: { requests: StoreRequestItem[]; features: FeatureOption[] }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<StoreRequestItem["kind"]>("new_store");
  const [storeName, setStoreName] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [city, setCity] = useState("");
  const [branches, setBranches] = useState("1");
  const [feature, setFeature] = useState<string>(features[0]?.key ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const problem = requestProblem(kind, { storeName, branches, feature }, features);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (problem || saving) return;
    setSaving(true);
    setError(null);
    const result = await createStoreRequestAction({
      kind,
      ...(kind === "new_store" ? { store_name: storeName.trim(), business_type: businessType.trim(), city: city.trim() } : {}),
      ...(kind === "more_branches" ? { branches_wanted: Number(branches) } : {}),
      ...(kind === "feature" ? { feature_key: feature } : {}),
      note: note.trim() || undefined,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Solicitud enviada. Te responderemos pronto.");
    setOpen(false);
    setStoreName("");
    setNote("");
  }

  return (
    <SettingsCard
      title="Solicitudes"
      description="¿Otro negocio, más sucursales o una función? Pídelo aquí: nuestro equipo lo revisa y te responde."
    >
      <div className="flex flex-col gap-3">
        <div>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Hacer una solicitud
          </Button>
        </div>
        {requests.length ? (
          <ul className="-my-2 divide-y divide-app-border">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-text-strong">{requestTitle(r)}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${TONE[r.status]}`}>{requestStatus(r.status)}</span>
                </div>
                {r.decision_note ? <p className="text-xs text-text-muted">Respuesta: {r.decision_note}</p> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <Dialog open={open} onOpenChange={setOpen} position="sheet" size="md">
        <form onSubmit={submit} className="contents">
          <DialogTitle close>Hacer una solicitud</DialogTitle>
          <DialogBody className="flex flex-col gap-4">
            <div className="space-y-2">
              <Label htmlFor="req-kind">Qué necesitas</Label>
              <Select id="req-kind" value={kind} onChange={(e) => setKind(e.target.value as StoreRequestItem["kind"])}>
                <option value="new_store">Otro negocio (con su propio plan y cobro)</option>
                <option value="more_branches">Más sucursales</option>
                {features.length ? <option value="feature">Una función</option> : null}
              </Select>
            </div>
            {kind === "new_store" ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="req-name">Nombre del negocio nuevo</Label>
                  <Input id="req-name" value={storeName} onChange={(e) => setStoreName(e.target.value)} maxLength={120} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="req-type">Rubro</Label>
                    <Input id="req-type" value={businessType} onChange={(e) => setBusinessType(e.target.value)} maxLength={80} placeholder="Ej.: ferretería" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="req-city">Ciudad</Label>
                    <Input id="req-city" value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} />
                  </div>
                </div>
                <p className="text-xs text-text-muted">Cada negocio tiene su propio plan y su propio cobro. Lo verás en «Cambiar de negocio».</p>
              </>
            ) : null}
            {kind === "more_branches" ? (
              <div className="space-y-2">
                <Label htmlFor="req-branches">¿Cuántas sucursales más?</Label>
                <Input id="req-branches" inputMode="numeric" value={branches} onChange={(e) => setBranches(e.target.value)} className="w-24" />
              </div>
            ) : null}
            {kind === "feature" ? (
              <div className="space-y-2">
                <Label htmlFor="req-feature">Función</Label>
                <Select id="req-feature" value={feature} onChange={(e) => setFeature(e.target.value)}>
                  {features.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="req-note">Nota (opcional)</Label>
              <Textarea id="req-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
            </div>
            {error || (problem && kind === "more_branches") ? (
              <p role="alert" className="text-sm font-semibold text-status-danger">
                {error ?? problem}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter className="flex-col-reverse sm:flex-row">
            <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" className="w-full sm:w-auto" disabled={Boolean(problem) || saving}>
              {saving ? "Enviando…" : "Enviar solicitud"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </SettingsCard>
  );
}
