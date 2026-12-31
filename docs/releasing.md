# Releasing

1. Add a section for the new version at the top of `CHANGELOG.md`, such as `## 0.2.0 (2027-01-15)`. It becomes the text of the release, so write it for the people who use Superbrain.
2. Set the same version in `package.json` and in `server/updates.ts`, commit, and push `main`.
3. Tag it:

   ```sh
   git tag -a v0.2.0 -m "Superbrain 0.2.0" && git push origin v0.2.0
   ```

GitHub then runs every check again and publishes the release. If a check fails, or the changelog says nothing about the version, there is no release. Fix it, and use the next version number.
Everybody who has the dashboard open sees the new version there within half a day, with the commands to update.
A version such as `0.2.0-beta.1` is marked as a pre-release, and the dashboard doesn't mention it.

## The checks

They run on every push to `main` and every pull request:

- types, build and all tests, on Linux and macOS with Node 26
- the demo starts and answers
- the Docker image builds, the API and the MCP server start in it, and the MCP server is off
- no export, database or key is in the repository, and no link in the documentation is broken: `node scripts/check-repo.ts`
- a CodeQL security scan, also once a week

None of them has a key or calls a model.
