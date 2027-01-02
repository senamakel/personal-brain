# Commands

You don't need this page if a coding agent does it for you. Type the commands in a terminal, in the folder of Superbrain.

If you run it with Docker, put `docker compose run --rm` in front and leave out `pnpm`, as in `docker compose run --rm ingest`. That goes for `ingest`, `embed`, `worker` and `scrub`. The commands that read your Mac run without Docker.

## Start and stop

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts Superbrain on http://localhost:5555. Ctrl+C stops it |
| `pnpm stack` | Starts all of it in Docker, with the counter for costs. `docker compose stop` stops it |
| `pnpm demo` | Starts the demo with made-up people on http://localhost:5174 |
| `pnpm mcp` | Starts the helper program for [assistants](assistants.md). With `pnpm stack` it runs already |

## Bring in data

| Command | What it does |
| --- | --- |
| `pnpm ingest <file> --no-llm` | Imports a file or folder and tidies it up, without an AI |
| `pnpm ingest:device --list` | Shows which apps on this Mac can be read |
| `pnpm ingest:device whatsapp` | Writes a file from an app on this Mac, which you then import |
| `pnpm ingest:google <folder>` | The same from a Google Takeout |
| `pnpm ingest:notion` | The same from Notion |
| `pnpm ingest:slack` | The same from Slack |
| `pnpm daily` | Brings in what is new from every app on this Mac, and Slack, that you imported before |
| `pnpm daily --install` | Does that every day at 09:00. `--at 18:30` is another time, `--ai` also lets your AI read it, which costs money, and `--uninstall` stops it |

Add `--dry-run` to only count. For two accounts of one app, add `--account-name Work`.

## Let your AI work

These cost money, unless your AI runs on your computer.

### Read messages

`pnpm ingest --dry-run` shows how much there is. `pnpm ingest --limit 3` tries three requests, and `pnpm ingest` reads everything.

### Make them easy to find

`pnpm embed --dry-run` shows what it costs, and `pnpm embed` does it.

### Look for opportunities

`pnpm worker --once --limit 10` looks at ten people, and `pnpm worker --once` at everybody who waits. `pnpm worker --once --again 2027-01-15T09:00Z` looks at everybody once more, which is useful when your goals changed.

## Other commands

| Command | What it does |
| --- | --- |
| `pnpm person Ada` | Prints what Superbrain knows about somebody |
| `pnpm scrub --dry-run` | Looks for passwords and keys in what is already there. Without `--dry-run` it removes them. Make a backup and stop the app first |

For programmers: `pnpm seed` fills an empty database with made-up people, `pnpm start` runs only the server, `pnpm test`, `pnpm typecheck` and `pnpm build` check the code.

Every option is in the [technical guide](../guide.md).
