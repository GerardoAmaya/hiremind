import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  Briefcase,
  Building2,
  Check,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  FileBarChart,
  FileText,
  Globe,
  ImageUp,
  Inbox,
  Languages,
  Laptop,
  Layers,
  Link,
  LoaderCircle,
  MailCheck,
  MapPin,
  MessageCircle,
  MessagesSquare,
  Mic,
  Plus,
  Send,
  Share2,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Upload,
  UserCheck,
  UserX,
  Users,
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
  arrowRight: ArrowRight,
  arrowUpRight: ArrowUpRight,
  salary: Banknote,
  briefcase: Briefcase,
  building: Building2,
  check: Check,
  clock: Clock,
  code: Code2,
  copy: Copy,
  external: ExternalLink,
  report: FileBarChart,
  file: FileText,
  globe: Globe,
  imageUp: ImageUp,
  inbox: Inbox,
  languages: Languages,
  laptop: Laptop,
  layers: Layers,
  link: Link,
  loader: LoaderCircle,
  mailCheck: MailCheck,
  mapPin: MapPin,
  chat: MessageCircle,
  conversation: MessagesSquare,
  mic: Mic,
  plus: Plus,
  send: Send,
  share: Share2,
  shield: ShieldCheck,
  trash: Trash2,
  warning: TriangleAlert,
  upload: Upload,
  userCheck: UserCheck,
  userX: UserX,
  users: Users,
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
