/** The files that deploy the server: nobody outside can set them off, and they give away nothing about the cloud project, as the repository is public. */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { secretSeed } from '../src/server/starter.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), read = (f: string): string => readFileSync(resolve(ROOT, f), 'utf8');
const under = (dir: string): string[] => readdirSync(resolve(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => resolve(e.parentPath, e.name).slice(resolve(ROOT).length + 1));
const WORKFLOW = '.github/workflows/deploy.yml';
/** What the workflow says, without its comments. */
const flow = read(WORKFLOW).split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');
/** The lines of a top-level key, up to the next one. */
const part = (key: string): string => new RegExp(`^${key}:.*\\n(?:(?:[ ].*)?\\n)*`, 'm').exec(flow)?.[0] ?? '';

describe('the deployment', () => {
  it('starts by hand, and for nothing else', () => {
    expect([...part('on').matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])).toEqual(['workflow_dispatch']);
    expect(part('on')).not.toMatch(/\bpush\b/);
    expect(flow).not.toMatch(/pull_request|workflow_run|issue_comment/);
    // All that the job's `if` says about the event
    expect(flow.match(/^.*github\.event_name.*$/gm)).toEqual(["      && github.event_name == 'workflow_dispatch'"]);
  });
  it('runs in this repository, on its default branch, after an approval', () => {
    expect(flow).toContain('github.repository_id == vars.DEPLOY_REPOSITORY_ID');
    expect(flow).toContain("github.ref == format('refs/heads/{0}', github.event.repository.default_branch)");
    expect(flow.match(/^ {4}runs-on:/gm)).toHaveLength(1);
    expect(flow.match(/^ {4}environment: production$/gm)).toHaveLength(1);
  });
  it('may read the code and ask for a token, and no more', () => {
    expect(flow).toMatch(/^permissions: \{\}$/m);
    expect(/^ {4}permissions:\n((?: {6}.*\n)+)/m.exec(flow)?.[1]).toBe('      contents: read\n      id-token: write\n');
    expect(flow.match(/permissions:/g)).toHaveLength(2);
  });
  it('uses the actions of others at one exact commit', () => {
    const uses = [...flow.matchAll(/^.*\buses:\s*(\S+)/gm)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
  });
  it('brings the database up to date before the tick job, and that before the server', () => {
    const steps = ['docker build', 'google-github-actions/auth@', 'run jobs execute "$MIGRATE_JOB"', 'run jobs update "$TICK_JOB"', 'run deploy "$SERVICE"', '"$URL/ready"'].map((s) => flow.indexOf(s));
    expect(steps.every((at, i) => at > (steps[i - 1] ?? 0))).toBe(true);
  });
  it('uses the names that the scripts make', () => {
    for (const [, name, value] of read('scripts/cloud/lib.sh').matchAll(/^ {2}(SERVICE|TICK_JOB|MIGRATE_JOB)=(\S+)$/gm)) expect(flow).toContain(`${name}: ${value}\n`);
  });
});

/** Runs a script with a `gcloud` that writes its arguments down, one call a line, and answers as `answers` says (shell, `$*` are the arguments). */
function withCloud(script: string[], env: Record<string, string>, answers: string, input = '', /** Other programs to stand in for, as shell. */ programs: Record<string, string> = {}): { status: number | null; said: string; calls: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'cloud-')), log = join(dir, 'calls');
  try {
    writeFileSync(log, ''); writeFileSync(join(dir, 'gcloud'), `#!/bin/bash\necho "$*" >> '${log}'\n${answers}\n`); chmodSync(join(dir, 'gcloud'), 0o755);
    for (const [name, text] of Object.entries(programs)) { writeFileSync(join(dir, name), `#!/bin/bash\n${text}\n`); chmodSync(join(dir, name), 0o755); }
    const r = spawnSync('bash', script, { env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, GITHUB_ENV: join(dir, 'env'), ...env }, input, encoding: 'utf8' });
    return { status: r.status, said: r.stdout + r.stderr, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean) };
  } finally { rmSync(dir, { recursive: true }); }
}

