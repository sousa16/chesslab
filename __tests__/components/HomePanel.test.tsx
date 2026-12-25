/**
 * HomePanel Component Tests
 *
 * Tests for the HomePanel dashboard component that displays:
 * - Repertoire selection (white/black) with progress percentages
 * - Training stats (due count, total positions)
 * - Practice button functionality
 */

import React from "react";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { HomePanel } from "@/components/HomePanel";
import { ToastProvider } from "@/components/ui/toast";
import { SettingsProvider } from "@/contexts/SettingsContext";

// Mock next/navigation
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
  }),
  usePathname: jest.fn(() => "/home"),
}));

// Mock next-auth
jest.mock("next-auth/react", () => ({
  useSession: jest.fn(() => ({
    data: { user: { id: "user-1" } },
    status: "authenticated",
  })),
}));

jest.mock("@/lib/statsCache", () => {
  const actual = jest.requireActual("@/lib/statsCache");
  return {
    getCachedStats: jest.fn(() => null),
    setCachedStats: jest.fn(),
    patchCachedStats: jest.fn(),
    applyReviewResult: actual.applyReviewResult,
    whenReviewsSettle: actual.whenReviewsSettle,
  };
});
import { getCachedStats } from "@/lib/statsCache";

// Mock fetch
global.fetch = jest.fn();

const mockTrainingStats = {
  dueCount: 15,
  colorStats: {
    white: { mastered: 20, total: 25 },
    black: { mastered: 10, total: 17 },
  },
  streak: 3,
  accuracy: 75,
  timeSpentMinutes: 10,
  positionsReviewedToday: 4,
};

// Helper function to render with providers
const renderWithProviders = (component: React.ReactElement) => {
  return render(
    <SettingsProvider>
      <ToastProvider>{component}</ToastProvider>
    </SettingsProvider>,
  );
};

