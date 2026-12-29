import logging
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool
from supabase_auth.errors import AuthApiError, AuthRetryableError

from src.domain.entities.store_permissions import StorePermission
from src.application.dto.auth_dto import AuthResponseDTO
from src.application.dto.user_invitation_dto import (
    AcceptInvitationAsMemberDTO,
    AcceptInvitationWithPasswordDTO,
    AcceptUserInvitationDTO,
    CreateUserInvitationDTO,
    UserInvitationCreatedDTO,
    UserInvitationListResponseDTO,
    UserInvitationPreviewDTO,
    UserInvitationResponseDTO,
)
from src.application.exceptions import ConflictError, UnauthorizedError
from src.application.use_cases.auth.session_store import choose_session_store
from src.application.use_cases.user_invitations.accept_invitation_as_member import (
    AcceptInvitationAsMemberInput,
    AcceptInvitationAsMemberUseCase,
)
from src.application.use_cases.user_invitations.accept_user_invitation import (
    AcceptUserInvitationInput,
    AcceptUserInvitationUseCase,
)
from src.application.use_cases.branches.store_feature import manager_role_allowed
from src.application.use_cases.user_invitations.create_user_invitation import (
    CreateUserInvitationInput,
    CreateUserInvitationUseCase,
    hash_token,
)
from src.application.use_cases.users.person_branches import (
    apply_invitation_branches,
    check_role_allowed,
    invitation_branches,
)
from src.application.use_cases.user_invitations.list_user_invitations import (
    ListUserInvitationsInput,
    ListUserInvitationsUseCase,
)
from src.application.use_cases.user_invitations.preview_user_invitation import (
    PreviewUserInvitationInput,
    PreviewUserInvitationUseCase,
)
from src.application.use_cases.user_invitations.resend_user_invitation import (
    ResendUserInvitationInput,
    ResendUserInvitationUseCase,
)
from src.application.use_cases.user_invitations.revoke_user_invitation import (
    RevokeUserInvitationInput,
    RevokeUserInvitationUseCase,
)
from src.config.settings import settings
from src.infrastructure.auth.supabase_client import (
    get_supabase_admin_client,
    get_supabase_client,
)
from src.infrastructure.database.repositories.membership_repository import MembershipRepository
from src.infrastructure.database.repositories.plan_repository import PlanRepository
from src.infrastructure.database.repositories.store_feature_repository import StoreFeatureRepository
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.infrastructure.database.repositories.user_invitation_repository import (
    UserInvitationRepository,
)
from src.infrastructure.database.repositories.user_repository import UserRepository
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    invitation_accept_rate_limiter,
)
from src.application.use_cases.user_invitations.accept_user_invitation import pending_invitation
from src.infrastructure.auth.password import verify_password
from src.presentation.api.v1._auth_errors import translate_auth_error
from src.domain.entities.countries import store_locale_fields
from src.presentation.api.v1.session_payload import chosen_store_response
from src.presentation.dependencies import (
    get_current_user,
    get_email_sender,
    get_membership_repo,
    get_plan_repo,
    get_store_feature_repo,
    get_store_repo,
    get_user_invitation_repo,
    get_user_repo,
    require_permission,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/user-invitations", tags=["user-invitations"])


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@router.post("", response_model=UserInvitationCreatedDTO, status_code=201)
async def create_user_invitation(
    dto: CreateUserInvitationDTO,
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    email_sender=Depends(get_email_sender),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
    plans: PlanRepository = Depends(get_plan_repo),
    features: StoreFeatureRepository = Depends(get_store_feature_repo),
):
    role = dto.role.value
    if role == "manager":
        check_role_allowed(role, await manager_role_allowed(store_repo, plans, features, current_user.store_id))
    # Se valida antes de enviar el correo: una sucursal que ya no está no llega a la invitación.
    branches = await invitation_branches(membership_repo, current_user.store_id, role, dto.branch_ids)
    result = await CreateUserInvitationUseCase(
        invitation_repo, user_repo, store_repo, email_sender, membership_repo
    ).execute(
        CreateUserInvitationInput(
            store_id=current_user.store_id,
            invited_by_user_id=current_user.id,
            invited_by_name=current_user.full_name or current_user.email,
            email=dto.email,
            role=dto.role.value,
        )
    )
    if branches:
        await invitation_repo.set_branches(result.invitation.id, current_user.store_id, branches)
    response = UserInvitationCreatedDTO.model_validate(result.invitation)
    response.branch_ids = branches
    # Sin correo (EMAIL_ENABLED=false) la persona no recibe nada: el dueño ve el enlace
    # para compartirlo. En DEBUG también, para probar sin abrir Mailpit.
    if settings.DEBUG or not email_sender.enabled:
        response.dev_invite_url = f"{settings.FRONTEND_URL}/invite/{result.raw_token}"
    return response


@router.get("", response_model=UserInvitationListResponseDTO)
async def list_user_invitations(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
):
    items, total = await ListUserInvitationsUseCase(invitation_repo).execute(
        ListUserInvitationsInput(store_id=current_user.store_id, limit=limit, offset=offset)
    )
    branches = await invitation_repo.branches_by_invitation([item.id for item in items])
    rows = [
        UserInvitationResponseDTO.model_validate(item).model_copy(update={"branch_ids": branches.get(item.id, [])})
        for item in items
    ]
    return UserInvitationListResponseDTO(items=rows, total=total, limit=limit, offset=offset)


@router.post("/{invitation_id}/revoke", response_model=UserInvitationResponseDTO)
async def revoke_user_invitation(
    invitation_id: UUID,
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
):
    return await RevokeUserInvitationUseCase(invitation_repo).execute(
        RevokeUserInvitationInput(store_id=current_user.store_id, invitation_id=invitation_id)
    )


@router.post("/{invitation_id}/resend", response_model=UserInvitationCreatedDTO)
async def resend_user_invitation(
    invitation_id: UUID,
    current_user=Depends(require_permission(StorePermission.PEOPLE_MANAGE)),
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    email_sender=Depends(get_email_sender),
    user_repo: UserRepository = Depends(get_user_repo),
):
    result = await ResendUserInvitationUseCase(invitation_repo, store_repo, email_sender, user_repo).execute(
        ResendUserInvitationInput(
            store_id=current_user.store_id,
            invitation_id=invitation_id,
            invited_by_name=current_user.full_name or current_user.email,
        )
    )
    response = UserInvitationCreatedDTO.model_validate(result.invitation)
    # Sin correo (EMAIL_ENABLED=false) la persona no recibe nada: el dueño ve el enlace
    # para compartirlo. En DEBUG también, para probar sin abrir Mailpit.
    if settings.DEBUG or not email_sender.enabled:
        response.dev_invite_url = f"{settings.FRONTEND_URL}/invite/{result.raw_token}"
    return response


@router.get("/preview/{token}", response_model=UserInvitationPreviewDTO)
async def preview_user_invitation(
    token: str,
    request: Request,
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    user_repo: UserRepository = Depends(get_user_repo),
):
    if not invitation_accept_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiados intentos. Intenta nuevamente en unos minutos.")

    result = await PreviewUserInvitationUseCase(invitation_repo, store_repo, user_repo).execute(
        PreviewUserInvitationInput(token=token)
    )
    return UserInvitationPreviewDTO(
        email=result.email,
        store_name=result.store_name,
        role=result.role,
        status=result.status,
        expires_at=result.expires_at,
        invited_by_name=result.invited_by_name,
        # Ya usa la app (Fase 2): la pantalla pide entrar con su cuenta en vez de crear otra.
        existing_account=result.status == "pending" and await user_repo.get_by_email(result.email) is not None,
    )


async def _join_store(
    token: str,
    user_id: UUID,
    access_token: str,
    refresh_token: str,
    invitation_repo: UserInvitationRepository,
    user_repo: UserRepository,
    store_repo: StoreRepository,
    membership_repo: MembershipRepository,
) -> AuthResponseDTO:
    """Suma la cuenta a la tienda invitada y devuelve la sesión ya en ella (o en otra suya
    si la nueva no se puede abrir ahora, p. ej. bloqueada)."""
    invitation = await invitation_repo.get_by_token_hash(hash_token(token))
    try:
        membership = await AcceptInvitationAsMemberUseCase(invitation_repo, user_repo, membership_repo).execute(
            AcceptInvitationAsMemberInput(token=token, user_id=user_id)
        )
    except IntegrityError as exc:
        # Dos aceptaciones a la vez (doble toque): la segunda no crea otra membresía.
        raise ConflictError("Esta invitación ya fue utilizada") from exc
    if invitation is not None:
        # Fase 3c: en las sucursales de la invitación, en la misma transacción.
        await apply_invitation_branches(invitation_repo, membership_repo, invitation, user_id)
    user = await user_repo.get_by_id(user_id)
    chosen = await choose_session_store(
        membership_repo,
        store_repo,
        user_id=user_id,
        home_store_id=user.store_id if user else None,
        requested_store_id=membership.store_id,
    )
    logger.info(
        "invitation.accepted_by_existing_account",
        extra={"user_id": str(user_id), "store_id": str(membership.store_id)},
    )
    return await chosen_store_response(access_token, refresh_token, user, chosen, membership_repo)


@router.post("/accept-existing")
async def accept_user_invitation_as_member(
    dto: AcceptInvitationAsMemberDTO,
    request: Request,
    raw_user: dict = Depends(get_current_user),
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    """Aceptar con la sesión ya iniciada (p. ej. quien entra con Google). Los tokens no
    cambian: devuelve solo el `user` de la sesión en la tienda nueva."""
    if not invitation_accept_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiados intentos. Intenta nuevamente en unos minutos.")
    response = await _join_store(
        dto.token, UUID(str(raw_user["id"])), "", "", invitation_repo, user_repo, store_repo, membership_repo
    )
    return {"user": response.user}


@router.post("/accept-with-password", response_model=AuthResponseDTO)
async def accept_user_invitation_with_password(
    dto: AcceptInvitationWithPasswordDTO,
    request: Request,
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    """Aceptar con la contraseña de la cuenta que ya tiene, sin entrar antes (Fase 2). La
    cuenta es siempre la del correo invitado: nunca otra. Sirve también a quien ya no
    trabaja en ninguna tienda (no podría entrar para aceptar)."""
    if not invitation_accept_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiados intentos. Intenta nuevamente en unos minutos.")
    invitation = await pending_invitation(invitation_repo, dto.token, datetime.now(UTC))

    if settings.DEBUG:
        found = await user_repo.get_by_email_with_password(invitation.email)
        if not found or not found[1] or not verify_password(dto.password, found[1]):
            raise UnauthorizedError("Credenciales inválidas")
        user_id, access_token, refresh_token = found[0].id, str(found[0].id), "dev-refresh-123"
    else:
        try:
            signed_in = await run_in_threadpool(
                get_supabase_client().auth.sign_in_with_password,
                {"email": invitation.email, "password": dto.password},
            )
        except (AuthApiError, AuthRetryableError) as exc:
            raise translate_auth_error(exc, action="login") from exc
        user_id = UUID(str(signed_in.user.id))
        access_token, refresh_token = signed_in.session.access_token, signed_in.session.refresh_token

    return await _join_store(
        dto.token, user_id, access_token, refresh_token, invitation_repo, user_repo, store_repo, membership_repo
    )


@router.post("/accept", response_model=AuthResponseDTO)
async def accept_user_invitation(
    dto: AcceptUserInvitationDTO,
    request: Request,
    invitation_repo: UserInvitationRepository = Depends(get_user_invitation_repo),
    user_repo: UserRepository = Depends(get_user_repo),
    store_repo: StoreRepository = Depends(get_store_repo),
    membership_repo: MembershipRepository = Depends(get_membership_repo),
):
    if not invitation_accept_rate_limiter.is_allowed(_client_ip(request)):
        raise HTTPException(status_code=429, detail="Demasiados intentos. Intenta nuevamente en unos minutos.")

    invitation = await invitation_repo.get_by_token_hash(hash_token(dto.token))
    user = await AcceptUserInvitationUseCase(invitation_repo, user_repo).execute(
        AcceptUserInvitationInput(token=dto.token, full_name=dto.full_name, password=dto.password)
    )
    if invitation is not None:
        # Fase 3c: la membresía (creada con la Principal) va a sus sucursales.
        await apply_invitation_branches(invitation_repo, membership_repo, invitation, user.id)
    store = await store_repo.get_by_id(user.store_id)
    user_payload = {
        "id": str(user.id),
        "email": user.email,
        "store_id": str(user.store_id),
        "store_name": store.name if store else None,
        "full_name": user.full_name,
        "role": user.role,
        **store_locale_fields(store),
    }

    if settings.DEBUG:
        return AuthResponseDTO(
            access_token=str(user.id),
            refresh_token="dev-refresh-123",
            user=user_payload,
        )

    try:
        admin_client = get_supabase_admin_client()
        # Las llamadas a Supabase bloquean: en un hilo, para no frenar al resto de la API.
        await run_in_threadpool(
            admin_client.auth.admin.create_user,
            {
                # El mismo id que la persona en la app: al entrar despues, la API la
                # busca por el id de Auth. Con otro id el login fallaba (correo repetido).
                "id": str(user.id),
                "email": user.email,
                "password": dto.password,
                "email_confirm": True,
                "user_metadata": {
                    "full_name": user.full_name,
                    "role": user.role,
                    "store_id": str(user.store_id),
                    "store_name": store.name if store else None,
                },
            },
        )
        supabase = get_supabase_client()
        session_response = await run_in_threadpool(
            supabase.auth.sign_in_with_password,
            {"email": user.email, "password": dto.password},
        )
        session = session_response.session
    except Exception:
        logger.exception("Error creando la cuenta de Supabase para una invitacion aceptada")
        session = None

    if not session:
        raise HTTPException(
            status_code=502,
            detail="Tu cuenta fue creada pero no se pudo iniciar sesión automáticamente. Intenta iniciar sesión.",
        )
    return AuthResponseDTO(
        access_token=session.access_token,
        refresh_token=session.refresh_token,
        user=user_payload,
    )
