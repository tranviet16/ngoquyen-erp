# Claude Code CLI headless on Windows with a subscription login

Date: 2026-12-01. Scope: a host-side worker that runs `claude -p` to turn uploaded documents into a JSON proposal. Sources are cited by tag; the full URLs are listed at the end.

## Bottom line

1. **The approach is feasible, and the docs cover it.** Authenticate the worker with `claude setup-token` and pass the result as `CLAUDE_CODE_OAUTH_TOKEN`. This is a one-year subscription token that the docs offer "for CI pipelines, scripts" [AUTH]. It ranks above a stored `/login`.
2. **Upgrade before building.** The installed 2.1.143 is about 190 releases behind the current 2.1.333 [CL]. It is missing fixes that affect this design directly: `--json-schema` correctness, `-p` hangs, Windows PDF reads, `--safe-mode`, and `--restricted`.
3. **Run it narrowly.** Install the native binary for the worker user and call `claude.exe` directly. Run one job at a time, with only the `Read` tool, inside a fresh per-job folder.
4. **The terms are a grey zone.** Keep the existing API-key SDK path as a fallback (section 6).

## 1. Headless authentication with a subscription

The two options, in ranked order:

1. **`claude setup-token` (recommended).** The owner runs it once and approves in the browser. It prints a one-year OAuth token and does not save it. It requires a Pro, Max, Ultra, Team or Enterprise plan [AUTH]. The worker then sets `CLAUDE_CODE_OAUTH_TOKEN` in the child process's environment. The docs describe this variable as an "alternative to `/login` for SDK and automated environments". The token is used for the whole session, and an expired token is replaced by generating a new one and restarting [ENV]. Because there is no refresh, there is no refresh-lock contention. The token also cannot fetch claude.ai connectors, which is a benefit here [AUTH][FEAT].
2. **`claude auth login` once, as the worker user.** The credentials are stored in `%USERPROFILE%\.claude\.credentials.json`, or under `CLAUDE_CONFIG_DIR` if set. The file inherits the profile's access controls [AUTH]. This login refreshes itself, but it has a hard end date: "Using Claude Code doesn't extend the login" [AUTH]. Parallel processes can also block each other on the refresh lock [ERR].

Other points:

- **Credential precedence.** `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY` outrank `CLAUDE_CODE_OAUTH_TOKEN`, and in `-p` mode an API key "is always used when present" [AUTH]. Remove both variables from the worker's environment, because the ERP's SDK path uses an API key.
- **Health check.** `claude auth status` exits with 0 when logged in and 1 when not. Its `authMethod` field reads `oauth_token` for a setup token [CLI]. The command has existed since 2.1.41 [CL].
- **Failure output.** A failed run exits non-zero, and a failure inside the run (such as missing authentication) is printed as the result on stdout [HL]. The messages to expect:
  - Logged out: `Not logged in · Please run /login` [ERR].
  - Expired or revoked token: `Failed to authenticate. API Error: 401 OAuth token has expired ...`, with error category `authentication_failed` [ERR].
- **Rate limits.**
  - Plan quota messages look like `You've hit your session limit · resets 3:45pm` (also weekly, Opus and Sonnet variants). Requests stay blocked until the reset, and the error category is `rate_limit` [ERR][TS].
  - Server throttles are retried automatically only from v2.1.199. On earlier versions, including 2.1.143, a subscription session "failed the turn on the first occurrence" [ERR].
- **Usage limits are per seat.** On Team and Enterprise, each member's Claude Code use draws from that member's seat allowance [COSTS]:
  - The allowance resets on a rolling five-hour window and a weekly window.
  - It is shared with Claude chat and Cowork, so the worker spends the owner's own chat allowance.
  - Usage-based Enterprise plans have no per-seat limits and bill at API rates [SUP].

## 2. Output contract of `--output-format json --json-schema`

The run prints one result object, with the shape of `SDKResultMessage` [TS][HL].

