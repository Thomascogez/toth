import { Console, Effect, Stdio } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const inspector = "@modelcontextprotocol/inspector@2.18.0";

/**
 * Opens the MCP Inspector on the MCP endpoint at `url`, sending `headers` with
 * every request, after printing both for other clients. toth speaks only MCP's
 * stateless revision (2026-07-28), which the Inspector calls the modern era.
 * The script's own arguments go to the Inspector first, where its mode flags
 * must be: `--cli --method tools/list` lists the tools without a browser.
 */
export const openInspector = Effect.fn("openInspector")(function* (
  url: string,
  headers: Readonly<Record<string, string>>,
) {
  const headerLines = Object.entries(headers).map(([header, value]) => `${header}: ${value}`);
  yield* Console.log([`MCP endpoint: ${url}`, ...headerLines, ""].join("\n"));
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const exitCode = yield* spawner.exitCode(
    ChildProcess.make(
      "vp",
      [
        "dlx",
        inspector,
        ...(yield* (yield* Stdio.Stdio).args),
        "--transport",
        "http",
        "--protocol-era",
        "modern",
        "--server-url",
        url,
        ...headerLines.flatMap((line) => ["--header", line]),
      ],
      { stdin: "inherit", stdout: "inherit", stderr: "inherit" },
    ),
  );
  if (exitCode !== 0) {
    return yield* Effect.die(new Error(`The MCP Inspector exited with code ${exitCode}`));
  }
});
