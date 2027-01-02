import type { SVGProps } from 'react'

// Square-cut shapes, like the steel windows of the building. They always sit next to a written label or aria-label.
const handset =
  'M4.2 3.5h3.3c.7 0 1.3.5 1.4 1.2l.5 3c.1.5-.1 1-.5 1.3L7 10.6a14.5 14.5 0 0 0 6.4 6.4l1.6-1.9c.3-.4.8-.6 1.3-.5l3 .5c.7.1 1.2.7 1.2 1.4v3.3c0 .8-.7 1.5-1.5 1.4C10.6 20.7 3.3 13.4 2.8 5c-.1-.8.6-1.5 1.4-1.5z'

type Props = SVGProps<SVGSVGElement> & { size?: number }
const Icon = ({ size = 20, children, ...rest }: Props) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    aria-hidden="true"
    className="shrink-0"
    {...rest}
  >
    {children}
  </svg>
)
const solid = { fill: 'currentColor', stroke: 'none' } as const

export const PhoneIcon = (p: Props) => (
  <Icon {...p}>
    <path {...solid} d={handset} />
  </Icon>
)
export const HangUpIcon = (p: Props) => (
  <Icon {...p}>
    <path {...solid} d={handset} transform="rotate(135 12 12) translate(0 .5)" />
  </Icon>
)
export const MicIcon = ({ off, ...p }: Props & { off?: boolean }) => (
  <Icon {...p}>
    <rect {...solid} x="8.8" y="2.5" width="6.4" height="12" rx="3.2" />
    <path d="M5.3 11.5a6.7 6.7 0 0 0 13.4 0M12 18.2V22" />
    {off && <path d="M3.5 3.5l17 17" />}
  </Icon>
)
export const KeypadIcon = (p: Props) => (
  <Icon {...p}>
    {[4, 10.2, 16.4].flatMap((y) =>
      [4, 10.2, 16.4].map((x) => <rect {...solid} key={x + '-' + y} x={x} y={y} width="3.6" height="3.6" />),
    )}
  </Icon>
)
export const SunIcon = (p: Props) => (
  <Icon {...p}>
    <circle {...solid} cx="12" cy="12" r="4.6" />
    <path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M19.4 4.6l-2.1 2.1M6.7 17.3l-2.1 2.1" />
  </Icon>
)
export const MoonIcon = (p: Props) => (
  <Icon {...p}>
    <path {...solid} d="M20.8 14.8A9 9 0 1 1 9.2 3.2a7.4 7.4 0 0 0 11.6 11.6z" />
  </Icon>
)
export const SoundIcon = ({ off, ...p }: Props & { off?: boolean }) => (
  <Icon {...p}>
    <path {...solid} d="M3 9h4l5.5-4.5v15L7 15H3z" />
    <path d={off ? 'M16 9l6 6M22 9l-6 6' : 'M15.8 8.8a4.5 4.5 0 0 1 0 6.4M18.6 6a8.5 8.5 0 0 1 0 12'} />
  </Icon>
)
export const PlayIcon = (p: Props) => (
  <Icon {...p}>
    <path {...solid} d="M7 4v16l13-8z" />
  </Icon>
)
export const PauseIcon = (p: Props) => (
  <Icon {...p}>
    <path {...solid} d="M6 4h4v16H6zM14 4h4v16h-4z" />
  </Icon>
)
export const AgainIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 3v5H9.5" />
  </Icon>
)
export const CloseIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5.5 5.5l13 13M18.5 5.5l-13 13" />
  </Icon>
)
export const MenuIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3.5 8h17M3.5 16h17" />
  </Icon>
)
export const CheckIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4.5 12.5l5 5L20 7" />
  </Icon>
)

/** The nightjar in flight. */
export const Mark = ({ size = 30 }: { size?: number }) => (
  <svg
    width={size}
    height={(size * 50) / 60}
    viewBox="0 0 60 50"
    aria-hidden="true"
    className="shrink-0 text-lamp"
  >
    <path
      fill="currentColor"
      d="M0 31 26 22 12 4Q30 8 36 13L43 20Q49 16 54 22L60 24 53 25Q45 39 12 46L29 32 19 30Z"
    />
  </svg>
)
