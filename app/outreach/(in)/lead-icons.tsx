import type { Signal } from "@/lib/signals";

/** One stroke, drawn on a 20 by 20 grid. */
function Icon({ size = 16, children }: { size?: number; children: React.ReactNode }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      {children}
    </svg>
  );
}

/** The word next to each kind of news, short enough for the narrow column on the left of a lead. */
export const KIND_NAMES: Record<Signal | "none", string> = {
  funding: "Funding",
  leader: "New leader",
  hiring: "Hiring",
  expansion: "Expansion",
  award: "Award",
  event: "Event",
  people: "For staff",
  launch: "Launch",
  results: "Results",
  none: "News",
};

const KIND_ICONS: Record<Signal | "none", React.ReactNode> = {
  funding: (
    <>
      <path d="M2 5h16v10H2z" />
      <circle cx="10" cy="10" r="2.4" />
      <path d="M5 10h.01M15 10h.01" strokeWidth="2" strokeLinecap="square" />
    </>
  ),
  leader: (
    <>
      <path d="M4 3.5h12v14H4zM8 1.8h4" />
      <circle cx="10" cy="8.5" r="2" />
      <path d="M6.6 14.5c.3-2 1.6-3 3.4-3s3.1 1 3.4 3" />
    </>
  ),
  hiring: (
    <>
      <circle cx="8" cy="6.5" r="3" />
      <path d="M2 17c.4-3.7 2.6-5.5 6-5.5s5.6 1.8 6 5.5M16 5v6M13 8h6" />
    </>
  ),
  expansion: <path d="M2.5 17V9l4.5 3V9l4.5 3V3h5v14zM6 14.8h.01M10 14.8h.01M14 14.8h.01" />,
  award: (
    <>
      <circle cx="10" cy="7.5" r="4.75" />
      <path d="M7 11.4 5.8 18l4.2-2.4 4.2 2.4L13 11.4" />
    </>
  ),
  event: (
    <>
      <path d="M3 4.5h14V17H3zM3 8.5h14M7 2v4M13 2v4" />
      <path d="M10.5 11.5H14V14h-3.5z" fill="currentColor" stroke="none" />
    </>
  ),
  people: <path d="M10 16.8C5.5 13.9 2.8 11 2.8 7.7A3.9 3.9 0 0 1 10 5.6a3.9 3.9 0 0 1 7.2 2.1c0 3.3-2.7 6.2-7.2 9.1z" />,
  launch: <path d="M4 17V3M4 4h11.5l-2.5 3.5 2.5 3.5H4" />,
  results: <path d="M2.5 17h15M5 17v-5M10 17V8M15 17V3.5" />,
  none: <path d="M3 4h14v12H3zM6 7.5h8M6 10h8M6 12.5h5" />,
};

export const KindIcon = ({ kind, size = 20 }: { kind: Signal | null; size?: number }) => <Icon size={size}>{KIND_ICONS[kind ?? "none"]}</Icon>;

export const DownIcon = () => (
  <Icon>
    <path d="m5 7.5 5 5 5-5" />
  </Icon>
);
export const OutIcon = () => (
  <Icon size={13}>
    <path d="M8 4H4v12h12v-4M11 3.5h5.5V9M16 4l-7 7" />
  </Icon>
);
export const YesIcon = () => (
  <Icon size={15}>
    <path d="m3.5 10.5 4.5 4.5 8.5-10" />
  </Icon>
);
export const NoIcon = () => (
  <Icon size={15}>
    <path d="m4.5 4.5 11 11M15.5 4.5l-11 11" />
  </Icon>
);
export const MailIcon = () => (
  <Icon>
    <path d="M2 4h16v12H2zM2 4.5l8 6.5 8-6.5" />
  </Icon>
);
export const NoteIcon = () => (
  <Icon>
    <path d="M2.5 3.5h15v10H9L5.5 17v-3.5h-3z" />
  </Icon>
);
export const PageIcon = () => (
  <Icon size={15}>
    <path d="M4 2.5h8l4 4v11H4zM7 10h6M7 13.5h6" />
  </Icon>
);
