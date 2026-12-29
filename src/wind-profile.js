// Relative updraft speed at the centre of the sheet. Time is in the
// solver's 15-second reference coordinates. Smooth periodic bells let
// pressure carry over the join and overlap without a stop at the crest.
export function updraftSpeed(t){
  const pulse=(peak,width)=>Math.exp((Math.cos((t-peak)*2*Math.PI/15)-1)*(15/(2*Math.PI*width))**2)
  return .81+.21*pulse(.83,.92)-.17*pulse(2.64,.51)
    +.67*pulse(3.95,.48)+.44*pulse(5.63,.63)+.30*pulse(7.05,.44)
    -.22*pulse(7.91,.55)-.24*pulse(9.97,.99)+.52*pulse(11.82,.62)
    +.12*pulse(13.24,.55)
}
