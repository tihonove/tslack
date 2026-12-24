import { defineConfig } from "vitest/config";

process.env["TZ"] = "UTC";

export default defineConfig({
    test: {
        include: ["e2e/**/*.test.ts"],
        setupFiles: ["src/testing/Setup.ts"],
        // Каждый тест запускает настоящие процессы.
        testTimeout: 30_000,
        hookTimeout: 30_000,
    },
});