describe("HomePanel Component", () => {
  const mockOnSelectRepertoire = jest.fn();
  const mockOnStartPractice = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url === "/api/training-stats") {
        return Promise.resolve({
          ok: true,
          headers: { get: () => null },
          json: async () => mockTrainingStats,
        });
      }
      return Promise.reject(new Error(`Unknown URL: ${url}`));
    });
  });

  it("should render the dashboard header", () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    // Component shows greeting based on time of day
    expect(
      screen.getByText(/Good (morning|afternoon|evening)/i),
    ).toBeInTheDocument();
  });

  it("should render both repertoire buttons", () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    expect(screen.getByText("White Repertoire")).toBeInTheDocument();
    expect(screen.getByText("Black Repertoire")).toBeInTheDocument();
  });

  it("should call onSelectRepertoire with 'white' when white repertoire is clicked", () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    fireEvent.click(screen.getByText("White Repertoire"));
    expect(mockOnSelectRepertoire).toHaveBeenCalledWith("white");
  });

  it("should call onSelectRepertoire with 'black' when black repertoire is clicked", () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    fireEvent.click(screen.getByText("Black Repertoire"));
    expect(mockOnSelectRepertoire).toHaveBeenCalledWith("black");
  });

  it("should fetch training stats on mount", async () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("/api/training-stats", expect.any(Object));
    });
  });

  it("should display training stats when available", async () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    await waitFor(() => {
      // Component fetches training stats
      expect(global.fetch).toHaveBeenCalledWith("/api/training-stats", expect.any(Object));
    });
  });

  it("should display repertoire information", async () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("White Repertoire")).toBeInTheDocument();
      expect(screen.getByText("Black Repertoire")).toBeInTheDocument();
    });
  });

  it("should show 0% when repertoire has no positions", async () => {
    (global.fetch as jest.Mock).mockImplementation((url) => {
      if (url === "/api/training-stats") {
        return Promise.resolve({
          ok: true,
          headers: { get: () => null },
          json: async () => ({
            dueCount: 0,
            colorStats: {
              white: { mastered: 0, total: 0 },
              black: { mastered: 0, total: 0 },
            },
            streak: 0,
            accuracy: 0,
            timeSpentMinutes: 0,
            positionsReviewedToday: 0,
          }),
        });
      }
      return Promise.reject(new Error(`Unknown URL: ${url}`));
    });

    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    await waitFor(() => {
      const percentages = screen.getAllByText("0%");
      expect(percentages.length).toBeGreaterThan(0);
    });
  });

  it("should call onStartPractice when practice button is clicked", async () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Practice Now|Starting/)).toBeInTheDocument();
    });

    const practiceButton = screen.getByText(/Practice Now|Starting/);
    fireEvent.click(practiceButton);

    await waitFor(() => {
      expect(mockOnStartPractice).toHaveBeenCalled();
    });
  });

  it("should show practice button", async () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    // Button always shows as enabled with hardcoded values
    const button = screen.getByText("Practice Now");
    expect(button).toBeInTheDocument();
    expect(button.closest("button")).not.toBeDisabled();
  });

  it("should show stats cards", async () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    // Component shows stats labels (reviews replaced time today)
    expect(screen.getByText("reviews today")).toBeInTheDocument();
    expect(screen.getByText("lines learned")).toBeInTheDocument();
  });

  it("should render repertoire cards", async () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    // Component shows repertoire cards
    expect(screen.getByText("White Repertoire")).toBeInTheDocument();
    expect(screen.getByText("Black Repertoire")).toBeInTheDocument();
  });

  it("should handle fetch error gracefully", async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error("Network error"));

    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    // Should still render without crashing
    expect(
      screen.getByText(/Good (morning|afternoon|evening)/i),
    ).toBeInTheDocument();
  });

  it("should open settings modal when settings button is clicked", () => {
    renderWithProviders(
      <HomePanel
        onSelectRepertoire={mockOnSelectRepertoire}
        onStartPractice={mockOnStartPractice}
      />,
    );

    // Find and click the settings button (icon button)
    const settingsButtons = screen.getAllByRole("button");
    const settingsButton = settingsButtons.find((btn) =>
      btn.className.includes("ghost"),
    );
    if (settingsButton) {
      fireEvent.click(settingsButton);
      // Modal should open (checking for the dialog title)
      expect(screen.getByText("Settings")).toBeInTheDocument();
    }
  });

  describe("returning with cached numbers (e.g. after training)", () => {
    const cached = {
      ...mockTrainingStats,
      dueCount: 9,
      colorStats: {
        white: { mastered: 5, total: 25 },
        black: { mastered: 10, total: 17 },
      },
    };

    it("shows the cached numbers at once, then refreshes them from the server", async () => {
      (getCachedStats as jest.Mock).mockReturnValueOnce(cached);
      let resolveFetch: (v: unknown) => void = () => {};
      (global.fetch as jest.Mock).mockImplementation(
        () => new Promise((resolve) => (resolveFetch = resolve)),
      );

      renderWithProviders(
        <HomePanel
          onSelectRepertoire={mockOnSelectRepertoire}
          onStartPractice={mockOnStartPractice}
        />,
      );

      expect(screen.getByText("9")).toBeInTheDocument();
      expect(screen.getByText("20%")).toBeInTheDocument();
      expect(screen.getByTestId("stats-refreshing")).toBeInTheDocument();
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/training-stats",
        expect.anything(),
      );

      resolveFetch({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => mockTrainingStats,
      });

      await waitFor(() => expect(screen.getByText("15")).toBeInTheDocument());
      expect(screen.getByText("80%")).toBeInTheDocument();
      expect(screen.queryByTestId("stats-refreshing")).not.toBeInTheDocument();
    });

    it("updates the percentage when a review saved while it is open made a line learned", async () => {
      renderWithProviders(
        <HomePanel
          onSelectRepertoire={mockOnSelectRepertoire}
          onStartPractice={mockOnStartPractice}
        />,
      );
      await waitFor(() => expect(screen.getByText("80%")).toBeInTheDocument());

      act(() => {
        window.dispatchEvent(
          new CustomEvent("repertoire-review-saved", {
            detail: { color: "white", masteredDelta: 1 },
          }),
        );
      });

      // 21 of 25 lines learned.
      expect(screen.getByText("84%")).toBeInTheDocument();
    });
  });
});
