import React from "react";
import { act, render } from "@testing-library/react";
import { Board, BoardHandle } from "@/components/Board";
import { SettingsProvider } from "@/contexts/SettingsContext";

// Capture the options Board hands react-chessboard so the test can drop
// pieces through the same handler a real drag uses.
type CapturedOptions = {
  position: string;
  onPieceDrop: (args: {
    sourceSquare: string;
    targetSquare: string;
    piece: { pieceType: string; isSparePiece: boolean; position: string };
  }) => boolean;
};
let latestOptions: CapturedOptions;
jest.mock("react-chessboard", () => ({
  Chessboard: ({ options }: { options: CapturedOptions }) => {
    latestOptions = options;
    return <div data-testid="chessboard" data-fen={options.position} />;
  },
}));

const drop = (from: string, to: string, piece: string) =>
  act(() => {
    latestOptions.onPieceDrop({
      sourceSquare: from,
      targetSquare: to,
      piece: { pieceType: piece, isSparePiece: false, position: from },
    });
  });

describe("Board build mode: playing from an earlier position", () => {
  it("starts a new branch instead of appending to the old line", () => {
    const ref = React.createRef<BoardHandle>();
    const onMovesUpdated = jest.fn();
    render(
      <SettingsProvider>
        <Board ref={ref} buildMode onMovesUpdated={onMovesUpdated} />
      </SettingsProvider>,
    );

    drop("e2", "e4", "wP");
    drop("e7", "e5", "bP");
    drop("g1", "f3", "wN");
    drop("b8", "c6", "bN");

    // Back to the position after 1.e4, then play 1...Nc6 instead.
    act(() => ref.current?.goToMove(0));
    drop("b8", "c6", "bN");

    const last = onMovesUpdated.mock.calls.at(-1)?.[0];
    expect(last).toEqual([
      expect.objectContaining({ number: 1, white: "e4", black: "Nc6" }),
    ]);
    expect(latestOptions.position).toBe(
      "r1bqkbnr/pppppppp/2n5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2",
    );
  });
});
