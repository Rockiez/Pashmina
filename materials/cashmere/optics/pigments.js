import { depthMM, invertRT, phaseG } from './transport.js'

// Pairs are independent *design targets* for a uniform reference coupon
// viewed between two integrating hemispheres. No reflectance spectra or
// calibrated photographs of the finished scarf are available. These are
// not screen sRGB values. Reverse the experiment with tests/optical-energy.
export const targets={
  natural:[[.773,.746,.683],[.209,.197,.179]],
  madder:[[.352,.094,.060],[.148,.076,.053]],
  indigo:[[.069,.114,.144],[.081,.126,.15]],
  cinnabar:[[.403,.138,.083],[.096,.051,.034]],
  apricot:[[.693,.371,.199],[.229,.154,.109]],
  copper:[[.472,.241,.146],[.208,.133,.079]],
  sage:[[.103,.133,.120],[.045,.054,.048]],
  mulberry:[[.177,.045,.047],[.068,.027,.030]],
  lichen:[[.353,.420,.399],[.173,.195,.188]],
  ochre:[[.462,.256,.096],[.120,.082,.046]],
  straw:[[.651,.491,.260],[.268,.220,.134]]
}
export const recipes=[
  ['natural','cinnabar','sage','ochre'],
  ['madder','apricot','mulberry','straw'],
  ['indigo','copper','lichen','straw']
]
export const palette=Object.fromEntries(Object.entries(targets).map(([name,[R,T]])=>{
  const fit=R.map((r,i)=>invertRT(r,T[i]))
  const sigmaA=fit.map(p=>p.sigmaA),sigmaS=fit.map(p=>p.sigmaS)
  const MFP=fit.map(p=>1/(p.sigmaA+p.sigmaS))
  return [name,{sigmaA,sigmaS,MFP,thicknessMM:depthMM,phaseG}]
}))
