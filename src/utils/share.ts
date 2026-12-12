import type { AvatarPresetId, PlayerProfile, RoundResult } from '../types/game';

export interface RenderedResultCard {
  dataUrl: string;
  blob: Blob;
  file: File;
}

export interface RenderResultCardOptions {
  playerName?: string;
  discordUsername?: string | null;
  discordAvatarUrl?: string | null;
  avatarUrl?: string | null;
  suiAddress?: string | null;
  customAvatarPreset?: AvatarPresetId;
  shareUrl?: string;
}

export function getShareAppUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://suiquickfire.xyz';
}

export function buildInviteUrl(inviteCode: string): string {
  return `${getShareAppUrl()}/?invite=${encodeURIComponent(inviteCode)}`;
}

export function buildChallengeUrl(challengeId: string): string {
  return `${getShareAppUrl()}/?challenge=${encodeURIComponent(challengeId)}`;
}

export function buildDiscordServerEntryUrl(
  inviteCode?: string | null,
): string {
  const params = new URLSearchParams();
  if (inviteCode && inviteCode.trim().length > 0) {
    params.set('invite', inviteCode.trim());
  }
  params.set('from', 'discord');
  return `${getShareAppUrl()}/?${params.toString()}`;
}

/**
 * Resolves a Discord CDN avatar URL to our validated same-origin proxy path
 * so HTML5 <canvas> image rendering stays untainted for PNG export.
 */
export function resolveSameOriginDiscordAvatarUrl(
  discordAvatarUrl: string | null | undefined,
): string | null {
  if (!discordAvatarUrl) return null;
  const match = discordAvatarUrl.match(
    /^https:\/\/cdn\.discordapp\.com\/avatars\/(\d{15,24})\/([a-zA-Z0-9_-]{4,128})\.(?:png|gif|webp|jpg|jpeg)(?:\?.*)?$/i,
  );
  if (!match) return null;
  const [, discordUserId, avatarHash] = match;
  return `/api/avatars/discord/${encodeURIComponent(discordUserId)}/${encodeURIComponent(avatarHash)}`;
}

export function buildShareMessage(
  result: RoundResult,
  options?: {
    playerName?: string;
    shareUrl?: string;
  },
): string {
  const url = options?.shareUrl?.trim() || getShareAppUrl();
  const displayName = options?.playerName?.trim();
  const headline = displayName
    ? `${displayName} scored ${result.score} / 1,000 on SUI QUICKFIRE`
    : `SUI QUICKFIRE — ${result.score} / 1,000`;

  return [
    headline,
    `${result.correctCount} out of 10 correct · ${result.accuracyPercent}% accuracy · ${result.performance.label}`,
    '',
    '10 questions. 5 seconds each. Think you know Sui?',
    `Know Sui. Beat the clock. ${url}`,
  ].join('\n');
}

export function buildXShareUrl(
  result: RoundResult,
  options?: {
    playerName?: string;
    shareUrl?: string;
  },
): string {
  const url = options?.shareUrl?.trim() || getShareAppUrl();
  const displayName = options?.playerName?.trim();
  const text = displayName
    ? `${displayName} scored ${result.score}/1,000 (${result.correctCount}/10 · ${result.performance.label}) on SUI QUICKFIRE!\n\n10 questions. 5 seconds each. Know Sui. Beat the clock.\n${url}`
    : `I scored ${result.score}/1,000 (${result.correctCount}/10 · ${result.performance.label}) on SUI QUICKFIRE!\n\n10 questions. 5 seconds each. Know Sui. Beat the clock.\n${url}`;
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
}

export function buildChallengeInviteMessage(params: {
  creatorName: string;
  shareUrl: string;
  challengeId: string;
}): string {
  return [
    `${params.creatorName} challenged you to SUI QUICKFIRE!`,
    '10 identical Sui ecosystem questions · 5 seconds each · Answers revealed after both finish.',
    `Accept challenge (${params.challengeId}): ${params.shareUrl}`,
  ].join('\n');
}

