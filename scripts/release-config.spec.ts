import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = {
  uses?: string;
  run?: string;
  if?: string;
  'continue-on-error'?: boolean;
  with?: Record<string, unknown>;
};
type Workflow = {
  permissions?: Record<string, string>;
  jobs: Record<string, { steps?: Step[]; permissions?: Record<string, string> }>;
};
type ComposeService = { build?: { target?: string }; env_file?: string[] };

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflowDirectory = new URL('../.github/workflows/', import.meta.url);
const workflows = readdirSync(workflowDirectory)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => ({ file, ...(parse(read(`../.github/workflows/${file}`)) as Workflow) }));
const compose = parse(read('../docker-compose.yaml')) as { services: Record<string, ComposeService> };
const dockerfile = read('../Dockerfile');
const stages = new Set(Array.from(dockerfile.matchAll(/^FROM\s+\S+\s+AS\s+(\S+)/gim), ([, stage]) => stage));
const pkg = JSON.parse(read('../package.json')) as { packageManager: string; scripts: Record<string, string> };

describe('repository issue forms', () => {
  it('provides one bug report form with a place for screen recordings (b17d6a5, fc84501)', () => {
    const files = readdirSync(new URL('../.github/ISSUE_TEMPLATE/', import.meta.url));
    const forms = files
      .filter((file) => /\.ya?ml$/.test(file))
      .map(
        (file) =>
          parse(read(`../.github/ISSUE_TEMPLATE/${file}`)) as {
            name?: string;
            body?: Array<{ id?: string; type: string; attributes: { label?: string } }>;
          },
      )
      .filter((form) => /bug report/i.test(form.name || ''));

    expect(forms).toHaveLength(1);
    const fields = forms[0].body!;
    const ids = fields.flatMap(({ id }) => (id ? [id] : []));

    expect(new Set(ids).size).toBe(ids.length);
    expect(fields).toContainEqual(
      expect.objectContaining({
        type: 'textarea',
        attributes: expect.objectContaining({ label: expect.stringMatching(/screen recording/i) }),
      }),
    );
  });
});

describe('build and release configuration', () => {
  it('grants all publishing jobs access to registry packages and identity tokens (a71e08a)', () => {
    const publishers = workflows.flatMap((workflow) =>
      Object.values(workflow.jobs)
        .filter(({ steps }) =>
          steps?.some(
            ({ uses, with: options }) => uses?.startsWith('docker/build-push-action@') && options?.push === true,
          ),
        )
        .map((job) => job.permissions ?? workflow.permissions),
    );

    expect(publishers.length).toBeGreaterThan(0);

    for (const permissions of publishers) {
      expect(permissions).toMatchObject({ packages: 'write', 'id-token': 'write' });
    }
  });

  it('only comments on same-repository PRs and treats Lighthouse as advisory (4c260f4)', () => {
    const { jobs } = workflows.find(({ file }) => file === 'performance.yaml')!;
    const steps = Object.values(jobs).flatMap(({ steps = [] }) => steps);
    const commenting = steps.filter((step) => String(step.with?.script ?? '').includes('issues.createComment'));
    const lighthouse = steps.filter(({ run }) => run?.includes('@lhci/cli'));
    expect(commenting.length).toBeGreaterThan(0);
    expect(lighthouse.length).toBeGreaterThan(0);

    for (const step of commenting) {
      expect(step.if).toContain("github.event_name == 'pull_request'");
      expect(step.if).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    }

    for (const step of lighthouse) {
      expect(step['continue-on-error']).toBe(true);
    }
  });

  it('uses the repository pnpm version in release workflows (28fee1c)', () => {
    const declaredVersion = /^pnpm@([^+]+)/.exec(pkg.packageManager)?.[1];

    expect(declaredVersion).toBeDefined();

    for (const release of ['electron.yml', 'update-stable.yml']) {
      const jobs = workflows.find(({ file }) => file === release)!.jobs;
      const setupSteps = Object.values(jobs).flatMap(({ steps = [] }) =>
        steps.filter(({ uses }) => uses?.startsWith('pnpm/action-setup@')),
      );
      expect(setupSteps.length, release).toBeGreaterThan(0);

      for (const step of setupSteps) {
        expect(step.with?.version ?? declaredVersion, release).toBe(declaredVersion);
      }
    }
  });

  it('uses existing Docker stages in all Compose builds, scripts and CI builds (437d110, 583dfbd, b240344)', () => {
    const composeTargets = Object.values(compose.services).flatMap(({ build }) =>
      build?.target ? [build.target] : [],
    );
    const workflowTargets = workflows.flatMap(({ jobs }) =>
      Object.values(jobs).flatMap(({ steps = [] }) =>
        steps
          .filter(({ uses }) => uses?.startsWith('docker/build-push-action@'))
          .flatMap((step) => {
            const target = step.with?.target as string | undefined;
            return target ? [target] : [];
          }),
      ),
    );

    expect(composeTargets).toContain('bolt-ai-production');
    expect(workflowTargets).toContain('bolt-ai-production');

    for (const target of [...composeTargets, ...workflowTargets]) {
      expect(stages.has(target), target).toBe(true);
    }

    for (const [name, command] of Object.entries(pkg.scripts).filter(([name]) => name.startsWith('dockerbuild:'))) {
      const words = command.split(/\s+/);
      const option = words.findIndex((word) => word === '--tag' || word === '-t');
      expect(option, name).toBeGreaterThanOrEqual(0);
      expect(words[option + 1], name).toMatch(/^[a-z0-9-]+:[a-z0-9-]+$/);
      expect(stages.has(words[words.indexOf('--target') + 1]), name).toBe(true);
    }
  });

  it('layers local environment overrides after shared environment values for every local build (56e602b)', () => {
    const localBuilds = Object.values(compose.services).filter(({ build }) => build);
    expect(localBuilds.length).toBeGreaterThan(0);

    for (const { env_file: files } of localBuilds) {
      expect(files).toContain('.env');
      expect(files).toContain('.env.local');
      expect(files!.indexOf('.env.local')).toBeGreaterThan(files!.indexOf('.env'));
    }
  });
});
