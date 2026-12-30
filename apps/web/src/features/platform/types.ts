// Respuestas de /api/v1/platform/* (backend: presentation/api/v1/platform.py).

export type PlatformStoreState =
  | "blocked"
  | "archived"
  | "exempt"
  | "read_only"
  | "grace"
  | "trial"
  | "due_soon"
  | "active";

export type PlatformPermission =
  | "platform.stores.read"
  | "platform.audit.read"
  | "platform.payments.record"
  | "platform.payments.void"
  | "platform.grace.extend"
  | "platform.grace.extend_short"
  | "platform.billing.manage"
  | "platform.accounts.delete"
  | "platform.features.manage"
  | "platform.stores.block"
  | "platform.plans.manage"
  | "platform.team.manage"
  | "platform.stores.create";

/** Fase 5c: un negocio de una cuenta (para ver si ya tuvo prueba). */
export interface AccountStore {
  store_id: string;
  name: string;
  plan_code: string;
  subscription_status: string;
  trial_expires_at: string | null;
  had_trial: boolean;
}

/** Fase 5c: una solicitud de otro negocio, más sucursales o una función. */
export interface PlatformStoreRequest {
  id: string;
  kind: "new_store" | "more_branches" | "feature";
  status: "open" | "approved" | "rejected";
  user_id: string;
  user_email: string;
  store_id: string | null;
  store_name_from: string | null;
  store_name: string | null;
  business_type: string | null;
  city: string | null;
  feature_key: string | null;
  /** Fase 5e: el nombre del catálogo (lo manda la API). */
  feature_name: string | null;
  branches_wanted: number | null;
  note: string | null;
  decision_note: string | null;
  decided_by_email: string | null;
  decided_at: string | null;
  created_store_id: string | null;
  created_at: string;
  account_stores: AccountStore[];
}

export interface PlatformMe {
  id: string;
  email: string;
  full_name: string | null;
  role: "admin" | "billing" | "support";
  permissions: PlatformPermission[];
}

export interface LastPayment {
  paid_at: string;
  amount: string;
  months: number;
  method: string | null;
}

export interface PlatformStoreItem {
  id: string;
  name: string;
  state: PlatformStoreState;
  subscription_status: string;
  access_level: string;
  next_billing_date: string | null;
  trial_expires_at: string | null;
  grace_ends_at: string | null;
  billing_exempt: boolean;
  /** Precio vigente al mes: especial, promoción o el del plan. null = no paga. */
  monthly_amount: string | null;
  /** De dónde sale el precio (Planes v2 §3.4). */
  price_source?: "exempt" | "custom" | "promotion" | "plan";
  promotion?: { id: string; name: string; monthly_price: string; ends_at: string } | null;
  plan_code: string;
  plan_name: string | null;
  custom_price: string | null;
  owner_name: string | null;
  owner_email: string | null;
  phone: string | null;
  last_payment: LastPayment | null;
  open_request_at: string | null;
  last_sale_at: string | null;
  users: number;
  created_at: string | null;
}

export interface PlatformStoreList {
  items: PlatformStoreItem[];
  total: number;
  counts: Record<string, number>;
}

export interface PlatformStoreDetail extends PlatformStoreItem {
  owners: { full_name: string | null; email: string }[];
  billing_email: string | null;
  billing_nit: string | null;
  billing_razon_social: string | null;
  billing_exempt_reason: string | null;
  custom_price_reason: string | null;
  read_only_since: string | null;
  archive_at: string | null;
  held_sales: number;
  health: { products: number; sales_30d: number; users: number; last_sale_at: string | null };
  /** Fase 5a: el detalle de «Paga al mes» y las sucursales activas (la Principal cuenta). */
  price_lines?: { kind: string; concept: string; quantity: number; unit_price: string; amount: string }[];
  active_branches?: number;
}