export function buildDiscordCommunityShareMessage(params: {
  result?: RoundResult;
  playerName?: string;
  gameUrl: string;
  challengeUrl?: string | null;
  challengeCreatorName?: string | null;
}): string {
  const lines: string[] = [];

  if (params.result) {
    const who = params.playerName?.trim() || 'I';
    lines.push(
      `**SUI QUICKFIRE** — ${who} just scored **${params.result.score} / 1,000** (${params.result.correctCount}/10 correct · ${params.result.performance.label})!`,
    );
  } else {
    lines.push('**SUI QUICKFIRE** — Fast-paced Sui ecosystem trivia!');
  }

  lines.push('10 questions · 3 options · 5 seconds each. *Know Sui. Beat the clock.*');
  lines.push(`Play now: ${params.gameUrl}`);

  if (params.challengeUrl) {
    const challenger = params.challengeCreatorName?.trim() || 'me';
    lines.push(
      `1v1 Challenge against ${challenger} (same 10 questions): ${params.challengeUrl}`,
    );
  }

  return lines.join('\n');
}

export function buildDiscordInviteMessage(params: {
  inviterName: string;
  inviteUrl: string;
}): string {
  return [
    `Test your Sui ecosystem knowledge in **SUI QUICKFIRE** — 10 questions, 5 seconds per question.`,
    `*Know Sui. Beat the clock.*`,
    `Join via ${params.inviterName}'s invite link: ${params.inviteUrl}`,
  ].join('\n');
}

