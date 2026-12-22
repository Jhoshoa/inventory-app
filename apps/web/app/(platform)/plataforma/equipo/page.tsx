import { notFound } from "next/navigation";
import { DataFetchError } from "@/components/ui/DataFetchError";
import { PLATFORM_ROLE_TEXT } from "@/components/layout/SpaceSwitcher";
import { getPlatformMe, listTeam } from "@/features/platform/api";
import { Card, PageTitle } from "@/features/platform/components/parts";
import { AddTeamMemberButton, ChangeRoleButton, RemoveMemberButton } from "@/features/platform/components/TeamActions";
import { ago } from "@/features/platform/format";

/** Equipo (PLAN §5, §6.8): quién entra a Plataforma y con qué rol. Solo admin. */
export default async function TeamPage() {
  const me = await getPlatformMe();
  if (!me.ok || !me.data.permissions.includes("platform.team.manage")) notFound();
  const result = await listTeam();
  if (!result.ok) return <DataFetchError resource="el equipo" error={result.error.message} />;
  const members = result.data.items;
  const admins = members.filter((m) => m.role === "admin").length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle
          title="Equipo"
          description="Quién entra a Plataforma y qué puede hacer. Cada cambio queda en el Registro con su motivo."
        />
        <AddTeamMemberButton />
      </div>
      <Card>
        <ul className="flex flex-col divide-y divide-app-border">
          {members.map((member) => {
            const lastAdmin = member.role === "admin" && admins <= 1;
            return (
              <li key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-text-strong">
                    {member.full_name || member.email}
                    {member.is_me ? <span className="ml-2 text-xs font-normal text-text-muted">(tú)</span> : null}
                  </p>
                  <p className="truncate text-xs text-text-muted">
                    {member.email} · última entrada {member.last_login_at ? ago(member.last_login_at) : "nunca"}
                  </p>
                </div>
                <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700">
                  {PLATFORM_ROLE_TEXT[member.role] ?? member.role}
                </span>
                {lastAdmin ? (
                  <span className="text-xs text-text-muted">Único admin: no se puede quitar ni bajar</span>
                ) : (
                  <div className="flex gap-1">
                    <ChangeRoleButton member={member} />
                    <RemoveMemberButton member={member} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
