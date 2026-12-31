import logging
from uuid import uuid4

from fastapi import APIRouter, Depends, Request

from src.application.dto.lead_dto import LeadCreateDTO, LeadResponseDTO
from src.application.use_cases.leads.create_lead import (
    CreateLeadInput,
    CreateLeadUseCase,
)
from src.infrastructure.database.repositories.lead_repository import LeadRepository
from src.infrastructure.services.rate_limit.in_memory_rate_limiter import (
    lead_rate_limiter,
)
from src.presentation.dependencies import get_lead_repo
from src.presentation.client_ip import ip_key
from src.presentation.rate_limiting import enforce

router = APIRouter(prefix="/public", tags=["public"])
logger = logging.getLogger(__name__)


def _client_ip(request: Request) -> str:
    """La IP real del cliente, lista para contar límites (ver presentation/client_ip.py)."""
    return ip_key(request)


@router.post("/leads", response_model=LeadResponseDTO, status_code=201)
async def create_lead(
    dto: LeadCreateDTO,
    request: Request,
    repo: LeadRepository = Depends(get_lead_repo),
):
    enforce(
        lead_rate_limiter,
        _client_ip(request),
        "Ya recibimos varios mensajes desde tu conexión. Intenta de nuevo en {wait}.",
        kind="lead",
    )

    if dto.is_spam:
        # Respuesta identica a la de exito para no revelar la deteccion de spam
        # a un bot, pero sin persistir nada.
        logger.info("Lead descartado por honeypot")
        return LeadResponseDTO(id=uuid4(), name=dto.name)

    lead = await CreateLeadUseCase(repo).execute(
        CreateLeadInput(
            name=dto.name,
            phone=dto.phone,
            store_name=dto.store_name,
            email=dto.email,
            business_type=dto.business_type,
            message=dto.message,
            source_page=dto.source_page,
        )
    )
    return LeadResponseDTO(id=lead.id, name=lead.name)
