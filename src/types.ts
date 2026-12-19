export type Section = "server" | "browser" | "mobile";
export const SECTIONS: Section[] = ["server", "browser", "mobile"];

/** What a driver answers to one step (one JSON line). */
export interface Reply {
  ok: boolean;
  /** Why a step failed. `kind: "unsupported"` = the driver does not know this step. */
  error?: { status?: number; kind?: string; message?: string };
  /** Answer to `{ do: "storage" }`: nothing is kept on the device (no key written, no queue file). */
  storageEmpty?: boolean;
  /** Answer to `{ do: "storage" }`: the persisted send queue is empty. */
  queueEmpty?: boolean;
  /** Answer to `{ do: "storage" }`: `kind` of every error the client handed to its error callback. */
  errors?: string[];
}

/** Where the client under test sends, and who it is. */
export interface SessionContext {
  endpoint: string;
  property: string;
  secret: string;
  section: Section;
  /** Name of the case about to run. */
  caseName: string;
}

/** One client under test, for one case. */
export interface Session {
  step(step: Record<string, unknown>): Promise<Reply>;
  close(): Promise<void>;
}

/** Makes a fresh client (fresh storage) for each case. A driver process is one implementation; a function that wraps your client in the same process is another. */
export type Client = (ctx: SessionContext) => Session | Promise<Session>;
