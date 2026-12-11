import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Banknote,
  Briefcase,
  Building2,
  ChartColumn,
  Check,
  ChevronDown,
  Clock,
  Code2,
  CodeXml,
  Compass,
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
  LogOut,
  MailCheck,
  MapPin,
  MessageCircle,
  MessagesSquare,
  Mic,
  Plus,
  Search,
  SearchX,
  Send,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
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
  arrowDown: ArrowDown,
  arrowLeft: ArrowLeft,
  arrowRight: ArrowRight,
  arrowUp: ArrowUp,
  arrowUpRight: ArrowUpRight,
  salary: Banknote,
  briefcase: Briefcase,
  building: Building2,
  chart: ChartColumn,
  check: Check,
  chevronDown: ChevronDown,
  clock: Clock,
  code: Code2,
  embed: CodeXml,
  compass: Compass,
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
  logOut: LogOut,
  mailCheck: MailCheck,
  mapPin: MapPin,
  chat: MessageCircle,
  conversation: MessagesSquare,
  mic: Mic,
  plus: Plus,
  search: Search,
  searchX: SearchX,
  send: Send,
  share: Share2,
  shield: ShieldCheck,
  sliders: SlidersHorizontal,
  smartphone: Smartphone,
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
