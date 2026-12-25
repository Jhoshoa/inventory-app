"use client";

import { useRouter } from "next/navigation";
import { useStoreFormat } from "@/lib/format/StoreFormatProvider";
import { useId, useState } from "react";
import { MapPin, MoreHorizontal, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogBody, DialogFooter, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { WriteAction } from "@/features/subscription/components/WriteAction";
import { createBranchAction, setBranchActiveAction, updateBranchAction, type BranchFields } from "../actions";
import {
  BRANCH_ADDRESS_MAX,
  BRANCH_NAME_MAX,
  BRANCH_PHONE_MAX,
  branchTodayText,
  branchUsageText,
  canAddBranch,
} from "../list";
import type { Branch, BranchList } from "../types";

type Editing = { kind: "new" } | { kind: "edit"; branch: Branch };
type Toggling = { branch: Branch; active: boolean };

/**
 * Configuración → Sucursales (mockup M3, Fase 3b): cada local con cómo va hoy, agregar
 * (con la función y dentro del límite), editar y desactivar. La Principal no se
 * desactiva; ninguna se borra (las ventas viejas la siguen nombrando).
 */
export function BranchesManager({ list, currentBranchId }: { list: BranchList; currentBranchId: string | null }) {
  const { formatCurrency } = useStoreFormat();
  const router = useRouter();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [toggling, setToggling] = useState<Toggling | null>(null);
  const canAdd = canAddBranch(list);
  const atLimit = list.multi_branch.active && !canAdd;

  async function toggle({ branch, active }: Toggling) {
    const result = await setBranchActiveAction(branch.id, active);
    if (!result.ok) {
      toast.error(result.message);
      throw new Error(result.message);
    }
    toast.success(active ? `${branch.name} está activa otra vez` : `${branch.name} quedó desactivada`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">{branchUsageText(list)}</p>
        {canAdd ? (
          <WriteAction action="Agregar sucursal">
            <Button onClick={() => setEditing({ kind: "new" })}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Agregar sucursal
            </Button>
          </WriteAction>
        ) : null}
      </div>

      <ul className="divide-y divide-app-border overflow-hidden rounded-card border border-app-border bg-app-surface">
        {list.items.map((branch) => (
          <li key={branch.id} className={`flex items-center gap-3 px-4 py-3 ${branch.is_active ? "" : "opacity-70"}`}>
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-brand-50 text-brand-700"
              aria-hidden="true"
            >
              <MapPin className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[15px] font-semibold text-text-strong">
                <span className="truncate">{branch.name}</span>
                {branch.is_primary && branch.name.trim().toLowerCase() !== "principal" ? (
                  <span className="rounded-full bg-app-surface-muted px-2 py-0.5 text-[11px] font-bold text-text-body">Principal</span>
                ) : null}
                {branch.id === currentBranchId ? (
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700">Estás aquí</span>
                ) : null}
              </p>
              <p className="truncate text-[13px] text-text-muted">{branchTodayText(branch, formatCurrency)}</p>
              {branch.address && branch.is_active ? (
                <p className="truncate text-[13px] text-text-muted">{branch.address}</p>
              ) : null}
            </div>
            {list.can_manage ? (
              <BranchMenu
                branch={branch}
                canActivate={canAdd}
                onEdit={() => setEditing({ kind: "edit", branch })}
                onToggle={(active) => setToggling({ branch, active })}
              />
            ) : null}
          </li>
        ))}
      </ul>

      {atLimit && list.multi_branch.limit !== null ? (
        <p className="rounded-card border border-app-border bg-app-surface px-4 py-3 text-sm text-text-muted">
          Tu plan permite hasta {list.multi_branch.limit} sucursales activas. Para agregar otra, desactiva una o escríbenos
          para ampliarlo.
        </p>
      ) : null}
      {!list.multi_branch.active ? (
        <p className="rounded-card border border-app-border bg-app-surface px-4 py-3 text-sm text-text-muted">
          Tu plan no incluye Multi-sucursal: puedes ver y editar tus sucursales, pero no agregar ni activar otras.
        </p>
      ) : null}

      <BranchForm
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={toggling !== null}
        onOpenChange={(open) => !open && setToggling(null)}
        title={toggling?.active ? `¿Activar ${toggling.branch.name}?` : `¿Desactivar ${toggling?.branch.name ?? ""}?`}
        description={
          toggling?.active
            ? "Vuelve a aparecer para vender, con su stock y su caja."
            : "Nadie podrá vender ni abrir caja ahí. Sus ventas y reportes se conservan y puedes volver a activarla."
        }
        confirmLabel={toggling?.active ? "Activar" : "Desactivar"}
        pendingLabel={toggling?.active ? "Activando…" : "Desactivando…"}
        variant={toggling?.active ? "primary" : "danger"}
        onConfirm={() => (toggling ? toggle(toggling) : undefined)}
      />
    </div>
  );
}

function BranchMenu({
  branch,
  canActivate,
  onEdit,
  onToggle,
}: {
  branch: Branch;
  canActivate: boolean;
  onEdit: () => void;
  onToggle: (active: boolean) => void;
}) {
  return (
    <WriteAction action="Editar sucursal">
      <Menu
        label={`Acciones de ${branch.name}`}
        triggerClassName="flex h-10 w-10 items-center justify-center rounded-control text-text-muted hover:bg-app-surface-muted"
        trigger={<MoreHorizontal className="h-5 w-5" aria-hidden="true" />}
      >
        <MenuItem onSelect={onEdit}>Editar</MenuItem>
        {branch.is_primary ? null : branch.is_active ? (
          <MenuItem tone="danger" onSelect={() => onToggle(false)}>
            Desactivar
          </MenuItem>
        ) : canActivate ? (
          <MenuItem onSelect={() => onToggle(true)}>Activar</MenuItem>
        ) : null}
      </Menu>
    </WriteAction>
  );
}

function BranchForm({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Un formulario nuevo cada vez que se abre (key): sin restos del anterior.
  const key = editing ? (editing.kind === "new" ? "new" : editing.branch.id) : "closed";
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && onClose()} position="sheet" size="sm">
      {editing ? <BranchFormBody key={key} editing={editing} onClose={onClose} onSaved={onSaved} /> : null}
    </Dialog>
  );
}

function BranchFormBody({ editing, onClose, onSaved }: { editing: Editing; onClose: () => void; onSaved: () => void }) {
  const id = useId();
  const initial = editing.kind === "edit" ? editing.branch : null;
  const [values, setValues] = useState<BranchFields>({
    name: initial?.name ?? "",
    address: initial?.address ?? "",
    phone: initial?.phone ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!values.name.trim()) {
      setError("Escribe el nombre de la sucursal");
      return;
    }
    setSaving(true);
    setError(null);
    const result =
      editing.kind === "new" ? await createBranchAction(values) : await updateBranchAction(editing.branch.id, values);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(editing.kind === "new" ? `Sucursal ${result.message} creada` : "Cambios guardados");
    onSaved();
  }

  const field = (name: keyof BranchFields) => ({
    id: `${id}-${name}`,
    value: values[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setValues((current) => ({ ...current, [name]: event.target.value })),
  });

  return (
    <form onSubmit={submit} noValidate>
      <DialogTitle close>{editing.kind === "new" ? "Agregar sucursal" : `Editar ${editing.branch.name}`}</DialogTitle>
      <DialogBody className="flex flex-col gap-3">
        {editing.kind === "new" ? (
          <p className="text-sm text-text-muted">
            Empieza sin stock ni caja. Los productos son los mismos; el stock de cada sucursal se carga aparte.
          </p>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`}>Nombre</Label>
          <Input {...field("name")} maxLength={BRANCH_NAME_MAX} placeholder="Ej.: Centro" autoFocus required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-address`}>Dirección (opcional)</Label>
          <Input {...field("address")} maxLength={BRANCH_ADDRESS_MAX} placeholder="Ej.: Av. Busch 120" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-phone`}>Teléfono (opcional)</Label>
          <Input {...field("phone")} maxLength={BRANCH_PHONE_MAX} inputMode="tel" />
        </div>
        {error ? (
          <p className="text-sm font-semibold text-status-danger" role="alert">
            {error}
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Guardando…" : editing.kind === "new" ? "Agregar" : "Guardar"}
        </Button>
      </DialogFooter>
    </form>
  );
}
