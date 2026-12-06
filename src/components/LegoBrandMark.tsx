interface LegoBrandMarkProps {
  size?: 'sm' | 'md';
}

export function LegoBrandMark({ size = 'md' }: LegoBrandMarkProps) {
  const boxSize =
    size === 'sm'
      ? 'h-7 w-7 rounded-[2px]'
      : 'h-9 w-9 rounded-[3px] sm:h-10 sm:w-10';

  return (
    <img
      src="/assets/lego-logo.png"
      alt="LEGO"
      width={370}
      height={371}
      draggable={false}
      className={`block shrink-0 object-contain shadow-xs select-none ${boxSize}`}
    />
  );
}
