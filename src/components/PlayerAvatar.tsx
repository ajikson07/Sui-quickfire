import { useEffect, useState } from 'react';
import { Camera, Cpu, Layers, Sparkles, Waves } from 'lucide-react';
import type { AvatarPresetId } from '../types/game';
import { SuiLogo } from './SuiLogo';

interface PlayerAvatarProps {
  displayName: string;
  discordAvatarUrl: string | null;
  avatarUrl?: string | null;
  preset: AvatarPresetId;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export const AVATAR_PRESET_META: Array<{
  id: AvatarPresetId;
  label: string;
  bgClass: string;
}> = [
  {
    id: 'custom',
    label: 'Uploaded Photo',
    bgClass: 'from-[#4DA2FF]/35 to-[#091834]',
  },
  {
    id: 'discord',
    label: 'Discord Avatar',
    bgClass: 'from-[#5865F2]/35 to-[#0B152A]',
  },
  {
    id: 'sui_droplet',
    label: 'Sui Droplet',
    bgClass: 'from-[#4DA2FF]/35 to-[#091834]',
  },
  {
    id: 'mysticeti_wave',
    label: 'Mysticeti Wave',
    bgClass: 'from-cyan-500/35 to-[#081A2C]',
  },
  {
    id: 'move_spark',
    label: 'Move Spark',
    bgClass: 'from-emerald-500/35 to-[#081F1A]',
  },
  {
    id: 'validator_node',
    label: 'Validator Node',
    bgClass: 'from-indigo-500/35 to-[#0D1330]',
  },
  {
    id: 'deepbook_pulse',
    label: 'DeepBook Pulse',
    bgClass: 'from-sky-400/35 to-[#0B1730]',
  },
];

const SIZE_MAP = {
  sm: { box: 'h-7 w-7 rounded-full text-xs', icon: 14 },
  md: { box: 'h-11 w-11 rounded-full text-sm', icon: 20 },
  lg: { box: 'h-20 w-20 rounded-full text-2xl', icon: 34 },
  xl: { box: 'h-24 w-24 rounded-full text-3xl', icon: 38 },
};

export function isSafeAvatarUrl(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/api/avatars/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function PlayerAvatar({
  displayName,
  discordAvatarUrl,
  avatarUrl = null,
  preset,
  size = 'md',
  className = '',
}: PlayerAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const dims = SIZE_MAP[size];
  const meta =
    AVATAR_PRESET_META.find((item) => item.id === preset) ??
    AVATAR_PRESET_META[2];

  const candidateImageUrl =
    preset === 'custom' && isSafeAvatarUrl(avatarUrl)
      ? avatarUrl
      : preset === 'discord' && isSafeAvatarUrl(discordAvatarUrl)
        ? discordAvatarUrl
        : isSafeAvatarUrl(avatarUrl) && preset !== 'discord' && preset === 'custom'
          ? avatarUrl
          : null;

  useEffect(() => {
    setImgFailed(false);
  }, [candidateImageUrl]);

  if (candidateImageUrl && !imgFailed) {
    return (
      <img
        key={candidateImageUrl}
        src={candidateImageUrl}
        alt={`${displayName} avatar`}
        onError={() => setImgFailed(true)}
        className={`${dims.box} shrink-0 object-cover border border-white/[0.18] bg-[#0B152A] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] ${className}`}
      />
    );
  }

  const initial = (displayName.trim()[0] || 'S').toUpperCase();

  return (
    <div
      aria-label={`${displayName} avatar`}
      className={`${dims.box} shrink-0 flex items-center justify-center border border-[#4DA2FF]/35 bg-gradient-to-br ${meta.bgClass} font-display font-bold text-slate-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] ${className}`}
    >
      {preset === 'sui_droplet' && (
        <SuiLogo size={dims.icon} color="#4DA2FF" />
      )}
      {preset === 'mysticeti_wave' && (
        <Waves
          style={{ width: dims.icon, height: dims.icon }}
          className="text-cyan-300"
        />
      )}
      {preset === 'move_spark' && (
        <Sparkles
          style={{ width: dims.icon, height: dims.icon }}
          className="text-emerald-300"
        />
      )}
      {preset === 'validator_node' && (
        <Cpu
          style={{ width: dims.icon, height: dims.icon }}
          className="text-indigo-300"
        />
      )}
      {preset === 'deepbook_pulse' && (
        <Layers
          style={{ width: dims.icon, height: dims.icon }}
          className="text-sky-300"
        />
      )}
      {preset === 'custom' &&
        (displayName.trim() ? (
          <span>{initial}</span>
        ) : (
          <Camera
            style={{ width: dims.icon, height: dims.icon }}
            className="text-sky-300"
          />
        ))}
      {preset === 'discord' && <span>{initial}</span>}
    </div>
  );
}