export function formatChallengeDate(isoDate: string): string {
  try {
    return new Date(isoDate).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return isoDate.slice(0, 10);
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Draws the official Sui droplet mark onto a canvas at (x, y) with width `size`.
 */
function drawSuiDropletMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  const scale = size / 100;
  const offCanvas = document.createElement('canvas');
  offCanvas.width = Math.ceil(100 * scale);
  offCanvas.height = Math.ceil(128 * scale);
  const octx = offCanvas.getContext('2d');
  if (!octx) return;

  octx.scale(scale, scale);

  octx.beginPath();
  octx.moveTo(50, 3);
  octx.bezierCurveTo(50, 3, 93, 52.4, 93, 82.5);
  octx.arc(50, 82.5, 43, 0, Math.PI, false);
  octx.bezierCurveTo(7, 52.4, 50, 3, 50, 3);
  octx.closePath();
  octx.fillStyle = color;
  octx.fill();

  octx.globalCompositeOperation = 'destination-out';
  octx.beginPath();
  octx.moveTo(71, 42);
  octx.bezierCurveTo(61, 56, 46, 60, 36, 70);
  octx.bezierCurveTo(27, 79, 27, 93, 34, 103);
  octx.bezierCurveTo(36, 106, 41, 104, 39, 99);
  octx.bezierCurveTo(35, 90, 36, 81, 44, 74);
  octx.bezierCurveTo(53, 65, 69, 60, 79, 46);
  octx.bezierCurveTo(81, 42, 74, 38, 71, 42);
  octx.closePath();
  octx.fillStyle = '#000';
  octx.fill();

  ctx.drawImage(offCanvas, x, y);
}

function drawSoloCrown(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottomY: number,
  crownWidth: number,
) {
  const crownHeight = crownWidth * 0.54;
  const left = cx - crownWidth / 2;
  const right = cx + crownWidth / 2;
  const topY = bottomY - crownHeight;

  ctx.save();
  const goldGrad = ctx.createLinearGradient(left, topY, right, bottomY);
  goldGrad.addColorStop(0, '#FEF08A');
  goldGrad.addColorStop(0.45, '#FBBF24');
  goldGrad.addColorStop(1, '#D97706');

  ctx.beginPath();
  ctx.moveTo(left + crownWidth * 0.08, bottomY);
  ctx.lineTo(left, topY + crownHeight * 0.24);
  ctx.lineTo(left + crownWidth * 0.28, topY + crownHeight * 0.54);
  ctx.lineTo(cx, topY);
  ctx.lineTo(right - crownWidth * 0.28, topY + crownHeight * 0.54);
  ctx.lineTo(right, topY + crownHeight * 0.24);
  ctx.lineTo(right - crownWidth * 0.08, bottomY);
  ctx.closePath();
  ctx.fillStyle = goldGrad;
  ctx.fill();
  ctx.strokeStyle = '#FEF9C3';
  ctx.lineWidth = 2;
  ctx.stroke();

  const jY = bottomY - crownHeight * 0.4;
  const jR = Math.max(4, crownWidth * 0.08);
  ctx.beginPath();
  ctx.moveTo(cx, jY - jR);
  ctx.lineTo(cx + jR * 0.78, jY);
  ctx.lineTo(cx, jY + jR);
  ctx.lineTo(cx - jR * 0.78, jY);
  ctx.closePath();
  ctx.fillStyle = '#38BDF8';
  ctx.fill();
  ctx.restore();
}

function drawSoloLaurelArcs(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
) {
  ctx.save();
  const wreathR = radius + 24;
  const leafCount = 10;
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < leafCount; i += 1) {
      const t = i / (leafCount - 1);
      const angle =
        side === 1
          ? Math.PI * 0.42 - t * Math.PI * 0.62
          : Math.PI * 0.58 + t * Math.PI * 0.62;
      const lx = cx + Math.cos(angle) * wreathR;
      const ly = cy + Math.sin(angle) * wreathR;
      const leafLen = 20 - Math.abs(t - 0.5) * 6;
      const leafW = 8;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(angle + (side === 1 ? -0.45 : Math.PI + 0.45));
      const leafGrad = ctx.createLinearGradient(-leafLen, 0, leafLen, 0);
      leafGrad.addColorStop(0, '#F59E0B');
      leafGrad.addColorStop(0.5, '#FDE68A');
      leafGrad.addColorStop(1, '#D97706');
      ctx.beginPath();
      ctx.ellipse(0, 0, leafLen / 2, leafW / 2, 0, 0, Math.PI * 2);
      ctx.fillStyle = leafGrad;
      ctx.globalAlpha = 0.86;
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawSoloVictoryEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cx: number,
  cy: number,
  isPerfect: boolean,
) {
  ctx.save();
  drawRoundedRect(ctx, 44, 44, width - 88, height - 88, 36);
  ctx.clip();

  const rays = 14;
  for (let i = 0; i < rays; i += 1) {
    const startAngle = (i / rays) * Math.PI * 2;
    const sweep = (Math.PI * 2) / (rays * 2.8);
    const rayGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 520);
    rayGrad.addColorStop(
      0,
      i % 2 === 0
        ? isPerfect
          ? 'rgba(251, 191, 36, 0.22)'
          : 'rgba(251, 191, 36, 0.14)'
        : 'rgba(56, 189, 248, 0.12)',
    );
    rayGrad.addColorStop(1, 'rgba(4, 8, 18, 0)');
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, 520, startAngle, startAngle + sweep);
    ctx.closePath();
    ctx.fillStyle = rayGrad;
    ctx.fill();
  }

  const palette = ['#FBBF24', '#FEF08A', '#38BDF8', '#34D399'];
  const shards: Array<[number, number, number, number, number, number]> = [
    [190, 385, 18, 7, 0.45, 0],
    [255, 455, 11, 11, 0.78, 1],
    [160, 560, 15, 6, -0.5, 2],
    [890, 385, 18, 7, -0.45, 0],
    [825, 455, 11, 11, 0.4, 1],
    [920, 560, 15, 6, 0.52, 3],
    [240, 725, 16, 6, 0.32, 0],
    [840, 725, 16, 6, -0.32, 3],
    [320, 345, 10, 10, 0.78, 1],
    [760, 345, 10, 10, 0.78, 0],
  ];
  shards.forEach(([sx, sy, sw, sh, rot, cIdx]) => {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(rot);
    ctx.globalAlpha = isPerfect ? 0.9 : 0.65;
    ctx.fillStyle = palette[cIdx];
    drawRoundedRect(ctx, -sw / 2, -sh / 2, sw, sh, 2);
    ctx.fill();
    ctx.restore();
  });

  ctx.restore();
}

const GAME_LOGO_URL = '/assets/aistudio/1795893710474_978a03df.jpg';

