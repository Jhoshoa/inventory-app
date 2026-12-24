"""Los trabajos diarios corren una sola vez aunque haya varios workers."""

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from src.infrastructure import scheduler as scheduler_module
from src.infrastructure.database.advisory_lock import lock_key, try_transaction_lock
from src.infrastructure.database.models import StoreModel
from src.presentation import dependencies
from tests.conftest import IS_SQLITE


def _session_factory(db_session):
    return async_sessionmaker(db_session.bind, expire_on_commit=False)


async def test_lock_key_is_stable_and_distinct():
    assert lock_key("scheduler:expire_trials") == lock_key("scheduler:expire_trials")
    assert lock_key("scheduler:expire_trials") != lock_key("scheduler:archive_stores")


async def test_run_locked_job_runs_the_job_and_commits(db_session):
    async def job(session):
        store = await session.get(StoreModel, dependencies.DEV_STORE_ID)
        store.name = "Renombrada por el trabajo"
        return 7

    result = await scheduler_module.run_locked_job("test_job", job, _session_factory(db_session))

    assert result == 7
    db_session.expire_all()
    name = (await db_session.execute(select(StoreModel.name).where(StoreModel.id == dependencies.DEV_STORE_ID))).scalar()
    assert name == "Renombrada por el trabajo"


async def test_run_locked_job_skips_when_another_worker_holds_the_lock(db_session, monkeypatch):
    calls = []

    async def job(session):
        calls.append(1)
        return 1

    async def lock_taken(_session, _name):
        return False

    monkeypatch.setattr(scheduler_module, "try_transaction_lock", lock_taken)

    result = await scheduler_module.run_locked_job("test_job", job, _session_factory(db_session))

    assert result is None
    assert calls == []


async def test_run_locked_job_rolls_back_when_the_job_fails(db_session):
    async def job(session):
        store = await session.get(StoreModel, dependencies.DEV_STORE_ID)
        store.name = "No deberia quedar"
        await session.flush()
        raise RuntimeError("boom")

    result = await scheduler_module.run_locked_job("test_job", job, _session_factory(db_session))

    assert result is None
    db_session.expire_all()
    name = (await db_session.execute(select(StoreModel.name).where(StoreModel.id == dependencies.DEV_STORE_ID))).scalar()
    assert name == "Dev Store"


@pytest.mark.skipif(IS_SQLITE, reason="El bloqueo real solo existe en Postgres")
async def test_postgres_lock_is_exclusive_until_the_transaction_ends(db_session):
    factory = _session_factory(db_session)
    async with factory() as first, factory() as second:
        assert await try_transaction_lock(first, "scheduler:exclusive") is True
        assert await try_transaction_lock(second, "scheduler:exclusive") is False
        await first.commit()
        assert await try_transaction_lock(second, "scheduler:exclusive") is True
        await second.rollback()


@pytest.mark.skipif(IS_SQLITE, reason="El bloqueo real solo existe en Postgres")
async def test_two_workers_at_once_run_the_job_only_once(db_session):
    import asyncio

    factory = _session_factory(db_session)
    started = asyncio.Event()
    release = asyncio.Event()
    runs = []

    async def slow_job(session):
        runs.append(1)
        started.set()
        await release.wait()
        return 1

    first = asyncio.create_task(scheduler_module.run_locked_job("concurrent", slow_job, factory))
    await started.wait()
    second_result = await scheduler_module.run_locked_job("concurrent", slow_job, factory)
    release.set()
    first_result = await first

    assert first_result == 1
    assert second_result is None
    assert runs == [1]


def test_the_daily_stock_reconciliation_is_scheduled(monkeypatch):
    added = {}
    monkeypatch.setattr(scheduler_module.scheduler, "add_job", lambda func, trigger, **kw: added.setdefault(kw["id"], kw))
    monkeypatch.setattr(scheduler_module.scheduler, "start", lambda: None)
    scheduler_module.start_scheduler()
    assert (added["reconcile_stock"]["hour"], added["reconcile_stock"]["minute"]) == (8, 20)
    assert (added["reconcile_memberships"]["hour"], added["reconcile_memberships"]["minute"]) == (8, 25)
    assert (added["reconcile_billing"]["hour"], added["reconcile_billing"]["minute"]) == (8, 30)
