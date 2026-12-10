export interface SponsorCommandDescriptor {
  kind: 'MoveCall' | 'TransferObjects' | 'SplitCoins' | 'MergeCoins' | 'Publish' | 'Upgrade' | string;
  packageId?: string;
  module?: string;
  functionName?: string;
  sharedObjectArgs?: string[];
}

export interface SponsorPolicyInput {
  senderAddress: string;
  gasBudgetMist: number;
  commands: SponsorCommandDescriptor[];
}

export interface SponsorPolicyConfig {
  packageId: string;
  gameConfigId: string;
  leaderboardId: string;
  clockObjectId: string;
  globalMaxGasBudgetMist: number;
}

export type SponsorPolicyDecision =
  | {
      allowed: true;
      approvedTarget: string;
      maxAllowedGasBudgetMist: number;
    }
  | {
      allowed: false;
      code: string;
      reason: string;
    };

export const DEFAULT_TESTNET_SPONSOR_POLICY_CONFIG: SponsorPolicyConfig = {
  packageId: '0x3ba1f51930a76edad480dc0aca9b27d214240587db41369f22a1b4e9a3841088',
  gameConfigId: '0x364956a5224a7265f4b5c00e782ec33322e6a88d46dd38abc3eddb7280d516d3',
  leaderboardId: '0x3d9f580215e1e4b9c13d4c28f35bb851dd48ebe7afaae4d27242da1295856e0f',
  clockObjectId: '0x0000000000000000000000000000000000000000000000000000000000000006',
  globalMaxGasBudgetMist: 15_000_000, // 0.015 SUI cap (~2.5x highest measured Phase A net tx cost)
};

// Approved Move targets with per-function gas budget ceilings anchored to Phase A benchmarks
export const APPROVED_SPONSOR_TARGETS: Readonly<
  Record<
    string,
    {
      maxGasBudgetMist: number;
      requiredSharedObjects: ('gameConfig' | 'leaderboard' | 'clock')[];
    }
  >
> = {
  'quickfire::create_profile': {
    maxGasBudgetMist: 12_000_000,
    requiredSharedObjects: ['gameConfig', 'clock'],
  },
  'quickfire::update_profile_preferences': {
    maxGasBudgetMist: 8_000_000,
    requiredSharedObjects: ['leaderboard', 'clock'],
  },
  'quickfire::submit_verified_round': {
    maxGasBudgetMist: 15_000_000,
    requiredSharedObjects: ['gameConfig', 'leaderboard', 'clock'],
  },
  'quickfire::link_discord': {
    maxGasBudgetMist: 15_000_000,
    requiredSharedObjects: ['gameConfig', 'leaderboard', 'clock'],
  },
  'quickfire::unlink_discord': {
    maxGasBudgetMist: 12_000_000,
    requiredSharedObjects: ['gameConfig', 'leaderboard', 'clock'],
  },
  'challenge::create_challenge': {
    maxGasBudgetMist: 10_000_000,
    requiredSharedObjects: ['clock'],
  },
  'challenge::accept_challenge': {
    maxGasBudgetMist: 10_000_000,
    requiredSharedObjects: ['clock'],
  },
  'challenge::decline_challenge': {
    maxGasBudgetMist: 8_000_000,
    requiredSharedObjects: ['clock'],
  },
  'challenge::submit_challenge_score': {
    maxGasBudgetMist: 15_000_000,
    requiredSharedObjects: ['gameConfig', 'leaderboard', 'clock'],
  },
  'challenge::claim_challenge_win_badge': {
    maxGasBudgetMist: 8_000_000,
    requiredSharedObjects: ['clock'],
  },
};

function normalizeHex(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!/^0x[0-9a-f]{1,64}$/.test(trimmed)) return null;
  return `0x${trimmed.slice(2).padStart(64, '0')}`;
}

export function evaluateSponsorPolicy(
  input: SponsorPolicyInput,
  cfg: SponsorPolicyConfig = DEFAULT_TESTNET_SPONSOR_POLICY_CONFIG,
): SponsorPolicyDecision {
  const sender = normalizeHex(input.senderAddress || '');
  if (!sender) {
    return { allowed: false, code: 'INVALID_SENDER', reason: 'Invalid Sui sender address.' };
  }

  if (
    !Number.isInteger(input.gasBudgetMist) ||
    input.gasBudgetMist <= 0 ||
    input.gasBudgetMist > cfg.globalMaxGasBudgetMist
  ) {
    return {
      allowed: false,
      code: 'GAS_BUDGET_EXCEEDED',
      reason: `Gas budget must be between 1 and ${cfg.globalMaxGasBudgetMist} MIST.`,
    };
  }

  // Strictly permit single-MoveCall PTBs so attackers cannot bundle coin-drain commands
  if (!Array.isArray(input.commands) || input.commands.length !== 1) {
    return {
      allowed: false,
      code: 'DISALLOWED_PTB_SHAPE',
      reason: 'Sponsored transactions must contain exactly one approved MoveCall command.',
    };
  }

  const cmd = input.commands[0];
  if (cmd.kind !== 'MoveCall') {
    return {
      allowed: false,
      code: 'DISALLOWED_COMMAND_KIND',
      reason: `Command kind "${cmd.kind}" is not eligible for sponsorship.`,
    };
  }

  const targetPkg = normalizeHex(cmd.packageId || '');
  if (!targetPkg || targetPkg !== normalizeHex(cfg.packageId)) {
    return {
      allowed: false,
      code: 'UNAPPROVED_PACKAGE',
      reason: 'Target packageId does not match deployed sui_quickfire package.',
    };
  }

  const targetKey = `${cmd.module || ''}::${cmd.functionName || ''}`;
  const rule = APPROVED_SPONSOR_TARGETS[targetKey];
  if (!rule) {
    return {
      allowed: false,
      code: 'UNAPPROVED_FUNCTION',
      reason: `Function "${targetKey}" is not in the sponsor whitelist.`,
    };
  }

  if (input.gasBudgetMist > rule.maxGasBudgetMist) {
    return {
      allowed: false,
      code: 'FUNCTION_GAS_BUDGET_EXCEEDED',
      reason: `Gas budget ${input.gasBudgetMist} exceeds cap ${rule.maxGasBudgetMist} for ${targetKey}.`,
    };
  }

  const suppliedObjects = new Set(
    (cmd.sharedObjectArgs || [])
      .map((id) => normalizeHex(id))
      .filter((id): id is string => id !== null),
  );

  for (const reqKey of rule.requiredSharedObjects) {
    const expectedId =
      reqKey === 'gameConfig'
        ? normalizeHex(cfg.gameConfigId)!
        : reqKey === 'leaderboard'
          ? normalizeHex(cfg.leaderboardId)!
          : normalizeHex(cfg.clockObjectId)!;

    if (!suppliedObjects.has(expectedId)) {
      return {
        allowed: false,
        code: 'MISSING_OR_MISMATCHED_SHARED_OBJECT',
        reason: `Transaction for ${targetKey} must reference canonical ${reqKey} object ${expectedId}.`,
      };
    }
  }

  return {
    allowed: true,
    approvedTarget: `${targetPkg}::${targetKey}`,
    maxAllowedGasBudgetMist: rule.maxGasBudgetMist,
  };
}
