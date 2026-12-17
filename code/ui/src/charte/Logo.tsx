/**
 * ClawBot logo: two gripper fingers come down onto a cube (the object
 * being handled). One pictogram, legible from 16 px to 128 px: the gripper
 * in stroke, the cube in accent fill.
 */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg
      className="logo"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label="ClawBot"
      fill="none"
    >
      {/* the two gripper fingers */}
      <path
        d="M8 5.5 V13.5 L13.2 19.2"
        stroke="var(--text)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M24 5.5 V13.5 L18.8 19.2"
        stroke="var(--text)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* the grasped cube */}
      <rect x="10.8" y="20.4" width="10.4" height="8" rx="2.2" fill="var(--accent)" />
    </svg>
  );
}
