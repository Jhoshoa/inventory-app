import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InviteGoogleButton } from "./InviteGoogleButton";

describe("InviteGoogleButton", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lleva la invitación a Google", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InviteGoogleButton token="tok-de-la-invitacion" />);

    await userEvent.click(screen.getByRole("button", { name: "Continuar con Google" }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/oauth/google");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ invite: "tok-de-la-invitacion" });
  });
});
