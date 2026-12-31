import { runCli } from './cli-main.ts'

await runCli(async () => (await import('../tools/viewer-template.ts')).viewerTemplate())