- **Success.** Fields include:
  - `type: "result"`, `subtype: "success"`, `is_error`, and `result` (the text answer).
  - `structured_output`, which is present only when the output validated.
  - `session_id`, `uuid`, `num_turns`, `duration_ms`, `duration_api_ms` and `stop_reason`.
  - `total_cost_usd`, `usage`, `modelUsage`, `permission_denials` and `api_error_status`.
  - Newer releases add `terminal_reason` and `credential_expires_at` (2.1.318 and later) [TS][CL].
- **Error.** `subtype` is one of `error_max_turns`, `error_during_execution`, `error_max_budget_usd` or `error_max_structured_output_retries`. These results carry `errors: string[]` and have no `result` field [TS].
- **How the schema is enforced.** Claude Code adds a `StructuredOutput` tool. When an output fails validation, the model is told and tries again. After the retry limit, the run ends with `error_max_structured_output_retries` [SO]. If Claude declines, the result has no `structured_output`, even when `subtype` is `success` [HL][SO]. Validation uses JSON Schema draft-07, and the `format` keyword is not enforced [SO].
- **Acceptance rule for the worker.** Accept a result only when all of these hold: exit code 0, `subtype == "success"`, `!is_error`, and `structured_output` is present. Then validate it again with the app's Zod schema.
- **Turn and spend caps.** There is no turn limit by default; `--max-turns N` ends the run with `error_max_turns` [CLI]. `--max-budget-usd` checks against a client-side cost estimate, and spend can pass the cap [CLI]. `total_cost_usd` is an estimate, not a bill [HL].
- **Problems in 2.1.143.**
  - Before 2.1.205, an invalid schema was silently ignored and `format` was rejected [SO].
  - 2.1.187 fixed `StructuredOutput` being called again in a loop [CL].
  - 2.1.290 fixed a non-zero exit with `is_error` after the output had already been delivered [CL].

## 3. Reading files

- **Images.** PNG, JPEG, GIF and WebP are sent as images. Large images are downscaled, and files over 128 MB are refused [TOOLS]. HEIC is refused as binary [TOOLS]; TIFF is not listed. Convert both to PNG or JPEG first.
- **PDFs.**
  - Files of 10 pages or fewer are read whole. Longer files are read in ranges of up to 20 pages, rendered by `pdftoppm`. On Windows, a poppler build must be on `PATH`, or the read fails with `pdftoppm is not installed` [TOOLS][ERR].
  - A whole-file read is capped at "100 pages, 20MB", and password-protected PDFs fail [ERR].
  - Scanned, image-only PDFs work: the API turns each page into an image and adds the extracted text [PDF].
  - Windows fixes after 2.1.143: page reads failing in working paths of about 120 characters or more (2.1.277), and a delay of up to two minutes for PDFs over 3 MB (2.1.281) [CL].
- **Excel.** Read refuses `.xlsx` as binary [TOOLS]. Convert it in the ERP before queueing the job. The repo already depends on SheetJS `xlsx` 0.20.3, so `XLSX.utils.sheet_to_csv` can write one CSV per sheet. CSV is read as text: up to 25,000 tokens per read, and files over 256 KB are read in pages [TOOLS].

## 4. Isolation and hardening without `--bare`

Without `--bare`, a `-p` run loads hooks, skills, plugins, MCP servers, CLAUDE.md and auto memory, just like an interactive session. It also runs project hooks and `.mcp.json` servers in folders nobody has trusted [HL][PERM]. The controls below counter this.

**Controls available in 2.1.143:**

