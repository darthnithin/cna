import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { Side } from '../../src/model.ts'

export const engineCommit = 'b3130f57c94f67cc0ab520ac61ca51a94c983d02'
export const rulesCommit = '891165d0233364b691c3a197045c0cf3b0e572c3'
const root = fileURLToPath(new URL('../../', import.meta.url))

function build(peer: string, binary: string) {
  // A checkout may keep Rust entirely local. Respect explicit user homes
  // and leave the parent process and the user's shell configuration alone.
  const cache = join(root,'.git/rust')
  const cargo = join(cache,'cargo')
  const local = !process.env.CARGO_HOME && !process.env.RUSTUP_HOME &&
    existsSync(join(cargo,'bin/cargo')) && existsSync(join(cache,'rustup/toolchains'))
  const env = { CARGO_PROFILE_DEV_DEBUG:'0', CARGO_INCREMENTAL:'0', ...process.env,
    ...(local ? { CARGO_HOME:cargo, RUSTUP_HOME:join(cache,'rustup'), RUSTUP_TOOLCHAIN:process.env.RUSTUP_TOOLCHAIN ?? 'stable',
      PATH:join(cargo,'bin')+delimiter+(process.env.PATH ?? '') } : {}) }
  const run = (command: string, args: string[]) => execFileSync(command, args, {
    cwd: peer, encoding: 'utf8', maxBuffer: 16 << 20, env,
  })
  for (const [dir, pin] of [['.', engineCommit], ['vendor/cna', rulesCommit]]) {
    assert.equal(run('git', ['-C', dir, 'rev-parse', 'HEAD']).trim(), pin, 'Unexpected ' + dir + ' revision')
    run('git', ['-C', dir, 'diff', '--exit-code', 'HEAD', '--'])
  }
  const scenario = 'data/scenarios/operation-brevity.json'
  assert.ok(readFileSync(join(root, scenario)).equals(readFileSync(join(peer, 'vendor/cna', scenario))))
  // Use precisely the libraries and features Cargo selected for cna-play.
  // This works with both the shared deps folder and per-crate build folders.
  const records = run('cargo', ['build', '--locked', '-q', '-p', 'cna-play', '--message-format=json'])
  const paths = new Set<string>()
  const links = new Map<string, string>()
  for (const line of records.trim().split('\n')) {
    const artifact = JSON.parse(line)
    if (artifact.reason !== 'compiler-artifact') continue
    for (const path of artifact.filenames as string[]) {
      if (/\.(rlib|dylib|dll|so)$/.test(path)) paths.add(dirname(path))
      const name = artifact.target.name
      if ((name === 'cna_game' || name === 'serde_json') && path.endsWith('.rlib')) links.set(name, path)
    }
  }
  assert.equal(links.size, 2)
  run('rustc', ['--edition=2024', join(root, 'tools/brevity/peer.rs'), '-o', resolve(binary),
    ...[...paths].flatMap(path => ['-L', 'dependency=' + path]),
    ...[...links].flatMap(([name, path]) => ['--extern', name + '=' + path])])
}

export interface PeerPiece {
  id: string, side: Side, kind: string, toe: number, cpa: string, morale: number,
  weapons?: { weapon: string, points: number }[], parent: string | null,
  location: { hex?: string, pending?: unknown } | string, cp_spent: number, cohesion: { level: number, dp_tally: number },
}
export interface PeerState {
  clock: { game_turn: number, stage: number, phase: string, half: string | null, segment: string | null },
  pieces: Record<string, PeerPiece>,
  pending: { 'declare-zoc'?: { hexes: string[] }, sealed?: {step: string}, reaction?: unknown } | null,
  control: Record<string, Side>, rng: { draws: number },
  over: (Record<Side, string | null> & { points: Record<Side, number> }) | null,
  combat: unknown, cycle: unknown,
}
export interface PeerFrame {
  actor: Side | null, state: PeerState, error?: { rule: string, reason: string },
  dice: number[], events?: unknown[],
}

/** Keep a single data loader alive. Each start creates an independent game. */
export function openPeer(repository: string, binary: string) {
  const peer = resolve(repository)
  build(peer, binary)
  const child = spawn(resolve(binary), [], { cwd: peer, stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', resolve)
  })
  async function send<T>(message: unknown): Promise<T> {
    child.stdin.write(JSON.stringify(message) + '\n')
    const line = await lines.next()
    if (line.done) throw new Error('Peer exited early with code ' + await exit)
    return JSON.parse(line.value)
  }
  return {
    start: (seed: number) => send<Pick<PeerFrame,'actor' | 'state'> & { tape: number[] }>({ seed }),
    step: (player: Side, order: unknown) => send<PeerFrame>({ player, order }),
    replay: () => send<{ replayed: boolean, log: unknown }>({ replay: true }),
    async close() {
      child.stdin.end()
      assert.equal(await exit, 0)
    },
  }
}
export type Peer = ReturnType<typeof openPeer>
