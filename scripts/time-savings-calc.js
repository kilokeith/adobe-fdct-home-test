// Time-saved tile math — baseline assumption must be stated in README
const variantsProduced = 6; // from this campaign run
const manualMinutesPerVariant = 30; // ASSUMPTION: designer time per asset, manual
const pipelineSecondsTotal = 48; // measured wall-clock for the run

const manualMinutes = variantsProduced * manualMinutesPerVariant; // 180
const pipelineMinutes = pipelineSecondsTotal / 60; // 0.8
const minutesSaved = manualMinutes - pipelineMinutes; // 179.2
const timeReductionPct = (minutesSaved / manualMinutes) * 100; // ~99.6%

console.log({
  manualMinutes,
  pipelineMinutes: +pipelineMinutes.toFixed(2),
  minutesSaved: +minutesSaved.toFixed(1),
  timeReductionPct: +timeReductionPct.toFixed(1) + "%",
});
// The number is only as honest as manualMinutesPerVariant — make it a config value,
// not a hardcoded constant, and say so out loud when presenting.
