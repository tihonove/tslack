import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["live/**/*.test.ts"],
        setupFiles: ["src/testing/Setup.ts"],
        testTimeout: 60_000,
        hookTimeout: 60_000,
    },
});
