import express, { type Express } from 'express';
import {
  DEFAULT_TESTNET_SPONSOR_POLICY_CONFIG,
  type SponsorPolicyConfig,
  type SponsorPolicyInput,
  evaluateSponsorPolicy,
} from './policy.ts';

export function createSponsorDryRunApp(
  policyConfig: SponsorPolicyConfig = DEFAULT_TESTNET_SPONSOR_POLICY_CONFIG,
): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'sui-quickfire-sponsor-dryrun',
      sponsorshipActive: false,
      phase: 'phase-2-preparation',
      packageId: policyConfig.packageId,
      globalMaxGasBudgetMist: policyConfig.globalMaxGasBudgetMist,
    });
  });

  app.post('/v1/sponsor/dry-run', (req, res) => {
    const body = (req.body ?? {}) as Partial<SponsorPolicyInput>;
    const decision = evaluateSponsorPolicy(
      {
        senderAddress: typeof body.senderAddress === 'string' ? body.senderAddress : '',
        gasBudgetMist: typeof body.gasBudgetMist === 'number' ? body.gasBudgetMist : -1,
        commands: Array.isArray(body.commands) ? body.commands : [],
      },
      policyConfig,
    );

    res.status(decision.allowed ? 200 : 403).json(decision);
  });

  app.post('/v1/sponsor/sign', (_req, res) => {
    res.status(503).json({
      error: 'SPONSOR_DISABLED_IN_PHASE_2',
      message:
        'Live gas sponsorship is disabled during Phase 2. No funded sponsor key is active.',
    });
  });

  return app;
}