function loadImageSafe(src: string | null): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function getPresetAccentColor(preset?: AvatarPresetId): string {
  switch (preset) {
    case 'mysticeti_wave':
      return '#22D3EE';
    case 'move_spark':
      return '#34D399';
    case 'validator_node':
      return '#818CF8';
    case 'deepbook_pulse':
      return '#38BDF8';
    case 'sui_droplet':
    case 'discord':
    default:
      return '#4DA2FF';
  }
}

export function cardOptionsFromPlayer(
  player: PlayerProfile | null,
  overrides?: Partial<RenderResultCardOptions>,
): RenderResultCardOptions {
  return {
    playerName:
      overrides?.playerName !== undefined
        ? overrides.playerName
        : player?.effectiveDisplayName,
    discordUsername:
      overrides?.discordUsername !== undefined
        ? overrides.discordUsername
        : player?.discordUsername ?? null,
    discordAvatarUrl:
      overrides?.discordAvatarUrl !== undefined
        ? overrides.discordAvatarUrl
        : player?.discordAvatarUrl ?? null,
    avatarUrl:
      overrides?.avatarUrl !== undefined
        ? overrides.avatarUrl
        : player?.avatarUrl ?? null,
    suiAddress:
      overrides?.suiAddress !== undefined
        ? overrides.suiAddress
        : player?.suiAddress ?? null,
    customAvatarPreset:
      overrides?.customAvatarPreset ?? player?.customAvatarPreset ?? 'discord',
    shareUrl: overrides?.shareUrl,
  };
}

/**
 * Generates a high-resolution 1080x1350 portrait PNG result card
 * suitable for WhatsApp, Discord, X, and native mobile sharing.
 */
