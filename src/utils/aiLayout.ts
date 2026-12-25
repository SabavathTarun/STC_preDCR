/** AI-designed floor layout: shared types and geometry checks. x,y,w,d are fractions of the buildable envelope; y=1 is north. */
export interface AiRoom { name: string; type: 'room' | 'toilet' | 'passage' | 'stair' | 'lift'; x: number; y: number; w: number; d: number }
export interface AiFloorLayout { floor: 'ground' | 'typical'; rooms: AiRoom[] }

const T = 0.005;
export const touches = (a: AiRoom, b: AiRoom) => {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
  return (Math.abs(oy) <= T && ox > 0.03) || (Math.abs(ox) <= T && oy > 0.03);
};

export function checkLayouts(layouts: AiFloorLayout[] | undefined, bW: number, bD: number): string[] {
  if (!layouts?.some((l) => l.floor === 'ground') || !layouts.some((l) => l.floor === 'typical')) return ['Need one ground and one typical layout.'];
  const errors: string[] = [];
  for (const { floor, rooms } of layouts) {
    const passages = rooms.filter((r) => r.type === 'passage');
    if (rooms.filter((r) => r.type === 'stair').length < 1) errors.push(`${floor}: no staircase.`);
    if (!passages.length) errors.push(`${floor}: no passage.`);
    rooms.forEach((r, i) => {
      if (r.x < -T || r.y < -T || r.x + r.w > 1 + T || r.y + r.d > 1 + T) errors.push(`${floor}: ${r.name} is outside the envelope.`);
      const min = r.type === 'passage' || r.type === 'toilet' ? 1.2 : 1.8;
      if (Math.min(r.w * bW, r.d * bD) < min) errors.push(`${floor}: ${r.name} is narrower than ${min} m.`);
      for (const o of rooms.slice(i + 1))
        if (Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x) > T && Math.min(r.y + r.d, o.y + o.d) - Math.max(r.y, o.y) > T)
          errors.push(`${floor}: ${r.name} overlaps ${o.name}.`);
      if ((r.type === 'room' || r.type === 'stair') && !passages.some((p) => touches(r, p))) errors.push(`${floor}: ${r.name} does not open onto a passage.`);
    });
  }
  const core = (f: string) => JSON.stringify(layouts.find((l) => l.floor === f)!.rooms.filter((r) => r.type === 'stair' || r.type === 'lift').map((r) => [r.type, r.x, r.y, r.w, r.d]).sort());
  if (core('ground') !== core('typical')) errors.push('Stair and lift must be in the same position on all floors.');
  return errors;
}
