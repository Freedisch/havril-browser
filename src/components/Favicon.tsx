import { useState } from 'react';
import { Icon, type IconName } from './icons';

export function Favicon({ src, size = 16, fallback = 'globe' }: { src?: string; size?: number; fallback?: IconName }) {
  const [failed, setFailed] = useState('');
  return src && src !== failed && /^(https:|data:image\/)/i.test(src)
    ? <img className="favicon" src={src} width={size} height={size} referrerPolicy="no-referrer" alt="" onError={() => setFailed(src)} />
    : <Icon name={fallback} />;
}
