import type { PluginIcon } from "@tenonade/protocol";
import {
  Activity, Book, Bot, Box, Bug, Calendar, ChartColumn, Clock, CircleCheck, Cloud, Code, Database, Diff, Download, Eye, File, Folder,
  Gauge, GitBranch, GitCommitHorizontal, Globe, History, Image, Inbox, Key, Layers, Link, List, MessageSquare, Monitor, Network, Package, Play,
  Search, Server, Settings, Shield, Sparkles, SquareTerminal, Table, Tag, Trash, TriangleAlert, User, Waypoints, Wrench, type LucideIcon,
} from "lucide-react";

const ICONS: Record<PluginIcon, LucideIcon> = {
  activity: Activity, alert: TriangleAlert, book: Book, bot: Bot, box: Box, bug: Bug, calendar: Calendar, chart: ChartColumn,
  chat: MessageSquare, check: CircleCheck, clock: Clock, cloud: Cloud, code: Code, database: Database, diff: Diff, download: Download, eye: Eye,
  file: File, folder: Folder, gauge: Gauge, "git-branch": GitBranch, "git-commit": GitCommitHorizontal, globe: Globe, history: History,
  image: Image, inbox: Inbox, key: Key, layers: Layers, link: Link, list: List, monitor: Monitor, network: Network, package: Package, play: Play,
  search: Search, server: Server, settings: Settings, shield: Shield, sparkles: Sparkles, table: Table, tag: Tag, terminal: SquareTerminal,
  tool: Wrench, trash: Trash, user: User, waypoints: Waypoints,
};

export function PanelIcon({ name, className }: { name: PluginIcon; className?: string }) {
  const Icon = ICONS[name];
  return <Icon aria-hidden className={className} />;
}
