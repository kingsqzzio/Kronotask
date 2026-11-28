import React from 'react';
import { ArrowDown, ArrowUp, AlertTriangle, Equal, Flame } from 'lucide-react';
import { CustomPriorityDefinition } from '../types';

interface PriorityIconProps {
  priorityId: string;
  priorities?: CustomPriorityDefinition[];
  className?: string;
}

export const PriorityIcon: React.FC<PriorityIconProps> = ({
  priorityId,
  priorities,
  className = 'w-3.5 h-3.5 shrink-0',
}) => {
  const normalized = (priorityId || '').trim().toLowerCase();
  const matched = priorities?.find(
    (p) => p.id.toLowerCase() === normalized || p.name.toLowerCase() === normalized
  );

  // Determine canonical level (1=Baja .. 5=Crítica)
  let level = matched?.level;
  if (!level) {
    if (normalized.includes('crit') || normalized.includes('bloq')) level = 5;
    else if (normalized.includes('urg')) level = 4;
    else if (normalized.includes('alt') || normalized.includes('high')) level = 3;
    else if (normalized.includes('med')) level = 2;
    else if (normalized.includes('baj') || normalized.includes('low')) level = 1;
    else level = 2;
  }

  const customColorStyle = matched?.color ? { color: matched.color } : undefined;

  if (level >= 5) {
    return (
      <Flame
        className={`${className} ${matched?.color ? '' : 'text-rose-600'}`}
        style={customColorStyle}
      />
    );
  }
  if (level === 4) {
    return (
      <AlertTriangle
        className={`${className} ${matched?.color ? '' : 'text-orange-600'}`}
        style={customColorStyle}
      />
    );
  }
  if (level === 3) {
    return (
      <ArrowUp
        className={`${className} ${matched?.color ? '' : 'text-amber-600'}`}
        style={customColorStyle}
      />
    );
  }
  if (level === 1) {
    return (
      <ArrowDown
        className={`${className} ${matched?.color ? '' : 'text-slate-500'}`}
        style={customColorStyle}
      />
    );
  }
  return (
    <Equal
      className={`${className} ${matched?.color ? '' : 'text-blue-600'}`}
      style={customColorStyle}
    />
  );
};
