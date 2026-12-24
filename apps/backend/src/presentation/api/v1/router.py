from fastapi import APIRouter

from src.presentation.api.v1 import (
    auth,
    auth_recovery,
    billing,
    branches,
    platform,
    cash_movements,
    dashboard,
    exchange_rates,
    exports,
    me,
    product_categories,
    products,
    public_leads,
    public_storefront,
    reports,
    sales,
    stock_movements,
    stock_loads,
    stock_transfers,
    store,
    store_day,
    store_locations,
    storefront_requests,
    sync,
    user_invitations,
    users,
)

api_v1_router = APIRouter()
api_v1_router.include_router(product_categories.router)
api_v1_router.include_router(products.router)
api_v1_router.include_router(store_locations.router)
api_v1_router.include_router(sales.router)
api_v1_router.include_router(sync.router)
api_v1_router.include_router(auth.router)
api_v1_router.include_router(auth_recovery.router)
api_v1_router.include_router(store.router)
api_v1_router.include_router(store_day.router)
api_v1_router.include_router(exchange_rates.router)
api_v1_router.include_router(dashboard.router)
api_v1_router.include_router(reports.router)
api_v1_router.include_router(users.router)
api_v1_router.include_router(me.router)
api_v1_router.include_router(user_invitations.router)
api_v1_router.include_router(stock_movements.router)
api_v1_router.include_router(cash_movements.router)
api_v1_router.include_router(billing.router)
api_v1_router.include_router(platform.router)
api_v1_router.include_router(exports.router)
api_v1_router.include_router(public_leads.router)
api_v1_router.include_router(public_storefront.router)
api_v1_router.include_router(storefront_requests.router)
api_v1_router.include_router(branches.router)
api_v1_router.include_router(stock_transfers.router)
api_v1_router.include_router(stock_loads.router)
