import Link from "next/link";
import { ChevronRight, MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { stateBadge, whatsappUrl } from "../format";
import type { PlatformStoreItem } from "../types";

type StateFields = Parameters<typeof stateBadge>[0];

export function StateBadge({ store }: { store: StateFields }) {
  const { label, tone } = stateBadge(store);
  return (
    <Badge variant={tone} className="whitespace-nowrap">
      {label}
    </Badge>
  );
}

export function PageTitle({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[22px] font-extrabold tracking-tight text-text-strong sm:text-[26px]">{title}</h1>
        {description ? <p className="mt-1 text-sm text-text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function Card({ title, children, className = "", action }: { title?: string; children: React.ReactNode; className?: string; action?: React.ReactNode }) {
  return (
    <section className={`rounded-card border border-app-border bg-app-surface p-4 ${className}`}>
      {title ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-text-strong">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint, href }: { label: string; value: React.ReactNode; hint?: string; href?: string }) {
  const body = (
    <>
      <p className="text-[13px] font-semibold text-text-muted">{label}</p>
      <p className="mt-1 text-2xl font-extrabold tracking-tight text-text-strong">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-text-muted">{hint}</p> : null}
    </>
  );
  const className = "block rounded-card border border-app-border bg-app-surface p-4";
  return href ? (
    <Link href={href} className={`${className} hover:bg-app-surface-muted`}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** "3 pidieron pagar · el más antiguo hace 2 días   Ver ›" */
export function TodoRow({ href, tone, children }: { href: string; tone: "danger" | "warning" | "info"; children: React.ReactNode }) {
  const dot = { danger: "bg-status-danger", warning: "bg-[#F79009]", info: "bg-brand-600" }[tone];
  return (
    <Link
      href={href}
      className="flex min-h-[52px] items-center gap-3 rounded-[14px] border border-app-border bg-app-surface px-4 py-2 hover:bg-app-surface-muted"
    >
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 text-sm text-text-body">{children}</span>
      <span className="text-sm font-bold text-brand-700">Ver</span>
      <ChevronRight className="h-4 w-4 text-brand-700" aria-hidden="true" />
    </Link>
  );
}

export function WhatsAppLink({ phone, text, compact = false }: { phone: string | null; text: string; compact?: boolean }) {
  const url = whatsappUrl(phone, text);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center justify-center gap-2 rounded-control border border-app-borderStrong bg-app-surface text-sm font-semibold text-text-strong hover:bg-app-surface-muted ${
        compact ? "h-9 px-3" : "h-11 px-4"
      }`}
    >
      <MessageCircle className="h-4 w-4 text-[#12B76A]" aria-hidden="true" />
      WhatsApp
    </a>
  );
}

export function storeHref(store: Pick<PlatformStoreItem, "id">, tab?: string) {
  return `/plataforma/tiendas/${store.id}${tab ? `?tab=${tab}` : ""}`;
}