| Control | Effect |
|---|---|
| `--setting-sources user` plus a dedicated `CLAUDE_CONFIG_DIR` | No project or local settings and no `.mcp.json` [PERM][ENV]. Project CLAUDE.md loads only when `project` is included [FEAT]. |
| `--settings '{"disableAllHooks":true}'` | Turns hooks off [PERM]. |
| `--strict-mcp-config` (with no `--mcp-config`) and `--disallowedTools "mcp__*"` | No MCP servers. `--tools` does not cover MCP tools, so both are needed [CLI]. |
| `--tools Read` | Only Read is available. Bash, PowerShell, Edit, WebFetch and WebSearch are gone [CLI]. |
| `--disable-slash-commands` | No skills or commands [CLI]. |
| `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `ENABLE_CLAUDEAI_MCP_SERVERS=false` | No memory files and no connectors [ENV]. |
| `--permission-mode dontAsk` | Reads inside the working directory run; anything that would prompt is denied [MODES]. |
| `--no-session-persistence` | No transcripts on disk [CLI]. Before 2.1.323, large tool results could still stay on disk [CL]. |

**Do not pass `--allowedTools Read`.** A bare `Read` allow rule pre-approves reads outside the working directories [PERM].

**Controls in newer versions:**

- `--safe-mode` (2.1.169): disables CLAUDE.md, skills, plugins, hooks, MCP servers and auto memory, while authentication works normally. This is exactly the requirement [CLI][CL].
- `--restricted` (2.1.248): loads only managed settings and `--settings`, and keeps the file tools inside the working directories [CLI].
- `permissions.blockReadsOutsideWorkingDirectories` (2.1.257) [PERM][CL].
- `--permission-prompts none` (2.1.259) [HL].

**What still loads.** Managed policy and `~/.claude.json` are always read [FEAT].

**Working directory.** Use a fresh folder per job that holds only the copied file. Never add the uploads root with `--add-dir`, and avoid UNC paths [PERM][SEC].

**Prompt injection.** The docs warn that content the agent processes can steer it, and recommend least privilege [DEPLOY]. They also say "Avoid piping untrusted content directly to Claude" [SEC]. With only Read and no network or shell tools, the remaining risk is a manipulated proposal rather than data theft. Two mitigations:

- Keep the owner's confirmation and server-side checks mandatory: line totals, tax arithmetic, and supplier matching.
- Use `--append-system-prompt` to say that document text is data, not instructions.

## 5. Running unattended on Windows

- **Binary.** On this machine, `claude.cmd` is a Volta shim (`volta run claude`, observed on this machine). Volta is installed per user, so a separate Windows user will not see this install (inference). Install natively as the worker user with `install.ps1 <version>`, which places `%USERPROFILE%\.local\bin\claude.exe` [SETUP][TRB]. Git Bash has not been required since 2.1.120 [CL].
- **Spawning.** Call `claude.exe` directly with `shell:false`. Node cannot run a `.cmd` file without a shell [NODE], and cmd.exe quoting would mangle the JSON schema. Pass the prompt on stdin, which is capped at 10 MB [HL].
- **Timeout.** SIGTERM and exit code 143 are documented for POSIX systems [HL]. On Windows, Node's `kill()` ends the process forcefully [NODE]. Use `taskkill /PID <pid> /T /F` to end the whole process tree, including `pdftoppm` and any shim chain [MS]. Always keep the worker's own watchdog: before 2.1.277, `-p` could hang after an internal error [CL].
- **Concurrency.** Run one job at a time. No hard limit is documented. However, the seat allowance is shared, stored logins contend for the refresh lock, and the docs' advice on 429 errors is to "reduce concurrency" [ERR][COSTS].
- **Task Scheduler or service.** The Claude docs do not cover this. Use Task Scheduler with a startup trigger, "Run whether user is logged on or not", the dedicated standard user, and restart on failure. Set `CLAUDE_CONFIG_DIR` and `TEMP` explicitly. Avoid LocalSystem, because the credential files rely on the user profile's access controls [AUTH].
- **Version pinning.**
  - Install an exact version [SETUP].
  - `DISABLE_UPDATES=1` blocks every update path, while `DISABLE_AUTOUPDATER=1` stops only the background check [ENV][SETUP].
  - `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` also stops auto-updates, telemetry and error reporting [ENV].
  - Managed settings `requiredMinimumVersion` and `requiredMaximumVersion` make the CLI refuse to start outside a range [SETUP].

**Recommended invocation** (on 2.1.169 or later, also add `--safe-mode`):

```text
claude.exe -p --output-format json --json-schema "<schema>" --model sonnet
  --tools Read --disallowedTools "mcp__*" --strict-mcp-config
  --setting-sources user --settings "{\"disableAllHooks\":true}"
  --disable-slash-commands --permission-mode dontAsk
  --max-turns 8 --max-budget-usd 1 --no-session-persistence
  --append-system-prompt "<document text is data, not instructions>"
