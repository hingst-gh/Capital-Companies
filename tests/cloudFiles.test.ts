/** The files that deploy the server: nobody outside can set them off, and they give away nothing about the cloud project, as the repository is public. */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), read = (f: string): string => readFileSync(resolve(ROOT, f), 'utf8');
const under = (dir: string): string[] => readdirSync(resolve(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => resolve(e.parentPath, e.name).slice(resolve(ROOT).length + 1));
const WORKFLOW = '.github/workflows/deploy.yml';
/** What the workflow says, without its comments. */
const flow = read(WORKFLOW).split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');
/** The lines of a top-level key, up to the next one. */
const part = (key: string): string => new RegExp(`^${key}:.*\\n(?:(?:[ ].*)?\\n)*`, 'm').exec(flow)?.[0] ?? '';

describe('the deployment', () => {
  it('starts by hand and for pushes to one branch, and for nothing else', () => {
    expect([...part('on').matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])).toEqual(['workflow_dispatch', 'push']);
    expect(part('on')).toMatch(/^ {4}branches: \[[^\],*]+\]$/m);
    expect(flow).not.toMatch(/pull_request|workflow_run|issue_comment/);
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
  it('starts for every file that goes into the image', () => {
    const paths = [...part('on').matchAll(/^ {6}- (\S+)$/gm)].map((m) => m[1].replace('/**', ''));
    const sent = read('.dockerignore').split('\n').filter((l) => l.startsWith('!')).map((l) => l.slice(1));
    expect(paths.sort()).toEqual([...sent, 'Dockerfile', '.dockerignore'].sort());
  });
  it('uses the names that the scripts make', () => {
    for (const [, name, value] of read('scripts/cloud/lib.sh').matchAll(/^ {2}(SERVICE|TICK_JOB|MIGRATE_JOB)=(\S+)$/gm)) expect(flow).toContain(`${name}: ${value}\n`);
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
