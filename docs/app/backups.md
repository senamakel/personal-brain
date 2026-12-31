# Updates, backups and moving

Your whole brain is in the folder `data`, inside the folder of Superbrain. Whoever has a copy of it can read your messages, so treat it like your phone.

## Make a backup

Do this before a big import or an update. Tell your coding agent:

```
Make a backup of my Superbrain data. Follow llms.txt in its folder.
```

By hand: stop Superbrain, copy the folder `data`, and start it again. Don't copy it while Superbrain runs, or the copy can be broken.

Don't keep the folder of Superbrain in iCloud, Dropbox or a similar service. They copy it while it is being used.

## Update

A notice in the menu tells you when there is a new version. Click it to see the commands, or tell your coding agent:

```
Update Superbrain to the newest version. Make a backup of my data first.
```

Your data stays, and is brought up to date by itself. What changed is under [What is new](../../CHANGELOG.md).

## Move to another computer

1. Set up Superbrain on the new computer.
2. Stop it on both.
3. Copy the folder `data` over.
4. Enter your key again under **Your AI**. Your settings are in another file, which **Appearance** shows.

## Delete it

- **An app's exported files:** `pnpm ingest:device --clean` deletes the files that were made to import your Mac's apps. What was imported stays.
- **Everything:** stop Superbrain and delete its folder. Your settings are in the folder `.config/superbrain` in your home folder. If you used Docker, `docker compose down -v` in the folder of Superbrain deletes the records of what your AI did. Run it before you delete the folder.
- Also delete your key at OpenRouter.

There is no button yet that removes a single app with everything in it.