export interface StorePayment {
  id: string;
  reference: string;
  amount: string;
  currency: string;
  months: number;
  paid_at: string;
  method: string | null;
  status: "confirmed" | "voided";
  recorded_by_email: string;
  internal_note: string | null;
  voided_at: string | null;
  voided_by_email: string | null;
  void_reason: string | null;
  can_void: boolean;
}

export interface StoreHistoryItem {
  id: string;
  created_at: string | null;
  reason: string;
  changed_by_email: string;
  old_values: Record<string, unknown>;
  new_values: Record<string, unknown>;
}

export interface PaymentRequestItem {
  id: string;
  store_id: string;
  store_name: string;
  requested_by_email: string;
  requested_at: string;
  status: "open" | "paid" | "dismissed";
  subscription_status: string;
  access_level: string;
  next_billing_date: string | null;
  suggested_monthly_amount: string | null;
  note: string | null;
}

export interface PriceLineItem {
  kind: string;
  concept: string;
  quantity: number;
  unit_price: string;
  amount: string;
}

/** Fase 5b: un cargo de la cuenta (un mes pagado o un ajuste), con sus líneas guardadas. */
export interface StoreCharge {
  id: string;
  kind: "period" | "adjustment";
  concept: string;
  amount: string;
  status: "paid" | "partial" | "pending" | "void";
  paid: string;
  remaining: string;
  period_start: string | null;
  period_end: string | null;
  created_at: string;
  created_by_email: string;
  note: string | null;
  void_reason: string | null;
  lines: PriceLineItem[];
}

/** Saldo: + a favor, − debe (cuenta solo desde la Fase 5b). */
export interface StoreAccount {
  balance: string;
  charged: string;
  paid: string;
  owed: string;
  credit: string;
  charges: StoreCharge[];
}

export interface Proration {
  monthly_difference: string;
  days_left: number;
  period_days: number;
  amount: string;
  period_start: string;
  period_end: string;
  explanation: string;
}

export interface PlanChangePreview {
  current_amount: string | null;
  new_amount: string | null;
  current_lines: PriceLineItem[];
  new_lines: PriceLineItem[];
  next_billing_date: string | null;
  proration: Proration | null;
  prorate_blocked: string | null;
  trial_features: string[];
}

export interface PaymentPreview {
  next_billing_date: string;
  held_sales: number;
  /** Ya suma lo que debe y descuenta el saldo a favor (Fase 5b). */
  suggested_amount: string | null;
  months_amount?: string | null;
  balance?: string;
  currently: PlatformStoreState;
  /** Con promoción: meses a precio de promo y meses al normal. */
  breakdown?: {
    promotion_name: string;
    promo_months: number;
    promo_price: string;
    regular_months: number;
    regular_price: string | null;
  } | null;
}

export interface PlatformOverview {
  counts: Record<string, number>;
  open_requests: number;
  /** Fase 5c: solicitudes de negocio, sucursales o funciones sin responder. */
  open_store_requests?: number;
  oldest_request_at: string | null;
  stale_requests: number;
  due_soon: { id: string; name: string; date: string | null }[];
  archiving_soon: { id: string; name: string; date: string | null }[];
  expected_monthly: string;
  paying_stores: number;
  collected_month: string;
  collected_month_count: number;
  trials_ended_30d: number;
  trials_converted_30d: number;
  recent: { created_at: string; actor_email: string; action: string; store_id: string | null; store_name: string | null }[];
}

export interface Promotion {
  id: string;
  name: string;
  plan_code: string;
  plan_name: string;
  plan_price: string | null;
  monthly_price: string;
  starts_at: string;
  ends_at: string;
  status: "active" | "scheduled" | "ended";
  for_stores: boolean;
  store_names: string[];
  paying_stores: number;
  reason: string;
  created_by_email: string;
  created_at: string;
  ended_at: string | null;
  ended_by_email: string | null;
  end_reason: string | null;
}

export interface Capability {
  key: string;
  name: string;
  description: string;
  who: string[];
  kind: "base" | "optional";
  feature: string | null;
  global_on: boolean | null;
  plans: string[];
}

export interface CapabilityCatalog {
  areas: { name: string; items: Capability[] }[];
  plans: string[];
}

