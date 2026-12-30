# personal-brain

A personal brain to analyze everything about your life (contacts, messages, socials, etc.).

It stores your network in a local SQLite file, shows it as a 3D graph, and exposes
everything over GraphQL so agents can search it and write back what they find.

## Run it

Needs Node 24+ and pnpm.

```sh
pnpm install
pnpm seed   # optional: fictional demo data, only fills an empty database
pnpm dev    # UI on http://localhost:5173, GraphQL on http://localhost:4000/graphql
```

`pnpm test` runs the API tests, `pnpm build` type-checks and bundles the UI.

## Layout

- `server/`: GraphQL Yoga on top of Node's built-in SQLite. Tables are in `schema.sql`.
- `src/`: Vite, React, shadcn/ui, a Zustand store, and a three.js graph (`react-force-graph-3d`).
- `data/`: your database and raw exports. Gitignored. Set `BRAIN_DB` to use another path.

## Privacy

The API has no authentication, so it only listens on localhost. Keep exports in `data/`
and never commit them.

## Not built yet

Importers (LinkedIn, Telegram, WhatsApp, etc.) and a built-in agent runner. For now, point
any coding agent at this repo; `AGENTS.md` tells it how to use the data.

## License

[GPL-3.0](LICENSE). Use it, change it, share it; if you distribute a modified version, it
has to stay open under the same license.
