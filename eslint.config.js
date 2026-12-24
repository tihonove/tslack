import eslint from "@eslint/js";
import prettier from "eslint-config-prettier";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import tseslint from "typescript-eslint";

export default tseslint.config(
    { ignores: ["node_modules/", "coverage/", "reports/", ".stryker-tmp/", ".claude/", ".home/", ".live/", "**/*.js"] },

    eslint.configs.recommended,
    ...tseslint.configs.strictTypeChecked,
    ...tseslint.configs.stylisticTypeChecked,
    prettier,

    {
        languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        plugins: { "simple-import-sort": simpleImportSort },
        rules: {
            "@typescript-eslint/explicit-member-accessibility": ["error", { accessibility: "explicit" }],
            "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
            "simple-import-sort/imports": ["error", { groups: [["^node:"], ["^[^.]"], ["^\\.\\."], ["^\\./"]] }],
            // `() => this.changed()` – обычная запись обработчика.
            "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
            // `using` держит ресурс до конца блока, читать переменную не обязательно.
            "@typescript-eslint/no-unused-vars": ["error", { ignoreUsingDeclarations: true }],
            // `env["NAME"]` вместо `env.NAME`: видно, что ключа может не быть.
            "@typescript-eslint/dot-notation": "off",
            // Зависимости сервиса – `static dependencies` и конструктор, другого состояния у части классов нет.
            "@typescript-eslint/no-extraneous-class": "off",
        },
    },
    {
        // Подставные реализации асинхронных интерфейсов часто ничего не ждут.
        files: ["**/*.test.ts", "src/testing/**"],
        rules: { "@typescript-eslint/require-await": "off" },
    },
);
