// Both mirrors sample the same low-resolution rear pass. The inner edges
// overlap so a car directly in the slipstream isn't lost between the views.
// Driver's left is local +X. Looking rearward it appears on texture right.
export const mirrorSpan = 0.59;
export function shouldRefresh(
  last,
  selected,
  time,
  playing,
  now,
  mobile,
  frameMs = 0,
) {
  if (!last || last.selected !== selected || !playing) return true;
  if (time === last.time) return false;
  const elapsed = now - last.at;
  // Reserve at least one frame for the main view on slower GPUs.
  const interval = Math.max(mobile ? 100 : 60, 1.3 * frameMs);
  return (
    time < last.time ||
    Math.abs(time - last.time) > 2.5 ||
    elapsed < 0 ||
    elapsed >= interval
  );
}

// Three restores the destination viewport and scissor via setRenderTarget.
// Restore even on a failed render. Hiding the mirror mesh is essential:
// a texture cannot be read and written during the same pass.
export function reflect(gl, scene, camera, target, owner, mirrors) {
  const previous = gl.getRenderTarget();
  const face = gl.getActiveCubeFace();
  const level = gl.getActiveMipmapLevel();
  const visible = owner.visible;
  const shown = mirrors.visible;
  owner.visible = mirrors.visible = false;
  try {
    gl.setRenderTarget(target);
    gl.render(scene, camera);
  } finally {
    owner.visible = visible;
    mirrors.visible = shown;
    gl.setRenderTarget(previous, face, level);
  }
}
