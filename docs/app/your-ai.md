# Your AI

Superbrain doesn't come with an AI. You choose where it runs, under **Settings**, **Your AI**.

## Which one should I choose?

| | On the internet | On this computer |
| --- | --- | --- |
| Good for | most people | people who want nothing to leave |
| Price | what you use, see [Usage](usage.md#how-much-is-it) | free |
| Computer | any | a strong one, with at least 16 GB of memory |
| Speed | fast | slower |
| Who sees your messages | a company that agreed to keep nothing | nobody |

You can change it later. Each keeps its own settings, so you can go back and forth.

## On the internet

Superbrain uses OpenRouter, a service that passes your requests on to companies that run AI models.

1. Make an account at [OpenRouter](https://openrouter.ai) and add some money, such as $10.
2. Open [the page for keys](https://openrouter.ai/settings/keys) and press **Create key**. Give it a spending limit and copy it.
3. Paste it under **Your AI** and press **Save**.
4. Press **Check that it works**. It sends one made-up sentence.

Every request says that only companies may answer that keep nothing and don't train on it. No setting turns that off.

A key is like a password. Don't send it to anybody and don't paste it into a chat. If it gets out, delete it at OpenRouter and make a new one.

## On this computer

1. Install [Ollama](https://ollama.com/download), or LM Studio, and open it.
2. Download a model. In Ollama that is `ollama pull gpt-oss:20b` in a terminal, a download of many gigabytes.
3. Choose it on the page.

If Superbrain can't find it, look whether the program is open, and press **Look again**.

## For experts

Superbrain does four kinds of work, and you can choose a model for each: reading messages, finding opportunities, answering questions, and searching by meaning. **Test** sends one made-up sentence to it.

- If you change the model for searching, everything has to be read once more for it, which costs money.
- **Another service** takes any address that speaks the OpenAI API. Superbrain can't promise what such a service does with your messages, and warns you.

All settings, your keys too, are in one file on your computer that only you can read. **Appearance** shows where. For the same settings in a file called `.env`, see the [technical guide](../guide.md#settings).
