/** [source under the monorepo, name in fixtures/] */
export const FIXTURES: [string, string][];
export function inMonorepo(): boolean;
/** Fixtures that differ from their source (names). */
export function stale(): string[];
export function copyFixtures(): void;
