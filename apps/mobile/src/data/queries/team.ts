import type { Branch, BranchList } from "@inventory/core/team/branches";
import type { UserInvitationCreated, UserInvitationListResponse, UserListResponse, UserResponse, UserRoleValue } from "@inventory/core/team/users";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/data/api";
import { useScopeKey } from "./home";

// Equipo y sucursales en el celular (plan móvil F3): los mismos pedidos que la web.

export function useUsers() {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["users", ...scope],
    queryFn: ({ signal }) => api.request<UserListResponse>("/users?limit=100&offset=0", { signal }),
    enabled: !!scope[0],
  });
}

export function useInvitations() {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["invitations", ...scope],
    queryFn: ({ signal }) => api.request<UserInvitationListResponse>("/user-invitations?limit=100&offset=0", { signal }),
    enabled: !!scope[0],
  });
}

export function useBranchList(enabled = true) {
  const scope = useScopeKey();
  return useQuery({
    queryKey: ["branch-list", ...scope],
    queryFn: ({ signal }) => api.request<BranchList>("/branches", { signal }),
    enabled: enabled && !!scope[0],
  });
}

function useTeamMutation<TInput, TOutput>(request: (input: TInput) => Promise<TOutput>, keys: string[]) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: async () => {
      await Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
  });
}

export interface InviteInput {
  email: string;
  role: UserRoleValue;
  branch_ids: string[];
}

/** El POST de la invitación como el de la web: sucursales solo para Encargado o Cajero. */
export function invitationBody(input: InviteInput) {
  return {
    email: input.email.trim(),
    role: input.role,
    ...(input.role !== "owner" && input.branch_ids.length ? { branch_ids: input.branch_ids } : {}),
  };
}

export function useInvite() {
  return useTeamMutation((input: InviteInput) => api.request<UserInvitationCreated>("/user-invitations", { method: "POST", body: invitationBody(input) }), ["invitations"]);
}

export function useInvitationAction() {
  return useTeamMutation(
    ({ id, action }: { id: string; action: "revoke" | "resend" }) => api.request<unknown>(`/user-invitations/${id}/${action}`, { method: "POST" }),
    ["invitations"],
  );
}

export function useUserRole() {
  return useTeamMutation(({ id, role }: { id: string; role: UserRoleValue }) => api.request<UserResponse>(`/users/${id}/role`, { method: "PATCH", body: { role } }), ["users"]);
}

export function useUserStatus() {
  return useTeamMutation(
    ({ id, active }: { id: string; active: boolean }) => api.request<UserResponse>(`/users/${id}/status`, { method: "PATCH", body: { is_active: active } }),
    ["users"],
  );
}

export function useUserBranches() {
  return useTeamMutation(
    ({ id, branchIds }: { id: string; branchIds: string[] }) =>
      api.request<{ branch_ids: string[] }>(`/users/${encodeURIComponent(id)}/branches`, { method: "PUT", body: { branch_ids: branchIds } }),
    ["users"],
  );
}

export interface BranchFields {
  name: string;
  address: string;
  phone: string;
}

/** Igual que la web: los tres campos, recortados (vacío borra la dirección o el teléfono). */
export function branchBody(values: BranchFields) {
  return { name: values.name.trim(), address: values.address.trim(), phone: values.phone.trim() };
}

export function useSaveBranch() {
  return useTeamMutation(
    ({ id, values }: { id?: string; values: BranchFields }) =>
      id ? api.request<Branch>(`/branches/${encodeURIComponent(id)}`, { method: "PATCH", body: branchBody(values) }) : api.request<Branch>("/branches", { method: "POST", body: branchBody(values) }),
    ["branch-list", "my-branches", "report-branches"],
  );
}

export function useBranchActive() {
  return useTeamMutation(
    ({ id, active }: { id: string; active: boolean }) => api.request<Branch>(`/branches/${encodeURIComponent(id)}/${active ? "activate" : "deactivate"}`, { method: "POST" }),
    ["branch-list", "my-branches", "report-branches"],
  );
}
