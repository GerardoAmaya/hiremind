import { Injectable } from '@nestjs/common';
import { DefenseAi, FixtureDefenseAi, ServiceDefenseAi } from '../defense/defense-ai.js';
import { FixtureGradingAi, GradingAi, ServiceGradingAi } from '../grading/grading-ai.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { FixtureReportAi, ReportAi, ServiceReportAi } from '../report/report-ai.js';

/*
 * F8 · "Demo sin gasto": la calificación, la defensa y el informe eligen su implementación por
 * empresa. Las empresas demo usan las salidas deterministas (fixture, con citas reales del
 * candidato) y nunca la IA real; las demás, la IA real con cuota, tope y AiCall.
 */

@Injectable()
export class OrgRoutedGradingAi extends GradingAi {
  readonly mode = 'ai';

  constructor(
    private readonly real: ServiceGradingAi,
    private readonly fixture: FixtureGradingAi,
    private readonly policy: OrgPolicyService,
  ) {
    super();
  }

  private async pick(orgId: string): Promise<GradingAi> {
    return (await this.policy.isDemo(orgId)) ? this.fixture : this.real;
  }

  async codeReview(...args: Parameters<GradingAi['codeReview']>) {
    return (await this.pick(args[1].organizationId)).codeReview(...args);
  }
  async gradeProduct(...args: Parameters<GradingAi['gradeProduct']>) {
    return (await this.pick(args[1].organizationId)).gradeProduct(...args);
  }
  async gradeHr(...args: Parameters<GradingAi['gradeHr']>) {
    return (await this.pick(args[1].organizationId)).gradeHr(...args);
  }
  async gradeCaseWriting(...args: Parameters<GradingAi['gradeCaseWriting']>) {
    return (await this.pick(args[1].organizationId)).gradeCaseWriting(...args);
  }
  async matchBugReport(...args: Parameters<GradingAi['matchBugReport']>) {
    return (await this.pick(args[1].organizationId)).matchBugReport(...args);
  }
}

@Injectable()
export class OrgRoutedDefenseAi extends DefenseAi {
  readonly mode = 'ai';

  constructor(
    private readonly real: ServiceDefenseAi,
    private readonly fixture: FixtureDefenseAi,
    private readonly policy: OrgPolicyService,
  ) {
    super();
  }

  private async pick(orgId: string): Promise<DefenseAi> {
    return (await this.policy.isDemo(orgId)) ? this.fixture : this.real;
  }

  async bank(...args: Parameters<DefenseAi['bank']>) {
    return (await this.pick(args[1].organizationId)).bank(...args);
  }
  async evaluate(...args: Parameters<DefenseAi['evaluate']>) {
    return (await this.pick(args[1].organizationId)).evaluate(...args);
  }
}

@Injectable()
export class OrgRoutedReportAi extends ReportAi {
  readonly mode = 'ai';

  constructor(
    private readonly real: ServiceReportAi,
    private readonly fixture: FixtureReportAi,
    private readonly policy: OrgPolicyService,
  ) {
    super();
  }

  private async pick(orgId: string): Promise<ReportAi> {
    return (await this.policy.isDemo(orgId)) ? this.fixture : this.real;
  }

  async verdict(...args: Parameters<ReportAi['verdict']>) {
    return (await this.pick(args[1].organizationId)).verdict(...args);
  }
  async feedback(...args: Parameters<ReportAi['feedback']>) {
    return (await this.pick(args[1].organizationId)).feedback(...args);
  }
}
