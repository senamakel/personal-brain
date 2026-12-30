// @vitest-environment node
import { expect, test } from 'vitest'
import { langfuseConfig } from './langfuse.ts'

const keys = { BRAIN_LANGFUSE_PUBLIC_KEY: 'pk', BRAIN_LANGFUSE_SECRET_KEY: 'sk' }

test('without keys there is nothing to send to, whatever else is in the shell', () => {
  expect(langfuseConfig({})).toBeNull()
  expect(langfuseConfig({ LANGFUSE_PUBLIC_KEY: 'work', LANGFUSE_SECRET_KEY: 'work', LANGFUSE_BASE_URL: 'https://cloud.langfuse.com' })).toBeNull()
})

test('this computer and the Compose service are fine', () => {
  expect(langfuseConfig(keys)).toMatchObject({ url: 'http://127.0.0.1:3300', publicUrl: 'http://localhost:3300' })
  expect(langfuseConfig({ ...keys, LANGFUSE_PORT: '3310' })?.url).toBe('http://127.0.0.1:3310')
  for (const url of ['http://localhost:3000/', 'http://127.0.0.1:1', 'http://[::1]:3000', 'http://langfuse-web:3000'])
    expect(langfuseConfig({ ...keys, BRAIN_LANGFUSE_URL: url })).toMatchObject({ url: url.replace(/\/$/, ''), publicUrl: 'http://localhost:3300' })
})

test('any other computer is refused unless that is allowed by name', () => {
  for (const url of ['https://cloud.langfuse.com', 'http://localhost.evil.example', 'http://127.0.0.1@evil.example', 'http://192.168.1.20:3000', 'nonsense']) {
    expect(() => langfuseConfig({ ...keys, BRAIN_LANGFUSE_URL: url })).toThrow('private chats')
    expect(() => langfuseConfig({ ...keys, BRAIN_LANGFUSE_URL: url, BRAIN_LANGFUSE_ALLOW_REMOTE: 'no' })).toThrow('private chats')
  }
  const url = 'https://langfuse.home.example'
  expect(langfuseConfig({ ...keys, BRAIN_LANGFUSE_URL: url, BRAIN_LANGFUSE_ALLOW_REMOTE: 'yes' })).toMatchObject({ url, publicUrl: url })
})