export async function renderResultCardPng(
  result: RoundResult,
  optionsOrName?: string | RenderResultCardOptions,
): Promise<RenderedResultCard> {
  const options: RenderResultCardOptions =
    typeof optionsOrName === 'string'
      ? { playerName: optionsOrName }
      : optionsOrName ?? {};

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed even if font readiness rejects
    }
  }

  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  const sameOriginAvatarUrl =
    options.customAvatarPreset === 'custom' && options.avatarUrl
      ? options.avatarUrl
      : options.customAvatarPreset === 'discord' || !options.customAvatarPreset
        ? resolveSameOriginDiscordAvatarUrl(options.discordAvatarUrl)
        : null;

  const [logoImg, avatarImg] = await Promise.all([
    loadImageSafe(GAME_LOGO_URL),
    loadImageSafe(sameOriginAvatarUrl),
  ]);

  // 1. Deep Midnight Navy Background Gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, '#040812');
  bgGrad.addColorStop(0.5, '#071022');
  bgGrad.addColorStop(1, '#040812');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  const isPerfectWin = result.score === 1000;
  const isVictoryTier = result.score >= 800;

  // 2. Ambient Radial Lighting (warm championship gold spotlight for high scores)
  const topGlow = ctx.createRadialGradient(540, 520, 40, 540, 520, 620);
  topGlow.addColorStop(
    0,
    isPerfectWin
      ? 'rgba(251, 191, 36, 0.30)'
      : isVictoryTier
        ? 'rgba(245, 158, 11, 0.22)'
        : 'rgba(77, 162, 255, 0.24)',
  );
  topGlow.addColorStop(0.5, 'rgba(56, 189, 248, 0.08)');
  topGlow.addColorStop(1, 'rgba(4, 8, 18, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, width, height);

  const bottomGlow = ctx.createRadialGradient(540, 1140, 20, 540, 1140, 460);
  bottomGlow.addColorStop(
    0,
    isVictoryTier ? 'rgba(251, 191, 36, 0.14)' : 'rgba(56, 189, 248, 0.14)',
  );
  bottomGlow.addColorStop(1, 'rgba(4, 8, 18, 0)');
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, 0, width, height);

  if (isVictoryTier) {
    drawSoloVictoryEffects(ctx, width, height, 540, 560, isPerfectWin);
  }

  // 3. Abstract Connected-Object Orbit Graphics
  ctx.save();
  ctx.strokeStyle = isVictoryTier
    ? 'rgba(251, 191, 36, 0.18)'
    : 'rgba(77, 162, 255, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(540, 560, 332, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([8, 14]);
  ctx.strokeStyle = isVictoryTier
    ? 'rgba(254, 240, 138, 0.2)'
    : 'rgba(56, 189, 248, 0.16)';
  ctx.beginPath();
  ctx.arc(540, 560, 250, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  const nodes = [
    [540 - 332, 560],
    [540 + 332, 560],
    [540, 560 - 332],
    [540, 560 + 332],
  ];
  for (const [nx, ny] of nodes) {
    ctx.beginPath();
    ctx.arc(nx, ny, 5, 0, Math.PI * 2);
    ctx.fillStyle = isVictoryTier ? '#FBBF24' : '#4DA2FF';
    ctx.fill();
  }
  ctx.restore();

  // 4. Outer Card Frame
  drawRoundedRect(ctx, 44, 44, width - 88, height - 88, 36);
  if (isVictoryTier) {
    const borderGrad = ctx.createLinearGradient(0, 0, width, height);
    borderGrad.addColorStop(0, isPerfectWin ? 'rgba(254, 240, 138, 0.75)' : 'rgba(251, 191, 36, 0.5)');
    borderGrad.addColorStop(0.55, 'rgba(77, 162, 255, 0.45)');
    borderGrad.addColorStop(1, 'rgba(52, 211, 153, 0.55)');
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = isPerfectWin ? 3 : 2.5;
  } else {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 2;
  }
  ctx.stroke();

  // 5. Header Row: Official SUI QUICKFIRE Logo + Wordmark + Date
  const badgeX = 88;
  const badgeY = 82;
  const badgeSize = 66;

  drawRoundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 16);
  ctx.fillStyle = logoImg ? '#FFFFFF' : '#0B172A';
  ctx.fill();

  if (logoImg && logoImg.width > 0 && logoImg.height > 0) {
    ctx.save();
    drawRoundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 16);
    ctx.clip();
    const cropSize = Math.min(logoImg.width, logoImg.height) * 0.84;
    const sx = (logoImg.width - cropSize) / 2;
    const sy = (logoImg.height - cropSize) / 2;
    ctx.drawImage(
      logoImg,
      sx,
      sy,
      cropSize,
      cropSize,
      badgeX,
      badgeY,
      badgeSize,
      badgeSize,
    );
    ctx.restore();
  }

  drawRoundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 16);
  ctx.strokeStyle = 'rgba(77, 162, 255, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (!logoImg) {
    drawSuiDropletMark(ctx, 105, 93, 32, '#4DA2FF');
  }

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 34px Outfit, system-ui, sans-serif';
  ctx.fillText('SUI', 174, 115);
  const suiWidth = ctx.measureText('SUI ').width;
  ctx.fillStyle = '#4DA2FF';
  ctx.fillText('QUICKFIRE', 174 + suiWidth, 115);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('Know Sui. Beat the clock.', 174, 144);

  const dateText = formatChallengeDate(result.completedAt);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.fillText(dateText, width - 88, 122);
  ctx.textAlign = 'left';

  // Hairline divider
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(88, 176);
  ctx.lineTo(width - 88, 176);
  ctx.stroke();

  // 6. Player Identity Strip (Discord or zkLogin Sui identity)
  const trimmedName = options.playerName?.trim() || '';
  const trimmedHandle = options.discordUsername?.trim() || '';
  const trimmedSui = options.suiAddress?.trim() || '';
  const shortSui =
    trimmedSui.length > 15
      ? `${trimmedSui.slice(0, 6)}...${trimmedSui.slice(-8)}`
      : trimmedSui;
  const displayLabel = trimmedName
    ? trimmedName.slice(0, 28)
    : shortSui || 'SUI QUICKFIRE PLAYER';
  const subLabel = trimmedHandle
    ? `@${trimmedHandle} · OFFICIAL RESULT`
    : shortSui
      ? `${shortSui} · OFFICIAL RESULT`
      : 'MY ROUND RESULT';

  const identityBoxX = 180;
  const identityBoxY = 204;
  const identityBoxW = width - 360;
  const identityBoxH = 92;

  drawRoundedRect(ctx, identityBoxX, identityBoxY, identityBoxW, identityBoxH, 24);
  ctx.fillStyle = 'rgba(8, 16, 32, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(77, 162, 255, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const avatarRadius = 29;
  const avatarCx = identityBoxX + 48;
  const avatarCy = identityBoxY + identityBoxH / 2;

  if (avatarImg && avatarImg.width > 0 && avatarImg.height > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarRadius, 0, Math.PI * 2);
    ctx.clip();
    const minSide = Math.min(avatarImg.width, avatarImg.height);
    const sx = (avatarImg.width - minSide) / 2;
    const sy = (avatarImg.height - minSide) / 2;
    ctx.drawImage(
      avatarImg,
      sx,
      sy,
      minSide,
      minSide,
      avatarCx - avatarRadius,
      avatarCy - avatarRadius,
      avatarRadius * 2,
      avatarRadius * 2,
    );
    ctx.restore();

    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarRadius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(77, 162, 255, 0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    const accent = getPresetAccentColor(options.customAvatarPreset);
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarRadius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(13, 27, 56, 0.96)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    if (trimmedName) {
      const initial = trimmedName[0].toUpperCase();
      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'center';
      ctx.font = '800 26px Outfit, system-ui, sans-serif';
      ctx.fillText(initial, avatarCx, avatarCy + 9);
      ctx.textAlign = 'left';
    } else {
      drawSuiDropletMark(ctx, avatarCx - 12, avatarCy - 16, 24, accent);
    }
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 28px Outfit, system-ui, sans-serif';
  ctx.fillText(displayLabel, identityBoxX + 94, identityBoxY + 42);

  ctx.fillStyle = '#4DA2FF';
  ctx.font = '600 18px "JetBrains Mono", monospace';
  ctx.fillText(subLabel, identityBoxX + 94, identityBoxY + 70);

  // 7. Score Centerpiece Gauge
  const centerX = 540;
  const centerY = 560;
  const gaugeRadius = 198;
  const scoreRatio = Math.max(0, Math.min(1, result.score / result.maxScore));

  if (result.score >= 900) {
    drawSoloLaurelArcs(ctx, centerX, centerY, gaugeRadius);
  }
  if (isVictoryTier) {
    drawSoloCrown(
      ctx,
      centerX,
      centerY - gaugeRadius - 12,
      isPerfectWin ? 88 : 72,
    );
  }

  ctx.beginPath();
  ctx.arc(centerX, centerY, gaugeRadius, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 18;
  ctx.stroke();

  if (scoreRatio > 0) {
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + Math.PI * 2 * scoreRatio;
    const arcGrad = ctx.createLinearGradient(
      centerX - gaugeRadius,
      centerY - gaugeRadius,
      centerX + gaugeRadius,
      centerY + gaugeRadius,
    );
    if (isPerfectWin) {
      arcGrad.addColorStop(0, '#FEF08A');
      arcGrad.addColorStop(0.5, '#FBBF24');
      arcGrad.addColorStop(1, '#34D399');
    } else if (isVictoryTier) {
      arcGrad.addColorStop(0, '#FBBF24');
      arcGrad.addColorStop(0.55, '#38BDF8');
      arcGrad.addColorStop(1, '#34D399');
    } else {
      arcGrad.addColorStop(0, '#4DA2FF');
      arcGrad.addColorStop(1, '#22D3EE');
    }
    ctx.beginPath();
    ctx.arc(centerX, centerY, gaugeRadius, startAngle, endAngle);
    ctx.strokeStyle = arcGrad;
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(centerX, centerY, gaugeRadius - 22, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8, 16, 32, 0.88)';
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = isPerfectWin ? '#FEF9C3' : '#F8FAFC';
  ctx.font = '800 114px "JetBrains Mono", monospace';
  ctx.fillText(`${result.score}`, centerX, centerY + 22);

  ctx.fillStyle = isVictoryTier ? '#FDE68A' : '#64748B';
  ctx.font = '600 32px "JetBrains Mono", monospace';
  ctx.fillText('/ 1,000', centerX, centerY + 72);

  ctx.fillStyle = isPerfectWin
    ? '#FBBF24'
    : isVictoryTier
      ? '#34D399'
      : '#4DA2FF';
  ctx.font = '700 24px Outfit, system-ui, sans-serif';
  ctx.fillText(result.performance.label.toUpperCase(), centerX, centerY - 96);

  // 8. Core Result Statements
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 40px Outfit, system-ui, sans-serif';
  ctx.fillText(`${result.correctCount} OUT OF 10 CORRECT`, 540, 838);

  ctx.fillStyle = '#38BDF8';
  ctx.font = '700 30px "JetBrains Mono", monospace';
  ctx.fillText(`${result.accuracyPercent}% ACCURACY`, 540, 888);

  // 9. Compact Metrics Panel
  drawRoundedRect(ctx, 88, 928, width - 176, 114, 22);
  ctx.fillStyle = 'rgba(8, 16, 32, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const avgSec = (result.averageResponseMs / 1000).toFixed(2);
  const colPositions = [245, 540, 835];
  const cardMetrics = [
    { label: 'FORMAT', val: '10 QUESTIONS' },
    { label: 'CLOCK', val: '5 SECONDS EACH' },
    { label: 'AVG SPEED', val: `${avgSec}s / Q` },
  ];

  cardMetrics.forEach((m, idx) => {
    const cx = colPositions[idx];
    ctx.fillStyle = '#64748B';
    ctx.font = '600 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(m.label, cx, 972);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.fillText(m.val, cx, 1012);
  });

  // 10. Clear Invitation to Play
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 36px Outfit, system-ui, sans-serif';
  ctx.fillText('THINK YOU KNOW SUI?', 540, 1114);

  ctx.fillStyle = '#4DA2FF';
  ctx.font = '800 34px Outfit, system-ui, sans-serif';
  ctx.fillText('ACCEPT THE 5-SECOND CHALLENGE.', 540, 1164);

  // 11. Footer URL & Tagline
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(88, 1212);
  ctx.lineTo(width - 88, 1212);
  ctx.stroke();

  const displayShareUrl = (options.shareUrl?.trim() || getShareAppUrl()).replace(
    /^https?:\/\//,
    '',
  );

  ctx.textAlign = 'left';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('Know Sui. Beat the clock.', 88, 1258);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText(
    displayShareUrl.length > 44
      ? `${displayShareUrl.slice(0, 41)}...`
      : displayShareUrl,
    width - 88,
    1258,
  );
  ctx.textAlign = 'left';

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode PNG blob.'));
    }, 'image/png');
  });

  const file = new File([blob], `sui-quickfire-${result.score}.png`, {
    type: 'image/png',
  });

  return { dataUrl, blob, file };
}

