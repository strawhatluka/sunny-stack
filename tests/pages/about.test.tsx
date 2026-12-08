import React from "react";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderSettled, settle } from "../helpers/settle";
import "../../tests/helpers/mocks";
import AboutPage from "@/app/about/page";

// Each widget fetches its own route on mount. Return the graceful fallback
// shape each route really sends when no credentials are configured.
const LIST_ROUTES = ["/api/instagram", "/api/youtube"];

beforeEach(() => {
  global.fetch = jest.fn((url: string) => {
    let body: unknown = null;
    if (LIST_ROUTES.some((route) => url.startsWith(route))) body = [];
    if (url.startsWith("/api/activity"))
      body = { lastActivityAt: null, isOnline: false };
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  }) as jest.Mock;
});

describe("AboutPage", () => {
  it("renders the profile card with name", async () => {
    await renderSettled(<AboutPage />);
    expect(screen.getByText("Luka")).toBeInTheDocument();
  });

  it("renders the contacting section", async () => {
    await renderSettled(<AboutPage />);
    expect(screen.getByText(/Contacting/)).toBeInTheDocument();
  });

  it("renders the network banner", async () => {
    await renderSettled(<AboutPage />);
    expect(
      screen.getByText(/Self-taught full stack developer/),
    ).toBeInTheDocument();
  });

  it("renders the blurbs section", async () => {
    await renderSettled(<AboutPage />);
    expect(screen.getByText("About me:")).toBeInTheDocument();
  });

  it("wraps content in a main element", async () => {
    const { container } = await renderSettled(<AboutPage />);
    expect(container.querySelector("main")).toBeInTheDocument();
  });

  it("switches to photo gallery when Pics is clicked", async () => {
    await renderSettled(<AboutPage />);

    // Profile view should be visible
    expect(screen.getByText("About me:")).toBeInTheDocument();

    // Click Pics
    await settle(() => fireEvent.click(screen.getByText("Pics")));

    // Gallery should appear, profile content should be gone
    await waitFor(() => {
      expect(screen.getByText("Luka's Pics")).toBeInTheDocument();
    });
    expect(screen.queryByText("About me:")).not.toBeInTheDocument();
  });

  it("switches back to profile when Back to Profile is clicked", async () => {
    await renderSettled(<AboutPage />);

    // Switch to gallery
    await settle(() => fireEvent.click(screen.getByText("Pics")));

    await waitFor(() => {
      expect(screen.getByText("Luka's Pics")).toBeInTheDocument();
    });

    // Click back
    await settle(() => fireEvent.click(screen.getByText("Back to Profile")));

    // Profile content should be back
    expect(screen.getByText("About me:")).toBeInTheDocument();
    expect(screen.queryByText("Luka's Pics")).not.toBeInTheDocument();
  });

  it("switches to video gallery when Videos is clicked", async () => {
    await renderSettled(<AboutPage />);

    // Profile view should be visible
    expect(screen.getByText("About me:")).toBeInTheDocument();

    // Click Videos
    await settle(() => fireEvent.click(screen.getByText("Videos")));

    // Video gallery should appear, profile content should be gone
    await waitFor(() => {
      expect(screen.getByText("Luka's Videos")).toBeInTheDocument();
    });
    expect(screen.queryByText("About me:")).not.toBeInTheDocument();
  });

  it("switches back to profile from video gallery", async () => {
    await renderSettled(<AboutPage />);

    // Switch to video gallery
    await settle(() => fireEvent.click(screen.getByText("Videos")));

    await waitFor(() => {
      expect(screen.getByText("Luka's Videos")).toBeInTheDocument();
    });

    // Click back
    await settle(() => fireEvent.click(screen.getByText("Back to Profile")));

    // Profile content should be back
    expect(screen.getByText("About me:")).toBeInTheDocument();
    expect(screen.queryByText("Luka's Videos")).not.toBeInTheDocument();
  });

  it("switches to music gallery when Check out more music is clicked", async () => {
    await renderSettled(<AboutPage />);

    // Profile view should be visible
    expect(screen.getByText("About me:")).toBeInTheDocument();

    // Click "Check out more music" in MusicPlayer
    await settle(() =>
      fireEvent.click(screen.getByText("Check out more music")),
    );

    // Music gallery should appear, profile content should be gone
    await waitFor(() => {
      expect(screen.getByText("Luka's Music")).toBeInTheDocument();
    });
    expect(screen.queryByText("About me:")).not.toBeInTheDocument();
  });

  it("switches back to profile from music gallery", async () => {
    await renderSettled(<AboutPage />);

    // Switch to music gallery
    await settle(() =>
      fireEvent.click(screen.getByText("Check out more music")),
    );

    await waitFor(() => {
      expect(screen.getByText("Luka's Music")).toBeInTheDocument();
    });

    // Click back
    await settle(() => fireEvent.click(screen.getByText("Back to Profile")));

    // Profile content should be back
    expect(screen.getByText("About me:")).toBeInTheDocument();
    expect(screen.queryByText("Luka's Music")).not.toBeInTheDocument();
  });
});
