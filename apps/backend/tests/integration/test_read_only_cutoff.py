"""stores.read_only_since: el corte de las ventas sin conexion (PLAN.md §7).

Los trabajos diarios guardan cuando vencio la prueba o la gracia (no cuando
corrieron), la suspension manual guarda la hora en que ocurrio sin pisar un
corte anterior, y la reactivacion lo borra.
"""

from datetime import UTC, datetime, timedelta

from src.application.use_cases.trials.expire_trials import ExpireTrialsUseCase
from src.application.use_cases.trials.process_grace_period import ProcessGracePeriodUseCase
from src.config.settings import settings
from src.infrastructure.database.models import StoreModel
from src.infrastructure.database.repositories.store_repository import StoreRepository
from src.presentation import dependencies


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


async def _reload(db_session) -> StoreModel:
    db_session.expire_all()
    return await db_session.get(StoreModel, dependencies.DEV_STORE_ID)


async def test_trial_job_records_when_the_trial_ended(db_session):
    ended = datetime.now(UTC) - timedelta(hours=20)
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    store.subscription_status = "trial"
    store.access_status = "active"
    store.trial_expires_at = ended
    await db_session.commit()

    await ExpireTrialsUseCase(StoreRepository(db_session)).execute()
    await db_session.commit()

    refreshed = await _reload(db_session)
    assert refreshed.access_status == "suspended"
    assert abs(_utc(refreshed.read_only_since) - ended) < timedelta(seconds=1)


async def test_grace_job_records_when_grace_ended(db_session, monkeypatch):
    monkeypatch.setattr(settings, "GRACE_PERIOD_DAYS", 7)
    started = datetime.now(UTC) - timedelta(days=10)
    store = await db_session.get(StoreModel, dependencies.DEV_STORE_ID)
    store.subscription_status = "past_due"
    store.access_status = "active"
    store.grace_period_started_at = started
    await db_session.commit()

    await ProcessGracePeriodUseCase(StoreRepository(db_session)).execute()
    await db_session.commit()

    refreshed = await _reload(db_session)
    assert abs(_utc(refreshed.read_only_since) - (started + timedelta(days=7))) < timedelta(seconds=1)


async def test_manual_suspension_records_now_but_keeps_an_earlier_cutoff(db_session):
    repo = StoreRepository(db_session)

    await repo.update_access_status(dependencies.DEV_STORE_ID, "suspended")
    await db_session.commit()
    first = _utc((await _reload(db_session)).read_only_since)
    assert datetime.now(UTC) - first < timedelta(minutes=1)

    earlier = datetime.now(UTC) - timedelta(days=4)
    store = await _reload(db_session)
    store.read_only_since = earlier
    await db_session.commit()
    await repo.update_access_status(dependencies.DEV_STORE_ID, "suspended")
    await db_session.commit()

    assert abs(_utc((await _reload(db_session)).read_only_since) - earlier) < timedelta(seconds=1)


async def test_mark_read_only_since_does_not_move_an_existing_cutoff(db_session):
    repo = StoreRepository(db_session)
    first = datetime.now(UTC) - timedelta(days=2)

    await repo.mark_read_only_since(dependencies.DEV_STORE_ID, first)
    await repo.mark_read_only_since(dependencies.DEV_STORE_ID, datetime.now(UTC))
    await db_session.commit()

    assert abs(_utc((await _reload(db_session)).read_only_since) - first) < timedelta(seconds=1)


async def test_reactivation_clears_the_cutoff(db_session):
    repo = StoreRepository(db_session)
    await repo.update_access_status(dependencies.DEV_STORE_ID, "suspended")
    await db_session.commit()

    await repo.update_access_status(dependencies.DEV_STORE_ID, "active")
    await db_session.commit()

    refreshed = await _reload(db_session)
    assert refreshed.read_only_since is None
    assert refreshed.is_active is True
