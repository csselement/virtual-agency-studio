import { beforeEach, expect, it, vi } from "vitest";
import { checkShot } from "./shotChecks";
import { postJson } from "./App";
import { refresh } from "./board";

vi.mock("./App", () => ({ postJson: vi.fn() }));
vi.mock("./board", () => ({ refresh: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

it("starts just one check per shot during a handoff or double click", async () => {
  let resolve!: (result: unknown) => void;
  vi.mocked(postJson).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const checking = checkShot("one");
  await checkShot("one");
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(postJson).toHaveBeenCalledWith("/api/assets/one/analyze", {});
  await checkShot("two");
  expect(postJson).toHaveBeenCalledTimes(2);
  resolve({});
  await checking;
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("allows a manual retry after a failed check without regenerating", async () => {
  vi.mocked(postJson).mockRejectedValueOnce(new Error("Unavailable"));
  await checkShot("retry");
  await checkShot("retry");
  expect(vi.mocked(postJson).mock.calls.map(([path]) => path)).toEqual([
    "/api/assets/retry/analyze",
    "/api/assets/retry/analyze",
  ]);
  expect(refresh).toHaveBeenCalledTimes(2);
});
