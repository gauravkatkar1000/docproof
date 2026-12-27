import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// jsdom has no dialog methods or scrolling
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
  localStorage.setItem("consent", "yes"); // already agreed, except in the tests about asking
  // A test that forgets to fake the API fails instead of reaching a server
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    throw new Error(`Unexpected request: ${url}`);
  }));
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  window.location.hash = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
