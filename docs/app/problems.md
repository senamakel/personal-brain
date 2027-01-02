# When something is wrong

Look for what you see. If nothing helps, tell your coding agent what the app says, or [report it](https://github.com/tinyhumansai/superbrain/issues). Never put real messages or names into a report.

## The page doesn't open

Superbrain isn't running. Tell your coding agent "Start Superbrain", or type `pnpm dev` in its folder, or `pnpm stack` if you use Docker. Then open http://localhost:5555.

## It says that something didn't load

Press **Try again**. If it comes back, the part that keeps your data has stopped. Start Superbrain again.

## Somebody or something is missing

- Is the button at the top right set to one app? Choose **All apps**.
- Is a filter still on? Clear the field and the choices above the list.
- Did you import the app since they wrote? New messages don't come in by themselves.
- Members of big groups you don't know aren't added.

## Today has no finds

Open **Progress** and do what comes next. If everything is up to date, your AI found nothing worth telling you. Clear goals in [My world](my-world.md) help, and so do more messages.

## The AI doesn't work

Go to **Settings**, **Your AI** and press **Check that it works**. It says what is wrong.

- **On the internet:** the key may be wrong or deleted, its spending limit may be reached, or there is no money left in your account at OpenRouter.
- **On this computer:** open Ollama or LM Studio, and see that a model is downloaded.

## An answer or a find is wrong

It happens. Open the messages behind it, and press **Not useful** for a find. For Ask, say what was wrong, or ask in another way.

## My Mac refuses to read an app

Allow **Full Disk Access**: see [Allow it on a Mac](your-apps.md#allow-it-on-a-mac). Quit the terminal program completely afterwards, or nothing changes.

## Usage says that requests went wrong

A few are normal: Superbrain tries again by itself. The page says what the problem was and what to do. If it is always the same one, open **Your AI** and press **Test**. See [Usage](usage.md).

## Usage shows less than I spent

It counts from the version that brought the page. What came before is one total at the bottom. A service that gives no price is marked **No price**.

## It says that another program uses the database

Superbrain runs twice, once in Docker and once without. Only one may use your data at a time. Stop one of them. See the [technical guide](../guide.md#everything-in-docker-with-langfuse).

## My assistant can't connect

On the page **Assistants**, go through the four steps again: is it on, does the helper program run, and did you paste the key? If you lost the key, revoke it and make a new one.
