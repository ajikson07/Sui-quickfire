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
  return [
    `SUI QUICKFIRE 1v1 Completed — ${matchup}`,
    `See full match results: ${params.shareUrl}`,
  ].join('\n');
}

export function buildChallengeXShareUrl(params: {
  state: ChallengePosterState;
  challengerName: string;
  opponentName?: string | null;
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
  return [
    `**SUI QUICKFIRE · MATCH COMPLETED** (${params.kindLabel})`,
    `**${params.challengerName}** VS **${opp}**`,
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
}) {
  const { ctx, cx, cy, radius, image, participant, accentColor, isMystery } =
    params;

  // Ambient aura ring
  const aura = ctx.createRadialGradient(
    cx,
    cy,
    radius * 0.65,
    cx,
    cy,
    radius * 1.45,
  );
  aura.addColorStop(0, isMystery ? 'rgba(34, 211, 238, 0.22)' : 'rgba(77, 162, 255, 0.28)');
  aura.addColorStop(1, 'rgba(4, 8, 18, 0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
  ctx.fill();

  if (isMystery) {
    ctx.save();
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
    grad.addColorStop(0, '#0F254C');
    grad.addColorStop(1, '#071022');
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
        accentColor,
      );
    } else {
      ctx.save();
      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${Math.round(radius * 0.85)}px Outfit, system-ui, sans-serif`;
      ctx.fillText(initial, cx, cy + 2);
      ctx.restore();
    }
  }

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4;
  ctx.stroke();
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

  // 1. Deep Midnight Navy Background
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#040812');
  bgGrad.addColorStop(0.5, '#071226');
  bgGrad.addColorStop(1, '#040812');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Ambient Sui Blue + Cyan glow nodes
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

  // Subtle geometric orbit rings centered behind VS
  const vsY = isLandscape ? 320 : isSquare ? 485 : 565;
  ctx.save();
  ctx.strokeStyle = 'rgba(77, 162, 255, 0.11)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(width / 2, vsY, isLandscape ? 230 : 310, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([7, 12]);
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.16)';
  ctx.beginPath();
  ctx.arc(width / 2, vsY, isLandscape ? 165 : 225, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Outer frame border
  drawRoundedRect(ctx, pad / 2, pad / 2, width - pad, height - pad, 30);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Top Brand Header
  const headerY = isLandscape ? 50 : 66;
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

  // Right status pill label in header
  const stateTitle =
    params.state === 'open'
      ? 'OPEN CHALLENGE'
      : params.state === 'accepted'
        ? 'CHALLENGE ACCEPTED'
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
  ctx.fillText(stateTitle, width - pad - 18, headerY + (isLandscape ? 33 : 40));
  ctx.textAlign = 'left';

  // Header divider
  const dividerY = headerY + badgeSize + (isLandscape ? 18 : 26);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad + 18, dividerY);
  ctx.lineTo(width - pad - 18, dividerY);
  ctx.stroke();

  // 3. Headline Banner
  const headlineY = dividerY + (isLandscape ? 44 : 58);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `800 ${isLandscape ? 36 : 46}px Outfit, system-ui, sans-serif`;

  const scheduledLabel = formatScheduledDateTime(params.scheduledAt);
  let headlineText = 'THINK YOU KNOW SUI?';
  let subHeadline = 'ACCEPT THE CHALLENGE · 10 QUESTIONS · 5 SECONDS EACH';

  if (params.state === 'open') {
    headlineText = `${fitTextEllipsis(ctx, params.challenger.displayName.toUpperCase(), width - 160)} CHALLENGES YOU`;
    subHeadline = 'WHO’S NEXT? STEP UP AND BEAT THE CLOCK';
  } else if (params.state === 'accepted') {
    headlineText = scheduledLabel ? 'SCHEDULED 1V1 SHOWDOWN' : 'MATCH ACCEPTED · READY TO PLAY';
    subHeadline = scheduledLabel
      ? `SCHEDULED: ${scheduledLabel.toUpperCase()}`
      : 'BOTH CHALLENGERS LOCKED IN FOR 10 IDENTICAL QUESTIONS';
  } else {
    if (params.winner === 'creator') {
      headlineText = `${fitTextEllipsis(ctx, params.challenger.displayName.toUpperCase(), width - 280)} WINS THE DUEL`;
    } else if (params.winner === 'opponent' && params.opponent) {
      headlineText = `${fitTextEllipsis(ctx, params.opponent.displayName.toUpperCase(), width - 280)} WINS THE DUEL`;
    } else if (params.winner === 'tie') {
      headlineText = '1V1 MATCH ENDED IN A TIE';
    } else {
      headlineText = '1V1 MATCH COMPLETED';
    }
    subHeadline = 'FINAL RESULTS VERIFIED ON SUI QUICKFIRE';
  }

  ctx.fillText(headlineText, width / 2, headlineY);

  ctx.fillStyle = params.state === 'accepted' && scheduledLabel ? '#34D399' : '#60B4FF';
  ctx.font = `700 ${isLandscape ? 17 : 21}px "JetBrains Mono", monospace`;
  ctx.fillText(subHeadline, width / 2, headlineY + (isLandscape ? 30 : 38));

  // 4. Head-to-Head Stage (Player A vs VS vs Player B / Mystery Opponent)
  const avatarRadius = isLandscape ? 78 : isSquare ? 100 : 112;
  const stageCenterY = isLandscape
    ? 338
    : isSquare
      ? 515
      : 590;
  const sideOffset = isLandscape ? 305 : 275;
  const leftCx = width / 2 - sideOffset;
  const rightCx = width / 2 + sideOffset;

  // Connecting gradient line across stage
  const stageLine = ctx.createLinearGradient(leftCx, stageCenterY, rightCx, stageCenterY);
  stageLine.addColorStop(0, 'rgba(77, 162, 255, 0.45)');
  stageLine.addColorStop(0.5, 'rgba(34, 211, 238, 0.85)');
  stageLine.addColorStop(1, 'rgba(56, 189, 248, 0.45)');
  ctx.strokeStyle = stageLine;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(leftCx + avatarRadius + 18, stageCenterY);
  ctx.lineTo(rightCx - avatarRadius - 18, stageCenterY);
  ctx.stroke();

  // Left: Challenger Portrait
  drawCircularPortrait({
    ctx,
    cx: leftCx,
    cy: stageCenterY,
    radius: avatarRadius,
    image: challengerImg,
    participant: params.challenger,
    accentColor: getPresetAccentColor(params.challenger.customAvatarPreset),
  });

  // Right: Opponent Portrait or Open Mystery Slot
  const isOpenState = params.state === 'open' || !params.opponent;
  drawCircularPortrait({
    ctx,
    cx: rightCx,
    cy: stageCenterY,
    radius: avatarRadius,
    image: isOpenState ? null : opponentImg,
    participant: isOpenState ? null : params.opponent ?? null,
    accentColor: getPresetAccentColor(params.opponent?.customAvatarPreset),
    isMystery: isOpenState,
  });

  // VS Medallion
  const vsRadius = isLandscape ? 46 : 56;
  ctx.beginPath();
  ctx.arc(width / 2, stageCenterY, vsRadius, 0, Math.PI * 2);
  ctx.fillStyle = '#071226';
  ctx.fill();
  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `900 ${isLandscape ? 32 : 40}px Outfit, system-ui, sans-serif`;
  ctx.fillText('VS', width / 2, stageCenterY + 2);
  ctx.textBaseline = 'alphabetic';

  // Player Nameplates & Scores/Sublabels
  const labelY = stageCenterY + avatarRadius + (isLandscape ? 38 : 48);
  const maxNameW = isLandscape ? 360 : 390;

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `800 ${isLandscape ? 26 : 32}px Outfit, system-ui, sans-serif`;
  ctx.fillText(
    fitTextEllipsis(ctx, params.challenger.displayName, maxNameW),
    leftCx,
    labelY,
  );

  const challengerSub =
    params.state === 'completed' && typeof params.challenger.score === 'number'
      ? `SCORE: ${params.challenger.score} / 1,000`
      : params.challenger.suiAddress
        ? shortenSuiAddress(params.challenger.suiAddress, 4, 8)
        : params.challenger.discordUsername
          ? `@${params.challenger.discordUsername}`
          : 'CHALLENGER';
  ctx.fillStyle =
    params.state === 'completed' && params.winner === 'creator'
      ? '#34D399'
      : '#60B4FF';
  ctx.font = `600 ${isLandscape ? 16 : 20}px "JetBrains Mono", monospace`;
  ctx.fillText(challengerSub, leftCx, labelY + (isLandscape ? 26 : 32));

  // Right Nameplate
  const rightTitle = isOpenState
    ? "WHO'S NEXT?"
    : params.opponent?.displayName || 'Opponent';
  ctx.fillStyle = isOpenState ? '#38BDF8' : '#F8FAFC';
  ctx.font = `800 ${isLandscape ? 26 : 32}px Outfit, system-ui, sans-serif`;
  ctx.fillText(
    fitTextEllipsis(ctx, rightTitle, maxNameW),
    rightCx,
    labelY,
  );

  const opponentSub = isOpenState
    ? 'OPPONENT WANTED'
    : params.state === 'completed' && typeof params.opponent?.score === 'number'
      ? `SCORE: ${params.opponent.score} / 1,000`
      : params.opponent?.suiAddress
        ? shortenSuiAddress(params.opponent.suiAddress, 4, 8)
        : params.opponent?.discordUsername
          ? `@${params.opponent.discordUsername}`
          : 'OPPONENT';
  ctx.fillStyle = isOpenState
    ? '#94A3B8'
    : params.state === 'completed' && params.winner === 'opponent'
      ? '#34D399'
      : '#60B4FF';
  ctx.font = `600 ${isLandscape ? 16 : 20}px "JetBrains Mono", monospace`;
  ctx.fillText(opponentSub, rightCx, labelY + (isLandscape ? 26 : 32));

  // 5. Specs / Details Strip (Format, Clock, Stake only if provided, Schedule only if provided)
  if (!isLandscape) {
    const stripY = isSquare ? 730 : 840;
    const stripH = 114;
    const stripW = width - (pad + 18) * 2;
    const stripX = pad + 18;

    drawRoundedRect(ctx, stripX, stripY, stripW, stripH, 22);
    ctx.fillStyle = 'rgba(8, 16, 32, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const qCount = params.questionCount ?? 10;
    const secPerQ = params.secondsPerQuestion ?? 5;
    const cols: Array<{ label: string; value: string; tone?: string }> = [
      { label: 'FORMAT', value: `${qCount} QUESTIONS` },
      { label: 'CLOCK', value: `${secPerQ} SECONDS EACH` },
    ];

    if (params.stakeLabel && params.stakeLabel.trim()) {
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
      ctx.fillText(col.label, cx, stripY + 42);

      ctx.fillStyle = col.tone ?? '#E2E8F0';
      ctx.font = '700 21px "JetBrains Mono", monospace';
      ctx.fillText(
        fitTextEllipsis(ctx, col.value, colWidth - 28),
        cx,
        stripY + 80,
      );
    });
  }

  // 6. CTA Banner (for portrait / square)
  if (!isLandscape) {
    const ctaY = isSquare ? 878 : 1015;
    const ctaH = isSquare ? 96 : 124;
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
      ctaGrad.addColorStop(0, 'rgba(251, 191, 36, 0.15)');
      ctaGrad.addColorStop(1, 'rgba(77, 162, 255, 0.15)');
    }
    ctx.fillStyle = ctaGrad;
    ctx.fill();
    ctx.strokeStyle =
      params.state === 'open'
        ? 'rgba(77, 162, 255, 0.5)'
        : params.state === 'accepted'
          ? 'rgba(52, 211, 153, 0.4)'
          : 'rgba(251, 191, 36, 0.38)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `800 ${isSquare ? 30 : 36}px Outfit, system-ui, sans-serif`;
    const ctaText =
      params.state === 'open'
        ? 'ACCEPT THE CHALLENGE'
        : params.state === 'accepted'
          ? 'MATCH CONFIRMED · WATCH THE DUEL'
          : 'REPLAY & CHALLENGE BACK';
    ctx.fillText(ctaText, width / 2, ctaY + (isSquare ? 48 : 58));

    ctx.fillStyle = '#94A3B8';
    ctx.font = `500 ${isSquare ? 18 : 20}px "JetBrains Mono", monospace`;
    const cleanUrl = (params.shareUrl || getShareAppUrl()).replace(
      /^https?:\/\//,
      '',
    );
    ctx.fillText(
      fitTextEllipsis(ctx, cleanUrl, ctaW - 48),
      width / 2,
      ctaY + (isSquare ? 78 : 96),
    );
  }

  // 7. Footer Row
  const footerLineY = height - (isLandscape ? 64 : 88);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad + 18, footerLineY);
  ctx.lineTo(width - pad - 18, footerLineY);
  ctx.stroke();

  const footerTextY = footerLineY + (isLandscape ? 30 : 40);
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
