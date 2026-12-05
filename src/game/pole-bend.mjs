// The sleeve stays bolted down. Curvature is distributed through the yielded steel above it.
export function bendPole(height, angle) {
  const sleeve = 0.31,
    neck = 0.68
  if (height <= sleeve || angle < 0.00001) return { shift: 0, y: height, tilt: 0 }
  const arc = Math.min(neck, height - sleeve),
    tilt = (angle * arc) / neck
  const radius = neck / angle,
    upper = Math.max(0, height - sleeve - neck)
  return {
    shift: radius * (1 - Math.cos(tilt)) + upper * Math.sin(angle),
    y: sleeve + radius * Math.sin(tilt) + upper * Math.cos(angle),
    tilt
  }
}
