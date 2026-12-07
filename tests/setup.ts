import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Sin `globals: true`, Testing Library no registra su limpieza automática.
// Sin este unmount, React deja trabajo programado que se ejecuta cuando jsdom
// ya se destruyó y Vitest lo reporta como "window is not defined".
afterEach(() => {
  cleanup();
});
