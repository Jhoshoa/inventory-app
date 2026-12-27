/** Transferencias entre sucursales (Fase 4, plan de sucursales §6.6 y §14.11). Web y móvil. */
export type TransferStatus = "draft" | "sent" | "received" | "cancelled";
export type TransferBox = "incoming" | "outgoing" | "all";
export type DifferenceReason = "missing" | "damaged" | "other";

export interface TransferStep {
  name: string | null;
  at: string | null;
}

export interface TransferItem {
  product_id: string;
  product_name: string;
  sku: string | null;
  unit: string | null;
  quantity: number;
  quantity_received: number | null;
  difference_reason: DifferenceReason | null;
  /** Lotes con su fecha (salieron por FEFO al enviar). */
  batches: { expires_on: string; quantity: number }[];
}

export interface Transfer {
  id: string;
  code: string;
  number: number;
  status: TransferStatus;
  from_branch_id: string;
  from_branch_name: string;
  to_branch_id: string;
  to_branch_name: string;
  note: string | null;
  products: number;
  units: number;
  /** Unidades que no llegaron (recibida con diferencia). */
  missing: number;
  created_at: string;
  created: TransferStep;
  sent: TransferStep | null;
  received: TransferStep | null;
  cancelled: TransferStep | null;
  /** Solo en el detalle. */
  items: TransferItem[] | null;
}

export interface TransferList {
  items: Transfer[];
  total: number;
  limit: number;
  offset: number;
}

export interface TransferSummary {
  incoming: number;
  outgoing: number;
  drafts: number;
  /** Puede crear y enviar ahora (permiso y Multi-sucursal activa). */
  can_send: boolean;
  /** Fase 4d: la sucursal de la sesión está en solo lectura (sin Multi-sucursal). */
  branch_read_only?: boolean;
}

export interface TransferDestination {
  id: string;
  name: string;
}
