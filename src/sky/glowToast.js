// The toast's sky-glow change (plan 01, section 4.4; decision 8): never more than one significant figure, always with
// "about"; under 1 % "less than 1 %"; under 0.1 % "no measurable change", which is the true answer for most single
// buildings. More precision would be false: the calibration constrains the city's total emission, not one building's
// share of it.
export function glowToastText(fraction) {
  const pct = Math.abs(fraction) * 100;
  if (!(pct >= 0.1)) return 'Sky glow overhead: no measurable change';
  if (pct < 1) return 'Sky glow overhead: less than 1 %';
  const mag = 10 ** Math.floor(Math.log10(pct));
  const one = Math.round(pct / mag) * mag; // one significant figure
  const sign = fraction < 0 ? '−' : '+';
  return `Sky glow overhead about ${sign}${one >= 1 ? Math.round(one) : one} %`;
}
