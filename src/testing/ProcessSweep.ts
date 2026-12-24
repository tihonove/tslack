import { readdirSync, readFileSync } from "node:fs";

/**
 * Убивает все процессы, в окружении которых есть эта переменная с этим значением. Фоновый демон отвязан
 * от запустившего его теста, и если тест упал на полпути, найти процесс больше не по чему. Только Linux.
 */
export function killByEnvironment(variable: string, value: string): void {
    const marker = `${variable}=${value}`;
    for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
        try {
            if (Number(pid) === process.pid) continue;
            if (readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(marker)) {
                process.kill(Number(pid), "SIGKILL");
            }
        } catch {
            // Чужой процесс или уже закончился.
        }
    }
}
