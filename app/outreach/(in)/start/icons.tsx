import type { ReactNode } from "react";
import type { ClientRelation } from "@/lib/types";

/** Line icons on a 20 by 20 grid, one stroke width, drawn in the colour of the text around them. */
function Svg({ size = 20, children }: { size?: number; children: ReactNode }) {
  return (
    <svg className="qs-ico" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const DRAW = {
  page: <path d="M4 2.5h8l4 4v11H4zM11.500 2.500v4.500H16M7 10.500h6M7 13.500h6" />,
  pen: <path d="M3.500 16.500 4.500 12.500 13.500 3.500l3 3-9 9zM11.500 5.500l3 3" />,
  mail: <path d="M2 4h16v12H2zM2 4.500l8 6.500 8-6.500" />,
  globe: <path d="M10 2.500a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15zM2.500 10h15M10 2.500c-4.500 4.500-4.500 10.500 0 15M10 2.500c4.500 4.500 4.500 10.500 0 15" />,
  bulb: <path d="M7.500 14.500c0-2-2.500-3-2.500-6.300a5 5 0 0 1 10 0c0 3.300-2.500 4.300-2.500 6.300zM8 17.500h4" />,
  down: <path d="m5 7.500 5 5 5-5" />,
  right: <path d="m7.500 5 5 5-5 5" />,
  out: <path d="M8 4H4v12h12v-4M11 3.500h5.500V9M16 4l-7 7" />,
  yes: <path d="m3.500 10.500 4.500 4.500 8.500-10" />,
  no: <path d="m4.500 4.500 11 11M15.500 4.500l-11 11" />,
  plus: <path d="M10 3.500v13M3.500 10h13" />,
  back: <path d="M12.500 5l-5 5 5 5" />,
  avoid: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M5 15 15 5" />
    </>
  ),
} as const;
export type IconName = keyof typeof DRAW;

export const Icon = ({ name, size }: { name: IconName; size?: number }) => <Svg size={size}>{DRAW[name]}</Svg>;

const RELATION: Record<ClientRelation, ReactNode> = {
  current: <path d="M8.500 6H3v8h5.500M11.500 6H17v8h-5.500M6.500 10h7" />,
  talking: <path d="M2.500 3.500h15v10H9L5.500 17v-3.500h-3z" />,
  past: <path d="M3.300 7.500A7.200 7.200 0 1 1 2.800 11M3 3.500v4.200h4.200M10 6v4.300l3 1.800" />,
  example: <path d="m10 2.500 2.300 4.900 5.200.7-3.800 3.700.9 5.300-4.600-2.600-4.600 2.600.9-5.300L2.500 8.100l5.200-.7z" />,
};
export const RelationIcon = ({ relation, size }: { relation: ClientRelation; size?: number }) => <Svg size={size}>{RELATION[relation]}</Svg>;
