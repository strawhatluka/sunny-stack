import type { ReactElement } from "react";
import { act, render, type RenderResult } from "@testing-library/react";

/**
 * Lets every pending promise callback (mocked fetch → res.json() → setState)
 * run. A macrotask boundary guarantees the whole microtask chain drains.
 */
function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Render a component whose effects fetch on mount and wait for those
 * fetches to resolve inside act(), so state updates don't leak past the test
 * as "not wrapped in act(...)" warnings.
 */
export async function renderSettled(ui: ReactElement): Promise<RenderResult> {
  let result!: RenderResult;
  await act(async () => {
    result = render(ui);
    await flushPromises();
  });
  return result;
}

/**
 * Run an interaction (e.g. fireEvent.click) that triggers async state updates,
 * then wait for them to settle inside act().
 */
export async function settle(interaction: () => void): Promise<void> {
  await act(async () => {
    interaction();
    await flushPromises();
  });
}
