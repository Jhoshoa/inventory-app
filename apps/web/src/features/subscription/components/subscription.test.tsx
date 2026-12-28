import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessState } from "../access";
import { accessFromMe, formatSinceDate, FULL_ACCESS } from "../access";
import {
  ACCESS_RECHECK_MS,
  AccessProvider,
  READ_ONLY_TOAST,
  REACTIVATED_TOAST,
  requestAccessRecheck,
  useWriteGuard,
} from "./AccessProvider";
import { RequireWriteAccess } from "./ReadOnlyScreen";
import { SubscriptionBanner } from "./SubscriptionBanner";
import { WriteAction } from "./WriteAction";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

const READ_ONLY: AccessState = { level: "read_only", canPay: true, readOnlySince: "2026-12-16T15:00:00Z", reason: "grace_period_expired" };
const CASHIER: AccessState = { ...READ_ONLY, canPay: false };

function renderWith(access: AccessState, ui: React.ReactNode, userId = "u-1") {
  return render(
    <div className="theme-app">
      <AccessProvider initial={access} userId={userId}>
        {ui}
      </AccessProvider>
    </div>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  refresh.mockReset();
  toastMock.success.mockReset();
  toastMock.warning.mockReset();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("access helpers", () => {
  it("reads the level from /me and defaults to full", () => {
    expect(accessFromMe({ access_level: "read_only", can_pay: true })).toMatchObject({ level: "read_only", canPay: true });
    expect(accessFromMe({ access_level: "archived" }).level).toBe("archived");
    expect(accessFromMe({ access_level: "weird" }).level).toBe("full");
    expect(accessFromMe(null)).toEqual(FULL_ACCESS);
  });

  it("formats the cutoff date in La Paz time", () => {
    expect(formatSinceDate("2026-12-16T15:00:00Z")).toBe("16/12");
    expect(formatSinceDate(null)).toBeNull();
    expect(formatSinceDate("not a date")).toBeNull();
  });
});

describe("WriteAction", () => {
  it("with full access the button works as always", () => {
    const onClick = vi.fn();
    renderWith(FULL_ACCESS, <WriteAction action="Editar"><button onClick={onClick}>Editar</button></WriteAction>);

    fireEvent.click(screen.getByRole("button", { name: "Editar" }));

    expect(onClick).toHaveBeenCalled();
    expect(document.querySelector("[data-write-locked]")).toBeNull();
  });

  it("in read-only the button is not hidden: it explains why and offers to pay", () => {
    const onClick = vi.fn();
    renderWith(READ_ONLY, <WriteAction action="Editar"><button onClick={onClick}>Editar</button></WriteAction>);

    fireEvent.click(screen.getByRole("button", { name: /Editar/ }));

    expect(onClick).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Editar no está disponible");
    expect(dialog).toHaveTextContent("modo consulta");
    expect(screen.getByRole("link", { name: "Pagar ahora" })).toHaveAttribute("href", "/dashboard/settings/billing");
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("a locked link does not navigate", () => {
    renderWith(READ_ONLY, <WriteAction action="Crear productos"><a href="#nuevo-producto">Nuevo</a></WriteAction>);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByRole("link", { name: /Nuevo/ }).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("the cashier is asked to tell the owner, with no pay button", () => {
    renderWith(CASHIER, <WriteAction action="Anular venta"><button>Anular venta</button></WriteAction>);
    fireEvent.click(screen.getByRole("button", { name: /Anular venta/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Pídele al dueño");
    expect(screen.queryByRole("link", { name: "Pagar ahora" })).not.toBeInTheDocument();
  });
});

describe("useWriteGuard", () => {
  function Import({ onRun }: { onRun: () => void }) {
    const { guard } = useWriteGuard();
    return <button onClick={guard("Importar productos", onRun)}>Importar</button>;
  }

  it("runs the action with full access and explains it in read-only", () => {
    const run = vi.fn();
    const { unmount } = renderWith(FULL_ACCESS, <Import onRun={run} />);
    fireEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(run).toHaveBeenCalledTimes(1);
    unmount();

    renderWith(READ_ONLY, <Import onRun={run} />);
    fireEvent.click(screen.getByRole("button", { name: "Importar" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toHaveTextContent("Importar productos no está disponible");
  });
});

describe("RequireWriteAccess", () => {
  it("shows the screen itself with full access", () => {
    renderWith(FULL_ACCESS, <RequireWriteAccess verb="vender"><p>POS</p></RequireWriteAccess>);
    expect(screen.getByText("POS")).toBeInTheDocument();
  });

  it("owner in read-only: explains since when and how to pay", () => {
    renderWith(READ_ONLY, <RequireWriteAccess verb="vender"><p>POS</p></RequireWriteAccess>);
    expect(screen.queryByText("POS")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Para vender, renueva tu plan" })).toBeInTheDocument();
    expect(screen.getByText(/en modo consulta desde el 16\/12/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pagar ahora" })).toHaveAttribute("href", "/dashboard/settings/billing");
  });

  it("cashier in read-only: no pay button", () => {
    renderWith(CASHIER, <RequireWriteAccess verb="vender"><p>POS</p></RequireWriteAccess>);
    expect(screen.getByRole("heading", { name: "Por ahora no se puede vender" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Pagar ahora" })).not.toBeInTheDocument();
  });
});

describe("SubscriptionBanner", () => {
  it("archived store says so", () => {
    renderWith({ ...READ_ONLY, level: "archived" }, <SubscriptionBanner />);
    expect(screen.getByTestId("subscription-banner")).toHaveTextContent("Tienda archivada");
  });
});

describe("AccessProvider: cambios de estado", () => {
  it("after paying: a single green toast, only once per person and device", () => {
    window.localStorage.setItem("tiendastock:access-level:u-1", "read_only");

    const { unmount } = renderWith(FULL_ACCESS, <SubscriptionBanner />);
    expect(toastMock.success).toHaveBeenCalledWith(REACTIVATED_TOAST, { duration: 6000 });
    expect(screen.queryByTestId("subscription-banner")).not.toBeInTheDocument();
    unmount();

    renderWith(FULL_ACCESS, <SubscriptionBanner />);
    expect(toastMock.success).toHaveBeenCalledTimes(1);
  });

  it("first visit on a device shows no toast", () => {
    renderWith(FULL_ACCESS, <SubscriptionBanner />);
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.warning).not.toHaveBeenCalled();
  });

  it("when the store drops to read-only with the app open: one toast, banner and refresh", async () => {
    window.localStorage.setItem("tiendastock:access-level:u-1", "full");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ access_level: "read_only", can_pay: true }) }),
    );
    renderWith(FULL_ACCESS, <SubscriptionBanner />);
    expect(screen.queryByTestId("subscription-banner")).not.toBeInTheDocument();

    await act(async () => {
      requestAccessRecheck();
    });

    await waitFor(() => expect(screen.getByTestId("subscription-banner")).toBeInTheDocument());
    expect(toastMock.warning).toHaveBeenCalledWith(READ_ONLY_TOAST, { id: READ_ONLY_TOAST });
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      requestAccessRecheck();
    });
    expect(toastMock.warning).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("rechecks periodically while the app is open", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ access_level: "full" }) });
    vi.stubGlobal("fetch", fetchMock);
    renderWith(FULL_ACCESS, <SubscriptionBanner />);

    await act(async () => {
      vi.advanceTimersByTime(ACCESS_RECHECK_MS);
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", { cache: "no-store" });
  });

  it("a failed recheck keeps the current state", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    renderWith(READ_ONLY, <SubscriptionBanner />);
    await act(async () => {
      requestAccessRecheck();
    });
    expect(screen.getByTestId("subscription-banner")).toBeInTheDocument();
  });
});

describe("pedido de borrar la cuenta (B2)", () => {
  const ASKED: AccessState = { level: "read_only", canPay: true, readOnlySince: null, reason: "deletion_requested" };

  it("reads the reason from /me", () => {
    expect(accessFromMe({ access_level: "read_only", access_reason: "deletion_requested" }).reason).toBe("deletion_requested");
    expect(accessFromMe({ access_level: "full" }).reason).toBe("ok");
  });

  it("the owner is told how to cancel, not to pay", () => {
    renderWith(ASKED, <><SubscriptionBanner /><RequireWriteAccess verb="vender">venta</RequireWriteAccess></>);

    expect(screen.getByTestId("subscription-banner")).toHaveTextContent("Pediste borrar tu cuenta");
    expect(screen.queryByText("Pagar ahora")).toBeNull();
    const links = screen.getAllByRole("link", { name: "Cancelar el borrado" });
    expect(links.length).toBe(2);
    for (const link of links) expect(link).toHaveAttribute("href", "/dashboard/settings/perfil#borrar-cuenta");
  });

  it("a cashier only learns that the owner asked", () => {
    renderWith({ ...ASKED, canPay: false }, <SubscriptionBanner />);

    expect(screen.getByTestId("subscription-banner")).toHaveTextContent("pidió borrar esta tienda");
    expect(screen.queryByRole("link", { name: "Cancelar el borrado" })).toBeNull();
  });

  it("the locked sheet offers to cancel the request", () => {
    renderWith(ASKED, <WriteAction action="Editar"><button>Editar</button></WriteAction>);

    fireEvent.click(screen.getByRole("button", { name: /Editar/ }));

    expect(screen.getByRole("dialog")).toHaveTextContent("Pediste borrar tu cuenta");
    expect(screen.getByRole("link", { name: "Cancelar el borrado" })).toBeInTheDocument();
  });
});

describe("aviso al pasar a solo lectura (B2)", () => {
  it("does not say 'modo consulta' when the owner just asked to delete the account", () => {
    window.localStorage.setItem("tiendastock:access-level:u-9", "full");
    renderWith({ level: "read_only", canPay: true, readOnlySince: null, reason: "deletion_requested" }, null, "u-9");
    expect(toastMock.warning).not.toHaveBeenCalled();
  });
});