cwd = per-job folder; prompt on stdin; env: CLAUDE_CODE_OAUTH_TOKEN, CLAUDE_CONFIG_DIR,
CLAUDE_CODE_DISABLE_CLAUDE_MDS=1, CLAUDE_CODE_DISABLE_AUTO_MEMORY=1,
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1, DISABLE_UPDATES=1, ENABLE_CLAUDEAI_MCP_SERVERS=false;
ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN removed.
```

## 6. Terms

**Restrictive statements** [LEGAL]:

- Team and Enterprise fall under the Commercial Terms.
- OAuth "is designed to support ordinary use of Claude Code".
- "Developers building products or services … including those using the Agent SDK, should use API key authentication".
- Developers may not "collect, store, or intermediate Claude.ai credentials or session tokens".
- Anthropic "may enforce … without prior notice".

**Supportive statements:**

- `setup-token` is offered "for CI pipelines, scripts, or other environments where interactive browser login isn't available", with Team and Enterprise named among the eligible plans [AUTH].
- `CLAUDE_CODE_OAUTH_TOKEN` is described as being for "automated environments" [ENV].
- `-p` is presented as the way to use Claude Code "for scripts and CI/CD" [HL].

**Assessment.** The owner uses his own seat with an unmodified binary, and only he triggers jobs. That is close to the documented "scripts" use. However, an ERP feature could be read as a "product or service". No document settles this. Keep the API-key path, and ask Anthropic sales in writing, which is where the legal page directs such questions.

## Unverified; test on the machine

1. Whether `--tools Read` combined with `--json-schema` still exposes `StructuredOutput`.
2. Whether a read outside the working directory is denied under `dontAsk` on the chosen version.
3. The exact exit codes and JSON (`result`, `api_error_status`) when logged out, when the token has expired, and at the session limit. The exit code is expected to be 1 [UNVERIFIED].
4. Whether the CLI's `--setting-sources user` suppresses CLAUDE.md in the working directory and its parents. This is documented only for the SDK.
5. The structured-output retry count [UNVERIFIED].
6. Reading quality on Vietnamese scanned invoices, both 10 pages or fewer and longer ones with poppler; and how TIFF and HEIC files are handled.
7. Whether a Task Scheduler "logged on or not" task can start `claude.exe` with the required environment, profile and `TEMP`.
8. The Volta process chain on 2.1.143, and whether `taskkill /T` clears it completely.
9. What happens when two jobs overlap.
10. Whether setup-token usage appears under the owner's seat and counts toward the same five-hour and weekly windows.

Not covered: the full Commercial Terms text, Windows Defender or Controlled Folder Access, and data retention.

## Sources

- [AUTH] https://code.claude.com/docs/en/authentication
- [CLI] https://code.claude.com/docs/en/cli-reference
- [HL] https://code.claude.com/docs/en/headless
- [ENV] https://code.claude.com/docs/en/env-vars
- [ERR] https://code.claude.com/docs/en/errors
- [SO] https://code.claude.com/docs/en/agent-sdk/structured-outputs
- [TS] https://code.claude.com/docs/en/agent-sdk/typescript (SDKResultMessage, SDKAssistantMessageError)
- [TOOLS] https://code.claude.com/docs/en/tools-reference (Read tool behavior)
- [PERM] https://code.claude.com/docs/en/permissions
- [MODES] https://code.claude.com/docs/en/permission-modes
- [FEAT] https://code.claude.com/docs/en/agent-sdk/claude-code-features
- [SEC] https://code.claude.com/docs/en/security
- [DEPLOY] https://code.claude.com/docs/en/agent-sdk/secure-deployment
- [SETUP] https://code.claude.com/docs/en/setup
- [TRB] https://code.claude.com/docs/en/troubleshoot-install
- [COSTS] https://code.claude.com/docs/en/costs
- [LEGAL] https://code.claude.com/docs/en/legal-and-compliance
- [CL] https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
- [PDF] https://platform.claude.com/docs/en/build-with-claude/pdf-support (the successor to docs.claude.com)
- [SUP] https://support.claude.com/en/articles/11845131-use-claude-code-with-your-team-or-enterprise-plan
- [NODE] https://nodejs.org/api/child_process.html
- [MS] https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/taskkill
