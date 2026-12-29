import { describe, expect, it } from "vitest";
import { friendlyUserError, initials, invitationText, lastLoginText, listedInvitations, sortTeam, teamChangeCopy, teamRoleOptions, type UserResponse } from "./users";

const NOW = Date.parse("2026-11-12T15:30:00Z");

describe("users list helpers", () => {
  it("makes initials from the name or the email", () => {
    expect(initials({ full_name: "Rosa Quispe", email: "rosa@x.com" })).toBe("RQ");
    expect(initials({ full_name: null, email: "luis.mamani@x.com" })).toBe("LM");
    expect(initials({ full_name: "", email: "ana@x.com" })).toBe("AN");
  });

  it("says when they last came in, in Bolivia time", () => {
    expect(lastLoginText("2026-11-12T15:28:00Z", NOW)).toBe("Ahora");
    expect(lastLoginText("2026-11-12T15:30:00Z".replace("15:30", "15:30"), NOW + 3 * 3_600_000)).toBe("Hoy 11:30");
    expect(lastLoginText("2026-11-11T13:10:00Z", NOW)).toBe("Ayer 09:10");
    expect(lastLoginText("2026-11-05T13:10:00Z", NOW)).toBe("05/11/2026");
    expect(lastLoginText(null, NOW)).toBe("Nunca entró");
  });

  it("explains invitations", () => {
    expect(invitationText({ status: "pending", expires_at: "2026-11-18T15:00:00Z" }, NOW)).toBe("Invitación pendiente · vence en 6 días");
    expect(invitationText({ status: "pending", expires_at: "2026-11-10T15:00:00Z" }, NOW)).toBe("Invitación vencida");
    expect(invitationText({ status: "revoked", expires_at: "2026-11-18T15:00:00Z" }, NOW)).toBe("Invitación revocada");
  });

  it("explains the last owner rule", () => {
    expect(friendlyUserError("No se puede remover el ultimo owner activo")).toBe("Siempre debe quedar al menos un dueño activo.");
  });
});

describe("cambios del equipo (web y app preguntan lo mismo)", () => {
  const user = (over: Partial<UserResponse>): UserResponse =>
    ({ id: "u", email: "x@t.test", store_id: "s", full_name: "Luis", role: "cashier", is_active: true, last_login_at: null, branch_ids: null, ...over }) as UserResponse;

  it("las opciones del ⋯ siguen el rol, y el encargado solo con la función", () => {
    expect(teamRoleOptions(user({ role: "owner" }), true).map((o) => o.label)).toEqual(["Quitar dueño"]);
    expect(teamRoleOptions(user({ role: "cashier" }), true).map((o) => o.label)).toEqual(["Hacer encargado", "Hacer dueño"]);
    expect(teamRoleOptions(user({ role: "cashier" }), false).map((o) => o.label)).toEqual(["Hacer dueño"]);
    expect(teamRoleOptions(user({ role: "manager" }), true).map((o) => o.label)).toEqual(["Hacer cajero", "Hacer dueño"]);
    expect(teamRoleOptions(user({ is_active: false }), true)).toEqual([]);
  });

  it("cada confirmación explica y marca lo que quita acceso", () => {
    expect(teamChangeCopy({ kind: "role", user: user({ role: "owner" }), role: "cashier" })).toMatchObject({ title: "¿Quitar dueño a Luis?", danger: true });
    expect(teamChangeCopy({ kind: "status", user: user({}), active: false })).toMatchObject({ label: "Desactivar", done: "Luis ya no puede entrar", danger: true });
    expect(teamChangeCopy({ kind: "revoke", invitation: { email: "a@t.test" } as never }).title).toBe("¿Revocar la invitación a a@t.test?");
  });

  it("tú primero, luego los activos por nombre; las invitaciones vencidas también se listan", () => {
    const list = [user({ id: "b", full_name: "Zoe" }), user({ id: "c", full_name: "Ana", is_active: false }), user({ id: "me", full_name: "Yo" }), user({ id: "d", full_name: "Beto" })];
    expect(sortTeam(list, "me").map((u) => u.id)).toEqual(["me", "d", "b", "c"]);
    expect(listedInvitations([{ status: "pending" }, { status: "expired" }, { status: "revoked" }, { status: "accepted" }]).map((i) => i.status)).toEqual(["pending", "expired"]);
  });
});