export interface TeamMember {
  id: string;
  email: string;
  full_name: string | null;
  role: "admin" | "billing" | "support";
  last_login_at: string | null;
  is_me: boolean;
}

export interface StorePeople {
  people: {
    full_name: string | null;
    email: string;
    role: string;
    is_active: boolean;
    last_login_at: string | null;
    created_at: string | null;
  }[];
  invitations: { email: string; role: string; sent_at: string | null; expires_at: string }[];
}

export interface PlatformAuditEntry {
  id: string;
  created_at: string;
  actor_email: string;
  action: string;
  store_id: string | null;
  store_name: string | null;
  ip: string | null;
  user_agent: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
}

export interface Plan {
  code: string;
  name: string;
  monthly_price: string;
  extra_branch_price: string | null;
  /** Fase 5a: sucursales en el precio base (1 = la Principal) y tope con Multi-sucursal (null = sin tope). */
  branches_included?: number;
  branches_max?: number | null;
  currency: string;
  is_public: boolean;
  description: string | null;
  /** Claves de funciones incluidas. */
  features: string[];
  effective_from: string;
  created_by_email: string | null;
  /** Retirado (Planes v2 §3.3): no se puede elegir para una tienda. */
  retired_at?: string | null;
}

export interface PlanItem extends Plan {
  stores: number;
  custom_price_stores: number;
  /** Las que pagan el precio del plan: las que "mantener el precio" deja con el de antes. */
  plan_price_stores: number;
  history: Plan[];
}

export interface PlatformPayment {
  id: string;
  store_id: string;
  store_name: string;
  reference: string;
  amount: string;
  currency: string;
  months: number;
  paid_at: string;
  method: string | null;
  status: "confirmed" | "voided";
  recorded_by_email: string;
  internal_note: string | null;
}

export interface PlatformPaymentList {
  items: PlatformPayment[];
  total_amount: string;
  confirmed_count: number;
  voided_count: number;
  /** La lista se cortó (hasta 500); los totales son del periodo completo. */
  truncated: boolean;
  start: string;
  end: string;
}

export interface FeatureCatalogItem {
  key: string;
  name: string;
  description: string;
  limit_label: string | null;
  /** Variable de entorno del interruptor global (se cambia en Dokploy). */
  global_setting: string | null;
  global_on: boolean;
  plans: string[];
  stores: number;
  manual_stores: number;
  /** Fase 5d: precio al mes como complemento ("20.00"); null = no se vende aparte. */
  addon_price: string | null;
}

/** Dónde se guardan las fotos de una tienda (Cloudinary o Cloudflare R2). */
export type PhotoProvider = "cloudinary" | "r2";
export interface StorePhotoProvider {
  /** Lo elegido para la tienda; null = sigue el valor general. */
  chosen: PhotoProvider | null;
  /** A dónde van de verdad sus fotos nuevas (sin R2 configurado, Cloudinary). */
  effective: PhotoProvider;
  default: PhotoProvider;
  r2_enabled: boolean;
}

export interface StoreFeature {
  key: string;
  name: string;
  description: string;
  limit_label: string | null;
  in_plan: boolean;
  /** Le corresponde por plan o fila manual. */
  entitled: boolean;
  /** Le corresponde y el global está encendido: lo que de verdad funciona. */
  active: boolean;
  origin: "plan" | "manual" | null;
  global_on: boolean;
  limit: number | null;
  expires_at: string | null;
  note: string | null;
  granted_by_email: string | null;
  granted_at: string | null;
  /** Última fila manual si ya venció: la tienda volvió a lo de su plan. */
  expired_at: string | null;
  expired_enabled: boolean | null;
  expired_note: string | null;
  /** Fase 5d: la fila manual se cobra como complemento. */
  charged: boolean;
  /** Precio del catálogo como complemento; null = no se vende aparte. */
  addon_price: string | null;
}

export interface StoreFeatures {
  plan_name: string | null;
  items: StoreFeature[];
}