/**
 * Checks strictly whether the current browser supports sharing image files
 * via the Web Share API (`navigator.canShare({ files })`).
 */
export function canNativeShareImageFile(file: File | null): boolean {
  if (!file) return false;
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false;
  }

  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Shares the actual PNG image file via Web Share API along with an optional message and link.
 * Falls back to files-only Web Share if the mobile browser rejects text+url alongside files.
 * Never claims a file was shared when it was only downloaded.
 */
export async function shareResultImageFile(
  file: File,
  options?: {
    title?: string;
    text?: string;
    url?: string;
  },
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canNativeShareImageFile(file)) {
    return 'unsupported';
  }

  const title = options?.title || 'SUI QUICKFIRE Result';
  const payloadWithContext: ShareData = {
    title,
    files: [file],
    ...(options?.text ? { text: options.text } : {}),
    ...(options?.url ? { url: options.url } : {}),
  };

  try {
    await navigator.share(payloadWithContext);
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }

    // Some Android/mobile WebViews reject `url` or `text` combined with `files`
    if (options?.text || options?.url) {
      try {
        await navigator.share({ title, files: [file] });
        return 'shared';
      } catch (retryErr) {
        if (retryErr instanceof Error && retryErr.name === 'AbortError') {
          return 'cancelled';
        }
      }
    }

    return 'unsupported';
  }
}

export function canNativeShareUrl(): boolean {
  return (
    typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  );
}

/**
 * Shares a text + URL invitation via Web Share API.
 */
export async function shareLinkNatively(params: {
  title: string;
  text: string;
  url: string;
}): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canNativeShareUrl()) {
    return 'unsupported';
  }

  try {
    await navigator.share(params);
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}
