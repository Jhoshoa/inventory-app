import type { ApiResult } from "@/lib/api/client";
import type { UserInvitationListResponse, UserListResponse } from "@inventory/core/team/users";

// Los tipos viven en packages/core (plan móvil F3).
export type { UserRoleValue, InvitationStatus, UserResponse, UserListResponse, UserInvitationResponse, UserInvitationCreated, UserInvitationListResponse, InviteCashierFormValues, InviteCashierState, UserActionState, AcceptInvitationFormValues, AcceptInvitationState } from "@inventory/core/team/users";

export type UserListResult = ApiResult<UserListResponse>;
export type UserInvitationListResult = ApiResult<UserInvitationListResponse>;
