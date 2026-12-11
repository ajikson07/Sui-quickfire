import type { AvatarPresetId } from '../types/game';
import { shortenSuiAddress } from '../sui/constants';
import { getShareAppUrl, resolveSameOriginDiscordAvatarUrl } from './share';

export type ChallengePosterFormat = 'portrait' | 'square' | 'landscape';
export type ChallengePosterState = 'open' | 'accepted' | 'completed';

export interface ChallengePosterParticipant {
  displayName: string;
  avatarUrl?: string | null;
  discordAvatarUrl?: string | null;
  customAvatarPreset?: AvatarPresetId;
  suiAddress?: string | null;
  discordUsername?: string | null;
  score?: number | null;
}

export interface RenderChallengePosterParams {
  challengeId: string;
  state: ChallengePosterState;
  kindLabel: string; // e.g. 'On-Chain 1v1 Duel' | '1v1 Friend Challenge'
  challenger: ChallengePosterParticipant;
  opponent?: ChallengePosterParticipant | null;
  winner?: 'creator' | 'opponent' | 'tie' | null;
  scheduledAt?: string | null;
  stakeLabel?: string | null;
  shareUrl: string;
  questionCount?: number;
  secondsPerQuestion?: number;
  format?: ChallengePosterFormat;
}

export interface RenderedChallengePoster {
  format: ChallengePosterFormat;
  width: number;
  height: number;
  dataUrl: string;
  blob: Blob;
  file: File;
}

const GAME_LOGO_URL = '/assets/aistudio/1795893710474_978a03df.jpg';

const FORMAT_DIMENSIONS: Record<
  ChallengePosterFormat,
  { width: number; height: number }
> = {
  portrait: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
  landscape: { width: 1200, height: 675 },
};

export function formatScheduledDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    return new Date(ms).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  } catch {
    return iso;
  }
}

export function buildChallengeShareText(params: {
  state: ChallengePosterState;
  challengerName: string;
  opponentName?: string | null;
  winner?: 'creator' | 'opponent' | 'tie' | null;
  scheduledAt?: string | null;
  shareUrl: string;
}): string {
  const formattedSchedule = formatScheduledDateTime(params.scheduledAt);

  if (params.state === 'open') {
    return [
      `${params.challengerName} issued a SUI QUICKFIRE 1v1 Challenge!`,
      '10 Sui ecosystem questions · 5 seconds each · Think you can beat the clock?',
      `Accept the challenge: ${params.shareUrl}`,
    ].join('\n');
  }

  if (params.state === 'accepted') {
    const matchup = params.opponentName
      ? `${params.challengerName} vs ${params.opponentName}`
      : `${params.challengerName} 1v1 Match`;
    const scheduleLine = formattedSchedule
      ? `Scheduled: ${formattedSchedule}`
      : 'Challenge Accepted · Match Ready';
    return [
      `SUI QUICKFIRE 1v1 — ${matchup}`,
      `${scheduleLine} · 10 questions · 5 seconds each`,
      `Follow the match: ${params.shareUrl}`,
    ].join('\n');
  }

  const matchup = params.opponentName
    ? `${params.challengerName} vs ${params.opponentName}`
    : `${params.challengerName} 1v1 Match`;
  const winnerLine =
    params.winner === 'creator'
      ? `Champion: ${params.challengerName}!`
      : params.winner === 'opponent' && params.opponentName
        ? `Champion: ${params.opponentName}!`
        : params.winner === 'tie'
          ? 'Settled in a tie!'
          : null;
  return [
    `SUI QUICKFIRE 1v1 Victory — ${matchup}`,
    ...(winnerLine ? [winnerLine] : []),
    `See full match results: ${params.shareUrl}`,
  ].join('\n');
}

export function buildChallengeXShareUrl(params: {
  state: ChallengePosterState;
  challengerName: string;
  opponentName?: string | null;
  winner?: 'creator' | 'opponent' | 'tie' | null;
  scheduledAt?: string | null;
  shareUrl: string;
}): string {
  const text = buildChallengeShareText(params);
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
}

export function buildChallengeTelegramShareUrl(params: {
  state: ChallengePosterState;
  challengerName: string;
  opponentName?: string | null;
  winner?: 'creator' | 'opponent' | 'tie' | null;
  scheduledAt?: string | null;
  shareUrl: string;
}): string {
  const text = buildChallengeShareText(params).replace(params.shareUrl, '').trim();
  return `https://t.me/share/url?url=${encodeURIComponent(params.shareUrl)}&text=${encodeURIComponent(text)}`;
}

