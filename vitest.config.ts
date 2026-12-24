import { defineConfig } from "vitest/config";

// До запуска воркеров: в worker_threads смена TZ на `Date` уже не действует.
process.env["TZ"] = "UTC";

export default defineConfig({
    test: {
        include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
        setupFiles: ["src/testing/Setup.ts"],
        coverage: {
            provider: "v8",
            include: ["src/**/*.ts"],
            exclude: [
                "src/**/*.test.ts",
                // Точки входа из нескольких строк. Исполняются только в дочерних процессах, которые покрытие
                // не видит; их проверяет E2E. Вся логика – в `Cli` и `DaemonRunner`.
                "src/cli/Main.ts",
                "src/daemon/Main.ts",
            ],
            reporter: ["text", "html", "lcov"],
            reportOnFailure: true,
            thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
        },
    },
});
