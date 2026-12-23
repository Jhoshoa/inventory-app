import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
const refresh = vi.fn();
const order: string[] = [];

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }) }));
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }));
vi.mock("@/lib/offline/deviceData", () => ({
  clearDeviceData: vi.fn(async () => {
    order.push("clear");
  }),
}));

import { LogoutButton, OFFLINE_LOGOUT_MESSAGE } from "./LogoutButton";

beforeEach(() => {
  order.length = 0;
  replace.mockImplementation(() => order.push("login"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      order.push("logout");
      return new Response(null, { status: 204 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("LogoutButton", () => {
  it("closes the session, then clears this store's data from the device, then goes to login", async () => {
    render(<LogoutButton>Cerrar sesión</LogoutButton>);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    await waitFor(() => expect(order).toEqual(["logout", "clear", "login"]));
  });

  it("without internet it says so, keeps the session and clears nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    render(<LogoutButton>Cerrar sesión</LogoutButton>);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(OFFLINE_LOGOUT_MESSAGE, expect.anything()));
    expect(order).toEqual([]);
  });
});
