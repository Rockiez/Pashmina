// A continuous warp tangent matters for grazing anisotropic highlights.
// Build fixed dP/dU coefficients from the REST pattern and accumulate
// dynamic edge directions, never a frame averaged across disconnected UVs.
export function warpField({indices, grain}, tangents) {
  const coefficients = new Float32Array(indices.length / 3 * 2)
  const handed = new Int8Array(tangents.length / 4)
  for (let j=0, i=0; j<indices.length; j+=3, i+=2) {
    const a = indices[j]*2, b = indices[j+1]*2, c = indices[j+2]*2
    const du = grain[b]-grain[a], dv = grain[b+1]-grain[a+1]
    const eu = grain[c]-grain[a], ev = grain[c+1]-grain[a+1]
    const det = du*ev - dv*eu, sign = Math.sign(det)
    if (!sign) continue
    // Weight the Jacobian by the area of this triangle in material space.
    coefficients[i] = sign * ev
    coefficients[i+1] = -sign * dv
    for (let k=j; k<j+3; k++) {
      const v = indices[k]
      if (handed[v] !== sign) handed[v] = handed[v] ? 2 : sign
    }
  }
  return (p, normals) => {
    tangents.fill(0)
    for (let j=0, i=0; j<indices.length; j+=3, i+=2) {
      const a = indices[j], b = indices[j+1], c = indices[j+2]
      for (let k=0; k<3; k++) {
        const x = p[3*a+k]
        const value = coefficients[i]*(p[3*b+k]-x) + coefficients[i+1]*(p[3*c+k]-x)
        tangents[4*a+k] += value
        tangents[4*b+k] += value
        tangents[4*c+k] += value
      }
    }
    for (let i=0, j=0; j<handed.length; i+=3, j++) {
      const k=4*j, nx=normals[i], ny=normals[i+1], nz=normals[i+2]
      const d = nx*tangents[k] + ny*tangents[k+1] + nz*tangents[k+2]
      const x = tangents[k]-d*nx, y = tangents[k+1]-d*ny, z = tangents[k+2]-d*nz
      const len = Math.sqrt(x*x+y*y+z*z)
      if (!len || handed[j] === 2) continue
      tangents[k] = x/len
      tangents[k+1] = y/len
      tangents[k+2] = z/len
      tangents[k+3] = handed[j]
    }
  }
}