describe('the switches of a test', () => {
  const OWN = 'https://own.example.com', GAME = 'https://play.example.com', FROM = 'Game <game@example.com>';
  const step = (name: string): string => new RegExp(`- name: ${name}[^]*?\\n {8}run: \\|\\n((?: {10}.*\\n|\\n)+)`).exec(read(WORKFLOW))![1].replace(/^ {10}/gm, '');
  const checks = (env: Record<string, string>) => withCloud(['-eo', 'pipefail', '-c', step('Check the settings')], { PROJECT: 'p', REGION: 'r', PROVIDER: 'projects/1/x', ALLOWED_ORIGIN: '', EMAIL_FROM: '', SERVE_GAME: '', EMAIL_SIGN_IN: '', LIMIT_SIGN_IN: '', MAKE_WORLD: 'false', GROW_WEEKS: '0', ...env }, '');
  /** The settings and the secrets the service gets. */
  const deployed = (env: Record<string, string>): { settings: string[]; secrets: string[]; said: string } => {
    const { calls, said, status } = withCloud(['-eo', 'pipefail', '-c', step('Deploy the server')], { PROJECT: 'p', REGION: 'r', SERVICE: 's', IMAGE: 'i', ...env }, `case "$*" in *describe*) echo ${OWN} ;; esac`), call = calls.at(-1)!;
    expect([status, calls.length]).toEqual([0, 2]);
    return { settings: /--set-env-vars=\^\|\^(.*?) --set-secrets/.exec(call)![1].split('|'), secrets: /--set-secrets=(\S+)/.exec(call)![1].split(','), said };
  };
  const USUAL = ['DATABASE_URL=database-url:latest', 'AUTH_SECRET=auth-secret:latest', 'EMAIL_API_KEY=email-api-key:latest'];
  it('change nothing when they are not there', () => {
    expect(checks({ ALLOWED_ORIGIN: GAME, EMAIL_FROM: FROM }).status).toBe(0);
    for (const env of [{ EMAIL_FROM: FROM }, { ALLOWED_ORIGIN: GAME }] as Record<string, string>[]) expect(checks(env)).toMatchObject({ status: 1, said: expect.stringMatching(/has no value for (ALLOWED_ORIGIN|EMAIL_FROM)/) });
    const d = deployed({ ALLOWED_ORIGIN: GAME, EMAIL_FROM: FROM });
    expect(d.settings).toEqual(['TRUSTED_PROXIES=1', 'DB_CONNECTIONS=8', `ALLOWED_ORIGIN=${GAME}`, `API_ADDRESS=${OWN}`, `EMAIL_FROM=${FROM}`]);
    expect(d.secrets).toEqual(USUAL);
  });
  it('SERVE_GAME puts the game at the address of the service, which the log shows only to have it masked', () => {
    expect(checks({ SERVE_GAME: '1', LIMIT_SIGN_IN: '1', EMAIL_FROM: FROM }).status).toBe(0);
    const d = deployed({ SERVE_GAME: '1', EMAIL_FROM: FROM, ALLOWED_ORIGIN: GAME });
    expect(d.settings).toEqual(['TRUSTED_PROXIES=1', 'DB_CONNECTIONS=8', `ALLOWED_ORIGIN=${OWN}`, `API_ADDRESS=${OWN}`, `EMAIL_FROM=${FROM}`, 'SERVE_GAME=1']);
    expect(d.secrets).toEqual(USUAL);
    expect(d.said).toBe(`::add-mask::${OWN}\n`);
  });
  it('EMAIL_SIGN_IN=off needs nothing for emails, and LIMIT_SIGN_IN takes the list from the secret', () => {
    expect(checks({ SERVE_GAME: '1', EMAIL_SIGN_IN: 'off', LIMIT_SIGN_IN: '1' }).status).toBe(0);
    const d = deployed({ SERVE_GAME: '1', EMAIL_SIGN_IN: 'off', LIMIT_SIGN_IN: '1', GOOGLE_CLIENT_ID: 'c' });
    expect(d.settings.slice(4)).toEqual(['GOOGLE_CLIENT_ID=c', 'SERVE_GAME=1', 'EMAIL_SIGN_IN=off', 'LIMIT_SIGN_IN=1']);
    expect(d.secrets).toEqual(['DATABASE_URL=database-url:latest', 'AUTH_SECRET=auth-secret:latest', 'GOOGLE_CLIENT_SECRET=google-client-secret:latest', 'ALLOWED_EMAILS=allowed-emails:latest']);
    expect(flow).not.toMatch(/(vars|secrets)\.ALLOWED_EMAILS/);
  });
  it('SERVE_GAME asks who may sign in, and everybody may only when that is said', () => {
    expect(checks({ SERVE_GAME: '1', EMAIL_FROM: FROM })).toMatchObject({ status: 1, said: '::error::The page is served at a public address. Set LIMIT_SIGN_IN to 1, or to open if everybody may join\n' });
    expect(checks({ SERVE_GAME: '1', LIMIT_SIGN_IN: 'open', EMAIL_FROM: FROM }).status).toBe(0);
    expect(checks({ LIMIT_SIGN_IN: 'open', ALLOWED_ORIGIN: GAME, EMAIL_FROM: FROM }).status).toBe(0);
    const env = { SERVE_GAME: '1', EMAIL_FROM: FROM };
    expect(deployed({ ...env, LIMIT_SIGN_IN: 'open' })).toEqual(deployed(env));
  });
  const made = (GROW_WEEKS: string, answers = '') => withCloud(['-eo', 'pipefail', '-c', step('Make the world')], { PROJECT: 'p', REGION: 'r', TICK_JOB: 't', GROW_WEEKS }, answers);
  const GIVE = 'run jobs update t --project=p --region=r --update-secrets=WORLD_SEED=world-seed:latest,WORLD_DICE=world-dice:latest', TAKE = 'run jobs update t --project=p --region=r --remove-secrets=WORLD_SEED,WORLD_DICE';
  it('the seed of the map and the number of the dice reach only the run that makes the world, and only as secrets', () => {
    // No input, no variable and no secret of GitHub: nothing that the workflow could show
    expect([...part('on').matchAll(/^ {6}(\w+):$/gm)].map((m) => m[1])).toEqual(['make_world', 'grow_weeks']);
    expect(flow).not.toMatch(/(inputs|vars|secrets|env)\.\w*(seed|dice)/i);
    expect(flow).not.toMatch(/\$\{?!?\w*(SEED|DICE)/);
    expect(flow.match(/^.*(world.seed|world.dice).*$/gim)!.map((l) => l.trim())).toEqual([
      'gcloud run jobs update "$TICK_JOB" --project="$PROJECT" --region="$REGION" --update-secrets=WORLD_SEED=world-seed:latest,WORLD_DICE=world-dice:latest',
      'gcloud run jobs update "$TICK_JOB" --project="$PROJECT" --region="$REGION" --remove-secrets=WORLD_SEED,WORLD_DICE',
    ]);
    expect(step('Make the world').match(/WORLD_(SEED|DICE)/g)).toHaveLength(4);
    // Nobody reads the secret here, and it is taken away after a failure too
    expect(flow).not.toMatch(/secrets versions/);
    const failed = made('0', `case "$*" in *execute*) exit 3 ;; esac`);
    expect([failed.status, failed.calls.at(-1)]).toEqual([3, TAKE]);
  });
  it('a new world is played forward only when weeks are given, and only when it is made', () => {
    const ok = { ALLOWED_ORIGIN: GAME, EMAIL_FROM: FROM };
    expect(made('0')).toMatchObject({ status: 0, calls: [GIVE, 'run jobs execute t --project=p --region=r --args=src/server/tick/main.ts,--new --wait', TAKE] });
    expect(made('60')).toMatchObject({ status: 0, calls: [GIVE, 'run jobs execute t --project=p --region=r --args=src/server/tick/main.ts,--new,--grow=60 --wait', TAKE] });
    expect(part('on')).toMatch(/grow_weeks:\n.*\n {8}type: number\n {8}default: 0\n/);
    expect(flow).toMatch(/- name: Make the world\n {8}if: inputs\.make_world\n/);
    for (const weeks of ['0', '1', '60', '199', '200']) expect(checks({ ...ok, MAKE_WORLD: 'true', GROW_WEEKS: weeks }).status, weeks).toBe(0);
    for (const weeks of ['', '201', '1000', '-1', '1.5', '060', '60,--now', '60\n1', '$(date)']) expect(checks({ ...ok, MAKE_WORLD: 'true', GROW_WEEKS: weeks }), weeks).toMatchObject({ status: 1, said: expect.stringMatching(/from 0 to 200/) });
    expect(checks({ ...ok, GROW_WEEKS: '60' })).toMatchObject({ status: 1, said: expect.stringMatching(/Tick Make the world too/) });
    // What is typed in reaches a script only as a variable, never as part of its text
    for (const line of flow.match(/^.*inputs\.grow_weeks.*$/gm)!) expect(line).toBe('          GROW_WEEKS: ${{ inputs.grow_weeks }}');
  });
  it('a slip in one of them stops the deployment', () => {
    for (const [name, slip] of [['SERVE_GAME', 'true'], ['LIMIT_SIGN_IN', 'yes'], ['LIMIT_SIGN_IN', 'Open'], ['EMAIL_SIGN_IN', 'Off'], ['LIMIT_SIGN_IN', '1,']]) expect(checks({ ALLOWED_ORIGIN: GAME, EMAIL_FROM: FROM, [name]: slip }).status, slip).toBe(1);
  });
});

describe('the script for the pieces', () => {
  const again = (missing: string) => withCloud([resolve(ROOT, 'scripts/cloud/create-test-stack.sh'), '--project', 'some-game', '--region', `r-${'east'}1`, '--pool', 'pool-1', '--repository-id', '1'], {},
    `case "$*" in ${missing}) exit 1 ;; 'projects describe'*) echo 1 ;; *list*) echo there ;; esac`, 'yes\n'.repeat(9));
  it('run again makes only the secret that is not there yet', () => {
    const r = again("'secrets describe allowed-emails'*"), made = (calls: string[]) => calls.filter((c) => /^(?:\S+ )+?(create|deploy|add|set-password|delete|pause|update|patch)(?= )/.test(c));
    expect([r.status, made(r.calls)]).toEqual([0, ['secrets create allowed-emails --project=some-game --replication-policy=automatic']]);
    expect(r.calls.filter((c) => c.includes('secretmanager.secretAccessor')).map((c) => c.split(' ')[2])).toEqual(['database-url', 'auth-secret', 'email-api-key', 'google-client-secret', 'allowed-emails', 'world-seed', 'world-dice']);
    expect(made(again('nothing').calls)).toEqual([]);
  });
  it('makes up the number of the dice when there is none, and neither shows it nor puts it on a command line', () => {
    const missing = (secret: string, add: string, programs: Record<string, string> = {}) => withCloud([resolve(ROOT, 'scripts/cloud/create-test-stack.sh'), '--project', 'some-game', '--region', `r-${'east'}1`, '--pool', 'pool-1', '--repository-id', '1'], {},
      `case "$*" in 'secrets versions list ${secret} '*) ;; 'secrets versions add '*) ${add} ;; 'projects describe'*) echo 1 ;; *list*) echo there ;; esac`, 'yes\n'.repeat(9), programs);
    const added = (calls: string[]) => calls.filter((c) => c.startsWith('secrets versions add')), stored = (openssl?: string) => /STORED<(.*?)>/.exec(missing('world-dice', `echo "STORED<$(cat)>"`, openssl ? { openssl } : {}).said)![1];
    const r = missing('world-dice', 'cat >/dev/null', { openssl: 'echo beefbeef' });
    expect([r.status, added(r.calls)]).toEqual([0, ['secrets versions add world-dice --project=some-game --data-file=- --format=none']]);
    for (const text of [r.said, ...r.calls]) expect(text).not.toMatch(new RegExp(`${0xbeefbeef}|beefbeef`));
    const two = [stored(), stored()];
    expect(two[0]).not.toBe(two[1]);
    for (const n of two) expect(String(secretSeed(n))).toBe(n); // the game takes it
    expect([stored('echo ffffffff'), stored('echo 00000001')]).toEqual([String(0xffffffff), '1']);
    const broken = missing('world-dice', 'cat >/dev/null', { openssl: 'exit 1' });
    expect([broken.status === 0, added(broken.calls)]).toEqual([false, []]);
    expect(added(missing('no-such', 'cat >/dev/null').calls)).toEqual([]); // one that has a value is left alone
  });
  it('makes every secret that a deployment reads', () => {
    for (const [, name] of flow.matchAll(/[A-Z_]+=([a-z-]+):latest/g)) expect(read('scripts/cloud/create-test-stack.sh')).toMatch(new RegExp(`^for secret in .*\\b${name}\\b.*; do$`, 'm'));
  });
});

describe("the cloud project's identity", () => {
  /** What gives a project or a person away. A commit's hash can look like a number, so hashes are taken out first. */
  const TELLS: [string, RegExp][] = [
    ['a project number', /(?<![\w.])\d{10,13}(?![\w.])/],
    ['a generated project id', /\bproject-[0-9a-f]{8}\b|\b[a-z]+-[a-z]+-\d{6}\b/],
    ['a project in a path', /\bprojects\/(?![$<"}]|\{)[\w-]+\//],
    ['a project in an argument', /--project[= ](?![$<"[I])[\w-]+/],
    ['a region', /\b(?:us|europe|asia|australia|northamerica|southamerica|me|africa)-[a-z]+\d\b/],
    ['a billing account', /\b[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}\b/],
    ['an email address', /[\w.+-]+@(?!example\.com\b)[\w-]+(?:\.[\w-]+)+/],
    ['a service address', /[\w-]+\.run\.app\b/],
  ];
  const found = (text: string): string[] => TELLS.filter(([, like]) => like.test(text.replace(/\b[0-9a-f]{40}\b/g, ''))).map(([what]) => what);
  it('is in none of the files', () => {
    const files = [...under('scripts/cloud'), ...under('.github'), 'docs/cloud-setup.md'];
    expect(files).toEqual(expect.arrayContaining(['scripts/cloud/bootstrap.sh', 'scripts/cloud/create-test-stack.sh', 'scripts/cloud/lib.sh', WORKFLOW]));
    for (const f of files) expect([f, found(read(f))]).toEqual([f, []]);
  });
  it('would be noticed', () => {
    // Put together here, so that this file holds none either
    for (const [text, what] of [[`id ${'1234'.repeat(3)}`, TELLS[0][0]], [`project-${'12ab'.repeat(2)}-x`, TELLS[1][0]], ['projects/some-game/locations', TELLS[2][0]], ['--project=some-game', TELLS[3][0]],
      [`in us-${'east'}1`, TELLS[4][0]], [`a@some-game.iam.${'gserviceaccount'}.com`, TELLS[6][0]], [`https://game-1.a.${'run'}.app`, TELLS[7][0]]]) expect(found(text)).toContain(what);
  });
});
