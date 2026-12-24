/** Текст того, что поймал `catch`: бросить можно и не `Error`. */
export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