export function buildChallengeWhatsAppShareUrl(params: {
  state: ChallengePosterState;
  challengerName: string;
  opponentName?: string | null;
  winner?: 'creator' | 'opponent' | 'tie' | null;
  scheduledAt?: string | null;
  shareUrl: string;
}): string {
  const text = buildChallengeShareText(params);
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function buildChallengeDiscordPost(params: {
  state: ChallengePosterState;
  challengerName: string;
  opponentName?: string | null;
  winner?: 'creator' | 'opponent' | 'tie' | null;
  scheduledAt?: string | null;
  kindLabel: string;
  shareUrl: string;
}): string {
  const formattedSchedule = formatScheduledDateTime(params.scheduledAt);
  if (params.state === 'open') {
    return [
      `**SUI QUICKFIRE · OPEN 1V1 CHALLENGE** (${params.kindLabel})`,
      `**${params.challengerName}** vs **Who's Next?**`,
      '10 questions · 5 seconds each · Answers locked until both finish.',
      `Accept the challenge: ${params.shareUrl}`,
    ].join('\n');
  }
  if (params.state === 'accepted') {
    const opp = params.opponentName || 'Opponent';
    return [
      `**SUI QUICKFIRE · CHALLENGE ACCEPTED** (${params.kindLabel})`,
      `**${params.challengerName}** VS **${opp}**`,
      formattedSchedule
        ? `Match Scheduled: **${formattedSchedule}** · 10 questions · 5s clock`
        : 'Match Ready · 10 questions · 5 seconds each',
      `Match link: ${params.shareUrl}`,
    ].join('\n');
  }
  const opp = params.opponentName || 'Opponent';
  const championBanner =
    params.winner === 'creator'
      ? `Champion: **${params.challengerName}**`
      : params.winner === 'opponent'
        ? `Champion: **${opp}**`
        : params.winner === 'tie'
          ? 'Result: **Tie Match**'
          : 'Match Completed';
  return [
    `**SUI QUICKFIRE · VICTORY CROWNED** (${params.kindLabel})`,
    `**${params.challengerName}** VS **${opp}** · ${championBanner}`,
    `Full match breakdown: ${params.shareUrl}`,
  ].join('\n');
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

function drawSuiDropletMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  const scale = size / 100;
  const offCanvas = document.createElement('canvas');
  offCanvas.width = Math.max(1, Math.ceil(100 * scale));
  offCanvas.height = Math.max(1, Math.ceil(128 * scale));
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

/**
 * Draws a faceted metallic gold championship crown centered at (cx, bottomY).
 */
function drawChampionCrown(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottomY: number,
  crownWidth: number,
) {
  const crownHeight = crownWidth * 0.56;
  const left = cx - crownWidth / 2;
  const right = cx + crownWidth / 2;
  const topY = bottomY - crownHeight;

  ctx.save();

  // Warm ambient glow behind crown
  const glow = ctx.createRadialGradient(
    cx,
    bottomY - crownHeight * 0.45,
    crownWidth * 0.1,
    cx,
    bottomY - crownHeight * 0.45,
    crownWidth * 0.95,
  );
  glow.addColorStop(0, 'rgba(251, 191, 36, 0.45)');
  glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, bottomY - crownHeight * 0.45, crownWidth * 0.95, 0, Math.PI * 2);
  ctx.fill();

  // Main crown silhouette
  const goldGrad = ctx.createLinearGradient(left, topY, right, bottomY);
  goldGrad.addColorStop(0, '#FEF08A');
  goldGrad.addColorStop(0.35, '#FBBF24');
  goldGrad.addColorStop(0.75, '#F59E0B');
  goldGrad.addColorStop(1, '#D97706');

  ctx.beginPath();
  ctx.moveTo(left + crownWidth * 0.08, bottomY);
  ctx.lineTo(left, topY + crownHeight * 0.22);
  ctx.lineTo(left + crownWidth * 0.28, topY + crownHeight * 0.52);
  ctx.lineTo(cx, topY);
  ctx.lineTo(right - crownWidth * 0.28, topY + crownHeight * 0.52);
  ctx.lineTo(right, topY + crownHeight * 0.22);
  ctx.lineTo(right - crownWidth * 0.08, bottomY);
  ctx.closePath();

  ctx.fillStyle = goldGrad;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#FEF9C3';
  ctx.stroke();

  // Base rim band
  const bandH = Math.max(7, crownHeight * 0.18);
  drawRoundedRect(
    ctx,
    left + crownWidth * 0.06,
    bottomY - bandH,
    crownWidth * 0.88,
    bandH,
    bandH / 2,
  );
  ctx.fillStyle = '#B45309';
  ctx.fill();
  ctx.strokeStyle = '#FDE68A';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Three tip pearls + center Sui sapphire diamond
  const tips: Array<[number, number, number]> = [
    [left, topY + crownHeight * 0.22, 4.5],
    [cx, topY, 5.5],
    [right, topY + crownHeight * 0.22, 4.5],
  ];
  for (const [tx, ty, r] of tips) {
    ctx.beginPath();
    ctx.arc(tx, ty, r, 0, Math.PI * 2);
    ctx.fillStyle = '#FEF9C3';
    ctx.fill();
  }

  // Center jewel diamond
  const jY = bottomY - crownHeight * 0.42;
  const jR = Math.max(5, crownWidth * 0.085);
  ctx.beginPath();
  ctx.moveTo(cx, jY - jR);
  ctx.lineTo(cx + jR * 0.78, jY);
  ctx.lineTo(cx, jY + jR);
  ctx.lineTo(cx - jR * 0.78, jY);
  ctx.closePath();
  ctx.fillStyle = '#38BDF8';
  ctx.fill();
  ctx.strokeStyle = '#E0F2FE';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a sharp vector trophy silhouette for victory headers & tie crests.
 */
function drawTrophyIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color = '#FBBF24',
) {
  const s = size / 24;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Cup body
  ctx.beginPath();
  ctx.moveTo(6, 4);
  ctx.lineTo(18, 4);
  ctx.lineTo(17, 11);
  ctx.quadraticCurveTo(17, 16, 12, 16);
  ctx.quadraticCurveTo(7, 16, 7, 11);
  ctx.closePath();
  ctx.fill();

  // Left handle
  ctx.beginPath();
  ctx.moveTo(6, 6);
  ctx.quadraticCurveTo(2.5, 6, 2.5, 9.5);
  ctx.quadraticCurveTo(2.5, 12.5, 6.8, 12.5);
  ctx.stroke();

  // Right handle
  ctx.beginPath();
  ctx.moveTo(18, 6);
  ctx.quadraticCurveTo(21.5, 6, 21.5, 9.5);
  ctx.quadraticCurveTo(21.5, 12.5, 17.2, 12.5);
  ctx.stroke();

  // Stem & base
  ctx.beginPath();
  ctx.moveTo(12, 16);
  ctx.lineTo(12, 20);
  ctx.moveTo(8, 21);
  ctx.lineTo(16, 21);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws golden laurel wreath leaf arcs flanking a champion's portrait.
 */
function drawVictoryLaurelArcs(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
) {
  ctx.save();
  const wreathR = radius + 24;
  const leafCount = 9;

  for (const side of [-1, 1] as const) {
    for (let i = 0; i < leafCount; i += 1) {
      const t = i / (leafCount - 1);
      // Angle sweeps from lower-center outward up the flank
      const angle =
        side === 1
          ? Math.PI * 0.42 - t * Math.PI * 0.62
          : Math.PI * 0.58 + t * Math.PI * 0.62;
      const lx = cx + Math.cos(angle) * wreathR;
      const ly = cy + Math.sin(angle) * wreathR;
      const leafLen = 18 - Math.abs(t - 0.5) * 6;
      const leafW = 7.5;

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
      ctx.globalAlpha = 0.92;
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.restore();
}

/**
 * Radiating championship spotlight rays originating behind the winner.
 */
function drawVictoryBurstRays(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  maxRadius: number,
  padInset: number,
  width: number,
  height: number,
) {
  ctx.save();
  drawRoundedRect(ctx, padInset, padInset, width - padInset * 2, height - padInset * 2, 30);
  ctx.clip();

  const rayCount = 16;
  for (let i = 0; i < rayCount; i += 1) {
    const startAngle = (i / rayCount) * Math.PI * 2;
    const sweep = (Math.PI * 2) / (rayCount * 2.6);
    const rayGrad = ctx.createRadialGradient(cx, cy, 20, cx, cy, maxRadius);
    rayGrad.addColorStop(0, i % 2 === 0 ? 'rgba(251, 191, 36, 0.22)' : 'rgba(56, 189, 248, 0.12)');
    rayGrad.addColorStop(0.55, i % 2 === 0 ? 'rgba(245, 158, 11, 0.06)' : 'rgba(77, 162, 255, 0.04)');
    rayGrad.addColorStop(1, 'rgba(4, 8, 18, 0)');

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, maxRadius, startAngle, startAngle + sweep);
    ctx.closePath();
    ctx.fillStyle = rayGrad;
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Deterministic crisp metallic foil confetti shards around the victory stage.
 */
function drawVictoryConfetti(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  winnerX: number,
  stageY: number,
) {
  const palette = ['#FBBF24', '#FEF08A', '#38BDF8', '#4DA2FF', '#34D399'];
  // Deterministic offsets relative to winner & frame so text remains uncluttered
  const particles: Array<{
    xRatio: number;
    yOffset: number;
    w: number;
    h: number;
    rot: number;
    kind: 'ribbon' | 'diamond' | 'spark';
    colorIdx: number;
    alpha: number;
  }> = [
    { xRatio: -0.26, yOffset: -215, w: 18, h: 7, rot: 0.48, kind: 'ribbon', colorIdx: 0, alpha: 0.9 },
    { xRatio: -0.18, yOffset: -165, w: 10, h: 10, rot: 0.78, kind: 'diamond', colorIdx: 1, alpha: 0.85 },
    { xRatio: -0.32, yOffset: -115, w: 16, h: 6, rot: -0.62, kind: 'ribbon', colorIdx: 2, alpha: 0.78 },
    { xRatio: -0.14, yOffset: -235, w: 14, h: 6, rot: -0.35, kind: 'ribbon', colorIdx: 4, alpha: 0.85 },
    { xRatio: 0.16, yOffset: -225, w: 18, h: 7, rot: -0.52, kind: 'ribbon', colorIdx: 0, alpha: 0.92 },
    { xRatio: 0.25, yOffset: -175, w: 12, h: 12, rot: 0.4, kind: 'diamond', colorIdx: 1, alpha: 0.88 },
    { xRatio: 0.31, yOffset: -120, w: 16, h: 6, rot: 0.7, kind: 'ribbon', colorIdx: 3, alpha: 0.76 },
    { xRatio: -0.29, yOffset: 115, w: 14, h: 6, rot: 0.3, kind: 'ribbon', colorIdx: 0, alpha: 0.7 },
    { xRatio: 0.27, yOffset: 105, w: 11, h: 11, rot: 0.65, kind: 'diamond', colorIdx: 4, alpha: 0.75 },
    { xRatio: -0.08, yOffset: -190, w: 13, h: 13, rot: 0, kind: 'spark', colorIdx: 1, alpha: 0.95 },
    { xRatio: 0.09, yOffset: -200, w: 11, h: 11, rot: 0, kind: 'spark', colorIdx: 0, alpha: 0.9 },
    { xRatio: -0.22, yOffset: 160, w: 9, h: 9, rot: 0, kind: 'spark', colorIdx: 2, alpha: 0.7 },
  ];

  ctx.save();
  for (const p of particles) {
    const px = Math.max(70, Math.min(width - 70, winnerX + p.xRatio * width));
    const py = Math.max(120, Math.min(height - 140, stageY + p.yOffset));
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = palette[p.colorIdx % palette.length];

    if (p.kind === 'ribbon') {
      drawRoundedRect(ctx, -p.w / 2, -p.h / 2, p.w, p.h, 2);
      ctx.fill();
    } else if (p.kind === 'diamond') {
      ctx.beginPath();
      ctx.moveTo(0, -p.h / 2);
      ctx.lineTo(p.w / 2, 0);
      ctx.lineTo(0, p.h / 2);
      ctx.lineTo(-p.w / 2, 0);
      ctx.closePath();
      ctx.fill();
    } else {
      // 4-point crisp star spark
      const rOuter = p.w * 0.65;
      const rInner = p.w * 0.2;
      ctx.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const rad = i % 2 === 0 ? rOuter : rInner;
        const ang = (i * Math.PI) / 4;
        const sx = Math.cos(ang) * rad;
        const sy = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Draws the metallic gold "CHAMPION" ribbon across the bottom of the winner's portrait.
 */
function drawWinnerRibbon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  label: string,
  isCompact: boolean,
) {
  const ribbonW = isCompact ? 152 : 196;
  const ribbonH = isCompact ? 34 : 42;
  const x = cx - ribbonW / 2;
  const y = cy - ribbonH / 2;

  ctx.save();

  // Ribbon drop shadow
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;

  // Tail notches behind main plate
  ctx.fillStyle = '#B45309';
  ctx.beginPath();
  ctx.moveTo(x - 14, y + 6);
  ctx.lineTo(x + 10, y + 6);
  ctx.lineTo(x + 10, y + ribbonH + 4);
  ctx.lineTo(x - 14, y + ribbonH + 4);
  ctx.lineTo(x - 5, y + ribbonH / 2 + 5);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(x + ribbonW + 14, y + 6);
  ctx.lineTo(x + ribbonW - 10, y + 6);
  ctx.lineTo(x + ribbonW - 10, y + ribbonH + 4);
  ctx.lineTo(x + ribbonW + 14, y + ribbonH + 4);
  ctx.lineTo(x + ribbonW + 5, y + ribbonH / 2 + 5);
  ctx.closePath();
  ctx.fill();

  // Metallic gold ribbon face
  const grad = ctx.createLinearGradient(x, y, x + ribbonW, y + ribbonH);
  grad.addColorStop(0, '#FEF08A');
  grad.addColorStop(0.45, '#FBBF24');
  grad.addColorStop(1, '#F59E0B');

  drawRoundedRect(ctx, x, y, ribbonW, ribbonH, 10);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = '#FEF9C3';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1E1B0C';
  ctx.font = `900 ${isCompact ? 15 : 18}px Outfit, system-ui, sans-serif`;
  ctx.fillText(label, cx, cy + 1);
  ctx.textBaseline = 'alphabetic';

  ctx.restore();
}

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

function resolveParticipantAvatarSrc(
  participant: ChallengePosterParticipant | null | undefined,
): string | null {
  if (!participant) return null;
  if (participant.customAvatarPreset === 'custom' && participant.avatarUrl) {
    return participant.avatarUrl;
  }
  if (
    participant.customAvatarPreset === 'discord' ||
    !participant.customAvatarPreset
  ) {
    return resolveSameOriginDiscordAvatarUrl(participant.discordAvatarUrl);
  }
  if (participant.avatarUrl) {
    return participant.avatarUrl;
  }
  return null;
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
    case 'custom':
    case 'sui_droplet':
    case 'discord':
    default:
      return '#4DA2FF';
  }
}

function fitTextEllipsis(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 2 && ctx.measureText(`${clipped}...`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}...`;
}

function drawCircularPortrait(params: {
  ctx: CanvasRenderingContext2D;
  cx: number;
  cy: number;
  radius: number;
  image: HTMLImageElement | null;
  participant: ChallengePosterParticipant | null;
  accentColor: string;
  isMystery?: boolean;
  isWinner?: boolean;
  isRunnerUp?: boolean;
  isCompact?: boolean;
  crownLabel?: string;
}) {
  const {
    ctx,
    cx,
    cy,
    radius,
    image,
    participant,
    accentColor,
    isMystery,
    isWinner,
    isRunnerUp,
    isCompact,
    crownLabel,
  } = params;

  ctx.save();
  if (isRunnerUp) {
    ctx.globalAlpha = 0.84;
  }

  // Ambient aura ring (warm gold for winner, Sui blue for challenger/open)
  const auraRadius = isWinner ? radius * 1.65 : radius * 1.45;
  const aura = ctx.createRadialGradient(
    cx,
    cy,
    radius * 0.62,
    cx,
    cy,
    auraRadius,
  );
  if (isWinner) {
    aura.addColorStop(0, 'rgba(251, 191, 36, 0.48)');
    aura.addColorStop(0.55, 'rgba(245, 158, 11, 0.16)');
    aura.addColorStop(1, 'rgba(4, 8, 18, 0)');
  } else if (isRunnerUp) {
    aura.addColorStop(0, 'rgba(100, 116, 139, 0.16)');
    aura.addColorStop(1, 'rgba(4, 8, 18, 0)');
  } else {
    aura.addColorStop(
      0,
      isMystery ? 'rgba(34, 211, 238, 0.22)' : 'rgba(77, 162, 255, 0.28)',
    );
    aura.addColorStop(1, 'rgba(4, 8, 18, 0)');
  }
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy, auraRadius, 0, Math.PI * 2);
  ctx.fill();

  // Golden laurel wreath & outer halo ring for winners
  if (isWinner) {
    drawVictoryLaurelArcs(ctx, cx, cy, radius);
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 12, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.42)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (isMystery) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 22, 46, 0.92)';
    ctx.fill();

    ctx.setLineDash([12, 10]);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#38BDF8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(radius * 0.92)}px Outfit, system-ui, sans-serif`;
    ctx.fillText('?', cx, cy + 4);
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
    return;
  }

  if (image && image.width > 0 && image.height > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    const minSide = Math.min(image.width, image.height);
    const sx = (image.width - minSide) / 2;
    const sy = (image.height - minSide) / 2;
    ctx.drawImage(
      image,
      sx,
      sy,
      minSide,
      minSide,
      cx - radius,
      cy - radius,
      radius * 2,
      radius * 2,
    );
    ctx.restore();
  } else {
    const grad = ctx.createLinearGradient(
      cx - radius,
      cy - radius,
      cx + radius,
      cy + radius,
    );
    grad.addColorStop(0, isWinner ? '#2A1F0A' : '#0F254C');
    grad.addColorStop(1, isWinner ? '#100D08' : '#071022');
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    const label = participant?.displayName?.trim() || 'S';
    const initial = label[0]?.toUpperCase() || 'S';
    if (
      participant?.customAvatarPreset === 'sui_droplet' &&
      !participant.avatarUrl
    ) {
      drawSuiDropletMark(
        ctx,
        cx - radius * 0.34,
        cy - radius * 0.44,
        radius * 0.68,
        isWinner ? '#FBBF24' : accentColor,
      );
    } else {
      ctx.save();
      ctx.fillStyle = isWinner ? '#FEF9C3' : '#F8FAFC';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${Math.round(radius * 0.85)}px Outfit, system-ui, sans-serif`;
      ctx.fillText(initial, cx, cy + 2);
      ctx.restore();
    }
  }

  // Portrait border ring
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  if (isWinner) {
    const ringGrad = ctx.createLinearGradient(
      cx - radius,
      cy - radius,
      cx + radius,
      cy + radius,
    );
    ringGrad.addColorStop(0, '#FEF08A');
    ringGrad.addColorStop(0.5, '#FBBF24');
    ringGrad.addColorStop(1, '#D97706');
    ctx.strokeStyle = ringGrad;
    ctx.lineWidth = 6;
  } else if (isRunnerUp) {
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 3;
  } else {
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 4;
  }
  ctx.stroke();

  if (isWinner) {
    drawChampionCrown(
      ctx,
      cx,
      cy - radius - (isCompact ? 6 : 8),
      isCompact ? 68 : 88,
    );
    drawWinnerRibbon(
      ctx,
      cx,
      cy + radius - 2,
      crownLabel || 'CHAMPION',
      Boolean(isCompact),
    );
  }

  ctx.restore();
}

export async function renderChallengePosterPng(
  params: RenderChallengePosterParams,
): Promise<RenderedChallengePoster> {
  const format: ChallengePosterFormat = params.format ?? 'portrait';
  const { width, height } = FORMAT_DIMENSIONS[format];

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Continue safely
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  const [logoImg, challengerImg, opponentImg] = await Promise.all([
    loadImageSafe(GAME_LOGO_URL),
    loadImageSafe(resolveParticipantAvatarSrc(params.challenger)),
    loadImageSafe(resolveParticipantAvatarSrc(params.opponent)),
  ]);

  const isLandscape = format === 'landscape';
  const isSquare = format === 'square';
  const pad = isLandscape ? 42 : 48;

  const isCompleted = params.state === 'completed';
  const creatorWon = isCompleted && params.winner === 'creator';
  const opponentWon = isCompleted && params.winner === 'opponent';
  const isTie = isCompleted && params.winner === 'tie';
  const hasDecisiveWinner = creatorWon || opponentWon;

  // 1. Background Stage (deep midnight navy + gold championship warmth when completed)
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#040812');
  bgGrad.addColorStop(0.5, isCompleted ? '#09142A' : '#071226');
  bgGrad.addColorStop(1, '#040812');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  const stageCenterY = isLandscape ? 344 : isSquare ? 520 : 596;
  const sideOffset = isLandscape ? 305 : 275;
  const leftCx = width / 2 - sideOffset;
  const rightCx = width / 2 + sideOffset;

  const winnerFocusX = creatorWon
    ? leftCx
    : opponentWon
      ? rightCx
      : width / 2;

  // Ambient glow nodes (winner gets warm championship gold spotlight!)
  if (isCompleted) {
    const champGlow = ctx.createRadialGradient(
      winnerFocusX,
      stageCenterY - 10,
      25,
      winnerFocusX,
      stageCenterY - 10,
      width * 0.62,
    );
    champGlow.addColorStop(0, 'rgba(251, 191, 36, 0.28)');
    champGlow.addColorStop(0.45, 'rgba(245, 158, 11, 0.11)');
    champGlow.addColorStop(1, 'rgba(4, 8, 18, 0)');
    ctx.fillStyle = champGlow;
    ctx.fillRect(0, 0, width, height);

    const secondaryGlow = ctx.createRadialGradient(
      width - winnerFocusX,
      stageCenterY + 60,
      20,
      width - winnerFocusX,
      stageCenterY + 60,
      width * 0.45,
    );
    secondaryGlow.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
    secondaryGlow.addColorStop(1, 'rgba(4, 8, 18, 0)');
    ctx.fillStyle = secondaryGlow;
    ctx.fillRect(0, 0, width, height);

    // Radiating victory spotlight rays + confetti foil
    drawVictoryBurstRays(
      ctx,
      winnerFocusX,
      stageCenterY,
      isLandscape ? 540 : 680,
      pad / 2,
      width,
      height,
    );
    drawVictoryConfetti(ctx, width, height, winnerFocusX, stageCenterY);
  } else {
    const leftGlow = ctx.createRadialGradient(
      width * 0.25,
      height * 0.45,
      20,
      width * 0.25,
      height * 0.45,
      width * 0.55,
    );
    leftGlow.addColorStop(0, 'rgba(77, 162, 255, 0.22)');
    leftGlow.addColorStop(1, 'rgba(4, 8, 18, 0)');
    ctx.fillStyle = leftGlow;
    ctx.fillRect(0, 0, width, height);

    const rightGlow = ctx.createRadialGradient(
      width * 0.78,
      height * 0.5,
      20,
      width * 0.78,
      height * 0.5,
      width * 0.5,
    );
    rightGlow.addColorStop(0, 'rgba(34, 211, 238, 0.16)');
    rightGlow.addColorStop(1, 'rgba(4, 8, 18, 0)');
    ctx.fillStyle = rightGlow;
    ctx.fillRect(0, 0, width, height);
  }

  // Geometric orbit rings centered behind VS / Scoreline crest
  const vsY = isLandscape ? 328 : isSquare ? 495 : 572;
  ctx.save();
  ctx.strokeStyle = isCompleted
    ? 'rgba(251, 191, 36, 0.16)'
    : 'rgba(77, 162, 255, 0.11)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(width / 2, vsY, isLandscape ? 230 : 310, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([7, 12]);
  ctx.strokeStyle = isCompleted
    ? 'rgba(56, 189, 248, 0.18)'
    : 'rgba(34, 211, 238, 0.16)';
  ctx.beginPath();
  ctx.arc(width / 2, vsY, isLandscape ? 165 : 225, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Outer championship frame border (gleaming gold gradient when completed)
  drawRoundedRect(ctx, pad / 2, pad / 2, width - pad, height - pad, 30);
  if (isCompleted) {
    const frameGrad = ctx.createLinearGradient(0, 0, width, height);
    frameGrad.addColorStop(0, 'rgba(254, 240, 138, 0.72)');
    frameGrad.addColorStop(0.5, 'rgba(245, 158, 11, 0.42)');
    frameGrad.addColorStop(1, 'rgba(77, 162, 255, 0.55)');
    ctx.strokeStyle = frameGrad;
    ctx.lineWidth = 3;
  } else {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 2;
  }
  ctx.stroke();

  // 2. Top Brand Header
  const headerY = isLandscape ? 46 : 64;
  const badgeSize = isLandscape ? 50 : 62;
  drawRoundedRect(ctx, pad + 18, headerY, badgeSize, badgeSize, 14);
  ctx.fillStyle = logoImg ? '#FFFFFF' : '#0B172A';
  ctx.fill();

  if (logoImg && logoImg.width > 0 && logoImg.height > 0) {
    ctx.save();
    drawRoundedRect(ctx, pad + 18, headerY, badgeSize, badgeSize, 14);
    ctx.clip();
    const crop = Math.min(logoImg.width, logoImg.height) * 0.84;
    ctx.drawImage(
      logoImg,
      (logoImg.width - crop) / 2,
      (logoImg.height - crop) / 2,
      crop,
      crop,
      pad + 18,
      headerY,
      badgeSize,
      badgeSize,
    );
    ctx.restore();
  } else {
    drawSuiDropletMark(ctx, pad + 32, headerY + 10, 28, '#4DA2FF');
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `800 ${isLandscape ? 26 : 32}px Outfit, system-ui, sans-serif`;
  const titleX = pad + 18 + badgeSize + 18;
  ctx.fillText('SUI', titleX, headerY + (isLandscape ? 28 : 34));
  const suiW = ctx.measureText('SUI ').width;
  ctx.fillStyle = '#4DA2FF';
  ctx.fillText('QUICKFIRE', titleX + suiW, headerY + (isLandscape ? 28 : 34));

  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 ${isLandscape ? 16 : 19}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.fillText(
    params.kindLabel.toUpperCase(),
    titleX,
    headerY + (isLandscape ? 49 : 60),
  );

  // Right status label in header (with Trophy emblem when completed)
  const stateTitle =
    params.state === 'open'
      ? 'OPEN CHALLENGE'
      : params.state === 'accepted'
        ? 'CHALLENGE ACCEPTED'
        : isTie
          ? 'DRAW SETTLED'
          : hasDecisiveWinner
            ? 'CHAMPION CROWNED'
            : 'MATCH COMPLETED';
  const stateColor =
    params.state === 'open'
      ? '#38BDF8'
      : params.state === 'accepted'
        ? '#34D399'
        : '#FBBF24';

  ctx.textAlign = 'right';
  ctx.fillStyle = stateColor;
  ctx.font = `800 ${isLandscape ? 18 : 22}px "JetBrains Mono", monospace`;
  const rightHeaderX = width - pad - 18;
  const headerTextY = headerY + (isLandscape ? 33 : 40);
  if (isCompleted) {
    const titleW = ctx.measureText(stateTitle).width;
    drawTrophyIcon(
      ctx,
      rightHeaderX - titleW - (isLandscape ? 18 : 22),
      headerTextY - (isLandscape ? 6 : 7),
      isLandscape ? 22 : 26,
      '#FBBF24',
    );
  }
  ctx.fillText(stateTitle, rightHeaderX, headerTextY);
  ctx.textAlign = 'left';

  // Header divider
  const dividerY = headerY + badgeSize + (isLandscape ? 16 : 24);
  ctx.strokeStyle = isCompleted
    ? 'rgba(251, 191, 36, 0.22)'
    : 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad + 18, dividerY);
  ctx.lineTo(width - pad - 18, dividerY);
  ctx.stroke();

  // 3. Headline Banner
  const headlineY = dividerY + (isLandscape ? 40 : 54);
  ctx.textAlign = 'center';

  const scheduledLabel = formatScheduledDateTime(params.scheduledAt);
  let headlineText = 'THINK YOU KNOW SUI?';
  let subHeadline = 'ACCEPT THE CHALLENGE · 10 QUESTIONS · 5 SECONDS EACH';

  const creatorScore =
    typeof params.challenger.score === 'number' ? params.challenger.score : null;
  const opponentScore =
    typeof params.opponent?.score === 'number' ? params.opponent.score : null;
  const scoreMargin =
    creatorScore !== null && opponentScore !== null
      ? Math.abs(creatorScore - opponentScore)
      : null;

  if (params.state === 'open') {
    headlineText = `${fitTextEllipsis(ctx, params.challenger.displayName.toUpperCase(), width - 160)} CHALLENGES YOU`;
    subHeadline = 'WHO’S NEXT? STEP UP AND BEAT THE CLOCK';
  } else if (params.state === 'accepted') {
    headlineText = scheduledLabel ? 'SCHEDULED 1V1 SHOWDOWN' : 'MATCH ACCEPTED · READY TO PLAY';
    subHeadline = scheduledLabel
      ? `SCHEDULED: ${scheduledLabel.toUpperCase()}`
      : 'BOTH CHALLENGERS LOCKED IN FOR 10 IDENTICAL QUESTIONS';
  } else {
    if (creatorWon) {
      headlineText = `${fitTextEllipsis(ctx, params.challenger.displayName.toUpperCase(), width - 220)} TAKES THE CROWN`;
      const winnerScore = creatorScore;
      if (winnerScore === 1000) {
        subHeadline = 'PERFECT 1,000 VICTORY · VERIFIED ON SUI QUICKFIRE';
      } else if (scoreMargin !== null && scoreMargin > 0) {
        subHeadline = `1V1 VICTORY · +${scoreMargin} PT MARGIN · VERIFIED ON SUI`;
      } else {
        subHeadline = 'OFFICIAL 1V1 DUEL CHAMPION · VERIFIED ON SUI';
      }
    } else if (opponentWon && params.opponent) {
      headlineText = `${fitTextEllipsis(ctx, params.opponent.displayName.toUpperCase(), width - 220)} TAKES THE CROWN`;
      const winnerScore = opponentScore;
      if (winnerScore === 1000) {
        subHeadline = 'PERFECT 1,000 VICTORY · VERIFIED ON SUI QUICKFIRE';
      } else if (scoreMargin !== null && scoreMargin > 0) {
        subHeadline = `1V1 VICTORY · +${scoreMargin} PT MARGIN · VERIFIED ON SUI`;
      } else {
        subHeadline = 'OFFICIAL 1V1 DUEL CHAMPION · VERIFIED ON SUI';
      }
    } else if (isTie) {
      headlineText = 'DEADLOCK TIE · SHARED HONOR';
      subHeadline =
        creatorScore !== null
          ? `BOTH CHALLENGERS TIED AT ${creatorScore} / 1,000`
          : 'FINAL RESULTS VERIFIED ON SUI QUICKFIRE';
    } else {
      headlineText = '1V1 MATCH COMPLETED';
      subHeadline = 'FINAL RESULTS VERIFIED ON SUI QUICKFIRE';
    }
  }

  ctx.fillStyle = hasDecisiveWinner || isTie ? '#FEF9C3' : '#F8FAFC';
  ctx.font = `800 ${isLandscape ? 36 : 46}px Outfit, system-ui, sans-serif`;
  ctx.fillText(headlineText, width / 2, headlineY);

  ctx.fillStyle =
    params.state === 'accepted' && scheduledLabel
      ? '#34D399'
      : isCompleted
        ? '#FBBF24'
        : '#60B4FF';
  ctx.font = `700 ${isLandscape ? 17 : 21}px "JetBrains Mono", monospace`;
  ctx.fillText(subHeadline, width / 2, headlineY + (isLandscape ? 28 : 36));

  // 4. Head-to-Head Stage (Winner visually elevated & crowned vs Runner-Up)
  const baseRadius = isLandscape ? 76 : isSquare ? 96 : 108;
  const leftRadius = creatorWon
    ? Math.round(baseRadius * 1.11)
    : opponentWon
      ? Math.round(baseRadius * 0.89)
      : baseRadius;
  const rightRadius = opponentWon
    ? Math.round(baseRadius * 1.11)
    : creatorWon
      ? Math.round(baseRadius * 0.89)
      : baseRadius;

  const leftCy = creatorWon
    ? stageCenterY - (isLandscape ? 4 : 6)
    : opponentWon
      ? stageCenterY + (isLandscape ? 4 : 6)
      : stageCenterY;
  const rightCy = opponentWon
    ? stageCenterY - (isLandscape ? 4 : 6)
    : creatorWon
      ? stageCenterY + (isLandscape ? 4 : 6)
      : stageCenterY;

  // Connecting arena beam across stage
  const stageLine = ctx.createLinearGradient(leftCx, stageCenterY, rightCx, stageCenterY);
  if (isCompleted) {
    stageLine.addColorStop(0, creatorWon ? 'rgba(251, 191, 36, 0.85)' : 'rgba(100, 116, 139, 0.35)');
    stageLine.addColorStop(0.5, 'rgba(254, 240, 138, 0.92)');
    stageLine.addColorStop(1, opponentWon ? 'rgba(251, 191, 36, 0.85)' : 'rgba(100, 116, 139, 0.35)');
  } else {
    stageLine.addColorStop(0, 'rgba(77, 162, 255, 0.45)');
    stageLine.addColorStop(0.5, 'rgba(34, 211, 238, 0.85)');
    stageLine.addColorStop(1, 'rgba(56, 189, 248, 0.45)');
  }
  ctx.strokeStyle = stageLine;
  ctx.lineWidth = isCompleted ? 3.5 : 3;
  ctx.beginPath();
  ctx.moveTo(leftCx + leftRadius + 18, stageCenterY);
  ctx.lineTo(rightCx - rightRadius - 18, stageCenterY);
  ctx.stroke();

  // Left: Challenger Portrait
  drawCircularPortrait({
    ctx,
    cx: leftCx,
    cy: leftCy,
    radius: leftRadius,
    image: challengerImg,
    participant: params.challenger,
    accentColor: getPresetAccentColor(params.challenger.customAvatarPreset),
    isWinner: creatorWon || isTie,
    isRunnerUp: opponentWon,
    isCompact: isLandscape,
    crownLabel: isTie ? 'CO-CHAMP' : 'WINNER',
  });

  // Right: Opponent Portrait or Open Mystery Slot
  const isOpenState = params.state === 'open' || !params.opponent;
  drawCircularPortrait({
    ctx,
    cx: rightCx,
    cy: rightCy,
    radius: rightRadius,
    image: isOpenState ? null : opponentImg,
    participant: isOpenState ? null : params.opponent ?? null,
    accentColor: getPresetAccentColor(params.opponent?.customAvatarPreset),
    isMystery: isOpenState,
    isWinner: opponentWon || isTie,
    isRunnerUp: creatorWon,
    isCompact: isLandscape,
    crownLabel: isTie ? 'CO-CHAMP' : 'WINNER',
  });

  // Center Medallion: Final Scoreline Crest (when completed) or VS Medallion
  const vsRadius = isLandscape ? 48 : 58;
  ctx.save();
  ctx.beginPath();
  ctx.arc(width / 2, stageCenterY, vsRadius, 0, Math.PI * 2);
  ctx.fillStyle = isCompleted ? '#0C162B' : '#071226';
  ctx.fill();
  ctx.strokeStyle = isCompleted ? '#FBBF24' : '#38BDF8';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  if (isCompleted && creatorScore !== null && opponentScore !== null) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FBBF24';
    ctx.font = `800 ${isLandscape ? 11 : 13}px "JetBrains Mono", monospace`;
    ctx.fillText('FINAL', width / 2, stageCenterY - (isLandscape ? 16 : 20));

    ctx.fillStyle = '#F8FAFC';
    ctx.font = `900 ${isLandscape ? 21 : 25}px "JetBrains Mono", monospace`;
    ctx.fillText(
      `${creatorScore}:${opponentScore}`,
      width / 2,
      stageCenterY + (isLandscape ? 6 : 8),
    );
    ctx.textBaseline = 'alphabetic';
  } else if (isCompleted) {
    drawTrophyIcon(ctx, width / 2, stageCenterY, isLandscape ? 38 : 46, '#FBBF24');
  } else {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `900 ${isLandscape ? 32 : 40}px Outfit, system-ui, sans-serif`;
    ctx.fillText('VS', width / 2, stageCenterY + 2);
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();

  // Player Nameplates & Scores/Sublabels
  const maxAnchorRadius = Math.max(leftRadius, rightRadius);
  const labelY = stageCenterY + maxAnchorRadius + (isLandscape ? 44 : 52);
  const maxNameW = isLandscape ? 360 : 390;

  // Left Nameplate
  ctx.fillStyle = creatorWon || isTie ? '#FEF9C3' : opponentWon ? '#CBD5E1' : '#F8FAFC';
  ctx.font = `800 ${isLandscape ? (creatorWon ? 28 : 25) : creatorWon ? 35 : 30}px Outfit, system-ui, sans-serif`;
  ctx.fillText(
    fitTextEllipsis(ctx, params.challenger.displayName, maxNameW),
    leftCx,
    labelY,
  );

  const challengerSub =
    isCompleted && creatorScore !== null
      ? creatorWon
        ? `${creatorScore} / 1,000 · WINNER`
        : `${creatorScore} / 1,000`
      : params.challenger.suiAddress
        ? shortenSuiAddress(params.challenger.suiAddress, 4, 8)
        : params.challenger.discordUsername
          ? `@${params.challenger.discordUsername}`
          : 'CHALLENGER';
  ctx.fillStyle =
    creatorWon || isTie
      ? '#FBBF24'
      : opponentWon
        ? '#94A3B8'
        : '#60B4FF';
  ctx.font = `${creatorWon || isTie ? '800' : '600'} ${isLandscape ? (creatorWon ? 18 : 16) : creatorWon ? 22 : 19}px "JetBrains Mono", monospace`;
  ctx.fillText(challengerSub, leftCx, labelY + (isLandscape ? 26 : 34));

  // Right Nameplate
  const rightTitle = isOpenState
    ? "WHO'S NEXT?"
    : params.opponent?.displayName || 'Opponent';
  ctx.fillStyle = isOpenState
    ? '#38BDF8'
    : opponentWon || isTie
      ? '#FEF9C3'
      : creatorWon
        ? '#CBD5E1'
        : '#F8FAFC';
  ctx.font = `800 ${isLandscape ? (opponentWon ? 28 : 25) : opponentWon ? 35 : 30}px Outfit, system-ui, sans-serif`;
  ctx.fillText(
    fitTextEllipsis(ctx, rightTitle, maxNameW),
    rightCx,
    labelY,
  );

  const opponentSub = isOpenState
    ? 'OPPONENT WANTED'
    : isCompleted && opponentScore !== null
      ? opponentWon
        ? `${opponentScore} / 1,000 · WINNER`
        : `${opponentScore} / 1,000`
      : params.opponent?.suiAddress
        ? shortenSuiAddress(params.opponent.suiAddress, 4, 8)
        : params.opponent?.discordUsername
          ? `@${params.opponent.discordUsername}`
          : 'OPPONENT';
  ctx.fillStyle = isOpenState
    ? '#94A3B8'
    : opponentWon || isTie
      ? '#FBBF24'
      : creatorWon
        ? '#94A3B8'
        : '#60B4FF';
  ctx.font = `${opponentWon || isTie ? '800' : '600'} ${isLandscape ? (opponentWon ? 18 : 16) : opponentWon ? 22 : 19}px "JetBrains Mono", monospace`;
  ctx.fillText(opponentSub, rightCx, labelY + (isLandscape ? 26 : 34));

  // 5. Specs / Championship Summary Strip (portrait & square)
  if (!isLandscape) {
    const stripY = isSquare ? 748 : 856;
    const stripH = 110;
    const stripW = width - (pad + 18) * 2;
    const stripX = pad + 18;

    drawRoundedRect(ctx, stripX, stripY, stripW, stripH, 22);
    ctx.fillStyle = 'rgba(8, 16, 32, 0.92)';
    ctx.fill();
    ctx.strokeStyle = isCompleted
      ? 'rgba(251, 191, 36, 0.25)'
      : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const qCount = params.questionCount ?? 10;
    const secPerQ = params.secondsPerQuestion ?? 5;
    const cols: Array<{ label: string; value: string; tone?: string }> = [
      { label: 'FORMAT', value: `${qCount} QUESTIONS` },
      { label: 'CLOCK', value: `${secPerQ} SECONDS EACH` },
    ];

    if (isCompleted) {
      if (isTie) {
        cols.push({
          label: 'RESULT',
          value: 'DEADLOCK TIE',
          tone: '#FBBF24',
        });
      } else if (scoreMargin !== null && scoreMargin > 0) {
        cols.push({
          label: 'WIN MARGIN',
          value: `+${scoreMargin} POINTS`,
          tone: '#FBBF24',
        });
      } else if (params.stakeLabel && params.stakeLabel.trim()) {
        cols.push({
          label: 'STAKE',
          value: params.stakeLabel.trim().toUpperCase(),
          tone: '#FBBF24',
        });
      } else {
        cols.push({
          label: 'STATUS',
          value: 'VERIFIED WIN',
          tone: '#34D399',
        });
      }
    } else if (params.stakeLabel && params.stakeLabel.trim()) {
      cols.push({
        label: 'STAKE',
        value: params.stakeLabel.trim().toUpperCase(),
        tone: '#FBBF24',
      });
    } else if (scheduledLabel) {
      cols.push({
        label: 'SCHEDULED',
        value: scheduledLabel.toUpperCase(),
        tone: '#34D399',
      });
    } else {
      cols.push({
        label: 'RULES',
        value: 'IDENTICAL PROMPTS',
      });
    }

    const colWidth = stripW / cols.length;
    cols.forEach((col, i) => {
      const cx = stripX + colWidth * i + colWidth / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#64748B';
      ctx.font = '600 17px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(col.label, cx, stripY + 40);

      ctx.fillStyle = col.tone ?? '#E2E8F0';
      ctx.font = '700 21px "JetBrains Mono", monospace';
      ctx.fillText(
        fitTextEllipsis(ctx, col.value, colWidth - 28),
        cx,
        stripY + 78,
      );
    });
  }

  // 6. CTA Banner (for portrait / square)
  if (!isLandscape) {
    const ctaY = isSquare ? 884 : 1015;
    const ctaH = isSquare ? 92 : 124;
    const ctaW = width - (pad + 18) * 2;
    const ctaX = pad + 18;

    drawRoundedRect(ctx, ctaX, ctaY, ctaW, ctaH, 24);
    const ctaGrad = ctx.createLinearGradient(ctaX, ctaY, ctaX + ctaW, ctaY);
    if (params.state === 'open') {
      ctaGrad.addColorStop(0, 'rgba(77, 162, 255, 0.22)');
      ctaGrad.addColorStop(1, 'rgba(34, 211, 238, 0.22)');
    } else if (params.state === 'accepted') {
      ctaGrad.addColorStop(0, 'rgba(52, 211, 153, 0.16)');
      ctaGrad.addColorStop(1, 'rgba(77, 162, 255, 0.18)');
    } else {
      ctaGrad.addColorStop(0, 'rgba(251, 191, 36, 0.24)');
      ctaGrad.addColorStop(0.5, 'rgba(245, 158, 11, 0.18)');
      ctaGrad.addColorStop(1, 'rgba(77, 162, 255, 0.2)');
    }
    ctx.fillStyle = ctaGrad;
    ctx.fill();
    ctx.strokeStyle =
      params.state === 'open'
        ? 'rgba(77, 162, 255, 0.5)'
        : params.state === 'accepted'
          ? 'rgba(52, 211, 153, 0.4)'
          : 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = isCompleted ? '#FEF9C3' : '#F8FAFC';
    ctx.font = `800 ${isSquare ? 28 : 35}px Outfit, system-ui, sans-serif`;
    const ctaText =
      params.state === 'open'
        ? 'ACCEPT THE CHALLENGE'
        : params.state === 'accepted'
          ? 'MATCH CONFIRMED · WATCH THE DUEL'
          : isTie
            ? 'SETTLE THE SCORE · PLAY A REMATCH'
            : 'THINK YOU CAN BEAT THE CHAMP?';
    ctx.fillText(ctaText, width / 2, ctaY + (isSquare ? 46 : 58));

    ctx.fillStyle = isCompleted ? '#FDE68A' : '#94A3B8';
    ctx.font = `500 ${isSquare ? 18 : 20}px "JetBrains Mono", monospace`;
    const cleanUrl = (params.shareUrl || getShareAppUrl()).replace(
      /^https?:\/\//,
      '',
    );
    ctx.fillText(
      fitTextEllipsis(ctx, cleanUrl, ctaW - 48),
      width / 2,
      ctaY + (isSquare ? 76 : 96),
    );
  }

  // 7. Footer Row
  const footerLineY = height - (isLandscape ? 60 : 88);
  ctx.strokeStyle = isCompleted
    ? 'rgba(251, 191, 36, 0.18)'
    : 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad + 18, footerLineY);
  ctx.lineTo(width - pad - 18, footerLineY);
  ctx.stroke();

  const footerTextY = footerLineY + (isLandscape ? 28 : 40);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 ${isLandscape ? 16 : 19}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.fillText('Know Sui. Beat the clock.', pad + 18, footerTextY);

  const cleanFooterUrl = (params.shareUrl || getShareAppUrl()).replace(
    /^https?:\/\//,
    '',
  );
  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 ${isLandscape ? 15 : 18}px "JetBrains Mono", monospace`;
  ctx.fillText(
    fitTextEllipsis(ctx, cleanFooterUrl, width * 0.56),
    width - pad - 18,
    footerTextY,
  );
  ctx.textAlign = 'left';

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode challenge poster PNG.'));
    }, 'image/png');
  });

  const slugId = params.challengeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  const file = new File([blob], `quickfire-challenge-${slugId}-${format}.png`, {
    type: 'image/png',
  });

  return { format, width, height, dataUrl, blob, file };
}
