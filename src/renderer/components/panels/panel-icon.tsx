import type { PluginIcon } from "@tenonade/protocol";
import {
  BookOpenIcon, BugIcon, CalendarIcon, ChartBarIcon, ChatTextIcon, CheckCircleIcon, ClockCounterClockwiseIcon, ClockIcon, CloudIcon, CodeIcon,
  CubeIcon, DatabaseIcon, DownloadSimpleIcon, EyeIcon, FileIcon, FolderIcon, GaugeIcon, GearSixIcon, GitBranchIcon, GitCommitIcon, GlobeIcon,
  HardDrivesIcon, ImageIcon, KeyIcon, LinkSimpleIcon, ListBulletsIcon, MagnifyingGlassIcon, MonitorIcon, NetworkIcon, PackageIcon, PlayIcon,
  PlusMinusIcon, PulseIcon, RobotIcon, ShieldIcon, SparkleIcon, StackIcon, TableIcon, TagIcon, TerminalWindowIcon, TrashIcon, TrayIcon,
  TreeStructureIcon, UserIcon, WarningIcon, WrenchIcon, type Icon as IconType, type IconWeight,
} from "@/components/ui/icons.gen";

const ICONS: Record<PluginIcon, IconType> = {
  activity: PulseIcon, alert: WarningIcon, book: BookOpenIcon, bot: RobotIcon, box: CubeIcon, bug: BugIcon, calendar: CalendarIcon,
  chart: ChartBarIcon, chat: ChatTextIcon, check: CheckCircleIcon, clock: ClockIcon, cloud: CloudIcon, code: CodeIcon, database: DatabaseIcon,
  diff: PlusMinusIcon, download: DownloadSimpleIcon, eye: EyeIcon, file: FileIcon, folder: FolderIcon, gauge: GaugeIcon, "git-branch": GitBranchIcon,
  "git-commit": GitCommitIcon, globe: GlobeIcon, history: ClockCounterClockwiseIcon, image: ImageIcon, inbox: TrayIcon, key: KeyIcon,
  layers: StackIcon, link: LinkSimpleIcon, list: ListBulletsIcon, monitor: MonitorIcon, network: NetworkIcon, package: PackageIcon, play: PlayIcon,
  search: MagnifyingGlassIcon, server: HardDrivesIcon, settings: GearSixIcon, shield: ShieldIcon, sparkles: SparkleIcon, table: TableIcon,
  tag: TagIcon, terminal: TerminalWindowIcon, tool: WrenchIcon, trash: TrashIcon, user: UserIcon, waypoints: TreeStructureIcon,
};

export function PanelIcon({ name, weight, className }: { name: PluginIcon; weight?: IconWeight; className?: string }) {
  const Icon = ICONS[name];
  return <Icon aria-hidden weight={weight} className={className} />;
}
