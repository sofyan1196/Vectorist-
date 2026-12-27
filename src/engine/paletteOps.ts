import { PaletteRule } from './types';

const rule = (sourceHex: string, targetHex: string, action: 'merge' | 'remap'): PaletteRule => ({
  id: `${action}-${sourceHex}-${targetHex}`,
  sourceHex,
  targetHex,
  locked: false,
  action,
});

/** Point every rule that produced `from` at `to`, and drop rules that became no-ops. */
function retarget(rules: PaletteRule[], from: string, to: string): PaletteRule[] {
  return rules
    .map((r) => (r.action !== 'transparent' && r.targetHex === from ? { ...r, targetHex: to } : r))
    .filter((r) => r.action === 'transparent' || r.sourceHex !== r.targetHex);
}

function replaceColor(
  rules: PaletteRule[],
  from: string,
  to: string,
  action: 'merge' | 'remap'
): PaletteRule[] {
  if (from === to) return rules;
  // `from` is a traced color unless an earlier recolor created it
  const isRecolor = rules.some((r) => r.action === 'remap' && r.targetHex === from);
  const next = retarget(rules, from, to);
  if (isRecolor) return next;
  return [...next.filter((r) => r.sourceHex !== from), rule(from, to, action)];
}

export const mergeColors = (rules: PaletteRule[], from: string, into: string) =>
  replaceColor(rules, from, into, 'merge');

export const recolor = (rules: PaletteRule[], from: string, to: string) =>
  replaceColor(rules, from, to, 'remap');

/** Give merged colors back their own place. */
export const splitColor = (rules: PaletteRule[], hex: string) =>
  rules.filter((r) => !(r.action === 'merge' && r.targetHex === hex));

/** Original colors currently folded into `hex`. */
export const originalsOf = (rules: PaletteRule[], hex: string): string[] =>
  rules.filter((r) => r.action !== 'transparent' && r.targetHex === hex).map((r) => r.sourceHex);
