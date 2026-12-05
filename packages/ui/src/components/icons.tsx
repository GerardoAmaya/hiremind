import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  FileBarChart,
  FileText,
  Inbox,
  Languages,
  LoaderCircle,
  MailCheck,
  MessagesSquare,
  Mic,
  Send,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Upload,
  UserCheck,
  UserX,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../cn';

/**
 * Íconos del sistema de diseño (lucide, MIT). Única puerta de entrada: la app nunca importa
 * lucide-react directo, así el set queda curado, con trazo y tamaño coherentes, y sin emojis.
 */
const ICONS = {
  arrowLeft: ArrowLeft,
  arrowUpRight: ArrowUpRight,
  check: Check,
  clock: Clock,
  code: Code2,
  copy: Copy,
  external: ExternalLink,
  report: FileBarChart,
  file: FileText,
  inbox: Inbox,
  languages: Languages,
  loader: LoaderCircle,
  mailCheck: MailCheck,
  conversation: MessagesSquare,
  mic: Mic,
  send: Send,
  shield: ShieldCheck,
  trash: Trash2,
  warning: TriangleAlert,
  upload: Upload,
  userCheck: UserCheck,
  userX: UserX,
  close: X,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  readonly name: IconName;
  /** Tamaño en px (por defecto 16, alineado al cuerpo de texto). */
  readonly size?: number;
  /** Nombre accesible. Sin él, el ícono es decorativo (aria-hidden). */
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

export function Icon({ name, size = 16, label, className }: IconProps) {
  const Glyph = ICONS[name];
  return (
    <Glyph
      size={size}
      strokeWidth={1.75}
      nonScalingStroke
      aria-hidden={label === undefined ? true : undefined}
      aria-label={label}
      role={label === undefined ? undefined : 'img'}
      focusable="false"
      className={cn('shrink-0', className)}
    />
  );
}
