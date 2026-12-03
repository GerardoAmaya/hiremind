import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { resolveRunnerMode, type ApiEnv } from '@hiremind/shared';
import { HttpGitHubGateway } from './github/github-app.js';
import { FakeGitHubGateway, UnconfiguredGitHubGateway } from './github/fake-github.gateway.js';
import type { GitHubGateway } from './github/github.gateway.js';
import {
  FakeRunner,
  GithubActionsRunner,
  LocalProcessRunner,
  type TestRunner,
  UnconfiguredRunner,
} from './runner/test-runner.js';

/** Raíz del monorepo (src/challenge o dist/challenge -> ../../../..). */
export const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

const logger = new Logger('ChallengeEngine');

/**
 * GitHub App real si están las 4 variables; si no, un doble en memoria fuera de producción. En
 * producción sin App, las operaciones fallan de forma controlada (la API arranca igual).
 */
export function createGitHubGateway(env: ApiEnv): GitHubGateway {
  const { GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_INSTALLATION_ID, GITHUB_ORG } = env;
  if (GITHUB_APP_ID && GITHUB_APP_PRIVATE_KEY && GITHUB_APP_INSTALLATION_ID && GITHUB_ORG) {
    return new HttpGitHubGateway({
      appId: GITHUB_APP_ID,
      privateKey: GITHUB_APP_PRIVATE_KEY,
      installationId: GITHUB_APP_INSTALLATION_ID,
      org: GITHUB_ORG,
    });
  }
  if (env.NODE_ENV === 'production') {
    logger.warn('GitHub App not configured: the challenge engine is disabled');
    return new UnconfiguredGitHubGateway();
  }
  if (env.NODE_ENV !== 'test') logger.warn('GitHub App not configured: using an in-memory fake');
  return new FakeGitHubGateway();
}

/** Runner según RUNNER_MODE (o el modo por defecto del entorno). */
export function createTestRunner(env: ApiEnv, github: GitHubGateway): TestRunner {
  const mode = resolveRunnerMode(env);
  if (mode === 'fake') return new FakeRunner();
  if (mode === 'local') {
    if (env.RUNNER_LOCAL_COMMAND === undefined) {
      logger.warn('RUNNER_MODE=local without RUNNER_LOCAL_COMMAND: challenge validation disabled');
      return new UnconfiguredRunner('local_command_missing');
    }
    if (env.HIDDEN_TESTS_KEY === undefined || env.RUNNER_SHARED_SECRET === undefined) {
      logger.warn('RUNNER_MODE=local without HIDDEN_TESTS_KEY/RUNNER_SHARED_SECRET: disabled');
      return new UnconfiguredRunner('runner_secrets_missing');
    }
    return new LocalProcessRunner(
      env.RUNNER_LOCAL_COMMAND,
      { hiddenTestsKey: env.HIDDEN_TESTS_KEY, sharedSecret: env.RUNNER_SHARED_SECRET },
      REPO_ROOT,
    );
  }
  if (!github.isReal || env.GITHUB_RUNNER_REPO === undefined) {
    logger.warn('RUNNER_MODE=github without the GitHub App or GITHUB_RUNNER_REPO: disabled');
    return new UnconfiguredRunner('github_runner_missing');
  }
  return new GithubActionsRunner(github, env.GITHUB_RUNNER_REPO);
}
