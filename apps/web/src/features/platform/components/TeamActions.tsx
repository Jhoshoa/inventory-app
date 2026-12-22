"use client";

import { useState } from "react";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PLATFORM_ROLE_TEXT } from "@/components/layout/SpaceSwitcher";
import { addTeamMember, changeTeamRole, removeTeamMember } from "../actions";
import type { TeamMember } from "../types";
import { ReasonDialog } from "./ReasonActions";

const ROLE_HELP: Record<string, string> = {
  admin: "Todo, incluido el equipo, funciones, bloqueos y precios.",
  billing: "Registra y anula pagos, cambia plan y precio especial, extiende gracia.",
  support: "Solo ve, y extiende la gracia hasta 7 días.",
};
const ROLES = ["support", "billing", "admin"] as const;

function RolePicker({ value, onChange, id }: { value: string; onChange: (role: string) => void; id: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Rol</Label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-control border border-app-border bg-app-surface px-3 text-sm text-text-body"
      >
        {ROLES.map((role) => (
          <option key={role} value={role}>
            {PLATFORM_ROLE_TEXT[role]}
          </option>
        ))}
      </select>
      <p className="text-xs text-text-muted">{ROLE_HELP[value]}</p>
    </div>
  );
}

export function AddTeamMemberButton() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support");
  const valid = /^\S+@\S+\.\S+$/.test(email.trim());
  return (
    <>
      <Button onClick={() => setOpen(true)} className="h-11">
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        Sumar persona
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Sumar persona al equipo"
        description="La persona primero crea su cuenta en la app (como cualquier dueño). Aquí se le da un rol de plataforma; el cambio vale desde su siguiente acción."
        placeholder="Ej.: ayudará con los cobros"
        confirmLabel="Sumar"
        extraReady={valid}
        onSubmit={(reason) => addTeamMember(email.trim(), role, reason)}
        success={`${email.trim()} ya es parte del equipo`}
      >
        <div className="space-y-2">
          <Label htmlFor="team-email">Correo de su cuenta</Label>
          <Input id="team-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={255} />
        </div>
        <RolePicker id="team-role" value={role} onChange={setRole} />
      </ReasonDialog>
    </>
  );
}

export function ChangeRoleButton({ member }: { member: TeamMember }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<string>(member.role);
  return (
    <>
      <Button variant="secondary" className="h-9 px-3 text-sm" onClick={() => setOpen(true)}>
        Cambiar rol
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={`Cambiar rol de ${member.full_name || member.email}`}
        placeholder="Ej.: ahora también cobra"
        confirmLabel="Cambiar rol"
        extraReady={role !== member.role}
        onSubmit={(reason) => changeTeamRole(member.id, role, reason)}
        success="Rol cambiado"
      >
        <RolePicker id={`role-${member.id}`} value={role} onChange={setRole} />
      </ReasonDialog>
    </>
  );
}

export function RemoveMemberButton({ member }: { member: TeamMember }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" className="h-9 px-2 text-sm text-status-danger hover:text-status-danger" onClick={() => setOpen(true)}>
        Quitar acceso
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title="Quitar acceso a Plataforma"
        description={
          <>
            {member.email} deja de ver Plataforma desde su siguiente acción. Su cuenta y su tienda siguen igual.
            {member.is_me ? " Eres tú: saldrás de Plataforma." : ""}
          </>
        }
        placeholder="Ej.: dejó el equipo"
        confirmLabel="Quitar acceso"
        danger
        onSubmit={(reason) => removeTeamMember(member.id, reason)}
        success="Acceso quitado"
      />
    </>
  );
}
